// Feature #23, Graders (Grader, SpikeGrader, TrapGrader): score each candidate spot from the Angle Finder against each
// nearby enemy. Spikes: near enemy traps, facing the enemy, next to the enemy's trap (for Auto Push), and a physics
// simulation of the spike's hit (knockback into other spikes, kills, pit traps). Traps: facing the enemy, enemy not
// trapped yet, enemy close or able to place there. Spots we placed at recently, or that would block our movement, lose.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

/** Us at (1000, 1000), the enemy 120 to our right (or `enemyX`). */
async function setUp(enemyX = 1120) {
    game = await startGame();
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    game.spawn({ sid: 2, x: enemyX, y: 1000 });
    game.setLoadout([5, 10], [0, 3, 6, 10, 15]);
    game.update();
    game.update();

    const { default: Angle } = await import("@placing/Angle");
    const { default: AngleGrader } = await import("@placing/AngleGrader");
    const { default: ModManager } = await import("@core/ModManager");
    const { LIST_ID_MAP, default: items } = await import("@constants/items");
    const graders = AngleGrader as unknown as { spikeGrader: Grader; trapGrader: Grader };
    const enemy = ModManager.enemyData.nearest!;

    /** A spot `distance` from us at `angle`, graded against the enemy. */
    function grade(id: number, angle: number, setUp?: (spot: InstanceType<typeof Angle>) => void) {
        const offset = 35 + items.list[id].scale;
        const spot = new Angle(1000 + Math.cos(angle) * offset, 1000 + Math.sin(angle) * offset, items.list[id].scale, angle, id);
        setUp?.(spot);
        const grader = spot.isTrap ? graders.trapGrader : graders.spikeGrader;
        grader.prepare(spot, [enemy], false);
        grader.grade(spot, enemy);
        return { spot, grader };
    }

    return { grade, graders, enemy, LIST_ID_MAP };
}

interface Grader {
    prepare(spot: unknown, enemies: unknown[], allowPreplace: boolean): void;
    grade(spot: unknown, enemy: unknown): void;
    internalCache: { canAbuse: boolean };
}

describe("Graders", () => {
    it("prefer spots facing the enemy", async () => {
        const { grade, LIST_ID_MAP } = await setUp();
        expect(grade(LIST_ID_MAP.PIT_TRAP, 0).spot.grade).toBeGreaterThan(grade(LIST_ID_MAP.PIT_TRAP, Math.PI).spot.grade);
        expect(grade(LIST_ID_MAP.SPIKES, 0).spot.grade).toBeGreaterThan(grade(LIST_ID_MAP.SPIKES, Math.PI).spot.grade);
    });

    it("rule out a spot we placed at in the last 18 ticks", async () => {
        const { grade, LIST_ID_MAP } = await setUp();
        const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
        const { default: ModManager } = await import("@core/ModManager");
        PlacementSystem.usedAngles[0].angle = 0.05;
        PlacementSystem.usedAngles[0].tick = ModManager.tick;
        PlacementSystem.usedAnglesCount = 1;
        expect(grade(LIST_ID_MAP.PIT_TRAP, 0).spot.dontUse).toBe(true);
        expect(grade(LIST_ID_MAP.PIT_TRAP, 1).spot.dontUse).toBe(false);
        PlacementSystem.usedAnglesCount = 0;
    });

    it("give traps within the enemy's place reach a bonus: +1, or +.5 when the enemy can't place there (P14)", async () => {
        // The trap spot is about 35 from the enemy, well inside its place reach. TrapGrader used to compare the
        // squared distance with the plain reach, so the bonus never applied (both grades came out equal).
        const { grade, enemy, LIST_ID_MAP } = await setUp();
        const { spot, grader } = grade(LIST_ID_MAP.PIT_TRAP, 0);
        const regrade = (canAbuse: boolean) => {
            spot.grade = 0;
            grader.internalCache.canAbuse = canAbuse;
            grader.grade(spot, enemy);
            return spot.grade;
        };
        expect(regrade(true) - regrade(false)).toBeCloseTo(0.5);
    });

    it("count the spike-tick hit's damage in the spike simulation (P15)", async () => {
        // Enemy close enough for the spike to hit it.
        const { grade, LIST_ID_MAP } = await setUp(1100);
        const { default: MovementPhysicsSimulator } = await import("@core/mod/simulation/MovementPhysicsSimulator");
        const damageSkipped: boolean[] = [];
        const simulate = MovementPhysicsSimulator.simulate.bind(MovementPhysicsSimulator);
        vi.spyOn(MovementPhysicsSimulator, "simulate").mockImplementation((state, actions, ...rest) => {
            const damage = actions[0]?.[1];
            if (damage?.type === "damage") damageSkipped.push(!!damage.dontUse);
            return simulate(state, actions, ...rest);
        });
        grade(LIST_ID_MAP.SPIKES, 0, (spot) => {
            spot.spikeTick = true;
        });
        expect(damageSkipped.length).toBeGreaterThan(0);
        // The hit's damage step used to stay switched off.
        expect(damageSkipped.some(Boolean)).toBe(false);
    });
});

