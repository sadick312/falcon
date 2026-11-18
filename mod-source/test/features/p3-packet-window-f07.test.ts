// F-07 regression: PacketTracker.request() must project the server's 1 s packet window exactly, at any ping.
//
// request() checks the next N ticks. For tick i it counts the history entries (our local send times) with
//     futureTime - time <= 1000,   futureTime = now - jitterMargin + 111 * i.
//
// Server model: a packet we send at local time s reaches the server at s + d (d = one-way delay, the same for every
// packet). A packet planned for tick i is sent at now + 111*i and arrives at now + 111*i + d. The server's 1 s window
// at that moment holds the old packets that arrived at most 1000 ms earlier:
//     s + d >= now + 111*i + d - 1000   <=>   (now + 111*i) - s <= 1000.
// The delay is on both sides, so it cancels. Before the fix futureTime also subtracted d * (1 + i), so old packets were
// counted up to 450 ms too long at 300 ms ping (tick 2): at 100 packets/s, 5-45 packets of the 110 budget wasted.
//
// With jitter, each packet's delay lies anywhere in [d, d + J]. An old packet that was late and a new one that is early
// arrive up to J closer together, so the worst case keeps old packets with (now + 111*i) - s <= 1000 + J. With
// "Jitter-Safe Timing" (margin J) the tracker must count at least that many: never looser than the server.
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
const JITTER_TOGGLE = "jitterSafeTiming";

type TrackerInternals = { BASELINE: number; currentBaseline: number; reservedPackets: number };

/** Feeds PingTracker samples whose median is `stable` and whose jitter is about `jitter` (as jitter-safe-timing.test). */
async function setPing(stable: number, jitter: number) {
    const { default: PingTracker } = await import("@core/mod/utils/PingTracker");
    PingTracker.reset();
    for (let i = 0; i <= 40; i++) PingTracker.update(i % 2 ? stable + jitter : stable);
    return PingTracker;
}

/** History entries the real request() counts as still in the window for tick `ticks` (strictness = ticks). */
async function trackerCount(ping: number, ticks: number, jitter = 0, jitterSafe = false) {
    vi.useFakeTimers({ toFake: ["performance"] });
    game = await startGame({
        enable: jitterSafe ? [JITTER_TOGGLE] : [],
        settings: { packetBudgetLimit: String(BIG_LIMIT), packetBudgetStrictness: String(ticks) }
    });
    const { default: PacketTracker } = await import("@core/utils/PacketTracker");
    const { default: Timing } = await import("@core/mod/utils/Timing");
    PacketTracker.init();
    const PingTracker = await setPing(ping, jitter);
    expect(PingTracker.getStablePing()).toBe(ping);

    vi.advanceTimersByTime(5000);
    const sent: number[] = [];
    for (let k = 0; k < PACKETS; k++) {
        PacketTracker.add();
        sent.push(performance.now());
        vi.advanceTimersByTime(SPACING);
    }
    const now = performance.now();
    const margin = Timing.jitterMargin();

    const t = PacketTracker as unknown as TrackerInternals;
    t.BASELINE = FAKE_BASELINE;
    t.currentBaseline = 0;
    t.reservedPackets = 0;
    // headroom for tick i = limit - surviving_i - i * 1000; the smallest is tick `ticks`, so that is what comes back.
    const granted = PacketTracker.request("ATTACK", 1e9);
    game.done();
    game = undefined;
    return { counted: BIG_LIMIT - ticks * FAKE_BASELINE - granted, sent, now, margin };
}

/** The server model above: old packets in the 1 s window when tick `i`'s packet arrives, delays varying by `jitter`. */
const serverCount = (sent: number[], now: number, i: number, jitter = 0) => sent.filter((s) => now + TICK * i - s <= 1000 + jitter).length;

describe("F-07: packet budget window matches the server's 1 s window", () => {
    const cases: [number, number][] = [
        [50, 1],
        [50, 2],
        [150, 1],
        [150, 2],
        [300, 1],
        [300, 2]
    ];

    for (const [ping, i] of cases) {
        it(`at ${ping} ms ping, tick ${i}: counts exactly the packets the server still holds`, async () => {
            const { counted, sent, now } = await trackerCount(ping, i);
            expect(counted).toBe(serverCount(sent, now, i));
        });
    }

    for (const ping of [50, 150, 300]) {
        it(`at ${ping} ms ping with 60 ms jitter and Jitter-Safe Timing: never looser than the worst case`, async () => {
            const { counted, sent, now, margin } = await trackerCount(ping, 2, 60, true);
            expect(margin).toBeGreaterThan(0);
            expect(counted).toBeGreaterThanOrEqual(serverCount(sent, now, 2, margin));
            expect(counted).toBeGreaterThan(serverCount(sent, now, 2)); // stricter than without jitter
        });
    }

    it("doesn't depend on ping without jitter (the one-way trip cancels)", async () => {
        const low = await trackerCount(50, 2);
        const high = await trackerCount(300, 2);
        expect(high.counted).toBe(low.counted);
    });
});

describe("F-07: a greedy placer stays within 110 packets in the server's 1 s window", () => {
    // Every tick: `other` packets (attack, aim, move...) plus as many placements (3 packets each) as request() grants.
    // Arrival = send + one-way delay (+ a random part of the jitter). With 4 other packets per tick the window peaks at
    // 106 (102 with jitter), the same as before F-07: the fix only stops wasting budget at high ping.
    // Known limit, unchanged by F-07: request() keeps room for the reserved 14 packets of only the next
    // "Packet Budget Strictness" ticks (2), so heavier other traffic (8 or 14 a tick, 72-126/s on its own) peaks at
    // 146-206 with the old formula and the new one alike.
    async function maxServerWindow(ping: number, jitter: number, jitterSafe: boolean, other: number) {
        vi.useFakeTimers({ toFake: ["performance"] });
        game = await startGame({ enable: jitterSafe ? [JITTER_TOGGLE] : [] });
        const { default: PacketTracker } = await import("@core/utils/PacketTracker");
        const { default: Timing } = await import("@core/mod/utils/Timing");
        PacketTracker.init();
        await setPing(ping, jitter);
        const margin = Timing.jitterMargin();

        let seed = 12345;
        const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        const arrivals: number[] = [];
        let placed = 0;
        vi.advanceTimersByTime(5000);
        for (let tick = 0; tick < 90; tick++) {
            PacketTracker.allocate();
            const places = PacketTracker.request("PLACE", 50);
            placed += places;
            for (let k = 0; k < other + places * 3; k++) {
                PacketTracker.add();
                arrivals.push(performance.now() + ping / 2 + random() * margin);
            }
            vi.advanceTimersByTime(TICK);
        }
        game.done();
        game = undefined;

        arrivals.sort((a, b) => a - b);
        let max = 0;
        for (let a = 0, b = 0; b < arrivals.length; b++) {
            while (arrivals[b]! - arrivals[a]! > 1000) a++;
            max = Math.max(max, b - a + 1);
        }
        return { max, placed };
    }

    for (const ping of [50, 150, 300]) {
        it(`at ${ping} ms ping (no jitter, and 60 ms jitter with Jitter-Safe Timing)`, async () => {
            const steady = await maxServerWindow(ping, 0, false, 4);
            expect(steady.placed).toBe(152); // the same at every ping now (before F-07: 152 / 102 / 78 at 50 / 150 / 300)
            expect(steady.max).toBeLessThanOrEqual(110);
            const jittery = await maxServerWindow(ping, 60, true, 4);
            expect(jittery.max).toBeLessThanOrEqual(110);
        });
    }
});
