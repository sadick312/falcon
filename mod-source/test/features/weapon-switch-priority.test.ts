// Weapon switch priority within one tick (SWITCH_PRIORITY in CombatController): once a switch went out this tick, a
// later lower-priority one is blocked and counted; the next tick starts fresh; placement re-selects are exempt.
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => {
    game?.done();
    delete (window as unknown as Record<string, unknown>).__falconDebug;
});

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
    return { g, CombatController, tickState, weaponPackets, stats: CombatController.switchStats };
}

describe("weapon switch priority", () => {
    it("blocks a lower-priority switch after a higher one in the same tick, and counts it", async () => {
        const { g, CombatController, tickState, weaponPackets, stats } = await setup();
        const start = weaponPackets().length,
            blocked = stats.blockedSwitches;
        tickState.tick = 500;
        CombatController.selectWeapon(MUSKET, false, "attack");
        CombatController.selectWeapon(KATANA, false, "restoreShot");
        CombatController.selectWeapon(KATANA, false, "reload");
        CombatController.selectWeapon(KATANA, false, "best");
        expect(weaponPackets().slice(start)).toEqual([MUSKET]);
        expect(stats.blockedSwitches - blocked).toBe(3);
        expect(stats.lastBlockedReason).toBe("best");
        expect(g.Client.weaponIndex).toBe(MUSKET);
    });

    it("allows the lower-priority switch on the next tick", async () => {
        const { CombatController, tickState, weaponPackets } = await setup();
        const start = weaponPackets().length;
        tickState.tick = 600;
        CombatController.selectWeapon(MUSKET, false, "attack");
        tickState.tick = 601;
        CombatController.selectWeapon(KATANA, false, "best");
        expect(weaponPackets().slice(start)).toEqual([MUSKET, KATANA]);
    });

    it("never sends more than one weapon packet per tick for descending priorities", async () => {
        const { CombatController, tickState, weaponPackets } = await setup();
        const order = ["manual", "attack", "tank", "restoreBreak", "objectBreaker", "reload", "best"] as const;
        for (let t = 0; t < order.length; t++) {
            tickState.tick = 700 + t * 10; // spaced past the loop guard's 6-tick window
            const start = weaponPackets().length;
            // The first reason picks one weapon; every lower one after it tries to switch to the other.
            const first = t % 2 === 0 ? MUSKET : KATANA,
                other = first === MUSKET ? KATANA : MUSKET;
            for (let i = t; i < order.length; i++) CombatController.selectWeapon(i === t ? first : other, false, order[i]);
            expect(weaponPackets().length - start).toBe(1);
        }
    });

    it("a higher-priority switch after a lower one still goes out and counts as an inversion", async () => {
        const { CombatController, tickState, weaponPackets, stats } = await setup();
        const start = weaponPackets().length,
            inversions = stats.priorityInversions,
            blocked = stats.blockedSwitches;
        tickState.tick = 800;
        CombatController.selectWeapon(MUSKET, false, "bull");
        CombatController.selectWeapon(KATANA, false, "attack");
        expect(weaponPackets().slice(start)).toEqual([MUSKET, KATANA]);
        expect(stats.priorityInversions - inversions).toBe(1);
        expect(stats.blockedSwitches - blocked).toBe(0);
    });

    it("a re-send of the selected weapon is never blocked (placement inside main carries main's reason)", async () => {
        const { CombatController, tickState, weaponPackets, stats } = await setup();
        const start = weaponPackets().length,
            blocked = stats.blockedSwitches;
        tickState.tick = 850;
        CombatController.selectWeapon(MUSKET, false, "autoBreak"); // e.g. an Auto Grind turret placement re-select
        CombatController.selectWeapon(MUSKET, false, "grind"); // the same weapon again this tick: dropped as a duplicate
        CombatController.onItemSelected(); // a placement in between: the re-send goes out
        CombatController.selectWeapon(MUSKET, false, "grind");
        expect(weaponPackets().slice(start)).toEqual([MUSKET, MUSKET]);
        expect(stats.blockedSwitches - blocked).toBe(0);
    });

    it("placement re-selects are never blocked and block nothing", async () => {
        const { CombatController, tickState, weaponPackets, stats } = await setup();
        const start = weaponPackets().length,
            blocked = stats.blockedSwitches;
        tickState.tick = 900;
        CombatController.selectWeapon(KATANA, false, "placement");
        CombatController.selectWeapon(MUSKET, false, "best");
        CombatController.onItemSelected();
        CombatController.selectWeapon(MUSKET, false, "placement");
        expect(weaponPackets().slice(start)).toEqual([KATANA, MUSKET, MUSKET]);
        expect(stats.blockedSwitches - blocked).toBe(0);
    });

    it("resetSwitchGuard clears the tick's priority (new session)", async () => {
        const { CombatController, tickState, weaponPackets } = await setup();
        const start = weaponPackets().length;
        tickState.tick = 1000;
        CombatController.selectWeapon(MUSKET, false, "attack");
        CombatController.resetSwitchGuard();
        CombatController.selectWeapon(KATANA, false, "best");
        expect(weaponPackets().slice(start)).toEqual([MUSKET, KATANA]);
    });

    it("window.__falconDebug reports blocked switches and inversions", async () => {
        const { CombatController, tickState, stats } = await setup();
        const { installFalconDebug } = await import("@services/debug/FalconDebug");
        installFalconDebug();
        const debug = (window as unknown as { __falconDebug: Record<string, unknown> }).__falconDebug;
        tickState.tick = 1100;
        CombatController.selectWeapon(MUSKET, false, "autoBreak");
        CombatController.selectWeapon(KATANA, false, "objectBreaker");
        expect(debug.blockedSwitches).toBe(stats.blockedSwitches);
        expect(debug.lastBlockedReason).toBe("objectBreaker");
        expect(debug.priorityInversions).toBe(stats.priorityInversions);
    });

    // Placement re-selects with an explicit "placement" reason: moduleReason is stale ("objectBreaker") after the Object Breaker ran.
    it("a placement re-select is not dropped by the loop guard when a stale objectBreaker reason is set", async () => {
        const { CombatController, tickState, weaponPackets } = await setup();
        const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
        const c = CombatController as unknown as { loopSuppressUntil: number; moduleReason: string };
        tickState.tick = 700;
        c.loopSuppressUntil = 800;
        c.moduleReason = "objectBreaker";
        const start = weaponPackets().length;
        expect(PlacementSystem.place(3)).toBe("placed");
        expect(weaponPackets().slice(start)).toEqual([KATANA]);
    });

    describe("duplicate weapon packets in one tick", () => {
        const FOOD = 0;

        it("the same weapon twice in one tick with nothing selected between goes out once, and is counted", async () => {
            const { CombatController, tickState, weaponPackets, stats } = await setup();
            const start = weaponPackets().length,
                dropped = stats.duplicatesSuppressed;
            tickState.tick = 1200;
            CombatController.selectWeapon(MUSKET, true, "bull");
            CombatController.selectWeapon(MUSKET, false, "attack");
            expect(weaponPackets().slice(start)).toEqual([MUSKET]);
            expect(stats.duplicatesSuppressed - dropped).toBe(1);
            tickState.tick = 1201; // a new tick: the re-send goes out
            CombatController.selectWeapon(MUSKET, false, "attack");
            expect(weaponPackets().slice(start)).toEqual([MUSKET, MUSKET]);
        });

        it("Bull Spam then its hit in the same tick sends one weapon packet", async () => {
            const { g, weaponPackets } = await setup();
            g.Client.weaponIndex = MUSKET;
            g.update([{ sid: ME, weaponIndex: MUSKET }]);
            const { Input } = await import("@ui/Input");
            const start = g.sent.length;
            Input.keys.Space = true;
            try {
                g.update([{ sid: ME, weaponIndex: MUSKET }]);
            } finally {
                delete Input.keys.Space;
            }
            const sent = g.sent.slice(start);
            expect(sent.filter((p) => p.type === "z" && p.args[1] === true).map((p) => p.args[0])).toEqual([KATANA]);
            expect(sent.some((p) => p.type === "K")).toBe(true); // the hit still goes out
            expect(weaponPackets().at(-1)).toBe(KATANA);
        });

        it("a food then the weapon re-select: the re-select still goes out", async () => {
            const { CombatController, tickState, weaponPackets } = await setup();
            const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
            const start = weaponPackets().length;
            tickState.tick = 1300;
            CombatController.selectWeapon(MUSKET, false, "attack");
            expect(PlacementSystem.place(FOOD)).toBe("placed");
            expect(weaponPackets().slice(start)).toEqual([MUSKET, MUSKET]);
        });

        it("an item select sent outside PlacementSystem (digit key) then the same-tick weapon re-select: still sent", async () => {
            const { CombatController, tickState, weaponPackets } = await setup();
            const { default: PacketMap } = await import("@root/utils/socket/PacketMap");
            const { default: PacketManager } = await import("@core/utils/PacketManager");
            const start = weaponPackets().length;
            tickState.tick = 1250;
            CombatController.selectWeapon(MUSKET, true, "bull");
            // The game stub replaces Socket.sendMsg, so run the real outgoing hook that Hook.ts's digit pick goes through.
            new PacketManager().manage(PacketMap.CLIENT_TO_SERVER.SELECT_TO_BUILD, [FOOD, false]);
            CombatController.selectWeapon(MUSKET, false, "attack");
            expect(weaponPackets().slice(start)).toEqual([MUSKET, MUSKET]);
        });

        it("two foods in one tick keep both re-selects", async () => {
            const { g, tickState, weaponPackets } = await setup();
            const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
            const start = g.sent.length;
            tickState.tick = 1400;
            expect(PlacementSystem.place(FOOD)).toBe("placed");
            expect(PlacementSystem.place(FOOD)).toBe("placed");
            const z = g.sent
                .slice(start)
                .filter((p) => p.type === "z")
                .map((p) => [p.args[0], p.args[1]]);
            expect(z).toEqual([
                [FOOD, false],
                [KATANA, true],
                [FOOD, false],
                [KATANA, true]
            ]);
            expect(weaponPackets().at(-1)).toBe(KATANA);
        });
    });

    it("a placement re-send of the held weapon does not overwrite the last switch reason or tick", async () => {
        const { CombatController, tickState, stats } = await setup();
        const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
        tickState.tick = 710;
        CombatController.selectWeapon(MUSKET, false, "attack");
        tickState.tick = 711;
        expect(PlacementSystem.place(3)).toBe("placed");
        expect(stats.lastReason).toBe("attack");
        expect(stats.lastTick).toBe(710);
    });
});
