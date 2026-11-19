// The minimap canvas is redrawn at most 20 times a second, and at once when the player or the death mark changes.
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "./helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

async function setUp() {
    game = await startGame();
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    const { default: renderMinimap } = await import("@rendering/utils/mod/renderMinimap");
    return { Client: game.Client, renderMinimap };
}

describe("renderMinimap throttle", () => {
    it("draws the first frame, then at most every 50 ms", async () => {
        const { renderMinimap } = await setUp();
        expect(renderMinimap(1000)).toBe(true);
        expect(renderMinimap(1016)).toBe(false);
        expect(renderMinimap(1049)).toBe(false);
        expect(renderMinimap(1050)).toBe(true);
        expect(renderMinimap(1066)).toBe(false);
    });

    it("draws at once for a new player or a new death mark", async () => {
        const { Client, renderMinimap } = await setUp();
        expect(renderMinimap(2000)).toBe(true);
        expect(renderMinimap(2001)).toBe(false);
        Client.lastDeath = { x: 5, y: 5 };
        expect(renderMinimap(2002)).toBe(true);
        expect(renderMinimap(2003)).toBe(false);
        Client.player = { ...Client.player } as typeof Client.player;
        expect(renderMinimap(2004)).toBe(true);
    });

    it("draws nothing without a player", async () => {
        const { Client, renderMinimap } = await setUp();
        Client.player = undefined as never;
        expect(renderMinimap(3000)).toBe(false);
    });
});
