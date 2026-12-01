// Insta Shot Lead (instaShotLead) in ModManager.getAttackDir: a ranged shot at the nearest enemy aims ahead of it.
// Review bug (1 Dec): with the option on, an attack whose weapon id is unknown (a bull hit gets `weapons[0] ?? NaN`)
// made getWeapon throw inside the tick.
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

async function aimWith(wpnId: number, lead: boolean) {
    game = await startGame({ enable: lead ? ["instaShotLead"] : [] });
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    game.spawn({ sid: 2, x: 1300, y: 1000 });
    game.update();
    game.update([{ sid: 2, y: 1020 }]); // walking down 20 per tick
    const { default: ModManager } = await import("@core/ModManager");
    const { default: AttackManager } = await import("@core/mod/combat/core/AttackManager");
    const { default: AttackQueuePool } = await import("@core/mod/combat/core/AttackQueuePool");
    const action = AttackQueuePool.createAttackSequence()[0];
    action.wpnId = wpnId;
    action.aimType = "nearest";
    action.dontUse = false;
    (AttackManager as unknown as { _currentAttackAction: unknown })._currentAttackAction = action;
    return { aim: () => ModManager.getAttackDir(), plain: ModManager.enemyData.angle };
}

describe("Insta Shot Lead", () => {
    it("an unknown weapon id (NaN) aims straight instead of throwing", async () => {
        const { aim, plain } = await aimWith(NaN, true);
        expect(aim).not.toThrow();
        expect(aim()).toBe(plain);
    });

    it("a musket shot at a walking enemy aims ahead of it; a melee hit doesn't", async () => {
        const MUSKET = 15;
        const POLEARM = 5;
        const musket = await aimWith(MUSKET, true);
        expect(musket.aim()).toBeGreaterThan(musket.plain);
        game?.done();
        const melee = await aimWith(POLEARM, true);
        expect(melee.aim()).toBe(melee.plain);
    });

    it("off (default): the musket aims straight", async () => {
        const { aim, plain } = await aimWith(15, false);
        expect(aim()).toBe(plain);
    });
});
