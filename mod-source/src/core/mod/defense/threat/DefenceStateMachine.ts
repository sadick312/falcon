/**
 * Advanced Defence, step 3: the defence state, with hysteresis so it doesn't flip every tick.
 *
 * Each tick the inputs give a TARGET state:
 *   CRITICAL threat or health <= threshold  -> ESCAPING if an escape is needed, else EMERGENCY
 *   HIGH                                    -> DEFENDING
 *   MODERATE                                -> THREAT_DETECTED
 *   an enemy inside the detection range     -> MONITORING
 *   nothing                                 -> IDLE
 * Ranks: IDLE 0, MONITORING 1, RECOVERING 1, THREAT_DETECTED 2, DEFENDING 3, EMERGENCY 4, ESCAPING 5.
 *
 * Transition table (current state, condition -> next state). "dwell" = at least MIN_DWELL ticks in the current state.
 *   any state,    target rank higher,  dwell or target is EMERGENCY/ESCAPING  -> target   (enter at the threshold)
 *   any state,    target rank lower for LEAVE_TICKS ticks in a row, and dwell:
 *                   current rank >= 2 and target rank < 2                     -> RECOVERING
 *                   otherwise                                                 -> target
 *   RECOVERING,   target rank >= 2, dwell (or EMERGENCY/ESCAPING)             -> target
 *   RECOVERING,   target rank < 2 for RECOVER_TICKS ticks, and dwell          -> MONITORING
 *   otherwise                                                                  -> stay
 * EMERGENCY/ESCAPING are never held back by the dwell time: a lethal tick can't wait.
 */
import { THREAT_CRITICAL, THREAT_HIGH, THREAT_MODERATE, ThreatLevel } from "@core/mod/defense/threat/ThreatClassifier";

export const DEFENCE_IDLE = 0;
export const DEFENCE_MONITORING = 1;
export const DEFENCE_THREAT_DETECTED = 2;
export const DEFENCE_DEFENDING = 3;
export const DEFENCE_EMERGENCY = 4;
export const DEFENCE_ESCAPING = 5;
export const DEFENCE_RECOVERING = 6;
export type DefenceState = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const DEFENCE_STATE_NAMES = ["IDLE", "MONITORING", "THREAT_DETECTED", "DEFENDING", "EMERGENCY", "ESCAPING", "RECOVERING"] as const;

/** Minimum ticks in a state before it may change (except into EMERGENCY/ESCAPING). */
const MIN_DWELL = 2;
/** Ticks in a row below the current state before leaving it. */
export const LEAVE_TICKS = 3;
/** Calm ticks (no MODERATE or higher) in RECOVERING before MONITORING. */
export const RECOVER_TICKS = 5;

const RANK = [0, 1, 2, 3, 4, 5, 1] as const;

export interface DefenceInputs {
    /** An enemy inside the detection range. */
    enemyInRange: boolean;
    level: ThreatLevel;
    /** Health at or below the Defence Health Threshold. */
    healthLow: boolean;
    /** In an emergency, whether to escape (ESCAPING) instead of holding (EMERGENCY). */
    escapeNeeded: boolean;
}

function targetState(inputs: DefenceInputs): DefenceState {
    if (inputs.level >= THREAT_CRITICAL || inputs.healthLow) return inputs.escapeNeeded ? DEFENCE_ESCAPING : DEFENCE_EMERGENCY;
    if (inputs.level >= THREAT_HIGH) return DEFENCE_DEFENDING;
    if (inputs.level >= THREAT_MODERATE) return DEFENCE_THREAT_DETECTED;
    return inputs.enemyInRange ? DEFENCE_MONITORING : DEFENCE_IDLE;
}

export default class DefenceStateMachine {
    state: DefenceState = DEFENCE_IDLE;
    ticksInState = 0;
    private belowTicks = 0;
    private calmTicks = 0;

    reset() {
        this.state = DEFENCE_IDLE;
        this.ticksInState = 0;
        this.belowTicks = 0;
        this.calmTicks = 0;
    }

    private go(next: DefenceState) {
        this.state = next;
        this.ticksInState = 0;
        this.belowTicks = 0;
        this.calmTicks = 0;
    }

    /** One tick. Returns the state after it. */
    step(inputs: DefenceInputs): DefenceState {
        const target = targetState(inputs);
        const current = this.state;
        const targetRank = RANK[target];
        const currentRank = RANK[current];
        const urgent = target === DEFENCE_EMERGENCY || target === DEFENCE_ESCAPING;
        const dwelled = ++this.ticksInState >= MIN_DWELL;

        if (current === DEFENCE_RECOVERING) {
            if (targetRank >= 2) {
                this.calmTicks = 0;
                if (dwelled || urgent) this.go(target);
            } else if (++this.calmTicks >= RECOVER_TICKS && dwelled) {
                this.go(DEFENCE_MONITORING);
            }
            return this.state;
        }

        if (targetRank > currentRank) {
            this.belowTicks = 0;
            if (dwelled || urgent) this.go(target);
            return this.state;
        }

        if (targetRank === currentRank) {
            this.belowTicks = 0;
            return this.state;
        }

        if (++this.belowTicks < LEAVE_TICKS || !dwelled) return this.state;
        this.go(currentRank >= 2 && targetRank < 2 ? DEFENCE_RECOVERING : target);
        return this.state;
    }
}
