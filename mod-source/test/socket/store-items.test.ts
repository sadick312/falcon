// Store items packet ("5", StoreItemsUpdateEvent): run(type, id, index). index 0 = hats, 1 = accessories.
// type false = we bought it (mark owned, then let Auto Buy react), type true = we equipped it.
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const WINTER_CAP = 15;
const MONKEY_TAIL = 11;

async function start(enable: string[] = []) {
    game = await startGame({ enable });
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    const player = game.Client.player;
    delete player.skins[WINTER_CAP];
    delete player.tails[MONKEY_TAIL];
    return { g: game, player };
}

describe("store items packet", () => {
    it("marks a bought hat as owned without equipping it", async () => {
        const { g, player } = await start();
        const before = player.skinIndex;
        g.handlers["5"](false, WINTER_CAP, 0);
        expect(player.skins[WINTER_CAP]).toBe(true);
        expect(player.skinIndex).toBe(before);
    });

    it("equips a hat", async () => {
        const { g, player } = await start();
        g.handlers["5"](true, WINTER_CAP, 0);
        expect(player.skinIndex).toBe(WINTER_CAP);
    });

    it("uses the accessory slots when index is 1", async () => {
        const { g, player } = await start();
        delete player.skins[MONKEY_TAIL]; // hat 11 also exists; make sure only the accessory slot changes
        g.handlers["5"](false, MONKEY_TAIL, 1);
        expect(player.tails[MONKEY_TAIL]).toBe(true);
        expect(player.skins[MONKEY_TAIL]).toBeFalsy();
        g.handlers["5"](true, MONKEY_TAIL, 1);
        expect(player.tailIndex).toBe(MONKEY_TAIL);
    });

    it("lets Auto Buy continue after a purchase, but not after equipping", async () => {
        const { g, player } = await start(["autoBuy"]);
        player.points = 5000;
        player.tails[MONKEY_TAIL] = true;

        let before = g.sent.length;
        g.handlers["5"](true, WINTER_CAP, 0);
        expect(g.sent.slice(before).filter((p) => p.type === "c" && p.args[0] === true)).toEqual([]);

        before = g.sent.length;
        g.handlers["5"](false, MONKEY_TAIL, 1);
        const buys = g.sent.slice(before).filter((p) => p.type === "c" && p.args[0] === true);
        expect(buys.map((p) => [p.args[1], p.args[2]])).toEqual([[WINTER_CAP, false]]);
    });
});
