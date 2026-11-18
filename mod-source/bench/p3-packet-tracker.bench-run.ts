// Micro-benchmark for PacketTracker's window counting (O-02): request() and getCurrent() with 25, 110 and 400
// packets in the last second. Runs with `npm run bench` (or alone: `npm run bench -- p3-packet-tracker`) and writes
// mod-source/bench/results/p3-packet-tracker.json. Each case: a warm-up, then 7 timed rounds; the median counts.
import fs from "fs";
import path from "path";
import { it } from "vitest";
import { benchDir } from "./replay";

interface Row {
    name: string;
    usPerCall: number;
    spreadUs: [number, number];
    callsPerRound: number;
}

/** Wall clock in ms that the fixed performance.now below does not touch. */
const clock = () => Number(process.hrtime.bigint()) / 1e6;

function time(name: string, calls: number, fn: () => void): Row {
    for (let i = 0; i < calls / 10; i++) fn();
    const rounds: number[] = [];
    for (let round = 0; round < 7; round++) {
        const start = clock();
        for (let i = 0; i < calls; i++) fn();
        rounds.push(((clock() - start) / calls) * 1000);
    }
    rounds.sort((a, b) => a - b);
    return { name, usPerCall: rounds[3]!, spreadUs: [rounds[0]!, rounds[6]!], callsPerRound: calls };
}

it("PacketTracker window counting", async () => {
    const { default: PacketTracker } = await import("@core/utils/PacketTracker");
    const { default: Menu } = await import("@menu/Menu");
    type Internals = { history: Float64Array; head: number; count: number; reservedPackets: number };
    const t = PacketTracker as unknown as Internals;
    const items = (Menu as unknown as { itemMap: Record<string, { status: unknown }> }).itemMap;
    items.packetBudgetLimit = { status: "1000" }; // high enough that request() always reaches the per-tick scan
    items.packetBudgetStrictness = { status: "2" }; // the default

    const NOW = 1_000_000;
    const realNow = performance.now;
    performance.now = () => NOW; // a fixed clock, so the window holds the same packets every call
    PacketTracker.init();
    PacketTracker.allocate();

    const rows: Row[] = [];
    let sink = 0;
    for (const inWindow of [25, 110, 400]) {
        t.history = new Float64Array(500);
        t.head = 0;
        t.count = 0;
        t.reservedPackets = 0;
        // 500 packets: the newest `inWindow` within the last second, the rest older.
        for (let k = 0; k < 500; k++) {
            const age = k < inWindow ? (k * 900) / inWindow : 1100 + k;
            t.history[(499 - k) % 500] = NOW - age;
        }
        t.head = 0;
        t.count = 500;
        rows.push(
            time(`request("PLACE", 4), ${inWindow} in window`, 200_000, () => {
                sink += PacketTracker.request("PLACE", 4);
            })
        );
        rows.push(
            time(`getCurrent(), ${inWindow} in window`, 200_000, () => {
                sink += PacketTracker.getCurrent();
            })
        );
    }
    performance.now = realNow;

    fs.mkdirSync(path.join(benchDir, "results"), { recursive: true });
    fs.writeFileSync(
        path.join(benchDir, "results", "p3-packet-tracker.json"),
        JSON.stringify({ date: new Date().toISOString(), sink, rows }, null, 2)
    );
    console.log(rows.map((r) => `${r.name.padEnd(40)} ${r.usPerCall.toFixed(3).padStart(8)} us`).join("\n"));
}, 120_000);
