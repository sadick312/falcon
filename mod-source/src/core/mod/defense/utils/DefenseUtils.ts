import Ai, { ais } from "@constants/Ai";
import items, { WEAPON_ID_MAP, WEAPON_VARIANT_MAP } from "@constants/items";
import Player from "@constants/Player";
import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import { WeaponFetchData } from "@core/logic/players/core/PlayerCombatManager";
import PlayerManager from "@core/logic/players/PlayerManager";
import getDistSq from "@utils/geometry/getDistSq";
import lineInRect from "@utils/geometry/lineInRect";
import ScriptConfig from "@utils/config/ScriptConfig";
import withinDist from "@utils/geometry/withinDist";

export default class DefenseUtils {
    static canUseEMP(enemy: Player) {
        const player = Client.player;
        const realPlayerPos = player.real_position;
        const realEnemyPos = enemy.real_position;
        const radiusSq = 490000;

        let smallestDistSq = Infinity;
        let closest: Ai | Player | undefined;

        const playersVisible = PlayerManager.players.visible.all;
        const playersLength = playersVisible.length;
        const enemySid = enemy.sid;
        const mySid = player.sid;

        for (let i = 0; i < playersLength; i++) {
            const entity = playersVisible[i];
            if (
                entity.sid === enemySid ||
                entity.sid === mySid ||
                entity.skinIndex === STORE_HAT_MAP.EMP_HELMET
            ) continue;

            const distSq = getDistSq(entity.real_position, realEnemyPos);
            if (!(distSq <= radiusSq && distSq < smallestDistSq)) continue;
            if (Client.isTeam(entity, enemySid)) continue;

            smallestDistSq = distSq;
            closest = entity;
            if (distSq === 0) break;
        }

        if (smallestDistSq > 0) {
            const animals = ais.all;
            for (let i = 0, len = animals.length; i < len; i++) {
                const entity = animals[i];
                if (!entity.visible) continue;

                const distSq = getDistSq(entity.real_position, realEnemyPos);
                if (!(distSq <= radiusSq && distSq < smallestDistSq)) continue;

                smallestDistSq = distSq;
                closest = entity;
                if (distSq === 0) break;
            }
        }

        if (closest && lineInRect(
            realPlayerPos.x - 35, realPlayerPos.y - 35,
            realPlayerPos.x + 35, realPlayerPos.y + 35,
            realEnemyPos.x, realEnemyPos.y,
            closest.real_position.x, closest.real_position.y
        )) {
            return false;
        }

        return true;
    }

    static isInLineOfSight(enemy: Player, projectileWeapon: WeaponFetchData) {
        const wpn = items.weapons[projectileWeapon.id];
        const isTurret = projectileWeapon.id === STORE_HAT_MAP.TURRET_GEAR;
        if (!isTurret && (!wpn || typeof wpn.projectile !== "number")) return true;

        const player = Client.player;
        const playerPos = player.real_position;

        const enemyPos = enemy.real_position;
        const enemyNextPos = enemy.next_position;
        const pool = ObjectManager.pool;
        if (!pool.closeObjects.length) return true;

        const playerDistSq = getDistSq(playerPos, enemyPos);
        const projData = items.projectiles[isTurret ? 1 : wpn.projectile!];
        if (!projData) return true;
        const projRange = projData.range ?? 700;
        const projIndx = projData.indx;
        if (!playerDistSq) return true;
        const rayScale = projRange / Math.sqrt(playerDistSq);
        const rayDx = (playerPos.x - enemyPos.x) * rayScale;
        const rayDy = (playerPos.y - enemyPos.y) * rayScale;
        const curEndX = enemyPos.x + rayDx;
        const curEndY = enemyPos.y + rayDy;
        const sameRay = enemyNextPos.x === enemyPos.x && enemyNextPos.y === enemyPos.y;
        const predEndX = enemyNextPos.x + rayDx;
        const predEndY = enemyNextPos.y + rayDy;

        const rayMinX = Math.min(enemyPos.x, curEndX, enemyNextPos.x, predEndX);
        const rayMaxX = Math.max(enemyPos.x, curEndX, enemyNextPos.x, predEndX);
        const rayMinY = Math.min(enemyPos.y, curEndY, enemyNextPos.y, predEndY);
        const rayMaxY = Math.max(enemyPos.y, curEndY, enemyNextPos.y, predEndY);

        const candidates = pool.queryBox(rayMinX, rayMinY, rayMaxX, rayMaxY);
        let currentBlocked = false;
        let predictedBlocked = sameRay;

        for (let i = 0, len = candidates.length; i < len; i++) {
            const gameObject = candidates[i];
            if (gameObject.ignoreCollision || projIndx > gameObject.layer) continue;

            const tmpScale = gameObject.getScale() - .05;
            const minX = gameObject.x - tmpScale;
            const maxX = gameObject.x + tmpScale;
            if (maxX < rayMinX || minX > rayMaxX) continue;
            const minY = gameObject.y - tmpScale;
            const maxY = gameObject.y + tmpScale;
            if (maxY < rayMinY || minY > rayMaxY) continue;
            if (getDistSq(gameObject, enemyPos) >= playerDistSq) continue;

            if (!currentBlocked) {
                currentBlocked = !!lineInRect(
                    minX, minY,
                    maxX, maxY,
                    enemyPos.x, enemyPos.y,
                    curEndX, curEndY
                );
            }

            if (!predictedBlocked) {
                predictedBlocked = !!lineInRect(
                    minX, minY,
                    maxX, maxY,
                    enemyNextPos.x, enemyNextPos.y,
                    predEndX, predEndY
                );
            }

            if (currentBlocked && predictedBlocked) {
                return false;
            }
        }

        return true;
    }

