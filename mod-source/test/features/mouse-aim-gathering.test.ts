// Auto-gather by hand (E). In normal play Falcon sends no aim of its own unless an attack, break or grind aims for
// you, so E-gathering swings in whatever direction was last sent.
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const pressE = () => document.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyE", keyCode: 69, bubbles: true }));
const mouseAt = (x: number, y: number) => document.getElementById("game-canvas")!
    .dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: y, bubbles: true }));

async function play(enable: string[]) {
    game = await startGame({ enable });
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    game.setLoadout([5], [0, 3, 6, 10]);
    game.update();
    game.sent.length = 0;
    // Mouse straight below the screen centre: aim pi / 2.
    mouseAt(window.innerWidth / 2, window.innerHeight / 2 + 100);
    return game;
}

const aims = () => game!.sent.filter(p => p.type === "D").map(p => p.args[0] as number);

describe("E auto-gather", () => {
    it("E-gathering sends no aim", async () => {
        await play([]);
        pressE();
        game!.update();
        game!.update();
        expect(aims()).toEqual([]);
    });

    it("resets on death, like the server", async () => {
        await play([]);
        pressE();
        const { default: CombatController } = await import("@core/mod/combat/core/CombatController");
        expect(CombatController.manualGather).toBe(true);
        game!.handlers.P();
        expect(CombatController.manualGather).toBe(false);
    });
});
