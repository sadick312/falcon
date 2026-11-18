// Visual -> "Manual Override Indicator": "MANUAL" is drawn only while the toggle is on and a manual override is active.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => {
    game?.done();
    vi.restoreAllMocks();
});

async function setup(on: boolean) {
    game = await startGame({ enable: on ? ["manualOverrideIndicator"] : [] });
    const { default: CombatController } = await import("@core/mod/combat/core/CombatController");
    const { mainContext } = await import("@rendering/RenderContext");
    const { default: render } = await import("@rendering/utils/mod/renderManualOverrideHud");
    // The test canvas context ignores every call; give it one recording fillText (set() stores it on the fake).
    const text = vi.fn();
    mainContext.fillText = text;
    return { CombatController, render, drawn: () => text.mock.calls.some((c) => c[0] === "MANUAL"), reset: () => text.mockClear() };
}

describe("manual override indicator", () => {
    it("is off by default and draws nothing when off, even during an override", async () => {
        const { CombatController, render, drawn } = await setup(false);
        CombatController.startManualOverride(5);
        render();
        expect(drawn()).toBe(false);
    });

    it("draws while the override is active and stops the moment it ends", async () => {
        const { CombatController, render, drawn, reset } = await setup(true);
        render();
        expect(drawn()).toBe(false);
        CombatController.startManualOverride(5);
        render();
        expect(drawn()).toBe(true);
        CombatController.clearManualOverride();
        reset();
        render();
        expect(drawn()).toBe(false);
    });
});
