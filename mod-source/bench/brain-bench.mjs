// Brain benchmark summary: runs the replay benchmark (replay.bench-run.ts: the recorded games in bench/recordings
// through the real mod, offline) and prints, per recording, the brain tick time, allocations per tick and packets
// per second. It only summarises: the replay, timing and fingerprint code is replay.ts / replay.bench-run.ts.
//
//   node mod-source/bench/brain-bench.mjs [rounds]      (from the repo root; default 3 rounds)
//
// Each round is one `vitest` run of the replay benchmark (1 warm-up + 5 timed replays per recording). Round 1 also
// measures allocations (BENCH_ALLOC=1). Times move a lot between runs on the same PC, so the table shows the best
// round; compare old and new code alternated, best of at least 3 rounds each (see BENCHMARKS.md).
//
// Columns: "tick avg" and "tick p95" are the median over the 5 timed replays of that round (ms per ModManager tick);
// "best" is the fastest replay's total time / ticks. "pkt/s" is packets sent / (ticks × 111 ms), the rate at the
// server's tick speed. "fingerprint" must not change for a pure optimisation.
import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const benchDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(benchDir, "..", "..");
const resultsDir = path.join(benchDir, "results");
const rounds = Math.max(1, Number(process.argv[2] ?? 3));
const TICK_MS = 111;

const best = new Map();
const bytes = new Map();

for (let round = 1; round <= rounds; round++) {
    process.stdout.write(`round ${round}/${rounds}... `);
    const run = spawnSync("npx vitest run --config vitest.bench.config.mts mod-source/bench/replay.bench-run.ts", {
        cwd: repoRoot,
        shell: true,
        encoding: "utf8",
        env: { ...process.env, BENCH_ALLOC: round === 1 ? "1" : "" }
    });
    if (run.status !== 0) {
        console.error(`\nreplay benchmark failed (exit ${run.status}):\n${(run.stdout + run.stderr).slice(-2000)}`);
        process.exit(1);
    }
    console.log("done");

    for (const file of fs.readdirSync(resultsDir)) {
        if (!file.endsWith(".json") || file.includes(".baseline")) continue;
        const r = JSON.parse(fs.readFileSync(path.join(resultsDir, file), "utf8"));
        // Other benchmarks (soak, p3-packet-tracker) write their own results here, without replay rows.
        const tick = r.rows?.find((row) => row.name === "tick");
        if (!tick) continue;
        const row = { ticks: r.ticks, sent: r.sentPackets, fp: r.fingerprint, avg: tick.avgMs, p95: tick.p95Ms, min: tick.minMsPerTick };
        const prev = best.get(r.name);
        if (!prev || row.min < prev.min) best.set(r.name, row);
        if (r.allocations?.length)
            bytes.set(
                r.name,
                r.allocations.reduce((s, a) => s + a.bytesPerTick, 0)
            );
    }
}

const f = (n, d = 3) => n.toFixed(d);
console.log(`\nBrain tick (best of ${rounds} rounds)`);
console.log("| Recording | Ticks | Tick best (ms) | Tick avg | Tick p95 | KB alloc/tick | Packets/s | Fingerprint |");
console.log("|---|---:|---:|---:|---:|---:|---:|---|");
for (const [name, r] of [...best].sort()) {
    const kb = bytes.has(name) ? f(bytes.get(name) / 1024, 1) : "-";
    const pps = r.sent / ((r.ticks * TICK_MS) / 1000);
    console.log(`| ${name} | ${r.ticks} | ${f(r.min)} | ${f(r.avg)} | ${f(r.p95)} | ${kb} | ${f(pps, 1)} | \`${r.fp}\` |`);
}
