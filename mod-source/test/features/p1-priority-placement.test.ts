// Package 1: PlacementSystem.requestPriorityPlacement (the queue Advanced Defence uses for emergency walls, spikes and
// traps). It is sent first in PlacementSystem.main, respects the building limit, the 4-per-tick cap and the packet
// budget, merges duplicate kinds, refuses when there is no free spot, and does nothing while its toggles are off.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
const DEFENCE_IDS = ["defencePlacement", "defenceEmergencyWalls", "defenceEmergencySpikes"];

afterEach(() => {
    if (game) for (const id of DEFENCE_IDS) delete (game.Menu.itemMap as Record<string, unknown>)[id];
    game?.done();
});

const WOOD_WALL = 3;
const SPIKES = 6;
const PIT_TRAP = 15;

/** Settings Package 4 registers; here they are added by hand (true = on). */
function setDefence(on: string[]) {
    for (const id of DEFENCE_IDS) {
        (game!.Menu.itemMap as Record<string, unknown>)[id] = { status: on.includes(id) };
    }
}

async function setUp(enable: string[] = [], enemy = true) {
    game = await startGame({ enable });
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    if (enemy) game.spawn({ sid: 2, x: 1250, y: 1000 }); // straight to our right: angle 0
    game.setLoadout([5], [0, WOOD_WALL, SPIKES, 10, PIT_TRAP]);
    const { default: PacketTracker } = await import("@core/utils/PacketTracker");
    PacketTracker.init();
    game.update();
    const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
    const { tickState } = await import("@core/TickState");
    // Start a new tick by hand: requests are for the tick that hasn't run PlacementSystem.main yet.
    const nextTick = () => {
        tickState.tick++;
        PlacementSystem.totalPlacements = 0;
        game!.sent.length = 0;
    };
    nextTick();
    return { PlacementSystem, PacketTracker, tickState, nextTick };
}

const placed = () => game!.sent.filter((p) => p.type === "z" && p.args[1] === false).map((p) => p.args[0]);
const hitAngles = () => game!.sent.filter((p) => p.type === "F").map((p) => p.args[1] as number);

describe("P1 requestPriorityPlacement: toggles", () => {
    it("refuses everything and changes nothing while defencePlacement is off (the default)", async () => {
        const { PlacementSystem } = await setUp();
        expect(PlacementSystem.requestPriorityPlacement("trap", 0, "test")).toBe(false);
        expect(PlacementSystem.requestPriorityPlacement("wall", null, "test")).toBe(false);
        expect(PlacementSystem.requestPriorityPlacement("spike", null, "test")).toBe(false);
        PlacementSystem.main();
        expect(placed()).toEqual([]);
        expect(PlacementSystem.totalPlacements).toBe(0);
    });

    it("walls and spikes need their emergency toggle too; traps only need defencePlacement", async () => {
        const { PlacementSystem } = await setUp();
        setDefence(["defencePlacement"]);
        expect(PlacementSystem.requestPriorityPlacement("wall", null, "test")).toBe(false);
        expect(PlacementSystem.requestPriorityPlacement("spike", null, "test")).toBe(false);
        expect(PlacementSystem.requestPriorityPlacement("trap", Math.PI, "test")).toBe(true);
    });
});

describe("P1 requestPriorityPlacement: emergency candidates", () => {
    it("emergency wall goes between us and the threat", async () => {
        const { PlacementSystem } = await setUp();
        setDefence(["defencePlacement", "defenceEmergencyWalls"]);
        expect(PlacementSystem.requestPriorityPlacement("wall", null, "enemy closing")).toBe(true);
        PlacementSystem.main();
        expect(placed()).toEqual([WOOD_WALL]);
        expect(hitAngles()[0]).toBeCloseTo(0, 5);
        expect(PlacementSystem.totalPlacements).toBe(1);
        expect(PlacementSystem.EmergencyPlacer.lastReason).toBe("enemy closing");
    });

    it("emergency spike faces the approaching enemy, and steps aside when that spot is blocked", async () => {
        const { PlacementSystem, nextTick } = await setUp();
        setDefence(["defencePlacement", "defenceEmergencySpikes"]);
        expect(PlacementSystem.requestPriorityPlacement("spike", null, "contact")).toBe(true);
        PlacementSystem.main();
        expect(placed()).toEqual([SPIKES]);
        expect(hitAngles()[0]).toBeCloseTo(0, 5);

        // A tree right where the spike would go: the next free angle around the threat direction is used.
        game!.addObjects([{ sid: 950, x: 1000 + 84, y: 1000, scale: 30, type: 0 }]);
        game!.update();
        nextTick();
        expect(PlacementSystem.requestPriorityPlacement("spike", null, "contact")).toBe(true);
        PlacementSystem.main();
        expect(placed()).toEqual([SPIKES]);
        expect(Math.abs(hitAngles()[0] ?? 0)).toBeGreaterThan(0.3);
    });

    it("returns false when there is no free spot (fixed angle into a tree, or no threat for a null angle)", async () => {
        const { PlacementSystem } = await setUp([], false);
        setDefence(["defencePlacement", "defenceEmergencyWalls"]);
        game!.addObjects([{ sid: 951, x: 1000 - 84, y: 1000, scale: 80, type: 0 }]);
        game!.update();
        expect(PlacementSystem.requestPriorityPlacement("trap", Math.PI, "test")).toBe(false);
        expect(PlacementSystem.requestPriorityPlacement("wall", null, "test")).toBe(false);
    });
});

