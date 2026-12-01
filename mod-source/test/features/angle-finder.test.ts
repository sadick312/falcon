// Feature #22, Angle Finder (AngleFinder, Angle, AngleGrader): works out which directions around a player are free
// for a spike or a trap (each nearby building and the river block an arc), spreads "Angle Finder Level"'s budget of
// sample angles over the free arcs, and has the graders score each one.
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const MAP_CENTER = 7200;
const RIVER_HALF_WIDTH = 362; // 1.8.2: riverWidth 724

interface Building {
    angle: number;
    distance: number;
}

/** Returns the free spots the finder offers around us (no grading), and the buildings it had to avoid. */
async function find(buildings: Building[] = [], y = 3000) {
    const { LIST_ID_MAP, default: items } = await import("@constants/items");
    game = await startGame();
    game.spawn({ sid: ME, x: 1000, y, weaponIndex: 5 });
    game.spawn({ sid: 2, x: 4000, y: 4000 });
    game.setLoadout([5], [0, 3, 6, 10, 15]);
    const objects = buildings.map((b, i) => ({
        sid: 900 + i,
        x: 1000 + Math.cos(b.angle) * b.distance,
        y: y + Math.sin(b.angle) * b.distance,
        itemId: LIST_ID_MAP.SPIKES,
        owner: 2
    }));
    game.addObjects(objects);
    game.update();
    game.update();

    const { default: AngleFinder } = await import("@placing/AngleFinder");
    const count = AngleFinder.compute(game.Client.player, { grade: false });
    const spots = AngleFinder.angleBuffer.slice(0, count);
    const buildingScale = items.list[LIST_ID_MAP.SPIKES].scale;
    const overlapping = spots.filter((s) => objects.some((o) => Math.hypot(s.x - o.x, s.y - o.y) < s.scale + buildingScale - 0.1));
    return { spots, overlapping };
}

