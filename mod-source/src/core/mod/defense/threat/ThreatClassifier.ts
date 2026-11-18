/**
 * Advanced Defence, step 2: puts each enemy, and the whole situation, in one of five threat levels with measurable
 * rules, and ranks the enemies. Pure functions over numbers DefenseSystem and the tracker already have, so they are
 * tested without a game.
 *
 * Per enemy:
 *   CRITICAL  we're trapped, this enemy can hit us (DefenseSystem.isInRange) and a spike threatens us (spikeThreats > 0)
 *   HIGH      it can hit us now, or (prediction on) it reaches weapon range within the horizon at its closing speed
 *   MODERATE  inside the detection range and closing faster than 1 px/tick for at least 2 ticks
 *   LOW       visible, not closing
 * Whole situation (survival level) = the highest enemy level, raised by:
 *   CRITICAL  DefenseSystem's damage total for this tick >= our health
 *   HIGH      that total >= half our health, or a ranged insta threat (enemyData.rangedInstaThreats > 0)
 */
import { CLOSING_SPEED } from "@core/mod/defense/threat/ThreatTracker";

export type ThreatLevel = 0 | 1 | 2 | 3 | 4;
export const THREAT_NONE = 0;
export const THREAT_LOW = 1;
export const THREAT_MODERATE = 2;
export const THREAT_HIGH = 3;
export const THREAT_CRITICAL = 4;

/** Ticks in a row an enemy must close in before it counts as MODERATE. */
const MODERATE_CLOSING_TICKS = 2;

export interface EnemyThreatInput {
    /** Centre to centre, px. */
    distance: number;
    /** Positive when coming toward us, px/tick. */
    closingSpeed: number;
    closingTicks: number;
    /** Melee reach: weapon range + hit box, px. */
    reach: number;
    /** DefenseSystem.isInRange with the enemy's primary weapon. */
    inWeaponRange: boolean;
    detectionRange: number;
    /** Ticks to look ahead; 0 = prediction off. */
    horizon: number;
    trapped: boolean;
    spikeThreats: number;
}

export function classifyEnemy(input: EnemyThreatInput): ThreatLevel {
    if (input.trapped && input.inWeaponRange && input.spikeThreats > 0) return THREAT_CRITICAL;
    if (input.inWeaponRange) return THREAT_HIGH;
    if (input.horizon > 0 && input.closingSpeed > 0 && input.distance - input.closingSpeed * input.horizon <= input.reach)
        return THREAT_HIGH;
    if (input.distance <= input.detectionRange && input.closingSpeed > CLOSING_SPEED && input.closingTicks >= MODERATE_CLOSING_TICKS)
        return THREAT_MODERATE;
    return THREAT_LOW;
}

/** Ticks until the enemy is in reach at its closing speed: 0 when already there, Infinity when not coming. */
export function timeToReach(input: EnemyThreatInput) {
    if (input.inWeaponRange || input.distance <= input.reach) return 0;
    if (input.closingSpeed <= 0) return Infinity;
    return (input.distance - input.reach) / input.closingSpeed;
}

/** The global rules on top of the highest enemy level. */
export function survivalLevel(highestEnemy: ThreatLevel, totalDamage: number, health: number, rangedInstaThreats: number): ThreatLevel {
    if (health > 0 && totalDamage >= health) return THREAT_CRITICAL;
    let level = highestEnemy;
    if (level < THREAT_HIGH && ((health > 0 && totalDamage >= health * 0.5) || rangedInstaThreats > 0)) level = THREAT_HIGH;
    return level;
}

export interface RankedThreat {
    sid: number;
    level: ThreatLevel;
    timeToReach: number;
    expectedDamage: number;
}

/** Ranking order: higher level first, then sooner in reach, then more damage, then lower sid (so it never depends on list order). */
function compareThreats(a: RankedThreat, b: RankedThreat) {
    if (a.level !== b.level) return b.level - a.level;
    if (a.timeToReach !== b.timeToReach) return a.timeToReach < b.timeToReach ? -1 : 1;
    if (a.expectedDamage !== b.expectedDamage) return b.expectedDamage - a.expectedDamage;
    return a.sid - b.sid;
}

/** Sorts in place without allocating (insertion sort; at most 16 entries). */
export function sortThreats<T extends RankedThreat>(list: T[], count: number) {
    for (let i = 1; i < count; i++) {
        const item = list[i]!;
        let j = i - 1;
        while (j >= 0 && compareThreats(list[j]!, item) > 0) {
            list[j + 1] = list[j]!;
            j--;
        }
        list[j + 1] = item;
    }
}

/** Facing within this angle of us counts toward a predicted attack (±30°). */
const ATTACK_FACING = Math.PI / 6;

/**
 * "Predicted" attack: the enemy can hit us (in range), its weapon is reloaded and it faces us within ±30°. This is a
 * guess from what we can see; the server never tells us an attack is coming.
 */
export function isAttackPredicted(inWeaponRange: boolean, reloaded: boolean, facingDiff: number) {
    return inWeaponRange && reloaded && Math.abs(facingDiff) <= ATTACK_FACING;
}

export type AttackLabel = "none" | "predicted" | "actual";

/** "actual" only when damage really arrived this tick (a health update); otherwise "predicted" or "none". */
export function attackLabel(damageArrived: boolean, anyPredicted: boolean): AttackLabel {
    if (damageArrived) return "actual";
    return anyPredicted ? "predicted" : "none";
}
