// O-02: PacketTracker counts the packets in a 1 s window with a binary search instead of a linear scan. These
// property tests feed random ring states (any head, any fill, wrapped or not, in time order or not) and random
// window times, and check that the new count and request()'s result are exactly what the old linear code gave.
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import Timing from "@core/mod/utils/Timing";
import PacketTracker from "@core/utils/PacketTracker";
import Menu from "@menu/Menu";
import ScriptConfig from "@utils/config/ScriptConfig";

const SIZE = 500;

interface Internals {
    history: Float64Array;
    head: number;
    count: number;
    inOrder: boolean;
    isInitialized: boolean;
    BASELINE: number;
    currentBaseline: number;
    reservedPackets: number;
    countInWindow(refTime: number): number;
}
const T = PacketTracker as unknown as Internals;

/** The pre-O-02 scan, copied unchanged. */
function oldCount(history: Float64Array, head: number, count: number, refTime: number) {
    const totalLength = history.length;
    let surviving = 0;
    for (let j = 0; j < count; j++) {
        const index = (head - 1 - j + totalLength) % totalLength;
        const time = history[index] ?? 0;
        if (refTime - time > 1e3) break;
        surviving++;
    }
    return surviving;
}

/** request() after its checks with the linear scan (oldCount); window time as fixed by F-07 (no half-ping shift). */
function oldRequest(
    unitCost: number,
    amount: number,
    padding: number,
    now: number,
    jitter: number,
    maxCapacity: number,
    ticksToPredict: number,
    current: number
) {
    const windowNow = now - jitter;
    const currentUsage = current + T.currentBaseline + T.reservedPackets;
    const maxAllowedCost = maxCapacity - currentUsage;
    if (maxAllowedCost < unitCost) return 0;
    amount = Math.min(amount, Math.floor(maxAllowedCost / unitCost));
    for (let i = 1; i <= ticksToPredict; i++) {
        const futureTime = windowNow + ScriptConfig.SERVER_UPDATE_SPEED * i;
        const survivingHistory = oldCount(T.history, T.head, T.count, futureTime);
        const futureHeadroom = maxCapacity - (survivingHistory + T.currentBaseline + T.reservedPackets + i * T.BASELINE);
        if (futureHeadroom < unitCost + padding) return 0;
        amount = Math.min(amount, Math.floor(futureHeadroom / unitCost));
    }
    return amount;
}

/** A ring state: `count` entries ending just before `head`, oldest first. Sorted unless `shuffle`. */
const ringArb = fc.record({
    head: fc.integer({ min: 0, max: SIZE - 1 }),
    count: fc.integer({ min: 0, max: SIZE }),
    start: fc.double({ min: 0, max: 1e7, noNaN: true }),
    gaps: fc.array(fc.oneof(fc.constant(0), fc.double({ min: 0, max: 50, noNaN: true }), fc.integer({ min: 0, max: 400 })), {
        minLength: SIZE,
        maxLength: SIZE
    }),
    shuffle: fc.boolean(),
    garbage: fc.double({ min: -1e7, max: 1e7, noNaN: true })
});
type Ring = typeof ringArb extends fc.Arbitrary<infer R> ? R : never;

function load(r: Ring) {
    const history = new Float64Array(SIZE).fill(r.garbage); // unused slots hold anything
    const times: number[] = [];
    let t = r.start;
    for (let k = 0; k < r.count; k++) {
        t += r.gaps[k]!;
        times.push(t);
    }
    if (r.shuffle && times.length > 1) times.reverse().splice(times.length >> 1, 0, times.pop()!);
    times.forEach((time, k) => {
        history[(r.head - r.count + k + SIZE * 2) % SIZE] = time;
    });
    let inOrder = true;
    for (let k = 1; k < times.length; k++) if (times[k]! < times[k - 1]!) inOrder = false;
    T.history = history;
    T.head = r.head;
    T.count = r.count;
    T.inOrder = inOrder;
    return { history, last: times[times.length - 1] ?? r.start, inOrder };
}

