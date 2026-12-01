// Phase 5 (connection): 1000 random ticks of Auto Place batches that wait for the next server tick, mixed with deaths,
// respawns and reconnects. The only lasting reservation is that batch's (PacketTracker.use); it must be back to 0 by
// the end of every tick, whatever happened during the wait, or the budget shrinks for good.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame, TICK_MS } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const PIT_TRAP = 15;
const SPIKES = 6;

type PlacerInternals = {
    cachedBestAngles: { redefine(x: number, y: number, scale: number, angle: number, id: number, pre?: boolean): void }[];
    cachedBestAnglesCount: number;
    execute(player: unknown): void;
};

/** Small seeded generator, so a failure replays the same way. */
function rng(seed: number) {
    return () => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed / 0x7fffffff;
    };
}

describe("packet budget over random ticks", () => {
    it("never leaves a reservation at tick end across 1000 ticks with deaths and reconnects", async () => {
        game = await startGame({ enable: ["autoPlacing", "preplacer"] });
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1300, y: 1000 });
        game.setLoadout([5], [0, 3, SPIKES, 10, PIT_TRAP]);
        const { default: PacketTracker } = await import("@core/utils/PacketTracker");
        PacketTracker.init();
        game.update();

        const { default: PingTracker } = await import("@core/mod/utils/PingTracker");
        const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
        const { default: PlayerUpdateEvent } = await import("@core/socket/events/core/PlayerUpdateEvent");
        await import("@core/Connection");
        const { Client } = game;
        const reserved = () => (PacketTracker as unknown as { reservedPackets: number }).reservedPackets;
        const random = rng(42);
        let batches = 0;
        let reconnects = 0;

        for (let tick = 0; tick < 1000; tick++) {
            const roll = random();
            if (roll < 0.02) {
                await Client.connect();
                reconnects++;
                const socket = Client.socket as unknown as { handlers: Record<string, (...args: unknown[]) => void> };
                socket.handlers.D([`id${ME}`, ME, "me", 1000, 1000, 0, 100, 100, 35, 0], true);
            } else if (roll < 0.1) {
                Client.isAlive = !Client.isAlive; // die, or respawn
            } else if (Client.player && Client.isAlive) {
                // A batch that waits for the next server tick (ping 50 ms: about 61 ms).
                PingTracker.reset();
                for (let i = 0; i <= 5; i++) PingTracker.update(50);
                const placer = PlacementSystem.AutoPlacer as unknown as PlacerInternals;
                placer.cachedBestAngles[0]!.redefine(1084, 1000, 50, 0, PIT_TRAP, true);
                placer.cachedBestAnglesCount = 1;
                PlayerUpdateEvent.lastReceive = performance.now();
                placer.execute(Client.player);
                if (reserved() > 0) batches++;
                if (random() < 0.3) Client.isAlive = false; // die during the wait
            }

            vi.advanceTimersByTime(TICK_MS);
            expect(reserved(), `tick ${tick}`).toBe(0);
        }

        // The run really exercised the waiting batch and reconnects (so the check above could fail).
        expect(batches).toBeGreaterThan(100);
        expect(reconnects).toBeGreaterThan(5);
    });
});
