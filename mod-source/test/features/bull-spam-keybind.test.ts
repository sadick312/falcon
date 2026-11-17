// Bull Spam (CombatController, held key): reads the "bullSpam" keybind (default Space) instead of Space directly.
import { afterEach, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

/** Holds `key` for two ticks with nothing else going on; returns CombatController's mode. */
async function holding(key: string, settings: Record<string, unknown> = {}) {
    game = await startGame({ settings });
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    game.setLoadout([5, 10], [0, 3, 6, 10, 15]);
    const { Input } = await import("@ui/Input");
    Input.keys[key] = true;
    try {
        game.update();
        game.update();
    } finally {
        delete Input.keys[key];
    }
    const { default: CombatController } = await import("@core/mod/combat/core/CombatController");
    return CombatController.currentMode;
}

it("Space bull spams by default", async () => {
    expect(await holding("Space")).toBe("bullspam");
});

it("rebound to X (Keybinds tab): Space does nothing, X bull spams", async () => {
    const rebound = { "keybind:bullSpam": "KeyX" };
    expect(await holding("Space", rebound)).not.toBe("bullspam");
    expect(await holding("KeyX", rebound)).toBe("bullspam");
});