    private static fastestWeaponSpeed(player: Player) {
        if (player.trap && player.wasTrapped) return 0;
        const weapon = player.weaponData;
        return Math.max(items.weapons[weapon.primary]?.spdMult ?? 1, items.weapons[weapon.secondary]?.spdMult ?? 0);
    }

    static isInRange(player: Player, enemy: Player, weapon: WeaponFetchData) {
        const wpnData = items.weapons[weapon.id];
        const HITBOX_OFFSET = 63;

        if (typeof wpnData.projectile !== "undefined") return true;
        const enemyWeapon = enemy.weaponData;
        if (enemyWeapon.primary !== WEAPON_ID_MAP.POLEARM || enemyWeapon.primaryVariant < WEAPON_VARIANT_MAP.DIAMOND ||
            (!player.hadProjDamages && !player.projDamages.length)) {
            const range = wpnData.range + HITBOX_OFFSET;
            const playerPos = player.real_position;
            const playerNext = player.next_position;
            const enemyPos = enemy.real_position;
            const enemyNext = enemy.next_position;

            return withinDist(playerPos, enemyNext, range) ||
                withinDist(playerNext, enemyPos, range) ||
                withinDist(playerNext, enemyNext, range) ||
                withinDist(playerPos, enemyPos, range);
        }

        const playerPos = player.real_position;
        const enemyPos = enemy.real_position;

        const fastestPlayerWeapon = DefenseUtils.fastestWeaponSpeed(player);
        const fastestEnemyWeapon = DefenseUtils.fastestWeaponSpeed(enemy);
        const distSqBetween = getDistSq(playerPos, enemyPos);
        const dtSq = ScriptConfig.SERVER_UPDATE_SPEED * ScriptConfig.SERVER_UPDATE_SPEED;

        const boostMonkeyTailSpdBoost = 1.566;
        const enemyDt = fastestEnemyWeapon * boostMonkeyTailSpdBoost * dtSq * ScriptConfig.PLAYER_SPEED;
        const playerDt = fastestPlayerWeapon * boostMonkeyTailSpdBoost * dtSq * ScriptConfig.PLAYER_SPEED;
        const totalRange = wpnData.range + HITBOX_OFFSET + playerDt + enemyDt + 2;

        return distSqBetween <= (totalRange * totalRange);
    }

    /**
     * Worst-case reach for the Tank Gear check: the extended reach isInRange uses for diamond Polearm, for every
     * melee weapon. An enemy that walks one update while we are stuck can still land the hit Tank Gear would take.
     */
    static isInTankReach(player: Player, enemy: Player, weapon: WeaponFetchData) {
        const wpnData = items.weapons[weapon.id];
        if (!wpnData || typeof wpnData.projectile !== "undefined") return true;
        const dtSq = ScriptConfig.SERVER_UPDATE_SPEED * ScriptConfig.SERVER_UPDATE_SPEED;
        const move = (DefenseUtils.fastestWeaponSpeed(player) + DefenseUtils.fastestWeaponSpeed(enemy)) * 1.566 * dtSq * ScriptConfig.PLAYER_SPEED;
        const totalRange = wpnData.range + 63 + move + 2;
        return getDistSq(player.real_position, enemy.real_position) <= totalRange * totalRange || this.isInRange(player, enemy, weapon);
    }
}