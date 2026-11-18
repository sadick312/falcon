// Survival before automation, in one real tick: when Auto Heal and Auto Place both act, the food goes out first and in
// full, and a spent placement budget stops Auto Place but not the heal: the heal never asks the budget, it has its own
// food reservation (see packet-budget.test.ts). This harness stubs sendMsg, so the heal's packets never reach the
// packet history; how they count against later placements is not covered here.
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
    game?.done();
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

    // The helper spawns at 100 max health; apples heal 20 (HealerUtils). No hit this tick, so the heal is not held back.
    it("Auto Heal with Auto Place: 4 apples (70 missing, 20 each), all before the first pit trap", async () => {
        const selects = await fight(["autoHeal", "autoPlacing"], { health: 30 });
        expect(selects.filter((id) => id === APPLE).length).toBe(4);
        expect(selects).toContain(PIT_TRAP);
        expect(selects.indexOf(PIT_TRAP)).toBeGreaterThan(selects.lastIndexOf(APPLE));
    });

    // 95 packets this second is well past where Auto Place stops (about 66 with the default strictness of 2 ticks).
    it("a spent placement budget stops Auto Place, and the heal still goes out in full", async () => {
        expect(await fight(["autoPlacing"], { fillBudget: 95 })).not.toContain(PIT_TRAP);
        const selects = await fight(["autoHeal", "autoPlacing"], { health: 30, fillBudget: 95 });
        expect(selects.filter((id) => id === APPLE).length).toBe(4);
        expect(selects).not.toContain(PIT_TRAP);
    });
});
