import items from "@constants/items";
import Player from "@entities/Player";
import { accessoryMap, hatMap, STORE_HAT_MAP } from "@constants/store";
import Actions, { ActionPriority } from "@core/actions/Actions";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import MovementUtils from "@core/mod/defense/utils/MovementUtils";
import ObjectBreaker from "@core/mod/defense/modules/ObjectBreaker";
import DefenceController from "@core/mod/defense/threat/DefenceController";
import { tickState } from "@core/TickState";
import PacketTracker from "@core/utils/PacketTracker";
import Menu from "@menu/Menu";
import PacketMap from "@root/utils/socket/PacketMap";
import Keybinds from "@menu/Keybinds";
import ScriptConfig from "@utils/config/ScriptConfig";
import lineInCircle from "@utils/geometry/lineInCircle";
import { isCactusObject, isInWater, PLAYER_SCALE, SNOW_SPEED, WATER_CURRENT } from "@constants/world";
import type { Hat } from "@constants/store";
import type { Point } from "@mod-types/index";

export default class MovementManager {
    private static lastMoveDir: number | null = null;
    static sentMovePacket = false;

    /** 1.8.2 clears the server's moveDir when a player spawns, so the next direction must be sent again. */
    static onSpawn() {
        this.lastMoveDir = null;
    }

    /** Returns whether a packet went out (false: same direction as last time, or held back by Actions). */
    private static move(moveDir: number | null) {
        if (moveDir === this.lastMoveDir) return false;
        if (!Actions.send("movement", ActionPriority.escape, "move", PacketMap.CLIENT_TO_SERVER.MOVE, moveDir)) return false;
        this.lastMoveDir = moveDir;
        this.sentMovePacket = true;
        return true;
    }

    /** 1.8.2's ground multiplier for a hat where the player stands: snow (unless cold-immune) and water (unless water-immune). */
    static terrainSpeedMult(player: Player, skin: Hat | undefined) {
        const pos = player.real_position;
        let mult = pos.y <= ScriptConfig.SNOW_BIOME_TOP ? (skin?.coldM ? 1 : SNOW_SPEED) : 1;
        if (isInWater(pos.y, player.zIndex)) mult *= skin?.watrImm ? 0.75 : 0.33;
        return mult;
    }

    /**
     * Where `moveDir` takes the player by the next tick. With `withTerrain`, 1.8.2's snow and water slowdowns and the
     * river current are included (Safe Walk and SpikeGrader); without, plain ground.
     */
    static project(
        player: Player,
        moveDir: number,
        includeDecel?: boolean,
        customData?: [skinIndex: number | undefined, tailIndex: number | undefined, weaponIndex: number | undefined],
        withTerrain = false,
        // When `out` is passed, the returned point IS `out` and is overwritten on the next call; callers must not store it.
        out: Point = { x: 0, y: 0 }
    ) {
        const skinIndex = customData?.[0] ?? player.skinIndex;
        const tailIndex = customData?.[1] ?? player.tailIndex;
        const weaponIndex = customData?.[2] ?? player.weaponIndex;
        const delta = ScriptConfig.SERVER_UPDATE_SPEED;

        const wpn = items.weapons[weaponIndex];
        const skin = hatMap.get(skinIndex)!;
        const tail = accessoryMap.get(tailIndex)!;

        const spdMult =
            (player.buildIndex >= 0 ? 0.5 : 1) *
            (wpn?.spdMult || 1) *
            (skin ? skin.spdMult || 1 : 1) *
            (tail ? tail.spdMult || 1 : 1) *
            (withTerrain ? this.terrainSpeedMult(player, skin) : 1);

        const realPos = player.real_position;
        const momentumX = player.next_position.x - realPos.x;
        const momentumY = player.next_position.y - realPos.y;

        const accelDist = ScriptConfig.PLAYER_SPEED * spdMult * delta * delta;
        // The river pushes east like a second acceleration (× 0.4 with a water-immune hat).
        const current = withTerrain && isInWater(realPos.y, player.zIndex) ? WATER_CURRENT * (skin?.watrImm ? 0.4 : 1) * delta * delta : 0;
        const accelX = Math.cos(moveDir) * accelDist + current;
        const accelY = Math.sin(moveDir) * accelDist;

        let travelX: number;
        let travelY: number;

        if (includeDecel) {
            const frictionMult = MovementUtils.getFrictionMult(accelX, accelY, delta);

            travelX = momentumX + accelX * frictionMult;
            travelY = momentumY + accelY * frictionMult;
        } else {
            travelX = momentumX + accelX;
            travelY = momentumY + accelY;
        }

        out.x = realPos.x + travelX;
        out.y = realPos.y + travelY;
        return out;
    }

    static getMoveDir(peek = false) {
        const action = AttackManager.currentAttackAction;

        if (action && action.reason === "oneTick") {
            const mode = action.tickMode!;
            const ang = tickState.enemyData.angle;
            return mode === "away" ? ang + Math.PI : mode === "stop" ? null : ang;
        }

        if (AttackManager.oneTicker.tapMode) {
            return AttackManager.oneTicker.getMoveDir(peek);
        }

        // Advanced Defence escape: null unless "defenceSystem" and "defenceMovement" are on and we're escaping.
        if (DefenceController.escapeDir !== null) {
            return DefenceController.escapeDir;
        }

        if (AutoPusher.autoPushing) {
            return AutoPusher.moveDir;
        }

        // "Walk To Targets" (off by default): only set while we aren't moving by hand.
        if (ObjectBreaker.walkDir !== null && (Client.lastMoveDir === null || Client.lastMoveDir === undefined)) {
            return ObjectBreaker.walkDir;
        }

        return Client.lastMoveDir;
    }