describe("Angle Finder", () => {
    it("offers spikes and traps all around us in the open", async () => {
        const { spots } = await find();
        expect(spots.some((s) => s.isTrap)).toBe(true);
        expect(spots.some((s) => s.isSpike)).toBe(true);
        // Spread over the whole circle: some in every quarter.
        for (let q = 0; q < 4; q++) {
            expect(spots.some((s) => s.angle >= (q * Math.PI) / 2 && s.angle < ((q + 1) * Math.PI) / 2)).toBe(true);
        }
    });

    it("never offers a spot that overlaps a building", async () => {
        const { spots, overlapping } = await find([
            { angle: 0, distance: 150 },
            { angle: 2, distance: 140 }
        ]);
        expect(spots.length).toBeGreaterThan(0);
        expect(overlapping).toEqual([]);
        // The building straddling angle 0 blocks both sides of it.
        expect(spots.some((s) => Math.cos(s.angle) > 0.99)).toBe(false);
    });

    it("still avoids every building in a crowded base", async () => {
        // 40 buildings all around us: the old buffer filled up after about 30 arcs, ignored the rest, and offered
        // spots on top of them.
        const crowded = Array.from({ length: 40 }, (_, i) => ({ angle: (i * 2 * Math.PI) / 40, distance: i % 2 ? 170 : 150 }));
        const { overlapping } = await find(crowded);
        expect(overlapping).toEqual([]);
    });

    /** The game's rule (1.8.2 checkItemLocation): refused when the centre's y is inside the band. */
    const inRiver = (y: number) => Math.abs(y - MAP_CENTER) <= RIVER_HALF_WIDTH;

    it("allows spots just outside the river, as the game does (P13)", async () => {
        // We stand 100 north of the river band. A spot straight down lands about 15 short of the band. Falcon used to
        // model the river as a circle of 362 + the building's size, and refused it.
        const { spots } = await find([], MAP_CENTER - RIVER_HALF_WIDTH - 100);
        expect(spots.some((s) => Math.sin(s.angle) > 0.99)).toBe(true);
        expect(spots.some((s) => Math.sin(s.angle) < -0.99)).toBe(true);
        expect(spots.filter((s) => inRiver(s.y))).toEqual([]);
    });

    it("near the river, offers only spots outside the band", async () => {
        // 40 north of the band: straight down lands in the river, sideways and up don't.
        const { spots } = await find([], MAP_CENTER - RIVER_HALF_WIDTH - 40);
        expect(spots.length).toBeGreaterThan(0);
        expect(spots.filter((s) => inRiver(s.y))).toEqual([]);
        expect(spots.some((s) => Math.sin(s.angle) > 0.99)).toBe(false);
        expect(spots.some((s) => Math.abs(Math.cos(s.angle)) > 0.99)).toBe(true);
    });

    it("standing in the river near its edge, offers spots that land outside it", async () => {
        // 20 inside the band: Falcon used to refuse every direction here.
        const { spots } = await find([], MAP_CENTER - RIVER_HALF_WIDTH + 20);
        expect(spots.length).toBeGreaterThan(0);
        expect(spots.filter((s) => inRiver(s.y))).toEqual([]);
        expect(spots.every((s) => Math.sin(s.angle) < 0)).toBe(true);
    });

    it("offers nothing in the middle of the river", async () => {
        expect((await find([], MAP_CENTER)).spots).toEqual([]);
    });

    /** The spots of one call, as plain numbers (angleBuffer is reused by the next call). */
    async function spotsOf(options: object) {
        const { default: AngleFinder } = await import("@placing/AngleFinder");
        const count = AngleFinder.compute(game!.Client.player, options);
        return AngleFinder.angleBuffer.slice(0, count).map((s) => [s.x, s.y, s.angle, s.id, s.preplace]);
    }

    /** Builds the scene, marks every third building as about to break, and returns the full pass's spots. */
    async function sceneWithBreakingBuildings(buildings: Building[]) {
        await find(buildings);
        const { default: ObjectManager } = await import("@core/logic/ObjectManager");
        for (const obj of ObjectManager.allObjects) if (obj.sid >= 900 && obj.sid % 3 === 0) obj.willBreak = true;
        return spotsOf({ spike: true });
    }

    it("reusing the preplace call's object pass gives exactly the spots of a full pass", async () => {
        // PlayerPlacementManager calls with preplace, then without; the second call reuses the first one's pass.
        const ring = Array.from({ length: 6 }, (_, i) => ({ angle: (i * 2 * Math.PI) / 6 + 0.1, distance: 160 + (i % 3) * 30 }));
        const full = await sceneWithBreakingBuildings(ring);
        expect(full.length).toBeGreaterThan(0);

        await spotsOf({ spike: true, preplace: true });
        expect(await spotsOf({ spike: true, reusePreplacePass: true })).toEqual(full);
    });

    it("does the full pass when another call came in between, or the options differ", async () => {
        const ring = Array.from({ length: 5 }, (_, i) => ({ angle: (i * 2 * Math.PI) / 5, distance: 170 }));
        const full = await sceneWithBreakingBuildings(ring);
        expect(full.length).toBeGreaterThan(0);

        await spotsOf({ spike: true, preplace: true });
        await spotsOf({ grade: false });
        expect(await spotsOf({ spike: true, reusePreplacePass: true })).toEqual(full);

        await spotsOf({ trap: true, preplace: true });
        expect(await spotsOf({ spike: true, reusePreplacePass: true })).toEqual(full);
    });

    it("gives the full pass's spots in a base crowded enough to hit the interval limit", async () => {
        // The full pass stops at the limit, and where it stops depends on the order; the reuse must not differ.
        const crowded = Array.from({ length: 70 }, (_, i) => ({ angle: (i * 2 * Math.PI) / 70, distance: 130 + (i % 4) * 30 }));
        const full = await sceneWithBreakingBuildings(crowded);

        await spotsOf({ spike: true, preplace: true });
        expect(await spotsOf({ spike: true, reusePreplacePass: true })).toEqual(full);
    });

    it("at the map corner, offers only spots the game's placement check allows", async () => {
        // 1.8.2's checkItemLocation (ObjectManager.checkItem) refuses overlaps and the river band only; it has no
        // map-edge rule, so spots past the border are allowed too. With buildings along both edges, every offered
        // spot must still pass it.
        const { LIST_ID_MAP, default: items } = await import("@constants/items");
        game = await startGame();
        game.spawn({ sid: ME, x: 40, y: 40, weaponIndex: 5 });
        game.spawn({ sid: 2, x: 4000, y: 4000 });
        game.setLoadout([5], [0, 3, 6, 10, 15]);
        game.addObjects([
            { sid: 900, x: 150, y: 30, itemId: LIST_ID_MAP.SPIKES, owner: 2 },
            { sid: 901, x: 30, y: 150, itemId: LIST_ID_MAP.SPIKES, owner: 2 }
        ]);
        game.update();
        game.update();

        const { default: AngleFinder } = await import("@placing/AngleFinder");
        const { default: ObjectManager } = await import("@core/logic/ObjectManager");
        const count = AngleFinder.compute(game.Client.player, { grade: false });
        const spots = AngleFinder.angleBuffer.slice(0, count);

        expect(spots.length).toBeGreaterThan(0);
        expect(spots.every((s) => Number.isFinite(s.x) && Number.isFinite(s.y))).toBe(true);
        expect(spots.filter((s) => !ObjectManager.checkItem(s.x, s.y, items.list[s.id]!.scale, s.id))).toEqual([]);
        // Both buildings block their side: nothing straight right along the top edge or straight down the left one.
        expect(spots.some((s) => Math.abs(s.angle) < 0.2 || Math.abs(s.angle - Math.PI * 2) < 0.2)).toBe(false);
        expect(spots.some((s) => Math.abs(s.angle - Math.PI / 2) < 0.2)).toBe(false);
    });
});

