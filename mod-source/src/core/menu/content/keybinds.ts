// The Keybinds group (utility tab) and the default keys. Plain data: Menu.ts builds the UI from it and
// core/Keybinds.ts reads the chosen keys. Kept apart from Keybinds.ts so the menu content doesn't import the menu.
import { IMenuItem } from "../types";
import { CONSOLE_ICON } from "../icons";

/**
 * Keybind id -> default KeyboardEvent.code. The defaults are the keys PlacementSystem.macro() has always used.
 * "" = unbound (Keybinds.isDown is always false).
 */
export const KEYBIND_DEFAULTS = {
    macroTrap: "KeyF",
    macroSpike: "KeyV",
    macroFood: "KeyQ",
    macroSeven: "KeyH",
    macroSpawnPad: "KeyK",
    macroWall: ""
} as const;

export type KeybindId = keyof typeof KEYBIND_DEFAULTS;

/** Each keybind's menu setting is "keybind:<id>". */
export const KEYBIND_SETTING_PREFIX = "keybind:";

const LABELS: Record<KeybindId, [label: string, description: string]> = {
    macroTrap: ["Place Trap", "Places your trap / boost pad (slot 5) towards the mouse."],
    macroSpike: ["Place Spike", "Places your spike towards the mouse."],
    macroFood: ["Eat Food", "Eats your food."],
    macroSeven: ["Place Seven-Slot Item", "Places your turret, platform, healing pad, blocker or teleporter towards the mouse."],
    macroSpawnPad: ["Spawn Pads Around", "Places four spawn pads around you."],
    macroWall: ["Place Wall", "Places your wall. Not bound by default."]
};

export const keybindSettings: IMenuItem[] = [{
    label: "Keybinds",
    description: "Keys for the placement macros. Click a key, then press the new key. Esc cancels, Backspace unbinds. Remembered after a reload and saved with configs.",
    id: "",
    type: "group",
    icon: CONSOLE_ICON,
    settings: (Object.keys(KEYBIND_DEFAULTS) as KeybindId[]).map((id): IMenuItem => ({
        label: LABELS[id][0],
        id: KEYBIND_SETTING_PREFIX + id,
        description: LABELS[id][1],
        type: "keybind",
        status: KEYBIND_DEFAULTS[id]
    }))
}];
