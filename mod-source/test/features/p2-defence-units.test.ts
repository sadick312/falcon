// Package 2, Advanced Defence: the parts that need no game (tracker, threat rules, ranking, attack labels, state
// machine transition table, escape direction).
import { describe, expect, it } from "vitest";
import ThreatTracker, { MAX_TRACKED, STALE_TICKS } from "@core/mod/defense/threat/ThreatTracker";
import {
    attackLabel,
    classifyEnemy,
    EnemyThreatInput,
    isAttackPredicted,
    RankedThreat,
    sortThreats,
    survivalLevel,
    THREAT_CRITICAL,
    THREAT_HIGH,
    THREAT_LOW,
    THREAT_MODERATE,
    THREAT_NONE,
    timeToReach
} from "@core/mod/defense/threat/ThreatClassifier";
import DefenceStateMachine, {
    DEFENCE_DEFENDING,
    DEFENCE_EMERGENCY,
    DEFENCE_ESCAPING,
    DEFENCE_IDLE,
    DEFENCE_MONITORING,
    DEFENCE_RECOVERING,
    DEFENCE_THREAT_DETECTED,
    DefenceInputs,
    LEAVE_TICKS,
    RECOVER_TICKS
} from "@core/mod/defense/threat/DefenceStateMachine";
import { chooseEscapeDir } from "@core/mod/defense/threat/EscapePlanner";

const ME = { x: 1000, y: 1000 };

describe("ThreatTracker", () => {
    it("smooths velocity and measures the closing speed toward us", () => {
        const t = new ThreatTracker();
        for (let tick = 1; tick <= 5; tick++) t.update(2, 1400 - tick * 20, 1000, ME.x, ME.y, tick);
        const e = t.get(2)!;
        expect(e.vx).toBeCloseTo(-20);
        expect(e.closingSpeed).toBeCloseTo(20);
        expect(e.closingTicks).toBe(4);
        expect(e.count).toBe(5);
    });

    it("flags a turn of more than 60 degrees, not a small one", () => {
        const t = new ThreatTracker();
        t.update(2, 0, 0, ME.x, ME.y, 1);
        t.update(2, 10, 0, ME.x, ME.y, 2);
        t.update(2, 20, 3, ME.x, ME.y, 3); // ~17°
        expect(t.get(2)!.directionChanged).toBe(false);
        t.update(2, 20, 13, ME.x, ME.y, 4); // 90°
        expect(t.get(2)!.directionChanged).toBe(true);
    });

    it("drops an enemy not seen for 3 ticks", () => {
        const t = new ThreatTracker();
        t.update(2, 0, 0, ME.x, ME.y, 10);
        t.prune(10 + STALE_TICKS - 1);
        expect(t.get(2)).not.toBeNull();
        t.prune(10 + STALE_TICKS);
        expect(t.get(2)).toBeNull();
    });

    it("keeps at most 16 enemies, reusing the same slot objects", () => {
        const t = new ThreatTracker();
        const slots = [...t.slots];
        for (let sid = 0; sid < MAX_TRACKED + 4; sid++) t.update(sid, sid, 0, ME.x, ME.y, sid);
        expect(t.activeCount()).toBe(MAX_TRACKED);
        expect(t.get(0)).toBeNull(); // the oldest went first
        expect(t.get(MAX_TRACKED + 3)).not.toBeNull();
        expect(t.slots.every((s, i) => s === slots[i])).toBe(true);
    });

    it("predicts p + v*h, never past 5 ticks, with uncertainty growing with h and with unsteady movement", () => {
        const t = new ThreatTracker();
        for (let tick = 1; tick <= 4; tick++) t.update(2, tick * 10, 0, ME.x, ME.y, tick);
        const e = t.get(2)!;
        const out = { x: 0, y: 0, radius: 0 };
        expect(ThreatTracker.predict(e, 2, out).x).toBeCloseTo(40 + 20);
        const r2 = out.radius;
        expect(ThreatTracker.predict(e, 9, out).x).toBeCloseTo(40 + 50); // clamped to 5
        expect(out.radius).toBeGreaterThan(r2);

        const zig = new ThreatTracker();
        for (let tick = 1; tick <= 6; tick++) zig.update(2, tick * 10, tick % 2 ? 15 : -15, ME.x, ME.y, tick);
        expect(ThreatTracker.predict(zig.get(2)!, 2, { x: 0, y: 0, radius: 0 }).radius).toBeGreaterThan(r2);
    });

    it("counts a second sample in the same tick as no movement", () => {
        const t = new ThreatTracker();
        t.update(2, 0, 0, ME.x, ME.y, 1);
        t.update(2, 10, 0, ME.x, ME.y, 2);
        t.update(2, 10, 0, ME.x, ME.y, 2);
        expect(t.get(2)!.count).toBe(2);
        expect(t.get(2)!.vx).toBeCloseTo(10);
    });
});

