// Advanced Defence scenarios across modules: high ping, "defence never sends packets itself", the emergency placement
// caps (4 per tick, PacketTracker allowance), trap escape, two opposite threats, and how Defence Movement, the player's
// keys and Safe Walk share MovementManager. Setups follow p2-defence-controller / p2-defence-emergency-spot.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame, TICK_MS } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const WOOD_WALL = 3;
const SPIKES = 6;
const PIT_TRAP = 15;
const LOADOUT = [0, WOOD_WALL, SPIKES, 10, PIT_TRAP];
const ESCAPING = 5;
const EMERGENCY = 4;
const DETECTION = { defenceSystem: true, defenceThreatDetection: true, defencePrediction: true, defenceAttackPrediction: true };
const PLACING = { ...DETECTION, defencePlacement: true, defenceEmergencySpikes: true, defenceEmergencyWalls: true };

async function start(settings: Record<string, unknown>, enable: string[] = []) {
    game = await startGame({ enable });
    const items = game.Menu.itemMap as Record<string, { status: unknown }>;
    for (const [id, status] of Object.entries(settings)) items[id] = { status };
    const { default: DefenceController } = await import("@core/mod/defense/threat/DefenceController");
    const { default: MovementManager } = await import("@core/mod/defense/defense-modules/MovementManager");
    const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
    const { default: PacketTracker } = await import("@core/utils/PacketTracker");
    const { tickState } = await import("@core/TickState");
    PacketTracker.init();
    return { game, DefenceController, MovementManager, PlacementSystem, PacketTracker, tickState };
}

/** Building placements sent (SELECT_TO_BUILD with a building, not a weapon). */
const placements = (g: Game) => g.sent.filter((p) => p.type === "z" && p.args[1] === false);
const moves = (g: Game) => g.sent.filter((p) => p.type === "9").map((p) => p.args[0]);
/** cos of the angle between two directions: 1 same way, -1 opposite. */
const along = (a: number, b: number) => Math.cos(a - b);

describe("High ping (RTT >= 2 ticks)", () => {
    async function highPing(settings: Record<string, unknown> = DETECTION) {
        const s = await start(settings);
        const { default: PingTracker } = await import("@core/mod/utils/PingTracker");
        PingTracker.reset();
        for (let i = 0; i <= 40; i++) PingTracker.update(300);
        expect(PingTracker.getStablePing()).toBeGreaterThanOrEqual(2 * TICK_MS);
        return s;
    }

    it("still ranks a farther fast-closing enemy above a nearer idle one", async () => {
        const { game, DefenceController } = await highPing();
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1260, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 3, x: 1000, y: 1390, weaponIndex: 5 });
        for (let t = 1; t <= 4; t++) game.update([{ sid: 3, y: 1390 - t * 25 }]);
        expect(DefenceController.getRankedThreats().map((e) => e.sid)).toEqual([3, 2]);
    });

    it("still drops an enemy missing for 3 ticks, and a full emergency tick doesn't throw", async () => {
        const { game, DefenceController, tickState } = await highPing({ ...PLACING, defenceMovement: true });
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1150, y: 1000, weaponIndex: 5 });
        game.setLoadout([5], LOADOUT);
        game.update();
        game.setHealth(ME, 30);
        expect(() => game.update()).not.toThrow();
        expect(DefenceController.getState()).toBe(ESCAPING);

        tickState.enemyData.all.length = 0;
        for (let i = 0; i < 3; i++) {
            tickState.tick++;
            expect(() => DefenceController.update()).not.toThrow();
        }
        expect(DefenceController.tracker.get(2)).toBeNull();
        expect(DefenceController.getRankedThreats()).toHaveLength(0);
    });
});

describe("Defence never sends packets itself", () => {
    it("update with a threat and an emergency sends nothing; PlacementSystem.main places, MovementManager.main moves", async () => {
        const { game, DefenceController, MovementManager, PlacementSystem, tickState } = await start({ ...PLACING, defenceMovement: true });
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1150, y: 1000, weaponIndex: 5 });
        game.setLoadout([5], LOADOUT);
        game.update();
        game.setHealth(ME, 30);

        const request = vi.spyOn(PlacementSystem, "requestPriorityPlacement");
        const send = vi.spyOn(game.Client.socket, "sendMsg");
        game.sent.length = 0;
        tickState.tick++;
        DefenceController.update();
        expect(DefenceController.getState()).toBe(ESCAPING);
        expect(DefenceController.escapeDir).not.toBeNull();
        expect(request.mock.results.some((r) => r.value === true)).toBe(true); // queued in EmergencyPlacer
        expect(send).not.toHaveBeenCalled();
        expect(game.sent).toHaveLength(0);

        PlacementSystem.totalPlacements = 0;
        PlacementSystem.main();
        expect(placements(game).length).toBeGreaterThan(0);
        expect(moves(game)).toHaveLength(0);

        MovementManager.onSpawn(); // forget the direction already sent on an earlier tick so main sends it again
        MovementManager.main();
        expect(moves(game)).toEqual([DefenceController.escapeDir]);
    });
});

