import GameObject from "@constants/GameObject";
import items, { Weapon } from "@constants/items";
import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import CombatController from "@core/mod/combat/core/CombatController";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import BreakerUtils from "@core/mod/defense/utils/BreakerUtils";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import getAngleDist from "@utils/angle/getAngleDist";
import getDir from "@utils/angle/getDir";
import ScriptConfig from "@utils/config/ScriptConfig";
import withinDist from "@utils/geometry/withinDist";

export default class ObjectBreaker {
    static gameObjectQueue: GameObject[] = [];

    static aimAngle = 0;
    static isObjectBreaking = false;
    private static targetObject = new GameObject(0, 0, 0, 0, 0, 0, 0);
    private static midPoint = { x: 0, y: 0 };
    private static readonly otherTargets: GameObject[] = [];

    /** True when a no-Tank primary hit reduces the remaining hits needed by `bestBreakId`. */
    static isFreePrimaryChip(id: number, bestBreakId: number, health: number): boolean {
        if (id === bestBreakId || id >= 9) return false;
        const player = Client.player;
        const primaryNoTankDmg = BreakerUtils.getObjectDamage(player, 0, true);
        const beforeHits = BreakerUtils.hitsUntilBreak(player, bestBreakId, health);
        const afterHits = BreakerUtils.hitsUntilBreak(player, bestBreakId, Math.max(0, health - primaryNoTankDmg));
        return afterHits < beforeHits;
    }

    /** Weapon for this break hit: the primary when it can finish the target while the best weapon reloads,
     *  or on the free post-hit tick right after a secondary swing when a no-Tank primary hit saves a Hammer hit. */
    static getDoubleHitId(originalId: number, originalGroup: 0 | 1 | 2, targetObject: GameObject, allowTank = HatSystem.canUseHat(STORE_HAT_MAP.TANK_GEAR)): number {
        const player = Client.player;

        const primaryId = player.weapons[0];
        if (primaryId === originalId || player.getReload(originalGroup) === 1) return originalId;
        if (player.getReload(0) !== 1 || !BreakerUtils.isDoubleHitPrimary(primaryId, targetObject.id)) return originalId;
        if (!BreakerUtils.getObjectAttackDistance(player, targetObject, items.weapons[primaryId].range - 1)) return originalId;
        // Only count Tank Gear finish damage if we are actually allowed to equip Tank Gear this tick;
        // otherwise switching off Great Hammer pauses Hammer reload without finishing the target.
        const primaryFinishDmg = BreakerUtils.getObjectDamage(player, 0, !allowTank);
        const canBreak = primaryFinishDmg >= targetObject.health;
        if (canBreak) return primaryId;

        // Right after a secondary (Great Hammer) hit, it cannot reload on tick+1 anyway (tick - lastHit <= 1).
        // A quick primary hit (Katana, etc.) with Soldier on costs 0 Hammer reload ticks and saves a full Hammer cycle
        // on targets like a 500 HP pit trap (500 -> 252.5 -> 212.5 -> 0 instead of 500 -> 252.5 -> 5 -> 0).
        const freePostSecondaryTick = originalGroup === 1 &&
            ModManager.tick - player.weaponData.lastSecondaryTickHit <= 1;
        if (freePostSecondaryTick && this.isFreePrimaryChip(primaryId, originalId, targetObject.health)) {
            return primaryId;
        }
        return originalId;
    }

    /** Tank Gear (spdMult 0.3, no damage cut) only when it saves a hit; otherwise keep Soldier on. */
    static breakHat(id: number, health: number, bestBreakId = CombatController.bestWeaponForBreak()) {
        const player = Client.player;
        if (this.isFreePrimaryChip(id, bestBreakId, health)) return STORE_HAT_MAP.SOLDIER_HELMET;
        return BreakerUtils.hitsUntilBreak(player, id, health) < BreakerUtils.hitsUntilBreak(player, id, health, true)
            ? STORE_HAT_MAP.TANK_GEAR
            : STORE_HAT_MAP.SOLDIER_HELMET;
    }

