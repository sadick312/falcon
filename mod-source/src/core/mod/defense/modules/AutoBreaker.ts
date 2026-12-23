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
    private static targetObject = new GameObject(0, 0, 0, 0, 0, 0, 0);
    private static useKatana = false;
    static lastRejectedTank = 0;

    private static gatherAllSpikes(playerPos: Point) {
        this.allSpikesBuffer.length = 0;
        this.allKatanaSpikesBuffer.length = 0;

        const allSpikes = ObjectManager.pool.allSpikes;
        const allSpikesBuffer = this.allSpikesBuffer;
        const allKatanaSpikesBuffer = this.allKatanaSpikesBuffer;
        const bestRange = items.weapons[CombatController.bestWeaponForBreak()].range - 1;
        const katanaRange = items.weapons[WEAPON_ID_MAP.KATANA].range - 1;
        // The katana list is only read by processKatanaSpikes, which needs a katana primary
        const hasKatana = Client.player.weapons[0] === WEAPON_ID_MAP.KATANA;

        for (let i = 0, len = allSpikes.length; i < len; i++) {
            const gameObject = allSpikes[i];
            if (!gameObject.hasHealth) continue;
            if (Client.isFriendly(gameObject.ownerSID ?? -1)) continue;

            const withinRange = BreakerUtils.getObjectAttackDistance(playerPos, gameObject, bestRange);
            if (withinRange) {
                if (withinDist(playerPos, gameObject, gameObject.scale + AutoPusher.AUTO_PUSH_DISTANCE)) allSpikesBuffer.push(gameObject);
            } else if (hasKatana && BreakerUtils.getObjectAttackDistance(playerPos, gameObject, katanaRange)) {
                allKatanaSpikesBuffer.push(gameObject);
            }
        }

        allSpikesBuffer.sort((a, b) => getDistSq(a, playerPos) - getDistSq(b, playerPos));
        allKatanaSpikesBuffer.sort((a, b) => getDistSq(a, playerPos) - getDistSq(b, playerPos));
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
        obj.isGhost = true;
        try {
            count = AngleFinder.compute(nearest, this.angleFinderOptions);
        } finally {
            obj.isGhost = false;
        }

        for (let i = 0; i < count; i++) {
            const item = buffer[i];
            if (withinDist(playerPos, item, PLAYER_RADIUS + obj.scale)) return true;
        }

        return false;
    }

    private static katanaSpikesSpikePosBuffer = { x: 0, y: 0 };

    private static processKatanaSpikes(player: Player, trap: GameObject) {
        const nearestEnemy = ModManager.enemyData.nearest;
        if (!nearestEnemy) return;

        if (player.weapons[0] !== WEAPON_ID_MAP.KATANA) return;
        if (player.damages.length > 0 && this.targetObject.id !== LIST_ID_MAP.PIT_TRAP) return;

        const enemyPrimary = PlayerCombatManager.fetch(nearestEnemy, 0);
        if (enemyPrimary.reload !== 1) return;

        const spikeData = items.list[LIST_ID_MAP.SPINNING_SPIKES];
        const arcCount = ObjectUtils.getSpikeBounceArc(nearestEnemy, player, spikeData, trap.sid);
        if (arcCount === 0) return;

        const enemyPos = nearestEnemy.real_position;
        const playerPos = player.real_position;

        const myPositionalSpot = PlayerStateManager.placementMap.get(player.sid);
        const enemyPositionalSpot = PlayerStateManager.placementMap.get(nearestEnemy.sid);
        const placementRadius = placeDistance(spikeData);

        const sampleSteps = 5;
        const dt = ScriptConfig.SERVER_UPDATE_SPEED;
        const katanaSpikesBuffer = this.allKatanaSpikesBuffer;
        const spikeArcsBuffer = ObjectUtils.spikeArcBuffer;

        const enemyToPlayer = ModManager.enemyData.angle + Math.PI;
        const enemyToPlayerCos = Math.cos(enemyToPlayer);
        const enemyToPlayerSin = Math.sin(enemyToPlayer);
        const spikePos = this.katanaSpikesSpikePosBuffer;

        let totalDamage = enemyPrimary.dmg * 1.5 + 45;
        let targetSpike: GameObject | undefined = undefined;

        for (let i = 0, len = katanaSpikesBuffer.length; i < len; i++) {
            const spike = katanaSpikesBuffer[i];
            const hitRadius = PLAYER_RADIUS + spike.scale;
            const hitRadiusSq = hitRadius * hitRadius;

            for (let j = 0; j < arcCount; j++) {
                const start = spikeArcsBuffer[j][0];
                const end = spikeArcsBuffer[j][1];
                const step = (end - start) / sampleSteps;

                for (let k = 0; k <= sampleSteps; k++) {
                    const placeAngle = start + step * k;
                    spikePos.x = enemyPos.x + placementRadius * Math.cos(placeAngle);
                    spikePos.y = enemyPos.y + placementRadius * Math.sin(placeAngle);

                    const kbDir = getDir(playerPos, spikePos);
                    const kbVelX = 1.5 * Math.cos(kbDir);
                    const kbVelY = 1.5 * Math.sin(kbDir);

                    let projX = playerPos.x + kbVelX * dt;
                    let projY = playerPos.y + kbVelY * dt;

                    if (PlayerStateManager.updatesBefore(enemyPositionalSpot, myPositionalSpot)) {
                        projX += enemyToPlayerCos * enemyPrimary.totalKnock * dt;
                        projY += enemyToPlayerSin * enemyPrimary.totalKnock * dt;
                    }

                    if (getMagSq(projX - spike.x, projY - spike.y) <= hitRadiusSq) {
                        totalDamage += spike.dmg;
                        targetSpike = spike;
                        break;
                    }
                }

                if (targetSpike) break;
            }

            if (targetSpike) break;
        }

        if (!targetSpike) return;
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
        // Only needed when a spike competes with the trap: AngleFinder.compute is the costliest call here
        const canEnemyReplaceTrap = this.isReplaceable(playerPos, trap);
        const spikesHitsUntilBreak = BreakerUtils.hitsUntilBreak(player, originalBestId, targetSpike.health);
        const trapHitsUntilBreak = BreakerUtils.hitsUntilBreak(player, originalBestId, trap.health);

        const trapBreakFaster = trapHitsUntilBreak < spikesHitsUntilBreak;
        const shouldStayWithTrap = trapBreakFaster && !canEnemyReplaceTrap;
        const canEnemyReplaceSpike = this.isReplaceable(playerPos, targetSpike);
        const fullGreatHammerHit = 247.5;

        ModManager.brainState.breakerInternal.replaceTrap = canEnemyReplaceTrap;
        ModManager.brainState.breakerInternal.replaceSpike = canEnemyReplaceSpike;
        ModManager.brainState.breakerInternal.trapBreakFaster = trapBreakFaster;

        if (targetSpike.playerDamageDealt < fullGreatHammerHit) {
            if (trap.playerDamageDealt >= fullGreatHammerHit) return false;
            if (canEnemyReplaceTrap && canEnemyReplaceSpike && trapBreakFaster) return false;
            if (!canEnemyReplaceTrap && canEnemyReplaceSpike && trapHitsUntilBreak === spikesHitsUntilBreak) return false;
            if (shouldStayWithTrap) return false;
        }

        const midPoint = this.midPoint;
        const toTarget = getDir(targetSpike, playerPos);

        for (let i = 1, len = this.allSpikesBuffer.length; i < len; i++) {
            const otherTarget = this.allSpikesBuffer[i];
            const toOther = getDir(otherTarget, playerPos);

            midPoint.x = (targetSpike.x + otherTarget.x) / 2;
            midPoint.y = (targetSpike.y + otherTarget.y) / 2;

            const toMidpoint = getDir(midPoint, playerPos);
            const canAttackCurrent = getAngleDist(toMidpoint, toTarget) <= ScriptConfig.GATHER_ANGLE;
            const canAttackOther = getAngleDist(toMidpoint, toOther) <= ScriptConfig.GATHER_ANGLE;

            if (otherTarget && canAttackCurrent && canAttackOther) {
                this.setTarget(
                    midPoint.x,
                    midPoint.y,
                    targetSpike.id,
                    Math.min(targetSpike.scale, otherTarget.scale),
                    Math.max(targetSpike.health, otherTarget.health)
                );
                return;
            }
        }

        this.setTarget(
            targetSpike.x,
            targetSpike.y,
            targetSpike.id,
            targetSpike.scale,
            targetSpike.health
        );
    }

    private static shouldUseTank(peek = false) {
        const allSpikesBuffer = this.allSpikesBuffer;
        const nearby = ModManager.enemyData.nearby;
        const player = Client.player;

        let oneShotThreat = false;
        let checkingForLatePre = false;

        for (let i = 0, len = nearby.length; i < len; i++) {
            const enemy = nearby[i];
            const primary = PlayerCombatManager.fetch(enemy, 0);
            if (primary.reload !== 1) continue;
            if (primary.dmg * 1.5 + 45 < 100) continue;
            if (enemy.profilingData.preHitAttacks === 0 && DefenseSystem.preHitChances > 1) continue;
            if (enemy.profilingData.preHitAttacks === 0 && enemy.profilingData.latePreHitAttacks > 1) continue;

            if (enemy.profilingData.checkLateHit && enemy.profilingData.latePreHitAttacks < 2 && player.shameCount < 4) {
                checkingForLatePre = true;
            }

            oneShotThreat = true;
            break;
        }

        if (checkingForLatePre && this.shouldUseTankLate) {
            if (!peek) this.shouldUseTankLate = false;
            return false;
        }

        if (ModManager.tick - this.lastRejectedTank < 2) return true;
        if (!oneShotThreat) return true;

        for (let i = 0; i < allSpikesBuffer.length; i++) {
            const spike = allSpikesBuffer[i];
            const willHitSpike = withinDist(player.next_position, spike, spike.scale + PLAYER_RADIUS);
            const isHittingSpike = withinDist(player.real_position, spike, spike.scale + 36);

            if (!willHitSpike && !isHittingSpike) continue;
            if (!peek) this.lastRejectedTank = ModManager.tick;
            return false;
        }

        return true;
    }

    static currentBestGroup: 0 | 1 | 2 = 0;
    static currentBestId = 0;

    // ready ticks in a row where we skipped hitting the trap to keep the soldier helmet on
    private static holdOffTicks = 0;
    private static readonly MAX_HOLD_OFF_TICKS = 2;

    // The forced Soldier outlasted a whole hold-off: the enemy keeps the threat up. Until a ready tick without it
    // (or the trap is gone), hit with Soldier at once instead of losing 2 ticks before every hit (user report
    // 2026-12-10: breaker slows down with an enemy close). Soldier stays on either way, so safety is the same.
    private static underPressure = false;

    // Under constant pressure the hold-offs below repeat every tick and the trap never breaks
    // (seen in death logs). After a few, hit anyway with the soldier helmet kept on.
    private static holdOffOrHit(reason: string, hitNow = false) {
        CombatController.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
        CombatController.mustBeSoldier = true;
        ModManager.activityList.push(reason);

        if (hitNow || ++this.holdOffTicks > this.MAX_HOLD_OFF_TICKS) {
            this.holdOffTicks = 0;
            ModManager.activityList.push("soldierBreakHit");
            CombatController.hitOnce();
            return true;
        }
        return false;
    }

    /** A Soldier hit now leaves fewer Tank hits, so it is worth as much as the Tank hit we would wait for. */
    private static soldierHitHelps(id: number) {
        const player = Client.player;
        const health = this.targetObject.health;
        const damage = BreakerUtils.getObjectDamage(player, id < 9 ? 0 : 1, true);
        return BreakerUtils.hitsUntilBreak(player, id, health - damage) < BreakerUtils.hitsUntilBreak(player, id, health);
    }

    /**
     * Fast Trap Break: under a held threat, take off the forced Soldier for the one Tank hit that breaks the trap.
     * Risk: if the enemy hits on that same tick, Soldier is missing. Never against a shot already in the air
     * or an enemy who was seen timing our break hits.
     */
    private static canFinishWithTank(id: number) {
        const threatIsHeld = this.underPressure || this.holdOffTicks >= this.MAX_HOLD_OFF_TICKS;
        if (!threatIsHeld || DefenseSystem.soldierForProjectile) return false;
        if (this.targetObject.id !== LIST_ID_MAP.PIT_TRAP) return false;
        if (BreakerUtils.hitsUntilBreak(Client.player, id, this.targetObject.health) !== 1) return false;

        const nearby = ModManager.enemyData.nearby;
        for (let i = 0, len = nearby.length; i < len; i++) {
            if (nearby[i].profilingData.preHitAttacks > 0) return false;
        }
        return true;
    }

    private static hitWithTank() {
        this.holdOffTicks = 0;
        CombatController.skinIndex = STORE_HAT_MAP.TANK_GEAR;
        CombatController.mustBeSoldier = false;
        CombatController.hitOnce();
    }

    static preTick() {
        const player = Client.player;
        const playerPos = Client.player.real_position;
        this.allSpikesBuffer.length = 0;

        if (!player.trap) return;
        this.gatherAllSpikes(playerPos);

        const originalBestId = CombatController.bestWeaponForBreak();

        let bestWpnId = originalBestId;
        let bestWpnGroup = CombatController.bestWeaponForBreak("group");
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

        const id = ObjectBreaker.getDoubleHitId(bestWpnId, bestWpnGroup, this.targetObject);

        this.currentBestGroup = id < 9 ? 0 : 1;
        this.currentBestId = id;
    }

    static main() {
        const player = Client.player;

        if (!Menu.getValue("autoBreak")) return false;
        if (!player.trap) {
            this.holdOffTicks = 0;
            this.underPressure = false;
            return false;
        }

        const group = this.currentBestGroup;
        const id = this.currentBestId;
        const bestWpnReload = player.getReload(group);

        CombatController.selectWeapon(id, true);
        CombatController.currentMode = this.targetObject.dmg ? "autobreakspike" : "autobreak";

        if (bestWpnReload === 1) {
            this.aimAngle = getDir(this.targetObject, player.real_position);

            // Tank Gear only pays off when it saves a hit. If it doesn't (target already weak, Tank not owned),
            // hit now with Soldier on: no hold-off, no pre-hit check, no hat swap. Before, an enemy close by
            // cost up to 2 ticks per hit here waiting for a Tank Gear hit that changed nothing.
            if (ObjectBreaker.breakHat(id, this.targetObject.health) !== STORE_HAT_MAP.TANK_GEAR) {
                this.holdOffTicks = 0;
                CombatController.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
                CombatController.mustBeSoldier = false;
                CombatController.hitOnce();
                return true;
            }

            const fastBreak = !!Menu.getValue("fastTrapBreak");
            const hitNow = fastBreak && this.soldierHitHelps(id);

            if (fastBreak && !HatSystem.allowHatSwitch()) {
                if (this.canFinishWithTank(id)) {
                    DefenseSystem.skinIndex = STORE_HAT_MAP.IGNORE;
                    ModManager.activityList.push("tankFinish");
                    this.hitWithTank();
                    return true;
                }

                if (hitNow) {
                    this.holdOffOrHit("tankHoldOff", true);
                    return true;
                }
            }

            if (!HatSystem.allowHatSwitch()) {
                if (this.holdOffOrHit("tankHoldOff", this.underPressure)) this.underPressure = true;
                return true;
            }
            this.underPressure = false;

            if (!this.shouldUseTank()) {
                this.holdOffOrHit("antiPreHit", hitNow);
                return true;
            }

            this.shouldUseTankLate = true;
            // Tank saves a hit here (the Soldier cases returned above, incl. a primary double hit that breaks without Tank)
            this.hitWithTank();
        } else {
            CombatController.mustBeSoldier = false;
            CombatController.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
        }

        return true;
    }
}