function input(over: Partial<EnemyThreatInput> = {}): EnemyThreatInput {
    return {
        distance: 300,
        closingSpeed: 0,
        closingTicks: 0,
        reach: 200,
        inWeaponRange: false,
        detectionRange: 400,
        horizon: 2,
        trapped: false,
        spikeThreats: 0,
        ...over
    };
}

describe("threat rules", () => {
    it("CRITICAL: trapped, enemy in weapon range and a spike threat", () => {
        expect(classifyEnemy(input({ trapped: true, inWeaponRange: true, spikeThreats: 1 }))).toBe(THREAT_CRITICAL);
        expect(classifyEnemy(input({ trapped: true, inWeaponRange: true, spikeThreats: 0 }))).toBe(THREAT_HIGH);
    });

    it("HIGH: in weapon range, or reaching it within the horizon (only with prediction on)", () => {
        expect(classifyEnemy(input({ inWeaponRange: true }))).toBe(THREAT_HIGH);
        expect(classifyEnemy(input({ distance: 250, closingSpeed: 30, closingTicks: 3 }))).toBe(THREAT_HIGH);
        expect(classifyEnemy(input({ distance: 250, closingSpeed: 30, closingTicks: 3, horizon: 0 }))).toBe(THREAT_MODERATE);
    });

    it("MODERATE needs >1 px/tick closing for 2 ticks inside the detection range; otherwise LOW", () => {
        expect(classifyEnemy(input({ closingSpeed: 5, closingTicks: 2 }))).toBe(THREAT_MODERATE);
        expect(classifyEnemy(input({ closingSpeed: 5, closingTicks: 1 }))).toBe(THREAT_LOW);
        expect(classifyEnemy(input({ closingSpeed: 0.9, closingTicks: 5 }))).toBe(THREAT_LOW);
        expect(classifyEnemy(input({ distance: 900, closingSpeed: 5, closingTicks: 5 }))).toBe(THREAT_LOW);
    });

    it("time to reach: 0 in reach, Infinity when not closing", () => {
        expect(timeToReach(input({ inWeaponRange: true }))).toBe(0);
        expect(timeToReach(input({ closingSpeed: 0 }))).toBe(Infinity);
        expect(timeToReach(input({ distance: 300, closingSpeed: 20 }))).toBeCloseTo(5);
    });

    it("survival level: damage total >= health is CRITICAL, >= half is HIGH, ranged insta is HIGH", () => {
        expect(survivalLevel(THREAT_LOW, 100, 100, 0)).toBe(THREAT_CRITICAL);
        expect(survivalLevel(THREAT_LOW, 50, 100, 0)).toBe(THREAT_HIGH);
        expect(survivalLevel(THREAT_LOW, 10, 100, 1)).toBe(THREAT_HIGH);
        expect(survivalLevel(THREAT_NONE, 0, 100, 0)).toBe(THREAT_NONE);
    });

    it("ranks by level, then time to reach, then damage: a farther fast-closing enemy outranks a nearer idle one", () => {
        const near: RankedThreat = {
            sid: 2,
            level: classifyEnemy(input({ distance: 220 })),
            timeToReach: timeToReach(input({ distance: 220 })),
            expectedDamage: 45
        };
        const farFast: RankedThreat = {
            sid: 3,
            level: classifyEnemy(input({ distance: 380, closingSpeed: 25, closingTicks: 3 })),
            timeToReach: timeToReach(input({ distance: 380, closingSpeed: 25, closingTicks: 3 })),
            expectedDamage: 45
        };
        const list = [near, farFast];
        sortThreats(list, 2);
        expect(list[0]).toBe(farFast);

        const a: RankedThreat = { sid: 5, level: THREAT_MODERATE, timeToReach: 4, expectedDamage: 20 };
        const b: RankedThreat = { sid: 4, level: THREAT_MODERATE, timeToReach: 4, expectedDamage: 60 };
        const c: RankedThreat = { sid: 6, level: THREAT_MODERATE, timeToReach: 2, expectedDamage: 1 };
        const l2 = [a, b, c];
        sortThreats(l2, 3);
        expect(l2.map((x) => x.sid)).toEqual([6, 4, 5]);
    });

    it("labels an attack predicted only in range + reloaded + facing within 30°, actual only when damage arrived", () => {
        expect(isAttackPredicted(true, true, 0.4)).toBe(true);
        expect(isAttackPredicted(true, true, 0.6)).toBe(false);
        expect(isAttackPredicted(true, false, 0)).toBe(false);
        expect(isAttackPredicted(false, true, 0)).toBe(false);
        expect(attackLabel(false, true)).toBe("predicted");
        expect(attackLabel(true, false)).toBe("actual");
        expect(attackLabel(false, false)).toBe("none");
    });
});

