// Package 1, F-08 (placement side): the placement hotkeys are read through PlacementAdapters, which asks Package 4's
// Keybinds. Default keys are unchanged (K/H/Q/F/V); rebinding a key in the menu changes which key places.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;

afterEach(async () => {
    const { default: PlacementAdapters } = await import("@placing/utils/PlacementAdapters");
    const { Input } = await import("@ui/Input");
    PlacementAdapters.setKeybinds(null);
    for (const key of Object.keys(Input.keys)) Input.keys[key] = false;
    game?.done();
    game = undefined;
});

const PIT_TRAP = 15;

async function setUp() {
    game = await startGame();
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    game.setLoadout([5], [0, 3, 6, 10, PIT_TRAP]);
    const { default: PacketTracker } = await import("@core/utils/PacketTracker");
    PacketTracker.init();
    game.update();
    const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
    const { default: PlacementAdapters } = await import("@placing/utils/PlacementAdapters");
    const { Input } = await import("@ui/Input");
    vi.spyOn(Input, "getAttackDir").mockReturnValue(Math.PI);
    const macro = (PlacementSystem as unknown as { macro(): void }).macro.bind(PlacementSystem);
    /** Holds `key` for one macro run; returns what it placed. */
    const press = (key: string) => {
        game!.sent.length = 0;
        PlacementSystem.totalPlacements = 0;
        Input.keys[key] = true;
        try {
            macro();
        } finally {
            Input.keys[key] = false;
        }
        return game!.sent.filter((p) => p.type === "z" && p.args[1] === false).map((p) => p.args[0]);
    };
    return { PlacementAdapters, press };
}

describe("P1 F-08: placement hotkeys through Keybinds", () => {
    it("default keys are unchanged: K, H, Q, F, V", async () => {
        const { PlacementAdapters } = await setUp();
        const { Input } = await import("@ui/Input");
        const defaults = { macroSpawnPad: "KeyK", macroSeven: "KeyH", macroFood: "KeyQ", macroTrap: "KeyF", macroSpike: "KeyV" } as const;

        for (const [id, key] of Object.entries(defaults) as [keyof typeof defaults, string][]) {
            expect(PlacementAdapters.isKeyDown(id)).toBe(false);
            Input.keys[key] = true;
            expect(PlacementAdapters.isKeyDown(id)).toBe(true);
            Input.keys[key] = false;
        }
    });

    it("F places the trap by default; rebinding macroTrap to G moves it to G", async () => {
        const { press } = await setUp();
        expect(press("KeyF")).toEqual([PIT_TRAP]);
        expect(press("KeyG")).toEqual([]);

        game!.Menu.itemMap["keybind:macroTrap"].status = "KeyG";
        expect(press("KeyF")).toEqual([]);
        expect(press("KeyG")).toEqual([PIT_TRAP]);
    });

    it("a key source set with setKeybinds overrides Keybinds; null goes back", async () => {
        const { PlacementAdapters } = await setUp();
        const { Input } = await import("@ui/Input");
        PlacementAdapters.setKeybinds({ isDown: (id) => id === "macroSpike" });
        Input.keys["KeyF"] = true;
        expect(PlacementAdapters.isKeyDown("macroSpike")).toBe(true);
        expect(PlacementAdapters.isKeyDown("macroTrap")).toBe(false);

        PlacementAdapters.setKeybinds(null);
        expect(PlacementAdapters.isKeyDown("macroTrap")).toBe(true);
    });
});
