import CombatUtils from "@combat-utils/CombatUtils";
import items, { LIST_ID_MAP, WEAPON_ID_MAP } from "@constants/items";
import Player from "@constants/Player";
import { accessories, CORRUPT_X_WINGS_INDEX, hats, SPIKE_GEAR_INDEX, STORE_ACCESSORY_MAP, STORE_HAT_ID, STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import PlayerStateManager from "@core/logic/players/core/PlayerStateManager";
import AutoHealer from "@core/mod/defense/defense-modules/AutoHealer";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import MovementManager from "@core/mod/defense/defense-modules/MovementManager";
import AutoBreaker from "@core/mod/defense/modules/AutoBreaker";
import DefenseUtils from "@core/mod/defense/utils/DefenseUtils";
import { KnockbackVector, projectKnockback, pushKnockVector } from "@core/mod/defense/utils/KnockbackVector";
import SpikeTickPatternRec from "@core/mod/defense/utils/SpikeTickPatternRec";
import HealerUtils from "@core/mod/defense/utils/HealerUtils";
import GameEventTracker from "@core/mod/utils/GameEventTracker";
import ModManager from "@core/ModManager";
import PacketTracker from "@core/utils/PacketTracker";
import Menu from "@menu/Menu";
import PacketRecorder from "@services/packet-recorder/PacketRecorder";
import PacketMap from "@root/utils/socket/PacketMap";
import MovementPhysicsSimulator, { KnockbackSimAction, SimulationOptions } from "@simulation/MovementPhysicsSimulator";
import getAngleDist from "@utils/angle/getAngleDist";
import getDir from "@utils/angle/getDir";
import ScriptConfig from "@utils/config/ScriptConfig";
import lineInCircle from "@utils/geometry/lineInCircle";
import withinDist from "@utils/geometry/withinDist";
import { PLAYER_RADIUS } from "@utils/geometry/placeDistance";

interface EnemyProcessResult {
    primaryDamage: number;
    hasRuby: boolean;
    hasSecondaryHitRecently: boolean;
    tankWorst: number;
}

type KnockbackSimActions = [
    [KnockbackSimAction]
];

export interface DefenseContext {
    canEMP: boolean;
    canSoldier: boolean;
    totalDamage: number;
    empDamage: number;
    sources: string[];
    spikeThreats: number;
    /**
     * Damage next update could add on top of totalDamage if we wear Tank Gear: enemies that pattern recognition
     * ignored or weighted down, Bull or Turret on any ready weapon, and enemies one walk away. Only for the Tank
     * Gear check (see isTankSafe); the healer keeps using totalDamage.
     */
    tankExtra: number;
}

// moved to utils/SpikeTickPatternRec.ts; re-exported for existing importers (ModManager)
export type { ISpikeTickPatternRec } from "@core/mod/defense/utils/SpikeTickPatternRec";

export default class DefenseSystem {
    static state: DefenseContext = {
        canEMP: true,
        canSoldier: true,
        totalDamage: 0,
        empDamage: 0,
        sources: [],
        spikeThreats: 0,
        tankExtra: 0
    };

    /** Worst-case damage next update while wearing Tank Gear (no Soldier reduction). */
    static tankRisk() {
        // A late re-count can remove a prior estimate. It must never discount confirmed damage.
        return this.state.totalDamage + Math.max(0, this.state.tankExtra);
    }

    /** Tank Gear can be worn next update without a lethal hit landing on it. */
    static isTankSafe(risk = this.tankRisk()) {
        const hp = Client.player.health;
        return Number.isFinite(hp) && risk >= 0 && risk < hp;
    }

    static isBeingBowInstaed = false;
    static alreadyHealed = false;
    static canPlaceOnMe = false;

    static skinIndex: STORE_HAT_ID = STORE_HAT_MAP.IGNORE;
    /** skinIndex after the environment scan and projectiles, before the survival hat (see start()). */
    static envSkinIndex: STORE_HAT_ID = STORE_HAT_MAP.IGNORE;
    static knockbackVectors: KnockbackVector[] = [];
    private static knockbackVectorsPool: KnockbackVector[] = [];

    static delayedKnockbackVectorHead = 0;
    static delayedKnockbackVectorBuffers: KnockbackVector[][] = [
        [], [],
        [], []
    ];
    private static delayedKnockbackVectorPools: KnockbackVector[][] = [
        [], [],
        [], []
    ];

    static delayedKnockbackVectors: KnockbackVector[] = this.delayedKnockbackVectorBuffers[0];

    static trapHitState = 0;
    static preHitChances = 0;
    static bullDamageIncluded = false;
    private static currentTrapSid = -1;
    private static previousOnMeState = false;

    static beginTick() {
        this.skinIndex = STORE_HAT_MAP.IGNORE;
        this.bullDamageIncluded = false;
        AutoHealer.beginTick();
    }

    static includeBullDamage() {
        if (this.bullDamageIncluded) return;
        this.bullDamageIncluded = true;
        this.state.totalDamage += 5;
        this.state.sources.push("bTick");
    }

    static reset() {
        this.clearDamage();
        this.forceSoldierTicks = 0;
        this.trapHitState = 0;
        this.preHitChances = 0;
        this.bullDamageIncluded = false;
        this.currentTrapSid = -1;
        this.previousOnMeState = false;
        this.oldConsiderAutoBreakHit = false;
        this.secondaryRHitTicks = 0;
        this.normalSpikeSoldiers = 0;
        this.canPlaceOnMe = false;
        this.skinIndex = STORE_HAT_MAP.IGNORE;
        AutoHealer.beginTick();
        this.knockbackVectors.length = 0;
        this.delayedKnockbackVectorHead = 0;
        for (let i = 0; i < this.delayedKnockbackVectorBuffers.length; i++) {
            this.delayedKnockbackVectorBuffers[i].length = 0;
        }
        this.delayedKnockbackVectors = this.delayedKnockbackVectorBuffers[0];
        SpikeTickPatternRec.reset();
    }

    private static handleSpikePlacement(hasEnemyUseHammer: boolean, highestPrimaryDamage: number, highestSpikeDamage: number, isPlacingOnMe: boolean, usePatternRec: boolean) {
        const player = Client.player;
        const state = this.state;
        const activityList = ModManager.activityList;
        const isLethalSpikeCombo = highestPrimaryDamage + highestSpikeDamage >= 100;
        const justGotOutOfTrap = player.wasTrapped && !player.trap;
        const justCanPlaceOnMe = (player.wasTrapped || !this.previousOnMeState) && isPlacingOnMe && !player.trap;

        if (justGotOutOfTrap || isPlacingOnMe) {
            state.canEMP = false;
            SpikeTickPatternRec.data.lastOccured = performance.now();
            let spikeCounted = false;

            if (justGotOutOfTrap || justCanPlaceOnMe) {
                const spikeTickThreat = (isPlacingOnMe && isLethalSpikeCombo) || justCanPlaceOnMe;

                if (isLethalSpikeCombo)
                    this.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;

                if (spikeTickThreat && SpikeTickPatternRec.process(!hasEnemyUseHammer, usePatternRec)) {
                    state.totalDamage += highestSpikeDamage;
                    state.sources.push(isLethalSpikeCombo ? "spikeTickSoldier" : "spikePlacement");
                    spikeCounted = true;
                } else if (!spikeTickThreat && !SpikeTickPatternRec.data.reset) {
                    activityList.push("resetSpikeTickPR");
                    SpikeTickPatternRec.process(true, usePatternRec);
                }
            } else if (player.shameCount < Math.floor(Math.random() * 2) + 2) {
                state.totalDamage += highestSpikeDamage;
                state.sources.push("onMeSpike");
                spikeCounted = true;
            }
            // Pattern recognition and the random shame check may skip the healer, never a spike under Tank Gear.
            if (isPlacingOnMe && !spikeCounted) state.tankExtra += highestSpikeDamage;
        } else if (performance.now() - SpikeTickPatternRec.data.lastOccured >= 5e3 && !SpikeTickPatternRec.data.reset) {
            activityList.push("resetSpikeTickPR+");
            SpikeTickPatternRec.process(true, usePatternRec);
        }
    }

    private static oldConsiderAutoBreakHit = false;

    // Consumed immediately by the caller, never stored in replay snapshots.
    private static readonly enemyResult: EnemyProcessResult = { primaryDamage: 0, hasRuby: false, hasSecondaryHitRecently: false, tankWorst: 0 };
    private static readonly noThreat: EnemyProcessResult = { primaryDamage: 0, hasRuby: false, hasSecondaryHitRecently: false, tankWorst: 0 };

    private static processEnemy(
        enemy: Player,
        isGoingToAutoBreakHit: boolean,
        myPositionalSpot: number | undefined,
        knockbackVectors: KnockbackVector[],
        multipleNearbyEnemies: boolean,
        highestSpikeDamage: number,
        usePatternRec: boolean
    ): EnemyProcessResult {
        if (enemy.ignoreDamageConsideration) {
            enemy.ignoreDamageConsideration = false;
            return this.noThreat;
        }

        const player = Client.player;
        const state = this.state;
        const sources = state.sources;

        const primary = PlayerCombatManager.fetch(enemy, 0);
        const secondary = PlayerCombatManager.fetch(enemy, 1);
        const turret = PlayerCombatManager.fetch(enemy, 2);

        const turretReady = HealerUtils.isReloadThreat(turret.reload, ScriptConfig.TURRET_GEAR_RELOAD);
        if (!turretReady) {
            state.canEMP = false;
        }

        if (state.canEMP && !DefenseUtils.canUseEMP(enemy)) {
            state.canEMP = false;
        }

        const hasMonkeyTailOn = enemy.skinIndex !== STORE_HAT_MAP.BULL_HELMET && enemy.tailIndex === STORE_ACCESSORY_MAP.MONKEY_TAIL;
        const canThisEnemyPlaceOnMe = enemy.placePotential.onMeBufferIndex > 0;

        let primaryDamage = HealerUtils.isReloadThreat(primary.reload, primary.reloadSpeed) && DefenseUtils.isInRange(player, enemy, primary) ? (hasMonkeyTailOn ? primary.dmg : primary.dmg * 1.5) : 0;
        let secondaryDamage = HealerUtils.isReloadThreat(secondary.reload, secondary.reloadSpeed) && DefenseUtils.isInRange(player, enemy, secondary) && DefenseUtils.isInLineOfSight(enemy, secondary) ? secondary.dmg : 0;
        const turretDamage = turretReady && DefenseUtils.isInLineOfSight(enemy, turret) ? 25 : 0;

        let primaryIncludesTurret = false;
        if (primaryDamage > 0 && turretDamage > 0) {
            // getMonkeyDamage() read OUR tail, so wearing Monkey Tail (Speed Near Enemy) cut this enemy's damage to 20%
            const priTurretDamage = primary.dmg + turretDamage;

            if (priTurretDamage >= primaryDamage) {
                primaryIncludesTurret = true;
                primaryDamage = priTurretDamage;
            }
        }

        if (secondary.dmg > 0 && turretDamage === 0 && typeof items.weapons[secondary.id].projectile !== "number" && !hasMonkeyTailOn) {
            secondaryDamage *= 1.5;
        }

        const hasHammer = primary.id === WEAPON_ID_MAP.TOOL_HAMMER;
        if (hasHammer) {
            primaryDamage = items.weapons[WEAPON_ID_MAP.POLEARM].dmg * (hasMonkeyTailOn ? 1 : 1.5);
            primaryIncludesTurret = false;
        }

        const effectiveSecondary = hasHammer ? 0 : secondaryDamage + turretDamage;
        const effectivePrimary = primaryDamage + (primaryDamage > 0 && canThisEnemyPlaceOnMe ? highestSpikeDamage : 0);

        const hasDamage = primaryDamage > 0 || effectiveSecondary > 0;

        // Tank Gear worst case: full weight, Bull or Turret (one hat per update, so the larger of the two),
        // and reach after one walk. Logged deaths: Turret shot, then Bull Polearm from 206-232 px = 104.65 on Tank.
        let tankWorst = 0;
        if (HealerUtils.isReloadThreat(primary.reload, primary.reloadSpeed) && DefenseUtils.isInTankReach(player, enemy, primary)) {
            const dmg = hasHammer ? items.weapons[WEAPON_ID_MAP.POLEARM].dmg : primary.dmg;
            tankWorst = Math.max(dmg * 1.5, dmg + turretDamage);
        }
        if (!hasHammer && secondary.dmg > 0 && HealerUtils.isReloadThreat(secondary.reload, secondary.reloadSpeed) &&
            DefenseUtils.isInLineOfSight(enemy, secondary) && DefenseUtils.isInTankReach(player, enemy, secondary)) {
            const ranged = typeof items.weapons[secondary.id].projectile === "number";
            const dmg = ranged ? secondary.dmg + turretDamage : Math.max(secondary.dmg * 1.5, secondary.dmg + turretDamage);
            if (dmg > tankWorst) tankWorst = dmg;
        }
        if (tankWorst === 0) tankWorst = turretDamage;
        let counted = 0;

        const profile = enemy.profilingData;
        if (PacketRecorder.isRecording()) {
            ModManager.brainState.randomHitStates.push({ sid: enemy.sid, hits: profile.randomHitAttacks });
        }

        if (usePatternRec && hasDamage && player.trap && AutoBreaker.allSpikesBuffer.length && !profile.checkLateHit &&
            (profile.preHitAttacks > 1 || this.trapHitState > 2) &&
            (!isGoingToAutoBreakHit || (profile.preHitAttacks === 0 && this.preHitChances > 1)) &&
            profile.randomHitAttacks < 1 && profile.latePreHitAttacks < 1) {
            const confirmationHit = profile.preHitAttacks < 2 && profile.randomHitAttacks === 0 &&
                primary.reload === 1 && enemy.getLastReload(0) !== 1 && primary.dmg + highestSpikeDamage >= 100;
            if (!confirmationHit) {
                sources.push(`ignoredEnemy:${enemy.sid}`);
                this.ignoredEnemySids.add(enemy.sid);
                // Pattern recognition may skip the healer, never a lethal hit on Tank Gear.
                state.tankExtra += tankWorst;
                return this.noThreat;
            }
        }

        const hasRuby = primary.variant === 3 || (secondary.id === WEAPON_ID_MAP.GREAT_HAMMER && secondary.variant === 3);

        if (hasDamage) {
            const hasNotEvenAttacked = multipleNearbyEnemies &&
                ModManager.enemyData.nearest?.sid !== enemy.sid &&
                !primary.recentlyHit &&
                !secondary.recentlyHit &&
                !turret.recentlyHit;

            let longestTickSinceHit = 0;

            if (hasNotEvenAttacked) {
                const weapon = enemy.weaponData;
                const lastHitTick = Math.max(
                    weapon.lastPrimaryTickHit,
                    weapon.lastSecondaryTickHit,
                    weapon.lastTurretTickHit
                );
                longestTickSinceHit = ModManager.tick - lastHitTick;
            }

            const weight = hasNotEvenAttacked ? (longestTickSinceHit > 18 ? .05 : .5) : 1;
            if (effectivePrimary >= effectiveSecondary) {
                counted = primaryDamage * weight;
                state.totalDamage += counted;
                // EMP can only remove the turret portion actually counted.
                if (primaryIncludesTurret) state.empDamage += turretDamage * weight;
                sources.push(hasNotEvenAttacked ? longestTickSinceHit > 18 ? `superReducedPrimaryDamage` : `reducedPrimaryDamage` : `primaryDamage`);
            } else {
                counted = secondaryDamage * weight;
                state.totalDamage += counted;
                sources.push(hasNotEvenAttacked ? longestTickSinceHit > 18 ? `superReducedSecondaryDamage` : `reducedSecondaryDamage` : `secondaryDamage`);

                if (turretDamage > 0) {
                    counted += 25;
                    state.totalDamage += 25;
                    state.empDamage += 25;
                    sources.push("turretDamage");
                }
            }
        }
        if (tankWorst > counted) state.tankExtra += tankWorst - counted;

        const primaryKB = primaryDamage > 0 || primary.recentlyHit ? primary.totalKnock : 0;
        const secondaryKB = secondaryDamage > 0 || secondary.recentlyHit ? secondary.totalKnock : 0;
        const turretKB = turret.recentlyHit || turretDamage > 0 ? .3 : 0;

        const kb = Math.max(primaryKB + turretKB, secondaryKB + turretKB);
        const enemyPositionalSpot = PlayerStateManager.placementMap.get(enemy.sid);

        if (PlayerStateManager.updatesBefore(myPositionalSpot, enemyPositionalSpot)) {
            const delayedPool = this.delayedKnockbackVectorPools[this.delayedKnockbackVectorHead];
            pushKnockVector(this.delayedKnockbackVectors, delayedPool, enemy.real_position, kb, enemy.sid);
            pushKnockVector(this.delayedKnockbackVectors, delayedPool, enemy.next_position, kb, enemy.sid);
        } else {
            pushKnockVector(knockbackVectors, this.knockbackVectorsPool, enemy.real_position, kb);
            pushKnockVector(knockbackVectors, this.knockbackVectorsPool, enemy.next_position, kb);
        }

        const result = this.enemyResult;
        result.primaryDamage = primaryDamage;
        result.hasRuby = hasRuby;
        result.hasSecondaryHitRecently = !primary.recentlyHit && (secondary.recentlyHit || turret.recentlyHit);
        result.tankWorst = tankWorst;
        return result;
    }

    private static secondaryRHitTicks = 0;
    private static normalSpikeSoldiers = 0;
    private static readonly noActions: KnockbackSimAction[][] = [];
    private static simActions: KnockbackSimActions = [
        [{ type: "knockback", pos: { x: 0, y: 0 }, knockPower: .2 }]
    ];

    // reused every tick instead of allocating a new Set
    private static gameObjectSet = new Set<number>();
    private static ignoredEnemySids = new Set<number>();
    private static canceledAttackers = new Set<number>();

    private static scanEnvironment() {
        const player = Client.player;
        const myPos = player.real_position;
        const nextPos = player.next_position;

        const nearby = ModManager.enemyData.nearby;
        const state = this.state;
        const sources = state.sources;

        const gameObjectSet = this.gameObjectSet;
        if (gameObjectSet.size) gameObjectSet.clear();
        if (this.ignoredEnemySids.size) this.ignoredEnemySids.clear();
        if (this.canceledAttackers.size) this.canceledAttackers.clear();
        const allSpikes = ObjectManager.pool.allSpikes;
        const knockbackVectors = this.knockbackVectors;
        knockbackVectors.length = 0;

        const usePatternRec = !!Menu.getValue("usePatternRec");
        const trapSid = player.trap?.sid ?? -1;
        if (trapSid === -1 || trapSid !== this.currentTrapSid || !usePatternRec) {
            this.oldConsiderAutoBreakHit = false;
            this.trapHitState = 0;
            this.preHitChances = 0;
        }
        this.currentTrapSid = trapSid;

        const myPositionalSpot = nearby.length ? PlayerStateManager.placementMap.get(player.sid) : undefined;
        const additionalKnockbackVectors = this.delayedKnockbackVectorBuffers[this.delayedKnockbackVectorHead];
        const considerAutoBreakHit = !!player.trap && !!Menu.getValue("autoBreak") && player.getReload(AutoBreaker.currentBestGroup) === 1;
        const isGoingToAutoBreakHit = !this.oldConsiderAutoBreakHit && considerAutoBreakHit;

        this.delayedKnockbackVectorHead = (this.delayedKnockbackVectorHead + 1) % this.delayedKnockbackVectorBuffers.length;
        this.delayedKnockbackVectors = this.delayedKnockbackVectorBuffers[this.delayedKnockbackVectorHead];
        this.delayedKnockbackVectors.length = 0;

        let highestPrimaryDamage = -Infinity;
        let hasEnemyUseHammer = false;
        let isPlacingOnMe = false;
        let hasRuby = false;
        let isSecondaryHitRecently = false;
        let highestSpikeDamage = 20;

        if (player.turretThreats > 0) {
            const buildingTurretDmg = player.turretThreats * 25;
            state.totalDamage += buildingTurretDmg;
            state.empDamage += buildingTurretDmg;
        }

        const tick = ModManager.tick;
        for (let i = 0, len = nearby.length; i < len; i++) {
            const enemy = nearby[i];
            // The first pass only needs IDs and hit ages, not damage, reloads or knockback.
            const weapon = enemy.weaponData;
            const secondaryHit = tick - weapon.lastSecondaryTickHit <= 2;

            if (enemy.placePotential.onMeBufferIndex > 0) {
                isPlacingOnMe = true;

                const spikeId = weapon.primary === WEAPON_ID_MAP.TOOL_HAMMER ? LIST_ID_MAP.SPIKES : enemy.spikeId;
                const spikeDamage = items.list[spikeId].dmg ?? 45;
                if (spikeDamage > highestSpikeDamage) highestSpikeDamage = spikeDamage;
            }

            if (secondaryHit && weapon.secondary === WEAPON_ID_MAP.GREAT_HAMMER) {
                hasEnemyUseHammer = true;
            }

            if (additionalKnockbackVectors.length && !secondaryHit &&
                tick - weapon.lastPrimaryTickHit > 2 && tick - weapon.lastTurretTickHit > 2) {
                this.canceledAttackers.add(enemy.sid);
            }
        }

        if (this.canceledAttackers.size > 0) {
            for (let j = 0, vLen = additionalKnockbackVectors.length; j < vLen; j++) {
                const vec = additionalKnockbackVectors[j];
                if (vec && vec.attacker !== undefined && this.canceledAttackers.has(vec.attacker)) {
                    vec.canceled = true;
                }
            }
        }

        this.canPlaceOnMe = isPlacingOnMe;
        for (let i = 0, len = nearby.length; i < len; i++) {
            const enemy = nearby[i];
            const result = this.processEnemy(enemy, isGoingToAutoBreakHit, myPositionalSpot, knockbackVectors, len > 1, highestSpikeDamage, usePatternRec);

            if (result.primaryDamage > highestPrimaryDamage) {
                highestPrimaryDamage = result.primaryDamage;
            }

            if (result.hasRuby) hasRuby = true;
            if (result.hasSecondaryHitRecently) isSecondaryHitRecently = true;
        }

        if (!isSecondaryHitRecently) this.secondaryRHitTicks = 0;

        let hasSpikeDamage = false;
        const hasAnySpikes = allSpikes.length > 0;
        const simOptions = hasAnySpikes ? SimulationOptions.get().toggleGatherRawDamage() : undefined;
        const kbAction = this.simActions[0][0];
        const immediateCount = knockbackVectors.length;
        const vectorCount = !hasAnySpikes || (player.trap && withinDist(nextPos, player.trap, 50))
            ? 0 : immediateCount + additionalKnockbackVectors.length;

        // DF3 (toggle "skipZeroKnockbackSims"): an enemy that cannot knock us back this tick gets no movement sim.
        // Old behavior simulates it too; that sim can still report a spike from our own velocity.
        const skipZeroKb = !!Menu.getValue("skipZeroKnockbackSims");
        for (let j = 0; j < vectorCount; j++) {
            const vector = j < immediateCount ? knockbackVectors[j] : additionalKnockbackVectors[j - immediateCount];
            if (vector.canceled || (skipZeroKb && vector.kb === 0)) continue;

            kbAction.pos = vector.pos;
            kbAction.knockPower = vector.kb;
            const res = MovementPhysicsSimulator.simulate(player.getSimulationState(), this.simActions, 1, simOptions);

            if (res.spikesHit > 0) {
                let hasAlready = false;

                if (gameObjectSet.size !== 0) {
                    for (const sid of res.gameObjectsHit) {
                        if (gameObjectSet.has(sid)) {
                            hasAlready = true;
                            break;
                        }
                    }
                }

                if (hasAlready) continue;
                // Commit only accepted simulations. A rejected multi-spike
                // path must not suppress a later, independent contact.
                for (const sid of res.gameObjectsHit) {
                    gameObjectSet.add(sid);
                }
                if (highestPrimaryDamage + res.totalDamage >= 100) {
                    this.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
                }

                state.totalDamage += res.totalDamage;
                state.canEMP = false;
                state.spikeThreats++;
                vector.used = true;
                sources.push(`kbSpike:${res.spikesHit}`);
            }
        }

        let firstPendingVector = 0;
        const cactusMinY = ScriptConfig.MAP_SIZE - ScriptConfig.SNOW_BIOME_TOP;
        const delta = ScriptConfig.SERVER_UPDATE_SPEED;

        spikeLoop:
        for (let i = 0, len = allSpikes.length; i < len; i++) {
            const gameObject = allSpikes[i];

            if (gameObjectSet.size && gameObjectSet.has(gameObject.sid)) continue;
            const isCactus = gameObject.type === 1 && gameObject.y >= cactusMinY;
            if (!isCactus && Client.isFriendly(gameObject.ownerSID ?? -1)) continue;

            const objectScale = gameObject.getScale();
            const objectDmg = isCactus ? 35 : gameObject.dmg;
            const isPoisonSpikes = gameObject.id === LIST_ID_MAP.POISON_SPIKES;

            if (withinDist(myPos, gameObject, 36.2 + objectScale)) {
                state.totalDamage += objectDmg;
                sources.push(`spikeDamage`);
                state.canEMP = false;
                hasSpikeDamage = true;
                state.spikeThreats++;
                if (isPoisonSpikes) hasRuby = true;

                if (!player.trap && highestPrimaryDamage + objectDmg >= 100 && this.normalSpikeSoldiers === 0) {
                    this.normalSpikeSoldiers++;
                    this.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
                }

                if (isSecondaryHitRecently && player.damages.length > 1 && this.secondaryRHitTicks < 2 && highestPrimaryDamage + objectDmg >= 100) {
                    this.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
                    this.secondaryRHitTicks++;
                    sources.push(`spikeDamageF`);
                }

                gameObjectSet.add(gameObject.sid);
                continue;
            }

            const radius = PLAYER_RADIUS + objectScale;

            for (let j = firstPendingVector; j < vectorCount; j++) {
                const vector = j < immediateCount ? knockbackVectors[j] : additionalKnockbackVectors[j - immediateCount];

                if (vector.canceled || vector.used) {
                    if (j === firstPendingVector) firstPendingVector++;
                    continue;
                }

                if (!vector.prepared) projectKnockback(vector, myPos, nextPos, delta);
                if (!lineInCircle(myPos, vector.projected!, gameObject, radius) &&
                    !lineInCircle(nextPos, vector.nextProjected!, gameObject, radius)) continue;

                state.totalDamage += objectDmg;
                sources.push(`kbSpikeR:${objectDmg}`);
                state.canEMP = false;
                state.spikeThreats++;
                vector.used = true;
                gameObjectSet.add(gameObject.sid);

                if (j === firstPendingVector) firstPendingVector++;
                if (highestPrimaryDamage + objectDmg >= 100) this.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
                continue spikeLoop;
            }

            if (!lineInCircle(myPos, nextPos, gameObject, 36 + objectScale)) continue;

            state.totalDamage += objectDmg;
            sources.push(`spikeVelTick`);
            state.canEMP = false;
            state.spikeThreats++;

            if (highestPrimaryDamage + objectDmg >= 100) {
                this.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
            }
        }

        if (player.next_state.spikeDamages > 0) {
            state.totalDamage += player.next_state.spikeDamages;
            sources.push(`spikeVelTickN`);

            if (highestPrimaryDamage + player.next_state.spikeDamages >= 100) {
                this.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
            }
        }

        if (!player.trap && simOptions) {
            simOptions.clearVelocity = true;

            const res = MovementPhysicsSimulator.simulate(
                player.getSimulationState(),
                this.noActions,
                1,
                simOptions
            );

            if (res.spikesHit > 0 && res.totalDamage > 0) {
                const resDmg = res.totalDamage - (hasSpikeDamage ? highestSpikeDamage : 0);

                if (resDmg > 0) {
                    state.totalDamage += resDmg;
                    sources.push(`envDamage:${resDmg}`);
                }
            }
        }

        // DF1 (toggle "lagSafeDefenseCounters"): a watchdog fake tick has no packets, so "no hit seen" is not evidence.
        // Keep tracking reloads for the next real tick, but leave every hit counter as it is.
        const lagSafeFakeTick = ModManager.brainState.synthetic && !!Menu.getValue("lagSafeDefenseCounters");
        if (lagSafeFakeTick && usePatternRec && player.trap && (hasSpikeDamage || AutoBreaker.hasAdjacentSpike())) {
            for (let i = 0, len = nearby.length; i < len; i++) {
                const enemy = nearby[i];
                if (enemy.getReload(0) !== 1 && enemy.getReload(1) !== 1 && enemy.getReload(2) !== 1) continue;
                GameEventTracker.track(enemy.sid, PacketMap.SERVER_TO_CLIENT.GATHER_ANIMATION);
                GameEventTracker.track(enemy.sid, PacketMap.SERVER_TO_CLIENT.ADD_PROJECTILE);
            }
        } else if (usePatternRec && player.trap && (hasSpikeDamage || AutoBreaker.hasAdjacentSpike())) {
            const recording = PacketRecorder.isRecording();
            const consecutiveBreak = this.oldConsiderAutoBreakHit && considerAutoBreakHit;
            let hasHit = false;

            for (let i = 0, len = nearby.length; i < len; i++) {
                const enemy = nearby[i];
                const profile = enemy.profilingData;

                if (
                    GameEventTracker.confirm(enemy.sid, PacketMap.SERVER_TO_CLIENT.GATHER_ANIMATION) ||
                    GameEventTracker.confirm(enemy.sid, PacketMap.SERVER_TO_CLIENT.ADD_PROJECTILE)
                ) {
                    if (consecutiveBreak) {
                        profile.preHitAttacks++;
                    } else {
                        profile.randomHitAttacks++;
                    }

                    if (profile.checkLateHit) {
                        profile.preHitAttacks = 0;
                    }

                    this.preHitChances = 0;
                    hasHit = true;
                } else {
                    if (profile.checkLateHit) {
                        profile.latePreHitAttacks++;
                        profile.checkLateHit = false;
                    }

                    if (consecutiveBreak && this.ignoredEnemySids.has(enemy.sid) && profile.latePreHitAttacks < 2 &&
                        ((profile.preHitAttacks < 2 && player.shameCount <= 3) || profile.preHitAttacks >= 2)) {
                        profile.checkLateHit = true;
                        sources.push(`checkLateHit:${enemy.sid}`);
                        const res = this.processEnemy(enemy, isGoingToAutoBreakHit, myPositionalSpot, knockbackVectors, len > 1, highestSpikeDamage, usePatternRec);
                        // The first pass ignored this enemy and put its whole worst case in tankExtra; the re-run counted it.
                        state.tankExtra -= res.tankWorst;

                        if (res.primaryDamage > highestPrimaryDamage) {
                            highestPrimaryDamage = res.primaryDamage;
                        }
                        if (res.hasRuby) hasRuby = true;
                        if (res.hasSecondaryHitRecently) isSecondaryHitRecently = true;
                    }
                }

                if (recording) {
                    ModManager.brainState.preHitStates.push({ sid: enemy.sid, hits: profile.preHitAttacks });
                    ModManager.brainState.latePreHitStates.push({ sid: enemy.sid, hits: profile.latePreHitAttacks });
                }
                if (enemy.getReload(0) !== 1 && enemy.getReload(1) !== 1 && enemy.getReload(2) !== 1) continue;
                GameEventTracker.track(enemy.sid, PacketMap.SERVER_TO_CLIENT.GATHER_ANIMATION);
                GameEventTracker.track(enemy.sid, PacketMap.SERVER_TO_CLIENT.ADD_PROJECTILE);
            }

            if (hasHit) {
                this.trapHitState = 0;
            } else {
                if (consecutiveBreak) {
                    this.preHitChances++;
                }

                this.trapHitState++;
            }
        } else if (!usePatternRec) {
            this.trapHitState = 0;
            this.preHitChances = 0;

            for (let i = 0, len = nearby.length; i < len; i++) {
                const profile = nearby[i].profilingData;
                profile.randomHitAttacks = 0;
                profile.latePreHitAttacks = 0;
                profile.checkLateHit = false;
            }
        }

        if (hasRuby) {
            state.totalDamage += 5;
            sources.push(`rubyTick`);
        }

        this.handleSpikePlacement(hasEnemyUseHammer, highestPrimaryDamage, highestSpikeDamage, isPlacingOnMe, usePatternRec);

        if (state.spikeThreats === 0) {
            this.normalSpikeSoldiers = 0;
        }

        ModManager.brainState.preHitChances = this.preHitChances;
        ModManager.brainState.trapHitState = this.trapHitState;
        ModManager.brainState.canPlaceOnMe = isPlacingOnMe;
        Object.assign(ModManager.brainState.spikeTickPot, SpikeTickPatternRec.data);
        this.previousOnMeState = isPlacingOnMe;
        this.oldConsiderAutoBreakHit = considerAutoBreakHit;
        return highestPrimaryDamage;
    }

    private static considerProjectiles(highestPrimaryDamage: number) {
        const state = this.state;
        const projDamages = Client.player.projDamages;

        let totalProjDamage = 0;
        let oneTickThreat = false;

        for (let i = 0, len = projDamages.length; i < len; i++) {
            const damage = projDamages[i];

            state.totalDamage += damage;
            totalProjDamage += damage;

            // Every projectile must still be counted for the healer.
            if (damage === 25 && damage + highestPrimaryDamage >= 100) {
                oneTickThreat = true;
            }
        }

        if (totalProjDamage > 0)
            state.sources.push("projectileDamage");

        if (this.isBeingBowInstaed) {
            state.sources.push("preProjectileDamage");
            state.totalDamage += Math.max(0, 135 - totalProjDamage);
            totalProjDamage = 135;
        }

        if (totalProjDamage >= 100 || oneTickThreat)
            this.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
    }

    private static processReflectionDamage() {
        const player = Client.player;
        const nearby = ModManager.enemyData.nearby;
        if (!nearby.length) return;
        const aimDir = ModManager.getAttackDir(true);
        if (typeof aimDir !== "number") return;

        const weapon = PlayerCombatManager.fetch(player, Client.weaponIndex < 9 ? 0 : 1);
        if (weapon.reload !== 1) return;
        const wpnItem = items.weapons[weapon.id];
        if (!wpnItem || wpnItem.projectile !== undefined) return;

        const weaponDamage = weapon.dmg * 1.5;
        const spikeGearReflection = hats[SPIKE_GEAR_INDEX].dmg!;
        const cxWingsReflection = accessories[CORRUPT_X_WINGS_INDEX].dmg!;
        const state = this.state;
        let hasChanged = false;

        for (let i = 0, len = nearby.length; i < len; i++) {
            const enemy = nearby[i];
            if (enemy.skinIndex !== STORE_HAT_MAP.SPIKE_GEAR && enemy.tailIndex !== STORE_ACCESSORY_MAP.CORRUPT_X_WINGS) continue;
            if (!CombatUtils.getCombatDistance(player, enemy, wpnItem.range)) continue;
            const tmpDir = getDir(enemy.real_position, player.real_position);
            if (getAngleDist(aimDir, tmpDir) > ScriptConfig.GATHER_ANGLE) continue;

            if (enemy.skinIndex === STORE_HAT_MAP.SPIKE_GEAR) {
                state.totalDamage += weaponDamage * spikeGearReflection;
                hasChanged = true;
            }

            if (enemy.tailIndex === STORE_ACCESSORY_MAP.CORRUPT_X_WINGS) {
                state.totalDamage += weaponDamage * cxWingsReflection;
                hasChanged = true;
            }
        }

        if (hasChanged) {
            state.canSoldier = false;
            state.canEMP = false;
            state.sources.push("reflectionDamage");
        }
    }

    static forceSoldierTicks = 0;

    static start() {
        this.skinIndex = STORE_HAT_MAP.IGNORE;
        const player = Client.player;
        const food = player.items[0];
        const isFood = HealerUtils.isFood(food);
        if (isFood) PacketTracker.adjustFoodAllocation(food);

        if (this.forceSoldierTicks > 0) {
            this.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
            this.forceSoldierTicks--;
        }

        const highestPrimaryDamage = this.scanEnvironment();
        this.considerProjectiles(highestPrimaryDamage);
        // Hat forced by a concrete threat (spike combo, projectiles, knockback into spikes, forceSoldierTicks),
        // before decideSurvivalHat adds the summed worst case. AutoBreaker only overrides a survival-only Soldier.
        this.envSkinIndex = this.skinIndex;

        if (HatSystem.wornHat() === STORE_HAT_MAP.BULL_HELMET) {
            this.includeBullDamage();
        }

        // N13: reserve only the heals this tick can use (missing + expected damage), min 1.
        const foodValue = isFood ? HealerUtils.getFoodValue(food) : 0;
        if (foodValue > 0) {
            const need = Math.max(0, player.maxHealth - player.health) + Math.max(0, this.state.totalDamage);
            const uses = Number.isFinite(need) ? Math.ceil(need / foodValue) : PacketTracker.TOTAL_FOOD;
            PacketTracker.keepFood(Math.min(PacketTracker.TOTAL_FOOD, Math.max(1, uses)));
        }
    }

    static decideSurvivalHat() {
        AutoHealer.decideSurvivalHat(this.state);
    }

    static respond() {
        const allowDefensiveHats = !!Menu.getValue("defensiveHatSwitching");

        if (!allowDefensiveHats) {
            this.state.canSoldier = this.state.canEMP = false;
        }

        this.processReflectionDamage();

        const state = this.state;
        const brain = ModManager.brainState;
        const sources = state.sources;
        const brainSources = brain.sources;

        for (let i = 0, len = sources.length; i < len; i++) {
            brainSources.push(sources[i]);
        }

        brain.totalDamage = state.totalDamage;
        AutoHealer.main(state, allowDefensiveHats);
    }

    private static releaseUnusedFood() {
        // keepFood, not free(n): start() may already have shrunk the reserve below TOTAL_FOOD.
        PacketTracker.keepFood(this.alreadyHealed ? ModManager.brainState.healingUsed : 0);
    }

    // HatSystem.main and MovementManager.main run just before this as their own tick steps (ModManager.main)
    static resolve() {
        AutoHealer.verifySurvivalHat();
        this.releaseUnusedFood();

        if (!HatSystem.sentHatPacket)
            PacketTracker.free("HAT_SWITCH", "ALL");

        if (!MovementManager.sentMovePacket)
            PacketTracker.free("MOVE", "ALL");
    }

    static conclude() {
        Client.player.damages.length = 0;
        this.clearDamage();
    }

    private static clearDamage() {
        this.alreadyHealed = false;
        this.isBeingBowInstaed = false;

        this.state.canEMP = true;
        this.state.canSoldier = true;

        this.state.empDamage = 0;
        this.state.totalDamage = 0;
        this.state.spikeThreats = 0;
        this.state.tankExtra = 0;

        this.state.sources.length = 0;
    }
}