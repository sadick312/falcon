// Versioning and validation of saved settings ("falcon-settings" and saved configs).
import items from "@constants/items";
import { comboFromValue } from "@core/events/classicUpgrades";
import readJson from "@utils/storage/readJson";
import { KEYBIND_SETTING_PREFIX, type KeybindId } from "./content/keybinds";
import { IMenuItem } from "./types";

/** Slot of each weapon id (0 primary, 1 secondary), for the version 2 migration. */
const WEAPON_TYPES: readonly number[] = items.weapons.map((w) => w.type);

/**
 * Format version of saved settings ("falcon-settings" and each saved config), stored under SETTINGS_VERSION_KEY.
 * When a setting's id or kind of value changes, bump this and add a step to SETTINGS_MIGRATIONS.
 */
export const SETTINGS_VERSION = 7;
export const SETTINGS_VERSION_KEY = "__version";

/** What a settings load or import actually did, filled in by the migrations and Menu.loadSettings. */
interface ImportReport {
    imported: number;
    renamed: { from: string; to: string }[];
    dropped: string[];
    defaulted: string[];
}

export const newImportReport = (): ImportReport => ({ imported: 0, renamed: [], dropped: [], defaulted: [] });

/** Up to 5 names, then "...and N more". */
const listNames = (names: string[]) => names.slice(0, 5).join(", ") + (names.length > 5 ? `, ...and ${names.length - 5} more` : "");

/** A short notice for a load that renamed, dropped or defaulted anything; undefined for a clean one. */
export function formatImportNotice(r: ImportReport): string | undefined {
    const parts = [
        r.renamed.length && `${r.renamed.length} renamed (${listNames(r.renamed.map((x) => `${x.from} -> ${x.to}`))})`,
        r.dropped.length && `${r.dropped.length} dropped (${listNames(r.dropped)})`,
        r.defaulted.length && `${r.defaulted.length} reset to default (${listNames(r.defaulted)})`
    ].filter(Boolean);
    return parts.length ? `Settings: ${r.imported} imported, ${parts.join(", ")}.` : undefined;
}

/** localStorage key of the original Falcon's keybinds: its action id -> binding. Read, never written or removed. */
export const ORIGINAL_KEYBINDS_KEY = "falcon-keybinds";

/**
 * The original Falcon's keybind action ids that have a rebindable equivalent here. Not imported (feature missing,
 * key still fixed or behaves differently): reloadSprites, chat.
 */
const ORIGINAL_KEYBIND_IDS: Readonly<Record<string, KeybindId>> = {
    eat: "macroFood",
    placeTrap: "macroTrap",
    placeSpike: "macroSpike",
    place7th: "macroSeven",
    placeSpawnPads: "macroSpawnPad",
    autoInsta: "autoInsta",
    bullSpam: "bullSpam",
    oneTickMode: "oneTickMode",
    autoMill: "autoMill",
    autoGather: "autoGather",
    resetZoom: "resetZoom",
    replayPause: "replayPause",
    tankSpam: "tankSpam",
    override: "override"
};

/** The keybinds here that can hold a mouse button too (Toggle Attacking and Override check it like a key). */
const MOUSE_IMPORTS: ReadonlySet<KeybindId> = new Set(["tankSpam", "override"]);

/**
 * SETTINGS_MIGRATIONS[n] upgrades settings saved at version n to version n + 1, in place. `ownSettings`: they are this
 * browser's own settings, not a saved or imported config.
 */
