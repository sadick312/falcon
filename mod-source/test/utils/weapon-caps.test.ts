// constants/weaponCaps.ts reads what each weapon can do from the weapon table. These are the 1.8.2 values for every
// weapon; if items.ts changes, this test shows which weapon moved.
import { describe, expect, it } from "vitest";
import items from "@constants/items";
import {
    isGreatHammer,
    isHammer,
    isMelee,
    isRanged,
    isToolHammer,
    meleeRange,
    projectileDamage,
    projectileRange,
    projectileSpeed,
    reloadMs,
    slot
} from "@constants/weaponCaps";

// id: [slot, melee, ranged, meleeRange, projectile dmg, speed, range, reload ms]
const EXPECTED: Record<number, [0 | 1, boolean, boolean, number, number, number, number, number]> = {
    0: [0, true, false, 65, 0, 0, 0, 300], // tool hammer
    1: [0, true, false, 70, 0, 0, 0, 400], // hand axe
    2: [0, true, false, 75, 0, 0, 0, 400], // great axe
    3: [0, true, false, 110, 0, 0, 0, 300], // short sword
    4: [0, true, false, 118, 0, 0, 0, 300], // katana
    5: [0, true, false, 142, 0, 0, 0, 700], // polearm
    6: [0, true, false, 110, 0, 0, 0, 300], // bat
    7: [0, true, false, 65, 0, 0, 0, 100], // daggers
    8: [0, true, false, 70, 0, 0, 0, 400], // stick
    9: [1, false, true, 0, 25, 1.6, 1000, 600], // hunting bow
    10: [1, true, false, 75, 0, 0, 0, 400], // great hammer
    11: [1, false, false, 0, 0, 0, 0, 1], // wooden shield
    12: [1, false, true, 0, 35, 2.5, 1200, 700], // crossbow
    13: [1, false, true, 0, 30, 2, 1200, 230], // repeater crossbow
    14: [1, true, false, 125, 0, 0, 0, 700], // mc grabby
    15: [1, false, true, 0, 50, 3.6, 1400, 1500] // musket
};

describe("weapon capabilities", () => {
    it("cover every weapon in the table, each at its own id", () => {
        expect(items.weapons.map((w) => w.id)).toEqual(Object.keys(EXPECTED).map(Number));
    });

    it("match the 1.8.2 weapon table for every weapon", () => {
        for (const [id, [s, melee, ranged, reach, dmg, speed, range, reload]] of Object.entries(EXPECTED).map(
            ([k, v]) => [Number(k), v] as const
        )) {
            expect(
                [
                    slot(id),
                    isMelee(id),
                    isRanged(id),
                    meleeRange(id),
                    projectileDamage(id),
                    projectileSpeed(id),
                    projectileRange(id),
                    reloadMs(id)
                ],
                items.weapons[id]!.name
            ).toEqual([s, melee, ranged, reach, dmg, speed, range, reload]);
        }
    });

    it("read the slot the old `id < 9 ? 0 : 1` gave, also past the table", () => {
        for (const id of [...Object.keys(EXPECTED).map(Number), 16, 99, NaN]) expect(slot(id)).toBe(id < 9 ? 0 : 1);
    });

    it("read an unknown id as neither melee nor ranged", () => {
        expect([isMelee(99), isRanged(99), projectileDamage(99), meleeRange(-1)]).toEqual([false, false, 0, 0]);
    });

    it("name the hammers by id", () => {
        expect([isToolHammer(0), isToolHammer(10), isGreatHammer(10), isGreatHammer(0)]).toEqual([true, false, true, false]);
        expect([0, 1, 10, 15].map(isHammer)).toEqual([true, false, true, false]);
    });
});
