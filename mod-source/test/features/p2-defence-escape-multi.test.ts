// Package 2, Advanced Defence: escape direction scored against every ranked threat, not just the top one.
import { describe, expect, it } from "vitest";
import { THREAT_CRITICAL, THREAT_HIGH, THREAT_LOW, THREAT_MODERATE } from "@core/mod/defense/threat/ThreatClassifier";
import { chooseEscapeDir, EscapeThreat } from "@core/mod/defense/threat/EscapePlanner";

const ME = { x: 1000, y: 1000 };
const free = () => false;

function threat(x: number, y: number, level: number): EscapeThreat {
    return { level, player: { real_position: { x, y } } };
}

/** The planner before multi-threat scoring (top threat only), kept verbatim as the single-threat reference. */
function oldChooseEscapeDir(myX: number, myY: number, threatX: number, threatY: number, isBlocked: (dir: number) => boolean) {
    const step = (Math.PI * 2) / 8;
    const away = Math.atan2(myY - threatY, myX - threatX);
    let best: number | null = null;
    let bestScore = -Infinity;
    for (let k = 0; k < 8; k++) {
        const offset = (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * step;
        const score = Math.cos(offset);
        if (score < -1e-9 || score <= bestScore) continue;
        const dir = away + offset;
        if (isBlocked(dir)) continue;
        best = dir;
        bestScore = score;
    }
    return best;
}

/** Cosine of the angle between direction `dir` and the direction from ME to (x, y): 1 = straight at it. */
function toward(dir: number, x: number, y: number) {
    return Math.cos(dir - Math.atan2(y - ME.y, x - ME.x));
}

describe("single threat: identical to the old top-threat-only planner", () => {
    const blockers: [string, (dir: number) => boolean][] = [
        ["nothing blocked", free],
        ["east half blocked", (d) => Math.cos(d) > 0.1],
        ["north blocked", (d) => Math.sin(d) < -0.5],
        ["only toward the threat free", (d) => Math.cos(d) > -0.5],
        ["everything blocked", () => true]
    ];
    const positions: [number, number][] = [
        [900, 1000],
        [1150, 1000],
        [1000, 850],
        [1100, 1100],
        [870, 1210],
        [1003, 997],
        [1400, 640]
    ];
    for (const [name, isBlocked] of blockers) {
        it.each(positions)(`${name}: threat at (%i, %i)`, (x, y) => {
            for (const level of [THREAT_LOW, THREAT_CRITICAL]) {
                const want = oldChooseEscapeDir(ME.x, ME.y, x, y, isBlocked);
                expect(chooseEscapeDir(ME.x, ME.y, x, y, isBlocked, [threat(x, y, level)])).toBe(want);
                // A previous direction changes nothing with one threat.
                expect(chooseEscapeDir(ME.x, ME.y, x, y, isBlocked, [threat(x, y, level)], 0.3)).toBe(want);
                // Old call shape (no threat list) too.
                expect(chooseEscapeDir(ME.x, ME.y, x, y, isBlocked)).toBe(want);
            }
        });
    }
});

describe("several threats", () => {
    const cases: { name: string; threats: EscapeThreat[] }[] = [
        { name: "opposite sides (east top, west)", threats: [threat(1150, 1000, THREAT_CRITICAL), threat(850, 1000, THREAT_HIGH)] },
        { name: "front + rear, rear farther", threats: [threat(1120, 1000, THREAT_CRITICAL), threat(780, 1000, THREAT_MODERATE)] },
        {
            name: "left + right of the escape line",
            threats: [threat(1000, 850, THREAT_CRITICAL), threat(850, 1040, THREAT_HIGH), threat(1150, 1040, THREAT_HIGH)]
        },
        {
            name: "three around",
            threats: [threat(1150, 1000, THREAT_CRITICAL), threat(1000, 820, THREAT_HIGH), threat(1000, 1180, THREAT_HIGH)]
        },
        {
            name: "four around",
            threats: [
                threat(1150, 1000, THREAT_CRITICAL),
                threat(1000, 820, THREAT_HIGH),
                threat(1000, 1180, THREAT_HIGH),
                threat(820, 1000, THREAT_HIGH)
            ]
        }
    ];

    it.each(cases)("$name: never toward the top threat, never straight at another, deterministic", ({ threats }) => {
        const top = threats[0]!.player!.real_position;
        const dir = chooseEscapeDir(ME.x, ME.y, top.x, top.y, free, threats)!;
        expect(dir).not.toBeNull();
        expect(toward(dir, top.x, top.y)).toBeLessThanOrEqual(1e-9);
        for (const t of threats) expect(toward(dir, t.player!.real_position.x, t.player!.real_position.y)).toBeLessThan(0.9);
        expect(chooseEscapeDir(ME.x, ME.y, top.x, top.y, free, threats)).toBe(dir);
    });

    it("opposite sides: turns off the line instead of running into the second enemy", () => {
        const threats = [threat(1150, 1000, THREAT_CRITICAL), threat(850, 1000, THREAT_HIGH)];
        const old = oldChooseEscapeDir(ME.x, ME.y, 1150, 1000, free)!;
        expect(toward(old, 850, 1000)).toBeCloseTo(1); // the old planner ran straight at it
        const dir = chooseEscapeDir(ME.x, ME.y, 1150, 1000, free, threats)!;
        expect(toward(dir, 850, 1000)).toBeLessThan(0.8);
    });

    it("left + right symmetric: keeps straight away", () => {
        const threats = [threat(1000, 850, THREAT_CRITICAL), threat(850, 1040, THREAT_HIGH), threat(1150, 1040, THREAT_HIGH)];
        expect(chooseEscapeDir(ME.x, ME.y, 1000, 850, free, threats)).toBeCloseTo(Math.PI / 2);
    });

    it("a threat already far away adds nothing", () => {
        const threats = [threat(1150, 1000, THREAT_CRITICAL), threat(500, 1000, THREAT_CRITICAL)];
        expect(chooseEscapeDir(ME.x, ME.y, 1150, 1000, free, threats)).toBe(oldChooseEscapeDir(ME.x, ME.y, 1150, 1000, free));
    });

    it("every direction blocked: no direction, as before", () => {
        const threats = [threat(1150, 1000, THREAT_CRITICAL), threat(850, 1000, THREAT_HIGH)];
        expect(chooseEscapeDir(ME.x, ME.y, 1150, 1000, () => true, threats)).toBeNull();
    });

    it("every free direction is dangerous: still picks the least bad one", () => {
        // Only west (straight into the second enemy) and north-west are free.
        const isBlocked = (d: number) => !(Math.cos(d) < -0.6 && Math.sin(d) <= 1e-9);
        const threats = [threat(1150, 1000, THREAT_CRITICAL), threat(850, 1000, THREAT_HIGH), threat(900, 900, THREAT_HIGH)];
        const dir = chooseEscapeDir(ME.x, ME.y, 1150, 1000, isBlocked, threats);
        expect(dir).not.toBeNull();
        expect(isBlocked(dir!)).toBe(false);
    });
});

describe("anti flip-flop", () => {
    const top = threat(1150, 1000, THREAT_CRITICAL);
    // A second enemy wobbling just above / just below the escape line, far enough that both sides score close.
    const north = [top, threat(820, 995, THREAT_LOW)];
    const south = [top, threat(820, 1005, THREAT_LOW)];

    it("without the previous direction the pick would flip each tick", () => {
        const a = chooseEscapeDir(ME.x, ME.y, 1150, 1000, free, north)!;
        const b = chooseEscapeDir(ME.x, ME.y, 1150, 1000, free, south)!;
        expect(a).not.toBeCloseTo(b);
    });

    it("with it, the direction holds while the second enemy wobbles", () => {
        let dir = chooseEscapeDir(ME.x, ME.y, 1150, 1000, free, north);
        const first = dir;
        for (let tick = 0; tick < 6; tick++) {
            dir = chooseEscapeDir(ME.x, ME.y, 1150, 1000, free, tick % 2 === 0 ? south : north, dir);
            expect(dir).toBe(first);
        }
    });

    it("switches once the second enemy moves into the path (clearly better elsewhere)", () => {
        const first = chooseEscapeDir(ME.x, ME.y, 1150, 1000, free, north)!;
        const inPath = [top, threat(ME.x + Math.cos(first) * 120, ME.y + Math.sin(first) * 120, THREAT_HIGH)];
        const next = chooseEscapeDir(ME.x, ME.y, 1150, 1000, free, inPath, first)!;
        expect(next).not.toBe(first);
        expect(toward(next, inPath[1]!.player!.real_position.x, inPath[1]!.player!.real_position.y)).toBeLessThan(0.8);
    });

    it("a far level-0 enemy changes nothing: same as the single-threat result for any previous direction", () => {
        const far = [top, threat(5000, 5000, THREAT_LOW)];
        const away = Math.atan2(ME.y - 1000, ME.x - 1150);
        for (let k = -15; k <= 15; k++) {
            const prev = away + k * 0.1; // off the 8-direction grid too, where the old hysteresis would hold it
            expect(chooseEscapeDir(ME.x, ME.y, 1150, 1000, free, far, prev)).toBe(
                chooseEscapeDir(ME.x, ME.y, 1150, 1000, free, [top], prev)
            );
        }
    });

    it("drops the previous direction when it is now blocked", () => {
        const first = chooseEscapeDir(ME.x, ME.y, 1150, 1000, free, north)!;
        const next = chooseEscapeDir(ME.x, ME.y, 1150, 1000, (d) => d === first, south, first);
        expect(next).not.toBe(first);
        expect(next).not.toBeNull();
    });
});
