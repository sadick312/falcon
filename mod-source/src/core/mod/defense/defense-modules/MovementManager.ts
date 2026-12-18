import items from "@constants/items";
import { PLAYER_RADIUS } from "@utils/geometry/placeDistance";
import Player from "@constants/Player";
import { accessoryMap, hatMap, STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import Socket from "@core/socket/Socket";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import ObjectManager from "@core/logic/ObjectManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import MovementUtils from "@core/mod/defense/utils/MovementUtils";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import { Point } from "@mod-types/index";
import PacketMap from "@root/utils/socket/PacketMap";
import TickArbiter, { ArbiterPriority, ArbiterSlot } from "@core/utils/TickArbiter";
import { Input } from "@ui/Hook";
import ScriptConfig from "@utils/config/ScriptConfig";
import lineInCircle from "@utils/geometry/lineInCircle";

export default class MovementManager {
    private static lastMoveDir: number | null = null;
    static sentMovePacket = false;

    private static move(moveDir: number | null, immediate = false, safetyStop = false) {
        if (moveDir !== null && !Number.isFinite(moveDir)) return;
        // Key transitions are separate events between server ticks. Never lock
        // out key-up just because the previous tick already sent a direction.
        if (!immediate) {
            const oneTick = AttackManager.currentAttackAction?.reason === "oneTick" || AttackManager.oneTicker.tapMode;
            const push = AutoPusher.autoPushing;
            const auto = !Input.keys["ShiftLeft"] && Menu.getValue("autoPlay");
            const owner = safetyStop ? "safeWalk" : oneTick ? "oneTick"
                : push ? "autopush" : auto ? "autoPlay" : "manual";
            const priority = safetyStop ? ArbiterPriority.SURVIVE : oneTick ? ArbiterPriority.KILL
                : push ? ArbiterPriority.PRESSURE : auto ? ArbiterPriority.UTILITY : ArbiterPriority.ESCAPE;
            if (!TickArbiter.take(ArbiterSlot.MOVE, priority, owner, moveDir)) return;
        }
        if (moveDir === this.lastMoveDir) return;
        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.MOVE, moveDir);
        this.lastMoveDir = moveDir;
        this.sentMovePacket = true;
    }

    private static readonly decentGearBuf: [number, undefined, undefined] = [STORE_HAT_MAP.BOOSTER_HAT, undefined, undefined];
    private static projectionDir = 0;
    private static projectionCos = 1;
    private static projectionSin = 0;
    private static readonly projectBuf: Point = { x: 0, y: 0 };
    private static readonly finalProjectBuf: Point = { x: 0, y: 0 };

    static project(
        player: Player,
        moveDir: number,
        includeDecel?: boolean,
        customData?: [skinIndex: number | undefined, tailIndex: number | undefined, weaponIndex: number | undefined],
        out?: Point,
        decelOut?: Point
    ) {
        // Our own speed next tick follows the equips we already sent, not the 1-2 tick old server echo
        const isMe = player === Client.player;
        const skinIndex = customData?.[0] ?? (isMe ? HatSystem.wornHat() : player.skinIndex);
        const tailIndex = customData?.[1] ?? (isMe ? HatSystem.wornTail() : player.tailIndex);
        const weaponIndex = customData?.[2] ?? player.weaponIndex;
        const delta = ScriptConfig.SERVER_UPDATE_SPEED;

        const wpn = items.weapons[weaponIndex];
        const skin = hatMap.get(skinIndex);
        const tail = accessoryMap.get(tailIndex);

        const spdMult = (player.buildIndex >= 0 ? .5 : 1) * (wpn?.spdMult || 1) *
            (skin?.spdMult || 1) *
            (tail?.spdMult || 1);

        const realPos = player.real_position;
        const momentumX = player.next_position.x - realPos.x;
        const momentumY = player.next_position.y - realPos.y;

        const accelDist = ScriptConfig.PLAYER_SPEED * spdMult * delta * delta;
        // Held movement keys often give the same direction for many ticks.
        if (!Object.is(moveDir, MovementManager.projectionDir)) {
            MovementManager.projectionCos = Math.cos(moveDir);
            MovementManager.projectionSin = Math.sin(moveDir);
            MovementManager.projectionDir = moveDir;
        }
        const accelX = MovementManager.projectionCos * accelDist;
        const accelY = MovementManager.projectionSin * accelDist;

        let travelX: number;
        let travelY: number;

        if (includeDecel || decelOut) {
            const frictionMult = MovementUtils.getFrictionMult(accelX, accelY, delta);
            const slowX = momentumX + accelX * frictionMult;
            const slowY = momentumY + accelY * frictionMult;

            if (decelOut) {
                decelOut.x = realPos.x + slowX;
                decelOut.y = realPos.y + slowY;
            }

            travelX = includeDecel ? slowX : momentumX + accelX;
            travelY = includeDecel ? slowY : momentumY + accelY;
        } else {
            travelX = momentumX + accelX;
            travelY = momentumY + accelY;
        }

        if (out) {
            out.x = realPos.x + travelX;
            out.y = realPos.y + travelY;
            return out;
        }

        return { x: realPos.x + travelX, y: realPos.y + travelY };
    }

    static getPredictionDir(): number | null {
        if (
            Menu.getValue("autoPlay") &&
            !Input.keys["ShiftLeft"] &&
            !AutoPusher.autoPushing &&
            !AttackManager.oneTicker.tapMode
        ) {
            return ModManager.autoPlayMoveDir;
        }
        return this.lastMoveDir;
    }

    static getMoveDir(peek = false) {
        const action = AttackManager.currentAttackAction;

        if (action && action.reason === "oneTick") {
            const mode = action.tickMode!;
            const ang = ModManager.enemyData.angle;
            return mode === "away" ? ang + Math.PI : mode === "stop" ? null : ang;
        }

        if (AttackManager.oneTicker.tapMode) {
            return AttackManager.oneTicker.getMoveDir(peek);
        }

        if (AutoPusher.autoPushing) {
            return AutoPusher.moveDir;
        }

        if (Menu.getValue("autoPlay") && !Input.keys["ShiftLeft"]) {
            return ModManager.autoPlayMoveDir;
        }

        return Client.lastMoveDir;
    }

    private static checkAngleCollision(moveDir: number) {
        const pool = ObjectManager.pool;
        const player = Client.player;

        if (!pool.closeObjects.length) return false;

        const realPos = player.real_position;
        const finalProjection = this.finalProjectBuf;
        const project = this.project(player, moveDir, false, this.decentGearBuf, this.projectBuf, finalProjection);
        const minX = Math.min(realPos.x, project.x, finalProjection.x);
        const maxX = Math.max(realPos.x, project.x, finalProjection.x);
        const minY = Math.min(realPos.y, project.y, finalProjection.y);
        const maxY = Math.max(realPos.y, project.y, finalProjection.y);
        const reach = Math.max(maxX - minX, maxY - minY) + PLAYER_RADIUS;
        const closeObjects = pool.placementCandidates(realPos, reach, finalProjection);
        if (!closeObjects.length) return false;
        const shouldIgnoreMyTeleports = Menu.getValue("safeWalkIgnoreMyTps");
        const safeWalkIgnoreAllyBoostPads = Menu.getValue("safeWalkIgnoreAllyBoostPads");
        const cactusMinY = ScriptConfig.MAP_SIZE - ScriptConfig.SNOW_BIOME_TOP;
        const sameProjection = project.x === finalProjection.x &&
            project.y === finalProjection.y;

        for (let i = 0, len = closeObjects.length; i < len; i++) {
            const gameObject = closeObjects[i];
            const isCactus = gameObject.type === 1 && gameObject.y >= cactusMinY;
            const boostSpeed = gameObject.boostSpeed;
            const teleport = gameObject.teleport;

            if (!isCactus && !gameObject.dmg && !boostSpeed && !teleport) continue;

            const scale = PLAYER_RADIUS + gameObject.getScale();
            const x = gameObject.x;
            const y = gameObject.y;

            if (
                x < minX - scale || x > maxX + scale ||
                y < minY - scale || y > maxY + scale
            ) continue;

            if (
                !isCactus &&
                !(boostSpeed && !safeWalkIgnoreAllyBoostPads) &&
                !(teleport && !shouldIgnoreMyTeleports) &&
                Client.isFriendly(gameObject.ownerSID ?? -1)
            ) continue;

            if (
                lineInCircle(realPos, project, gameObject, scale) ||
                (!sameProjection && lineInCircle(realPos, finalProjection, gameObject, scale))
            ) {
                return true;
            }
        }

        return false;
    }

    static reset() {
        this.lastMoveDir = null;
        this.sentMovePacket = false;
    }

    static onInputChange() {
        if (!Client.alive || !Client.player || Client.player.health <= 0) return;
        if (!(Client.socket instanceof Socket) || Client.socket.readyState !== WebSocket.OPEN) return;

        if (
            AttackManager.currentAttackAction?.reason === "oneTick" ||
            AttackManager.oneTicker.tapMode ||
            AutoPusher.autoPushing ||
            (Menu.getValue("autoPlay") && !Input.keys["ShiftLeft"])
        ) {
            return;
        }

        let moveDir = Client.lastMoveDir;
        if (typeof moveDir === "number" && Menu.getValue("safeWalk") && !Input.keys["ShiftLeft"]) {
            if (this.checkAngleCollision(moveDir)) {
                moveDir = null;
            }
        }

        this.move(moveDir, true);
    }

    static main() {
        if (!Client.player || Client.player.health <= 0) {
            this.lastMoveDir = null;
            this.sentMovePacket = false;
            return;
        }

        let moveDir = this.getMoveDir();
        let safetyStop = false;
        this.sentMovePacket = false;

        if (typeof moveDir === "number" && Menu.getValue("safeWalk") && !Input.keys["ShiftLeft"]) {
            try {
                if (this.checkAngleCollision(moveDir)) {
                    ModManager.activityList.push("moveStop");
                    moveDir = null;
                    safetyStop = true;
                }
            } catch (error) {
                this.move(null, false, true);
                throw error;
            }
        }

        this.move(moveDir, false, safetyStop);
    }
}