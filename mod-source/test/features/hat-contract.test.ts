// The "classic contract" of the Hat System (HatSystem.ts): which hat and which accessory it picks in each situation, in
// priority order. One test per row of the contract table, then overlaps (the higher row wins). The decision is checked
// directly, with every other input set to "nothing going on", so each test sees exactly one rule. Any change to what
// these tests expect is a change to the classic behaviour and needs the user's OK and a menu toggle (default classic).
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const IGNORE = -1;
// Hats
const SOLDIER = 6,
    BULL = 7,
    BOOSTER = 12,
    SPIKE_GEAR = 11,
    WINTER_CAP = 15,
    EMP = 22,
    BARBARIAN = 26,
    FLIPPER = 31,
    TANK = 40,
    TURRET = 53;
// Accessories
const MONKEY_TAIL = 11,
    ANGEL_WINGS = 13,
    BLOOD_WINGS = 18,
    SHADOW_WINGS = 19,
    CX_WINGS = 21;
// Weapons
const SWORD = 3,
    KATANA = 4,
    POLEARM = 5,
    DAGGERS = 7,
    STICK = 8;

const ENEMY = 2;

/** A game with us and one enemy far away, plus every module the Hat System reads, all set to "nothing going on". */
async function setup(options: { enable?: string[]; settings?: Record<string, unknown>; weapon?: number } = {}) {
    game = await startGame({ enable: options.enable, settings: options.settings });
    game.spawn({ sid: ME, x: 3000, y: 3000, weaponIndex: options.weapon ?? POLEARM });
    game.spawn({ sid: ENEMY, x: 12000, y: 12000, weaponIndex: SWORD });
    game.setLoadout([options.weapon ?? POLEARM], [0, 3, 6, 10, 15]);
    game.update();

    const { default: HatSystem } = await import("@core/mod/defense/defense-modules/HatSystem");
    const { default: DefenseSystem } = await import("@core/mod/defense/DefenseSystem");
    const { default: CombatController } = await import("@core/mod/combat/core/CombatController");
    const { default: AttackManager } = await import("@core/mod/combat/core/AttackManager");
    const { default: AutoBreaker } = await import("@core/mod/defense/modules/AutoBreaker");
    const { default: AutoPusher } = await import("@core/mod/combat/core/AutoPusher");
    const { default: WingsUtils } = await import("@core/mod/defense/utils/WingsUtils");
    const { tickState } = await import("@core/TickState");
    const { Client } = game;
    const player = Client.player;
    const enemy = (await import("@core/logic/players/PlayerManager")).default.get(ENEMY)!;

    const hs = HatSystem as unknown as {
        fetchBestHat(): number;
        fetchBestAccessory(hatId?: number): number;
        main(): void;
        needTick: number;
        sentHatPacket: boolean;
        stopMoveDuration: number;
    };
    const am = AttackManager as unknown as { _currentAttackAction: unknown };

    /** Every input to "nothing going on", us at (3000, 3000) moving, the enemy far away. */
    function neutral() {
        DefenseSystem.skinIndex = IGNORE;
        DefenseSystem.canPlaceOnMe = false;
        DefenseSystem.state.totalDamage = 0;
        DefenseSystem.state.spikeThreats = 0;
        DefenseSystem.state.sources.length = 0;
        am._currentAttackAction = undefined;
        AttackManager.oneTicker.tapMode = false;
        AttackManager.antiBuller.consider = false;
        CombatController.skinIndex = IGNORE;
        CombatController.mustBeSoldier = false;
        CombatController.currentMode = "none";
        AutoBreaker.allSpikesBuffer.length = 0;
        AutoPusher.theSpike = undefined;
        tickState.enemyData.nearest = null;
        tickState.enemyData.nearby.length = 0;
        tickState.enemyData.rangedInstaThreats = 0;
        tickState.activityList.length = 0;
        player.turretThreats = 0;
        player.trap = undefined;
        player.shameCount = 0;
        player.clowned = false;
        player.health = 100;
        player.tailIndex = 0;
        player.zIndex = 0;
        player.real_position.x = 3000;
        player.real_position.y = 3000;
        player.bullTick = tickState.tick + 1; // no bull tick due
        hs.needTick = 0;
        hs.stopMoveDuration = 0;
        hs.sentHatPacket = false;
        Client.lastMoveDir = 0;
        enemy.real_position.x = 12000;
        enemy.real_position.y = 12000;
        enemy.next_position.x = 12000;
        enemy.next_position.y = 12000;
        enemy.trap = undefined;
    }

    /** The enemy `dist` to our right, as the nearest enemy, holding `primary`. */
    function enemyAt(dist: number, primary = SWORD) {
        enemy.real_position.x = enemy.next_position.x = player.real_position.x + dist;
        enemy.real_position.y = enemy.next_position.y = player.real_position.y;
        enemy.weaponData.primary = primary;
        tickState.enemyData.nearest = enemy;
        tickState.enemyData.nearby.length = 0;
        tickState.enemyData.nearby.push(enemy);
    }

    /** An attack step wearing `id` (an accessory when `isAccessory`). */
    function attack(id: number, isAccessory = false, tickMode?: "to" | "away" | "stop", reason?: string) {
        am._currentAttackAction = { skinData: [id, isAccessory], tickMode, noAttack: true, wpnId: player.weapons[0], reason };
    }

    /** A bull tick is due this tick (we're shamed, and 9 ticks passed since the last health drain). */
    function bullTickDue() {
        player.shameCount = 1;
        player.bullTick = tickState.tick;
    }

    neutral();
    return {
        HatSystem: hs,
        DefenseSystem,
        CombatController,
        AttackManager,
        AutoBreaker,
        AutoPusher,
        WingsUtils,
        tickState,
        Client,
        player,
        enemy,
        neutral,
        enemyAt,
        attack,
        bullTickDue,
        hat: () => hs.fetchBestHat(),
        acc: (hatId?: number) => hs.fetchBestAccessory(hatId)
    };
}

