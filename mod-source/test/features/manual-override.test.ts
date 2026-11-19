// Manual weapon override: a digit-key weapon pick pauses Falcon's automatic weapon switching (attack actions, Object
// Breaker, reload checks, restores, Always Pick Best Weapon) until the "manualOverride:resume" setting lets it resume.
// Auto Break while trapped, Tank attacking, Bull Spam and Auto Grind still switch.
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const POLEARM = 5;
const MUSKET = 15;

/** A key press through Hook.ts (digit keys pick weapons by hotbar slot). */
function key(code: string, keyCode = 0) {
    const event = new KeyboardEvent("keydown", { code, key: code });
    Object.defineProperty(event, "keyCode", { value: keyCode });
    document.dispatchEvent(event);
}

const controller = async () => (await import("@core/mod/combat/core/CombatController")).default;

/** Polearm + musket, holding the polearm, an enemy far away, "Always Pick Best Weapon" on. */
async function setup(settings: Record<string, unknown> = {}, enable: string[] = []) {
    game = await startGame({ enable: ["selectBestWeapon", ...enable], settings });
    await import("@ui/Hook");
    const g = game;
    g.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: POLEARM });
    g.spawn({ sid: 2, x: 3000, y: 3000 });
    g.setLoadout([POLEARM, MUSKET], [0, 3, 6, 15]);
    g.Client.weaponIndex = POLEARM;
    // The server echoes the weapon we picked.
    const tick = () => g.update([{ sid: ME, weaponIndex: g.Client.weaponIndex }]);
    tick();
    return { g, tick };
}

/** Weapon packets ("z" with true) sent since index `start`, grouped per tick. */
function weaponPackets(g: Game, start: number) {
    const perTick = new Map<number, number[]>();
    for (const p of g.sent.slice(start)) {
        if (p.type !== "z" || p.args[1] !== true) continue;
        perTick.set(p.tick, [...(perTick.get(p.tick) ?? []), p.args[0] as number]);
    }
    return perTick;
}

function expectOnePerTick(perTick: Map<number, number[]>) {
    for (const ids of perTick.values()) expect(ids.length).toBeLessThanOrEqual(1);
}

/** Picks the musket with digit 2, then runs `ticks` ticks; returns the automatic weapon switches after the pick. */
async function pickMusket(g: Game, tick: () => void, ticks = 10) {
    key("Digit2", 50);
    const start = g.sent.length;
    for (let i = 0; i < ticks; i++) tick();
    const perTick = weaponPackets(g, start);
    expectOnePerTick(perTick);
    return [...perTick.values()].flat();
}

