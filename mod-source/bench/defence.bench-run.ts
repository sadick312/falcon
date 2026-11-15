/**
 * Package 2 (defence) bench: what DefenseSystem.start (damage sum, O-01) and the Advanced Defence controller
 * (DefenceController.update) cost per tick with 4 enemies around us. Budget for the controller: 0.05 ms per tick.
 * Each part runs ROUNDS rounds of TICKS calls; the median round is reported.
 *
 * Run: npx vitest run --config vitest.bench.config.mts mod-source/bench/defence.bench-run.ts
 */
import { performance } from "perf_hooks";
import { describe, expect, it } from "vitest";
import { ME, startGame } from "../test/helpers/game";

const TICKS = 2000;
const ROUNDS = 7;
const ENEMIES = 4;

function median(values: number[]) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
}

async function setup(defenceOn: boolean) {
    const game = await startGame();
    game.spawn({ sid: ME, x: 3000, y: 3000, weaponIndex: 5 });
    for (let e = 0; e < ENEMIES; e++) {
        const a = (e / ENEMIES) * Math.PI * 2;
        game.spawn({ sid: 2 + e, x: 3000 + 150 * Math.cos(a), y: 3000 + 150 * Math.sin(a), weaponIndex: 5, dir: a + Math.PI });
    }
    game.setLoadout([5, 10], [0, 3, 6, 10, 15]);
    if (defenceOn) {
        const items = game.Menu.itemMap as Record<string, { status: unknown }>;
        for (const id of ["defenceSystem", "defenceThreatDetection", "defencePrediction", "defenceAttackPrediction"]) items[id] = { status: true };
    }
    game.update();
    game.update();
    return game;
}

describe("defence cost per tick (4 enemies)", () => {
    it("DefenseSystem.start (O-01)", async () => {
        const game = await setup(false);
        const { default: DefenseSystem } = await import("@core/mod/defense/DefenseSystem");
        const { tickState } = await import("@core/TickState");

        const rounds: number[] = [];
        for (let r = 0; r < ROUNDS; r++) {
            let ms = 0;
            for (let t = 0; t < TICKS; t++) {
                tickState.brainState.randomHitStates.length = 0;
                const a = performance.now();
                DefenseSystem.start();
                DefenseSystem.conclude();
                ms += performance.now() - a;
            }
            rounds.push(ms / TICKS * 1000);
        }
        process.stdout.write(`[defence bench] DefenseSystem.start+conclude: median ${median(rounds).toFixed(2)} µs/tick (rounds: ${rounds.map(v => v.toFixed(2)).join(", ")})\n`);
        game.done();
    });

    it("DefenceController.update (budget 50 µs)", async () => {
        const game = await setup(true);
        const { default: DefenceController } = await import("@core/mod/defense/threat/DefenceController");
        const { tickState } = await import("@core/TickState");

        const rounds: number[] = [];
        for (let r = 0; r < ROUNDS; r++) {
            let ms = 0;
            for (let t = 0; t < TICKS; t++) {
                // A new tick every call, so the tracker takes a sample each time (positions move a little).
                if (t % 50 === 0) {
                    const changes = [];
                    for (let e = 0; e < ENEMIES; e++) {
                        const a = (e / ENEMIES) * Math.PI * 2 + t * 0.001;
                        changes.push({ sid: 2 + e, x: 3000 + (150 + (t % 100)) * Math.cos(a), y: 3000 + (150 + (t % 100)) * Math.sin(a) });
                    }
                    game.update(changes);
                }
                tickState.tick++;
                const a = performance.now();
                DefenceController.update();
                ms += performance.now() - a;
            }
            rounds.push(ms / TICKS * 1000);
        }
        const med = median(rounds);
        process.stdout.write(`[defence bench] DefenceController.update: median ${med.toFixed(2)} µs/tick (rounds: ${rounds.map(v => v.toFixed(2)).join(", ")}; budget 50 µs)\n`);
        expect(med).toBeLessThan(50);
        game.done();
    });
});
