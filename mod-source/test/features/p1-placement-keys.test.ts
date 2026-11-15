// Package 1, F-08 (placement side): the placement hotkeys are read through PlacementAdapters: Package 4's Keybinds
// once plugged in, otherwise the same hard-coded keys as before (K/H/Q/F/V).
import { afterEach, describe, expect, it } from "vitest";

afterEach(async () => {
    const { default: PlacementAdapters } = await import("@placing/utils/PlacementAdapters");
    const { Input } = await import("@ui/Input");
    PlacementAdapters.setKeybinds(null);
    for (const key of Object.keys(Input.keys)) Input.keys[key] = false;
});

describe("P1 F-08: placement hotkeys through the keybind adapter", () => {
    it("without Keybinds: the default keys, unchanged", async () => {
        const { default: PlacementAdapters } = await import("@placing/utils/PlacementAdapters");
        const { Input } = await import("@ui/Input");
        const defaults = { macroSpawnPad: "KeyK", macroSeven: "KeyH", macroFood: "KeyQ", macroTrap: "KeyF", macroSpike: "KeyV" } as const;

        for (const [id, key] of Object.entries(defaults) as [keyof typeof defaults, string][]) {
            expect(PlacementAdapters.isKeyDown(id)).toBe(false);
            Input.keys[key] = true;
            expect(PlacementAdapters.isKeyDown(id)).toBe(true);
            Input.keys[key] = false;
        }
    });

    it("with Keybinds plugged in: asks it instead", async () => {
        const { default: PlacementAdapters } = await import("@placing/utils/PlacementAdapters");
        const { Input } = await import("@ui/Input");
        PlacementAdapters.setKeybinds({ isDown: id => id === "macroSpike" });
        Input.keys["KeyF"] = true;
        expect(PlacementAdapters.isKeyDown("macroSpike")).toBe(true);
        expect(PlacementAdapters.isKeyDown("macroTrap")).toBe(false);
    });
});
