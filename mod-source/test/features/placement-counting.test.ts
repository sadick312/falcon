// Every placement counts once toward the 4-per-tick cap (PlacementSystem.totalPlacements), and every placer asks the
// packet budget first. Covers: predictive preplacements (counted by AutoPlacer and again by Placer.place), Auto Grind
// (ignored the cap and never counted), Auto Mill (skipped the packet budget).
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const POLEARM = 5;
const GREAT_HAMMER = 10;
const WINDMILL = 10;
const TURRET = 17;

describe("predictive preplacement", () => {
    it("counts once toward the cap, not twice", async () => {
        game = await startGame();
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: POLEARM });
        game.spawn({ sid: 2, x: 4000, y: 4000 });
        game.setLoadout([POLEARM], [0, 3, 6, 10, 15]);
        game.update();

        const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
        const { default: Timing } = await import("@core/mod/utils/Timing");
        vi.spyOn(Timing, "waitForNextTick").mockReturnValue(0);

        const placer = PlacementSystem.AutoPlacer;
        const queue = placer.preplacements[0]!;
        const p = queue.placements[0]!;
        p.id = 15;
        p.angle = 0;
        p.x = 1100;
        p.y = 1000;
        p.predict = true;
        queue.count = 1;

        const before = game.sent.length;
        PlacementSystem.totalPlacements = 0;
        (placer as unknown as { placePreplacement(i: number): void }).placePreplacement(0);
        const placed = game.sent.slice(before).filter((s) => s.type === "z" && s.args[0] === 15 && s.args[1] === false);

        expect(placed.length).toBe(1);
        expect(PlacementSystem.totalPlacements).toBe(1);
    });
});

describe("Auto Grind and the 4-per-tick cap", () => {
    async function grind(alreadyPlaced: number) {
        game = await startGame();
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: POLEARM });
        game.spawn({ sid: 2, x: 4000, y: 4000 });
        game.setLoadout([POLEARM, GREAT_HAMMER], [0, 3, 6, 10, 15, TURRET]);
        game.Client.weaponIndex = POLEARM;
        game.update();
        game.update([{ sid: ME, weaponIndex: GREAT_HAMMER }]);
        game.update([{ sid: ME, weaponIndex: POLEARM }]);
        game.Menu.itemMap.autoGrind.status = true;
        const { Input } = await import("@ui/Input");
        vi.spyOn(Input, "getAttackDir").mockReturnValue(0);

        const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
        const { default: AutoGrinder } = await import("@placing/modules/AutoGrinder");
        const main = AutoGrinder.main.bind(AutoGrinder);
        let counted = -1;
        // main runs twice per tick (CombatController, PlacementSystem); the second call returns the cached result.
        vi.spyOn(AutoGrinder, "main").mockImplementation(() => {
            if (counted === -1) PlacementSystem.totalPlacements += alreadyPlaced;
            const r = main();
            if (counted === -1) counted = PlacementSystem.totalPlacements;
            return r;
        });

        const before = game.sent.length;
        game.update();
        const placed = game.sent.slice(before).filter((p) => p.type === "z" && p.args[0] === TURRET && p.args[1] === false);
        return { placed: placed.length, counted };
    }

    it("counts its turrets", async () => {
        expect(await grind(0)).toEqual({ placed: 3, counted: 3 });
    });

    it("places only what's left of the cap", async () => {
        expect(await grind(2)).toEqual({ placed: 2, counted: 4 });
        expect((await grind(4)).placed).toBe(0);
    });
});

describe("Auto Mill and the packet budget", () => {
    it("places only what the packet budget allows", async () => {
        game = await startGame();
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: POLEARM });
        game.spawn({ sid: 2, x: 4000, y: 4000 });
        game.setLoadout([POLEARM], [0, 3, 6, WINDMILL, 15]);
        const { default: AutoMiller } = await import("@placing/modules/AutoMiller");
        game.update();
        AutoMiller.data.status = true;
        game.Client.lastMoveDir = 0;

        const { default: PacketTracker } = await import("@core/utils/PacketTracker");
        vi.spyOn(PacketTracker, "request").mockReturnValue(1);

        const before = game.sent.length;
        game.update([{ sid: ME, x: 1120, y: 1000 }]);
        const mills = game.sent.slice(before).filter((p) => p.type === "z" && p.args[0] === WINDMILL && p.args[1] === false);
        expect(mills.length).toBe(1);
    });
});