    /** Hats Safe Walk considers: the Hat System's movement hats (booster, winter cap, flipper) and the one we wear. */
    private static readonly SPEED_HATS = [STORE_HAT_MAP.BOOSTER_HAT, STORE_HAT_MAP.WINTER_CAP, STORE_HAT_MAP.FLIPPER_HAT];

    /**
     * The hat that moves us fastest where we stand, so the projection is the farthest we could get: booster hat on
     * plain ground, winter cap in the snow, flipper hat in the water.
     */
    private static fastestHat(player: Player) {
        let best = player.skinIndex;
        let bestMult = -1;

        // The speed hats, then the one we wear, in that order (ties keep the first); no new list on every call.
        const hats = this.SPEED_HATS;
        for (let i = 0; i <= hats.length; i++) {
            const id = hats[i] ?? player.skinIndex;
            // Booster hat always counts, as before (Safe Walk assumed it whether owned or not); the others only if owned.
            if (id !== player.skinIndex && id !== STORE_HAT_MAP.BOOSTER_HAT && !player.skins[id]) continue;
            const skin = hatMap.get(id);
            const mult = (skin?.spdMult || 1) * this.terrainSpeedMult(player, skin);
            if (mult > bestMult) {
                best = id;
                bestMult = mult;
            }
        }

        return best;
    }

    /** Safe Walk's check: moving this way would run into an enemy spike, cactus, teleport or boost pad (Advanced Defence escape). */
    static isDirBlocked(moveDir: number) {
        return this.checkAngleCollision(moveDir);
    }

    private static checkAngleCollision(moveDir: number) {
        const closeObjects = ObjectManager.pool.closeObjects;
        const player = Client.player;

        const decentGear: [number, number, number] = [this.fastestHat(player), player.tailIndex, player.weaponIndex];

        const realPos = player.real_position;
        const project = this.project(player, moveDir, false, decentGear, true);
        const finalProjection = this.project(player, moveDir, true, decentGear, true);
        const shouldIgnoreMyTeleports = Menu.getValue("safeWalkIgnoreMyTps");
        const safeWalkIgnoreAllyBoostPads = Menu.getValue("safeWalkIgnoreAllyBoostPads");

        for (let i = 0; i < closeObjects.length; i++) {
            const gameObject = closeObjects[i];
            if (gameObject === undefined) continue;
            if (!gameObject.dmg && !gameObject.boostSpeed && !gameObject.teleport && !isCactusObject(gameObject)) continue;

            const isEnemy = !Client.isFriendly(gameObject.ownerSID ?? -1);
            const isSpike = gameObject.dmg;
            const isBoostPad = gameObject.boostSpeed && (safeWalkIgnoreAllyBoostPads ? isEnemy : true);
            const isCactus = isCactusObject(gameObject);

            const isDangerousObject = isCactus || (isSpike && isEnemy);
            const isTeleport = gameObject.teleport && (shouldIgnoreMyTeleports ? isEnemy : true);

            if (!isBoostPad && !isTeleport && !isDangerousObject) continue;

            const scale = PLAYER_SCALE + gameObject.getScale();
            const projectCollision = lineInCircle(realPos, project, gameObject, scale);
            const finalProjectCollision = lineInCircle(realPos, finalProjection, gameObject, scale);

            if (projectCollision || finalProjectCollision) {
                return true;
            }
        }

        return false;
    }

    /**
     * "Send Movement Instantly": a movement key changed between ticks. Normally the new direction only goes out with
     * the next server tick (main below), 0-111 ms later. This sends it now, but only when the keys are what steers us
     * (no one tick, tap mode or auto push in control), after the same Safe Walk check, and only when the packet budget
     * has room; otherwise the next tick sends it as before. The tick then sees it already sent and sends nothing.
     * Returns whether a packet was sent.
     */
    static sendNow() {
        if (!Menu.getValue("sendMovementInstantly")) return false;
        if (Client.mode === "replay" || !Client.player || !Client.isAlive) return false;

        let moveDir = this.getMoveDir(true);
        if (moveDir !== Client.lastMoveDir) return false; // a module steers this tick

        if (typeof moveDir === "number" && Menu.getValue("safeWalk") && !Keybinds.isDown("override") && this.checkAngleCollision(moveDir)) {
            moveDir = null;
        }
        if (moveDir === this.lastMoveDir) return false;
        if (PacketTracker.request("MOVE", 1) < 1) return false;

        return this.move(moveDir);
    }

    static main() {
        let moveDir = this.getMoveDir();
        this.sentMovePacket = false;

        try {
            if (typeof moveDir !== "number") return;
            if (!Menu.getValue("safeWalk")) return;
            if (Keybinds.isDown("override")) return;

            const activityList = tickState.activityList;
            const isBlocked = this.checkAngleCollision(moveDir);
            if (!isBlocked) return;

            activityList.push("moveStop");
            moveDir = null;
        } finally {
            this.move(moveDir);
        }
    }
}
