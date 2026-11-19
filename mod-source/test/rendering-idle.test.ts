// The world is only drawn while it is playable: not behind the menu, death card or disconnected page.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame } from "./helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

async function setUp() {
    game = await startGame();
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    game.Client.mode = "normal";
    const { default: RendererSystem } = await import("@rendering/RendererSystem");
    const { gameCanvas, mainContext } = await import("@rendering/RenderContext");
    const draws = vi.fn();
    mainContext.fillRect = draws; // the background and the night tint both go through fillRect
    const frame = () => {
        draws.mockClear();
        RendererSystem.renderGame();
        return draws.mock.calls.length;
    };
    const { default: WindowResizer } = await import("@rendering/core/WindowResizer");
    return { Client: game.Client, gameCanvas, frame, WindowResizer, RendererSystem };
}

describe("RendererSystem idle frames", () => {
    it("draws every frame while alive", async () => {
        const { frame } = await setUp();
        expect(frame()).toBeGreaterThan(0);
        expect(frame()).toBeGreaterThan(0);
    });

    it("keeps the last frame (no redraw) once dead", async () => {
        const { Client, frame } = await setUp();
        frame();
        Client.isAlive = false;
        expect(frame()).toBe(0);
        expect(frame()).toBe(0);
        Client.isAlive = true;
        expect(frame()).toBeGreaterThan(0);
    });

    it("redraws once after a resize cleared the canvas, and once when the player is gone", async () => {
        const { Client, gameCanvas, frame, WindowResizer } = await setUp();
        frame();
        Client.isAlive = false;
        expect(frame()).toBe(0);
        // Zoom reset or View Distance while dead: same size, but setting it still clears the canvas.
        const size = [gameCanvas.width, gameCanvas.height];
        WindowResizer.resize();
        expect([gameCanvas.width, gameCanvas.height]).toEqual(size);
        expect(frame()).toBeGreaterThan(0);
        expect(frame()).toBe(0);
        Client.player = undefined as never;
        expect(frame()).toBeGreaterThan(0);
        expect(frame()).toBe(0);
    });

    it("draws the menu backdrop once before any session, then stops", async () => {
        const { Client, frame } = await setUp();
        Client.isAlive = false;
        Client.player = undefined as never;
        expect(frame()).toBeGreaterThan(0);
        expect(frame()).toBe(0);
    });

    it("keeps counting FPS while idle (the FPS and ping display don't freeze)", async () => {
        const { Client, frame, RendererSystem } = await setUp();
        frame();
        Client.isAlive = false;
        const counter = RendererSystem as unknown as { fpsCount: number };
        const before = counter.fpsCount;
        expect(frame()).toBe(0);
        expect(counter.fpsCount).toBe(before + 1);
    });

    it("always draws in replay mode, dead or not", async () => {
        const { Client, frame } = await setUp();
        Client.mode = "replay";
        Client.isAlive = false;
        expect(frame()).toBeGreaterThan(0);
        expect(frame()).toBeGreaterThan(0);
    });
});
