import DefenseSystem from "@core/mod/defense/DefenseSystem";
import GameObject from "@constants/GameObject";
import items, { WEAPON_ID_MAP } from "@constants/items";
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



    /** Tank Gear may be worn on the next hit: no forced defense hat and no lethal worst case on Tank Gear. */
    static tankAllowed() {
        return HatSystem.canUseHat(STORE_HAT_MAP.TANK_GEAR) && DefenseSystem.isTankSafe();
    }

    /**
     * True when a no-Tank primary hit reduces the remaining hits needed by `bestBreakId`, counting those hits with
     * Tank Gear only when it is allowed (Tank damage under a forced Soldier made a useless Katana chip look free).
     */
    static isFreePrimaryChip(id: number, bestBreakId: number, health: number, allowTank = true): boolean {
        if (id === bestBreakId || id >= 9) return false;
        const player = Client.player;
        const primaryNoTankDmg = BreakerUtils.getObjectDamage(player, 0, true);
        const beforeHits = BreakerUtils.hitsUntilBreak(player, bestBreakId, health, !allowTank);
        const afterHits = BreakerUtils.hitsUntilBreak(player, bestBreakId, Math.max(0, health - primaryNoTankDmg), !allowTank);
        return afterHits < beforeHits;
    }

    /** Weapon for this break hit: the primary when it can finish the target while the best weapon reloads,
     *  or on the free post-hit tick right after a secondary swing when a no-Tank primary hit saves a Hammer hit. */
    static getDoubleHitId(originalId: number, originalGroup: 0 | 1 | 2, targetObject: GameObject, allowTank = ObjectBreaker.tankAllowed()): number {
        const player = Client.player;

        const primaryId = player.weapons[0];
        if (primaryId === originalId || player.getReload(originalGroup) === 1) return originalId;
        if (!BreakerUtils.isDoubleHitPrimary(primaryId, targetObject.id)) return originalId;
        const ready = player.getReload(0) === 1;
        const fastPrimary = originalGroup === 1 &&
            (primaryId === WEAPON_ID_MAP.KATANA || primaryId === WEAPON_ID_MAP.DAGGERS);
        if (!ready && (!fastPrimary || player.weaponIndex !== primaryId)) return originalId;
        if (!BreakerUtils.getObjectAttackDistance(player, targetObject, items.weapons[primaryId].range - 1)) return originalId;
        // Only count Tank Gear finish damage if we are actually allowed to equip Tank Gear this tick;
        // otherwise switching off Great Hammer pauses Hammer reload without finishing the target.
        const primaryFinishDmg = BreakerUtils.getObjectDamage(player, 0, !allowTank);
        const canBreak = primaryFinishDmg >= targetObject.health;
        if (!ready) {
            // Reload only a held finisher that will be ready before the Hammer.
            return canBreak && BreakerUtils.finishOffset(player, primaryId, targetObject.health, !allowTank) <
                BreakerUtils.finishOffset(player, originalId, targetObject.health, !allowTank) ? primaryId : originalId;
        }
        if (canBreak) return primaryId;

        // Right after a secondary (Great Hammer) hit: a quick primary hit (Katana, etc.) with Soldier on costs the
        // Hammer 1 reload tick (logs: Hammer 5595, Katana 5596, Hammer 5601 instead of 5600) and saves a full Hammer
        // cycle when it removes a Hammer hit, like a 500 HP pit trap (500 -> 252.5 -> 212.5 -> 0, not -> 5 -> 0).
        const freePostSecondaryTick = originalGroup === 1 &&
            ModManager.tick - player.weaponData.lastSecondaryTickHit <= 1;
        if (freePostSecondaryTick && this.isFreePrimaryChip(primaryId, originalId, targetObject.health, allowTank)) {
            return primaryId;
        }
        // A ready fast primary can finish a short two-hit sequence before
        // a nearly empty Hammer. Do not interrupt a free post-Hammer chip.
        if (!freePostSecondaryTick && fastPrimary &&
            targetObject.health <= 2 * primaryFinishDmg &&
            BreakerUtils.finishOffset(player, primaryId, targetObject.health, !allowTank) <
            BreakerUtils.finishOffset(player, originalId, targetObject.health, !allowTank)) return primaryId;
        return originalId;
    }

    /**
     * Tank Gear (spdMult 0.3, no damage cut) only when it saves a hit and is allowed (death logs: on Tank Gear, a
     * Turret shot and a Bull Polearm landed in one update = 104.65); otherwise keep Soldier on.
     */
    static breakHat(id: number, health: number, bestBreakId = CombatController.bestWeaponForBreak(), allowTank = ObjectBreaker.tankAllowed()) {
        const player = Client.player;
        if (!allowTank || this.isFreePrimaryChip(id, bestBreakId, health, allowTank)) return STORE_HAT_MAP.SOLDIER_HELMET;
        return BreakerUtils.hitsUntilBreak(player, id, health) < BreakerUtils.hitsUntilBreak(player, id, health, true)
            ? STORE_HAT_MAP.TANK_GEAR
            : STORE_HAT_MAP.SOLDIER_HELMET;
    }

    private static processPitSpikeModule(closeObjects: readonly GameObject[], attackRange: number) {
        if (!Menu.getValue("objectBreaker:pit_spike")) return;

        this.isObjectBreaking = false;
        const player = Client.player;
        const nearestEnemy = ModManager.enemyData.nearest;
        if (!nearestEnemy) return;

        const enemyTrap = nearestEnemy.trap;
        if (!enemyTrap) return;

        const allSpikes = ObjectManager.pool.allSpikes;
        for (let i = 0, len = allSpikes.length; i < len; i++) {
            const gameObject = allSpikes[i];

            if (withinDist(enemyTrap, gameObject, AutoPusher.AUTO_PUSH_DISTANCE + gameObject.scale) &&
                !Client.isTeam(nearestEnemy, gameObject.ownerSID ?? -1)) return;
        }

        const playerPos = player.real_position;
        const nextPos = player.next_position;
        const canAttackTrap = BreakerUtils.getObjectAttackDistance(playerPos, enemyTrap, attackRange);
        let trapDir: number | undefined;

        for (let i = 0, len = closeObjects.length; i < len; i++) {
            const gameObject = closeObjects[i];
            if (gameObject === enemyTrap) continue;
            if (!gameObject.active || gameObject.isGhost) continue;
            if (!gameObject.hasHealth || !Number.isFinite(gameObject.health)) continue;
            const scale = gameObject.scale;
            if (!withinDist(enemyTrap, gameObject, 75 + scale)) continue;
            if (!BreakerUtils.getObjectAttackDistance(playerPos, gameObject, attackRange)) continue;

            const exclusionRadius = 30 + scale;
            if (withinDist(gameObject, playerPos, exclusionRadius)) continue;
            if (withinDist(gameObject, nextPos, exclusionRadius)) continue;

            if (gameObject.dmg && !Client.isTeam(nearestEnemy, gameObject.ownerSID ?? -1)) continue;
            if (canAttackTrap) {
                trapDir ??= getDir(enemyTrap, playerPos);
                if (getAngleDist(trapDir, getDir(gameObject, playerPos)) <= ScriptConfig.GATHER_ANGLE) continue;
            }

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
            if (!BreakerUtils.getObjectAttackDistance(playerPos, gameObject, attackRange)) continue;
            if (Client.isFriendly(gameObject.ownerSID ?? -1)) continue;

            if (isSpike) queue.push(gameObject);
            else others.push(gameObject);
        }

        // Preserve the old unshift order for spikes and arrival order for the rest.
        if (queue.length > 1) queue.reverse();
        for (let i = 0; i < others.length; i++) queue.push(others[i]);
        others.length = 0;
        this.isObjectBreaking = true;
        if (
            !queue.length &&
            (player.getReload(bestWpnGroup) === 1 || (bestWpnGroup !== 0 && player.getReload(0) === 1))
        ) {
            this.processPitSpikeModule(closeObjects, attackRange);
        }
        if (!queue.length) return false;

        const currentTarget = queue[0];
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
