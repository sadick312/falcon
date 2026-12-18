/**
 * observe() records contention for !prof without blocking packets.
 * propose()/finalize() collect a winner before a send. take() is the
 * single-step path for decisions already reconciled by the owning module.
 * Manual input and temporary placement/food selections are separate events.
 */
export const ArbiterSlot = {
    HELD_ITEM: 0,
    HAT: 1,
    ACCESSORY: 2,
    MOVE: 3,
    ATTACK: 4
} as const;

export type ArbiterSlotId = (typeof ArbiterSlot)[keyof typeof ArbiterSlot];

export const ArbiterPriority = {
    UTILITY: 1,
    PRESSURE: 2,
    TRAP: 3,
    KILL: 4,
    ESCAPE: 5,
    SURVIVE: 6
} as const;

export type ArbiterPriorityLevel = (typeof ArbiterPriority)[keyof typeof ArbiterPriority];

const SLOT_COUNT = 5;
const MAX_CONFLICT_PAIRS = 64;
const SLOT_NAMES = ["HELD_ITEM", "HAT", "ACCESSORY", "MOVE", "ATTACK"] as const;

export default class TickArbiter {
    /** Claims are only counted while the profiler runs (`!prof`); off, observe() is a single branch on the hot path. */
    static enabled = false;

    // All three per-tick tables reset together, including when profiling is off.
    private static readonly tickState = new Uint8Array(3 * SLOT_COUNT);
    private static readonly slotPriority = this.tickState.subarray(0, SLOT_COUNT);
    private static readonly slotOwner: string[] = ["", "", "", "", ""];

    private static readonly decisionPriority = this.tickState.subarray(SLOT_COUNT, 2 * SLOT_COUNT);
    private static readonly decisionOwner: string[] = ["", "", "", "", ""];
    private static readonly decisionLocked = this.tickState.subarray(2 * SLOT_COUNT);

    // Priority 0 means empty. Null is a real decision (stop moving).
    private static readonly values: (number | null)[] = [null, null, null, null, null];
    private static readonly rejected = new Uint32Array(SLOT_COUNT);
    private static readonly late = new Uint32Array(SLOT_COUNT);

    private static readonly claimCounts = new Uint32Array(SLOT_COUNT);
    private static readonly conflictCounts = new Uint32Array(SLOT_COUNT);
    private static readonly inversionCounts = new Uint32Array(SLOT_COUNT);
    private static readonly conflictPairs = new Map<string, number>();

    static resetTick() {
        this.tickState.fill(0);
    }

    static resetStats() {
        // Starting a profiling window must never change live gameplay decisions.
        this.slotPriority.fill(0);
        this.rejected.fill(0);
        this.late.fill(0);
        this.claimCounts.fill(0);
        this.conflictCounts.fill(0);
        this.inversionCounts.fill(0);
        this.conflictPairs.clear();
    }

    /**
     * Proposes an exclusive decision owner for `slot` this tick.
     * Higher priority wins before `commit()`; equal priority keeps the first owner.
     */
    static offer(slot: ArbiterSlotId, priority: ArbiterPriorityLevel, owner: string): boolean {
        if (this.decisionLocked[slot]) return false;

        const current = this.decisionPriority[slot];
        if (current === 0 || priority > current) {
            this.decisionPriority[slot] = priority;
            this.decisionOwner[slot] = owner;
            this.values[slot] = null;
            return true;
        }

        return current === priority && this.decisionOwner[slot] === owner;
    }

    static propose(slot: ArbiterSlotId, priority: ArbiterPriorityLevel, owner: string, value: number | null) {
        if (this.enabled) this.observe(slot, priority, owner);
        // Unlike offer(), a repeated owner cannot silently change its payload.
        if (this.decisionLocked[slot] || priority <= this.decisionPriority[slot]) {
            if (this.enabled) {
                this.rejected[slot]++;
                if (this.decisionLocked[slot]) this.late[slot]++;
            }
            return false;
        }
        this.decisionPriority[slot] = priority;
        this.decisionOwner[slot] = owner;
        this.values[slot] = value;
        return true;
    }

    static value(slot: ArbiterSlotId): number | null | undefined {
        return this.decisionPriority[slot] ? this.values[slot] : undefined;
    }