describe("Spike Grader: more cases (B6)", () => {
    /** A spike spot straight at the enemy (100 to our right, inside the spike's hit range), with optional extras. */
    async function spike(
        opts: {
            objects?: { sid: number; x: number; y: number; itemId: keyof typeof import("@constants/items").LIST_ID_MAP; owner?: number }[];
            moveDir?: number | null;
            order?: number[];
            fakeTick?: boolean;
            spikeTick?: boolean;
            clowned?: boolean;
            weapons?: number[];
        } = {}
    ) {
        const { LIST_ID_MAP, default: items } = await import("@constants/items");
        game = await startGame();
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: (opts.weapons ?? [5, 10])[0] });
        game.spawn({ sid: 2, x: 1100, y: 1000 });
        game.setLoadout(opts.weapons ?? [5, 10], [0, 3, 6, 10, 15]);
        game.addObjects(
            (opts.objects ?? []).map((o) => ({ sid: o.sid, x: o.x, y: o.y, itemId: LIST_ID_MAP[o.itemId], owner: o.owner ?? ME }))
        );
        game.update([], opts.order);
        game.update(opts.clowned ? [{ sid: 2, skinIndex: 45 }] : [], opts.order);

        const { default: Angle } = await import("@placing/Angle");
        const { default: AngleGrader } = await import("@placing/AngleGrader");
        const { default: ModManager } = await import("@core/ModManager");
        const { default: PlayerStateManager } = await import("@core/logic/players/core/PlayerStateManager");
        const { default: MovementPhysicsSimulator } = await import("@core/mod/simulation/MovementPhysicsSimulator");
        const grader = (AngleGrader as unknown as { spikeGrader: Grader }).spikeGrader;
        const enemy = ModManager.enemyData.nearest!;
        game.Client.lastMoveDir = opts.moveDir ?? null;
        if (opts.fakeTick) PlayerStateManager.placementMap.clear();

        const kb: { same: boolean; next: boolean; damage: boolean }[] = [];
        const simulate = MovementPhysicsSimulator.simulate.bind(MovementPhysicsSimulator);
        vi.spyOn(MovementPhysicsSimulator, "simulate").mockImplementation((state, actions, ...rest) => {
            const first = actions[0] as { dontUse?: boolean }[];
            const second = actions[1] as { dontUse?: boolean }[] | undefined;
            if (first?.[1] && first[2])
                kb.push({ damage: !first[1].dontUse, same: !first[2].dontUse, next: !!second && !second[0].dontUse });
            return simulate(state, actions, ...rest);
        });

        const scale = items.list[LIST_ID_MAP.SPIKES].scale;
        const spot = new Angle(1000 + 35 + scale, 1000, scale, 0, LIST_ID_MAP.SPIKES);
        spot.spikeTick = !!opts.spikeTick;
        grader.prepare(spot, [enemy], false);
        grader.grade(spot, enemy);
        return { spot, kb, enemy };
    }

    it("marks down a spot our own next step would run into", async () => {
        const still = (await spike()).spot.grade;
        game!.done();
        const walking = (await spike({ moveDir: 0 })).spot.grade;
        expect(still - walking).toBeCloseTo(2.5, 5);
    });

    it("times a spike tick's knockback by the update order", async () => {
        const first = (await spike({ spikeTick: true, order: [ME, 2] })).kb[0];
        expect(first).toEqual({ damage: true, same: true, next: false });
        game!.done();
        const second = (await spike({ spikeTick: true, order: [2, ME] })).kb[0];
        expect(second).toEqual({ damage: true, same: false, next: true });
    });

    it("leaves the spike tick's hit out on a fake tick (unknown update order)", async () => {
        const { kb } = await spike({ spikeTick: true, fakeTick: true });
        expect(kb[0]).toEqual({ damage: false, same: false, next: false });
    });

    it("rates a spike that knocks the enemy into our pit trap higher", async () => {
        const alone = (await spike()).spot.grade;
        game!.done();
        const intoTrap = (await spike({ objects: [{ sid: 801, x: 1170, y: 1000, itemId: "PIT_TRAP" }] })).spot.grade;
        expect(intoTrap).toBeGreaterThan(alone);
    });

    it("never uses a spike that would knock the enemy onto a teleporter", async () => {
        const { spot } = await spike({ objects: [{ sid: 802, x: 1160, y: 1000, itemId: "TELEPORTER" }] });
        expect(spot.dontUse).toBe(true);
    });

    it("counts a pit spike on a trapped enemy, without spike tick or Apple Insta", async () => {
        const { spot, enemy } = await spike({ spikeTick: true, objects: [{ sid: 803, x: 1100, y: 1000, itemId: "PIT_TRAP" }] });
        expect(enemy.trap).toBeTruthy();
        expect(spot.pitSpike.has(2)).toBe(true);
        expect(spot.spikeTick).toBe(false);
        expect(spot.appleInsta).toBe(false);
    });

    it("gives a little extra against a shamed enemy", async () => {
        const normal = (await spike()).spot.grade;
        game!.done();
        const shamed = (await spike({ clowned: true })).spot.grade;
        expect(shamed - normal).toBeCloseTo(0.25, 5);
    });

    it("drops spike-tick plans when our primary can't make them count", async () => {
        // Tool hammer + great hammer: no attack primary, and nothing important about this spot.
        const { spot } = await spike({ spikeTick: true, weapons: [0, 10] });
        expect(spot.spikeTick).toBe(false);
    });
});

