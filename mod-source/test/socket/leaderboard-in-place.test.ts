// UPDATE_LEADERBOARD updates its rows in place; the DOM must equal what the old rebuild-everything code produced.
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

type Data = (number | string)[];

/** The previous implementation, kept to compare against: clear the list and build every row again. */
function oldBuild(container: HTMLElement, data: Data, mySID: number, kFormat: (n: number) => string) {
    container.innerHTML = "";
    let placementCounter = 1;
    for (let i = 0; i < data.length; i += 3) {
        const leaderHolder = document.createElement("div");
        leaderHolder.classList.add("leaderboard-item");
        const nameDisplay = document.createElement("div");
        nameDisplay.classList.add("leaderboard-label");
        nameDisplay.innerText = `${placementCounter}. ${data[i + 1] || "unknown"} {${data[i]}}`;
        const leaderScore = document.createElement("div");
        leaderScore.classList.add("leaderboard-score");
        leaderScore.innerText = `${kFormat(data[i + 2] as number)}`;
        if (data[i] == mySID) {
            nameDisplay.classList.add("is-owner");
            leaderScore.classList.add("is-owner");
        }
        leaderHolder.append(nameDisplay, leaderScore);
        container.append(leaderHolder);
        placementCounter++;
    }
}

/** Tag, classes, text and nesting of every element (jsdom keeps innerText as a plain property, so outerHTML alone misses it). */
function snapshot(el: Element): unknown {
    return { tag: el.tagName, cls: el.className, text: (el as HTMLElement).innerText, kids: [...el.children].map(snapshot) };
}

describe("leaderboard in place", () => {
    it("matches the old rebuild for a long list, a shorter reordered one that includes us, and a longer one", async () => {
        game = await startGame();
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
        const { default: kFormat } = await import("@utils/math/kFormat");
        const board = document.getElementById("leaderboard")!;
        const reference = document.createElement("div");

        const lists: Data[] = [
            [7, "a", 50_000, 8, "b", 40_000, ME, "me", 30_000, 9, "", 20_000, 10, "e", 1_500, 11, "f", 900, 12, "g", 800],
            [ME, "me", 90_000, 7, "a", 80, 9, "x", 5],
            [1, "p1", 10, 2, "p2", 9, 3, "p3", 8, 4, "p4", 7, 5, "p5", 6, 6, "p6", 5, 7, "p7", 4, 8, "p8", 3, 9, "p9", 2, ME, "me", 1],
            []
        ];

        for (const data of lists) {
            game.handlers.G(data);
            oldBuild(reference, data, ME, kFormat);
            expect(snapshot(board)).toEqual(snapshot(reference));
        }

        // Rows are reused, not rebuilt.
        game.handlers.G(lists[0]!);
        const row = board.children[0];
        game.handlers.G(lists[1]!);
        expect(board.children[0]).toBe(row);
    });
});
