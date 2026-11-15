// P4: the Advanced Defence settings (ids and defaults other packages read), the keybind registry (F-08) and
// keeping both across reloads with Auto Save Configs off (F-11, partial).
import Menu from "@menu/Menu";
import Keybinds from "@menu/Keybinds";
import { KEYBIND_DEFAULTS, keybindSettings, type KeybindId } from "@menu/content/keybinds";
import { readAlwaysSavedSettings } from "@menu/persistentSettings";
import { keyLabel } from "@menu/utils/drawMenuKeybind";
import { Input } from "@ui/Input";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

const ALWAYS = "falcon-settings-always";

let initial: Record<string, unknown>;

beforeAll(async () => {
    await Menu.init();
    initial = Object.fromEntries(Object.entries(Menu.itemMap).map(([id, item]) => [id, item.status]));
});

afterEach(() => {
    for (const [id, status] of Object.entries(initial)) Menu.itemMap[id]!.status = status;
    for (const key of Object.keys(Input.keys)) delete Input.keys[key];
    localStorage.clear();
});

/** What Menu.init() loads on a page reload. */
async function reload() {
    for (const [id, status] of Object.entries(initial)) Menu.itemMap[id]!.status = status;
    await Menu.loadSettings();
    await Menu.loadSettings(readAlwaysSavedSettings());
}

describe("Advanced Defence settings", () => {
    it.each<[string, string, unknown]>([
        ["defenceSystem", "toggle", false],
        ["defenceThreatDetection", "toggle", false],
        ["defencePrediction", "toggle", false],
        ["defenceAttackPrediction", "toggle", false],
        ["defencePlacement", "toggle", false],
        ["defenceEmergencyWalls", "toggle", false],
        ["defenceEmergencySpikes", "toggle", false],
        ["defenceTrapEscape", "toggle", false],
        ["defenceMovement", "toggle", false],
        ["defenceHealthThreshold", "slider", 40],
        ["defenceRange", "slider", 400],
        ["defenceHorizon", "slider", 2],
        ["defencePriority", "select", "balanced"],
        ["defenceDebug", "toggle", false]
    ])("%s is a %s defaulting to %o", (id, type, status) => {
        expect(Menu.itemMap[id]?.type).toBe(type);
        expect(Menu.getValue(id)).toBe(status);
    });

    it("Prediction Horizon goes from 1 to 5", () => {
        expect(Menu.itemMap.defenceHorizon).toMatchObject({ min: 1, max: 5, step: 1 });
    });
});