describe("Manual weapon override", () => {
    it("without a hand pick, Always Pick Best Weapon still switches back to the primary (unchanged)", async () => {
        const { g, tick } = await setup();
        g.Client.weaponIndex = MUSKET; // as if something else had switched
        const start = g.sent.length;
        tick();
        expect(weaponPackets(g, start).get(g.tick)).toEqual([POLEARM]);
    });

    it("a digit pick of the secondary is kept: no switch back on the following ticks", async () => {
        const { g, tick } = await setup();
        const switches = await pickMusket(g, tick);
        expect(switches).toEqual([]);
        expect(g.Client.weaponIndex).toBe(MUSKET);
        expect((await controller()).isManualOverride()).toBe(true);
    });

    it("an attack action that needs another weapon is dropped while the override stands", async () => {
        const { g, tick } = await setup();
        const { default: AttackManager } = await import("@core/mod/combat/core/AttackManager");
        const { default: AttackQueuePool } = await import("@core/mod/combat/core/AttackQueuePool");
        const queue = AttackQueuePool.createAttackQueue();
        queue.sequence[0].wpnId = POLEARM;
        queue.sequence[0].reason = "test combo";
        queue.sequence[0].dontUse = false;
        queue.sequence[1].dontUse = true;
        AttackManager.modules = [
            {
                init() {},
                update() {},
                run() {
                    AttackManager.addAttackQueue(queue);
                }
            }
        ] as unknown as typeof AttackManager.modules;

        key("Digit2", 50);
        const start = g.sent.length;
        for (let i = 0; i < 5; i++) tick();
        const perTick = weaponPackets(g, start);
        expectOnePerTick(perTick);
        expect([...perTick.values()].flat()).toEqual([]);
        expect(g.sent.slice(start).some((p) => p.type === "K")).toBe(false); // no hit either
    });

    it("Auto Break while trapped still switches, then goes back to the hand pick when the trap is gone", async () => {
        const { LIST_ID_MAP } = await import("@constants/items");
        // "Restore Weapon After Break" off and "Always Pick Best Weapon" on: the override restores anyway.
        const { g, tick } = await setup({}, ["autoBreak"]);
        key("Digit2", 50);
        expect((await controller()).isManualOverride()).toBe(true);
        g.addObjects([{ sid: 600, x: 1000, y: 1000, itemId: LIST_ID_MAP.PIT_TRAP as number, owner: 2 }]);
        let start = g.sent.length;
        tick();
        tick();
        let perTick = weaponPackets(g, start);
        expectOnePerTick(perTick);
        expect([...perTick.values()].flat()).toContain(POLEARM); // the breaking weapon
        expect(g.Client.weaponIndex).toBe(POLEARM);

        g.handlers.Q(600); // the trap breaks
        start = g.sent.length;
        for (let i = 0; i < 5; i++) tick();
        perTick = weaponPackets(g, start);
        expectOnePerTick(perTick);
        expect([...perTick.values()].flat()).toEqual([MUSKET]);
        expect(g.Client.weaponIndex).toBe(MUSKET);
    });

    it("a defensive attack action (Defensive Knockback) still runs during the override", async () => {
        const { g, tick } = await setup();
        const { default: AttackManager } = await import("@core/mod/combat/core/AttackManager");
        const { default: AttackQueuePool } = await import("@core/mod/combat/core/AttackQueuePool");
        const queue = AttackQueuePool.createAttackQueue();
        let fire = false;
        AttackManager.modules = [
            {
                init() {},
                update() {},
                run() {
                    if (!fire) return;
                    AttackManager.prepareBullHitSequence(queue.sequence, "defKB");
                    AttackManager.addAttackQueue(queue);
                    fire = false;
                }
            }
        ] as unknown as typeof AttackManager.modules;

        key("Digit2", 50);
        tick();
        const start = g.sent.length;
        fire = true;
        tick();
        expect(weaponPackets(g, start).get(g.tick)).toEqual([POLEARM]);
    });

    it("after a defensive attack action changed the weapon, the hand pick is held again", async () => {
        const { g, tick } = await setup();
        const { default: AttackManager } = await import("@core/mod/combat/core/AttackManager");
        const { default: AttackQueuePool } = await import("@core/mod/combat/core/AttackQueuePool");
        const queue = AttackQueuePool.createAttackQueue();
        let fire = false;
        AttackManager.modules = [
            {
                init() {},
                update() {},
                run() {
                    if (!fire) return;
                    AttackManager.prepareBullHitSequence(queue.sequence, "defKB");
                    AttackManager.addAttackQueue(queue);
                    fire = false;
                }
            }
        ] as unknown as typeof AttackManager.modules;

        key("Digit2", 50);
        tick();
        fire = true;
        tick();
        const start = g.sent.length;
        tick();
        tick();
        expect([...weaponPackets(g, start).values()].flat()).toEqual([MUSKET]);
    });

    it("a new life drops the last one's Tank Spam, override and held weapon", async () => {
        const { g } = await setup();
        const combat = await controller();
        combat.tankSpam = true;
        key("Digit2", 50);
        expect(combat.isManualOverride()).toBe(true);
        expect(g.Client.weaponIndex).toBe(MUSKET);

        g.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: POLEARM });
        expect(combat.tankSpam).toBe(false);
        expect(combat.isManualOverride()).toBe(false);
        expect(g.Client.weaponIndex).toBe(g.Client.player.weapons[0] ?? 0);
    });

    it("an attack action dropped by the override doesn't run its onSelect", async () => {
        const { tick } = await setup();
        const { default: AttackManager } = await import("@core/mod/combat/core/AttackManager");
        const { default: AttackQueuePool } = await import("@core/mod/combat/core/AttackQueuePool");
        const selected: string[] = [];
        const queue = AttackQueuePool.createAttackQueue();
        queue.sequence[0].wpnId = POLEARM;
        queue.sequence[0].reason = "appleInsta";
        queue.sequence[0].dontUse = false;
        queue.sequence[1].dontUse = true;
        queue.onSelect = () => {
            selected.push(queue.sequence[0].reason);
        };
        AttackManager.modules = [
            {
                init() {},
                update() {},
                run() {
                    AttackManager.addAttackQueue(queue);
                }
            }
        ] as unknown as typeof AttackManager.modules;

        key("Digit2", 50);
        tick();
        expect(selected).toEqual([]);
        key("Digit1", 49); // resumes
        tick();
        expect(selected).toEqual(["appleInsta"]);
    });

    it('"When I re-enable": the primary key never starts an override', async () => {
        const { g, tick } = await setup();
        key("Digit1", 49);
        expect((await controller()).isManualOverride()).toBe(false);
        g.Client.weaponIndex = MUSKET;
        const start = g.sent.length;
        tick();
        expect(weaponPackets(g, start).get(g.tick)).toEqual([POLEARM]);
    });

    it('"When I re-enable": the primary key resumes automation', async () => {
        const { g, tick } = await setup();
        await pickMusket(g, tick, 2);
        key("Digit1", 49);
        const CombatController = await controller();
        expect(CombatController.isManualOverride()).toBe(false);
        g.Client.weaponIndex = MUSKET;
        const start = g.sent.length;
        tick();
        expect(weaponPackets(g, start).get(g.tick)).toEqual([POLEARM]);
    });

    it("the Resume Weapon Automation key resumes automation in any mode", async () => {
        const { g, tick } = await setup({
            "keybind:resumeAutomation": "KeyY",
            "manualOverride:resume": "seconds",
            "manualOverride:seconds": 30
        });
        await pickMusket(g, tick, 2);
        key("KeyY", 89);
        expect((await controller()).isManualOverride()).toBe(false);
        const start = g.sent.length;
        tick();
        expect(weaponPackets(g, start).get(g.tick)).toEqual([POLEARM]);
    });

    it('"On my next attack": the attack toggle ends it, the primary key does not', async () => {
        const { g, tick } = await setup({ "manualOverride:resume": "attack", "keybind:tankSpam": "KeyX" });
        const CombatController = await controller();
        await pickMusket(g, tick, 2);
        key("Digit1", 49);
        expect(CombatController.isManualOverride()).toBe(true);
        key("Digit2", 50);
        key("KeyE", 69); // Toggle Auto Gather
        expect(CombatController.isManualOverride()).toBe(false);
        key("Digit2", 50);
        expect(CombatController.isManualOverride()).toBe(true);
        key("KeyX", 88); // Toggle Attacking
        expect(CombatController.isManualOverride()).toBe(false);
    });

    it('"After N seconds": resumes after N seconds of ticks', async () => {
        const { g, tick } = await setup({ "manualOverride:resume": "seconds", "manualOverride:seconds": 2 });
        // 2 s is 18 ticks of 111 ms.
        expect(await pickMusket(g, tick, 15)).toEqual([]);
        const start = g.sent.length;
        for (let i = 0; i < 5; i++) tick();
        const perTick = weaponPackets(g, start);
        expectOnePerTick(perTick);
        expect([...perTick.values()].flat()).toEqual([POLEARM]);
        expect((await controller()).isManualOverride()).toBe(false);
    });

    describe("Bull Spam during the override", () => {
        /** Holds Bull Spam (Input.keys, so Hook's attack-input hook doesn't run) for `ticks` ticks. */
        async function bullSpam(tick: () => void, ticks: number, during: () => void = () => {}) {
            const { Input } = await import("@ui/Input");
            Input.keys.Space = true;
            try {
                for (let i = 0; i < ticks; i++) {
                    tick();
                    during();
                }
            } finally {
                delete Input.keys.Space;
            }
        }

        it("goes back to the hand-picked musket once Bull Spam is released", async () => {
            const { g, tick } = await setup();
            await pickMusket(g, tick, 2);
            await bullSpam(tick, 3);
            expect(g.Client.weaponIndex).toBe(POLEARM);
            const start = g.sent.length;
            for (let i = 0; i < 5; i++) tick();
            const perTick = weaponPackets(g, start);
            expectOnePerTick(perTick);
            expect([...perTick.values()].flat()).toEqual([MUSKET]);
            expect(g.Client.weaponIndex).toBe(MUSKET);
            expect((await controller()).isManualOverride()).toBe(true);
        });

        it("override ended during Bull Spam: normal behavior afterwards (Always Pick Best Weapon keeps the polearm)", async () => {
            const { g, tick } = await setup();
            await pickMusket(g, tick, 2);
            const CombatController = await controller();
            await bullSpam(tick, 3, () => CombatController.clearManualOverride());
            const start = g.sent.length;
            for (let i = 0; i < 5; i++) tick();
            expect([...weaponPackets(g, start).values()].flat()).toEqual([]);
            expect(g.Client.weaponIndex).toBe(POLEARM);
        });

        it("the hand-picked weapon is no longer owned: no restore", async () => {
            const { g, tick } = await setup();
            await pickMusket(g, tick, 2);
            await bullSpam(tick, 3);
            g.setLoadout([POLEARM], [0, 3, 6, 15]);
            const start = g.sent.length;
            for (let i = 0; i < 5; i++) tick();
            expect([...weaponPackets(g, start).values()].flat()).toEqual([]);
            expect(g.Client.weaponIndex).toBe(POLEARM);
        });

        it("the primary upgrades during Bull Spam: the new primary is selected on release", async () => {
            const { g, tick } = await setup({ "manualOverride:resume": "seconds" }); // the primary key would end "reenable"
            g.Client.weaponIndex = MUSKET;
            tick();
            key("Digit1", 49);
            tick();
            expect((await controller()).manualOverride).toMatchObject({ active: true, weapon: POLEARM, slot: 0 });
            const KATANA = 4;
            await bullSpam(tick, 3, () => g.setLoadout([KATANA, MUSKET], [0, 3, 6, 15]));
            for (let i = 0; i < 5; i++) tick();
            expect(g.Client.weaponIndex).toBe(KATANA);
        });
    });

    it("death ends the override", async () => {
        const { g, tick } = await setup();
        await pickMusket(g, tick, 2);
        const { default: PacketMap } = await import("@root/utils/socket/PacketMap");
        g.handlers[PacketMap.SERVER_TO_CLIENT.KILL_PLAYER]!();
        expect((await controller()).isManualOverride()).toBe(false);
    });
});