describe("Emergency placement caps", () => {
    async function queued() {
        const s = await start(PLACING);
        s.game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        s.game.spawn({ sid: 2, x: 1150, y: 1000, weaponIndex: 5 });
        s.game.setLoadout([5], LOADOUT);
        s.game.update();
        s.game.update();
        s.tickState.tick++;
        s.PlacementSystem.totalPlacements = 0;
        s.game.sent.length = 0;
        return s;
    }

    function flood(PlacementSystem: { requestPriorityPlacement(k: "wall" | "spike" | "trap", a: number | null, r: string): boolean }) {
        let accepted = 0;
        for (let round = 0; round < 3; round++) {
            for (const kind of ["spike", "wall", "trap"] as const) {
                if (PlacementSystem.requestPriorityPlacement(kind, null, "flood")) accepted++;
            }
        }
        return accepted;
    }

    it("many requests: at most 4 placements, never more than PacketTracker allowed", async () => {
        const { game, PlacementSystem, PacketTracker } = await queued();
        flood(PlacementSystem);
        const tracker = vi.spyOn(PacketTracker, "request");
        PlacementSystem.main();
        const allowed = tracker.mock.calls.findIndex((c) => c[0] === "PLACE");
        expect(allowed).toBeGreaterThanOrEqual(0);
        const firstAllowance = tracker.mock.results[allowed]!.value as number; // EmergencyPlacer.execute asks first
        const sent = placements(game).length;
        expect(sent).toBeGreaterThan(0);
        expect(sent).toBeLessThanOrEqual(4);
        expect(sent).toBeLessThanOrEqual(firstAllowance);
        expect(PlacementSystem.totalPlacements).toBeLessThanOrEqual(4);
    });

    it("an allowance of 1 at send time sends exactly 1 of the queued requests", async () => {
        const { game, PlacementSystem, PacketTracker } = await queued();
        expect(flood(PlacementSystem)).toBeGreaterThan(1);
        vi.spyOn(PacketTracker, "request").mockReturnValue(1);
        PlacementSystem.main();
        expect(placements(game)).toHaveLength(1);
    });

    it("requests that would pass the 4-per-tick cap are refused when made", async () => {
        const { game, PlacementSystem } = await queued();
        PlacementSystem.totalPlacements = 3;
        expect(PlacementSystem.requestPriorityPlacement("spike", null, "cap")).toBe(true);
        expect(PlacementSystem.requestPriorityPlacement("wall", null, "cap")).toBe(false);
        PlacementSystem.main();
        expect(placements(game).length).toBeLessThanOrEqual(1);
        expect(PlacementSystem.totalPlacements).toBeLessThanOrEqual(4);
    });
});

describe("Trapped in an enemy trap", () => {
    async function trapped(settings: Record<string, unknown>) {
        const s = await start({ ...DETECTION, ...settings });
        s.game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        s.game.spawn({ sid: 2, x: 1200, y: 1000, weaponIndex: 5 });
        s.game.addObjects([{ sid: 700, x: 1000, y: 1000, itemId: PIT_TRAP, owner: 2 }]);
        s.game.update();
        s.game.setHealth(ME, 30);
        s.game.update();
        expect(s.game.Client.player.trap?.sid).toBe(700); // PlayerStateManager: within 50.5 px of an enemy trap
        return s;
    }

    it("Trap Escape on and Auto Break can't free us: ESCAPING, moving away from the threat", async () => {
        const { DefenceController, MovementManager } = await trapped({ defenceTrapEscape: true, defenceMovement: true });
        expect(DefenceController.getState()).toBe(ESCAPING);
        const dir = DefenceController.escapeDir!;
        expect(dir).not.toBeNull();
        expect(along(dir, Math.PI)).toBeGreaterThanOrEqual(-1e-9); // never toward the enemy (east)
        expect(MovementManager.getMoveDir(true)).toBe(dir);
    });

    it("Trap Escape off: holds (EMERGENCY) even with Defence Movement on", async () => {
        const { DefenceController } = await trapped({ defenceTrapEscape: false, defenceMovement: true });
        expect(DefenceController.getState()).toBe(EMERGENCY);
        expect(DefenceController.escapeDir).toBeNull();
    });

    it("Trap Escape on, Defence Movement off: ESCAPING state but no escape movement", async () => {
        const { DefenceController, MovementManager, game } = await trapped({ defenceTrapEscape: true });
        expect(DefenceController.getState()).toBe(ESCAPING);
        expect(DefenceController.escapeDir).toBeNull();
        expect(MovementManager.getMoveDir(true)).toBe(game.Client.lastMoveDir);
    });
});

