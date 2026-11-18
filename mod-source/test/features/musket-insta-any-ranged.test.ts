// Musket Insta's "Any Ranged Weapon" sub-toggle: any projectile secondary takes the musket's place, with its own shot
// damage from the weapon table, when the slower shot still lands within one tick. Off (the default): musket only.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const GREAT_AXE = 2,
    SHORT_SWORD = 3,
    KATANA = 4,
    POLEARM = 5;
const BOW = 9,
    GREAT_HAMMER = 10,
    SHIELD = 11,
    CROSSBOW = 12,
    REPEATER = 13,
    MUSKET = 15;
const BULL = 7;
const TURRET_GEAR = 53;

interface Scenario {
    anyRanged?: boolean;
    weapons: number[];
    enemyX?: number;
    enemyHealth?: number;
    wood?: number;
}

/** Returns the queued musket-insta combo as [weapon, hat] steps, or null. */
async function play(s: Scenario) {
    game = await startGame({
        enable: ["musketInsta"],
        settings: { "musketInsta:katana": true, "musketInsta:anyMelee": true, ...(s.anyRanged ? { "musketInsta:anyRanged": true } : {}) }
    });
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: s.weapons[0] });
    game.spawn({ sid: 2, x: s.enemyX ?? 1120, y: 1000, weaponIndex: POLEARM });
    game.setLoadout(s.weapons, [0, 3, 6, 10, 15]);
    if (s.wood !== undefined) (await import("@core/Client")).default.player.wood = s.wood;

    const { default: AttackManager } = await import("@core/mod/combat/core/AttackManager");
    let combo: [number, number][] | null = null;
    vi.spyOn(AttackManager, "addAttackQueue").mockImplementation((action) => {
        if (action.sequence[0].reason === "musketInsta") combo ??= action.sequence.map((a) => [a.wpnId, a.skinData[0]]);
    });
    game.update();
    if (s.enemyHealth !== undefined) game.setHealth(2, s.enemyHealth);
    game.update();
    game.update();
    return combo;
}

describe("Musket Insta: Any Ranged Weapon", () => {
    it("is off by default: a crossbow, bow or repeater never closes the combo (the old behaviour)", async () => {
        expect(await play({ weapons: [KATANA, CROSSBOW] })).toBeNull();
        expect(await play({ weapons: [GREAT_AXE, BOW], enemyHealth: 50 })).toBeNull();
        expect(await play({ weapons: [SHORT_SWORD, REPEATER], enemyHealth: 50 })).toBeNull();
        // The musket still goes.
        expect(await play({ weapons: [KATANA, MUSKET] })).toEqual([
            [KATANA, BULL],
            [MUSKET, TURRET_GEAR]
        ]);
    });

    it("katana + crossbow: 40 × 1.5 + (35 + 25) × 0.75 = 105", async () => {
        expect(await play({ anyRanged: true, weapons: [KATANA, CROSSBOW] })).toEqual([
            [KATANA, BULL],
            [CROSSBOW, TURRET_GEAR]
        ]);
        expect(await play({ anyRanged: true, weapons: [KATANA, CROSSBOW], enemyHealth: 106 })).toBeNull();
    });

    it("great axe + hunting bow: 35 × 1.5 + (25 + 25) × 0.75 = 90", async () => {
        expect(await play({ anyRanged: true, weapons: [GREAT_AXE, BOW], enemyHealth: 90 })).toEqual([
            [GREAT_AXE, BULL],
            [BOW, TURRET_GEAR]
        ]);
        expect(await play({ anyRanged: true, weapons: [GREAT_AXE, BOW], enemyHealth: 91 })).toBeNull();
    });

    it("short sword + repeater: 35 × 1.5 + (30 + 25) × 0.75 = 93.75", async () => {
        expect(await play({ anyRanged: true, weapons: [SHORT_SWORD, REPEATER], enemyX: 1150, enemyHealth: 93 })).toEqual([
            [SHORT_SWORD, BULL],
            [REPEATER, TURRET_GEAR]
        ]);
        expect(await play({ anyRanged: true, weapons: [SHORT_SWORD, REPEATER], enemyX: 1150, enemyHealth: 94 })).toBeNull();
    });

    it("skips a shot too slow to land within one tick: the bow (1.6 px/ms) past its one-tick reach", async () => {
        const { default: ScriptConfig } = await import("@utils/config/ScriptConfig");
        const bowTickReach = 1.6 * ScriptConfig.SERVER_UPDATE_SPEED;
        // Polearm reach is 141 + 63 = 204: both spots below are inside it.
        expect(bowTickReach).toBeGreaterThan(150);
        expect(bowTickReach).toBeLessThan(200);
        expect(await play({ anyRanged: true, weapons: [POLEARM, BOW], enemyX: 1150 })).toEqual([
            [POLEARM, BULL],
            [BOW, TURRET_GEAR]
        ]);
        expect(await play({ anyRanged: true, weapons: [POLEARM, BOW], enemyX: 1200 })).toBeNull();
        // The musket isn't held to that: 3.6 px/ms covers all of melee reach.
        expect(await play({ anyRanged: true, weapons: [POLEARM, MUSKET], enemyX: 1200 })).toEqual([
            [POLEARM, BULL],
            [MUSKET, TURRET_GEAR]
        ]);
    });

    it("needs the shot's ammo: no wood, no insta (bow 4, crossbow 5, repeater 10)", async () => {
        expect(await play({ anyRanged: true, weapons: [KATANA, CROSSBOW], wood: 4 })).toBeNull();
        expect(await play({ anyRanged: true, weapons: [KATANA, CROSSBOW], wood: 5 })).toEqual([
            [KATANA, BULL],
            [CROSSBOW, TURRET_GEAR]
        ]);
        expect(await play({ anyRanged: true, weapons: [GREAT_AXE, BOW], enemyHealth: 50, wood: 0 })).toBeNull();
        expect(await play({ anyRanged: true, weapons: [SHORT_SWORD, REPEATER], enemyX: 1150, enemyHealth: 50, wood: 9 })).toBeNull();
        // The musket path is unchanged.
        expect(await play({ anyRanged: true, weapons: [KATANA, MUSKET], wood: 0 })).toEqual([
            [KATANA, BULL],
            [MUSKET, TURRET_GEAR]
        ]);
    });

    it("never runs without a projectile secondary", async () => {
        expect(await play({ anyRanged: true, weapons: [KATANA, GREAT_HAMMER], enemyHealth: 10 })).toBeNull();
        expect(await play({ anyRanged: true, weapons: [KATANA, SHIELD], enemyHealth: 10 })).toBeNull();
    });

    it("comboDamage takes the shot's damage, the musket's by default", async () => {
        game = await startGame();
        const { default: MusketInstakiller } = await import("@core/mod/combat/modules/MusketInstakiller");
        expect(MusketInstakiller.comboDamage(40, 0, false, 35)).toBeCloseTo(105);
        expect(MusketInstakiller.comboDamage(45, 0)).toBe(MusketInstakiller.comboDamage(45, 0, false, 50));
    });
});
