// Hidden settings: not drawn anywhere in the menu, but they still load, save, export and default as before.
import Menu, { menuContent } from "@menu/Menu";
import type { IMenuItem } from "@menu/Menu";
import { beforeAll, describe, expect, it } from "vitest";

const HIDDEN = [
    "instaUsesEnemyHealth",
    "empAwareInstas",
    "syncHitsUseHealth",
    "exactThreatReload",
    "exactTrapDistance",
    "resyncPredictedSpeed",
    "exactBreakHits",
    "rememberSentEquips",
    "angelWingsRegen",
    "upgradeManualWait",
    "sendMovementInstantly",
    "tickShotWindow",
    "autoBreak:debugHud",
    "autoBreak:realHitDamage",
    "trapBreakAnyAngle",
    "showHatDecision",
    "reloadBars:hud",
    "combatDebugLog",
    "placeAtNextPosition",
    "instaShotLead",
    "defenceBlockCombos",
    "patternRecTickTimer",
    "packetRateGuard",
    "dropOnBacklog",
    "lagBlocksCombos"
];

let defaults: Record<string, unknown>;

beforeAll(async () => {
    await Menu.init();
    defaults = Object.fromEntries(HIDDEN.map((id) => [id, Menu.itemMap[id]!.status]));
});

describe("hidden settings", () => {
    it("flags exactly the approved ids and they all exist", () => {
        const flagged = Object.values(Menu.itemMap)
            .filter((item) => item.hidden)
            .map((item) => item.id)
            .sort();
        expect(flagged).toEqual([...HIDDEN].sort());
    });

    it("have primitive defaults, so Menu.isHidden can compare them with ===", () => {
        for (const id of HIDDEN) expect(["boolean", "number", "string"], id).toContain(typeof defaults[id]);
    });

    it("are not drawn in any tab, group or dropdown", () => {
        const labels = new Set<string>();
        const walk = (items: IMenuItem[]) => {
            Menu.renderItems(items);
            for (const el of Menu.contentElement.querySelectorAll(".menuItemLabel")) labels.add(el.textContent?.trim() ?? "");
            for (const item of items) if (item.settings) walk(item.settings);
        };
        for (const items of Object.values(menuContent)) walk(items as IMenuItem[]);
        for (const id of HIDDEN) expect(labels.has(Menu.itemMap[id]!.label), id).toBe(false);
        expect(labels.has(Menu.itemMap.pingAwareDefense!.label)).toBe(true);
    });

    it("keep their default and return a saved value from getValue", async () => {
        for (const id of HIDDEN) expect(Menu.getValue(id), id).toBe(defaults[id]);

        await Menu.applySettings({ tickShotWindow: !defaults.tickShotWindow, combatDebugLog: !defaults.combatDebugLog });
        expect(Menu.getValue("tickShotWindow")).toBe(!defaults.tickShotWindow);
        expect(Menu.getValue("combatDebugLog")).toBe(!defaults.combatDebugLog);
        await Menu.applySettings({ tickShotWindow: defaults.tickShotWindow, combatDebugLog: defaults.combatDebugLog });
    });

    it("never show in Favorites, even when starred", () => {
        const item = Menu.itemMap.exactThreatReload!;
        item.isFavorited = true;
        document.getElementById("menuTab:0")!.click();
        expect(Menu.contentElement.textContent).not.toContain(item.label);
        expect(Menu.currentItem).toBeUndefined();
        item.isFavorited = false;
    });

    it("stay in collected settings and survive an export/import round trip", async () => {
        const collected = Menu.collectSettings();
        for (const id of HIDDEN) expect(Object.hasOwn(collected, id), id).toBe(true);

        Menu.setValue("autoSaveSettings", true);
        const flipped = !defaults.exactBreakHits;
        await Menu.applySettings({ exactBreakHits: flipped });
        expect(JSON.parse(localStorage.getItem("falcon-settings")!).exactBreakHits).toBe(flipped);
        await Menu.applySettings({ exactBreakHits: defaults.exactBreakHits });
        Menu.setValue("autoSaveSettings", false);
    });
});

describe("hidden settings that are off their default", () => {
    const labelsShown = () => {
        Menu.renderItems(menuContent.defense as IMenuItem[]);
        const all = new Set<string>();
        const walk = (items: IMenuItem[]) => {
            Menu.renderItems(items);
            for (const el of Menu.contentElement.querySelectorAll(".menuItemLabel")) all.add(el.textContent?.trim() ?? "");
            for (const item of items) if (item.settings) walk(item.settings);
        };
        for (const items of Object.values(menuContent)) walk(items as IMenuItem[]);
        return all;
    };

    it("a hidden toggle saved on is drawn, can be turned off and stays off, then hides again", async () => {
        const id = "tickShotWindow";
        const item = Menu.itemMap[id]!;
        expect(defaults[id]).toBe(false);
        Menu.setValue("autoSaveSettings", true);

        await Menu.applySettings({ [id]: true });
        expect(labelsShown().has(item.label)).toBe(true);

        Menu.setValue(id, false); // what clicking the toggle does
        expect(Menu.getValue(id)).toBe(false);
        expect(JSON.parse(localStorage.getItem("falcon-settings")!)[id]).toBe(false);

        await Menu.loadSettings(JSON.parse(localStorage.getItem("falcon-settings")!));
        expect(labelsShown().has(item.label)).toBe(false);
        Menu.setValue("autoSaveSettings", false);
    });

    it("a hidden toggle whose default is on stays hidden", () => {
        // No hidden toggle ships on by default, so make one: value == default means hidden.
        const item = Menu.itemMap.combatDebugLog!;
        const store = (Menu as unknown as { defaults: Record<string, unknown> }).defaults;
        const [oldStatus, oldDefault] = [item.status, store.combatDebugLog];
        item.status = true;
        store.combatDebugLog = true;
        expect(labelsShown().has(item.label)).toBe(false);
        item.status = oldStatus;
        store.combatDebugLog = oldDefault;
    });
});