describe("O-02: binary-search window count is identical to the linear scan", () => {
    it("countInWindow == old scan for random rings and window times (sorted and unsorted)", () => {
        fc.assert(
            fc.property(ringArb, fc.double({ min: -2000, max: 3000, noNaN: true }), (r, offset) => {
                const { history, last } = load(r);
                // Window times around the newest entry, plus exact boundary hits (refTime - time === 1000).
                for (const ref of [
                    last + offset,
                    last + 1000,
                    (history[(r.head - 1 - (r.count >> 1) + SIZE) % SIZE] ?? 0) + 1000,
                    NaN,
                    Infinity
                ]) {
                    expect(T.countInWindow(ref)).toBe(oldCount(history, r.head, r.count, ref));
                }
            }),
            { numRuns: 1500 }
        );
    });

    it("request() gives the old result for random rings, pings, jitter, limits and strictness", () => {
        const store: Record<string, unknown> = {};
        vi.spyOn(Menu, "getValue").mockImplementation((id: string) => store[id]);
        T.isInitialized = true;
        const types = ["PLACE", "MOVE", "FOOD", "ATTACK"] as const;
        const unit = { PLACE: 3, MOVE: 1, FOOD: 3, ATTACK: 1 };
        fc.assert(
            fc.property(
                ringArb,
                fc.double({ min: -500, max: 2500, noNaN: true }),
                fc.integer({ min: 0, max: 300 }),
                fc.integer({ min: 0, max: 80 }),
                fc.integer({ min: 0, max: 200 }),
                fc.integer({ min: 0, max: 5 }),
                fc.integer({ min: 0, max: 30 }),
                fc.integer({ min: 0, max: 20 }),
                fc.constantFrom(...types),
                fc.integer({ min: 1, max: 12 }),
                fc.integer({ min: 0, max: 4 }),
                (r, offset, ping, jitter, limit, strict, baseline, reserved, type, amount, padding) => {
                    const { last } = load(r);
                    const now = last + offset;
                    T.BASELINE = baseline;
                    T.currentBaseline = baseline;
                    T.reservedPackets = reserved;
                    store.packetBudgetLimit = String(limit);
                    store.packetBudgetStrictness = String(strict);
                    vi.spyOn(performance, "now").mockReturnValue(now);
                    vi.spyOn(Timing, "oneWayMs").mockReturnValue(ping / 2); // no longer read by request(): must not matter
                    vi.spyOn(Timing, "jitterMargin").mockReturnValue(jitter);
                    const current = oldCount(T.history, T.head, T.count, now);
                    expect(PacketTracker.request(type, amount, padding)).toBe(
                        oldRequest(unit[type], amount, padding, now, jitter, limit, strict, current)
                    );
                }
            ),
            { numRuns: 1500 }
        );
    });

    it("getCurrent() gives the old count for random rings and clock times", () => {
        T.isInitialized = true;
        fc.assert(
            fc.property(ringArb, fc.double({ min: -500, max: 2500, noNaN: true }), (r, offset) => {
                const { history, last } = load(r);
                vi.spyOn(performance, "now").mockReturnValue(last + offset);
                expect(PacketTracker.getCurrent()).toBe(oldCount(history, r.head, r.count, last + offset));
            }),
            { numRuns: 1500 }
        );
    });

    it("add() keeps the in-order flag right: a time that goes back switches to the linear scan for good", () => {
        T.isInitialized = true;
        T.history = new Float64Array(SIZE);
        T.head = 0;
        T.count = 0;
        T.inOrder = true;
        const now = vi.spyOn(performance, "now");
        for (const t of [10_000, 10_005, 10_005, 10_400]) {
            now.mockReturnValue(t);
            PacketTracker.add();
        }
        expect(T.inOrder).toBe(true);
        now.mockReturnValue(10_100); // earlier than the newest entry
        PacketTracker.add();
        expect(T.inOrder).toBe(false);
        for (const ref of [10_900, 11_005, 11_100, 11_101, 11_400, 11_401]) {
            expect(T.countInWindow(ref)).toBe(oldCount(T.history, T.head, T.count, ref));
        }
        now.mockReturnValue(20_000);
        PacketTracker.add();
        expect(T.inOrder).toBe(false);
    });
});
