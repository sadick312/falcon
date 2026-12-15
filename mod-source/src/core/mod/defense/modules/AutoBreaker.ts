import GameObject from "@constants/GameObject";
import items, { LIST_ID_MAP, WEAPON_ID_MAP } from "@constants/items";
import Player from "@constants/Player";
import { STORE_HAT_MAP } from "@constants/store";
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

export interface AutoBreakerInternal {
    replaceSpike: boolean;
    replaceTrap: boolean;
    trapBreakFaster: boolean;
    isConsidering: boolean;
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
            if (Client.isFriendly(gameObject.ownerSID ?? -1)) continue;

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

    private static katanaSpikesSpikePosBuffer = { x: 0, y: 0 };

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
        const spikePos = this.katanaSpikesSpikePosBuffer;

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
                spikePos.x = enemyPos.x + placementRadius * Math.cos(placeAngle);
                spikePos.y = enemyPos.y + placementRadius * Math.sin(placeAngle);

                const dx = playerPos.x - spikePos.x;
                const dy = playerPos.y - spikePos.y;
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
        ModManager.brainState.breakerInternal.isConsidering = true;
        const targetSpike = this.allSpikesBuffer[0];
        if (!targetSpike) return;

        const playerPos = player.real_position;
        const spikesHitsUntilBreak = BreakerUtils.hitsUntilBreak(player, originalBestId, targetSpike.health);
        const trapHitsUntilBreak = BreakerUtils.hitsUntilBreak(player, originalBestId, trap.health);

        const trapBreakFaster = trapHitsUntilBreak < spikesHitsUntilBreak;
        const info = ModManager.brainState.breakerInternal;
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
        const toTarget = getDir(targetSpike, playerPos);

