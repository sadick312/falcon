import items from "@constants/items";
import Player from "@constants/Player";
import { accessoryMap, hatMap, STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import PlayerStateManager from "@core/logic/players/core/PlayerStateManager";
import PlayerManager from "@core/logic/players/PlayerManager";
import { Point } from "@mod-types/index";
import { GameObjectSimulationState, PlayerSimulationState } from "@simulation/SimulationStates";
import getDirComp from "@utils/angle/getDirComp";
import ScriptConfig from "@utils/config/ScriptConfig";
import getMagSq from "@utils/geometry/getMagSq";
import {
    reserveSimActionsWasm,
    runSimTickWasm,
    runSimWasm,
    SIM_ACTION_DAMAGE,
    SIM_ACTION_KNOCKBACK,
    SIM_ACTION_PLACE,
    SIM_OPT_CLEAR_VELOCITY,
    SIM_OPT_GATHER_RAW_DAMAGE,
    SIM_PLACE_FLAG_BOOST,
    syncSimWorldToWasm
} from "../../../wasm/falconWasmCore";

interface BaseSimAction {
    dontUse?: boolean;
}

export interface PlacementSimAction extends BaseSimAction {
    type: "place";
    placementData: {
        id: number;
        pos: Point;
        ownerSID: number;
    };
}

export interface KnockbackSimAction extends BaseSimAction {
    type: "knockback";
    damage?: number;
    pos: Point;
    knockPower: number;
}

export interface DamageSimAction extends BaseSimAction {
    type: "damage";
    damage: number;
}

export type SimulationAction = DamageSimAction | KnockbackSimAction | PlacementSimAction;

export interface SimulationResult {
    spikesHit: number;
    gameObjectsHit: Set<number>;
    oneTicked: boolean;
    pos: Point;
    trapped: boolean;
    trap: Readonly<GameObjectSimulationState> | undefined;
    pitTrapped: boolean;
    teleported: boolean;
    totalDamage: number;
}

export class SimulationOptions {
    clearVelocity = false;
    ignoreObjectSID = -1;
    gatherRawDamage = false;

    private static optionsBufferHead = 0;
    private static optionsBuffer: SimulationOptions[] = [
        this.create(), this.create(), this.create(),
        this.create(), this.create(), this.create(),
        this.create(), this.create()
    ];

    static get() {
        const options = this.optionsBuffer[this.optionsBufferHead];
        this.optionsBufferHead = (this.optionsBufferHead + 1) % this.optionsBuffer.length;

        options.clearVelocity = false;
        options.ignoreObjectSID = -1;
        options.gatherRawDamage = false;
        return options;
    }

    private static create() {
        return new SimulationOptions();
    }

    ignoreObject(sid: number) {
        this.ignoreObjectSID = sid;
        return this;
    }

    toggleGatherRawDamage() {
        this.gatherRawDamage = true;
        return this;
    }
}

const REFILTER_DIST = 300;

export default class MovementPhysicsSimulator {
    static readonly PLAYER_DECELERATION = Math.pow(0.993, ScriptConfig.SERVER_UPDATE_SPEED);
    private static internalTmpObjects: Readonly<GameObjectSimulationState>[] = [];
    private static readonly nearbySimObjects: Readonly<GameObjectSimulationState>[] = [];
    private static lastFilterVersion = -1;
    private static lastFilterPad = -1;
    private static lastFilterObjects: readonly Readonly<GameObjectSimulationState>[] | null = null;
    private static boxCx = 0;
    private static boxCy = 0;
    private static tmpObjectPool: GameObjectSimulationState[] = [];

    private static collisionMap: number[] = [];
    private static tmpCollisionMap: number[] = [];
    private static collisionMarker = 1;

    private static markCollision(sid: number) {
        if (sid < 0) this.tmpCollisionMap[-sid] = this.collisionMarker;
        else this.collisionMap[sid] = this.collisionMarker;
    }

    private static hasAlreadyCollided(sid: number) {
        return (sid < 0 ? this.tmpCollisionMap[-sid] : this.collisionMap[sid]) === this.collisionMarker;
    }

    private static clearCollisionMap() {
        this.collisionMarker++;
    }

    private static getGameObjects(): Readonly<GameObjectSimulationState>[] {
        return ObjectManager.pool.simObjects;
    }

    // only really need five, since result objects are super short-term and not used 5+ times (if it is we have worse problems than buffer overflow)
    private static resultBufferHead = 0;
    private static resultBuffer: SimulationResult[] = [
        this.createEmptyResult(),
        this.createEmptyResult(),
        this.createEmptyResult(),
        this.createEmptyResult(),
        this.createEmptyResult()
    ];

    private static getEmptyResult() {
        const head = this.resultBufferHead;
        this.resultBufferHead = (this.resultBufferHead + 1) % this.resultBuffer.length;

        const res = this.resultBuffer[head];
        res.spikesHit = 0;
        res.trap = undefined;
        if (res.gameObjectsHit.size !== 0) res.gameObjectsHit.clear();
        res.oneTicked = false;
        res.pos.x = res.pos.y = 0;
        res.trapped = false;
        res.pitTrapped = false;
        res.teleported = false;
        res.totalDamage = 0;

        return res;
    }

    private static createEmptyResult(): SimulationResult {
        const pos = { x: 0, y: 0 };
        return { spikesHit: 0, trap: undefined, gameObjectsHit: new Set(), oneTicked: false, pos, trapped: false, pitTrapped: false, teleported: false, totalDamage: 0 };
    }

    private static resolveSimulationAction(victim: PlayerSimulationState, actions: SimulationAction[][], actionsIndex: number, res: SimulationResult, options: SimulationOptions) {
        const actionsQueue = actions[actionsIndex];
        if (!actionsQueue) return;

        for (let i = 0, len = actionsQueue.length; i < len; i++) {
            const action = actionsQueue[i];
            if (action.dontUse) continue;

            if (action.type === "knockback") {
                const pos = action.pos;
                const knock = action.knockPower;
                const dir = getDirComp(victim, pos);

                victim.velX += dir.x * knock;
                victim.velY += dir.y * knock;

                if (action.damage)
                    this.damageVictim(victim, action.damage, res, options);
            } else if (action.type === "place") {
                const data = action.placementData;
                const item = items.list[data.id];
                const idx = this.internalTmpObjects.length;
                let simObj = this.tmpObjectPool[idx];
                if (!simObj) {
                    simObj = {
                        active: true,
                        sid: 0,
                        x: 0,
                        y: 0,
                        scale: 0,
                        type: 0,
                        dmg: 0,
                        teleport: false,
                        boostSpeed: 0,
                        ignoreCollision: false,
                        trap: false,
                        health: Infinity,
                        ownerSID: undefined,
                        dir: 0,
                        willBreak: false
                    };
                    this.tmpObjectPool[idx] = simObj;
                }
                simObj.active = true;
                // unique synthetic SID (<= -2) so it never matches default ignoreObjectSID (-1) or real server SIDs (>= 0)
                simObj.sid = -(idx + 2);
                simObj.x = data.pos.x;
                simObj.y = data.pos.y;
                simObj.dir = 0;
                simObj.scale = item.scale * (item.colDiv ?? 1);
                simObj.type = item.type!;
                simObj.dmg = item.dmg ?? 0;
                simObj.teleport = item.teleport ?? false;
                simObj.boostSpeed = item.boostSpeed ?? 0;
                simObj.ignoreCollision = item.ignoreCollision ?? false;
                simObj.trap = item.trap ?? false;
                simObj.health = item.health ?? Infinity;
                simObj.ownerSID = data.ownerSID;
                simObj.willBreak = false;
                this.internalTmpObjects.push(simObj);
            } else if (action.type === "damage") {
                this.damageVictim(victim, action.damage, res, options);
            }
        }
    }

    private static damageVictim(victim: PlayerSimulationState, amt: number, res: SimulationResult, options: SimulationOptions) {
        const dmg = amt * (victim.skinIndex === STORE_HAT_MAP.SOLDIER_HELMET ? .75 : 1);
        victim.health -= dmg;
        res.totalDamage += (options.gatherRawDamage ? amt : dmg);
    }

    private static postTick(victim: PlayerSimulationState) {
        if (victim.velX) {
            victim.velX *= MovementPhysicsSimulator.PLAYER_DECELERATION;
            if (Math.abs(victim.velX) <= 0.01) victim.velX = 0;
        }

        if (victim.velY) {
            victim.velY *= MovementPhysicsSimulator.PLAYER_DECELERATION;
            if (Math.abs(victim.velY) <= 0.01) victim.velY = 0;
        }

        const scale = victim.scale;
        const MAP_SIZE = ScriptConfig.MAP_SIZE;

        if (victim.x - scale < 0) {
            victim.x = scale;
        } else if (victim.x + scale > MAP_SIZE) {
            victim.x = MAP_SIZE - scale;
        }

        if (victim.y - scale < 0) {
            victim.y = scale;
        } else if (victim.y + scale > MAP_SIZE) {
            victim.y = MAP_SIZE - scale;
        }
    }

    private static filterObjects(
        victim: PlayerSimulationState,
        objects: readonly Readonly<GameObjectSimulationState>[]
    ) {
        const cx = victim.x;
        const cy = victim.y;
        const nearby = this.nearbySimObjects;

        // Preserve the original travel margin and spike padding.
        const pad = REFILTER_DIST + victim.scale + 2;
        const pool = ObjectManager.pool;

        if (
            objects === pool.simObjects &&
            this.lastFilterObjects === objects &&
            this.lastFilterVersion === pool.simVersion &&
            this.boxCx === cx &&
            this.boxCy === cy &&
            this.lastFilterPad === pad
        ) {
            return;
        }

        this.boxCx = cx;
        this.boxCy = cy;

        if (
            objects === pool.simObjects &&
            pool.filterSimulation(cx, cy, pad, nearby)
        ) {
            this.lastFilterObjects = objects;
            this.lastFilterVersion = pool.simVersion;
            this.lastFilterPad = pad;
            return;
        }

        this.lastFilterVersion = -1;
        this.lastFilterObjects = null;

        // Custom arrays, pending membership changes and unusually
        // large neighborhoods retain the original exact filter.
        let count = 0;

        for (let i = 0, len = objects.length; i < len; i++) {
            const obj = objects[i];
            const extent = pad + obj.scale;

            if (
                Math.abs(obj.x - cx) <= extent &&
                Math.abs(obj.y - cy) <= extent
            ) {
                nearby[count++] = obj;
            }
        }

        nearby.length = count;
    }

    private static outsideBox(victim: PlayerSimulationState) {
        return Math.abs(victim.x - this.boxCx) > REFILTER_DIST || Math.abs(victim.y - this.boxCy) > REFILTER_DIST;
    }

    private static collideObjects(victim: PlayerSimulationState, objects: readonly Readonly<GameObjectSimulationState>[], tMlt: number, result: SimulationResult, options: SimulationOptions) {
        let isNearby = objects === this.nearbySimObjects;
        const ignoreSid = options.ignoreObjectSID;
        const victimScale = victim.scale;

        for (let i = 0, len = objects.length; i < len; i++) {
            const obj = objects[i];
            if (obj.sid === ignoreSid || !obj.active) continue;

            // Even an enemy spike adds at most one unit. Check the current position
            // for each object because earlier collisions can move the victim.
            const dx = victim.x - obj.x;
            const dy = victim.y - obj.y;
            const maxScale = victimScale + obj.scale + 1;
            const distSq = dx * dx + dy * dy;
            if (distSq > maxScale * maxScale) continue;

            if (this.handleCollision(victim, obj, tMlt, result, options, dx, dy, distSq) && isNearby && this.outsideBox(victim)) {
                // A push can leave the box mid-scan. Resume in the full list
                // immediately after this object, without replaying earlier SIDs.
                objects = this.getGameObjects();
                isNearby = false;
                i = objects.indexOf(obj);
                len = objects.length;
            }
        }
    }

    private static readonly DESERT_TOP = ScriptConfig.MAP_SIZE - ScriptConfig.SNOW_BIOME_TOP;
    private static readonly RIVER_MIN_Y = ScriptConfig.MAP_SIZE / 2 - 362;
    private static readonly RIVER_MAX_Y = ScriptConfig.MAP_SIZE / 2 + 362;

    private static handleCollision(
        victim: PlayerSimulationState,
        gameObject: Readonly<GameObjectSimulationState>,
        tMlt: number,
        result: SimulationResult,
        options: SimulationOptions,
        dx: number,
        dy: number,
        distSq: number
    ): boolean {
        const needsTeamCheck = gameObject.dmg || (gameObject.ignoreCollision && gameObject.trap);
        const isEnemy = !!needsTeamCheck && !Client.isTeam(victim, gameObject.ownerSID ?? -1);
        const isCactus = gameObject.type === 1 && gameObject.y >= this.DESERT_TOP;

        const isDangerous = isCactus || (gameObject.dmg && isEnemy);
        const isMe = victim.sid === Client.mySID;
        const isMeAndEnemySpike = isMe && isDangerous;

        const scalePadding = isMeAndEnemySpike ? 1 : !isMe && (gameObject.trap || isDangerous) ? .5 : 0;
        const totalScale = victim.scale + gameObject.scale;
        const totalEffectiveScale = totalScale + scalePadding;

        if (distSq > totalEffectiveScale * totalEffectiveScale) return false;

        let moved = false;

        if (!gameObject.ignoreCollision) {
            let dirX = 0;
            let dirY = 0;
            if (distSq > 0) {
                const invDist = 1 / Math.sqrt(distSq);
                dirX = dx * invDist;
                dirY = dy * invDist;
            }

            victim.x = gameObject.x + (totalScale * dirX);
            victim.y = gameObject.y + (totalScale * dirY);
            victim.velX *= 0.75;
            victim.velY *= 0.75;
            moved = true;

            if (isDangerous && !this.hasAlreadyCollided(gameObject.sid)) {
                const tmpSpd = 1.5;

                this.damageVictim(victim, gameObject.dmg || 35, result, options);
                victim.velX += tmpSpd * dirX;
                victim.velY += tmpSpd * dirY;
                victim.spikeDamages += gameObject.dmg || 35;
                result.spikesHit++;
                result.gameObjectsHit.add(gameObject.sid);
            }
        } else if (isEnemy && gameObject.trap) {
            victim.lockMove = true;
            result.trapped = true;
            result.trap = gameObject;
        } else if (gameObject.teleport) {
            result.teleported = true;
        } else if (gameObject.boostSpeed) {
            const mag = tMlt * gameObject.boostSpeed;
            victim.velX += mag * Math.cos(gameObject.dir);
            victim.velY += mag * Math.sin(gameObject.dir);
        }

        this.markCollision(gameObject.sid);
        return moved;
    }

    private static handleMovement(victim: PlayerSimulationState, moveDir: number | null, dt: number, currentSpikeHits: number, result: SimulationResult) {
        if (victim.slowMult < 1) {
            victim.slowMult += 0.0888;
            if (victim.slowMult > 1) victim.slowMult = 1;
        }

        if (victim.lockMove) {
            victim.velX = 0;
            victim.velY = 0;
            if (currentSpikeHits !== result.spikesHit) result.pitTrapped = true;
            return;
        }

        result.trapped = false;
        result.pitTrapped = false;
        result.trap = undefined;

        const isOnRiver = victim.y >= this.RIVER_MIN_Y && victim.y <= this.RIVER_MAX_Y;

        if (!isOnRiver && typeof moveDir !== "number") return;

        const skin = hatMap.get(victim.skinIndex)!;
        const waterImmune = isOnRiver && skin && skin.watrImm;

        if (isOnRiver) {
            const waterCurrent = .0011;
            victim.velX += waterImmune ? waterCurrent * 0.4 * dt : waterCurrent * dt;
        }

        if (typeof moveDir !== "number") return;

        const wpn = items.weapons[victim.weaponIndex];
        const tail = accessoryMap.get(victim.tailIndex)!;
        let spdMult = (victim.buildIndex >= 0 ? .5 : 1) * (wpn?.spdMult || 1) * (skin?.spdMult ?? 1) * (tail?.spdMult ?? 1) * victim.slowMult;

        if (isOnRiver) spdMult *= waterImmune ? 0.75 : 0.33;

        const isInSnow = victim.y <= ScriptConfig.SNOW_BIOME_TOP;
        const snowMult = (isInSnow ? (skin?.coldM ?? .75) : 1);
        const spdMag = ScriptConfig.PLAYER_SPEED * spdMult * snowMult * dt;

        const xVel = Math.cos(moveDir);
        const yVel = Math.sin(moveDir);

        victim.velX += xVel * spdMag;
        victim.velY += yVel * spdMag;
    }

    private static laterPlayers: Player[] = [];

    // Visible players the server updates after `sid` (higher gold index, see GOLD_TECH.md); only those
    // are collided with. visible.all is in first-seen order, not gold order, so each player's own index
    // is compared. Unknown victim index: no player collisions (same as before). Reused scratch array.
    private static collectLaterPlayers(sid: number): readonly Player[] {
        const out = this.laterPlayers;
        const placementMap = PlayerStateManager.placementMap;
        const victimPlace = placementMap.get(sid);

        if (victimPlace === undefined) {
            out.length = 0;
            return out;
        }

        const players = PlayerManager.players.visible.all;
        let count = 0;

        for (let i = 0, len = players.length; i < len; i++) {
            const player = players[i];
            const place = placementMap.get(player.sid);

            if (place !== undefined && place > victimPlace) {
                out[count++] = player;
            }
        }

        out.length = count;
        return out;
    }

    static getLaterPlayersFor(sid: number): readonly Player[] {
        return sid === Client.mySID ? [] : this.collectLaterPlayers(sid);
    }

    private static checkPlayerCollision(victim: PlayerSimulationState, other: Player) {
        const dx = victim.x - other.real_position.x;
        const dy = victim.y - other.real_position.y;
        const tmpLen = 70;

        if (Math.abs(dx) > tmpLen || Math.abs(dy) > tmpLen) return;

        const distSq = getMagSq(dx, dy);
        const tmpLenSq = tmpLen * tmpLen;
        if (distSq >= tmpLenSq || distSq === 0) return;

        const dist = Math.sqrt(distSq);
        const factor = 0.5 * (tmpLen / dist - 1);
        victim.x += dx * factor;
        victim.y += dy * factor;
    }

    /** simTick() calls served by WASM / by TS (diagnostics only). */
    static wasmTickCalls = 0;
    static jsTickCalls = 0;

    static simTick(
        oldState: PlayerSimulationState,
        moveDir: number | null,
        options: SimulationOptions = SimulationOptions.get()
    ): PlayerSimulationState {
        if (this.useWasm) {
            const pool = ObjectManager.pool;
            if (syncSimWorldToWasm(pool.simObjects, pool.simVersion)) {
                // Same speed factors as handleMovement(); slowMult is applied in Rust after its update.
                const skin = hatMap.get(oldState.skinIndex);
                const wpn = items.weapons[oldState.weaponIndex];
                const tail = accessoryMap.get(oldState.tailIndex);
                const moveSpdMult = (oldState.buildIndex >= 0 ? .5 : 1) * (wpn?.spdMult || 1) * (skin?.spdMult ?? 1) * (tail?.spdMult ?? 1);
                const isMe = oldState.sid === Client.mySID;
                const teamSids = this.getTeamSidsFor(oldState);
                const later = isMe ? this.laterPlayers : this.collectLaterPlayers(oldState.sid);
                const laterCount = isMe ? 0 : later.length;
                const out = runSimTickWasm(
                    oldState, isMe, moveDir, moveSpdMult, skin?.coldM ?? .75, !!(skin && skin.watrImm),
                    teamSids, teamSids.length, later, laterCount, options.ignoreObjectSID,
                    (options.clearVelocity ? SIM_OPT_CLEAR_VELOCITY : 0) | (options.gatherRawDamage ? SIM_OPT_GATHER_RAW_DAMAGE : 0)
                );
                if (out) {
                    const newState = Player.copyState(oldState);
                    newState.x = out[0];
                    newState.y = out[1];
                    newState.velX = out[2];
                    newState.velY = out[3];
                    newState.health = out[4];
                    newState.spikeDamages = out[5];
                    newState.slowMult = out[6];
                    newState.lockMove = out[7] !== 0;
                    this.wasmTickCalls++;
                    return newState;
                }
            }
        }
        this.jsTickCalls++;
        return this.simTickJs(oldState, moveDir, options);
    }

    static simTickJs(
        oldState: PlayerSimulationState,
        moveDir: number | null,
        options: SimulationOptions = SimulationOptions.get()
    ): PlayerSimulationState {
        const result = this.getEmptyResult();
        const dt = ScriptConfig.SERVER_UPDATE_SPEED;
        const newState = Player.copyState(oldState);
        const gameObjects = this.getGameObjects();

        if (options.clearVelocity) {
            newState.velX = 0;
            newState.velY = 0;
        }

        this.handleMovement(newState, moveDir, dt, 0, result);

        const vx = newState.velX * dt;
        const vy = newState.velY * dt;
        const depth = (vx === 0 && vy === 0)
            ? 1
            : Math.min(4, Math.max(1, Math.round(Math.sqrt(vx * vx + vy * vy) / 40)));
        const tMlt = 1 / depth;
        newState.lockMove = false;
        this.clearCollisionMap();

        const filter = gameObjects.length > 32;
        const candidates = filter ? this.nearbySimObjects : gameObjects;

        for (let i = 0; i < depth; i++) {
            if (newState.velX) newState.x += newState.velX * tMlt * dt;
            if (newState.velY) newState.y += newState.velY * tMlt * dt;

            if (filter && (!i || this.outsideBox(newState))) {
                this.filterObjects(newState, gameObjects);
            }

            this.collideObjects(newState, candidates, tMlt, result, options);
        }

        if (newState.sid !== Client.mySID) {
            const players = this.collectLaterPlayers(newState.sid);
            for (let i = 0, len = players.length; i < len; i++) {
                this.checkPlayerCollision(newState, players[i]);
            }
        }

        this.postTick(newState);
        return newState;
    }

    /** Route simulate() through the Rust/WASM sim_run when it is loaded. Set false to force the TS path. */
    static useWasm = true;
    /** Number of simulate() calls served by WASM / by TS (diagnostics only). */
    static wasmCalls = 0;
    static jsCalls = 0;

    private static readonly teamSidScratch: number[] = [];

    /**
     * SIDs that Client.isTeam(victim, sid) treats as team: the victim itself is
     * handled in Rust; this returns the alliance members plus every known player
     * sharing the victim's team name (Client.isTeam's PlayerManager fallback).
     */
    static getTeamSidsFor(victim: Readonly<PlayerSimulationState>): readonly number[] {
        const out = this.teamSidScratch;
        out.length = 0;
        const team = victim.team;
        if (!team) return out;

        const alliance = Client.allianceMap.get(team);
        if (alliance) for (const sid of alliance) out.push(sid);

        const all = PlayerManager.players.handler.all;
        for (let i = 0, len = all.length; i < len; i++) {
            const p = all[i];
            if (p.team === team && (!alliance || !alliance.has(p.sid))) out.push(p.sid);
        }
        return out;
    }

    private static findSimObjectBySid(sid: number): Readonly<GameObjectSimulationState> | undefined {
        // simObjects is kept sorted by ascending SID (the WASM sync relies on it too).
        const objects = this.getGameObjects();
        let lo = 0;
        let hi = objects.length - 1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            const midSid = objects[mid].sid;
            if (midSid === sid) return objects[mid];
            if (midSid < sid) lo = mid + 1;
            else hi = mid - 1;
        }
        for (let i = 0, len = objects.length; i < len; i++) if (objects[i].sid === sid) return objects[i];
        return undefined;
    }

    private static fillTmpObject(idx: number, data: PlacementSimAction["placementData"]): GameObjectSimulationState {
        const item = items.list[data.id];
        let simObj = this.tmpObjectPool[idx];
        if (!simObj) {
            simObj = {
                active: true, sid: 0, x: 0, y: 0, scale: 0, type: 0, dmg: 0, teleport: false, boostSpeed: 0,
                ignoreCollision: false, trap: false, health: Infinity, ownerSID: undefined, dir: 0, willBreak: false
            };
            this.tmpObjectPool[idx] = simObj;
        }
        simObj.active = true;
        simObj.sid = -(idx + 2);
        simObj.x = data.pos.x;
        simObj.y = data.pos.y;
        simObj.dir = 0;
        simObj.scale = item.scale * (item.colDiv ?? 1);
        simObj.type = item.type!;
        simObj.dmg = item.dmg ?? 0;
        simObj.teleport = item.teleport ?? false;
        simObj.boostSpeed = item.boostSpeed ?? 0;
        simObj.ignoreCollision = item.ignoreCollision ?? false;
        simObj.trap = item.trap ?? false;
        simObj.health = item.health ?? Infinity;
        simObj.ownerSID = data.ownerSID;
        simObj.willBreak = false;
        return simObj;
    }

    private static simulateWasm(
        victim: PlayerSimulationState,
        actions: SimulationAction[][],
        ticks: number,
        options: SimulationOptions
    ): Readonly<SimulationResult> | null {
        const pool = ObjectManager.pool;
        if (!syncSimWorldToWasm(pool.simObjects, pool.simVersion)) return null;

        const tickCount = Math.ceil(ticks);
        const queueCount = Math.min(actions.length, tickCount);
        let actionCount = 0;
        for (let t = 0; t < queueCount; t++) {
            const q = actions[t];
            if (!q) continue;
            for (let i = 0, len = q.length; i < len; i++) if (!q[i].dontUse) actionCount++;
        }

        if (actionCount > 0) {
            const views = reserveSimActionsWasm(actionCount);
            if (!views) return null;
            const af = views.f64;
            const ai = views.i32;
            let k = 0;
            for (let t = 0; t < queueCount; t++) {
                const q = actions[t];
                if (!q) continue;
                for (let i = 0, len = q.length; i < len; i++) {
                    const action = q[i];
                    if (action.dontUse) continue;
                    const fi = k * 5;
                    const ii = k * 4;
                    ai[ii] = t;
                    if (action.type === "knockback") {
                        af[fi] = action.pos.x;
                        af[fi + 1] = action.pos.y;
                        af[fi + 2] = action.knockPower;
                        af[fi + 3] = action.damage || 0;
                        af[fi + 4] = 0;
                        ai[ii + 1] = SIM_ACTION_KNOCKBACK;
                        ai[ii + 2] = 0;
                        ai[ii + 3] = 0;
                    } else if (action.type === "place") {
                        const data = action.placementData;
                        const item = items.list[data.id];
                        const boost = item.boostSpeed ?? 0;
                        const type = item.type ?? -1;
                        af[fi] = data.pos.x;
                        af[fi + 1] = data.pos.y;
                        af[fi + 2] = item.scale * (item.colDiv ?? 1);
                        af[fi + 3] = item.dmg ?? 0;
                        ai[ii + 1] = SIM_ACTION_PLACE;
                        ai[ii + 2] = data.ownerSID ?? -1;
                        let flags =
                            1 |
                            (item.ignoreCollision ? 2 : 0) |
                            (item.trap ? 4 : 0) |
                            (item.teleport ? 8 : 0);
                        if (boost) {
                            flags |= SIM_PLACE_FLAG_BOOST | (type << 8);
                            af[fi + 4] = boost;
                        } else {
                            af[fi + 4] = type;
                        }
                        ai[ii + 3] = flags;
                    } else {
                        af[fi] = 0;
                        af[fi + 1] = 0;
                        af[fi + 2] = 0;
                        af[fi + 3] = action.damage;
                        af[fi + 4] = 0;
                        ai[ii + 1] = SIM_ACTION_DAMAGE;
                        ai[ii + 2] = 0;
                        ai[ii + 3] = 0;
                    }
                    k++;
                }
            }
        }

        const isMe = victim.sid === Client.mySID;
        const teamSids = this.getTeamSidsFor(victim);
        const later = isMe ? this.laterPlayers : this.collectLaterPlayers(victim.sid);
        const laterCount = isMe ? 0 : later.length;
        const optFlags =
            (options.clearVelocity ? SIM_OPT_CLEAR_VELOCITY : 0) |
            (options.gatherRawDamage ? SIM_OPT_GATHER_RAW_DAMAGE : 0);

        const out = runSimWasm(
            victim, isMe, teamSids, teamSids.length, later, laterCount,
            actionCount, tickCount, options.ignoreObjectSID, optFlags
        );
        if (!out) return null;

        const result = this.getEmptyResult();
        const f = out.f64;
        const n = out.i32;
        result.pos.x = f[0];
        result.pos.y = f[1];
        result.totalDamage = f[2];
        result.spikesHit = n[0];
        result.trapped = n[1] !== 0;
        result.pitTrapped = n[2] !== 0;
        result.teleported = n[3] !== 0;
        result.oneTicked = n[4] !== 0;

        const trapSid = n[5];
        if (n[1] !== 0 && trapSid !== -1) {
            if (trapSid >= 0) {
                result.trap = this.findSimObjectBySid(trapSid);
            } else {
                // Temporary placements get SIDs -2, -3, ... in placement order (same as TS).
                const idx = -trapSid - 2;
                let seen = 0;
                for (let t = 0; t < queueCount && !result.trap; t++) {
                    const q = actions[t];
                    if (!q) continue;
                    for (let i = 0, len = q.length; i < len; i++) {
                        const action = q[i];
                        if (action.dontUse || action.type !== "place") continue;
                        if (seen++ === idx) {
                            result.trap = this.fillTmpObject(idx, action.placementData);
                            break;
                        }
                    }
                }
            }
        }

        const hitCount = n[6];
        if (hitCount > 0) {
            const hits = out.hits;
            for (let i = 0; i < hitCount; i++) result.gameObjectsHit.add(hits[i]);
        }

        // Mirror the TS path's in-place victim mutation for callers that reuse the state.
        victim.x = f[0];
        victim.y = f[1];
        victim.velX = f[3];
        victim.velY = f[4];
        victim.health = f[5];
        return result;
    }

    static simulate(
        victim: Player | PlayerSimulationState,
        actions: SimulationAction[][],
        ticks: number = 9, // ONE FULL SECOND (GAME RUNS AT 9HZ)
        options: SimulationOptions = SimulationOptions.get()
    ): Readonly<SimulationResult> {
        if (this.useWasm && Number.isFinite(ticks) && ticks > 0) {
            const state = (victim instanceof Player ? victim.getSimulationState() : victim) as PlayerSimulationState;
            const res = this.simulateWasm(state, actions, ticks, options);
            if (res) {
                this.wasmCalls++;
                return res;
            }
            victim = state;
        }
        this.jsCalls++;
        return this.simulateJs(victim, actions, ticks, options);
    }

    static simulateJs(
        victim: Player | PlayerSimulationState,
        actions: SimulationAction[][],
        ticks: number = 9,
        options: SimulationOptions = SimulationOptions.get()
    ): Readonly<SimulationResult> {
        const result = this.getEmptyResult();
        if (!Number.isFinite(ticks) || ticks <= 0) return result;

        const internalTmpObjects = this.internalTmpObjects;
        const gameObjects = this.getGameObjects();
        const filter = gameObjects.length > 32;
        const candidates = filter ? this.nearbySimObjects : gameObjects;
        internalTmpObjects.length = 0;

        victim = (victim instanceof Player ? victim.getSimulationState() : victim) as PlayerSimulationState;
        let currentSpikeHits = 0;
        const dt = ScriptConfig.SERVER_UPDATE_SPEED;

        const isMe = victim.sid === Client.mySID;
        const players = isMe ? this.laterPlayers : this.collectLaterPlayers(victim.sid);
        const playersLength = isMe ? 0 : players.length;

        if (options.clearVelocity) {
            victim.velX = 0;
            victim.velY = 0;
        }

        for (let tick = 0; tick < ticks; tick++) {
            victim.health = victim.maxHealth;

            if (tick < actions.length) {
                this.resolveSimulationAction(victim, actions, tick, result, options);
            }

            result.pitTrapped = false;

            this.handleMovement(victim, null, dt, currentSpikeHits, result);

            const vx = victim.velX * dt;
            const vy = victim.velY * dt;
            const depth = (vx === 0 && vy === 0)
                ? 1
                : Math.min(4, Math.max(1, Math.round(Math.sqrt(vx * vx + vy * vy) / 40)));
            const tMlt = 1 / depth;

            victim.lockMove = false;
            currentSpikeHits = result.spikesHit;
            this.clearCollisionMap();

            for (let i = 0; i < depth; i++) {
                if (victim.velX) victim.x += victim.velX * tMlt * dt;
                if (victim.velY) victim.y += victim.velY * tMlt * dt;

                if (filter && ((!tick && !i) || this.outsideBox(victim))) this.filterObjects(victim, gameObjects);
                this.collideObjects(victim, candidates, tMlt, result, options);
                if (internalTmpObjects.length > 0) this.collideObjects(victim, internalTmpObjects, tMlt, result, options);
            }

            for (let i = 0; i < playersLength; i++) {
                this.checkPlayerCollision(victim, players[i]);
            }

            if (victim.health <= 0 || result.teleported) {
                if (victim.health <= 0) result.oneTicked = true;
                break;
            }

            victim.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
            this.postTick(victim);
        }

        result.pos.x = victim.x;
        result.pos.y = victim.y;
        return result;
    }
}
