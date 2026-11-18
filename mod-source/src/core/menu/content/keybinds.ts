// The Keybinds tab and the default keys. Plain data: Menu.ts builds the UI from it and core/Keybinds.ts reads the
// chosen keys. Kept apart from Keybinds.ts so the menu content doesn't import the menu.
import { IMenuItem } from "../types";

/**
 * Keybind id -> default KeyboardEvent.code. Every default is the key that action used before it could be rebound,
 * so default play is unchanged. "" = unbound (Keybinds.isDown is always false).
 */
export const KEYBIND_DEFAULTS = {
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
    // Mouse buttons are "Mouse0" (left), "Mouse1" (middle), "Mouse2" (right), as in the original.
    tankSpam: "Mouse0",
    override: "ShiftLeft",
    resumeAutomation: ""
} as const;

export type KeybindId = keyof typeof KEYBIND_DEFAULTS;

/**
 * Keybinds that can be a mouse button: the held ones (read through Keybinds.isDown) and Toggle Attacking (mouse
 * release). Pressed-once actions only fire from keyboard keys.
 */
export const MOUSE_OK: ReadonlySet<KeybindId> = new Set<KeybindId>([
    "macroTrap",
    "macroSpike",
    "macroFood",
    "macroSeven",
    "macroSpawnPad",
    "macroWall",
    "autoBreakManual",
    "bullSpam",
    "override",
    "tankSpam"
]);

/** Keybinds that only act in a context of their own (replays), so sharing a key with another isn't a conflict. */
export const CONTEXT_ONLY: ReadonlySet<KeybindId> = new Set<KeybindId>(["replayPause"]);

/** Each keybind's menu setting is "keybind:<id>". */
export const KEYBIND_SETTING_PREFIX = "keybind:";

type Category = "Combat" | "Placement" | "Utility";

/** Category, label, description per keybind, in the order the tab shows them (the original Falcon's grouping). */
const ACTIONS: Record<KeybindId, [category: Category, label: string, description: string]> = {
    tankSpam: ["Combat", "Toggle Attacking (Tank Gear)", "Starts/stops attacking with Tank Gear and the best weapon (on release)."],
    autoInsta: ["Combat", "Insta Toggle", "Turns the auto insta-kill on or off."],
    oneTickMode: [
        "Combat",
        "One Tick: Active/Passive",
        "Switches Dynamic One Tick between active and passive (needs Dynamic One Tick on)."
    ],
    autoBreakManual: ["Combat", "Auto Break Manual (hold)", "With Auto Break set to Manual, it only breaks while this key is held."],
    bullSpam: ["Combat", "Bull Spam (hold)", "Hits with your primary weapon and Bull Helmet whenever it's reloaded."],
    override: [
        "Combat",
        "Override Automation (hold)",
        "Pauses auto-push, auto-movement and auto-break aiming; with Tank attacking, uses your primary."
    ],
    resumeAutomation: [
        "Combat",
        "Resume Weapon Automation",
        "Ends a manual weapon override, so Falcon switches weapons again. Not bound by default."
    ],
    macroFood: ["Placement", "Eat Food (hold)", "Eats your food."],
    macroTrap: ["Placement", "Place Trap (hold)", "Places your trap / boost pad (slot 5) towards the mouse."],
    macroSpike: ["Placement", "Place Spike (hold)", "Places your spike towards the mouse."],
    macroSeven: [
        "Placement",
        "Place Seven-Slot Item (hold)",
        "Places your turret, platform, healing pad, blocker or teleporter towards the mouse."
    ],
    macroSpawnPad: ["Placement", "Spawn Pads Around (hold)", "Places four spawn pads around you."],
    macroWall: ["Placement", "Place Wall (hold)", "Places your wall. Not bound by default."],
    autoMill: ["Placement", "Toggle Auto Mill", "Starts/stops automatically placing windmills behind you."],
    autoGather: ["Utility", "Toggle Auto Gather", "The game's auto-gather/auto-hit toggle."],
    resetZoom: ["Utility", "Reset Zoom", "Back to the normal game's zoom level."],
    replayPause: ["Utility", "Pause Packet Replay", "Pauses/resumes the packet replayer."]
};

export const keybindSettings: IMenuItem[] = [
    {
        label: "Keybinds",
        id: "",
        // The intro row with the original's "Reset all" button.
        type: "keybind-reset",
        description:
            "Click a key, then press the new key (or click it again with the mouse button you want). Esc cancels, Backspace unbinds (turns that action off). Remembered after a reload and saved with configs. Movement (WASD/arrows), hotbar (1-9), chat (Enter) and the menu (Esc) are fixed."
    },
    ...(["Combat", "Placement", "Utility"] as const).flatMap((category): IMenuItem[] => [
        { label: category, id: "", type: "category" },
        ...(Object.keys(ACTIONS) as KeybindId[])
            .filter((id) => ACTIONS[id][0] === category)
            .map((id): IMenuItem => ({
                label: ACTIONS[id][1],
                id: KEYBIND_SETTING_PREFIX + id,
                description: ACTIONS[id][2],
                type: "keybind",
                status: KEYBIND_DEFAULTS[id]
            }))
    ])
];
