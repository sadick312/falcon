// Package 1, F-03 (placement side): with "defencePlacement" on, Auto Place starts for the highest-ranked threat within
// "Range" (Package 2's ranking, through PlacementAdapters), not only for the nearest enemy. Off: unchanged.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(async () => {
    if (game) delete (game.Menu.itemMap as Record<string, unknown>).defencePlacement;
    const { default: PlacementAdapters } = await import("@placing/utils/PlacementAdapters");
    PlacementAdapters.setThreatSource(null);
    game?.done();
});

async function setUp(defencePlacement: boolean) {
    game = await startGame({ enable: ["autoPlacing"] });
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    game.spawn({ sid: 2, x: 1300, y: 1000 }); // 300 away
    game.setLoadout([5], [0, 3, 6, 10, 15]);
    game.update();
    game.Menu.itemMap.autoPlaceRange.status = 200;
    (game.Menu.itemMap as Record<string, unknown>).defencePlacement = { status: defencePlacement };
    const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
    const { default: PlacementAdapters } = await import("@placing/utils/PlacementAdapters");
    const execute = vi.spyOn(PlacementSystem.AutoPlacer, "execute").mockImplementation(() => { });
    return { PlacementSystem, PlacementAdapters, execute };
}

/** A ranked threat 150 away: inside Range though the nearest enemy (300) is not. */
const closeThreat = () => ({ getRankedThreats: () => [{ player: { real_position: { x: 1150, y: 1000 } } as never }] });

describe("P1 F-03: Auto Place gating by ranked threat", () => {
    it("toggle off: the threat ranking is ignored, only the nearest enemy counts (unchanged)", async () => {
        const { PlacementSystem, PlacementAdapters, execute } = await setUp(false);
        PlacementAdapters.setThreatSource(closeThreat());
        PlacementSystem.main();
        expect(execute).not.toHaveBeenCalled();
    });

    it("toggle on: a ranked threat within Range starts Auto Place", async () => {
        const { PlacementSystem, PlacementAdapters, execute } = await setUp(true);
        PlacementAdapters.setThreatSource(closeThreat());
        PlacementSystem.main();
        expect(execute).toHaveBeenCalledTimes(1);
    });

    it("toggle on without a threat source: falls back to the nearest enemy", async () => {
        const { PlacementSystem, execute } = await setUp(true);
        PlacementSystem.main();
        expect(execute).not.toHaveBeenCalled();
        game!.Menu.itemMap.autoPlaceRange.status = 400;
        PlacementSystem.main();
        expect(execute).toHaveBeenCalledTimes(1);
    });
});
