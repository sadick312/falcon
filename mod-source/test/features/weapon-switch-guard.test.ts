// Weapon switch reasons and the loop guard: automation alternating A-B-A-B within 6 ticks with no attack in between
// holds back the low-priority switches (best, reload, restores, Object Breaker) for a few ticks; attack, Auto Break
// and manual switches always go out.
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const KATANA = 4;
const MUSKET = 15;

async function setup() {
    game = await startGame();
    const g = game;
    g.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: KATANA });
    g.setLoadout([KATANA, MUSKET], [0, 3, 6, 15]);
    g.Client.weaponIndex = KATANA;
    const { default: CombatController } = await import("@core/mod/combat/core/CombatController");
    const { tickState } = await import("@core/TickState");
    const weaponPackets = () => g.sent.filter((p) => p.type === "z" && p.args[1] === true).map((p) => p.args[0]);
    return { g, CombatController, tickState, weaponPackets };
}

describe("weapon switch loop guard", () => {
    it("records the reason and tick of the last switch", async () => {
        const { CombatController, tickState } = await setup();
        tickState.tick = 50;
        CombatController.selectWeapon(MUSKET, true, "reload");
        expect(CombatController.switchStats.lastReason).toBe("reload");
        expect(CombatController.switchStats.lastTick).toBe(50);
    });

    it("a forced ping-pong between best and reload gets suppressed", async () => {
        const { CombatController, tickState, weaponPackets } = await setup();
        const start = weaponPackets().length;
        for (let i = 0; i < 8; i++) {
            tickState.tick = 100 + i;
            CombatController.selectWeapon(i % 2 === 0 ? MUSKET : KATANA, true, i % 2 === 0 ? "reload" : "best");
        }
        // 4 switches make the loop; of the next 4, the 2 that would change the weapon are held back (re-picking the held one is not counted).
        expect(weaponPackets().slice(start)).toEqual([MUSKET, KATANA, MUSKET, KATANA]);
        expect(CombatController.switchStats.loopSuppressed).toBe(2);

        // Attack still goes out while suppressed; once the window ends, best switches again.
        tickState.tick = 108;
        CombatController.selectWeapon(MUSKET, false, "attack");
        tickState.tick = 109;
        CombatController.selectWeapon(KATANA, true, "best");
        expect(weaponPackets().slice(start + 4)).toEqual([MUSKET, KATANA]);
    });

    it("never suppresses attack, Auto Break or manual switches", async () => {
        const { CombatController, tickState, weaponPackets } = await setup();
        const start = weaponPackets().length;
        for (let i = 0; i < 4; i++) {
            tickState.tick = 200 + i;
            CombatController.selectWeapon(i % 2 === 0 ? MUSKET : KATANA, true, "best");
        }
        // One per tick (all inside the suppress window): in one tick, attack after manual would be priority-blocked.
        tickState.tick = 204;
        CombatController.selectWeapon(MUSKET, true, "autoBreak");
        tickState.tick = 205;
        CombatController.selectWeapon(KATANA, true, "manual");
        tickState.tick = 206;
        CombatController.selectWeapon(MUSKET, false, "attack");
        expect(weaponPackets().slice(start)).toEqual([MUSKET, KATANA, MUSKET, KATANA, MUSKET, KATANA, MUSKET]);
        expect(CombatController.switchStats.loopSuppressed).toBe(0);
    });

    it("a normal combo (attacks in between) is not affected", async () => {
        const { CombatController, tickState, weaponPackets } = await setup();
        const start = weaponPackets().length;
        for (let i = 0; i < 8; i++) {
            tickState.tick = 300 + i;
            if (i % 2 === 0) {
                CombatController.selectWeapon(MUSKET, false, "attack");
                CombatController.hitOnce();
            } else {
                CombatController.selectWeapon(KATANA, true, "best");
            }
        }
        expect(weaponPackets().slice(start)).toHaveLength(8);
        expect(CombatController.switchStats.loopSuppressed).toBe(0);
    });

    it("switches spread over more than 6 ticks are not a loop", async () => {
        const { CombatController, tickState, weaponPackets } = await setup();
        const start = weaponPackets().length;
        for (let i = 0; i < 8; i++) {
            tickState.tick = 400 + i * 3;
            CombatController.selectWeapon(i % 2 === 0 ? MUSKET : KATANA, true, "best");
        }
        expect(weaponPackets().slice(start)).toHaveLength(8);
        expect(CombatController.switchStats.loopSuppressed).toBe(0);
    });
});
