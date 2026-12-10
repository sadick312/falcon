import Ai, { ais } from "@constants/Ai";
import items, { WEAPON_ID_MAP, WEAPON_VARIANT_MAP } from "@constants/items";
import Player from "@constants/Player";
import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import { WeaponFetchData } from "@core/logic/players/core/PlayerCombatManager";
import PlayerManager from "@core/logic/players/PlayerManager";
import getDir from "@utils/angle/getDir";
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

        for (let i = 0, len = playersLength + ais.all.length; i < len; i++) {
            const entity = playersVisible[i] || ais.all[i - playersLength];
            // out-of-view animals keep their last position: not real targets
            if (!entity.isPlayer && !entity.visible) continue;
            const isInvalidPlayer = entity.isPlayer && (
                entity.sid === enemy.sid || entity.sid === player.sid ||
                entity.skinIndex === STORE_HAT_MAP.EMP_HELMET ||
                Client.isTeam(entity, enemy.sid)
            );

            if (isInvalidPlayer) continue;

            const distSq = getDistSq(entity.real_position, realEnemyPos);

            if (distSq <= radiusSq && distSq < smallestDistSq) {
                smallestDistSq = distSq;
                closest = entity;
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
        if (wpn && typeof wpn.projectile !== "number") return true;

        const player = Client.player;
        const playerPos = player.real_position;

        const enemyPos = enemy.real_position;
        const enemyNextPos = enemy.next_position;
        const closeObjects = ObjectManager.pool.closeObjects;

        const tmpDir = getDir(playerPos, enemyPos);

        const playerDistSq = getDistSq(playerPos, enemyPos);
        const projData = items.projectiles[projectileWeapon.id === STORE_HAT_MAP.TURRET_GEAR ? 1 : wpn.projectile!];
        const projRange = projData.range ?? 700;
        const projIndx = projData.indx;
        const rayDx = Math.cos(tmpDir) * projRange;
        const rayDy = Math.sin(tmpDir) * projRange;
        const curEndX = enemyPos.x + rayDx;
        const curEndY = enemyPos.y + rayDy;
        const predEndX = enemyNextPos.x + rayDx;
        const predEndY = enemyNextPos.y + rayDy;

        for (let i = 0, len = closeObjects.length; i < len; i++) {
            const gameObject = closeObjects[i];
            if (gameObject.ignoreCollision || projIndx > gameObject.layer) continue;

            const distSq = getDistSq(gameObject, enemyPos);
            if (distSq >= playerDistSq) continue;

            const tmpScale = gameObject.getScale() - .05;

            if (!lineInRect(
                gameObject.x - tmpScale, gameObject.y - tmpScale,
                gameObject.x + tmpScale, gameObject.y + tmpScale,
                enemyPos.x, enemyPos.y,
                curEndX, curEndY
            )) continue;

            if (lineInRect(
                gameObject.x - tmpScale, gameObject.y - tmpScale,
                gameObject.x + tmpScale, gameObject.y + tmpScale,
                enemyNextPos.x, enemyNextPos.y,
                predEndX, predEndY
            )) {
                return false;
            }
        }

        return true;
    }

    static isInRange(player: Player, enemy: Player, weapon: WeaponFetchData) {
        const wpnData = items.weapons[weapon.id];
        const HITBOX_OFFSET = 63;

        if (typeof wpnData.projectile !== "undefined") return true;
        const doesNotHaveProjectiles = !player.hadProjDamages && !player.projDamages.length;

        if (enemy.weaponData.primary !== WEAPON_ID_MAP.POLEARM || enemy.weaponData.primaryVariant < WEAPON_VARIANT_MAP.DIAMOND || doesNotHaveProjectiles) {
            // not elegant but works :)
            return withinDist(player.real_position, enemy.next_position, wpnData.range + HITBOX_OFFSET) ||
                withinDist(player.next_position, enemy.real_position, wpnData.range + HITBOX_OFFSET) ||
                withinDist(player.next_position, enemy.next_position, wpnData.range + HITBOX_OFFSET) ||
                withinDist(player.real_position, enemy.real_position, wpnData.range + HITBOX_OFFSET);
        }

        const playerPos = player.real_position;
        const enemyPos = enemy.real_position;

        const playerPrimarySpd = items.weapons[player.weaponData.primary].spdMult ?? 1;
        const playerSecondarySpd = items.weapons[player.weaponData.secondary].spdMult ?? 1;

        const enemyPrimarySpd = items.weapons[enemy.weaponData.primary].spdMult ?? 1;
        const enemySecondarySpd = items.weapons[enemy.weaponData.secondary].spdMult ?? 1;

        const fastestPlayerWeapon = !player.trap || !player.wasTrapped ? Math.max(playerPrimarySpd, playerSecondarySpd) : 0;
        const fastestEnemyWeapon = !enemy.trap || !enemy.wasTrapped ? Math.max(enemyPrimarySpd, enemySecondarySpd) : 0;
        const distSqBetween = getDistSq(playerPos, enemyPos);
        const dtSq = ScriptConfig.SERVER_UPDATE_SPEED * ScriptConfig.SERVER_UPDATE_SPEED;

        const boostMonkeyTailSpdBoost = 1.566;
        const enemyDt = fastestEnemyWeapon * boostMonkeyTailSpdBoost * dtSq * ScriptConfig.PLAYER_SPEED;
        const playerDt = fastestPlayerWeapon * boostMonkeyTailSpdBoost * dtSq * ScriptConfig.PLAYER_SPEED;
        const totalRange = wpnData.range + HITBOX_OFFSET + playerDt + enemyDt + 2;

        return distSqBetween <= (totalRange * totalRange);
    }
}