describe("Hat System classic contract: hat", () => {
    it("1. wears what the Defense System forces (soldier or EMP), over everything", async () => {
        const g = await setup();
        g.DefenseSystem.skinIndex = SOLDIER;
        expect(g.hat()).toBe(SOLDIER);
        expect(g.tickState.activityList).toContain("forceSoldier");

        g.neutral();
        g.DefenseSystem.skinIndex = EMP;
        expect(g.hat()).toBe(EMP);
        expect(g.tickState.activityList).toContain("forceEMP");
    });

    it("2. wears the running attack's hat", async () => {
        const g = await setup();
        for (const id of [BULL, TURRET, TANK, BARBARIAN, SOLDIER]) {
            g.neutral();
            g.attack(id);
            expect(g.hat(), String(id)).toBe(id);
        }
    });

    it("2. an attack that only asks for an accessory leaves the hat to the rules below", async () => {
        const g = await setup();
        g.attack(SHADOW_WINGS, true);
        expect(g.hat()).toBe(BOOSTER);
    });

    it("3. in One Tick tap mode, wears the hat for the distance to the ideal spot", async () => {
        const g = await setup();
        for (const id of [BOOSTER, TANK, SOLDIER]) {
            g.neutral();
            g.AttackManager.oneTicker.tapMode = true;
            vi.spyOn(g.AttackManager.oneTicker, "getMoveHat").mockReturnValue(id as never);
            expect(g.hat(), String(id)).toBe(id);
        }
    });

    it("3. tap mode with no move hat falls through to the rules below", async () => {
        const g = await setup();
        g.AttackManager.oneTicker.tapMode = true;
        vi.spyOn(g.AttackManager.oneTicker, "getMoveHat").mockReturnValue(IGNORE as never);
        expect(g.hat()).toBe(BOOSTER);
    });

    describe("4. Combat Controller asks for a hat (breaking, grinding, spamming)", () => {
        it("4e. wears the hat it asked for", async () => {
            const g = await setup();
            for (const id of [TANK, SOLDIER, BULL]) {
                g.neutral();
                g.CombatController.skinIndex = id as never;
                expect(g.hat(), String(id)).toBe(id);
            }
        });

        it("4a. soldier when soldier is required or spikes threaten us (not when it asked for tank gear)", async () => {
            const g = await setup();
            g.CombatController.skinIndex = BULL as never;
            g.CombatController.mustBeSoldier = true;
            expect(g.hat()).toBe(SOLDIER);

            g.neutral();
            g.CombatController.skinIndex = BULL as never;
            g.DefenseSystem.state.spikeThreats = 1;
            expect(g.hat()).toBe(SOLDIER);

            g.neutral();
            g.CombatController.skinIndex = TANK as never;
            g.CombatController.mustBeSoldier = true;
            expect(g.hat()).toBe(TANK);
        });

        it("4b. EMP against a turret, or a ranged insta when there are no spikes to break", async () => {
            const g = await setup();
            g.CombatController.skinIndex = SOLDIER as never;
            g.player.turretThreats = 1;
            expect(g.hat()).toBe(EMP);

            g.neutral();
            g.CombatController.skinIndex = SOLDIER as never;
            g.tickState.enemyData.rangedInstaThreats = 1;
            expect(g.hat()).toBe(EMP);

            g.neutral();
            g.CombatController.skinIndex = SOLDIER as never;
            g.tickState.enemyData.rangedInstaThreats = 1;
            g.AutoBreaker.allSpikesBuffer.push({} as never);
            expect(g.hat()).toBe(SOLDIER);
        });

        it("4c. bull helmet when a bull tick is due", async () => {
            const g = await setup();
            g.CombatController.skinIndex = SOLDIER as never;
            g.bullTickDue();
            expect(g.hat()).toBe(BULL);
            expect(g.tickState.activityList).toContain("bullTick");
        });

        it("4d. spike gear for Anti Bull, unless breaking spikes", async () => {
            const g = await setup();
            const antiBull = () => {
                g.CombatController.skinIndex = SOLDIER as never;
                g.AttackManager.antiBuller.consider = true;
                g.player.tailIndex = CX_WINGS;
            };
            antiBull();
            expect(g.hat()).toBe(SPIKE_GEAR);

            g.neutral();
            antiBull();
            g.CombatController.currentMode = "autobreakspike";
            expect(g.hat()).toBe(SOLDIER);
        });
    });

    it("5. EMP against a ranged insta while standing still", async () => {
        const g = await setup();
        g.tickState.enemyData.rangedInstaThreats = 1;
        g.Client.lastMoveDir = null;
        expect(g.hat()).toBe(EMP);

        // Moving: no.
        g.neutral();
        g.tickState.enemyData.rangedInstaThreats = 1;
        expect(g.hat()).toBe(BOOSTER);
    });

    it("6. bull helmet when a bull tick is due", async () => {
        const g = await setup();
        g.bullTickDue();
        expect(g.hat()).toBe(BULL);
    });

    it("7. EMP against a turret", async () => {
        const g = await setup();
        g.player.turretThreats = 1;
        expect(g.hat()).toBe(EMP);
    });

    it("8. spike gear for Anti Bull (wearing Corrupt X Wings, nothing could be placed on us, no spike threat)", async () => {
        const g = await setup();
        g.AttackManager.antiBuller.consider = true;
        g.player.tailIndex = CX_WINGS;
        expect(g.hat()).toBe(SPIKE_GEAR);

        for (const block of [
            () => {
                g.DefenseSystem.canPlaceOnMe = true;
            },
            () => {
                g.DefenseSystem.state.spikeThreats = 1;
            },
            () => {
                g.player.tailIndex = SHADOW_WINGS;
            }
        ]) {
            g.neutral();
            g.AttackManager.antiBuller.consider = true;
            g.player.tailIndex = CX_WINGS;
            block();
            expect(g.hat()).not.toBe(SPIKE_GEAR);
        }
    });

    it("9. flipper hat in the river", async () => {
        const g = await setup();
        g.player.real_position.y = 7200;
        expect(g.hat()).toBe(FLIPPER);
    });

    describe("10. soldier helmet against a close enemy", () => {
        it("against most weapons within 200", async () => {
            const g = await setup();
            g.enemyAt(190, SWORD);
            expect(g.hat()).toBe(SOLDIER);

            g.neutral();
            g.enemyAt(210, SWORD);
            expect(g.hat()).toBe(BOOSTER);
        });

        it("EMP instead while standing still with a ranged insta threat", async () => {
            const g = await setup();
            g.enemyAt(150, SWORD);
            g.tickState.enemyData.rangedInstaThreats = 1;
            g.Client.lastMoveDir = null;
            // Rule 5 already gives EMP here; this is the same answer from rule 10.
            expect(g.hat()).toBe(EMP);
        });

        it("against a polearm only when its next swing can land (or something else threatens us)", async () => {
            const g = await setup();
            g.enemyAt(150, POLEARM);
            g.enemy.reloads[POLEARM] = 0;
            expect(g.hat()).toBe(BOOSTER);

            g.neutral();
            g.enemyAt(150, POLEARM);
            g.enemy.reloads[POLEARM] = 1;
            expect(g.hat()).toBe(SOLDIER);

            g.neutral();
            g.enemyAt(150, POLEARM);
            g.enemy.reloads[POLEARM] = 0;
            g.player.turretThreats = 0;
            g.DefenseSystem.canPlaceOnMe = true;
            expect(g.hat()).toBe(SOLDIER);
        });

        it("against a polearm still reloading: soldier anyway when trapped, spikes threaten, a ranged insta threatens, another kind of damage is coming, or several enemies are near", async () => {
            const g = await setup();
            const polearmReloading = () => {
                g.neutral();
                g.enemyAt(150, POLEARM);
                g.enemy.reloads[POLEARM] = 0;
            };

            polearmReloading();
            expect(g.hat()).toBe(BOOSTER);

            polearmReloading();
            (g.player as unknown as { trap: unknown }).trap = { active: true, health: 500 };
            expect(g.hat()).toBe(SOLDIER);

            polearmReloading();
            g.DefenseSystem.state.spikeThreats = 1;
            expect(g.hat()).toBe(SOLDIER);

            // While moving: rule 5 (EMP) only applies while standing still.
            polearmReloading();
            g.tickState.enemyData.rangedInstaThreats = 1;
            expect(g.hat()).toBe(SOLDIER);

            polearmReloading();
            g.DefenseSystem.state.sources.push("secondaryDamage" as never);
            expect(g.hat()).toBe(SOLDIER);

            polearmReloading();
            g.DefenseSystem.state.sources.push("primaryDamage" as never);
            expect(g.hat()).toBe(BOOSTER);

            polearmReloading();
            g.tickState.enemyData.nearby.push(g.enemy);
            expect(g.hat()).toBe(SOLDIER);
        });

        it("against daggers when we're trapped, even from beyond dagger range", async () => {
            const g = await setup();
            g.enemyAt(250, DAGGERS);
            (g.player as unknown as { trap: unknown }).trap = { active: true, health: 500 };
            expect(g.hat()).toBe(SOLDIER);
        });

        it("against a trapped dagger enemy only when one reloaded hit breaks its trap (great hammer counts too)", async () => {
            const g = await setup();
            const trappedDaggers = (trapHealth: number, secondary = 15) => {
                g.neutral();
                g.enemyAt(100, DAGGERS);
                g.enemy.weaponData.secondary = secondary;
                g.enemy.reloads[DAGGERS] = 1;
                g.enemy.reloads[10] = 1;
                (g.enemy as unknown as { trap: unknown }).trap = { active: true, health: trapHealth };
            };

            // Stuck: the daggers need more than one hit, so no soldier for its dagger threat.
            trappedDaggers(5000);
            expect(g.hat()).toBe(BOOSTER);

            // One dagger hit breaks it: the enemy can get out and reach us.
            trappedDaggers(10);
            expect(g.hat()).toBe(SOLDIER);

            // Not with that one hit still reloading.
            trappedDaggers(10);
            g.enemy.reloads[DAGGERS] = 0.5;
            expect(g.hat()).toBe(BOOSTER);

            // A great hammer that breaks it in one reloaded hit counts too (10 x 3.3 tank gear x 7.5 = 247.5 a hit).
            trappedDaggers(200, 10);
            g.enemy.reloads[DAGGERS] = 0.5;
            expect(g.hat()).toBe(SOLDIER);
        });

        it("a trap with exactly one great hammer hit of health: classic counts 2 hits (booster), Exact Break Hit Count 1 (soldier)", async () => {
            for (const exact of [false, true]) {
                const g = await setup({ settings: { exactBreakHits: exact } });
                g.enemyAt(100, DAGGERS);
                g.enemy.weaponData.secondary = 10;
                g.enemy.reloads[DAGGERS] = 0.5;
                g.enemy.reloads[10] = 1;
                (g.enemy as unknown as { trap: unknown }).trap = { active: true, health: 247.5 };
                expect(g.hat()).toBe(exact ? SOLDIER : BOOSTER);
                game!.done();
            }
        });

        it("against daggers from further away (dagger range x1.3), when they can reach us", async () => {
            const g = await setup();
            g.enemyAt(250, DAGGERS);
            expect(g.hat()).toBe(BOOSTER);

            g.neutral();
            g.enemyAt(100, DAGGERS);
            expect(g.hat()).toBe(SOLDIER);
        });
    });

    it("11. winter cap in the snow", async () => {
        const g = await setup();
        g.player.real_position.y = 1000;
        expect(g.hat()).toBe(WINTER_CAP);
    });

    it("12. booster hat while moving", async () => {
        const g = await setup();
        expect(g.hat()).toBe(BOOSTER);
    });

    it("13. after stopping: keeps the hat for 1 tick, then soldier helmet", async () => {
        const g = await setup();
        g.Client.lastMoveDir = null;
        expect(g.hat()).toBe(IGNORE);
        expect(g.hat()).toBe(SOLDIER);
        expect(g.hat()).toBe(SOLDIER);

        // Moving again restarts the count.
        g.Client.lastMoveDir = 0;
        expect(g.hat()).toBe(BOOSTER);
        g.Client.lastMoveDir = null;
        expect(g.hat()).toBe(IGNORE);
    });
});