const calm: DefenceInputs = { enemyInRange: false, level: THREAT_NONE, healthLow: false, escapeNeeded: false };
const watch: DefenceInputs = { ...calm, enemyInRange: true, level: THREAT_LOW };
const moderate: DefenceInputs = { ...watch, level: THREAT_MODERATE };
const high: DefenceInputs = { ...watch, level: THREAT_HIGH };
const critical: DefenceInputs = { ...watch, level: THREAT_CRITICAL };

function run(m: DefenceStateMachine, inputs: DefenceInputs, ticks: number) {
    for (let i = 0; i < ticks; i++) m.step(inputs);
    return m.state;
}

describe("defence state machine (transition table)", () => {
    it("IDLE -> MONITORING after the 2-tick minimum, -> THREAT_DETECTED -> DEFENDING", () => {
        const m = new DefenceStateMachine();
        expect(m.step(watch)).toBe(DEFENCE_IDLE);
        expect(m.step(watch)).toBe(DEFENCE_MONITORING);
        expect(run(m, moderate, 2)).toBe(DEFENCE_THREAT_DETECTED);
        expect(run(m, high, 2)).toBe(DEFENCE_DEFENDING);
    });

    it("enters EMERGENCY at once on CRITICAL or low health, and ESCAPING when an escape is needed", () => {
        const m = new DefenceStateMachine();
        expect(m.step(critical)).toBe(DEFENCE_EMERGENCY);
        expect(m.step({ ...critical, escapeNeeded: true })).toBe(DEFENCE_ESCAPING);
        const n = new DefenceStateMachine();
        expect(n.step({ ...calm, healthLow: true })).toBe(DEFENCE_EMERGENCY);
    });

    it("leaves a state only after 3 ticks below it, through RECOVERING, then MONITORING after 5 calm ticks", () => {
        const m = new DefenceStateMachine();
        run(m, high, 4);
        expect(m.state).toBe(DEFENCE_DEFENDING);
        expect(run(m, watch, LEAVE_TICKS - 1)).toBe(DEFENCE_DEFENDING);
        expect(m.step(watch)).toBe(DEFENCE_RECOVERING);
        expect(run(m, watch, RECOVER_TICKS - 1)).toBe(DEFENCE_RECOVERING);
        expect(m.step(watch)).toBe(DEFENCE_MONITORING);
        expect(run(m, calm, LEAVE_TICKS)).toBe(DEFENCE_IDLE);
    });

    it("steps down one level when the threat only drops a little (DEFENDING -> THREAT_DETECTED)", () => {
        const m = new DefenceStateMachine();
        run(m, high, 4);
        expect(run(m, moderate, LEAVE_TICKS)).toBe(DEFENCE_THREAT_DETECTED);
    });

    it("RECOVERING goes back up when a MODERATE threat returns", () => {
        const m = new DefenceStateMachine();
        run(m, high, 4);
        run(m, watch, LEAVE_TICKS);
        expect(m.state).toBe(DEFENCE_RECOVERING);
        expect(run(m, moderate, 2)).toBe(DEFENCE_THREAT_DETECTED);
    });

    it("ESCAPING -> EMERGENCY only after 3 ticks without the escape need", () => {
        const m = new DefenceStateMachine();
        m.step({ ...critical, escapeNeeded: true });
        expect(run(m, critical, LEAVE_TICKS - 1)).toBe(DEFENCE_ESCAPING);
        expect(m.step(critical)).toBe(DEFENCE_EMERGENCY);
    });

    it("does not flip-flop when the threat alternates every tick", () => {
        const m = new DefenceStateMachine();
        run(m, high, 4);
        let changes = 0;
        let last = m.state;
        for (let i = 0; i < 40; i++) {
            m.step(i % 2 ? high : watch);
            if (m.state !== last) changes++;
            last = m.state;
        }
        expect(changes).toBe(0);
        expect(m.state).toBe(DEFENCE_DEFENDING);
    });

    it("stays at least 2 ticks in a state before climbing further (except into EMERGENCY)", () => {
        const m = new DefenceStateMachine();
        run(m, watch, 2);
        expect(m.state).toBe(DEFENCE_MONITORING);
        expect(m.step(high)).toBe(DEFENCE_MONITORING);
        expect(m.step(high)).toBe(DEFENCE_DEFENDING);
    });
});

describe("escape direction", () => {
    it("goes straight away from the threat when nothing blocks it", () => {
        const dir = chooseEscapeDir(1000, 1000, 900, 1000, () => false)!;
        expect(Math.cos(dir)).toBeCloseTo(1);
    });

    it("avoids blocked directions (traps/spikes) and never heads toward the threat", () => {
        const blockedEast = (d: number) => Math.cos(d) > 0.5; // straight away and ±45° blocked
        const dir = chooseEscapeDir(1000, 1000, 900, 1000, blockedEast)!;
        expect(Math.cos(dir)).toBeCloseTo(0);
        expect(chooseEscapeDir(1000, 1000, 900, 1000, (d) => Math.cos(d) > -0.5)).toBeNull();
    });
});
