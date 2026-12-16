import items, { WEAPON_ID_MAP } from "@constants/items";
import Player from "@constants/Player";
import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import ModManager from "@core/ModManager";
import ObjectManager from "@core/logic/ObjectManager";
import { PlayerSimulationState } from "@simulation/SimulationStates";
import lineInRect from "@utils/geometry/lineInRect";

export default class CombatUtils {
    static isAttackPrimary(id: number) {
        return WEAPON_ID_MAP.SHORT_SWORD === id || WEAPON_ID_MAP.KATANA === id || WEAPON_ID_MAP.POLEARM === id;
    }

    static isAntiBullablePrimary(id: number) {
        return WEAPON_ID_MAP.KATANA === id || WEAPON_ID_MAP.POLEARM === id;
    }

    /** True when raw damage kills the victim now: real health, and Soldier's x0.75 like the simulator applies. */
    static isLethal(victim: Player, rawDamage: number) {
        const health = victim.health;
        if (!(health > 0)) return false;
        return rawDamage * (victim.skinIndex === STORE_HAT_MAP.SOLDIER_HELMET ? .75 : 1) >= health;
    }

    private static sightTick = -1;
    private static sightTarget?: Player;
    private static clearSight = false;

    static canTurretHit(victim: Player) {
        // Combat modules run synchronously against one populated object pool.
        if (this.sightTick !== ModManager.tick || this.sightTarget !== victim) {
            this.clearSight = this.scanTurretLine(victim);
            this.sightTarget = victim;
            this.sightTick = ModManager.tick;
        }
        return this.clearSight;
    }

    private static scanTurretLine(victim: Player) {
        const playerPos = Client.player.real_position;
        const victimPos = victim.real_position;
        const minX = Math.min(playerPos.x, victimPos.x);
        const maxX = Math.max(playerPos.x, victimPos.x);
        const minY = Math.min(playerPos.y, victimPos.y);
        const maxY = Math.max(playerPos.y, victimPos.y);
        const closeObjects = ObjectManager.pool.closeObjects;

        for (let i = 0, len = closeObjects.length; i < len; i++) {
            const gameObject = closeObjects[i];
            if (!gameObject.active || gameObject.isGhost || gameObject.ignoreCollision || gameObject.layer < 1) continue;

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

    static canAttack(victim: Player, attacker: Player, weaponId: number) {
        const weapon = items.weapons[weaponId];
        return !!weapon && this.getCombatDistance(attacker, victim, weapon.range);
    }
}