describe("Two threats from opposite sides", () => {
    it("never escapes toward the top-ranked threat (EscapePlanner's documented intent)", async () => {
        const { game, DefenceController } = await start({ ...DETECTION, defenceMovement: true });
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 1150, y: 1000, weaponIndex: 5 }); // east
        game.spawn({ sid: 3, x: 850, y: 1000, weaponIndex: 5 }); // west
        game.update();
        game.setHealth(ME, 30);
        expect(() => game.update()).not.toThrow();
        expect(DefenceController.getState()).toBe(ESCAPING);
        const top = DefenceController.getRankedThreats()[0]!.player!.real_position;
        const away = Math.atan2(1000 - top.y, 1000 - top.x);
        const dir = DefenceController.escapeDir;
        // Either no direction (hold) or one never toward the top threat.
        if (dir !== null) expect(along(dir, away)).toBeGreaterThanOrEqual(-1e-9);
    });
});

describe("Defence movement vs keys and Safe Walk", () => {
    it("ESCAPING with Defence Movement overrides the keys; when it ends, the keys steer again", async () => {
        const { game, DefenceController, MovementManager } = await start({ ...DETECTION, defenceMovement: true });
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 880, y: 1000, weaponIndex: 5 });
        game.update();
        game.Client.lastMoveDir = Math.PI; // keys: toward the enemy
        game.setHealth(ME, 30);
        game.update();
        game.update();
        const dir = DefenceController.escapeDir!;
        expect(dir).not.toBeNull();
        expect(MovementManager.getMoveDir(true)).toBe(dir);
        expect(moves(game)).toContain(dir);
        expect(moves(game)).not.toContain(Math.PI);

        game.setHealth(ME, 100);
        for (let i = 0; i < 4; i++) game.update([{ sid: 2, x: 3000 }]);
        expect(DefenceController.escapeDir).toBeNull();
        expect(MovementManager.getMoveDir(true)).toBe(Math.PI);
    });

    it("EMERGENCY without Defence Movement: the keys steer", async () => {
        const { game, DefenceController, MovementManager } = await start(DETECTION);
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 880, y: 1000, weaponIndex: 5 });
        game.update();
        game.Client.lastMoveDir = Math.PI / 2;
        game.setHealth(ME, 30);
        game.update();
        expect(DefenceController.getState()).toBe(EMERGENCY);
        expect(MovementManager.getMoveDir(true)).toBe(Math.PI / 2);
    });

    it("Safe Walk still stops the keys at an enemy spike while defence movement is inactive", async () => {
        const { game, DefenceController } = await start(DETECTION, ["safeWalk"]);
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 4000, y: 4000 });
        game.setLoadout([5], LOADOUT);
        game.addObjects([{ sid: 700, x: 1090, y: 1000, itemId: SPIKES, owner: 2 }]);
        game.update();
        game.Client.lastMoveDir = 0;
        const before = game.sent.length;
        game.update();
        expect(DefenceController.escapeDir).toBeNull();
        expect(
            game.sent
                .slice(before)
                .filter((p) => p.type === "9")
                .map((p) => p.args[0])
        ).toEqual([null]);
    });

    it("the escape direction itself avoids a direction Safe Walk blocks", async () => {
        const { game, DefenceController, MovementManager } = await start({ ...DETECTION, defenceMovement: true }, ["safeWalk"]);
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 880, y: 1000, weaponIndex: 5 }); // west: straight away is east
        game.setLoadout([5], LOADOUT);
        game.addObjects([{ sid: 701, x: 1090, y: 1000, itemId: SPIKES, owner: 2 }]); // enemy spike east
        game.update();
        expect(MovementManager.isDirBlocked(0)).toBe(true);
        game.setHealth(ME, 30);
        game.update();
        const dir = DefenceController.escapeDir!;
        expect(dir).not.toBeNull();
        expect(MovementManager.isDirBlocked(dir)).toBe(false);
        expect(along(dir, 0)).toBeGreaterThanOrEqual(-1e-9);
    });
});
