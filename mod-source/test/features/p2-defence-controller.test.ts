// Package 2, Advanced Defence controller in a scripted game: off by default, multi-enemy ranking, hysteresis on
// jitter, stale enemies, missing data, attack labels, escape movement and emergency placement requests. Also O-01:
// DefenseSystem's knockback vectors are reused instead of made every tick.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ThreatEntry } from "@core/mod/defense/threat/DefenceController";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const DETECTION = { defenceSystem: true, defenceThreatDetection: true, defencePrediction: true, defenceAttackPrediction: true };

/** A game with the given defence settings (the ids are registered by Package 4; until then they're added here). */
async function start(settings: Record<string, unknown> = DETECTION) {
    game = await startGame();
    const items = game.Menu.itemMap as Record<string, { status: unknown }>;
    for (const [id, status] of Object.entries(settings)) items[id] = { status };
    const { default: DefenceController } = await import("@core/mod/defense/threat/DefenceController");
    const { tickState } = await import("@core/TickState");
    return { game, DefenceController, tickState };
}

describe("Advanced Defence controller", () => {
    it("does nothing while defenceSystem is off (the default)", async () => {
        const { game, DefenceController } = await start({});
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1100, y: 1000, weaponIndex: 5 });
        game.setHealth(ME, 20);
        for (let i = 0; i < 4; i++) game.update();
        expect(DefenceController.getThreatLevel()).toBe(0);
        expect(DefenceController.getRankedThreats()).toHaveLength(0);
        expect(DefenceController.getState()).toBe(0);
        expect(DefenceController.escapeDir).toBeNull();
        expect(DefenceController.soldierPriority).toBe(false);
    });

    it("ranks a farther fast-closing enemy above a nearer idle one", async () => {
        const { game, DefenceController } = await start();
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1260, y: 1000, weaponIndex: 5 }); // near, standing still
        game.spawn({ sid: 3, x: 1000, y: 1390, weaponIndex: 5 }); // farther, running at us
        for (let t = 1; t <= 4; t++) game.update([{ sid: 3, y: 1390 - t * 25 }]);
        const ranked: readonly ThreatEntry[] = DefenceController.getRankedThreats();
        expect(ranked.map((e) => e.sid)).toEqual([3, 2]);
        expect(ranked[0]!.level).toBeGreaterThan(ranked[1]!.level);
        expect(ranked[0]!.player?.sid).toBe(3);
        expect(ranked[0]!.closingSpeed).toBeGreaterThan(20);
        expect(ranked[0]!.predictedY).toBeLessThan(ranked[0]!.player!.real_position.y);
    });

    it("does not flip-flop with ±10 px jitter at the edge of the detection range", async () => {
        const { game, DefenceController } = await start({ ...DETECTION, defenceRange: 400 });
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1400, y: 1000, weaponIndex: 5 });
        const states: number[] = [];
        for (let t = 0; t < 30; t++) {
            game.update([{ sid: 2, x: 1400 + (t % 2 ? 10 : -10) }]);
            states.push(DefenceController.getState());
        }
        let changes = 0;
        for (let i = 1; i < states.length; i++) if (states[i] !== states[i - 1]) changes++;
        expect(changes).toBeLessThanOrEqual(1);
        expect(Math.max(...states)).toBeLessThanOrEqual(1); // never above MONITORING
    });

    it("drops an enemy missing for 3 ticks and stays safe with no or broken enemy data", async () => {
        const { game, DefenceController, tickState } = await start();
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1200, y: 1000, weaponIndex: 5 });
        game.update();
        game.update();
        expect(DefenceController.tracker.get(2)).not.toBeNull();

        const all = tickState.enemyData.all;
        all.length = 0;
        for (let i = 0; i < 3; i++) {
            tickState.tick++;
            DefenceController.update();
        }
        expect(DefenceController.tracker.get(2)).toBeNull();
        expect(DefenceController.getRankedThreats()).toHaveLength(0);

        (all as unknown[]).push(undefined);
        tickState.tick++;
        expect(() => DefenceController.update()).not.toThrow();
    });

    it("is safe before we spawn and starts clean after a skipped tick (death / reconnect)", async () => {
        const { game, DefenceController, tickState } = await start();
        expect(() => DefenceController.update()).not.toThrow();
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1200, y: 1000, weaponIndex: 5 });
        game.update();
        game.update();
        expect(DefenceController.tracker.get(2)!.count).toBe(2);
        tickState.tick += 5;
        DefenceController.update();
        expect(DefenceController.tracker.get(2)!.count).toBe(1);
    });

    it("labels a facing, reloaded enemy in range as a predicted attack, and arrived damage as actual", async () => {
        const { game, DefenceController } = await start();
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1100, y: 1000, weaponIndex: 5, dir: Math.PI }); // facing us
        game.spawn({ sid: 3, x: 1000, y: 1100, weaponIndex: 5, dir: Math.PI / 2 }); // facing away
        for (let i = 0; i < 6; i++) game.update();
        const bySid = (sid: number) => DefenceController.getRankedThreats().find((e) => e.sid === sid)!;
        expect(bySid(2).attack).toBe("predicted");
        expect(bySid(3).attack).toBe("none");
        expect(DefenceController.lastAttack).toBe("predicted");

        game.setHealth(ME, 70);
        game.update();
        expect(DefenceController.lastAttack).toBe("actual");
    });

    it("escapes away from the top threat through MovementManager, around an enemy trap", async () => {
        const { LIST_ID_MAP } = await import("@constants/items");
        const { game, DefenceController } = await start({ ...DETECTION, defenceMovement: true, defenceHealthThreshold: 40 });
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 880, y: 1000, weaponIndex: 5 }); // west of us
        game.addObjects([{ sid: 700, x: 1060, y: 1000, itemId: LIST_ID_MAP.PIT_TRAP, owner: 2 }]); // east: straight "away"
        game.update();
        game.setHealth(ME, 30);
        game.update();
        const { default: MovementManager } = await import("@core/mod/defense/defense-modules/MovementManager");
        expect(DefenceController.getState()).toBe(5); // ESCAPING
        const dir = DefenceController.escapeDir!;
        expect(dir).not.toBeNull();
        expect(Math.cos(dir)).toBeLessThan(0.99); // not straight into the trap
        expect(Math.cos(dir)).toBeGreaterThanOrEqual(-1e-9); // never toward the enemy
        expect(MovementManager.getMoveDir(true)).toBe(dir);

        // Out of danger: after the 3-tick hysteresis the state leaves ESCAPING and the player's keys steer again.
        game.setHealth(ME, 100);
        for (let i = 0; i < 4; i++) game.update([{ sid: 2, x: 3000 }]);
        expect(DefenceController.getState()).not.toBe(5);
        expect(DefenceController.escapeDir).toBeNull();
        expect(MovementManager.getMoveDir(true)).toBe(game.Client.lastMoveDir);
    });

    it("requests one emergency placement per tick, only when toggled on, and is a no-op without Package 1", async () => {
        const { game, DefenceController, tickState } = await start({ ...DETECTION, defencePlacement: true, defenceEmergencySpikes: true });
        const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
        const request = vi.fn((..._args: unknown[]) => true);
        (PlacementSystem as unknown as { requestPriorityPlacement?: unknown }).requestPriorityPlacement = request;

        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1300, y: 1000, weaponIndex: 5 });
        game.update();
        expect(request).not.toHaveBeenCalled(); // not an emergency
        game.setHealth(ME, 30);
        game.update();
        expect(DefenceController.getState()).toBe(4); // EMERGENCY (no movement toggle: hold)
        expect(request).toHaveBeenCalledTimes(1);
        expect(request.mock.calls[0]![0]).toBe("spike");
        DefenceController.update(); // same tick again
        expect(request).toHaveBeenCalledTimes(1);
        game.update();
        expect(request).toHaveBeenCalledTimes(2);
        expect(DefenceController.soldierPriority).toBe(true);

        (game.Menu.itemMap as Record<string, { status: unknown }>).defencePlacement = { status: false };
        game.update();
        expect(request).toHaveBeenCalledTimes(2);

        (game.Menu.itemMap as Record<string, { status: unknown }>).defencePlacement = { status: true };
        delete (PlacementSystem as unknown as { requestPriorityPlacement?: unknown }).requestPriorityPlacement;
        tickState.tick++;
        expect(() => DefenceController.update()).not.toThrow();
    });

    it("falls back to a wall toward the threat when the spike is refused", async () => {
        const { game } = await start({ ...DETECTION, defencePlacement: true, defenceEmergencySpikes: true, defenceEmergencyWalls: true });
        const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
        const request = vi.fn((kind: unknown, ..._rest: unknown[]) => kind === "wall");
        (PlacementSystem as unknown as { requestPriorityPlacement?: unknown }).requestPriorityPlacement = request;
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1300, y: 1000, weaponIndex: 5 });
        game.update();
        game.setHealth(ME, 30);
        game.update();
        expect(request.mock.calls.map((c) => c[0])).toEqual(["spike", "wall"]);
        expect(request.mock.calls[1]![1]).toBeCloseTo(0); // east, toward the enemy
    });
});

