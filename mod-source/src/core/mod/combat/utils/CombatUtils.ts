import items, { WEAPON_ID_MAP } from "@constants/items";
import Player from "@constants/Player";
import { STORE_ACCESSORY_MAP, STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import MovementUtils from "@core/mod/defense/utils/MovementUtils";
import { Point } from "@mod-types/index";
import { PlayerSimulationState } from "@simulation/SimulationStates";
import getDir from "@utils/angle/getDir";
import ScriptConfig from "@utils/config/ScriptConfig";
import lineInRect from "@utils/geometry/lineInRect";

export default class CombatUtils {
    static isAttackPrimary(id: number) {
        return WEAPON_ID_MAP.SHORT_SWORD === id || WEAPON_ID_MAP.KATANA === id || WEAPON_ID_MAP.POLEARM === id;
    }

    static isAntiBullablePrimary(id: number) {
        return WEAPON_ID_MAP.KATANA === id || WEAPON_ID_MAP.POLEARM === id;
    }

    static getMonkeyDamage(dmg: number, isProjectile: boolean = false) {
        if (isProjectile) return dmg;
        return dmg * (HatSystem.wornTail() === STORE_ACCESSORY_MAP.MONKEY_TAIL ? .2 : 1);
    }

    static canTurretHit(victim: Player) {
        const playerPos = Client.player.real_position;
        const victimPos = victim.real_position;
        const minX = Math.min(playerPos.x, victimPos.x);
        const maxX = Math.max(playerPos.x, victimPos.x);
        const minY = Math.min(playerPos.y, victimPos.y);
        const maxY = Math.max(playerPos.y, victimPos.y);
        const closeObjects = ObjectManager.pool.closeObjects;

        for (let i = 0, len = closeObjects.length; i < len; i++) {
            const gameObject = closeObjects[i];
            if (gameObject.ignoreCollision || gameObject.layer < 1) continue;

            const tmpScale = gameObject.getScale();
            if (
                gameObject.x + tmpScale < minX ||
                gameObject.x - tmpScale > maxX ||
                gameObject.y + tmpScale < minY ||
                gameObject.y - tmpScale > maxY
            ) continue;

            if (lineInRect(
                gameObject.x - tmpScale, gameObject.y - tmpScale,
                gameObject.x + tmpScale, gameObject.y + tmpScale,
                playerPos.x, playerPos.y,
                victimPos.x, victimPos.y
            )) {
                return false;
            }
        }

        return true;
    }

    static getCombatDistance(a: Player | PlayerSimulationState, b: Player | PlayerSimulationState, range: number, useNextPosition?: boolean) {
        const HITBOX_OFFSET = 63;
        const totalRange = range + HITBOX_OFFSET;

        const posA = a instanceof Player ? useNextPosition ? a.next_position : a.real_position : a;
        const posB = b instanceof Player ? useNextPosition ? b.next_position : b.real_position : b;

        const dx = posA.x - posB.x;
        const dy = posA.y - posB.y;

        return (dx * dx + dy * dy) <= (totalRange * totalRange);
    }

    static projectKnockback(
        player: Player, source: Player,
        force: number, ignore: boolean = false,
        factorFriction: boolean = false
    ): Point | undefined {
        if (player.trap) return;

        const delta = ScriptConfig.SERVER_UPDATE_SPEED;
        const playerPos = player.real_position;
        const dir = getDir(playerPos, source.real_position);
        const totalForce = (Number(ignore) * .3) + force;
        const totalDelta = totalForce * delta;

        let accelX = Math.cos(dir) * totalDelta;
        let accelY = Math.sin(dir) * totalDelta;

        if (factorFriction) {
            const frictionMult = MovementUtils.getFrictionMult(accelX, accelY, delta);

            accelX *= frictionMult;
            accelY *= frictionMult;
        }

        return {
            x: playerPos.x + accelX,
            y: playerPos.y + accelY
        };
    }

    static soldierRound(player: Player, dmg: number) {
        return player.skinIndex === STORE_HAT_MAP.SOLDIER_HELMET ? dmg * .75 : dmg;
    }

    static canAttack(victim: Player, attacker: Player, weaponId: number) {
        const range = items.weapons[weaponId].range;
        return this.getCombatDistance(attacker, victim, range);
    }
}