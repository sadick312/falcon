// Peaceful Until Attacked (PeacefulMode): with the toggle on, no attack is picked until we take damage with an enemy
// player nearby; then attacks work for the rest of that life. Modules are stubbed so only the gate is tested.
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

async function setUp(options: { peaceful: boolean; enemyX?: number }) {
    game = await startGame({ enable: options.peaceful ? ["peacefulUntilAttacked"] : [] });
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    game.spawn({ sid: 2, x: options.enemyX ?? 1100, y: 1000 });
    game.setLoadout([5], [0, 3, 6, 15]);
    game.update();

    const { default: AttackManager } = await import("@core/mod/combat/core/AttackManager");
    const { default: AttackQueuePool } = await import("@core/mod/combat/core/AttackQueuePool");
    const { default: PeacefulMode } = await import("@core/mod/combat/core/PeacefulMode");
    const { tickState } = await import("@core/TickState");
    const g = game;

    /** Runs AttackManager.main() once with a module that queues a one-step "hit" attack; returns the action picked. */
    function tryAttack() {
        const queue = AttackQueuePool.createAttackQueue();
        queue.sequence[0].reason = "hit";
        queue.sequence[0].dontUse = false;
        queue.sequence[1].dontUse = true;
        const original = AttackManager.modules;
        AttackManager.modules = [{ init() {}, update() {}, run: () => AttackManager.addAttackQueue(queue) }] as unknown as typeof original;
        try {
            AttackManager.main();
            const picked = AttackManager.currentAttackAction?.reason;
            AttackManager.main(); // let the one-step attack finish
            return picked;
        } finally {
            AttackManager.modules = original;
        }
    }

    return { g, PeacefulMode, tickState, tryAttack };
}

describe("Peaceful Until Attacked", () => {
    it("is off by default: attacks are picked as usual", async () => {
        const t = await setUp({ peaceful: false });
        expect(t.tryAttack()).toBe("hit");
    });

    it("holds attacks until an enemy nearby hurts us, then allows them", async () => {
        const t = await setUp({ peaceful: true });
        expect(t.tickState.enemyData.nearby.length).toBeGreaterThan(0);
        expect(t.tryAttack()).toBeUndefined();

        t.g.setHealth(ME, 80);
        expect(t.PeacefulMode.provoked).toBe(true);
        expect(t.tryAttack()).toBe("hit");
    });

    it("the bull helmet's own 5 health drain doesn't count as being attacked", async () => {
        const t = await setUp({ peaceful: true });
        t.g.setHealth(ME, 95);
        expect(t.PeacefulMode.provoked).toBe(false);
        expect(t.tryAttack()).toBeUndefined();
    });

    it("damage with no enemy player nearby doesn't count (animals, a lone spike)", async () => {
        const t = await setUp({ peaceful: true, enemyX: 9000 });
        expect(t.tickState.enemyData.nearby.length).toBe(0);
        t.g.setHealth(ME, 70);
        expect(t.PeacefulMode.provoked).toBe(false);
        expect(t.tryAttack()).toBeUndefined();
    });

    it("forgets being attacked on reset (respawn or new connection)", async () => {
        const t = await setUp({ peaceful: true });
        t.g.setHealth(ME, 80);
        expect(t.tryAttack()).toBe("hit");
        t.PeacefulMode.reset();
        expect(t.tryAttack()).toBeUndefined();
    });
});
