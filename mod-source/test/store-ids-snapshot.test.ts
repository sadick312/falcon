import { describe, expect, it } from "vitest";
import { accessories, hats } from "@constants/store";

// Pins the store tables so an accidental id/name/scale/flag edit fails loudly.
// Hats: [id, name, scale, topSprite]. Accessories: [id, name, scale, spin].
const HATS: [number, string, number, boolean][] = [
    [45, "Shame!", 120, false],
    [51, "Moo Cap", 120, false],
    [50, "Apple Cap", 120, false],
    [28, "Moo Head", 120, false],
    [29, "Pig Head", 120, false],
    [30, "Fluff Head", 120, false],
    [36, "Pandou Head", 120, false],
    [37, "Bear Head", 120, false],
    [38, "Monkey Head", 120, false],
    [44, "Polar Head", 120, false],
    [35, "Fez Hat", 120, false],
    [42, "Enigma Hat", 120, false],
    [43, "Blitz Hat", 120, false],
    [49, "Bob XIII Hat", 120, false],
    [59, "Megalodon Hat", 120, false],
    [57, "Pumpkin", 120, false],
    [8, "Bummle Hat", 120, false],
    [2, "Straw Hat", 120, false],
    [15, "Winter Cap", 120, false],
    [5, "Cowboy Hat", 120, false],
    [4, "Ranger Hat", 120, false],
    [18, "Explorer Hat", 120, false],
    [31, "Flipper Hat", 120, false],
    [1, "Marksman Cap", 120, false],
    [10, "Bush Gear", 160, false],
    [48, "Halo", 120, false],
    [6, "Soldier Helmet", 120, false],
    [23, "Anti Venom Gear", 120, false],
    [13, "Medic Gear", 110, false],
    [9, "Miners Helmet", 120, false],
    [32, "Musketeer Hat", 120, false],
    [7, "Bull Helmet", 120, false],
    [22, "Emp Helmet", 120, false],
    [12, "Booster Hat", 120, false],
    [26, "Barbarian Armor", 120, false],
    [21, "Plague Mask", 120, false],
    [46, "Bull Mask", 120, false],
    [14, "Windmill Hat", 120, true],
    [11, "Spike Gear", 120, true],
    [53, "Turret Gear", 120, true],
    [20, "Samurai Armor", 120, false],
    [58, "Dark Knight", 120, false],
    [27, "Scavenger Gear", 120, false],
    [40, "Tank Gear", 120, false],
    [52, "Thief Gear", 120, false],
    [55, "Bloodthirster", 120, false],
    [56, "Assassin Gear", 120, false],
];

const ACCESSORIES: [number, string, number, boolean][] = [
    [12, "Snowball", 105, false],
    [9, "Tree Cape", 90, false],
    [10, "Stone Cape", 90, false],
    [3, "Cookie Cape", 90, false],
    [8, "Cow Cape", 90, false],
    [11, "Monkey Tail", 97, false],
    [17, "Apple Basket", 80, false],
    [6, "Winter Cape", 90, false],
    [4, "Skull Cape", 90, false],
    [5, "Dash Cape", 90, false],
    [2, "Dragon Cape", 90, false],
    [1, "Super Cape", 90, false],
    [7, "Troll Cape", 90, false],
    [14, "Thorns", 115, false],
    [15, "Blockades", 95, false],
    [20, "Devils Tail", 95, false],
    [16, "Sawblade", 90, true],
    [13, "Angel Wings", 138, false],
    [19, "Shadow Wings", 138, false],
    [18, "Blood Wings", 178, false],
    [21, "Corrupt X Wings", 178, false],
];

describe("store ids snapshot", () => {
    it("hats match the pinned table (order, id, name, scale, topSprite)", () => {
        expect(hats.map(h => [h.id, h.name, h.scale, !!h.topSprite])).toEqual(HATS);
    });

    it("accessories match the pinned table (order, id, name, scale, spin)", () => {
        expect(accessories.map(a => [a.id, a.name, a.scale, !!a.spin])).toEqual(ACCESSORIES);
    });
});