describe("Priority (defencePriority)", () => {
    const PLACING = { ...DETECTION, defencePlacement: true, defenceEmergencySpikes: true, defenceEmergencyWalls: true };

    /** Low health (emergency) with an enemy out of reach to the east; `accept` decides which requests P1 accepts. */
    async function emergency(settings: Record<string, unknown>, accept: (kind: unknown) => boolean = () => false) {
        const { game, DefenceController } = await start({ ...PLACING, ...settings });
        if (!("defencePriority" in settings)) delete (game.Menu.itemMap as Record<string, unknown>).defencePriority;
        const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
        const request = vi.fn((kind: unknown, ..._rest: unknown[]) => accept(kind));
        (PlacementSystem as unknown as { requestPriorityPlacement?: unknown }).requestPriorityPlacement = request;
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1300, y: 1000, weaponIndex: 5 });
        game.update();
        game.setHealth(ME, 30);
        game.update();
        return { game, DefenceController, request, kinds: request.mock.calls.map((c) => c[0]) };
    }

    it("missing or unknown value = balanced: spike (P1 picks the spot) before wall, flags only in an emergency", async () => {
        const balanced = await emergency({ defencePriority: "balanced" });
        expect(balanced.kinds).toEqual(["spike", "wall"]);
        expect(balanced.request.mock.calls[0]![1]).toBeNull();
        for (const settings of [{}, { defencePriority: "somethingElse" }]) {
            const other = await emergency(settings);
            expect(other.request.mock.calls).toEqual(balanced.request.mock.calls);
            expect(other.DefenceController.getState()).toBe(balanced.DefenceController.getState());
            expect(other.DefenceController.soldierPriority).toBe(true);
            expect(other.DefenceController.healPriority).toBe(true);
        }
    });

    it("survival: walls before spikes, and no escape while healing can still save us", async () => {
        const survival = await emergency({ defencePriority: "survival" });
        expect(survival.kinds).toEqual(["wall", "spike"]);
        expect(survival.DefenceController.healPriority).toBe(true);
        expect(survival.DefenceController.soldierPriority).toBe(true);

        const run = await emergency({ defencePriority: "balanced", defenceMovement: true, autoHeal: true });
        expect(run.DefenceController.getState()).toBe(5); // ESCAPING
        const stay = await emergency({ defencePriority: "survival", defenceMovement: true, autoHeal: true });
        expect(stay.DefenceController.getState()).toBe(4); // EMERGENCY: eat, don't run
        expect(stay.DefenceController.escapeDir).toBeNull();
    });

    it("survival raises the hat/heal flags already while DEFENDING; balanced waits for an emergency", async () => {
        for (const priority of ["survival", "balanced"]) {
            const { game, DefenceController } = await start({ ...DETECTION, defencePriority: priority });
            game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
            game.spawn({ sid: 2, x: 1000, y: 1400, weaponIndex: 5 });
            let defendingTicks = 0;
            for (let t = 1; t <= 8; t++) {
                game.update([{ sid: 2, y: Math.max(1240, 1400 - t * 60) }]);
                if (DefenceController.getState() !== 3) continue; // DEFENDING
                defendingTicks++;
                expect(DefenceController.soldierPriority).toBe(priority === "survival");
                expect(DefenceController.healPriority).toBe(priority === "survival");
            }
            expect(defendingTicks).toBeGreaterThan(0);
            game.done();
        }
    });

    it("placement: spike toward the threat, then wall; move only when no block was accepted; heal flag by threshold", async () => {
        const refused = await emergency({ defencePriority: "placement", defenceMovement: true });
        expect(refused.kinds).toEqual(["spike", "wall"]);
        expect(refused.request.mock.calls[0]![1]).toBeCloseTo(0); // toward the enemy (east), not left to P1
        expect(refused.DefenceController.getState()).toBe(5);
        expect(refused.DefenceController.escapeDir).not.toBeNull(); // nothing placed: escape
        expect(refused.DefenceController.healPriority).toBe(true); // 30 <= threshold 40

        const blocked = await emergency({ defencePriority: "placement", defenceMovement: true }, (kind) => kind === "spike");
        expect(blocked.kinds).toEqual(["spike"]);
        expect(blocked.DefenceController.escapeDir).toBeNull(); // the block came first, no movement

        const above = await emergency({ defencePriority: "placement", defenceHealthThreshold: 20 });
        expect(above.DefenceController.healPriority).toBe(false); // 30 > 20
    });
});