const SETTINGS_MIGRATIONS: Record<number, (data: Record<string, unknown>, ownSettings: boolean, report?: ImportReport) => void> = {
    // Version 0: saved before versioning existed. Same ids and kinds of values as version 1.
    0: () => {},
    // Version 2: Classic Upgrades' "Favourite Combo" + "Auto Pick Favourite" became Auto Upgrade's Primary / Secondary
    // Weapon. The combo value is age 8 weapon id * 100 + age 9 weapon id; each pick sets its slot, the later one wins.
    1: (data, _own, report) => {
        const combo = data.classicAutoPick === true ? comboFromValue(Number(data.classicPreset)) : undefined;
        if (combo) {
            for (const id of combo.picks) {
                const type = WEAPON_TYPES[id];
                const to = type === 0 ? "buildPrimary" : type === 1 ? "buildSecondary" : undefined;
                if (!to) continue;
                data[to] = id;
                report?.renamed.push({ from: "classicPreset", to });
            }
        }
        delete data.classicPreset;
        delete data.classicAutoPick;
    },
    // Version 3: the original Falcon's keybinds (this browser's) become this Keybinds tab's "keybind:<id>" settings,
    // only for this browser's own settings and when they hold no keybind of their own: an imported old config doesn't
    // take this browser's old keys. Its other settings need nothing: classicHats is the same id here; the
    // rest (pingCompensation*, showPingDisplay, weaponBuild, debugMode, debugLogPackets) have no equivalent and are
    // skipped on load like any unknown id.
    2: (data, ownSettings, report) => {
        if (!ownSettings || Object.keys(data).some((id) => id.startsWith(KEYBIND_SETTING_PREFIX))) return;
        const old = readJson<unknown>(ORIGINAL_KEYBINDS_KEY, null);
        if (!old || typeof old !== "object" || Array.isArray(old)) return;

        for (const oldId of Object.keys(old)) {
            const id = Object.hasOwn(ORIGINAL_KEYBIND_IDS, oldId) ? ORIGINAL_KEYBIND_IDS[oldId] : undefined;
            const binding: unknown = (old as Record<string, unknown>)[oldId];
            // Plain KeyboardEvent.code values ("" = unbound) only, plus mouse buttons ("Mouse0") for MOUSE_IMPORTS: the
            // original also allowed "Shift+KeyZ", which these keybinds can't hold.
            if (id && typeof binding === "string" && !binding.includes("+") && (!binding.startsWith("Mouse") || MOUSE_IMPORTS.has(id))) {
                data[KEYBIND_SETTING_PREFIX + id] = binding;
                report?.renamed.push({ from: oldId, to: KEYBIND_SETTING_PREFIX + id });
            } else {
                report?.dropped.push(oldId);
            }
        }
    },
    // Remember Sent Equips became on by default (24 Nov 2026). Every setting is saved, so older saves hold the old
    // default (off); drop it once so the new default applies. Someone who turns it off again keeps it off. Only this
    // browser's own settings: a saved config or imported file is a snapshot someone chose, so it stays as it was.
    3: (data, ownSettings) => {
        if (ownSettings) delete data.rememberSentEquips;
    },
    // Aim Assist and Aim With Mouse While Gathering were removed (24 Nov 2026, by request): forget their saved values
    // quietly instead of listing them as dropped.
    4: (data) => {
        for (const id of Object.keys(data)) {
            if (id === "aimAssist" || id.startsWith("aimAssist:") || id === "mouseAimWhileGathering") delete data[id];
        }
    },
    // Combat Profile was removed (24 Nov 2026, by request). The settings it once set stay as saved.
    5: (data) => {
        delete data.combatProfile;
    },
    // Classic Upgrades became on by default (24 Nov 2026, by request: Katana + Musket and the other age 8/9 combos).
    // Like version 3: drop the saved old default once, only from this browser's own settings.
    6: (data, ownSettings) => {
        if (ownSettings) delete data.classicUpgrades;
    }
};

/**
 * A copy of saved settings upgraded to SETTINGS_VERSION, without the version key. Non-objects become {}.
 * `ownSettings`: this browser's own "falcon-settings" (not a saved or imported config). `report` collects what the
 * migrations renamed or dropped.
 */
export function migrateSettings(saved: unknown, ownSettings = false, report?: ImportReport): Record<string, unknown> {
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};

    const data: Record<string, unknown> = { ...saved };
    const savedVersion = data[SETTINGS_VERSION_KEY];
    delete data[SETTINGS_VERSION_KEY];

    // Settings from a newer Falcon load as they are: unknown ids and misfitting values are skipped anyway.
    let version = typeof savedVersion === "number" ? savedVersion : 0;
    for (; version < SETTINGS_VERSION; version++) SETTINGS_MIGRATIONS[version]?.(data, ownSettings, report);

    return data;
}

/**
 * Whether a saved value is one the menu itself could have stored for this setting. Sliders and number inputs
 * hold a number until edited, then the input's text; selects hold an option's value or its text.
 */
export function isValidSettingValue(item: IMenuItem, value: unknown) {
    switch (item.type) {
        case "toggle":
            return typeof value === "boolean";
        case "slider":
        case "number":
            return (typeof value === "number" || typeof value === "string") && value !== "" && Number.isFinite(Number(value));
        case "keybind":
            return typeof value === "string";
        case "select":
            return item.options?.some((option) => String(option.value) === String(value)) ?? false;
        default:
            return true;
    }
}

/** Pulls a valid slider or number value back into the item's min/max, if it has any; other values pass through. */
export function clampSettingValue(item: IMenuItem, value: unknown) {
    if ((item.type !== "slider" && item.type !== "number") || typeof value === "boolean") return value;
    const n = Number(value);
    const clamped = Math.min(item.max ?? n, Math.max(item.min ?? n, n));
    return clamped === n ? value : clamped;
}