        for (let i = 1, len = this.allSpikesBuffer.length; i < len; i++) {
            const otherTarget = this.allSpikesBuffer[i];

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

    // A second enemy trap also touching us keeps us locked after the first breaks. If the midpoint lies inside
    // the gather arc of both (same rule as the spike pair in processSpikes), one swing hits both traps.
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

            midPoint.x = (trap.x + other.x) / 2;
            midPoint.y = (trap.y + other.y) / 2;
            const toMidpoint = getDir(midPoint, playerPos);
            if (!(getAngleDist(toMidpoint, toTrap) <= ScriptConfig.GATHER_ANGLE)) continue;
            if (!(getAngleDist(toMidpoint, getDir(other, playerPos)) <= ScriptConfig.GATHER_ANGLE)) continue;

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

    private static shouldUseTank(peek = false) {
        const nearby = ModManager.enemyData.nearby;
        const player = Client.player;
        const usePatternRec = !!Menu.getValue("usePatternRec");

        if (player.damages.length > 0) this.antiPreHitRejects = 0;

        let oneShotThreat = false;
        let checkingForLatePre = false;

        for (let i = 0, len = nearby.length; i < len; i++) {
            const enemy = nearby[i];
            const primary = PlayerCombatManager.fetch(enemy, 0);
            if (primary.reload !== 1) continue;
            if (primary.dmg * 1.5 + 45 < 100) continue;
            if (usePatternRec && enemy.profilingData.preHitAttacks === 0 && DefenseSystem.preHitChances > 1) continue;
            if (usePatternRec && enemy.profilingData.preHitAttacks === 0 && enemy.profilingData.latePreHitAttacks > 1) continue;

            oneShotThreat = true;
            if (usePatternRec && enemy.profilingData.checkLateHit && enemy.profilingData.latePreHitAttacks < 2 && player.shameCount < 4) {
                checkingForLatePre = true;
                break;
            }
        }

        if (checkingForLatePre && this.shouldUseTankLate) {
            if (!peek) this.shouldUseTankLate = false;
            return false;
        }

        if (ModManager.tick - this.lastRejectedTank < 2) return true;
        if (!oneShotThreat) return true;
        if (!usePatternRec && this.antiPreHitRejects >= 1) return true;

        if (this.hasAdjacentSpike()) {
            if (!peek) {
                this.lastRejectedTank = ModManager.tick;
                this.antiPreHitRejects++;
            }
            return false;
        }

        return true;
    }

    static currentBestGroup: 0 | 1 | 2 = 0;
    private static baseBestGroup: 0 | 1 | 2 = 0;
    private static baseBestId = 0;

    // ready ticks in a row where we skipped hitting the trap to keep the soldier helmet on
    private static holdOffTicks = 0;
    private static readonly MAX_HOLD_OFF_TICKS = 2;

    // The forced Soldier outlasted a whole hold-off: the enemy keeps the threat up. Until a ready tick without it
    // (or the trap is gone), hit with Soldier at once instead of losing 2 ticks before every hit (user report
    // 2026-12-10: breaker slows down with an enemy close). Soldier stays on either way, so safety is the same.
    private static underPressure = false;

    static reset() {
        this.allSpikesBuffer.length = this.allKatanaSpikesBuffer.length = 0;
        this.shouldUseTankLate = this.useKatana = false;
        this.currentBestGroup = this.baseBestGroup = this.baseBestId = this.aimAngle = 0;
        ObjectBreaker.gameObjectQueue.length = 0;
        ObjectBreaker.isObjectBreaking = false;
        ObjectBreaker.aimAngle = 0;
        this.holdOffTicks = 0;
        this.underPressure = false;
        this.lastRejectedTank = -Infinity;
        this.antiPreHitRejects = 0;
    }

    // Under constant pressure the hold-offs below repeat every tick and the trap never breaks
    // (seen in death logs). After a few, hit anyway with the soldier helmet kept on.
    private static holdOffOrHit(reason: string, hitNow = false) {
        CombatController.requestHat(STORE_HAT_MAP.SOLDIER_HELMET, "escape");
        CombatController.mustBeSoldier = true;
        ModManager.activityList.push(reason);

        if (hitNow || ++this.holdOffTicks > this.MAX_HOLD_OFF_TICKS) {
            this.holdOffTicks = 0;
            ModManager.activityList.push("soldierBreakHit");
            CombatController.hitOnce();
            return true;
        }
        CombatController.suppressAttack();
        return false;
    }

    static preTick() {
        const player = Client.player;
        const playerPos = Client.player.real_position;
        this.allSpikesBuffer.length = 0;

        if (!player.trap) {
            this.allKatanaSpikesBuffer.length = 0;
            this.holdOffTicks = 0;
            this.underPressure = false;
            this.shouldUseTankLate = false;
            this.lastRejectedTank = -Infinity;
            this.antiPreHitRejects = 0;
            return;
        }
        const originalBestId = CombatController.bestWeaponForBreak();
        this.gatherAllSpikes(playerPos, originalBestId);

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

        if (this.targetObject.id === LIST_ID_MAP.PIT_TRAP) this.aimBetweenTraps(player, player.trap);

        this.baseBestGroup = bestWpnGroup;
        this.baseBestId = bestWpnId;
        const id = ObjectBreaker.getDoubleHitId(bestWpnId, bestWpnGroup, this.targetObject);

        this.currentBestGroup = id < 9 ? 0 : 1;
    }

    static main() {
        const player = Client.player;

        if (!Menu.getValue("autoBreak")) return false;
        if (!player.trap) {
            this.holdOffTicks = 0;
            this.underPressure = false;
            this.antiPreHitRejects = 0;
            return false;
        }

        // Re-evaluate double-hit with this tick's fresh DefenseSystem hat state (preTick runs before DefenseSystem.start).
        const id = ObjectBreaker.getDoubleHitId(this.baseBestId, this.baseBestGroup, this.targetObject);
        const group: 0 | 1 = id < 9 ? 0 : 1;
        this.currentBestGroup = group;
        const bestWpnReload = player.getReload(group);

        // Aim at the target even while reloading so SEND_AIM is settled before the hit tick.
        this.aimAngle = getDir(this.targetObject, player.real_position);
        CombatController.currentMode = this.targetObject.dmg ? "autobreakspike" : "autobreak";
        CombatController.selectWeapon(id, true);

        if (bestWpnReload === 1) {
            // Tank Gear only pays off when it saves a hit. If it doesn't (target already weak, Tank not owned,
            // or a fast primary chip hit switched from Great Hammer that already saves a Hammer hit without Tank),
            // hit now with Soldier on: no hold-off, no pre-hit check, no hat swap.
            const bestBreakId = this.useKatana ? id : CombatController.bestWeaponForBreak();
            if (ObjectBreaker.breakHat(id, this.targetObject.health, bestBreakId) !== STORE_HAT_MAP.TANK_GEAR) {
                this.holdOffTicks = 0;
                CombatController.requestHat(STORE_HAT_MAP.SOLDIER_HELMET, "escape");
                CombatController.mustBeSoldier = false;
                CombatController.hitOnce();
                return true;
            }

            if (!HatSystem.canUseHat(STORE_HAT_MAP.TANK_GEAR)) {
                if (this.holdOffOrHit("tankHoldOff", this.underPressure)) this.underPressure = true;
                return true;
            }
            this.underPressure = false;

            if (!this.shouldUseTank()) {
                this.holdOffOrHit("antiPreHit");
                return true;
            }

            this.holdOffTicks = 0;
            this.shouldUseTankLate = true;
            // Tank saves a hit here (the Soldier cases returned above, incl. a primary double hit that breaks without Tank)
            CombatController.requestHat(STORE_HAT_MAP.TANK_GEAR, "escape");
            CombatController.mustBeSoldier = false;
            CombatController.hitOnce();
        } else {
            CombatController.mustBeSoldier = false;
            CombatController.requestHat(STORE_HAT_MAP.SOLDIER_HELMET, "escape");
        }

        return true;
    }
}
