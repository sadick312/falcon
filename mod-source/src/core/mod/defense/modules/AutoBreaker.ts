import GameObject from "@constants/GameObject";
import items, { LIST_ID_MAP, WEAPON_ID_MAP } from "@constants/items";
import Player from "@constants/Player";
import { STORE_ACCESSORY_MAP, STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import PlayerStateManager from "@core/logic/players/core/PlayerStateManager";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import CombatController from "@core/mod/combat/core/CombatController";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import ObjectBreaker from "@core/mod/defense/modules/ObjectBreaker";
import BreakerUtils from "@core/mod/defense/utils/BreakerUtils";
import BreakPlanner from "@core/mod/defense/utils/BreakPlanner";
import DefenseUtils from "@core/mod/defense/utils/DefenseUtils";
import HealerUtils from "@core/mod/defense/utils/HealerUtils";
import ObjectUtils from "@core/mod/defense/utils/ObjectUtils";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import { Point } from "@mod-types/index";
import AngleFinder, { FinderOptions } from "@placing/AngleFinder";
import { Input } from "@ui/Hook";
import getAngleDist from "@utils/angle/getAngleDist";
import getDir from "@utils/angle/getDir";
import ScriptConfig from "@utils/config/ScriptConfig";
import getDistSq from "@utils/geometry/getDistSq";
import getMagSq from "@utils/geometry/getMagSq";
import withinDist from "@utils/geometry/withinDist";
import placeDistance, { PLAYER_RADIUS } from "@utils/geometry/placeDistance";

export type BreakerDecision = "none" | "reload" | "tank" | "soldier" | "chip" | "wait" | "reloadChip";

export interface AutoBreakerInternal {
    replaceSpike: boolean;
    replaceTrap: boolean;
    trapBreakFaster: boolean;
    isConsidering: boolean;
    /** Trap we are in (-1: none) and the break target's health. */
    targetSid: number;
    targetHp: number;
    decision: BreakerDecision;
    /** Why a swing went without Tank Gear: "", "noTank", "tankRisk", "forcedHat", "antiPreHit" or "noGain". */
    reason: string;
    weapon: number;
    /** DefenseSystem worst case next update on Tank Gear, and whether it is below our health. */
    tankRisk: number;
    tankSafe: boolean;
    /** Planner: ticks until the breaking swing (-1: not planned) and plan() calls this tick. */
    estBreakTicks: number;
    planRuns: number;
}

export default class AutoBreaker {
    static aimAngle = 0;

    static allSpikesBuffer: GameObject[] = [];
    private static allKatanaSpikesBuffer: GameObject[] = [];
    private static readonly spikeDistBuf: number[] = [];
    private static readonly katanaDistBuf: number[] = [];
    private static targetObject = new GameObject(0, 0, 0, 0, 0, 0, 0);
    private static useKatana = false;
    static lastRejectedTank = -Infinity;

    private static insertSorted(buffer: GameObject[], dists: number[], obj: GameObject, distSq: number) {
        let i = buffer.length;
        while (i > 0 && dists[i - 1] > distSq) {
            buffer[i] = buffer[i - 1];
            dists[i] = dists[i - 1];
            i--;
        }
        buffer[i] = obj;
        dists[i] = distSq;
    }

    private static readonly INSERTION_LIMIT = 16;
    private static readonly mergeObjects: GameObject[] = [];
    private static readonly mergeDistances: number[] = [];

    private static sortSpikeBuffer(buffer: GameObject[], dists: number[]) {
        const count = buffer.length;
        const leftObjects = this.mergeObjects;
        const leftDistances = this.mergeDistances;

        // Stable bottom-up merge using reusable storage for the left run.
        for (let width = 1; width < count; width *= 2) {
            // The insertion-sorted prefix already contains sorted runs.
            const firstRun = width < this.INSERTION_LIMIT
                ? this.INSERTION_LIMIT
                : 0;

            for (let start = firstRun; start + width < count; start += width * 2) {
                const middle = start + width;
                const end = Math.min(middle + width, count);

                if (dists[middle - 1] <= dists[middle]) continue;

                for (let i = 0; i < width; i++) {
                    leftObjects[i] = buffer[start + i];
                    leftDistances[i] = dists[start + i];
                }

                let left = 0;
                let right = middle;
                let out = start;

                while (left < width) {
                    if (right < end && dists[right] < leftDistances[left]) {
                        buffer[out] = buffer[right];
                        dists[out] = dists[right];
                        right++;
                    } else {
                        buffer[out] = leftObjects[left];
                        dists[out] = leftDistances[left];
                        left++;
                    }
                    out++;
                }
            }
        }

        // Release references to pooled game objects between scans.
        leftObjects.length = 0;
    }

    private static gatherAllSpikes(playerPos: Point, bestWpnId: number) {
        const allSpikesBuffer = this.allSpikesBuffer;
        const allKatanaSpikesBuffer = this.allKatanaSpikesBuffer;
        const spikeDists = this.spikeDistBuf;
        const katanaDists = this.katanaDistBuf;
        allSpikesBuffer.length = 0;
        allKatanaSpikesBuffer.length = 0;
        spikeDists.length = 0;
        katanaDists.length = 0;

        const allSpikes = ObjectManager.pool.allSpikes;
        const bestRange = items.weapons[bestWpnId].range - 1;
        const katanaRange = items.weapons[WEAPON_ID_MAP.KATANA].range - 1;
        const hasKatana = Client.player.weapons[0] === WEAPON_ID_MAP.KATANA;
        const insertionLimit = this.INSERTION_LIMIT;

        for (let i = 0, len = allSpikes.length; i < len; i++) {
            const gameObject = allSpikes[i];
            if (!gameObject.active || gameObject.isGhost || !gameObject.hasHealth) continue;
            const distSq = getDistSq(playerPos, gameObject);
            const bestReach = bestRange + gameObject.scale;
            const pushReach = gameObject.scale + AutoPusher.AUTO_PUSH_DISTANCE;
            let buffer: GameObject[];
            let dists: number[];

            if (distSq < bestReach * bestReach && distSq <= pushReach * pushReach) {
                buffer = allSpikesBuffer;
                dists = spikeDists;
            } else {
                if (!hasKatana || allSpikesBuffer.length !== 0) continue;

                const katanaReach = katanaRange + gameObject.scale;
                if (!(distSq < katanaReach * katanaReach)) continue;

                buffer = allKatanaSpikesBuffer;
                dists = katanaDists;
            }

            if (Client.isFriendly(gameObject.ownerSID ?? -1)) continue;
            if (buffer.length < insertionLimit) {
                this.insertSorted(buffer, dists, gameObject, distSq);
            } else {
                buffer.push(gameObject);
                dists.push(distSq);
            }
        }

        if (allSpikesBuffer.length > insertionLimit)
            this.sortSpikeBuffer(allSpikesBuffer, spikeDists);

        if (allSpikesBuffer.length === 0 && allKatanaSpikesBuffer.length > insertionLimit)
            this.sortSpikeBuffer(allKatanaSpikesBuffer, katanaDists);
    }

    private static setTarget(x: number, y: number, id: number, scale: number, health: number) {
        this.targetObject.x = x;
        this.targetObject.y = y;
        this.targetObject.id = id;
        // dmg is only set in the GameObject constructor; without this main() never saw a spike target
        this.targetObject.dmg = items.list[id]?.dmg ?? 0;
        this.targetObject.scale = scale;
        this.targetObject.health = health;
    }

    private static angleFinderOptions: FinderOptions = { replace: true, trap: true, budgetMlt: .75 };
    private static midPoint = { x: 0, y: 0 };
    private static shouldUseTankLate = false;

    private static isReplaceable(playerPos: Point, obj: GameObject) {
        const nearest = ModManager.enemyData.nearest;

        if (!nearest) return false;

        const buffer = AngleFinder.angleBuffer;
        let count = 0;

        // finally: if compute throws, the object must not stay a ghost (ignored) forever
        const wasGhost = obj.isGhost;
        obj.isGhost = true;
        try {
            count = AngleFinder.compute(nearest, this.angleFinderOptions);
        } finally {
            obj.isGhost = wasGhost;
        }

        const radius = PLAYER_RADIUS + obj.scale;

        for (let i = 0; i < count; i++) {
            if (withinDist(playerPos, buffer[i], radius)) return true;
        }

        return false;
    }

    private static processKatanaSpikes(player: Player, trap: GameObject) {
        const nearestEnemy = ModManager.enemyData.nearest;
        if (!nearestEnemy) return;

        if (player.weapons[0] !== WEAPON_ID_MAP.KATANA) return;
        if (!this.allKatanaSpikesBuffer.length) return;
        if (player.damages.length > 0 && this.targetObject.id !== LIST_ID_MAP.PIT_TRAP) return;

        const enemyPrimary = PlayerCombatManager.fetch(nearestEnemy, 0);
        if (enemyPrimary.reload !== 1) return;

        const spikeData = items.list[LIST_ID_MAP.SPINNING_SPIKES];
        const placementRadius = placeDistance(spikeData);
        const arcCount = ObjectUtils.getSpikeBounceArc(nearestEnemy, player, spikeData, trap.sid, placementRadius);
        if (arcCount === 0) return;

        const enemyPos = nearestEnemy.real_position;
        const playerPos = player.real_position;

        const myPositionalSpot = PlayerStateManager.placementMap.get(player.sid);
        const enemyPositionalSpot = PlayerStateManager.placementMap.get(nearestEnemy.sid);

        const sampleSteps = 5;
        const dt = ScriptConfig.SERVER_UPDATE_SPEED;
        const katanaSpikesBuffer = this.allKatanaSpikesBuffer;
        const spikeArcsBuffer = ObjectUtils.spikeArcBuffer;

        const enemyToPlayer = ModManager.enemyData.angle + Math.PI;
        const hitFirst = PlayerStateManager.updatesBefore(enemyPositionalSpot, myPositionalSpot);
        const knockX = hitFirst ? Math.cos(enemyToPlayer) * enemyPrimary.totalKnock * dt : 0;
        const knockY = hitFirst ? Math.sin(enemyToPlayer) * enemyPrimary.totalKnock * dt : 0;

        // Each projected position is independent of the candidate spike.
        // Preserve the original buffer order by retaining the lowest matching index.
        let bestIndex = katanaSpikesBuffer.length;

        for (let j = 0; j < arcCount && bestIndex > 0; j++) {
            const arc = spikeArcsBuffer[j];
            const start = arc[0];
            const end = arc[1];
            const step = (end - start) / sampleSteps;

            for (let k = 0; k <= sampleSteps && bestIndex > 0; k++) {
                const placeAngle = start + step * k;
                const dx = playerPos.x - (enemyPos.x + placementRadius * Math.cos(placeAngle));
                const dy = playerPos.y - (enemyPos.y + placementRadius * Math.sin(placeAngle));
                const distSq = dx * dx + dy * dy;
                let kbVelX = 1.5;
                let kbVelY = 0;

                if (distSq > 0) {
                    const inv = 1.5 / Math.sqrt(distSq);
                    kbVelX = dx * inv;
                    kbVelY = dy * inv;
                }

                const projX = playerPos.x + kbVelX * dt + knockX;
                const projY = playerPos.y + kbVelY * dt + knockY;

                for (let i = 0; i < bestIndex; i++) {
                    const spike = katanaSpikesBuffer[i];
                    const hitRadius = PLAYER_RADIUS + spike.scale;

                    if (getMagSq(projX - spike.x, projY - spike.y) <= hitRadius * hitRadius) {
                        bestIndex = i;
                        break;
                    }
                }
            }
        }

        const targetSpike = katanaSpikesBuffer[bestIndex];
        if (!targetSpike) return;

        const totalDamage = enemyPrimary.dmg * 1.5 + 45 + targetSpike.dmg;
        if (totalDamage * .75 < 100) return;
        this.useKatana = true;

        this.setTarget(
            targetSpike.x,
            targetSpike.y,
            targetSpike.id,
            targetSpike.scale,
            targetSpike.health
        );
    }

    private static processSpikes(player: Player, trap: GameObject, originalBestId: number) {
        const info = ModManager.brainState.breakerInternal;
        info.isConsidering = true;
        const spikes = this.allSpikesBuffer;
        const targetSpike = spikes[0];
        if (!targetSpike) return;

        const playerPos = player.real_position;
        const spikesHitsUntilBreak = BreakerUtils.hitsUntilBreak(player, originalBestId, targetSpike.health);
        const trapHitsUntilBreak = BreakerUtils.hitsUntilBreak(player, originalBestId, trap.health);

        const trapBreakFaster = trapHitsUntilBreak < spikesHitsUntilBreak;
        info.trapBreakFaster = trapBreakFaster;
        info.replaceTrap = false;
        info.replaceSpike = false;

        const fullGreatHammerHit = 247.5;

        if (targetSpike.playerDamageDealt < fullGreatHammerHit) {
            if (trap.playerDamageDealt >= fullGreatHammerHit) return false;

            if (trapHitsUntilBreak <= spikesHitsUntilBreak) {
                // Only needed when trap breaks at least as fast as the spike: AngleFinder.compute is the costliest call here
                const canEnemyReplaceTrap = this.isReplaceable(playerPos, trap);
                info.replaceTrap = canEnemyReplaceTrap;

                if (trapBreakFaster && !canEnemyReplaceTrap) return false;

                if (trapBreakFaster || !canEnemyReplaceTrap) {
                    const canEnemyReplaceSpike = this.isReplaceable(playerPos, targetSpike);
                    info.replaceSpike = canEnemyReplaceSpike;

                    if (canEnemyReplaceSpike) return false;
                }
            }
        }

        const midPoint = this.midPoint;
        const toTarget = spikes.length > 1 ? getDir(targetSpike, playerPos) : 0;

        for (let i = 1, len = spikes.length; i < len; i++) {
            const otherTarget = spikes[i];

            midPoint.x = (targetSpike.x + otherTarget.x) / 2;
            midPoint.y = (targetSpike.y + otherTarget.y) / 2;

            const toMidpoint = getDir(midPoint, playerPos);
            if (!(getAngleDist(toMidpoint, toTarget) <= ScriptConfig.GATHER_ANGLE)) continue;

            const toOther = getDir(otherTarget, playerPos);
            if (!(getAngleDist(toMidpoint, toOther) <= ScriptConfig.GATHER_ANGLE)) continue;

            this.setTarget(
                midPoint.x,
                midPoint.y,
                targetSpike.id,
                Math.min(targetSpike.scale, otherTarget.scale),
                Math.max(targetSpike.health, otherTarget.health)
            );
            return;
        }

        this.setTarget(
            targetSpike.x,
            targetSpike.y,
            targetSpike.id,
            targetSpike.scale,
            targetSpike.health
        );
    }

    /** Confirmed health of a second enemy trap that also holds us (0: none), and whether one swing hits both. */
    private static otherTrapHp = 0;
    private static midTrap = false;

    // A second enemy trap also touching us keeps us locked after the first breaks. If the midpoint lies inside
    // the gather arc of both (same rule as the spike pair in processSpikes), one swing hits both traps.
    // Otherwise the planner breaks them one after the other (hp2), so the estimate no longer jumps between
    // our trap's health and the larger of the two as the arc test flips.
    private static aimBetweenTraps(player: Player, trap: GameObject) {
        const playerPos = player.real_position;
        const traps = ObjectManager.pool.allTraps;
        const midPoint = this.midPoint;
        const toTrap = getDir(trap, playerPos);

        for (let i = 0, len = traps.length; i < len; i++) {
            const other = traps[i];
            if (other === trap || !other.active || other.isGhost) continue;
            // 50.5 = own trap radius in PlayerStateManager.checkPlayer
            if (!withinDist(playerPos, other, 50.5)) continue;
            if (Client.isTeam(player, other.ownerSID ?? -1)) continue;
            if (this.otherTrapHp === 0) this.otherTrapHp = other.health;

            midPoint.x = (trap.x + other.x) / 2;
            midPoint.y = (trap.y + other.y) / 2;
            const toMidpoint = getDir(midPoint, playerPos);
            if (!(getAngleDist(toMidpoint, toTrap) <= ScriptConfig.GATHER_ANGLE)) continue;
            if (!(getAngleDist(toMidpoint, getDir(other, playerPos)) <= ScriptConfig.GATHER_ANGLE)) continue;

            this.otherTrapHp = other.health;
            this.midTrap = true;
            this.setTarget(midPoint.x, midPoint.y, LIST_ID_MAP.PIT_TRAP, 50, Math.max(trap.health, other.health));
            return;
        }
    }

    /**
     * Trapped, and ordinary hit modules (AutoAttacker, push/knockback, shame grind) should leave the hit to the
     * breaker: a spike is next to us, or Combat "Break Trap First" is on with Auto Break. Explicit in-trap
     * instakill options keep their own gates.
     */
    static yieldsToBreaker() {
        if (!Client.player.trap) return false;
        return this.allSpikesBuffer.length > 0 || (!!Menu.getValue("trapBreakFirst") && !!Menu.getValue("autoBreak"));
    }

    /**
     * Trapped with Auto Break on and Katana as the only break weapon: kill modules would take every hit and the trap
     * would never be hit. Escape first; AutoAttacker may still take a hit its sim says kills. Polearm kept as is (user choice).
     */
    static katanaEscape() {
        return !!Client.player.trap && !!Menu.getValue("autoBreak") && CombatController.bestWeaponForBreak() === WEAPON_ID_MAP.KATANA;
    }

    static hasAdjacentSpike() {
        const allSpikesBuffer = this.allSpikesBuffer;
        if (!allSpikesBuffer.length) return false;

        const player = Client.player;
        const nextPos = player.next_position;
        const realPos = player.real_position;

        for (let i = 0, len = allSpikesBuffer.length; i < len; i++) {
            const spike = allSpikesBuffer[i];
            const scale = spike.scale;

            if (
                withinDist(nextPos, spike, scale + PLAYER_RADIUS) ||
                withinDist(realPos, spike, scale + 36)
            ) return true;
        }

        return false;
    }

    private static antiPreHitRejects = 0;

    private static shouldUseTank() {
        const nearby = ModManager.enemyData.nearby;
        const player = Client.player;
        const usePatternRec = !!Menu.getValue("usePatternRec");

        if (player.damages.length > 0) this.antiPreHitRejects = 0;

        let oneShotThreat = false;
        const checkLatePre = usePatternRec && this.shouldUseTankLate && player.shameCount < 4;

        for (let i = 0, len = nearby.length; i < len; i++) {
            const enemy = nearby[i];
            const primary = PlayerCombatManager.fetch(enemy, 0);
            if (primary.reload !== 1) continue;
            if (primary.dmg * 1.5 + 45 < 100) continue;
            const profile = enemy.profilingData;
            if (usePatternRec && profile.preHitAttacks === 0 &&
                (DefenseSystem.preHitChances > 1 || profile.latePreHitAttacks > 1)) continue;

            oneShotThreat = true;
            if (!checkLatePre) break;
            if (profile.checkLateHit && profile.latePreHitAttacks < 2) {
                this.shouldUseTankLate = false;
                return false;
            }
        }

        if (ModManager.tick - this.lastRejectedTank < 2) return true;
        if (!oneShotThreat) return true;
        if (!usePatternRec && this.antiPreHitRejects >= 1) return true;

        if (this.hasAdjacentSpike()) {
            this.lastRejectedTank = ModManager.tick;
            this.antiPreHitRejects++;
            return false;
        }

        return true;
    }

    /** Projectile part of the last breakerTankRisk(): shots that land next update and are gone after it. */
    private static projectileRisk = 0;
    /** Last tick a ready swing waited one tick for Tank Gear; never twice in a row (no open-ended wait). */
    private static tankWaitTick = -1;

    /**
     * Damage Tank Gear can really take next update while breaking (TrapBreaker only; DefenseSystem is unchanged):
     * projectiles already landing, building turrets and our own spike contact, plus each nearby enemy's single
     * best action within one walk: one swing (Bull, or Turret on top), one Turret shot, or one spike placed on us.
     * Left out on purpose, to break sooner: one enemy hitting and placing a spike in the same update, and
     * pattern-recognition guesses. Each enemy counts once, so several enemies still add up.
     */
    static breakerTankRisk() {
        const player = Client.player;
        const proj = player.projDamages;
        let projSum = 0;
        for (let i = 0, len = proj.length; i < len; i++) projSum += proj[i];
        if (DefenseSystem.isBeingBowInstaed) projSum = Math.max(projSum, 135);
        this.projectileRisk = projSum;

        let risk = projSum + player.turretThreats * 25 + Math.max(0, player.next_state.spikeDamages);
        let ruby = false;
        const nearby = ModManager.enemyData.nearby;
        for (let i = 0, len = nearby.length; i < len; i++) {
            const enemy = nearby[i];
            const primary = PlayerCombatManager.fetch(enemy, 0);
            const secondary = PlayerCombatManager.fetch(enemy, 1);
            const turret = PlayerCombatManager.fetch(enemy, 2);
            const turretDmg = HealerUtils.isReloadThreat(turret.reload, ScriptConfig.TURRET_GEAR_RELOAD) &&
                DefenseUtils.isInLineOfSight(enemy, turret) ? 25 : 0;
            // Same multiplier rule as DefenseSystem.processEnemy: Monkey Tail on means no Bull this update.
            const mult = enemy.skinIndex !== STORE_HAT_MAP.BULL_HELMET && enemy.tailIndex === STORE_ACCESSORY_MAP.MONKEY_TAIL ? 1 : 1.5;
            const hasHammer = primary.id === WEAPON_ID_MAP.TOOL_HAMMER;
            let best = turretDmg;

            // Reach after one walk (logged death: Turret shot, then Bull Polearm from 206-232 px = 104.65 on Tank).
            if (HealerUtils.isReloadThreat(primary.reload, primary.reloadSpeed) && DefenseUtils.isInTankReach(player, enemy, primary)) {
                const dmg = hasHammer ? items.weapons[WEAPON_ID_MAP.POLEARM].dmg : primary.dmg;
                best = Math.max(best, dmg * mult, dmg + turretDmg);
            }
            if (!hasHammer && secondary.dmg > 0 && HealerUtils.isReloadThreat(secondary.reload, secondary.reloadSpeed) &&
                DefenseUtils.isInTankReach(player, enemy, secondary) && DefenseUtils.isInLineOfSight(enemy, secondary)) {
                const dmg = secondary.dmg;
                const ranged = typeof items.weapons[secondary.id].projectile === "number";
                best = Math.max(best, ranged ? dmg + turretDmg : Math.max(dmg * mult, dmg + turretDmg));
            }
            if (enemy.placePotential.onMeBufferIndex > 0) {
                const spikeId = enemy.weaponData.primary === WEAPON_ID_MAP.TOOL_HAMMER ? LIST_ID_MAP.SPIKES : enemy.spikeId;
                best = Math.max(best, items.list[spikeId]?.dmg ?? 45);
            }
            if (primary.variant === 3 || (secondary.id === WEAPON_ID_MAP.GREAT_HAMMER && secondary.variant === 3)) ruby = true;
            risk += best;
        }

        return ruby ? risk + 5 : risk;
    }

    /** Late check for HatSystem: the breaker's Tank Gear is still below our health. */
    static isTankSafeNow() {
        const hp = Client.player.health;
        return Number.isFinite(hp) && this.breakerTankRisk() < hp;
    }

    static currentBestGroup: 0 | 1 | 2 = 0;
    private static baseBestId = 0;
    // Trap the Tank / anti pre-hit memory belongs to; a new trap starts clean. The object, not its sid:
    // the server reuses sids, and a trap placed again on the same sid is a new trap at full health.
    private static trapRef: GameObject | null = null;

    private static entryTick = 0;

    // Keep the first ordinary attack opportunity with Break Trap First off.
    // A missed trap swing must not let the same attacker take every reload.
    static reservePrimaryForEscape(): boolean {
        const player = Client.player;
        if (!player.trap || !Menu.getValue("autoBreak") || this.trapRef !== player.trap) return false;
        const id = CombatController.bestWeaponForBreak();
        return (id === WEAPON_ID_MAP.POLEARM || id === WEAPON_ID_MAP.DAGGERS ||
            (id === WEAPON_ID_MAP.GREAT_HAMMER && this.currentBestGroup === 0)) &&
            player.weaponData.lastPrimaryTickHit >= this.entryTick;
    }

    static reset() {
        this.allSpikesBuffer.length = this.allKatanaSpikesBuffer.length = 0;
        this.useKatana = false;
        this.currentBestGroup = this.baseBestId = this.aimAngle = 0;
        ObjectBreaker.gameObjectQueue.length = 0;
        ObjectBreaker.isObjectBreaking = false;
        ObjectBreaker.aimAngle = 0;
        this.resetTrapState(null);
    }

    private static resetTrapState(trap: GameObject | null) {
        this.trapRef = trap;
        this.otherTrapHp = 0;
        this.midTrap = false;
        this.entryTick = ModManager.tick;
        this.shouldUseTankLate = false;
        this.lastRejectedTank = -Infinity;
        this.antiPreHitRejects = 0;
    }

    /**
     * Primary that may swing between Great Hammer swings: Katana or Daggers (user rule), plus the Polearm on Poison
     * Spikes at 4+ shame (BreakerUtils.isDoubleHitPrimary). -1 without a Great Hammer, in Katana spike mode (the
     * Katana is the main weapon there) or out of range.
     */
    private static chipWeapon(player: Player, mainId: number) {
        if (this.useKatana || mainId !== WEAPON_ID_MAP.GREAT_HAMMER) return -1;
        const primary = player.weapons[0];
        const target = this.targetObject;
        const allowed = primary === WEAPON_ID_MAP.KATANA || primary === WEAPON_ID_MAP.DAGGERS ||
            (primary === WEAPON_ID_MAP.POLEARM && BreakerUtils.isDoubleHitPrimary(primary, target.id));
        if (!allowed || !items.weapons[primary]) return -1;
        return BreakerUtils.getObjectAttackDistance(player, target, items.weapons[primary].range - 1) ? primary : -1;
    }

    /**
     * Fills the planner with the target, the main weapon and the chip weapon (chipId -1: none). A spike target is
     * followed by the trap, so the plan ends at the escape (Katana spike mode keeps its own single-target rule).
     */
    private static fillPlan(player: Player, mainId: number, chipId: number) {
        const inp = BreakPlanner.input;
        const mainGroup: 0 | 1 = mainId < 9 ? 0 : 1;
        const mainMs = player.getReloadSpeed(mainId);
        const trap = player.trap;
        inp.hp = this.targetObject.health;
        // Spike first, then our trap; or our trap, then a second trap the same swing cannot reach.
        inp.hp2 = trap && !this.useKatana && this.targetObject.id !== LIST_ID_MAP.PIT_TRAP ? trap.health
            : this.midTrap ? 0 : this.otherTrapHp;
        inp.mainSoldier = BreakerUtils.getObjectDamage(player, mainGroup, true);
        inp.mainTank = BreakerUtils.getObjectDamage(player, mainGroup);
        inp.mainCycle = BreakPlanner.cycleTicks(mainMs);
        inp.mainLeft = BreakPlanner.ticksLeft(player.getReload(mainGroup), mainMs);
        inp.forceAction = -1;
        inp.allowChip = false;
        if (chipId < 0) {
            inp.chipSoldier = inp.chipTank = 0;
            return;
        }
        const chipMs = player.getReloadSpeed(chipId);
        inp.chipSoldier = BreakerUtils.getObjectDamage(player, 0, true);
        inp.chipTank = BreakerUtils.getObjectDamage(player, 0);
        inp.chipCycle = BreakPlanner.cycleTicks(chipMs);
        inp.chipLeft = BreakPlanner.ticksLeft(player.getReload(0), chipMs);
    }

    private static planTank = false;
    private static planTicks = -1;

    /**
     * First action of the earliest break. The chip weapon is only used when it breaks strictly sooner than the
     * main weapon alone: a chip that saves no swing still costs the main weapon a reload tick.
     */
    private static choose(tankNow: boolean, tankFrom: number, chipId: number) {
        const inp = BreakPlanner.input;
        inp.tankNow = tankNow;
        inp.tankFrom = tankFrom;
        inp.forceAction = -1;
        inp.allowChip = false;
        let ticks = BreakPlanner.plan();
        let action = BreakPlanner.firstAction;
        let tank = BreakPlanner.firstTank;

        if (chipId >= 0) {
            inp.allowChip = true;
            const withChip = BreakPlanner.plan();
            if (withChip < ticks) {
                ticks = withChip;
                action = BreakPlanner.firstAction;
                tank = BreakPlanner.firstTank;
            } else {
                inp.allowChip = false;
            }
        }

        this.planTank = tank;
        this.planTicks = ticks;
        return action;
    }

    /**
     * Tank Gear on this swing only if the break comes sooner than with Soldier, either with Tank Gear allowed later
     * or with no Tank Gear chance after this one (it is only verified for now). Uses the plan choose() kept.
     */
    private static tankSavesTime(action: number) {
        const inp = BreakPlanner.input;
        const tankFrom = inp.tankFrom;
        inp.forceAction = action;
        inp.forceTank = true;
        const withTank = BreakPlanner.plan();
        inp.forceTank = false;
        let saves = withTank < BreakPlanner.plan();

        if (!saves && tankFrom < BreakPlanner.NEVER) {
            inp.tankFrom = BreakPlanner.NEVER;
            inp.forceTank = true;
            const onlyNow = BreakPlanner.plan();
            inp.forceTank = false;
            saves = onlyNow < BreakPlanner.plan();
            inp.tankFrom = tankFrom;
        }

        inp.forceAction = -1;
        return saves;
    }

    static preTick() {
        const player = Client.player;
        if (!player.trap) {
            this.allSpikesBuffer.length = this.allKatanaSpikesBuffer.length = 0;
            if (this.trapRef) this.resetTrapState(null);
            return;
        }
        if (player.trap !== this.trapRef) this.resetTrapState(player.trap);
        const originalBestId = CombatController.bestWeaponForBreak();
        this.gatherAllSpikes(player.real_position, originalBestId);

        let bestWpnId = originalBestId;
        let bestWpnGroup: 0 | 1 = originalBestId < 9 ? 0 : 1;
        this.useKatana = false;

        this.setTarget(player.trap.x, player.trap.y, LIST_ID_MAP.PIT_TRAP, 50, player.trap.health);

        if (!Input.keys["ShiftLeft"]) {
            this.processSpikes(player, player.trap, originalBestId);
            if (!this.allSpikesBuffer.length) this.processKatanaSpikes(player, player.trap);

            if (this.useKatana) {
                bestWpnId = WEAPON_ID_MAP.KATANA;
                bestWpnGroup = 0;
            }
        }

        this.otherTrapHp = 0;
        this.midTrap = false;
        if (this.targetObject.id === LIST_ID_MAP.PIT_TRAP) this.aimBetweenTraps(player, player.trap);

        this.baseBestId = bestWpnId;

        // Weapon group the breaker swings this tick, for DefenseSystem's pre-hit check. Defense has not run yet,
        // so this plan assumes Tank Gear (if owned) is allowed; main() plans again with this tick's defense state.
        this.currentBestGroup = bestWpnGroup;
        const chipId = this.chipWeapon(player, bestWpnId);
        if (chipId >= 0 && player.getReload(0) === 1) {
            const ownsTank = !!player.skins[STORE_HAT_MAP.TANK_GEAR];
            this.fillPlan(player, bestWpnId, chipId);
            const action = this.choose(ownsTank, ownsTank ? 1 : BreakPlanner.NEVER, chipId);
            if (action === BreakPlanner.SWING_CHIP || action === BreakPlanner.HOLD_CHIP) this.currentBestGroup = 0;
        }
    }

    static main() {
        const player = Client.player;

        if (!Menu.getValue("autoBreak")) return false;
        if (!player.trap) {
            this.antiPreHitRejects = 0;
            return false;
        }

        const info = ModManager.brainState.breakerInternal;
        const mainId = this.baseBestId;
        const mainGroup: 0 | 1 = mainId < 9 ? 0 : 1;
        const chipId = this.chipWeapon(player, mainId);
        const mainReady = player.getReload(mainGroup) === 1;

        const hp = player.health;
        const risk = this.breakerTankRisk();
        const tankSafe = Number.isFinite(hp) && risk < hp;

        // Aim at the target even while reloading so SEND_AIM is settled before the hit tick.
        this.aimAngle = getDir(this.targetObject, player.real_position);
        CombatController.currentMode = this.targetObject.dmg ? "autobreakspike" : "autobreak";
        info.targetSid = player.trap.sid;
        // Confirmed health of the trap that holds us (the plan may use a spike or a two-trap target).
        info.targetHp = player.trap.health;
        info.tankRisk = risk;
        info.tankSafe = tankSafe;

        if (!mainReady && chipId < 0) {
            // No alternative weapon can finish earlier.
            this.currentBestGroup = mainGroup;
            CombatController.selectWeapon(mainId, true);
            CombatController.mustBeSoldier = false;
            CombatController.requestHat(STORE_HAT_MAP.SOLDIER_HELMET, "escape");
            info.decision = "reload";
            info.weapon = mainId;
            return true;
        }

        // Tank Gear needs a breaker risk (breakerTankRisk) below our health. Forced EMP and a Soldier forced by a
        // concrete threat (DefenseSystem.envSkinIndex) always win; a Soldier forced only because the summed worst
        // case reached our health gives way to Tank Gear on the swing (the user accepts that risk to break sooner).
        // Without Tank Gear now, a later chance is planned only when what blocks it lands this update
        // (projectiles, turrets): the planner then compares one tick of waiting with hitting now on Soldier.
        const ownsTank = !!player.skins[STORE_HAT_MAP.TANK_GEAR];
        const forced = HatSystem.forcedDefenseHat();
        const survivalSoldier = forced === STORE_HAT_MAP.SOLDIER_HELMET && DefenseSystem.envSkinIndex !== STORE_HAT_MAP.SOLDIER_HELMET;
        const hatAllowsTank = forced === STORE_HAT_MAP.IGNORE || forced === STORE_HAT_MAP.TANK_GEAR || survivalSoldier;
        const defenseAllowsTank = hatAllowsTank && tankSafe;
        const tankNow = ownsTank && defenseAllowsTank;
        const tick = ModManager.tick;
        const tankNext = !tankNow && ownsTank && hatAllowsTank && this.projectileRisk > 0 &&
            risk - this.projectileRisk < hp && this.tankWaitTick !== tick - 1;
        let forceSoldier = !defenseAllowsTank;
        let reason = !ownsTank ? "noTank" : !hatAllowsTank ? "forcedHat" : !tankSafe ? "tankRisk" : "";

        BreakPlanner.runs = 0;
        this.fillPlan(player, mainId, chipId);
        let action = this.choose(tankNow, tankNow || tankNext ? 1 : BreakPlanner.NEVER, chipId);
        let tank = this.planTank;
        const swingAction = action === BreakPlanner.SWING_MAIN || action === BreakPlanner.SWING_CHIP;

        if (tank && swingAction) {
            tank = this.tankSavesTime(action);
            if (!tank) {
                reason = "noGain";
            } else if (!this.shouldUseTank()) {
                // Anti pre-hit (kept): Tank Gear is refused this tick and allowed again next tick (lastRejectedTank),
                // so waiting one tick is a verified option. Plan it against hitting now with Soldier; a ready
                // chip weapon may swing in the waiting tick, which costs the Hammer nothing.
                action = this.choose(false, 1, chipId);
                tank = false;
                forceSoldier = true;
                reason = "antiPreHit";
                ModManager.activityList.push("antiPreHit");
            }
        }

        const swing = action === BreakPlanner.SWING_MAIN || action === BreakPlanner.SWING_CHIP;
        const useChip = action === BreakPlanner.SWING_CHIP || action === BreakPlanner.HOLD_CHIP;
        const id = useChip ? chipId : mainId;
        this.currentBestGroup = id < 9 ? 0 : 1;
        CombatController.selectWeapon(id, true);

        info.weapon = id;
        info.reason = tank ? "" : reason;
        info.estBreakTicks = this.planTicks >= BreakPlanner.NEVER ? -1 : this.planTicks;
        info.planRuns = BreakPlanner.runs;

        if (swing && tank) {
            if (survivalSoldier) {
                // This swing only: reload ticks go back to the normal defense (start() resets skinIndex).
                DefenseSystem.skinIndex = STORE_HAT_MAP.IGNORE;
                ModManager.activityList.push("breakerTankOverride");
            }
            this.shouldUseTankLate = true;
            CombatController.requestHat(STORE_HAT_MAP.TANK_GEAR, "escape");
            CombatController.mustBeSoldier = false;
            CombatController.hitOnce();
            info.decision = useChip ? "chip" : "tank";
            return true;
        }

        CombatController.requestHat(STORE_HAT_MAP.SOLDIER_HELMET, "escape");
        CombatController.mustBeSoldier = forceSoldier;

        if (swing) {
            if (forceSoldier) ModManager.activityList.push("soldierBreakHit");
            CombatController.hitOnce();
            info.decision = useChip ? "chip" : "soldier";
        } else if (mainReady) {
            // Holding a ready main weapon (verified Tank Gear wait, or reloading the chip weapon meanwhile):
            // no other module may swing in this tick.
            CombatController.suppressAttack();
            info.decision = useChip ? "reloadChip" : "wait";
            if (tankNext && !useChip) this.tankWaitTick = tick;
        } else {
            info.decision = useChip ? "reloadChip" : "reload";
        }

        return true;
    }
}
