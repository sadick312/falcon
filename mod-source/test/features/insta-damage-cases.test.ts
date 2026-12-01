// The insta damage numbers the master plan lists as known cases, checked against the code's own damage helpers
// (MusketInstakiller.comboDamage, OneTicker.oneTickDamage). 1.8.2 data: Bull Helmet 1.5x, Soldier Helmet 0.75x
// damage taken, turret bullet 25, weapon variants gold 1.1x / diamond and ruby 1.18x (melee only).
import { afterEach, describe, expect, it } from "vitest";
import { type Game, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const SOLDIER = 6;
const KATANA_DMG = 40;
const POLEARM_DMG = 45;
const BOW_DMG = 25;

describe("Insta damage: known cases", () => {
    it("Katana + Hunting Bow against a Soldier Helmet: 82.5, not a kill", async () => {
        game = await startGame();
        const { default: MusketInstakiller } = await import("@combat-modules/MusketInstakiller");
        // 40 x 1.5 x 0.75 + (25 + 25) x 0.75
        expect(MusketInstakiller.comboDamage(KATANA_DMG, SOLDIER, false, BOW_DMG)).toBeCloseTo(82.5);
        expect(MusketInstakiller.comboDamage(KATANA_DMG, SOLDIER, false, BOW_DMG)).toBeLessThan(100);
    });

    it("Polearm + Musket against a Soldier Helmet: 106.9, a kill", async () => {
        game = await startGame();
        const { default: MusketInstakiller } = await import("@combat-modules/MusketInstakiller");
        // 45 x 1.5 x 0.75 + (50 + 25) x 0.75
        expect(MusketInstakiller.comboDamage(POLEARM_DMG, SOLDIER)).toBeCloseTo(106.875);
        expect(MusketInstakiller.comboDamage(POLEARM_DMG, SOLDIER)).toBeGreaterThanOrEqual(100);
    });

    it("One Tick: refuses a plain (92.5) or gold (99.25) polearm, allows a diamond one (104.65)", async () => {
        game = await startGame();
        const { default: OneTicker } = await import("@combat-modules/OneTicker");
        expect(OneTicker.oneTickDamage(POLEARM_DMG)).toBeCloseTo(92.5);
        expect(OneTicker.oneTickDamage(POLEARM_DMG * 1.1)).toBeCloseTo(99.25);
        expect(OneTicker.oneTickDamage(POLEARM_DMG * 1.18)).toBeCloseTo(104.65);
        expect(OneTicker.oneTickDamage(POLEARM_DMG * 1.1)).toBeLessThan(100);
        expect(OneTicker.oneTickDamage(POLEARM_DMG * 1.18)).toBeGreaterThanOrEqual(100);
    });
});
