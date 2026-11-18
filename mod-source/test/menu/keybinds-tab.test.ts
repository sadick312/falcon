// The restored Keybinds tab (original Falcon's look and grouping) and importing the original Falcon's keybinds
// ("falcon-keybinds") in the version 3 settings migration.
import Menu from "@menu/Menu";
import Keybinds from "@menu/Keybinds";
import { KEYBIND_DEFAULTS, type KeybindId } from "@menu/content/keybinds";
import { readAlwaysSavedSettings } from "@menu/persistentSettings";
import { menuTabs } from "@menu/content/tabs";
import { utilitySettings } from "@menu/content/utility";
import { ORIGINAL_KEYBINDS_KEY, SETTINGS_VERSION, SETTINGS_VERSION_KEY, migrateSettings } from "@menu/settingsVersion";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

let initial: Record<string, unknown>;

beforeAll(async () => {
    await Menu.init();
    initial = Object.fromEntries(Object.entries(Menu.itemMap).map(([id, item]) => [id, item.status]));
});

afterEach(() => {
    for (const [id, status] of Object.entries(initial)) Menu.itemMap[id]!.status = status;
    localStorage.clear();
});

describe("Keybinds tab", () => {
    it("sits between Configs and Experimentals, like the original", () => {
        const labels = menuTabs.map((tab) => tab.label);
        expect(labels.indexOf("Keybinds")).toBe(labels.indexOf("Configs") + 1);
        expect(labels[labels.indexOf("Keybinds") + 1]).toBe("Experimentals");
        // The Console tab's index is used by the chat log; it must not move.
        expect(labels[5]).toBe("Console");
    });

    it("renders the Combat / Placement / Utility headings and one key button per action", () => {
        document.getElementById(`menuTab:${menuTabs.findIndex((tab) => tab.label === "Keybinds")}`)!.click();
        const content = Menu.contentElement;
        expect([...content.querySelectorAll(".keybindCategory")].map((h) => h.textContent)).toEqual(["Combat", "Placement", "Utility"]);
        expect([...content.querySelectorAll("button.keybindButton")].map((b) => b.textContent)).toEqual([
            "Reset all",
            "Left Click",
            "R",
            "T",
            "G",
            "Space",
            "ShiftLeft",
            "None", // tank, insta, one tick, auto break manual, bull spam, override, resume automation
            "Q",
            "F",
            "V",
            "H",
            "K",
            "None",
            "Z", // eat, trap, spike, seven, spawn pads, wall, auto mill
            "E",
            "Equal",
            "Space" // auto gather, reset zoom, replay pause
        ]);
        document.getElementById("menuTab:1")!.click();
    });

    it("the Utility tab no longer has its own Keybinds group", () => {
        expect(utilitySettings.some((item) => item.label === "Keybinds")).toBe(false);
    });

    it("a moved macro keeps its setting id, so a saved binding still loads", async () => {
        await Menu.loadSettings({ [SETTINGS_VERSION_KEY]: 2, "keybind:macroTrap": "KeyN" });
        expect(Keybinds.get("macroTrap")).toBe("KeyN");
    });
});