describe("Hat System classic contract: accessory", () => {
    it("1. wears the accessory the running attack asks for", async () => {
        const g = await setup();
        g.attack(BLOOD_WINGS, true);
        expect(g.acc()).toBe(BLOOD_WINGS);
    });

    it("2. shadow wings during a One Tick step that moves (tick mode)", async () => {
        const g = await setup();
        g.attack(TURRET, false, "to");
        expect(g.acc()).toBe(SHADOW_WINGS);
    });

    it("3. shadow wings while push-striking an enemy within 125 (not with a stick; daggers only with the bull spam method)", async () => {
        const g = await setup();
        const push = (dist: number) => {
            g.AutoPusher.theSpike = { x: 0, y: 0, scale: 50 } as never;
            g.enemyAt(dist);
        };
        push(120);
        expect(g.acc()).toBe(SHADOW_WINGS);
        expect(g.tickState.activityList).toContain("forceStrikeWings");

        // Beyond 125 the push-strike rule stays out (row 5 still gives shadow wings near an enemy with a polearm).
        g.neutral();
        push(130);
        g.acc();
        expect(g.tickState.activityList).not.toContain("forceStrikeWings");
    });

    it("3. with daggers only when the push dagger method is bull spam (1)", async () => {
        for (const [method, expected] of [
            ["0", false],
            ["1", true]
        ] as const) {
            const g = await setup({ weapon: DAGGERS, settings: { "attackInPush:dagger_method": method } });
            g.AutoPusher.theSpike = { x: 0, y: 0, scale: 50 } as never;
            g.enemyAt(120);
            g.acc();
            expect(g.tickState.activityList.includes("forceStrikeWings"), method).toBe(expected);
            game!.done();
        }
    });

    it("3. not with a stick", async () => {
        const g = await setup({ weapon: STICK });
        g.AutoPusher.theSpike = { x: 0, y: 0, scale: 50 } as never;
        g.enemyAt(120);
        expect(g.acc()).toBe(MONKEY_TAIL);
    });

    it("4. blood wings for a melee hit on an enemy while hurt (Blood Wings Optimizations on)", async () => {
        const g = await setup({ enable: ["bloodWingsOptimizations"] });
        vi.spyOn(g.WingsUtils, "willHitPlayer").mockReturnValue(true);
        g.player.health = 80;
        expect(g.acc()).toBe(BLOOD_WINGS);
        expect(g.tickState.activityList).toContain("bloodWings");

        g.neutral();
        expect(g.acc()).toBe(MONKEY_TAIL); // full health
    });

    it("4. not when Blood Wings Optimizations is off", async () => {
        const g = await setup();
        vi.spyOn(g.WingsUtils, "willHitPlayer").mockReturnValue(true);
        g.player.health = 80;
        expect(g.acc()).toBe(MONKEY_TAIL);
    });

    it("5. enemy within 350 while holding an attack primary, not attacking: monkey tail, angel wings while hurt", async () => {
        for (const weapon of [SWORD, KATANA, POLEARM]) {
            const g = await setup({ weapon });
            g.enemyAt(340);
            expect(g.acc(), String(weapon)).toBe(MONKEY_TAIL);

            g.neutral();
            g.player.health = 80;
            g.enemyAt(340);
            expect(g.acc(), String(weapon)).toBe(ANGEL_WINGS);
            game!.done();
        }
    });

    it("5. not with a non-attack primary, or beyond 350", async () => {
        const g = await setup({ weapon: DAGGERS });
        g.enemyAt(300);
        expect(g.acc()).toBe(MONKEY_TAIL);

        const g2 = await setup();
        g2.enemyAt(360);
        expect(g2.acc()).toBe(MONKEY_TAIL);
    });

    it("5. corrupt X wings within 200 with Anti Bull on, against a katana or polearm", async () => {
        const g = await setup({ enable: ["antiBull"] });
        g.enemyAt(190, KATANA);
        expect(g.acc()).toBe(CX_WINGS);

        // Hysteresis: once within 200, CX stays until 230.
        g.neutral();
        g.enemyAt(210, KATANA);
        expect(g.acc()).toBe(CX_WINGS);
        g.neutral();
        g.enemyAt(240, KATANA);
        expect(g.acc()).toBe(MONKEY_TAIL);
        // Coming back from 240: 210 is not in range yet (enter at 200).
        g.neutral();
        g.enemyAt(210, KATANA);
        expect(g.acc()).toBe(MONKEY_TAIL);

        g.neutral();
        g.enemyAt(190, SWORD);
        expect(g.acc()).toBe(MONKEY_TAIL);
    });

    it("5. close range holds until 380 once entered at 350 (no wing flicker at the edge)", async () => {
        const g = await setup();
        g.enemyAt(400, KATANA);
        expect(g.acc()).toBe(MONKEY_TAIL);
        g.player.health = 80;
        g.enemyAt(340, KATANA);
        expect(g.acc()).toBe(ANGEL_WINGS);
        g.enemyAt(370, KATANA);
        expect(g.acc()).toBe(ANGEL_WINGS);
    });

    it("attack wings: blood only with 8+ health missing, else shadow", async () => {
        const g = await setup();
        g.enemyAt(150, KATANA);
        g.attack(BULL, false, undefined, "autoBullHit");
        g.player.health = 95;
        expect(g.acc()).toBe(SHADOW_WINGS);
        g.player.health = 92;
        expect(g.acc()).toBe(BLOOD_WINGS);
    });

    it("5. corrupt X wings against daggers only with a diamond polearm or better", async () => {
        const g = await setup({ enable: ["antiBull"] });
        g.enemyAt(150, DAGGERS);
        g.player.weaponData.primaryVariant = 1;
        expect(g.acc()).toBe(MONKEY_TAIL);

        g.neutral();
        g.enemyAt(150, DAGGERS);
        g.player.weaponData.primaryVariant = 2;
        expect(g.acc()).toBe(CX_WINGS);
    });

    it("6. angel wings while hurt with no enemy close (Angel Wings Regen on)", async () => {
        const g = await setup({ enable: ["angelWingsRegen"] });
        g.player.health = 80;
        expect(g.acc()).toBe(ANGEL_WINGS);

        g.neutral();
        g.player.health = 80;
        g.enemyAt(300, SWORD);
        expect(g.acc()).toBe(ANGEL_WINGS); // rule 5 now also picks Angel Wings while hurt
    });

    it("7. monkey tail otherwise", async () => {
        const g = await setup();
        expect(g.acc()).toBe(MONKEY_TAIL);
    });

    it("2b. bull tick pair: bull helmet on a bull tick wears blood wings (only when owned, only for a bull tick)", async () => {
        const g = await setup();
        g.player.tails[BLOOD_WINGS] = true;
        g.tickState.activityList.push("bullTick");
        expect(g.acc(BULL)).toBe(BLOOD_WINGS);

        g.neutral();
        expect(g.acc(BULL), "bull helmet without a bull tick").toBe(MONKEY_TAIL);

        g.neutral();
        g.tickState.activityList.push("bullTick");
        delete g.player.tails[BLOOD_WINGS];
        expect(g.acc(BULL), "blood wings not owned").toBe(MONKEY_TAIL);
    });
});

