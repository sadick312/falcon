// Universal weapon pairs for Musket Insta, checked against the weapon table instead of a hand-written list:
// - every pair in the master plan queues the combo (bull melee hit, then turret gear shot) when it kills, and nothing
//   when the enemy survives it (the ammo, shot-speed and wall gates are covered in musket-insta*.test.ts);
// - with every sub-toggle on, exactly the melee primaries (not the tool hammer) and the projectile secondaries qualify;
// - the age each weapon needs comes from the table (age 8: great axe, katana, crossbow; age 9: repeater, musket);
//   Musket Insta itself never reads the age, it goes by the weapons the player holds.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const HAND_AXE = 1,
    GREAT_AXE = 2,
    SHORT_SWORD = 3,
    KATANA = 4,
    POLEARM = 5,
    DAGGERS = 7;
const BOW = 9,
    GREAT_HAMMER = 10,
    CROSSBOW = 12,
    REPEATER = 13,
    MUSKET = 15;
const BULL = 7;
const TURRET_GEAR = 53;

const ALL_ON = { "musketInsta:katana": true, "musketInsta:anyMelee": true, "musketInsta:anyRanged": true };

/** Plays one fight at 120 px (inside every primary's reach) with the enemy at `health`; returns the queued combo (the spy captures it, nothing runs) or null. */
async function play(weapons: [number, number], settings: Record<string, boolean> = ALL_ON, health = 40) {
    game = await startGame({ enable: ["musketInsta"], settings });
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: weapons[0] });
    game.spawn({ sid: 2, x: 1120, y: 1000, weaponIndex: POLEARM });
    game.setLoadout(weapons, [0, 3, 6, 10, 15]);
    (await import("@core/Client")).default.player.wood = 100;

    const { default: AttackManager } = await import("@core/mod/combat/core/AttackManager");
    let combo: [number, number][] | null = null;
    vi.spyOn(AttackManager, "addAttackQueue").mockImplementation((action) => {
        if (action.sequence[0].reason === "musketInsta") combo ??= action.sequence.map((a) => [a.wpnId, a.skinData[0]]);
    });
    game.update();
    game.setHealth(2, health);
    game.update();
    game.update();
    return combo;
}

describe("Musket Insta: every weapon pair in the plan", () => {
    const PAIRS: [string, number, number][] = [
        ["Katana + Musket", KATANA, MUSKET],
        ["Katana + Crossbow", KATANA, CROSSBOW],
        ["Katana + Bow", KATANA, BOW],
        ["Sword + Musket", SHORT_SWORD, MUSKET],
        ["Axe + Bow", HAND_AXE, BOW],
        ["Great Axe + Musket", GREAT_AXE, MUSKET],
        ["Dagger + Bow", DAGGERS, BOW],
        ["Polearm + Repeater", POLEARM, REPEATER]
    ];
    for (const [label, primary, secondary] of PAIRS) {
        it(`${label}: bull ${primary}, then turret gear ${secondary}`, async () => {
            expect(await play([primary, secondary])).toEqual([
                [primary, BULL],
                [secondary, TURRET_GEAR]
            ]);
        });
        // The strongest pair (polearm + musket) deals 45 × 1.5 + (50 + 25) × 0.75 = 123.75 to a soldier-free enemy.
        it(`${label}: nothing when the enemy survives it (130 health)`, async () => {
            expect(await play([primary, secondary], ALL_ON, 130)).toBeNull();
        });
    }

    it("Hammer + Musket cannot exist: the great hammer and the musket share the secondary slot, and the tool hammer never opens", async () => {
        const { slot } = await import("@constants/weaponCaps");
        expect(slot(GREAT_HAMMER)).toBe(slot(MUSKET));
        game = await startGame({ settings: ALL_ON });
        const { default: MusketInstakiller } = await import("@core/mod/combat/modules/MusketInstakiller");
        expect(MusketInstakiller.meleeAllowed(0)).toBe(false);
        expect(MusketInstakiller.secondaryAllowed(GREAT_HAMMER)).toBe(false);
    });
});

describe("Musket Insta: rules match the weapon table", () => {
    it("with every sub-toggle on, all melee primaries but the tool hammer, and all projectile secondaries", async () => {
        game = await startGame({ settings: ALL_ON });
        const { default: items } = await import("@constants/items");
        const { isMelee, isRanged, isToolHammer, slot } = await import("@constants/weaponCaps");
        const { default: MusketInstakiller } = await import("@core/mod/combat/modules/MusketInstakiller");
        const ids = items.weapons.map((_, id) => id);
        const primaries = ids.filter((id) => MusketInstakiller.meleeAllowed(id));
        const secondaries = ids.filter((id) => MusketInstakiller.secondaryAllowed(id));
        expect(primaries).toEqual(ids.filter((id) => slot(id) === 0 && isMelee(id) && !isToolHammer(id)));
        expect(secondaries).toEqual(ids.filter((id) => isRanged(id)));
        expect(secondaries).toEqual([BOW, CROSSBOW, REPEATER, MUSKET]);
    });

    it("with every sub-toggle off: polearm with the musket only (the original combo)", async () => {
        // startGame turns every toggle off; the real default (Katana + musket on) is checked in musket-insta.test.ts.
        game = await startGame();
        const { default: items } = await import("@constants/items");
        const { default: MusketInstakiller } = await import("@core/mod/combat/modules/MusketInstakiller");
        const ids = items.weapons.map((_, id) => id);
        expect(ids.filter((id) => MusketInstakiller.meleeAllowed(id))).toEqual([POLEARM]);
        expect(ids.filter((id) => MusketInstakiller.secondaryAllowed(id))).toEqual([MUSKET]);
    });
});

describe("Age 8 and Age 9 loadouts", () => {
    it("reads the ages from the weapon table", async () => {
        const { default: items } = await import("@constants/items");
        const age = (id: number) => items.weapons[id]!.age;
        expect([GREAT_AXE, KATANA, CROSSBOW].map(age)).toEqual([8, 8, 8]);
        expect([REPEATER, MUSKET].map(age)).toEqual([9, 9]);
    });

    it("age 8 loadout (katana + crossbow, no musket yet): the crossbow needs Any Ranged Weapon", async () => {
        expect(await play([KATANA, CROSSBOW], { "musketInsta:katana": true })).toBeNull();
        expect(await play([KATANA, CROSSBOW])).toEqual([
            [KATANA, BULL],
            [CROSSBOW, TURRET_GEAR]
        ]);
    });

    it("age 9 loadouts: great axe + musket, katana + repeater", async () => {
        expect(await play([GREAT_AXE, MUSKET])).toEqual([
            [GREAT_AXE, BULL],
            [MUSKET, TURRET_GEAR]
        ]);
        expect(await play([KATANA, REPEATER])).toEqual([
            [KATANA, BULL],
            [REPEATER, TURRET_GEAR]
        ]);
    });
});
