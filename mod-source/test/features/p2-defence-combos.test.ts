// Package 2: what the defence sees for each enemy weapon combo (primary x secondary): at melee range every combo must
// count as damage, reach HIGH or CRITICAL and be labelled a predicted attack; far away nothing counts. Also pins how
// a held musket / crossbow / bow is counted at range, including the known gap past 370 px (see the last test).
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const PRIMARY = { toolHammer: 0, greatAxe: 2, shortSword: 3, katana: 4, polearm: 5, daggers: 7 };
const SECONDARY = { none: -1, huntingBow: 9, greatHammer: 10, shield: 11, crossbow: 12, repeater: 13, musket: 15 };
const HIGH = 3;

/** Enemy facing us `dist` to our right; it shows its secondary once (so we know it) and goes back to the primary. */
async function combo(primary: number, secondary: number, dist: number) {
    game = await startGame();
    const items = game.Menu.itemMap as Record<string, { status: unknown }>;
    for (const id of ["defenceSystem", "defenceThreatDetection", "defencePrediction", "defenceAttackPrediction"]) items[id]!.status = true;
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    game.spawn({ sid: 2, x: 1000 + dist, y: 1000, weaponIndex: primary, dir: Math.PI });
    game.setLoadout([5], [0, 3, 6, 10, 15]);
    game.update();
    if (secondary >= 0) {
        game.update([{ sid: 2, weaponIndex: secondary }]);
        game.update([{ sid: 2, weaponIndex: primary }]);
    }
    for (let i = 0; i < 4; i++) game.update();
    return read();
}

/** Enemy holding `weapon` (a gun or bow) `dist` to our right for 15 ticks, so it is surely reloaded. */
async function holding(weapon: number, dist: number) {
    game = await startGame();
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    game.spawn({ sid: 2, x: 1000 + dist, y: 1000, weaponIndex: 4, dir: Math.PI });
    game.setLoadout([5], [0, 3, 6, 10, 15]);
    game.update();
    for (let t = 0; t < 15; t++) game.update([{ sid: 2, weaponIndex: weapon }]);
    return read();
}

async function read() {
    const { default: ModManager } = await import("@core/ModManager");
    const { default: DefenceController } = await import("@core/mod/defense/threat/DefenceController");
    const { tickState } = await import("@core/TickState");
    return {
        damage: ModManager.brainState.totalDamage,
        sources: ModManager.brainState.sources,
        level: DefenceController.getThreatLevel(),
        attack: DefenceController.getRankedThreats()[0]?.attack,
        rangedInsta: tickState.enemyData.rangedInstaThreats
    };
}

describe("enemy weapon combos", () => {
    for (const [pName, primary] of Object.entries(PRIMARY)) {
        it(`${pName} + every secondary: a threat at melee range, nothing far away`, async () => {
            for (const [sName, secondary] of Object.entries(SECONDARY)) {
                const near = await combo(primary, secondary, 110);
                expect(near.sources, `${pName}+${sName} near`).toContain("primaryDamage");
                expect(near.level, `${pName}+${sName} near`).toBeGreaterThanOrEqual(HIGH);
                expect(near.attack, `${pName}+${sName} near`).toBe("predicted");
                game!.done();

                const far = await combo(primary, secondary, 1300);
                expect(far.damage, `${pName}+${sName} far`).toBe(0);
                expect(far.level, `${pName}+${sName} far`).toBeLessThan(HIGH);
                game!.done();
            }
        }, 60000);
    }

    it("katana + musket at melee range is lethal (CRITICAL): katana with bull helmet alone reaches 100", async () => {
        const r = await combo(PRIMARY.katana, SECONDARY.musket, 110);
        expect(r.damage).toBeGreaterThanOrEqual(100);
        expect(r.level).toBe(4);
    });

    it("a held musket inside 370 px counts as secondary damage", async () => {
        const r = await holding(SECONDARY.musket, 300);
        expect(r.sources).toContain("secondaryDamage");
        expect(r.damage).toBeGreaterThanOrEqual(50);
    });

    it("known gap: a reloaded musket / crossbow / bow at 500 px is not counted until it fires", async () => {
        // DefenseSystem only adds up enemies within 370 px (NEARBY_ENEMY_DIST_SQ). Shots already in the air are
        // counted (projDamages); the bow insta check (500-750 px) leaves out a known musket or crossbow. If this test
        // starts failing, that gap was closed on purpose: update it.
        for (const weapon of [SECONDARY.musket, SECONDARY.crossbow, SECONDARY.huntingBow]) {
            const r = await holding(weapon, 500);
            expect(r.damage, `weapon ${weapon}`).toBe(0);
            game!.done();
        }
        const musket = await holding(SECONDARY.musket, 600);
        expect(musket.rangedInsta).toBe(0);
    });
});
