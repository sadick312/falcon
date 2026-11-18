// Musket Insta (MusketInstakiller): with polearm + musket, bull helmet + polearm hit, then turret gear + musket shot on
// the next tick, when that damage kills the nearest enemy at its current health (soldier helmet assumed for the shot).
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const KATANA = 4;
const POLEARM = 5;
const MUSKET = 15;
const BULL = 7;
const TURRET_GEAR = 53;

interface Scenario {
    enable?: boolean;
    /** The "Katana + musket" sub-toggle. */
    katana?: boolean;
    /** The "Any other melee + musket" sub-toggle. */
    anyMelee?: boolean;
    weapons?: number[];
    enemyX?: number;
    enemyHealth?: number;
    wall?: boolean;
}

/** Returns the queued musket-insta combo as [weapon, hat] steps, or null. */
async function play(s: Scenario = {}) {
    const { LIST_ID_MAP } = await import("@constants/items");
    const weapons = s.weapons ?? [POLEARM, MUSKET];
    game = await startGame({
        enable: s.enable === false ? [] : ["musketInsta"],
        settings: { ...(s.katana ? { "musketInsta:katana": true } : {}), ...(s.anyMelee ? { "musketInsta:anyMelee": true } : {}) }
    });
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: weapons[0] });
    game.spawn({ sid: 2, x: s.enemyX ?? 1150, y: 1000, weaponIndex: POLEARM });
    game.setLoadout(weapons, [0, 3, 6, 10, 15]);
    if (s.wall) game.addObjects([{ sid: 700, x: 1075, y: 1000, itemId: LIST_ID_MAP.WOOD_WALL, owner: 2 }]);

    // Listen from the first tick: the combo goes as soon as everything is ready.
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

describe("Musket Insta", () => {
    it("bull polearm, then turret gear musket, when it kills", async () => {
        expect(await play()).toEqual([
            [POLEARM, BULL],
            [MUSKET, TURRET_GEAR]
        ]);
    });

    it("does nothing when off, without polearm + musket, out of polearm reach, or behind a wall", async () => {
        expect(await play({ enable: false })).toBeNull();
        expect(await play({ weapons: [POLEARM, 9] })).toBeNull();
        expect(await play({ enemyX: 1400 })).toBeNull();
        expect(await play({ wall: true })).toBeNull();
    });

    describe("Katana + musket", () => {
        it("bull katana, then turret gear musket, when the sub-toggle is on", async () => {
            expect(await play({ katana: true, weapons: [KATANA, MUSKET] })).toEqual([
                [KATANA, BULL],
                [MUSKET, TURRET_GEAR]
            ]);
        });

        it("does nothing with katana when the sub-toggle is off (the old behaviour)", async () => {
            expect(await play({ weapons: [KATANA, MUSKET] })).toBeNull();
        });

        it("uses katana reach: an enemy inside polearm reach but outside katana reach is skipped", async () => {
            // 190 away: inside polearm reach (141 + 63) but outside katana reach (117 + 63).
            expect(await play({ katana: true, weapons: [KATANA, MUSKET], enemyX: 1190 })).toBeNull();
            expect(await play({ katana: true, enemyX: 1190 })).toEqual([
                [POLEARM, BULL],
                [MUSKET, TURRET_GEAR]
            ]);
        });

        it("uses katana damage: 120 health survives katana (116.25) but not polearm (123.75)", async () => {
            expect(await play({ katana: true, weapons: [KATANA, MUSKET], enemyHealth: 120 })).toBeNull();
            expect(await play({ katana: true, enemyHealth: 120 })).toEqual([
                [POLEARM, BULL],
                [MUSKET, TURRET_GEAR]
            ]);
        });
    });

    describe("Any other melee + musket", () => {
        const GREAT_AXE = 2,
            TOOL_HAMMER = 0;

        it("bull great axe, then turret gear musket, with the sub-toggle on, within great axe reach (75 + 63)", async () => {
            expect(await play({ anyMelee: true, weapons: [GREAT_AXE, MUSKET], enemyX: 1120 })).toEqual([
                [GREAT_AXE, BULL],
                [MUSKET, TURRET_GEAR]
            ]);
            // 150 away: inside polearm reach, outside great axe reach.
            expect(await play({ anyMelee: true, weapons: [GREAT_AXE, MUSKET] })).toBeNull();
        });

        it("does nothing with great axe while it's off (the default), and never with the tool hammer", async () => {
            expect(await play({ weapons: [GREAT_AXE, MUSKET] })).toBeNull();
            expect(await play({ anyMelee: true, weapons: [TOOL_HAMMER, MUSKET] })).toBeNull();
        });

        it("covers katana too", async () => {
            expect(await play({ anyMelee: true, weapons: [KATANA, MUSKET] })).toEqual([
                [KATANA, BULL],
                [MUSKET, TURRET_GEAR]
            ]);
        });
    });

    it("counts the musket shot and turret bullet at soldier helmet's 0.75", async () => {
        game = await startGame();
        const { default: MusketInstakiller } = await import("@core/mod/combat/modules/MusketInstakiller");
        // Stone polearm 45 × 1.5 bull + (musket 50 + turret 25) × 0.75.
        expect(MusketInstakiller.comboDamage(45, 0)).toBeCloseTo(67.5 + 56.25);
        // An enemy already in soldier helmet takes 0.75 of the polearm hit too.
        expect(MusketInstakiller.comboDamage(45, 6)).toBeCloseTo(67.5 * 0.75 + 56.25);
    });
    it("has 'Katana + musket' on by default (Musket Insta itself still starts off)", async () => {
        vi.resetModules();
        const { combatSettings } = await import("@core/menu/content/combat");
        const find = (node: unknown, id: string): { status?: unknown } | undefined => {
            if (Array.isArray(node)) return node.map((n) => find(n, id)).find(Boolean);
            if (node && typeof node === "object") {
                if ((node as { id?: string }).id === id) return node as { status?: unknown };
                return Object.values(node)
                    .map((n) => find(n, id))
                    .find(Boolean);
            }
            return undefined;
        };
        expect(find(combatSettings, "musketInsta:katana")?.status).toBe(true);
        expect(find(combatSettings, "musketInsta")?.status).toBe(false);
    });
});
