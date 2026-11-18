// On death (KILL_PLAYER) and on a new session (endPreviousSession) the upgrade bar forgets its state: the waiting
// Spend Every Point pick, the clicked Classic combo, and the shown bar. A later UPDATE_UPGRADES shows the bar as usual.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => {
    document.documentElement.removeAttribute("uhohboring");
    game?.done();
});

const KATANA = 4,
    MUSKET = 15,
    POLEARM = 5,
    GREAT_HAMMER = 10;
const ITEMS = [0, 3, 6, 10];
const holder = () => document.getElementById("upgrade-holder")!;
const counter = () => document.getElementById("upgrade-counter")!;
const upgradesSent = () => game!.sent.filter((s) => s.type === "H").map((s) => s.args[0]);

async function spawned(options: Parameters<typeof startGame>[0], weapons: number[]) {
    game = await startGame(options);
    game.spawn({ sid: ME, x: 1000, y: 1000 });
    game.setLoadout(weapons, ITEMS);
    // No packet log download on death.
    document.documentElement.setAttribute("uhohboring", "");
    return game;
}

const SPEND_ALL = { enable: ["autoUpgrade", "upgradeSpendAll"], settings: { upgradeAge6: -1, upgradeManualWait: 10 } };

function clickCombo(...names: string[]) {
    const button = [...document.querySelectorAll<HTMLElement>("#upgrade-holder .classic-combo")].find((b) =>
        names.every((n) => b.textContent!.includes(n))
    )!;
    button.click();
}

describe("upgrade bar reset", () => {
    it("death: drops the waiting pick and hides the bar; the next U shows it again", async () => {
        const g = await spawned(SPEND_ALL, [POLEARM]);
        g.handlers.U(1, 6); // Manual weapon age: a fallback pick waits 10 s
        expect(holder().style.display).toBe("flex");

        g.handlers.P();
        expect(holder().style.display).toBe("none");
        expect(counter().style.display).toBe("none");
        g.Client.player.upgradePoints = 1; // even with the point still unspent, nothing is sent
        g.Client.player.upgrAge = 6;
        vi.advanceTimersByTime(20_000);
        expect(upgradesSent()).toEqual([]);

        g.handlers.U(1, 6);
        expect(holder().style.display).toBe("flex");
        expect(counter().style.display).toBe("block");
        expect(counter().innerHTML).toBe("SELECT ITEMS (1)");
    });

    it("death: forgets the clicked Classic combo", async () => {
        const g = await spawned({ enable: ["classicUpgrades"] }, [POLEARM, GREAT_HAMMER]);
        g.handlers.U(1, 8);
        clickCombo("Katana", "Musket");
        expect(upgradesSent()).toEqual([KATANA]);

        g.handlers.P();
        expect(holder().style.display).toBe("none");

        g.setLoadout([KATANA, GREAT_HAMMER], ITEMS);
        g.handlers.U(1, 9);
        expect(upgradesSent()).toEqual([KATANA]); // no musket from the old life's combo
        expect(holder().style.display).toBe("flex");
        expect(document.getElementById(`upgrade-item-${MUSKET}`)).not.toBeNull();
    });

    it("new session: forgets the clicked combo and hides the bar", async () => {
        const g = await spawned({ enable: ["classicUpgrades"] }, [POLEARM, GREAT_HAMMER]);
        g.handlers.U(1, 8);
        clickCombo("Katana", "Musket");
        const { endPreviousSession } = await import("@core/GameSession");
        const { default: updateUpgrades } = await import("@core/events/updateUpgrades");

        expect(endPreviousSession()).toBe(true);
        expect(holder().style.display).toBe("none");
        expect(counter().style.display).toBe("none");

        g.Client.player = { items: ITEMS, weapons: [KATANA, GREAT_HAMMER], upgradePoints: 1, upgrAge: 9 } as never;
        updateUpgrades(1, 9);
        expect(upgradesSent()).toEqual([KATANA]);
        expect(holder().style.display).toBe("flex");
    });
});