describe("Spike Grader: how each simulated outcome changes the grade", () => {
    // The physics step is replaced by a fixed outcome, so each rule is checked on its own: the grade with the outcome
    // minus the grade with nothing happening. Us at (1000, 1000) with polearm (an attack primary), enemy 100 right.
    interface Outcome {
        teleported?: boolean;
        pitTrapped?: boolean;
        oneTicked?: boolean;
        totalDamage?: number;
        spikesHit?: number;
        trapped?: boolean;
        trap?: { sid: number; x: number; y: number };
    }

    async function gradeWith(
        outcome: Outcome,
        opts: { spikeTick?: boolean; ourSpikeAt?: { x: number; y: number }; weTrapped?: boolean } = {}
    ) {
        const { LIST_ID_MAP, default: items } = await import("@constants/items");
        game = await startGame();
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1100, y: 1000 });
        game.setLoadout([5, 10], [0, 3, 6, 10, 15]);
        if (opts.ourSpikeAt)
            game.addObjects([{ sid: 901, x: opts.ourSpikeAt.x, y: opts.ourSpikeAt.y, itemId: LIST_ID_MAP.SPIKES, owner: ME }]);
        game.update();
        game.update();

        const { default: Angle } = await import("@placing/Angle");
        const { default: AngleGrader } = await import("@placing/AngleGrader");
        const { default: ModManager } = await import("@core/ModManager");
        const { default: MovementPhysicsSimulator } = await import("@core/mod/simulation/MovementPhysicsSimulator");
        const grader = (AngleGrader as unknown as { spikeGrader: Grader }).spikeGrader;
        const enemy = ModManager.enemyData.nearest!;
        if (opts.weTrapped) (game.Client.player as unknown as { trap: unknown }).trap = { active: true, willBreak: false };

        vi.spyOn(MovementPhysicsSimulator, "simulate").mockImplementation(
            () =>
                ({
                    spikesHit: 0,
                    gameObjectsHit: new Set<number>(),
                    oneTicked: false,
                    pos: { x: 0, y: 0 },
                    trapped: false,
                    trap: undefined,
                    pitTrapped: false,
                    teleported: false,
                    totalDamage: 0,
                    ...outcome
                }) as ReturnType<typeof MovementPhysicsSimulator.simulate>
        );

        const scale = items.list[LIST_ID_MAP.SPIKES].scale;
        const spot = new Angle(1000 + 35 + scale, 1000, scale, 0, LIST_ID_MAP.SPIKES);
        spot.spikeTick = !!opts.spikeTick;
        grader.prepare(spot, [enemy], false);
        grader.grade(spot, enemy);
        return spot;
    }

    async function delta(outcome: Outcome, opts: Parameters<typeof gradeWith>[1] = {}) {
        const none = (await gradeWith({}, opts)).grade;
        game!.done();
        const spot = await gradeWith(outcome, opts);
        return { delta: spot.grade - none, spot };
    }

    it("never uses a spot that teleports the enemy", async () => {
        expect((await gradeWith({ teleported: true })).dontUse).toBe(true);
    });

    it("+3 and a kill for a pit trap or one-tick; +2.5 more with a spike tick", async () => {
        const pit = await delta({ pitTrapped: true });
        expect(pit.delta).toBeCloseTo(3, 5);
        expect(pit.spot.kill.has(2)).toBe(true);
        game!.done();
        expect((await delta({ oneTicked: true })).delta).toBeCloseTo(3, 5);
        game!.done();
        expect((await delta({ pitTrapped: true }, { spikeTick: true })).delta).toBeCloseTo(5.5, 5);
    });

    it("+.25 only for more than 133 damage", async () => {
        expect((await delta({ totalDamage: 133 })).delta).toBeCloseTo(0, 5);
        game!.done();
        expect((await delta({ totalDamage: 134 })).delta).toBeCloseTo(0.25, 5);
    });

    it("+.5 per extra spike hit; from 3 spikes another +.5, a kill, and +2 with a spike tick", async () => {
        expect((await delta({ spikesHit: 1 })).delta).toBeCloseTo(0, 5);
        game!.done();
        expect((await delta({ spikesHit: 2 })).delta).toBeCloseTo(0.5, 5);
        game!.done();
        const three = await delta({ spikesHit: 3 });
        expect(three.delta).toBeCloseTo(1.5, 5);
        expect(three.spot.kill.has(2)).toBe(true);
        game!.done();
        expect((await delta({ spikesHit: 3 }, { spikeTick: true })).delta).toBeCloseTo(3.5, 5);
    });

    it("knocking a free enemy into a trap: +1.5, then +.5 while we're free or -1 while we're stuck", async () => {
        const trap = { sid: 999, x: 5000, y: 5000 };
        expect((await delta({ trapped: true, trap })).delta).toBeCloseTo(2, 5);
        game!.done();
        expect((await delta({ trapped: true, trap }, { weTrapped: true })).delta).toBeCloseTo(0.5, 5);
    });

    it("+.5 more when one of our sturdy spikes stands next to that trap", async () => {
        const near = (await gradeWith({ trapped: true, trap: { sid: 999, x: 1210, y: 1000 } }, { ourSpikeAt: { x: 1250, y: 1000 } })).grade;
        game!.done();
        const far = (await gradeWith({ trapped: true, trap: { sid: 999, x: 5000, y: 5000 } }, { ourSpikeAt: { x: 1250, y: 1000 } })).grade;
        expect(near - far).toBeCloseTo(0.5, 5);
    });
});