    private static processPitSpikeModule(wpn: Weapon) {
        if (!Menu.getValue("objectBreaker:pit_spike")) return;

        this.isObjectBreaking = false;
        const player = Client.player;
        const nearestEnemy = ModManager.enemyData.nearest;
        if (!nearestEnemy) return;

        const enemyTrap = nearestEnemy.trap;
        if (!enemyTrap) return;

        const pool = ObjectManager.pool;
        const allSpikes = pool.allSpikes;
        for (let i = 0, len = allSpikes.length; i < len; i++) {
            const gameObject = allSpikes[i];

            if (Client.isTeam(nearestEnemy, gameObject.ownerSID ?? -1)) continue;
            if (withinDist(enemyTrap, gameObject, AutoPusher.AUTO_PUSH_DISTANCE + gameObject.scale)) return;
        }

        const playerPos = player.real_position;
        const nextPos = player.next_position;
        const attackRange = wpn.range - 1;
        const closeObjects = pool.placementCandidates(playerPos, wpn.range);
        const canAttackTrap = BreakerUtils.getObjectAttackDistance(player, enemyTrap, attackRange);
        const trapDir = canAttackTrap ? getDir(enemyTrap, playerPos) : 0;

        for (let i = 0, len = closeObjects.length; i < len; i++) {
            const gameObject = closeObjects[i];
            if (gameObject === enemyTrap) continue;
            if (!gameObject.active || gameObject.isGhost) continue;
            if (!gameObject.hasHealth || !Number.isFinite(gameObject.health)) continue;
            if (gameObject.dmg && !Client.isTeam(nearestEnemy, gameObject.ownerSID ?? -1)) continue;
            const scale = gameObject.scale;
            if (!withinDist(enemyTrap, gameObject, 75 + scale)) continue;
            if (!BreakerUtils.getObjectAttackDistance(player, gameObject, attackRange)) continue;

            const exclusionRadius = 30 + scale;
            if (withinDist(gameObject, playerPos, exclusionRadius)) continue;
            if (withinDist(gameObject, nextPos, exclusionRadius)) continue;

            if (canAttackTrap && getAngleDist(trapDir, getDir(gameObject, playerPos)) <= ScriptConfig.GATHER_ANGLE) continue;

            this.gameObjectQueue.push(gameObject);
        }
    }

    static main(): boolean {
        if (!Menu.getValue("walkBreaker")) return false;

        const player = Client.player;
        const playerPos = player.real_position;
        const bestWpnId = CombatController.bestWeaponForBreak();
        const bestWpnGroup: 0 | 1 = bestWpnId < 9 ? 0 : 1;
        const wpn = items.weapons[bestWpnId];
        const attackRange = wpn.range - 1;
        const closeObjects = ObjectManager.pool.placementCandidates(playerPos, wpn.range);
        const queue = this.gameObjectQueue;
        const others = this.otherTargets;
        queue.length = others.length = 0;

        for (let i = 0, len = closeObjects.length; i < len; i++) {
            const gameObject = closeObjects[i];
            if (!gameObject.active || gameObject.isGhost || !gameObject.hasHealth) continue;

            const isSpike = gameObject.dmg;
            if (!isSpike && !gameObject.teleport && !gameObject.boostSpeed && !gameObject.trap) continue;
            if (Client.isFriendly(gameObject.ownerSID ?? -1)) continue;
            if (!BreakerUtils.getObjectAttackDistance(player, gameObject, attackRange)) continue;

            if (isSpike) queue.push(gameObject);
            else others.push(gameObject);
        }

        // Preserve the old unshift order for spikes and arrival order for the rest.
        if (queue.length > 1) queue.reverse();
        for (let i = 0; i < others.length; i++) queue.push(others[i]);
        others.length = 0;
        this.isObjectBreaking = true;
        if (
            !this.gameObjectQueue.length &&
            (player.getReload(bestWpnGroup) === 1 || (bestWpnGroup !== 0 && player.getReload(0) === 1))
        ) {
            this.processPitSpikeModule(wpn);
        }
        if (!this.gameObjectQueue.length) return false;

        const currentTarget = this.gameObjectQueue[0];
        const toTarget = getDir(currentTarget, playerPos);
        this.aimAngle = toTarget;

        this.targetObject.id = currentTarget.id;
        this.targetObject.x = currentTarget.x;
        this.targetObject.y = currentTarget.y;
        this.targetObject.scale = currentTarget.scale;
        this.targetObject.health = currentTarget.health;

        const midPoint = this.midPoint;

        for (let i = 1, len = queue.length; i < len; i++) {
            const otherTarget = queue[i];

            midPoint.x = (currentTarget.x + otherTarget.x) / 2;
            midPoint.y = (currentTarget.y + otherTarget.y) / 2;

            const toMidpoint = getDir(midPoint, playerPos);
            if (!(getAngleDist(toMidpoint, toTarget) <= ScriptConfig.GATHER_ANGLE)) continue;

            const toOther = getDir(otherTarget, playerPos);
            if (!(getAngleDist(toMidpoint, toOther) <= ScriptConfig.GATHER_ANGLE)) continue;

            this.aimAngle = toMidpoint;
            this.targetObject.x = midPoint.x;
            this.targetObject.y = midPoint.y;
            this.targetObject.scale = Math.min(currentTarget.scale, otherTarget.scale);
            this.targetObject.health = Math.max(currentTarget.health, otherTarget.health);
            break;
        }

        const id = ObjectBreaker.getDoubleHitId(bestWpnId, bestWpnGroup, this.targetObject);

        // Aim immediately while reloading too, so SEND_AIM settles before the swing tick.
        CombatController.selectWeapon(id, true);
        if (player.getReload(id < 9 ? 0 : 1) === 1) {
            CombatController.requestHat(this.breakHat(id, this.targetObject.health), "breaker");
            CombatController.hitOnce();
        }

        return true;
    }
}