describe("P1 threat source (PlacementAdapters)", () => {
    async function scene(defenceSystem: boolean) {
        const { game } = await start({ ...DETECTION, defenceSystem, defencePlacement: true });
        game.Menu.itemMap.autoPlaceRange.status = 400;
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1260, y: 1000, weaponIndex: 5 }); // nearest, standing still
        game.spawn({ sid: 3, x: 1000, y: 1390, weaponIndex: 5 }); // farther, running at us, still inside Range
        for (let t = 1; t <= 4; t++) game.update([{ sid: 3, y: 1390 - t * 25 }]);
        const { default: PlacementAdapters } = await import("@placing/utils/PlacementAdapters");
        return PlacementAdapters.getTopThreat(400 * 400)?.sid;
    }

    it("defenceSystem on: the top threat is the farther fast-closing enemy", async () => {
        expect(await scene(true)).toBe(3);
    });

    it("defenceSystem off: the nearest enemy, as before", async () => {
        expect(await scene(false)).toBe(2);
    });
});

describe("O-01: DefenseSystem allocations", () => {
    it("reuses knockback vectors instead of making 2 per enemy every tick", async () => {
        game = await startGame();
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1100, y: 1000, weaponIndex: 5 });
        game.setLoadout([5], [0, 3, 6, 10, 15]);
        const { default: DefenseSystem } = await import("@core/mod/defense/DefenseSystem");
        const seen = new Set<object>();
        let made = 0;
        for (let t = 0; t < 20; t++) {
            game.update();
            const lists = [DefenseSystem.knockbackVectors, ...DefenseSystem.delayedKnockbackVectorBuffers];
            for (const list of lists) for (const v of list) seen.add(v);
            made += 2;
        }
        expect(made).toBe(40);
        expect(seen.size).toBeLessThanOrEqual(10);
    });
});
