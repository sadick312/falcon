// P4: the Advanced Defence settings (ids and defaults other packages read), the keybind registry (F-08) and
// keeping both across reloads with Auto Save Configs off (F-11, partial).
import Menu from "@menu/Menu";
import Keybinds from "@menu/Keybinds";
import { KEYBIND_DEFAULTS, type KeybindId } from "@menu/content/keybinds";
import { readAlwaysSavedSettings } from "@menu/persistentSettings";
import { keyLabel } from "@menu/utils/drawMenuKeybind";
import { Input } from "@ui/Input";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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

/** The placement macros' key settings, in the order these tests expect their buttons. */
const macroItems = () =>
    ["macroTrap", "macroSpike", "macroFood", "macroSeven", "macroSpawnPad", "macroWall"].map((id) => Menu.itemMap[`keybind:${id}`]!);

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
    it("default to the keys used before they could be rebound", () => {
        // Each is the key the action used before it could be rebound, so default play is unchanged.
        expect(KEYBIND_DEFAULTS).toEqual({
            macroTrap: "KeyF",
            macroSpike: "KeyV",
            macroFood: "KeyQ",
            macroSeven: "KeyH",
            macroSpawnPad: "KeyK",
            macroWall: "",
            autoInsta: "KeyR",
            oneTickMode: "KeyT",
            autoBreakManual: "KeyG",
            bullSpam: "Space",
            autoMill: "KeyZ",
            autoGather: "KeyE",
            resetZoom: "Equal",
            replayPause: "Space",
            tankSpam: "Mouse0",
            override: "ShiftLeft",
            resumeAutomation: "" // new action, unbound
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
        expect(result.defaulted).toEqual(["keybind:macroFood"]);
        expect(Keybinds.get("macroFood")).toBe("KeyQ");
    });

    it("are changed by clicking the key button and pressing a key; Esc cancels, Backspace unbinds", () => {
        // On the page, like the real menu: a button that is no longer on the page ignores key presses.
        const holder = document.createElement("div");
        document.body.appendChild(holder);
        Menu.renderItems(macroItems(), holder, undefined, true);
        const buttons = holder.querySelectorAll("button");
        expect([...buttons].map((b) => b.textContent)).toEqual(["F", "V", "Q", "H", "K", "None"]);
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
        holder.remove();
    });

    describe("a key button waiting for a key stops waiting", () => {
        const press = (code: string) => window.dispatchEvent(new KeyboardEvent("keydown", { code, bubbles: true, cancelable: true }));

        function draw() {
            const holder = document.createElement("div");
            document.body.appendChild(holder);
            Menu.renderItems(macroItems(), holder, undefined, true);
            return { holder, buttons: holder.querySelectorAll("button") };
        }

        afterEach(() => {
            // Leaves nothing armed for the next test.
            press("Escape");
        });

        it("when you click somewhere else (e.g. the menu's close button): the next key goes to the game", () => {
            const { holder, buttons } = draw();
            buttons[0]!.click();
            document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

            expect(buttons[0]!.textContent).toBe("F");
            const event = new KeyboardEvent("keydown", { code: "KeyJ", bubbles: true, cancelable: true });
            window.dispatchEvent(event);
            expect(Keybinds.get("macroTrap")).toBe("KeyF");
            expect(event.defaultPrevented).toBe(false);
            holder.remove();
        });

        it("when you click another key button: one key press sets only that one, the first one is unchanged", () => {
            const { holder, buttons } = draw();
            buttons[0]!.click();
            buttons[1]!.click();
            expect(buttons[0]!.textContent).toBe("F");

            press("KeyJ");
            expect(Keybinds.get("macroTrap")).toBe("KeyF");
            expect(Keybinds.get("macroSpike")).toBe("KeyJ");

            press("KeyL");
            expect(Keybinds.get("macroSpike")).toBe("KeyJ");
            holder.remove();
        });

        it("when the menu redraws and the button is gone: the key isn't taken", () => {
            const { holder, buttons } = draw();
            buttons[0]!.click();
            holder.remove();

            const event = new KeyboardEvent("keydown", { code: "KeyJ", bubbles: true, cancelable: true });
            window.dispatchEvent(event);
            expect(Keybinds.get("macroTrap")).toBe("KeyF");
            expect(event.defaultPrevented).toBe(false);
        });

        it("pressing the waiting button again binds that mouse button (and its click doesn't start waiting again)", () => {
            vi.useFakeTimers();
            const { holder, buttons } = draw();
            buttons[0]!.click();
            buttons[0]!.dispatchEvent(new MouseEvent("mousedown", { button: 2, bubbles: true }));
            buttons[0]!.click();
            expect(Keybinds.get("macroTrap")).toBe("Mouse2");
            expect(buttons[0]!.textContent).toBe("Right Click");
            press("KeyJ");
            expect(Keybinds.get("macroTrap")).toBe("Mouse2");
            vi.runAllTimers();
            vi.useRealTimers();
            holder.remove();
        });
    });

    it("keyLabel shortens letter and digit codes only", () => {
        expect(keyLabel("KeyF")).toBe("F");
        expect(keyLabel("Digit3")).toBe("3");
        expect(keyLabel("Space")).toBe("Space");
        expect(keyLabel("Keyboard")).toBe("Keyboard");
        expect(keyLabel("")).toBe("None");
        expect(keyLabel("Mouse0")).toBe("Left Click");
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