    /** Discard only an uncommitted plan, never a sent packet. */
    static discard(slot: ArbiterSlotId) {
        if (!this.decisionLocked[slot]) this.decisionPriority[slot] = 0;
    }

    static finalize(slot: ArbiterSlotId): boolean {
        return this.commit(slot, this.decisionOwner[slot]);
    }

    static take(slot: ArbiterSlotId, priority: ArbiterPriorityLevel, owner: string, value: number | null) {
        return this.propose(slot, priority, owner, value) && this.finalize(slot);
    }

    static owns(slot: ArbiterSlotId, owner: string): boolean {
        return this.decisionPriority[slot] !== 0 && this.decisionOwner[slot] === owner;
    }

    static commit(slot: ArbiterSlotId, owner: string): boolean {
        if (this.decisionLocked[slot]) return false;
        if (!this.owns(slot, owner)) return false;

        this.decisionLocked[slot] = 1;
        return true;
    }

    /**
     * Records a same-tick claim on `slot` with `priority` by `owner`.
     * Returns `true` if `owner` would win the slot under strict priority
     * arbitration, `false` if a higher-or-equal priority owner already holds it.
     * In Phase 3A this is observational only and never blocks packets.
     */
    static observe(slot: ArbiterSlotId, priority: ArbiterPriorityLevel, owner: string): boolean {
        if (!this.enabled) return true;
        this.claimCounts[slot]++;
        const currentPriority = this.slotPriority[slot];

        if (currentPriority === 0) {
            this.slotPriority[slot] = priority;
            this.slotOwner[slot] = owner;
            return true;
        }

        const currentOwner = this.slotOwner[slot];
        // Repeated identical-owner claims on the same slot (e.g. multi-heal food loop) are not conflicts.
        if (currentOwner === owner && currentPriority === priority) {
            return true;
        }

        this.conflictCounts[slot]++;

        if (priority > currentPriority) {
            this.inversionCounts[slot]++;
            this.recordPair(SLOT_NAMES[slot], owner, ">", currentOwner);
            this.slotPriority[slot] = priority;
            this.slotOwner[slot] = owner;
            return true;
        }

        this.recordPair(SLOT_NAMES[slot], currentOwner, ">=", owner);
        return false;
    }

    private static recordPair(slotName: string, winner: string, op: ">" | ">=", loser: string) {
        const key = `${slotName}:${winner}${op}${loser}`;
        const prev = this.conflictPairs.get(key);
        if (prev !== undefined) {
            this.conflictPairs.set(key, prev + 1);
            return;
        }
        if (this.conflictPairs.size < MAX_CONFLICT_PAIRS) {
            this.conflictPairs.set(key, 1);
        }
    }

    static getSlotConflicts(slot: ArbiterSlotId): number {
        return this.conflictCounts[slot];
    }

    static getSlotInversions(slot: ArbiterSlotId): number {
        return this.inversionCounts[slot];
    }

    static getSlotClaims(slot: ArbiterSlotId): number {
        return this.claimCounts[slot];
    }

    static getCurrentOwner(slot: ArbiterSlotId): string {
        return this.slotPriority[slot] === 0 ? "" : this.slotOwner[slot];
    }

    static formatReport(): string[] {
        let totalConflicts = 0;
        for (let i = 0; i < SLOT_COUNT; i++) totalConflicts += this.conflictCounts[i] + this.rejected[i];
        if (totalConflicts === 0) return [];

        const lines: string[] = [];
        for (let i = 0; i < SLOT_COUNT; i++) {
            const c = this.conflictCounts[i];
            if (this.rejected[i]) lines.push(`arbiter ${SLOT_NAMES[i]}: ${this.rejected[i]} rejected (${this.late[i]} after commit)`);
            if (c === 0) continue;
            const inv = this.inversionCounts[i];
            lines.push(`arbiter ${SLOT_NAMES[i]}: ${c} conflicts (${inv} inversions) / ${this.claimCounts[i]} claims`);
        }

        const topPairs = [...this.conflictPairs.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 6);
        for (const [pair, count] of topPairs) {
            lines.push(`  ${pair} x${count}`);
        }
        return lines;
    }
}
