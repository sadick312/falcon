// Replacer reliability: what the Replacer remembers after it places, and how that memory affects the next placements
// (a second building broken in the same tick, Auto Place on the next tick, a replacement that could not be placed).
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const SPIKES = 6;
const PIT_TRAP = 15;

/** Us at (1000, 1000), an enemy 200 to the right, two enemy walls next to us (right and below). */
async function setUp() {
    const { LIST_ID_MAP } = await import("@constants/items");
    game = await startGame({ enable: ["autoPlacing", "replacer"] });
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    game.spawn({ sid: 2, x: 1200, y: 1000 });
    game.setLoadout([5], [0, 3, SPIKES, 10, PIT_TRAP]);
    game.addObjects([
        { sid: 950, x: 1090, y: 1000, itemId: LIST_ID_MAP.WOOD_WALL, owner: 2 },
        { sid: 951, x: 1000, y: 1090, itemId: LIST_ID_MAP.WOOD_WALL, owner: 2 }
    ]);
    (await import("@core/utils/PacketTracker")).default.init();
    game.update();
    const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
    return PlacementSystem;
}

/** The tick the mod is on now (the Replacer stamps what it places with it). */
async function currentTick() {
    return (await import("@core/TickState")).tickState.tick;
}

/** Item ids and angles placed since `from` (select-to-build "z" with false, then the "F" hit at the angle). */
function placedSince(from: number) {
    const sent = game!.sent.slice(from);
    const out: { id: number; angle: number }[] = [];
    for (let i = 0; i < sent.length; i++) {
        const p = sent[i]!;
        if (p.type !== "z" || p.args[1] !== false) continue;
        const hit = sent.slice(i + 1).find((q) => q.type === "F");
        out.push({ id: p.args[0] as number, angle: hit?.args[1] as number });
    }
    return out;
}

describe("Replacer: what it places", () => {
    it("puts its best spot where the broken wall was", async () => {
        await setUp();
        const before = game!.sent.length;
        game!.handlers.Q(950); // the wall to our right (angle 0) is destroyed
        const placed = placedSince(before);
        expect(placed.length).toBeGreaterThan(0);
        expect(Math.abs(Math.atan2(Math.sin(placed[0]!.angle), Math.cos(placed[0]!.angle)))).toBeLessThan(0.6);
    });
});

// Bugs found in the 1 Dec 2026 review. `it.fails` passes while the bug is there; turn it back into `it` when fixed.
// (1, fixed) Replacement.copyFrom didn't copy `scale`, so a fresh replacement counted as overlapping every spot on
// the map for 3 ticks. (2, fixed) A replacement that could not be placed (building limit) was still remembered.
describe("Replacer: what it remembers", () => {
    it("remembers each placed replacement with that item's real size", async () => {
        const PlacementSystem = await setUp();
        const { default: items } = await import("@constants/items");
        const before = game!.sent.length;
        game!.handlers.Q(950);
        const placed = placedSince(before);
        expect(placed.length).toBeGreaterThan(0);

        const tick = await currentTick();
        const remembered = PlacementSystem.AutoReplacer.replacements.filter((r) => r.tick === tick);
        expect(remembered).toHaveLength(placed.length);
        for (const r of remembered) expect(r.scale).toBe(items.list[r.id].scale);
    });

    it("refills a second building broken in the same tick", async () => {
        const PlacementSystem = await setUp();
        game!.handlers.Q(950);
        // Leave the 4-per-tick cap out of it: this checks only the Replacer's memory of the first replacement.
        PlacementSystem.totalPlacements = 0;
        const before = game!.sent.length;
        game!.handlers.Q(951); // the wall below us (angle PI/2)
        expect(placedSince(before).length).toBeGreaterThan(0);
    });

    it("blocks only spots next to what it just placed, not the whole map", async () => {
        const PlacementSystem = await setUp();
        const { default: PlacerUtils } = await import("@placing/utils/PlacerUtils");
        const { default: Angle } = await import("@placing/Angle");
        game!.handlers.Q(950);
        const tick = await currentTick();
        const replacements = PlacementSystem.AutoReplacer.replacements;

        const farAway = new Angle(1400, 1400, 50, 0, PIT_TRAP);
        expect(PlacerUtils.filterOverlapWithReplacements(replacements, farAway, tick)).toBe(false);
        // Still blocked: a spot right on top of the first replacement.
        const r = replacements.find((x) => x.tick === tick)!;
        const onTop = new Angle(r.x, r.y, 50, r.angle, PIT_TRAP);
        expect(PlacerUtils.filterOverlapWithReplacements(replacements, onTop, tick)).toBe(true);
    });

    it("remembers nothing when nothing could be placed (building limit full)", async () => {
        const PlacementSystem = await setUp();
        const { default: items } = await import("@constants/items");
        const counts = game!.Client.player.itemCounts;
        counts[items.list[SPIKES].group.id] = PlacementSystem.getPlaceLimit(SPIKES)!;
        counts[items.list[PIT_TRAP].group.id] = PlacementSystem.getPlaceLimit(PIT_TRAP)!;

        const before = game!.sent.length;
        game!.handlers.Q(950);
        expect(placedSince(before)).toEqual([]);
        const tick = await currentTick();
        expect(PlacementSystem.AutoReplacer.replacements.filter((r) => r.tick === tick)).toEqual([]);
    });
});

describe("Replacer: the 4-per-tick cap (M-06)", () => {
    // The count is reset at the end of each tick (ModManager.postTick), so what the Replacer places between two ticks
    // (it runs in the destroy-building packet's handler) counts toward the next tick's cap together with Auto Place.
    it("counts its placements toward the next tick's cap (Auto Place sees them)", async () => {
        const PlacementSystem = await setUp();
        game!.handlers.Q(950);
        const replaced = PlacementSystem.totalPlacements;
        expect(replaced).toBeGreaterThan(0);

        // What Auto Place sees when it picks this tick's spots: the Replacer's placements are still counted.
        let seen = -1;
        const preStart = PlacementSystem.AutoPlacer.preStart.bind(PlacementSystem.AutoPlacer);
        vi.spyOn(PlacementSystem.AutoPlacer, "preStart").mockImplementation((player) => {
            seen = PlacementSystem.totalPlacements;
            preStart(player);
        });
        game!.update();
        expect(seen).toBe(replaced);
    });
});