describe("Spike Grader: our own next step in the snow and the water", () => {
    /**
     * We walk right. A spike spot on the circle around us (35 + its size away) is marked down when our next step would
     * end inside it. The spot's angle is chosen so that the step at plain-ground speed ends just outside it and the
     * slower step at the real snow / water speed just inside: only the second counts it.
     */
    async function markedDown(y: number, zIndex = 0, stepToUse?: (plain: number, real: number) => number) {
        game = await startGame();
        game.spawn({ sid: ME, x: 3000, y, weaponIndex: 5, zIndex });
        game.spawn({ sid: 2, x: 3300, y, weaponIndex: 5 });
        game.setLoadout([5, 10], [0, 3, 6, 10, 15]);
        game.update([{ sid: ME, zIndex }]);
        game.update([{ sid: ME, zIndex }]);

        const { default: Angle } = await import("@placing/Angle");
        const { default: AngleGrader } = await import("@placing/AngleGrader");
        const { default: ModManager } = await import("@core/ModManager");
        const { default: MovementManager } = await import("@core/mod/defense/defense-modules/MovementManager");
        const { LIST_ID_MAP, default: items } = await import("@constants/items");
        const grader = (AngleGrader as unknown as { spikeGrader: Grader }).spikeGrader;
        const enemy = ModManager.enemyData.nearest!;
        const player = game.Client.player;

        const plain = MovementManager.project(player, 0).x - 3000;
        const real = MovementManager.project(player, 0, false, undefined, true).x - 3000;
        const scale = items.list[LIST_ID_MAP.SPIKES].scale;
        const r = 35 + scale;
        // A step of p along x ends inside the spot at angle t when p < 2r cos(t); pick cos(t) between the two steps.
        const angle = Math.acos((stepToUse ? stepToUse(plain, real) : (plain + real) / 2) / (2 * r));

        const gradeWith = (moveDir: number | null) => {
            game!.Client.lastMoveDir = moveDir;
            const spot = new Angle(3000 + Math.cos(angle) * r, y + Math.sin(angle) * r, scale, angle, LIST_ID_MAP.SPIKES);
            grader.prepare(spot, [enemy], false);
            grader.grade(spot, enemy);
            return spot.grade;
        };
        return { penalty: gradeWith(null) - gradeWith(0), plain, real };
    }

    it("in the snow, uses the slower snow speed", async () => {
        const { penalty, plain, real } = await markedDown(1000);
        expect(real).toBeLessThan(plain);
        expect(penalty).toBeCloseTo(2.5, 5);
    });

    it("on plain ground, nothing changes: a spot our step reaches is marked down, one it misses isn't", async () => {
        const reached = await markedDown(4000, 0, (plain) => plain * 1.1);
        expect(reached.real).toBeCloseTo(reached.plain, 5);
        expect(reached.penalty).toBeCloseTo(2.5, 5);
        game!.done();
        const missed = await markedDown(4000, 0, (plain) => plain * 0.9);
        expect(missed.penalty).toBeCloseTo(0, 5);
    });

    it("in the river, uses the water speed; on a platform over it, plain-ground speed", async () => {
        const water = await markedDown(7200);
        expect(water.real).not.toBeCloseTo(water.plain, 1);
        game!.done();
        const platform = await markedDown(7200, 1);
        expect(platform.real).toBeCloseTo(platform.plain, 5);
    });
});