describe("WingsUtils.willHitPlayer (when Blood Wings would heal)", () => {
    /** We swing `weapon` at the nearest enemy 100 to our right, reloaded unless `reload` says otherwise. */
    async function swingAt(weapon: number, reload = 1, enemyDist = 100) {
        const g = await setup();
        g.enemyAt(enemyDist, SWORD);
        g.tickState.enemyData.angle = 0;
        (g.AttackManager as unknown as { _currentAttackAction: unknown })._currentAttackAction = {
            skinData: [0, false],
            noAttack: false,
            wpnId: weapon,
            aimType: "nearest"
        };
        g.player.reloads[weapon] = reload;
        return g.WingsUtils.willHitPlayer();
    }

    it("is true for a reloaded melee swing that reaches an enemy in the arc", async () => {
        expect(await swingAt(POLEARM)).toBe(true);
    });

    it("never counts a projectile weapon (1.8.2 heals only on melee hits)", async () => {
        expect(await swingAt(15)).toBe(false);
    });

    it("not while the weapon is still reloading", async () => {
        expect(await swingAt(POLEARM, 0.5)).toBe(false);
    });

    it("not when the enemy is out of reach", async () => {
        expect(await swingAt(POLEARM, 1, 600)).toBe(false);
    });
});

describe("Hat System classic contract: overlaps (the higher rule wins)", () => {
    it("forced defense hat beats an attack, a bull tick, a turret and the river", async () => {
        const g = await setup();
        g.DefenseSystem.skinIndex = SOLDIER;
        g.attack(BULL);
        g.bullTickDue();
        g.player.turretThreats = 1;
        g.player.real_position.y = 7200;
        expect(g.hat()).toBe(SOLDIER);
    });

    it("an attack's hat beats a bull tick, tap mode and Combat Controller", async () => {
        const g = await setup();
        g.attack(TURRET);
        g.bullTickDue();
        g.AttackManager.oneTicker.tapMode = true;
        vi.spyOn(g.AttackManager.oneTicker, "getMoveHat").mockReturnValue(TANK as never);
        g.CombatController.skinIndex = TANK as never;
        expect(g.hat()).toBe(TURRET);
    });

    it("a bull tick beats EMP against a turret, the river and a close enemy", async () => {
        const g = await setup();
        g.bullTickDue();
        g.player.turretThreats = 1;
        g.player.real_position.y = 7200;
        g.enemyAt(150);
        expect(g.hat()).toBe(BULL);
    });

    it("the river beats soldier against a close enemy (classic behaviour)", async () => {
        const g = await setup();
        g.player.real_position.y = 7200;
        g.enemyAt(150, SWORD);
        expect(g.hat()).toBe(FLIPPER);
    });

    it("soldier against a close enemy beats the snow", async () => {
        const g = await setup();
        g.player.real_position.y = 1000;
        g.enemyAt(150, SWORD);
        expect(g.hat()).toBe(SOLDIER);
    });

    it("standing insta kills wear blood wings while hurt, else shadow; One Tick always shadow; EMP wears monkey tail", async () => {
        const g = await setup({ enable: ["antiBull", "bloodWingsOptimizations"] });
        for (const reason of ["autoInstaKill", "ATOS", "pushInstaKill", "appleInsta", "oneTick"]) {
            for (const health of [100, 80]) {
                g.attack(BULL, false, undefined, reason);
                g.enemyAt(150, KATANA);
                g.player.health = health;
                const want = reason !== "oneTick" && health < 100 ? BLOOD_WINGS : SHADOW_WINGS;
                expect(g.acc(), `${reason} at ${health}`).toBe(want);
                g.neutral();
            }
        }
        g.player.health = 100;
        g.player.turretThreats = 1;
        g.enemyAt(150, KATANA);
        expect(g.hat()).toBe(EMP);
        expect(g.acc(EMP)).toBe(MONKEY_TAIL);
    });

    it("attack wings: blood while hurt else shadow; knockbacks CX; dagger strikes shadow", async () => {
        const g = await setup();
        g.enemyAt(150, KATANA);
        g.attack(BULL, false, undefined, "autoBullHit");
        expect(g.acc()).toBe(SHADOW_WINGS);
        g.player.health = 80;
        expect(g.acc()).toBe(BLOOD_WINGS);

        for (const [reason, wings] of [
            ["turretKB", CX_WINGS],
            ["turretAPAssist", CX_WINGS],
            ["barbKB", CX_WINGS],
            ["daggerSpikeHit", SHADOW_WINGS]
        ] as const) {
            g.attack(BULL, false, undefined, reason);
            expect(g.acc(), reason).toBe(wings);
        }
    });

    it("tick-mode shadow wings beat blood wings, push-strike and corrupt X wings", async () => {
        const g = await setup({ enable: ["antiBull", "bloodWingsOptimizations"] });
        vi.spyOn(g.WingsUtils, "willHitPlayer").mockReturnValue(true);
        g.player.health = 80;
        g.attack(BULL, false, "to");
        g.enemyAt(150, KATANA);
        expect(g.acc()).toBe(SHADOW_WINGS);
    });

    it("blood wings beat corrupt X wings and shadow wings near an enemy", async () => {
        const g = await setup({ enable: ["antiBull", "bloodWingsOptimizations"] });
        vi.spyOn(g.WingsUtils, "willHitPlayer").mockReturnValue(true);
        g.player.health = 80;
        g.enemyAt(150, KATANA);
        expect(g.acc()).toBe(BLOOD_WINGS);
    });
});
