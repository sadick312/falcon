// Package 1, F-06: the K macro (spawn pads) counts toward the 4-placements-per-tick cap like H/F/V, so K + H +
// Auto Place in one tick never sends more than 4 placements.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const SPAWN_PAD = 20;
const TELEPORTER = 22;

async function setUp(enable: string[] = []) {
    game = await startGame({ enable });
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    game.spawn({ sid: 2, x: 1200, y: 1000 });
    // Food, wall, spikes, windmill, pit trap, teleporter (H), spawn pad (K).
    game.setLoadout([5], [0, 3, 6, 10, 15, TELEPORTER, SPAWN_PAD]);
    const { default: PacketTracker } = await import("@core/utils/PacketTracker");
    PacketTracker.init();
    game.update();
    const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
    const { Input } = await import("@ui/Input");
    return { PlacementSystem, Input };
}

const placements = (packets: { type: string; args: unknown[] }[]) =>
    packets.filter((p) => p.type === "z" && p.args[1] === false).map((p) => p.args[0]);

describe("P1 F-06: K macro respects the 4-per-tick cap", () => {
    it("K alone places 4 spawn pads and counts all 4", async () => {
        const { PlacementSystem, Input } = await setUp();
        vi.spyOn(Input, "getAttackDir").mockReturnValue(0);
        const macro = (PlacementSystem as unknown as { macro(): void }).macro.bind(PlacementSystem);
        game!.sent.length = 0;
        Input.keys["KeyK"] = true;
        try {
            PlacementSystem.totalPlacements = 0;
            macro();
            expect(placements(game!.sent)).toEqual([SPAWN_PAD, SPAWN_PAD, SPAWN_PAD, SPAWN_PAD]);
            expect(PlacementSystem.totalPlacements).toBe(4);
        } finally {
            Input.keys["KeyK"] = false;
        }
    });

    it("K stops when other placements already used the cap this tick", async () => {
        const { PlacementSystem, Input } = await setUp();
        vi.spyOn(Input, "getAttackDir").mockReturnValue(0);
        const macro = (PlacementSystem as unknown as { macro(): void }).macro.bind(PlacementSystem);
        game!.sent.length = 0;
        Input.keys["KeyK"] = true;
        try {
            PlacementSystem.totalPlacements = 3;
            macro();
            expect(placements(game!.sent)).toEqual([SPAWN_PAD]);
            expect(PlacementSystem.totalPlacements).toBe(4);
        } finally {
            Input.keys["KeyK"] = false;
        }
    });

    it("K + H + Auto Place in one full tick send at most 4 placements", async () => {
        const { Input } = await setUp(["autoPlacing"]);
        vi.spyOn(Input, "getAttackDir").mockReturnValue(Math.PI);
        Input.keys["KeyK"] = true;
        Input.keys["KeyH"] = true;
        try {
            game!.update();
            const sent = placements(game!.sentInLast(1));
            expect(sent.length).toBeGreaterThan(0);
            expect(sent.length).toBeLessThanOrEqual(4);
        } finally {
            Input.keys["KeyK"] = false;
            Input.keys["KeyH"] = false;
        }
    });
});
