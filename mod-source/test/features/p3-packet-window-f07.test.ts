// F-07 evidence (audit, SUSPECTED): does PacketTracker.request() count the server's 1 s packet window right?
//
// request() checks the next N ticks. For tick i it counts the history entries (local send times) with
//     futureTime - time <= 1000,   futureTime = now - halfPing - jitter + 111*i - halfPing*i.
//
// Server model: a packet we send at local time s reaches the server at s + halfPing (same one-way delay for every
// packet, no jitter). A packet planned for tick i is sent at now + 111*i and arrives at now + 111*i + halfPing. The
// server's 1 s window at that moment holds the old packets that arrived at most 1000 ms earlier:
//     s + halfPing >= now + 111*i + halfPing - 1000   <=>   (now + 111*i) - s <= 1000.
// The delay is on both sides, so it cancels: the right futureTime is now + 111*i (minus the jitter margin).
//
// The current formula subtracts halfPing * (1 + i) more, so it keeps old packets in the window that much longer
// (450 ms at 300 ms ping, tick 2). This test drives the real PacketTracker and shows it OVER-counts by exactly the
// packets sent in that extra stretch, at 50, 150 and 300 ms ping. Over-counting is the safe side (the budget is
// stricter than needed: fewer placements, never a kick), so it is a lost-throughput problem, not a kick risk.
//
// The formula is NOT changed here: a fix changes which placements are granted, so replay fingerprints change and
// the user has to approve it. The last test only shows what the corrected formula would count.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => {
    vi.useRealTimers();
    game?.done();
    game = undefined;
});

const TICK = 111;
const SPACING = 10; // one packet every 10 ms ...
const PACKETS = 200; // ... for the last 2 s
const BIG_LIMIT = 100_000;
const FAKE_BASELINE = 1000; // makes tick i's headroom always the smallest, so request() reports tick N's count

type TrackerInternals = { BASELINE: number; currentBaseline: number; reservedPackets: number };

/** Feeds PingTracker samples whose median is `stable`, no jitter. */
async function setPing(stable: number) {
    const { default: PingTracker } = await import("@core/mod/utils/PingTracker");
    PingTracker.reset();
    for (let i = 0; i <= 40; i++) PingTracker.update(stable);
    return PingTracker;
}

/** History entries the real request() counts as still in the window for tick `ticks` (strictness = ticks). */
async function trackerCount(ping: number, ticks: number) {
    vi.useFakeTimers({ toFake: ["performance"] });
    game = await startGame({ settings: { packetBudgetLimit: String(BIG_LIMIT), packetBudgetStrictness: String(ticks) } });
    const { default: PacketTracker } = await import("@core/utils/PacketTracker");
    PacketTracker.init();
    const PingTracker = await setPing(ping);
    expect(PingTracker.getStablePing()).toBe(ping);

    vi.advanceTimersByTime(5000);
    const sent: number[] = [];
    for (let k = 0; k < PACKETS; k++) {
        PacketTracker.add();
        sent.push(performance.now());
        vi.advanceTimersByTime(SPACING);
    }
    const now = performance.now();

    const t = PacketTracker as unknown as TrackerInternals;
    t.BASELINE = FAKE_BASELINE;
    t.currentBaseline = 0;
    t.reservedPackets = 0;
    // headroom for tick i = limit - surviving_i - i * 1000; the smallest is tick `ticks`, so that is what comes back.
    const granted = PacketTracker.request("ATTACK", 1e9);
    game.done();
    game = undefined;
    return { counted: BIG_LIMIT - ticks * FAKE_BASELINE - granted, sent, now };
}

/** The server model above: old packets still in the 1 s window when tick `i`'s packet arrives. */
const serverCount = (sent: number[], now: number, i: number) => sent.filter(s => now + TICK * i - s <= 1000).length;

/** What the corrected formula (futureTime = now - jitter + 111*i, jitter 0 here) would count. */
const correctedCount = (sent: number[], now: number, i: number) => {
    const futureTime = now + TICK * i;
    let n = 0;
    for (let j = sent.length - 1; j >= 0; j--) {
        if (futureTime - sent[j]! > 1e3) break;
        n++;
    }
    return n;
};

describe("F-07: packet budget window vs the server's 1 s window", () => {
    // ping, tick, extra ms the current formula keeps old packets (halfPing * (1 + i)), packets in that stretch
    const cases: [number, number][] = [[50, 1], [50, 2], [150, 1], [150, 2], [300, 1], [300, 2]];

    for (const [ping, i] of cases) {
        const extraMs = (ping / 2) * (1 + i);
        it(`at ${ping} ms ping, tick ${i}: over-counts by the packets of the extra ${extraMs} ms`, async () => {
            const { counted, sent, now } = await trackerCount(ping, i);
            const server = serverCount(sent, now, i);
            const lowered = sent.filter(s => now + TICK * i - extraMs - s <= 1000).length; // window stretched by extraMs

            expect(counted).toBeGreaterThan(server); // over-counts: stricter than the server, never looser
            expect(counted).toBe(lowered); // by exactly the halfPing * (1 + i) stretch
            expect(Math.abs(counted - server - extraMs / SPACING)).toBeLessThanOrEqual(1);
        });
    }

    it("the corrected formula would match the server model exactly (evidence only, not applied)", async () => {
        const { sent, now } = await trackerCount(300, 2);
        for (const i of [1, 2, 3]) expect(correctedCount(sent, now, i)).toBe(serverCount(sent, now, i));
    });
});