describe("importing the original Falcon's keybinds", () => {
    const storeOld = (value: string) => localStorage.setItem(ORIGINAL_KEYBINDS_KEY, value);

    it("converts plain keys to the current ids and leaves the old key in place", () => {
        const old = JSON.stringify({
            eat: "KeyC",
            placeTrap: "KeyX",
            place7th: "",
            autoInsta: "KeyY",
            replayPause: "KeyP",
            autoMill: "KeyZ",
            bullSpam: "KeyB"
        });
        storeOld(old);
        const data = migrateSettings({ classicHats: false }, true);
        expect(data).toEqual({
            classicHats: false,
            "keybind:macroFood": "KeyC",
            "keybind:macroTrap": "KeyX",
            "keybind:macroSeven": "",
            "keybind:autoInsta": "KeyY",
            "keybind:replayPause": "KeyP",
            "keybind:autoMill": "KeyZ",
            "keybind:bullSpam": "KeyB"
        });
        expect(localStorage.getItem(ORIGINAL_KEYBINDS_KEY)).toBe(old);
    });

    it("imports Toggle Attacking and Override, mouse buttons included", () => {
        storeOld(JSON.stringify({ tankSpam: "Mouse2", override: "KeyX" }));
        expect(migrateSettings({}, true)).toEqual({ "keybind:tankSpam": "Mouse2", "keybind:override": "KeyX" });
    });

    it("skips actions with no equivalent, other mouse buttons and Shift combos", () => {
        storeOld(
            JSON.stringify({
                tankSpam: "Shift+KeyA",
                reloadSprites: "Shift+KeyZ",
                chat: "Enter",
                placeSpike: "Mouse2",
                resetZoom: "Shift+Equal",
                unknownAction: "KeyU",
                autoGather: 5
            })
        );
        expect(migrateSettings({}, true)).toEqual({});
    });

    it("imports a bullSpam mouse binding as nothing", () => {
        storeOld(JSON.stringify({ bullSpam: "Mouse0" }));
        expect(migrateSettings({}, true)).toEqual({});
    });

    it("only for this browser's own settings: a saved or imported old config doesn't take this browser's keys", async () => {
        storeOld(JSON.stringify({ eat: "KeyC" }));
        expect(migrateSettings({ classicHats: false })).toEqual({ classicHats: false });
        await Menu.applySettings({ [SETTINGS_VERSION_KEY]: 2, classicHats: false });
        expect(Keybinds.get("macroFood")).toBe("KeyQ");
    });

    it("ignores invalid JSON and non-object data", () => {
        for (const bad of ["{not json", "null", '["KeyF"]', '"KeyF"']) {
            storeOld(bad);
            expect(migrateSettings({}, true)).toEqual({});
        }
    });

    it("does nothing when settings already hold a keybind, or are already at the current version", () => {
        storeOld(JSON.stringify({ eat: "KeyC", placeTrap: "KeyX" }));
        expect(migrateSettings({ "keybind:macroSpike": "KeyB" }, true)).toEqual({ "keybind:macroSpike": "KeyB" });
        expect(migrateSettings({ [SETTINGS_VERSION_KEY]: SETTINGS_VERSION }, true)).toEqual({});
        // Running it again on its own output changes nothing.
        const once = migrateSettings({}, true);
        expect(migrateSettings({ ...once, [SETTINGS_VERSION_KEY]: SETTINGS_VERSION }, true)).toEqual(once);
    });

    it("on load, the imported keys are used", async () => {
        storeOld(JSON.stringify({ eat: "KeyC", autoInsta: "KeyY" }));
        await Menu.loadSettings();
        expect(Keybinds.get("macroFood")).toBe("KeyC");
        expect(Keybinds.get("autoInsta")).toBe("KeyY");
        expect(Keybinds.get("macroTrap")).toBe("KeyF");
    });
});

describe("capturing a key", () => {
    const press = (code: string) => window.dispatchEvent(new KeyboardEvent("keydown", { code, bubbles: true, cancelable: true }));

    it("takes a free key but ignores keys the game always uses", () => {
        document.getElementById(`menuTab:${menuTabs.findIndex((tab) => tab.label === "Keybinds")}`)!.click();
        // Re-found each time: a capture redraws the tab.
        const button = () => Menu.contentElement.querySelectorAll<HTMLButtonElement>("button.keybindButton")[2]!;
        for (const code of ["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowLeft", "Enter", "Escape"]) {
            button().click();
            press(code);
            expect(Keybinds.get("autoInsta")).toBe("KeyR");
        }
        button().click();
        press("KeyJ");
        expect(Keybinds.get("autoInsta")).toBe("KeyJ");
    });
});

describe("Reset all", () => {
    it("puts every keybind back to its default, saves and redraws", () => {
        document.getElementById(`menuTab:${menuTabs.findIndex((tab) => tab.label === "Keybinds")}`)!.click();
        Menu.itemMap["keybind:autoInsta"]!.status = "KeyJ";
        Menu.itemMap["keybind:macroWall"]!.status = "KeyB";
        Menu.itemMap["keybind:bullSpam"]!.status = "";
        const reset = [...Menu.contentElement.querySelectorAll<HTMLButtonElement>("button.keybindButton")].find(
            (b) => b.textContent === "Reset all"
        )!;
        reset.click();
        for (const id of Object.keys(KEYBIND_DEFAULTS) as KeybindId[]) expect(Keybinds.get(id)).toBe(KEYBIND_DEFAULTS[id]);
        const saved = readAlwaysSavedSettings();
        expect(saved["keybind:autoInsta"]).toBe("KeyR");
        expect(saved["keybind:macroWall"]).toBe("");
        expect(Menu.contentElement.querySelectorAll("button.keybindButton")[2]!.textContent).toBe("R");
        document.getElementById("menuTab:1")!.click();
    });
});

