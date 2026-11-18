// Dev-only window.__falconDebug: read-only weapon diagnostics plus test-only local hat/accessory setters.
// Production builds drop it (Loader guards the install with __DEV__); this checks the getters themselves.
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => {
    game?.done();
    delete (window as unknown as Record<string, unknown>).__falconDebug;
});

const KATANA = 4;
const MUSKET = 15;

describe("window.__falconDebug", () => {
    it("reports weapon state and sets the hat and accessory locally", async () => {
        game = await startGame();
        const g = game;
        g.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: KATANA });
        g.setLoadout([KATANA, MUSKET], [0, 3, 6, 15]);
        const { installFalconDebug } = await import("@services/debug/FalconDebug");
        const { default: CombatController } = await import("@core/mod/combat/core/CombatController");
        installFalconDebug();
        const debug = (
            window as unknown as { __falconDebug: Record<string, unknown> & { setSkin(id: number): void; setTail(id: number): void } }
        ).__falconDebug;

        CombatController.selectWeapon(MUSKET, true, "reload");
        expect(debug.weapon).toBe(MUSKET);
        expect(debug.serverWeapon).toBe(g.Client.player.weaponIndex);
        expect(debug.actionWeapon).toBeNull();
        expect(debug.lastSwitchReason).toBe("reload");
        expect(debug.manualOverride).toMatchObject({ active: false });
        expect(debug.loopSuppressed).toBe(0);
        expect(debug.droppedActions).toBe(0);
        expect(debug.duplicatesSuppressed).toEqual(expect.any(Number));
        // The switch above went through the Actions gateway with its owner and reason.
        expect(debug.recentActions).toEqual(expect.arrayContaining([expect.objectContaining({ owner: "weapon", reason: "reload" })]));
        expect(debug.actions).toMatchObject({ sent: expect.any(Number), blocked: 0 });
        // startGame turns every toggle off: katana needs "Katana + musket", the musket always closes the combo.
        expect(debug.musketInstaPair).toEqual({ primary: KATANA, secondary: MUSKET, primaryAllowed: false, secondaryAllowed: true });
        expect(() => {
            debug.weapon = 1;
        }).toThrow();

        debug.setSkin(7);
        debug.setTail(11);
        expect(g.Client.player.skinIndex).toBe(7);
        expect(g.Client.player.tailIndex).toBe(11);
    });
});
