// Overlapping Pathfinder.find calls: each must get its own reply, mapped with its own grid origin.
import { describe, expect, it, vi } from "vitest";

/** Stands in for the A* worker: answers each request, in order, when the test says so. */
const worker = vi.hoisted(() => {
    class FakeWorker {
        listeners: ((ev: { data: unknown }) => void)[] = [];
        onerror: (() => void) | null = null;
        terminated = false;
        constructor() {
            instances.push(this);
        }
        postMessage(message: unknown) {
            queue.push(message);
        }
        addEventListener(_type: string, listener: (ev: { data: unknown }) => void) {
            this.listeners.push(listener);
        }
        terminate() {
            this.terminated = true;
        }
    }
    const queue: unknown[] = [];
    const instances: FakeWorker[] = [];

    return {
        queue,
        instances,
        replyNext(path: { x: number; y: number }[]) {
            const request = queue.shift() as { grid: Uint8Array };
            for (const listener of instances[instances.length - 1]!.listeners) listener({ data: { path, grid: request.grid } });
        },
        FakeWorker
    };
});

vi.mock("@services/pathfinding/Pathfinder.worker.js", () => ({ default: worker.FakeWorker }));

describe("Pathfinder", () => {
    it("gives overlapping requests their own replies, in their own coordinates", async () => {
        await import("@core/socket/SocketListener");
        const { default: Pathfinder } = await import("@services/pathfinding/Pathfinder");

        // Far apart, so the two grids have different origins.
        const first = Pathfinder.find({ x: 1000, y: 1000 }, { x: 1300, y: 1000 });
        const second = Pathfinder.find({ x: 5000, y: 5000 }, { x: 5300, y: 5000 });
        expect(worker.queue).toHaveLength(2);

        worker.replyNext([{ x: 1, y: 2 }]);
        worker.replyNext([{ x: 3, y: 4 }]);

        // Points snap down to 30-unit cells (1000 -> 990, 5000 -> 4980); the grid origin is 10 cells before that.
        await expect(first).resolves.toEqual([{ x: 990 - 300 + 30, y: 990 - 300 + 60 }]);
        await expect(second).resolves.toEqual([{ x: 4980 - 300 + 90, y: 4980 - 300 + 120 }]);
    });
});

describe("Pathfinder worker failures", () => {
    const from = { x: 1000, y: 1000 };
    const to = { x: 1300, y: 1000 };

    it("backs off 1 s, 2 s, ... up to 30 s after a failed worker, and a good reply resets it", async () => {
        vi.resetModules();
        worker.instances.length = 0;
        worker.queue.length = 0;
        await import("@core/socket/SocketListener");
        const { default: Pathfinder } = await import("@services/pathfinding/Pathfinder");
        let now = 100_000;
        vi.spyOn(performance, "now").mockImplementation(() => now);

        const fail = async () => {
            const waiting = Pathfinder.find(from, to);
            const last = worker.instances[worker.instances.length - 1]!;
            last.onerror!();
            expect(last.terminated).toBe(true);
            await expect(waiting).resolves.toEqual([]);
        };

        await fail();
        expect(worker.instances).toHaveLength(1);

        // Inside the cooldown: no new worker, no request.
        now += 999;
        await expect(Pathfinder.find(from, to)).resolves.toEqual([]);
        expect(worker.instances).toHaveLength(1);

        // Second failure: the cooldown is 2 s.
        now += 1;
        await fail();
        expect(worker.instances).toHaveLength(2);
        now += 1999;
        await expect(Pathfinder.find(from, to)).resolves.toEqual([]);
        expect(worker.instances).toHaveLength(2);

        // Many failures in a row: capped at 30 s.
        for (let i = 0; i < 6; i++) {
            now += 30_000;
            await fail();
        }
        const count = worker.instances.length;
        now += 29_999;
        await expect(Pathfinder.find(from, to)).resolves.toEqual([]);
        expect(worker.instances).toHaveLength(count);

        // A worker that answers clears the count: the next failure waits only 1 s again.
        now += 1;
        const ok = Pathfinder.find(from, to);
        worker.replyNext([{ x: 1, y: 1 }]);
        await ok;
        await fail();
        now += 1000;
        const again = Pathfinder.find(from, to);
        expect(worker.instances).toHaveLength(count + 2);
        worker.replyNext([]);
        await again;
    });
});
