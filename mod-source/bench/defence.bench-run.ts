/**
 * Package 2 (defence) bench: what DefenseSystem.start (damage sum, O-01) and the Advanced Defence controller
 * (DefenceController.update) cost per tick with 4 enemies around us. Budget for the controller: 0.02 ms per tick.
 * Each part runs WARMUP unmeasured rounds, then ROUNDS rounds of TICKS calls; median, p90 and min round are reported.
 * The budget fails only when the median AND the best round are both over it: a busy PC inflates the median but rarely
 * the best round, while a real regression raises both. Budget override: FALCON_BENCH_DEFENCE_BUDGET_US.
 *
 * Run: npx vitest run --config vitest.bench.config.mts mod-source/bench/defence.bench-run.ts
 */
import os from "os";
import { performance } from "perf_hooks";
import { describe, expect, it } from "vitest";
import { ME, startGame } from "../test/helpers/game";

const TICKS = 2000;
const ROUNDS = 9;
const WARMUP = 3;
// 20 µs: a quiet PC runs ~3-7 µs, so this catches a ~4x regression; busy-PC noise is covered by needing median AND min over it.
const BUDGET_US = Number(process.env.FALCON_BENCH_DEFENCE_BUDGET_US) || 20;
const ENEMIES = 4;

function stats(values: number[]) {
    const sorted = [...values].sort((a, b) => a - b);
    return {
        med: sorted[Math.floor(sorted.length / 2)]!,
        p90: sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.9) - 1)]!,
        min: sorted[0]!
    };
}

function conditions() {
    const load = os.loadavg()[0]!;
    return `rounds ${ROUNDS}, warmup ${WARMUP}, cpus ${os.cpus().length}${load ? `, loadavg ${load.toFixed(2)}` : ""}`;
}

function report(name: string, rounds: number[], budget?: number) {
    const { med, p90, min } = stats(rounds);
    process.stdout
        .write(`[defence bench] ${name}: median ${med.toFixed(2)} / p90 ${p90.toFixed(2)} / min ${min.toFixed(2)} µs/tick${budget ? ` (budget ${budget} µs)` : ""} [${conditions()}]
`);
    return { med, min };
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
        for (const id of ["defenceSystem", "defenceThreatDetection", "defencePrediction", "defenceAttackPrediction"])
            items[id] = { status: true };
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
        for (let r = -WARMUP; r < ROUNDS; r++) {
            let ms = 0;
            for (let t = 0; t < TICKS; t++) {
                tickState.brainState.randomHitStates.length = 0;
                const a = performance.now();
                DefenseSystem.start();
                DefenseSystem.conclude();
                ms += performance.now() - a;
            }
            if (r >= 0) rounds.push((ms / TICKS) * 1000);
        }
        report("DefenseSystem.start+conclude", rounds);
        game.done();
    });

    it("DefenceController.update (budget 20 µs)", async () => {
        const game = await setup(true);
        const { default: DefenceController } = await import("@core/mod/defense/threat/DefenceController");
        const { tickState } = await import("@core/TickState");

        const rounds: number[] = [];
        for (let r = -WARMUP; r < ROUNDS; r++) {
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
            if (r >= 0) rounds.push((ms / TICKS) * 1000);
        }
        const { med, min } = report("DefenceController.update", rounds, BUDGET_US);
        expect(med < BUDGET_US || min < BUDGET_US, `median ${med.toFixed(2)} and best ${min.toFixed(2)} µs both over ${BUDGET_US} µs`).toBe(
            true
        );
        game.done();
    });
});