describe("duplicate keys", () => {
    const openTab = () => document.getElementById(`menuTab:${menuTabs.findIndex((tab) => tab.label === "Keybinds")}`)!.click();
    const marked = () => [...Menu.contentElement.querySelectorAll<HTMLButtonElement>("button.keybindConflict")].map((b) => b.textContent);

    it("marks both buttons red when two actions share a key", () => {
        Menu.itemMap["keybind:bullSpam"]!.status = "KeyQ";
        openTab();
        expect(marked()).toEqual(["Q", "Q"]); // bull spam, eat
        const title = Menu.contentElement.querySelector<HTMLButtonElement>("button.keybindConflict")!.title;
        expect(title).toBe("Also used by: Eat Food (hold)");
        document.getElementById("menuTab:1")!.click();
    });

    it("never marks Pause Packet Replay (replays only): the default Space / Space shows no red", () => {
        openTab();
        expect(Keybinds.get("bullSpam")).toBe(Keybinds.get("replayPause"));
        expect(marked()).toEqual([]);
        document.getElementById("menuTab:1")!.click();
    });

    it("updates every button after capturing a key, and never counts unbound", () => {
        Menu.itemMap["keybind:replayPause"]!.status = "KeyP";
        Menu.itemMap["keybind:macroSpawnPad"]!.status = "";
        openTab();
        expect(marked()).toEqual([]); // macroWall and macroSpawnPad both unbound: not a duplicate
        const insta = Menu.contentElement.querySelectorAll<HTMLButtonElement>("button.keybindButton")[2]!;
        insta.click();
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyF", bubbles: true, cancelable: true }));
        expect(marked()).toEqual(["F", "F"]); // insta and trap
        document.getElementById("menuTab:1")!.click();
    });
});

describe("capturing a mouse button or Shift", () => {
    const keyButton = (label: string) =>
        [...Menu.contentElement.querySelectorAll<HTMLButtonElement>("button.keybindButton")].find((b) =>
            b.getAttribute("aria-label")?.startsWith(label + ":")
        )!;
    const realClick = (target: HTMLElement, button = 0) => {
        target.dispatchEvent(new MouseEvent("mousedown", { button, bubbles: true }));
        target.dispatchEvent(new MouseEvent("mouseup", { button, bubbles: true }));
        target.dispatchEvent(new MouseEvent("click", { button, bubbles: true }));
    };

    it("ignores the click that started waiting, then takes a mouse button pressed on it", () => {
        vi.useFakeTimers();
        try {
            document.getElementById(`menuTab:${menuTabs.findIndex((tab) => tab.label === "Keybinds")}`)!.click();
            realClick(keyButton("Eat Food (hold)"));
            expect(Keybinds.get("macroFood")).toBe("KeyQ");
            expect(keyButton("Eat Food (hold)").classList.contains("keybindCapturing")).toBe(true);

            // The press's own click lands on the old button and doesn't start waiting again; the redraw comes after.
            const old = keyButton("Eat Food (hold)");
            realClick(old, 1);
            expect(Keybinds.get("macroFood")).toBe("Mouse1");
            expect(old.classList.contains("keybindCapturing")).toBe(false);
            vi.runAllTimers();
            expect(old.isConnected).toBe(false);
            expect(keyButton("Eat Food (hold)").textContent).toBe("Middle Click");
            expect(keyButton("Eat Food (hold)").classList.contains("keybindCapturing")).toBe(false);
            document.getElementById("menuTab:1")!.click();
        } finally {
            vi.useRealTimers();
        }
    });

    it("a pressed-once action ignores mouse buttons and keeps waiting for a key", () => {
        vi.useFakeTimers();
        try {
            document.getElementById(`menuTab:${menuTabs.findIndex((tab) => tab.label === "Keybinds")}`)!.click();
            realClick(keyButton("Insta Toggle"));
            realClick(keyButton("Insta Toggle"), 0);
            vi.runAllTimers();
            expect(Keybinds.get("autoInsta")).toBe("KeyR");
            expect(keyButton("Insta Toggle").classList.contains("keybindCapturing")).toBe(true);
            window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyY", bubbles: true, cancelable: true }));
            expect(Keybinds.get("autoInsta")).toBe("KeyY");
            document.getElementById("menuTab:1")!.click();
        } finally {
            vi.useRealTimers();
        }
    });

    it("takes Shift", () => {
        document.getElementById(`menuTab:${menuTabs.findIndex((tab) => tab.label === "Keybinds")}`)!.click();
        keyButton("Bull Spam (hold)").click();
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "ShiftRight", bubbles: true, cancelable: true }));
        expect(Keybinds.get("bullSpam")).toBe("ShiftRight");
        document.getElementById("menuTab:1")!.click();
    });
});
