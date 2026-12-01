import safeStorage from "@utils/storage/Storage";
// Settings kept across reloads even with "Auto Save Configs" off (F-11, partial): the Advanced Defence settings and
// the keybinds. Everything else still follows Auto Save Configs, whose default (off) is unchanged.
import readJson from "@utils/storage/readJson";
import { KEYBIND_SETTING_PREFIX } from "./content/keybinds";
import { SETTINGS_VERSION, SETTINGS_VERSION_KEY } from "./settingsVersion";
import type { IMenuItem } from "./types";

/** localStorage key; separate from "falcon-settings", which Auto Save Configs off removes. */
const STORAGE_KEY = "falcon-settings-always";

const ADVANCED_DEFENCE_IDS = new Set([
    "defenceSystem",
    "defenceThreatDetection",
    "defencePrediction",
    "defenceAttackPrediction",
    "defencePlacement",
    "defenceEmergencyWalls",
    "defenceEmergencySpikes",
    "defenceTrapEscape",
    "defenceMovement",
    "defenceHealthThreshold",
    "defenceRange",
    "defenceHorizon",
    "defencePriority",
    "defenceDebug"
]);

function isAlwaysSaved(id: string) {
    return ADVANCED_DEFENCE_IDS.has(id) || id.startsWith(KEYBIND_SETTING_PREFIX);
}

/** Writes the always-saved settings' current values. Called on every settings save. */
export function saveAlwaysSavedSettings(itemMap: Record<string, IMenuItem>) {
    const data: Record<string, unknown> = { [SETTINGS_VERSION_KEY]: SETTINGS_VERSION };
    for (const id in itemMap) {
        if (isAlwaysSaved(id)) data[id] = itemMap[id]?.status;
    }
    safeStorage.set(STORAGE_KEY, JSON.stringify(data));
}

/** The stored always-saved settings ({} if none), in the shape Menu.loadSettings takes. */
export function readAlwaysSavedSettings(): Record<string, unknown> {
    const data = readJson<Record<string, unknown>>(STORAGE_KEY, {});
    if (!data || typeof data !== "object") return {};
    // Only ids this list owns: a hand-edited entry can't change other settings.
    return Object.fromEntries(Object.entries(data).filter(([id]) => id === SETTINGS_VERSION_KEY || isAlwaysSaved(id)));
}
