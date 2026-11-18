// Survival before automation, in one real tick: when Auto Heal and Auto Place both act, the food goes out first and in
// full, and a nearly spent packet budget stops the placements, never the heal (the budget keeps a food reservation;
// see packet-budget.test.ts for the reservation itself).
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const APPLE = 0;
const POLEARM = 5;
const PIT_TRAP = 15;

/** Item selects (select-to-build, not a weapon) sent from `from` on, as item ids in send order. */
function itemSelects(g: Game, from: number) {
    return g.sent
        .slice(from)
        .filter((p) => p.type === "z" && p.args[1] === false)
        .map((p) => p.args[0] as number);
}

/** Enemy 150 units away in the open, budget on, one warm-up tick. Returns the next tick's item selects. */
async function fight(enable: string[], opts: { health?: number; fillBudget?: number } = {}) {
    game = await startGame({ enable });
    const g = game;
    g.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: POLEARM });
    g.spawn({ sid: 2, x: 1150, y: 1000 });
    g.setLoadout([POLEARM], [APPLE, 3, 6, 10, PIT_TRAP]);
    // The packet budget is only switched on by a live connection; replay mode leaves it off.
    const { default: PacketTracker } = await import("@core/utils/PacketTracker");
    PacketTracker.init();
    g.update();
    for (let i = 0; i < (opts.fillBudget ?? 0); i++) PacketTracker.add();
    if (opts.health !== undefined) g.setHealth(ME, opts.health);
    const from = g.sent.length;
    g.update();
    return itemSelects(g, from);
}

describe("survival before automation", () => {
    it("Auto Place alone places pit traps in this fight (so the checks below are not empty)", async () => {
        expect(await fight(["autoPlacing"])).toContain(PIT_TRAP);
    });

    it("Auto Heal with Auto Place: 4 apples (70 missing, 20 each), all before the first pit trap", async () => {
        const selects = await fight(["autoHeal", "autoPlacing"], { health: 30 });
        expect(selects.filter((id) => id === APPLE).length).toBe(4);
        expect(selects).toContain(PIT_TRAP);
        expect(selects.indexOf(PIT_TRAP)).toBeGreaterThan(selects.lastIndexOf(APPLE));
    });

    it("a nearly spent packet budget stops Auto Place, never the heal", async () => {
        expect(await fight(["autoPlacing"], { fillBudget: 95 })).not.toContain(PIT_TRAP);
        const selects = await fight(["autoHeal", "autoPlacing"], { health: 30, fillBudget: 95 });
        expect(selects.filter((id) => id === APPLE).length).toBe(4);
        expect(selects).not.toContain(PIT_TRAP);
    });
});