describe("P1 requestPriorityPlacement: queue rules", () => {
    it("is sent first, before the hotkeys", async () => {
        const { PlacementSystem } = await setUp();
        const { Input } = await import("@ui/Input");
        vi.spyOn(Input, "getAttackDir").mockReturnValue(Math.PI / 2);
        setDefence(["defencePlacement"]);
        expect(PlacementSystem.requestPriorityPlacement("trap", 0, "test")).toBe(true);
        Input.keys["KeyV"] = true;
        try {
            PlacementSystem.main();
        } finally {
            Input.keys["KeyV"] = false;
        }
        expect(placed()).toEqual([PIT_TRAP, SPIKES]);
        expect(PlacementSystem.totalPlacements).toBe(2);
    });

    it("merges a second request for the same kind into the first", async () => {
        const { PlacementSystem } = await setUp();
        setDefence(["defencePlacement", "defenceEmergencySpikes"]);
        expect(PlacementSystem.requestPriorityPlacement("spike", 0, "a")).toBe(true);
        expect(PlacementSystem.requestPriorityPlacement("spike", Math.PI, "b")).toBe(true);
        PlacementSystem.main();
        expect(placed()).toEqual([SPIKES]);
    });

    it("two kinds never share a spot", async () => {
        const { PlacementSystem } = await setUp();
        setDefence(["defencePlacement", "defenceEmergencyWalls", "defenceEmergencySpikes"]);
        expect(PlacementSystem.requestPriorityPlacement("wall", null, "a")).toBe(true);
        expect(PlacementSystem.requestPriorityPlacement("spike", null, "b")).toBe(true);
        PlacementSystem.main();
        expect(placed()).toEqual([WOOD_WALL, SPIKES]);
        const [a = 0, b = 0] = hitAngles();
        expect(Math.abs(a - b)).toBeGreaterThan(0.3);
    });

    it("respects the building limit", async () => {
        const { PlacementSystem } = await setUp();
        const { default: items } = await import("@constants/items");
        setDefence(["defencePlacement"]);
        game!.Client.player.itemCounts[items.list[PIT_TRAP].group.id] = 99;
        expect(PlacementSystem.requestPriorityPlacement("trap", 0, "test")).toBe(false);
    });

    it("returns false for an item we don't own", async () => {
        const { PlacementSystem } = await setUp();
        setDefence(["defencePlacement"]);
        game!.setLoadout([5], [0, WOOD_WALL, SPIKES, 10, 16]); // boost pad in the trap slot
        expect(PlacementSystem.requestPriorityPlacement("trap", 0, "test")).toBe(false);
    });

    it("respects the 4-per-tick cap and the packet budget", async () => {
        const { PlacementSystem, PacketTracker } = await setUp();
        setDefence(["defencePlacement"]);
        PlacementSystem.totalPlacements = 4;
        expect(PlacementSystem.requestPriorityPlacement("trap", 0, "test")).toBe(false);

        PlacementSystem.totalPlacements = 0;
        const request = vi.spyOn(PacketTracker, "request").mockReturnValue(0);
        expect(PlacementSystem.requestPriorityPlacement("trap", 0, "test")).toBe(false);
        request.mockRestore();

        // Queued, then the cap fills before it is sent: nothing goes out.
        expect(PlacementSystem.requestPriorityPlacement("trap", 0, "test")).toBe(true);
        PlacementSystem.totalPlacements = 4;
        PlacementSystem.main();
        expect(placed()).toEqual([]);
    });

    it("clears every tick: a queue from an earlier tick is dropped, and requests after the queue was sent are refused", async () => {
        const { PlacementSystem, nextTick } = await setUp();
        setDefence(["defencePlacement"]);
        expect(PlacementSystem.requestPriorityPlacement("trap", 0, "test")).toBe(true);
        nextTick();
        PlacementSystem.main();
        expect(placed()).toEqual([]);
        expect(PlacementSystem.requestPriorityPlacement("trap", 0, "late")).toBe(false);
    });

    it("records the angle in usedAngles like every other placement", async () => {
        const { PlacementSystem } = await setUp();
        setDefence(["defencePlacement"]);
        const before = PlacementSystem.usedAnglesHead;
        expect(PlacementSystem.requestPriorityPlacement("trap", 1, "test")).toBe(true);
        PlacementSystem.main();
        const head = PlacementSystem.usedAnglesHead;
        expect(head).toBe((before + 1) % PlacementSystem.usedAngles.length);
        const len = PlacementSystem.usedAngles.length;
        expect(PlacementSystem.usedAngles[(head - 1 + len) % len]?.angle).toBe(1);
    });
});