describe("Keybinds", () => {
    it("default to the keys PlacementSystem.macro() has always used", () => {
        expect(KEYBIND_DEFAULTS).toEqual({
            macroTrap: "KeyF", macroSpike: "KeyV", macroFood: "KeyQ", macroSeven: "KeyH", macroSpawnPad: "KeyK", macroWall: ""
        });
        for (const id of Object.keys(KEYBIND_DEFAULTS) as KeybindId[]) {
            expect(Keybinds.get(id)).toBe(KEYBIND_DEFAULTS[id]);
            expect(Menu.itemMap[`keybind:${id}`]?.type).toBe("keybind");
        }
    });

    it("isDown reads Input.keys for the bound key", () => {
        expect(Keybinds.isDown("macroTrap")).toBe(false);
        Input.keys.KeyF = true;
        expect(Keybinds.isDown("macroTrap")).toBe(true);

        Menu.itemMap["keybind:macroTrap"]!.status = "KeyJ";
        expect(Keybinds.isDown("macroTrap")).toBe(false);
        Input.keys.KeyJ = true;
        expect(Keybinds.isDown("macroTrap")).toBe(true);
    });

    it("an unbound keybind is never down", () => {
        Input.keys[""] = true;
        expect(Keybinds.isDown("macroWall")).toBe(false);
    });

    it("are saved with configs", () => {
        Menu.itemMap["keybind:macroSpike"]!.status = "KeyB";
        expect(Menu.collectSettings()["keybind:macroSpike"]).toBe("KeyB");
    });

    it("a config with a non-string keybind keeps the default", async () => {
        const result = await Menu.loadSettings({ "keybind:macroFood": 5 });
        expect(result.skipped).toBe(1);
        expect(Keybinds.get("macroFood")).toBe("KeyQ");
    });

    it("are changed by clicking the key button and pressing a key; Esc cancels, Backspace unbinds", () => {
        const holder = document.createElement("div");
        Menu.renderItems(keybindSettings[0]!.settings!, holder, undefined, true);
        const buttons = holder.querySelectorAll("button");
        expect([...buttons].map(b => b.textContent)).toEqual(["F", "V", "Q", "H", "K", "None"]);
        const trap = buttons[0]!;

        // The menu toggles itself on Esc; a key press meant for the keybind must not reach it.
        const menuShown = Menu.menuElement.style.display;
        trap.click();
        expect(trap.textContent).toBe("Press a key...");
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true }));
        expect(Keybinds.get("macroTrap")).toBe("KeyF");
        expect(Menu.menuElement.style.display).toBe(menuShown);

        trap.click();
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyJ", key: "j", bubbles: true }));
        expect(Keybinds.get("macroTrap")).toBe("KeyJ");
        expect(trap.textContent).toBe("J");

        // The next key press after binding goes to the game as usual (the listener removed itself).
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyL", key: "l", bubbles: true }));
        expect(Keybinds.get("macroTrap")).toBe("KeyJ");

        trap.click();
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "Backspace", key: "Backspace", bubbles: true }));
        expect(Keybinds.get("macroTrap")).toBe("");
        expect(trap.textContent).toBe("None");
    });

    it("keyLabel shortens letter and digit codes only", () => {
        expect(keyLabel("KeyF")).toBe("F");
        expect(keyLabel("Digit3")).toBe("3");
        expect(keyLabel("Space")).toBe("Space");
        expect(keyLabel("Keyboard")).toBe("Keyboard");
        expect(keyLabel("")).toBe("None");
    });
});

describe("kept across reloads with Auto Save Configs off (F-11)", () => {
    it("Auto Save Configs still defaults to off", () => {
        expect(Menu.getValue("autoSaveSettings")).toBe(false);
    });

    it("a changed defence setting and keybind survive a reload; other settings still reset", async () => {
        Menu.itemMap.defenceSystem!.status = true;
        Menu.itemMap.defenceRange!.status = "650";
        Menu.itemMap["keybind:macroSeven"]!.status = "KeyG";
        Menu.itemMap.renderNames!.status = !initial.renderNames;
        await Menu.saveSettings();

        expect(localStorage.getItem("falcon-settings")).toBeNull();
        await reload();

        expect(Menu.getValue("defenceSystem")).toBe(true);
        expect(Menu.getValue("defenceRange")).toBe("650");
        expect(Keybinds.get("macroSeven")).toBe("KeyG");
        expect(Menu.getValue("renderNames")).toBe(initial.renderNames);
    });

    it("with Auto Save Configs on, both copies agree", async () => {
        Menu.itemMap.autoSaveSettings!.status = true;
        Menu.itemMap.defenceDebug!.status = true;
        await Menu.saveSettings();
        await reload();
        expect(Menu.getValue("defenceDebug")).toBe(true);
        expect(Menu.getValue("autoSaveSettings")).toBe(true);
    });

    it("the always-saved copy can't change other settings", async () => {
        localStorage.setItem(ALWAYS, JSON.stringify({ renderNames: !initial.renderNames, defenceMovement: true }));
        await reload();
        expect(Menu.getValue("renderNames")).toBe(initial.renderNames);
        expect(Menu.getValue("defenceMovement")).toBe(true);
    });

    it("a corrupt always-saved copy is ignored", async () => {
        localStorage.setItem(ALWAYS, "{not json");
        await reload();
        expect(Menu.getValue("defenceSystem")).toBe(false);
    });
});
