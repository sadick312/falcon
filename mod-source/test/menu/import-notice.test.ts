// The import report (renamed / dropped / defaulted, computed from what happened) and its chat log notice.
import Menu from "@menu/Menu";
import { ORIGINAL_KEYBINDS_KEY, SETTINGS_VERSION, SETTINGS_VERSION_KEY, formatImportNotice, newImportReport } from "@menu/settingsVersion";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

beforeAll(async () => { await Menu.init(); });
afterEach(() => { localStorage.clear(); });

const lastLog = () => Menu.chatLogs.at(-1)?.msg;

describe("settings import notice", () => {
    it("lists a renamed original keybind id and a dropped unknown one", async () => {
        localStorage.setItem(ORIGINAL_KEYBINDS_KEY, JSON.stringify({ eat: "KeyG", noSuchAction: "KeyH" }));
        const before = Menu.chatLogs.length;
        localStorage.setItem("falcon-settings", JSON.stringify({ [SETTINGS_VERSION_KEY]: 2 }));
        const r = await Menu.loadSettings(); // own settings: only these import the old keybinds
        expect(r.renamed).toContainEqual({ from: "eat", to: "keybind:macroFood" });
        expect(r.dropped).toEqual(["noSuchAction"]);
        expect(Menu.chatLogs.length).toBe(before + 1);
        expect(lastLog()).toMatch(/1 renamed \(eat -> keybind:macroFood\), 1 dropped \(noSuchAction\)/);
    });

    it("lists unknown ids and misfitting values, and never counts them as imported", async () => {
        const toggle = Object.values(Menu.itemMap).find(i => i.type === "toggle")!;
        const r = await Menu.loadSettings({ [SETTINGS_VERSION_KEY]: SETTINGS_VERSION, notASetting: 1, [toggle.id]: "yes" });
        expect(r).toMatchObject({ imported: 0, dropped: ["notASetting"], defaulted: [toggle.id] });
        expect(lastLog()).toContain("0 imported");
    });

    it("shows no notice for a clean import", async () => {
        const toggle = Object.values(Menu.itemMap).find(i => i.type === "toggle")!;
        const before = Menu.chatLogs.length;
        const r = await Menu.loadSettings({ [SETTINGS_VERSION_KEY]: SETTINGS_VERSION, [toggle.id]: toggle.status });
        expect(r).toEqual({ imported: 1, renamed: [], dropped: [], defaulted: [] });
        expect(Menu.chatLogs.length).toBe(before);
    });

    it("shortens long lists to 5 names", () => {
        const r = { ...newImportReport(), dropped: ["a", "b", "c", "d", "e", "f", "g"] };
        expect(formatImportNotice(r)).toContain("7 dropped (a, b, c, d, e, ...and 2 more)");
    });
});
