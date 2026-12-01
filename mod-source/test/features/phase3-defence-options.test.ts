// Phase 3 options, both off by default:
//  - "No New Combos In Emergency" (defenceBlockCombos): while the advanced defence is in EMERGENCY/ESCAPING,
//    AttackManager picks no new attack combo.
//  - "Pattern Recognition Timer In Ticks" (patternRecTickTimer, L-08): Pattern Recognition forgets a spike-tick
//    pattern after 46 quiet server ticks instead of 5 s of real time.
//  - Phase 5, "Lag Blocks Combos" (lagBlocksCombos): no new attack combo while PingTracker.getQuality() is "lagging".
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const BULL_HELMET = 7;
const MUSKET_BULLET = 5;
const EMERGENCY = 4;

describe("No New Combos In Emergency", () => {
    /** Projectile Sync's bull hit (see projectile-sync.test.ts) with our health at 30: the defence goes to EMERGENCY. */
    async function play(block: boolean) {
        const { default: items } = await import("@constants/items");
        game = await startGame({ enable: ["projectileSync", "defenceSystem", ...(block ? ["defenceBlockCombos"] : [])] });
        const { default: DefenceController } = await import("@core/mod/defense/threat/DefenceController");
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1100, y: 1000 });
        game.spawn({ sid: 3, x: 1600, y: 1000, weaponIndex: 15 });
        game.setLoadout([5], [0, 3, 6, 10]);
        game.update();
        game.setHealth(ME, 30);

        const p = items.projectiles[MUSKET_BULLET];
        game.handlers.X(1500, 1000, Math.PI, p.range, p.speed, MUSKET_BULLET, 0, 900);
        const states: number[] = [];
        for (let i = 0; i < 3; i++) {
            game.update();
            states.push(DefenceController.getState());
        }
        const bullHits = game.sent.filter((s) => s.type === "c" && s.args[1] === BULL_HELMET).length;
        return { states, bullHits, block: DefenceController.blockNewCombos };
    }

    it("off (default): the bull hit still starts in EMERGENCY", async () => {
        const r = await play(false);
        expect(r.states).toContain(EMERGENCY);
        expect(r.block).toBe(false);
        expect(r.bullHits).toBeGreaterThan(0);
    });

    it("on: no combo starts while in EMERGENCY", async () => {
        const r = await play(true);
        expect(r.states).toContain(EMERGENCY);
        expect(r.block).toBe(true);
        expect(r.bullHits).toBe(0);
    });
});

describe("Lag Blocks Combos (Phase 5)", () => {
    /** Projectile Sync's bull hit at a given stable ping. */
    async function bullHits(ping: number, option: boolean) {
        const { default: items } = await import("@constants/items");
        game = await startGame({ enable: ["projectileSync", ...(option ? ["lagBlocksCombos"] : [])] });
        const { default: PingTracker } = await import("@core/mod/utils/PingTracker");
        PingTracker.reset();
        for (let i = 0; i < 5; i++) PingTracker.update(ping);
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1100, y: 1000 });
        game.spawn({ sid: 3, x: 1600, y: 1000, weaponIndex: 15 });
        game.setLoadout([5], [0, 3, 6, 10]);
        game.update();
        const p = items.projectiles[MUSKET_BULLET];
        game.handlers.X(1500, 1000, Math.PI, p.range, p.speed, MUSKET_BULLET, 0, 900);
        for (let i = 0; i < 3; i++) game.update();
        return game.sent.filter((s) => s.type === "c" && s.args[1] === BULL_HELMET).length;
    }

    it("ping quality: good, unstable (jitter 55+), lagging (stable ping 250+, one spike isn't enough)", async () => {
        const { default: PingTracker } = await import("@core/mod/utils/PingTracker");
        PingTracker.reset();
        for (const ping of [60, 60, 60]) PingTracker.update(ping);
        expect(PingTracker.getQuality()).toBe("good");
        PingTracker.update(900); // one spike: the median stays 60
        expect(PingTracker.getQuality()).not.toBe("lagging");
        PingTracker.reset();
        for (const ping of [60, 200, 60, 200, 60, 200, 60, 200]) PingTracker.update(ping);
        expect(PingTracker.getQuality()).toBe("unstable");
        PingTracker.reset();
        for (let i = 0; i < 5; i++) PingTracker.update(300);
        expect(PingTracker.getQuality()).toBe("lagging");
    });

    it("on: no combo starts while lagging (300 ms)", async () => {
        expect(await bullHits(300, true)).toBe(0);
    });

    it("on, good ping (60 ms): combos start as usual", async () => {
        expect(await bullHits(60, true)).toBeGreaterThan(0);
    });

    it("off (default): combos start even while lagging", async () => {
        expect(await bullHits(300, false)).toBeGreaterThan(0);
    });
});

describe("Pattern Recognition Timer In Ticks (L-08)", () => {
    type Internals = {
        spikeTickPatternRec: { reset: boolean; resetTicks: number };
        handleSpikePlacement(hammer: boolean, primary: number, spike: number, onMe: boolean): void;
    };

    /** Records a spike near us at tick 100, then checks at `quietTicks` later (the fake clock doesn't move). */
    async function forgets(tickTimer: boolean, quietTicks: number) {
        game = await startGame({ enable: ["usePatternRec", ...(tickTimer ? ["patternRecTickTimer"] : [])] });
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 4000, y: 4000 });
        game.update();
        const { default: DefenseSystem } = await import("@core/mod/defense/DefenseSystem");
        const { default: ModManager } = await import("@core/ModManager");
        const { tickState } = await import("@core/TickState");
        const ds = DefenseSystem as unknown as Internals;

        ModManager.tick = 100;
        ds.handleSpikePlacement(false, 30, 20, true);
        ds.spikeTickPatternRec.reset = false;
        const before = ds.spikeTickPatternRec.resetTicks;

        ModManager.tick = 100 + quietTicks;
        tickState.activityList.length = 0;
        ds.handleSpikePlacement(false, 30, 20, false);
        return ds.spikeTickPatternRec.resetTicks > before && tickState.activityList.includes("resetSpikeTickPR+");
    }

    it("on: keeps the pattern for 45 quiet ticks, forgets it at 46", async () => {
        expect(await forgets(true, 45)).toBe(false);
        game?.done();
        expect(await forgets(true, 46)).toBe(true);
    });

    it("off (default): ticks don't matter, only 5 s of real time", async () => {
        expect(await forgets(false, 500)).toBe(false);
    });
});
