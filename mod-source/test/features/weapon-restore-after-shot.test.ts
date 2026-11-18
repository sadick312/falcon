// D2: with "Always Pick Best Weapon" off, after Falcon's own attack switched to the musket and shot, it goes back to the
// weapon held before that switch once both weapons are reloaded, once. A hand pick in between cancels it.
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const KATANA = 4;
const MUSKET = 15;

interface Scenario {
    bestWeapon?: boolean;
    holding?: number;
    enable?: string[];
    /** Runs after the shot tick, before the reload ticks. */
    afterShot?: (g: Game) => void | Promise<void>;
}

/** A key press through Hook.ts (digit keys pick weapons by hotbar slot). */
function key(code: string, keyCode: number) {
    const event = new KeyboardEvent("keydown", { code, key: code });
    Object.defineProperty(event, "keyCode", { value: keyCode });
    document.dispatchEvent(event);
}

const controller = async () => (await import("@core/mod/combat/core/CombatController")).default;

/** Holds `holding`, a stub attack module shoots the musket once, then 40 ticks pass; returns weapon packets per tick. */
async function shoot(s: Scenario = {}) {
    game = await startGame({ enable: [...(s.bestWeapon ? ["selectBestWeapon"] : []), ...(s.enable ?? [])] });
    await import("@ui/Hook");
    const g = game;
    const holding = s.holding ?? KATANA;
    g.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: holding });
    g.spawn({ sid: 2, x: 3000, y: 3000 });
    g.setLoadout([KATANA, MUSKET], [0, 3, 6, 15]);
    g.Client.weaponIndex = holding;

    const { default: AttackManager } = await import("@core/mod/combat/core/AttackManager");
    const { default: AttackQueuePool } = await import("@core/mod/combat/core/AttackQueuePool");
    const queue = AttackQueuePool.createAttackQueue();
    queue.sequence[0].wpnId = MUSKET;
    queue.sequence[0].reason = "test shot";
    queue.sequence[0].dontUse = false;
    queue.sequence[1].dontUse = true;
    let fire = false;
    AttackManager.modules = [
        {
            init() {},
            update() {},
            run() {
                if (fire) AttackManager.addAttackQueue(queue);
                fire = false;
            }
        }
    ] as unknown as typeof AttackManager.modules;

    // The server echoes the weapon we picked.
    const tick = () => g.update([{ sid: ME, weaponIndex: g.Client.weaponIndex }]);
    tick();
    const start = g.sent.length;
    fire = true;
    tick();
    await s.afterShot?.(g);
    for (let i = 0; i < 40; i++) tick();

    const perTick = new Map<number, number[]>();
    for (const p of g.sent.slice(start)) {
        if (p.type !== "z" || p.args[1] !== true) continue;
        perTick.set(p.tick, [...(perTick.get(p.tick) ?? []), p.args[0] as number]);
    }
    return { switches: [...perTick.values()].flat(), perTick, held: g.Client.weaponIndex };
}

describe("Restore weapon after Falcon's musket shot", () => {
    it("off: goes back to the katana after the reload, exactly once", async () => {
        const { switches, held } = await shoot();
        expect(switches[0]).toBe(MUSKET);
        expect(switches.filter((id) => id === KATANA)).toEqual([KATANA]);
        expect(switches.at(-1)).toBe(KATANA);
        expect(held).toBe(KATANA);
    });

    it("off: already holding the musket before the attack: no switch back", async () => {
        const { switches, held } = await shoot({ holding: MUSKET });
        expect(switches).not.toContain(KATANA);
        expect(held).toBe(MUSKET);
    });

    it("off: a hand pick during the reload cancels the restore", async () => {
        // Digit1 picks the katana (that packet is the only katana one). Reloading pulls the musket back out; after that
        // nothing switches to the katana, the hand pick ended the restore.
        const { switches, held } = await shoot({ afterShot: () => key("Digit1", 49) });
        expect(switches.filter((id) => id === KATANA)).toEqual([KATANA]);
        expect(held).toBe(MUSKET);
    });

    it("off: pressing the musket's own digit while it reloads also cancels the restore", async () => {
        const { switches, held } = await shoot({ afterShot: () => key("Digit2", 50) });
        expect(switches).not.toContain(KATANA);
        expect(held).toBe(MUSKET);
    });

    it("dying (KILL_PLAYER) clears both pending restores", async () => {
        let after: (number | null)[] = [];
        await shoot({
            afterShot: async (g) => {
                const CombatController = await controller();
                CombatController.weaponBeforeBreak = MUSKET;
                expect(CombatController.weaponBeforeShot).toBe(KATANA);
                g.handlers.P();
                after = [CombatController.weaponBeforeShot, CombatController.weaponBeforeBreak];
            }
        });
        expect(after).toEqual([null, null]);
    });

    it("Restore Weapon After Break firing drops the shot restore (no second switch the next tick)", async () => {
        const { switches, held } = await shoot({
            enable: ["autoBreak:restoreWeapon"],
            afterShot: async () => {
                (await controller()).weaponBeforeBreak = MUSKET;
            }
        });
        expect(switches).not.toContain(KATANA);
        expect(held).toBe(MUSKET);
        expect((await controller()).weaponBeforeShot).toBeNull();
    });

    it("off: no restore to a weapon we no longer own", async () => {
        const { switches } = await shoot({ afterShot: (g) => g.setLoadout([5, MUSKET], [0, 3, 6, 15]) });
        expect(switches).not.toContain(KATANA);
    });

    it("on: Always Pick Best Weapon picks as before (no restore state)", async () => {
        const { switches } = await shoot({ bestWeapon: true });
        const { default: CombatController } = await import("@core/mod/combat/core/CombatController");
        expect(CombatController.weaponBeforeShot).toBeNull();
        expect(switches[0]).toBe(MUSKET);
    });

    it("never sends two weapon packets in one tick", async () => {
        for (const s of [{}, { bestWeapon: true }, { holding: MUSKET }] as Scenario[]) {
            const { perTick } = await shoot(s);
            game?.done();
            expect([...perTick.values()].filter((ids) => ids.length > 1)).toEqual([]);
        }
    });
});