describe("Graders: Aim At Next Position (off by default)", () => {
    // The enemy is 120 to our right and moving straight down: next tick it is 60 lower (next_position).
    async function scores(on: boolean) {
        const { grade, enemy, LIST_ID_MAP } = await setUp();
        const { default: Menu } = await import("@menu/Menu");
        if (on) Menu.setValue("placeAtNextPosition", true);
        enemy.next_position.x = enemy.real_position.x;
        enemy.next_position.y = enemy.real_position.y + 60;
        // Recompute once per call, as AngleFinder.compute does before grading.
        const { default: Grader } = await import("@placing/grader-modules/Grader");
        Grader.aimAtNextPosition = Menu.getValue("placeAtNextPosition") === true;
        const toward = Math.atan2(60, 120); // where the enemy will be
        return {
            now: grade(LIST_ID_MAP.PIT_TRAP, 0).spot.grade,
            next: grade(LIST_ID_MAP.PIT_TRAP, toward).spot.grade
        };
    }

    it("off: a trap facing where the enemy is now scores higher", async () => {
        const s = await scores(false);
        expect(s.now).toBeGreaterThan(s.next);
    });

    it("on: a trap facing where the enemy will be next tick scores higher", async () => {
        const s = await scores(true);
        expect(s.next).toBeGreaterThan(s.now);
    });
});
