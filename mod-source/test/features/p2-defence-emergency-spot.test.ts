// Advanced Defence emergency spike in the real tick order: DefenceController.update runs after AutoPlacer.preStart, so
// a spike request with no fixed angle gets the spot Auto Place graded this tick; with none graded, the sweep toward
// the top threat is used.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const WOOD_WALL = 3;
const SPIKES = 6;
const PIT_TRAP = 15;
const DEFENCE = {
    defenceSystem: true,
    defenceThreatDetection: true,
    defencePlacement: true,
    defenceEmergencySpikes: true
};

async function emergencyTick(autoPlacing: boolean) {
    game = await startGame({ enable: autoPlacing ? ["autoPlacing"] : [] });
    const items = game.Menu.itemMap as Record<string, { status: unknown }>;
    for (const [id, status] of Object.entries(DEFENCE)) items[id] = { status };
    const { default: PacketTracker } = await import("@core/utils/PacketTracker");
    PacketTracker.init();
    const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");

    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    game.spawn({ sid: 2, x: 1150, y: 1000, weaponIndex: 5 });
    game.setLoadout([5], [0, WOOD_WALL, SPIKES, 10, PIT_TRAP]);
    // Our trap holds the enemy, so Auto Place grades spike spots around it (no trap, no Auto Place: nothing graded).
    if (autoPlacing) game.addObjects([{ sid: 600, x: 1150, y: 1000, itemId: PIT_TRAP, owner: ME }]);
    game.update();

    const cached = vi.spyOn(PlacementSystem.AutoPlacer, "findCachedSpot");
    game.setHealth(ME, 30); // below the 40 threshold: EMERGENCY
    game.sent.length = 0;
    game.update();
    const hits = cached.mock.results.filter((r) => r.value === true).length;
    return { cached, hits, PlacementSystem };
}

describe("Advanced Defence emergency spike spot", () => {
    it("uses this tick's graded Auto Place spot when one exists", async () => {
        const { cached, hits, PlacementSystem } = await emergencyTick(true);
        expect(cached).toHaveBeenCalled();
        expect(hits).toBeGreaterThan(0); // stale-tick check passed: preStart ran before the request
        expect(PlacementSystem.EmergencyPlacer.lastReason).toBe("defence emergency");
    });

    it("falls back to the sweep toward the threat when no spot was graded", async () => {
        const { cached, hits, PlacementSystem } = await emergencyTick(false);
        expect(cached).toHaveBeenCalled();
        expect(hits).toBe(0);
        expect(PlacementSystem.EmergencyPlacer.lastReason).toBe("defence emergency");
        const spikes = game!.sent.filter((p) => p.type === "z" && p.args[0] === SPIKES && p.args[1] === false);
        expect(spikes.length).toBe(1);
        const angle = game!.sent.find((p) => p.type === "F")?.args[1] as number;
        expect(Math.abs(angle)).toBeLessThan(1.5); // toward the enemy (east), within the sweep
    });
});
