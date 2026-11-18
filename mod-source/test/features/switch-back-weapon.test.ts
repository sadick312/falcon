// "Always Pick Best Weapon" > "Switch Back To": the weapon held when nothing else needs one.
// classic (default): Great Hammer with a Polearm or Katana, otherwise the primary; primary; secondary;
// last: the weapon held before Falcon's last automatic switch.
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const KATANA = 4;
const POLEARM = 5;
const GREAT_HAMMER = 10;
const MUSKET = 15;

/** Holds `holding` with loadout `weapons`, optionally runs `before`, then 3 ticks; returns the weapon held after. */
async function settle(
    switchBack: string | undefined,
    weapons: number[],
    holding: number,
    before?: (controller: typeof import("@core/mod/combat/core/CombatController").default) => void
) {
    game = await startGame({ enable: ["selectBestWeapon"], settings: switchBack ? { "selectBestWeapon:switchBack": switchBack } : {} });
    const g = game;
    g.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: holding });
    g.spawn({ sid: 2, x: 3000, y: 3000 });
    g.setLoadout(weapons, [0, 3, 6, 15]);
    g.Client.weaponIndex = holding;
    const { default: CombatController } = await import("@core/mod/combat/core/CombatController");
    before?.(CombatController);
    // The server echoes the weapon we picked.
    for (let i = 0; i < 3; i++) g.update([{ sid: ME, weaponIndex: g.Client.weaponIndex }]);
    return g.Client.weaponIndex;
}

describe("Always Pick Best Weapon: Switch Back To", () => {
    it("defaults to classic", async () => {
        await settle(undefined, [KATANA, MUSKET], KATANA);
        expect(game!.Menu.getValue("selectBestWeapon:switchBack")).toBe("classic");
    });

    it("classic: Great Hammer with a Polearm", async () => {
        expect(await settle("classic", [POLEARM, GREAT_HAMMER], POLEARM)).toBe(GREAT_HAMMER);
    });

    it("classic: the primary otherwise", async () => {
        expect(await settle("classic", [KATANA, MUSKET], MUSKET)).toBe(KATANA);
    });

    it("primary: the primary even with Polearm + Great Hammer", async () => {
        expect(await settle("primary", [POLEARM, GREAT_HAMMER], GREAT_HAMMER)).toBe(POLEARM);
    });

    it("secondary: the secondary", async () => {
        expect(await settle("secondary", [KATANA, MUSKET], KATANA)).toBe(MUSKET);
    });

    it("secondary without a secondary: falls back to classic", async () => {
        expect(await settle("secondary", [KATANA], KATANA)).toBe(KATANA);
    });

    it("last: the weapon held before Falcon's last automatic switch", async () => {
        const held = await settle("last", [POLEARM, GREAT_HAMMER], POLEARM, (controller) =>
            controller.selectWeapon(GREAT_HAMMER, false, "attack")
        );
        expect(held).toBe(POLEARM);
    });

    it("last: Always Pick Best Weapon's own switches don't count", async () => {
        const held = await settle("last", [KATANA, GREAT_HAMMER], GREAT_HAMMER, (controller) => {
            controller.selectWeapon(KATANA, false, "attack"); // remembers the Great Hammer
            controller.selectWeapon(GREAT_HAMMER, false, "best");
        });
        expect(held).toBe(GREAT_HAMMER);
    });

    it("last: a polearm-then-musket combo returns to the weapon held before the combo", async () => {
        const held = await settle("last", [POLEARM, MUSKET], MUSKET, (controller) => {
            controller.selectWeapon(POLEARM, false, "attack"); // remembers the musket
            controller.selectWeapon(MUSKET, false, "attack"); // the combo's second step must not overwrite it
            controller.selectWeapon(KATANA, false, "best");
        });
        expect(held).toBe(MUSKET);
    });

    it("last with nothing remembered: falls back to classic", async () => {
        expect(await settle("last", [POLEARM, GREAT_HAMMER], POLEARM)).toBe(GREAT_HAMMER);
    });
});