describe("Angle Finder: interval buffers (H-03)", () => {
    // Checked 1 Dec 2026: with sorted lists (as the merge step gives) a full buffer drops the highest arcs, the safe
    // direction (fewer spots offered, never a blocked one).
    it("never grows a shrunk interval list past its buffer, so no NaN arcs come out", async () => {
        game = await startGame();
        const { default: AngleFinder } = await import("@core/mod/combat/placing/AngleFinder");
        type Ctx = Record<string, Float32Array | number>;
        const finder = AngleFinder as unknown as { shrinkInterval(ctx: Ctx, a: string, ai: string, b: string, bi: string): void };

        // 40 open arcs, each cut in two by a small blocked arc: 80 pieces, more than the 64 the buffers hold.
        const size = 128;
        const open = new Float32Array(size);
        const invalid = new Float32Array(size);
        const step = (Math.PI * 2) / 40;
        for (let i = 0; i < 40; i++) {
            open[i * 2] = i * step;
            open[i * 2 + 1] = i * step + step * 0.8;
            invalid[i * 2] = i * step + step * 0.3;
            invalid[i * 2 + 1] = i * step + step * 0.4;
        }
        const ctx: Ctx = { open, openIndex: 80, invalid, invalidIndex: 80 };
        finder.shrinkInterval(ctx, "open", "openIndex", "invalid", "invalidIndex");

        const count = ctx.openIndex as number;
        expect(count).toBeLessThanOrEqual(size);
        for (let i = 0; i < count; i++) expect(Number.isNaN(open[i])).toBe(false);
        // What is left never overlaps a blocked arc.
        for (let i = 0; i < count; i += 2) {
            for (let j = 0; j < 80; j += 2) {
                expect(open[i + 1]! <= invalid[j]! || open[i]! >= invalid[j + 1]!).toBe(true);
            }
        }
    });
});
