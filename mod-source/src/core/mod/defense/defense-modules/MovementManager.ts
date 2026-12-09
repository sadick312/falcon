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
import { Input } from "@ui/Hook";
import ScriptConfig from "@utils/config/ScriptConfig";
import lineInCircle from "@utils/geometry/lineInCircle";

export default class MovementManager {
    private static lastMoveDir: number | null = null;
    static sentMovePacket = false;

    private static move(moveDir: number | null) {
        if (moveDir === this.lastMoveDir) return;
        this.lastMoveDir = moveDir;
        this.sentMovePacket = true;
        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.MOVE, moveDir);
    }

    private static decentGearBuf: [number, number, number] = [STORE_HAT_MAP.BOOSTER_HAT, 0, 0];
    private static projectBuf: Point = { x: 0, y: 0 };
    private static finalProjectBuf: Point = { x: 0, y: 0 };

    static project(
        player: Player,
        moveDir: number,
        includeDecel?: boolean,
        customData?: [skinIndex: number | undefined, tailIndex: number | undefined, weaponIndex: number | undefined],
        out?: Point
    ) {
        // Our own speed next tick follows the equips we already sent, not the 1-2 tick old server echo
        const isMe = player === Client.player;
        const skinIndex = customData?.[0] ?? (isMe ? HatSystem.wornHat() : player.skinIndex);
        const tailIndex = customData?.[1] ?? (isMe ? HatSystem.wornTail() : player.tailIndex);
        const weaponIndex = customData?.[2] ?? player.weaponIndex;
        const delta = ScriptConfig.SERVER_UPDATE_SPEED;

        const wpn = items.weapons[weaponIndex];
        const skin = hatMap.get(skinIndex)!;
        const tail = accessoryMap.get(tailIndex)!;

        const spdMult = (player.buildIndex >= 0 ? .5 : 1) * (wpn?.spdMult || 1) *
            (skin ? (skin.spdMult || 1) : 1) *
            (tail ? (tail.spdMult || 1) : 1);

        const realPos = player.real_position;
        const momentumX = player.next_position.x - realPos.x;
        const momentumY = player.next_position.y - realPos.y;

        const accelDist = ScriptConfig.PLAYER_SPEED * spdMult * delta * delta;
        const accelX = Math.cos(moveDir) * accelDist;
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

        if (out) {
            out.x = realPos.x + travelX;
            out.y = realPos.y + travelY;
            return out;
        }

        return { x: realPos.x + travelX, y: realPos.y + travelY };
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

        return Client.lastMoveDir;
    }

    private static checkAngleCollision(moveDir: number) {
        const closeObjects = ObjectManager.pool.closeObjects;
        const player = Client.player;

        const decentGear = this.decentGearBuf;
        decentGear[1] = HatSystem.wornTail();
        decentGear[2] = player.weaponIndex;

        const realPos = player.real_position;
        const project = this.project(player, moveDir, false, decentGear, this.projectBuf);
        const finalProjection = this.project(player, moveDir, true, decentGear, this.finalProjectBuf);
        const shouldIgnoreMyTeleports = Menu.getValue("safeWalkIgnoreMyTps");
        const safeWalkIgnoreAllyBoostPads = Menu.getValue("safeWalkIgnoreAllyBoostPads");

        for (let i = 0; i < closeObjects.length; i++) {
            const gameObject = closeObjects[i];

            const isEnemy = !Client.isFriendly(gameObject.ownerSID ?? -1);
            const isSpike = gameObject.dmg;
            const isBoostPad = gameObject.boostSpeed && (safeWalkIgnoreAllyBoostPads ? isEnemy : true);
            const isCactus = gameObject.type === 1 && gameObject.y >= ScriptConfig.MAP_SIZE - ScriptConfig.SNOW_BIOME_TOP;

            const isDangerousObject = isCactus || (isSpike && isEnemy);
            const isTeleport = gameObject.teleport && (shouldIgnoreMyTeleports ? isEnemy : true);

            if (!isBoostPad && !isTeleport && !isDangerousObject)
                continue;

            const scale = PLAYER_RADIUS + gameObject.getScale();
            const projectCollision = lineInCircle(realPos, project, gameObject, scale);
            const finalProjectCollision = lineInCircle(realPos, finalProjection, gameObject, scale);

            if (projectCollision || finalProjectCollision) {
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
            Menu.getValue("autoPlay")
        ) {
            return;
        }

        let moveDir = Client.lastMoveDir;
        if (typeof moveDir === "number" && Menu.getValue("safeWalk") && !Input.keys["ShiftLeft"]) {
            if (this.checkAngleCollision(moveDir)) {
                moveDir = null;
            }
        }

        this.move(moveDir);
    }

    static main() {
        if (!Client.player || Client.player.health <= 0) {
            this.lastMoveDir = null;
            this.sentMovePacket = false;
            return;
        }

        let moveDir = this.getMoveDir();
        this.sentMovePacket = false;

        try {
            if (typeof moveDir !== "number") return;
            if (!Menu.getValue("safeWalk")) return;
            if (Input.keys["ShiftLeft"]) return;

            const activityList = ModManager.activityList;
            const isBlocked = this.checkAngleCollision(moveDir);
            if (!isBlocked) return;

            activityList.push("moveStop");
            moveDir = null;
        } finally {
            this.move(moveDir);
        }
    }
}