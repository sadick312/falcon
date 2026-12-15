import ClientStorage from "@utils/config/ClientStorage";
import drawNumberInput from "@menu/utils/drawNumberInput";
import getElem from "@utils/dom/getElem";
import "./menu.css";
import Stack from "./misc/Stack";
import drawChatLog from "./utils/drawChatLog";
import drawConfigUI from "./utils/drawConfigUI";
import drawMenuGroup from "./utils/drawMenuGroup";
import drawMenuParagraph from "./utils/drawMenuParagraph";
import drawMenuSelect from "./utils/drawMenuSelect";
import drawMenuSlider from "./utils/drawMenuSlider";
import drawMenuToggle from "./utils/drawMenuToggle";
import drawSavedConfigs from "./utils/drawSavedConfigs";
import { ChatLog } from "./ChatLog";
import { menuContent } from "./menuContent";
import { menuTabs } from "./menuTabs";
import { IMenuItem } from "./menuTypes";

// Re-exported so existing `import { ChatLog, IMenuItem, menuContent } from "@menu/Menu"` keeps working.
export { ChatLog, menuContent };
export type { IMenuItem };

export default class Menu {
    static chatLogs: ChatLog[] = [new ChatLog("Loaded Falcon Mod")];

    /** Encounter/leave/death logs never stop coming: drop the oldest past 500 so memory and redraws stay bounded. */
    static addChatLog(log: ChatLog) {
        if (this.chatLogs.length >= 500) this.chatLogs.splice(0, this.chatLogs.length - 499);
        this.chatLogs.push(log);
    }

    static tabHolder: HTMLDivElement;
    static contentElement: HTMLDivElement;
    static menuElement: HTMLDivElement;

    static forwardButton: HTMLDivElement;
    static backwardButton: HTMLDivElement;
    static utilsTitle: HTMLDivElement;

    static backwardStack: Stack<IMenuItem> = new Stack();
    static forwardStack: Stack<IMenuItem> = new Stack();

    static currentItem: IMenuItem;

    static getValue(id: string): any {
        return this.itemMap[id]?.status;
    }

    static setValue(id: string, val: boolean) {
        if (!this.itemMap[id]) return;

        if (typeof this.itemMap[id].status === "boolean") {
            this.itemMap[id].status = val;
            if (typeof this.itemMap[id].update === "function") this.itemMap[id].update();
        }

        this.saveSettings();
    }

    // bump when saved setting ids/values change meaning, and add a step to SETTINGS_MIGRATIONS
    static readonly SETTINGS_VERSION = 2;
    static readonly SETTINGS_VERSION_KEY = "__version";

    // SETTINGS_MIGRATIONS[n] upgrades data saved at version n to version n + 1.
    // version 0 = saves from before versioning; same format as version 1.
    private static readonly SETTINGS_MIGRATIONS: Record<number, (data: Record<string, any>) => void> = {
        0: () => { },
        // v2: Development Analytics default became off. Older saves hold the old default (on), never a
        // real choice (it sent nothing), so drop it and let the new default apply.
        1: (data) => { delete data.improvementLogging; }
    };

    // corrupt storage must not stop the client from loading: log and fall back to defaults
    static readStorageJSON(key: string): Record<string, any> {
        const raw = ClientStorage.getItem(key);
        if (!raw) return {};

        try {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
        } catch (error) { }

        console.warn(`[Falcon] Invalid settings in "${key}". Using defaults.`);
        return {};
    }

    private static isValidSetting(item: IMenuItem, value: any) {
        if (item.type === "select") {
            if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") return false;
            if (typeof value === "number" && !Number.isFinite(value)) return false;
            const selected = String(value);
            return !!item.options?.some(option => String(option.value) === selected);
        }

        if (item.type === "toggle") return typeof value === "boolean";

        // slider/number inputs store input.value (a string), defaults are numbers: accept both
        if (item.type === "slider" || item.type === "number") {
            if (typeof value !== "number" && typeof value !== "string") return false;
            if (typeof value === "string" && !/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) return false;
            const num = Number(value);
            if (!Number.isFinite(num)) return false;
            if (item.min !== undefined && num < item.min) return false;
            if (item.max !== undefined && num > item.max) return false;
            return true;
        }

        return item.status === undefined || typeof value === typeof item.status;
    }

    static async loadSettings(customSettings?: Record<string, any>) {
        const data: Record<string, any> = { ...(customSettings || this.readStorageJSON("falcon-settings")) };

        const storedVersion = data[this.SETTINGS_VERSION_KEY];
        const rawVersion = typeof storedVersion === "number" || typeof storedVersion === "string" ? Number(storedVersion) : 0;
        // A very large negative value may not even change when incremented.
        let version = Number.isSafeInteger(rawVersion) && rawVersion >= 0 ? rawVersion : 0;
        delete data[this.SETTINGS_VERSION_KEY];

        if (version > this.SETTINGS_VERSION)
            console.warn(`[Falcon] settings saved by a newer version (v${version}), loading only valid values`);

        while (version < this.SETTINGS_VERSION) {
            this.SETTINGS_MIGRATIONS[version]?.(data);
            version++;
        }

        let ignoredCount = 0;
        for (const id in data) {
            const item = this.itemMap[id];
            if (!item || item.neverSave || item.type === "paragraph") continue;

            if (!this.isValidSetting(item, data[id])) {
                console.warn(`[Falcon] ignored invalid saved setting "${id}":`, data[id], "kept default:", item.status);
                ignoredCount++;
                continue;
            }

            item.status = data[id];
            if (typeof item.update === "function") item.update();
        }

        if (ignoredCount > 0) {
            this.addChatLog(new ChatLog(`Ignored ${ignoredCount} invalid setting(s) while loading config; defaults kept.`));
        }

        return true;
    }

    static loadFavorites() {
        const favorites = ClientStorage.getItem("falcon-favorites");
        if (!favorites) return;

        let allFavorites: unknown;
        try {
            allFavorites = JSON.parse(favorites);
        } catch {
            return;
        }
        if (!Array.isArray(allFavorites)) return;

        const favoriteSet = new Set<string>(allFavorites);
        for (const id in this.itemMap) {
            const item = this.itemMap[id];
            item.isFavorited = favoriteSet.has(item.id);
        }
    }

    private static autoSaveDisabledPersisted = false;

    static saveFavorites() {
        const allFavorites: string[] = [];

        for (const id in this.itemMap) {
            const item = this.itemMap[id];
            if (!item.isFavorited) continue;
            allFavorites.push(item.id);
        }

        ClientStorage.setItem("falcon-favorites", JSON.stringify(allFavorites));
    }

    static async saveSettings() {
        // Auto Save off keeps the saved copy (it used to be deleted; user decision 2026-12-10).
        // Only the off switch itself is written, so Auto Save stays off after a reload.
        if (!Menu.getValue("autoSaveSettings")) {
            if (this.autoSaveDisabledPersisted) return;
            const saved = this.readStorageJSON("falcon-settings");
            if (saved.autoSaveSettings !== false) {
                if (Object.keys(saved).length === 0) saved[this.SETTINGS_VERSION_KEY] = this.SETTINGS_VERSION;
                saved.autoSaveSettings = false;
                ClientStorage.setItem("falcon-settings", JSON.stringify(saved));
            }
            this.autoSaveDisabledPersisted = true;
            return;
        }

        this.autoSaveDisabledPersisted = false;
        ClientStorage.setItem("falcon-settings", JSON.stringify(this.collectSettings()));
    }

    static collectSettings() {
        const savedCache: Record<string, any> = { [this.SETTINGS_VERSION_KEY]: this.SETTINGS_VERSION };

        for (const id in this.itemMap) {
            const item = this.itemMap[id];
            if (!item.id || item.neverSave || item.type === "paragraph") continue;
            savedCache[item.id] = item.status;
        }

        return savedCache;
    }

    static itemMap: Record<string, IMenuItem> = Object.create(null);

    static buildItemMap(items?: IMenuItem[]) {
        if (!items) items = Object.values(menuContent).flat() as IMenuItem[];

        for (const item of items) {
            if (item.id) this.itemMap[item.id] = item;
            if (item.settings) this.buildItemMap(item.settings);
        }
    }

    static async init() {
        const menuElement = this.menuElement = document.createElement("div");
        menuElement.id = "scriptMenu";
        document.body.appendChild(menuElement);

        menuElement.style.display = "none";

        const headerElement = document.createElement("div");
        headerElement.id = "headerElement";
        headerElement.classList.add("bunPadding");
        menuElement.appendChild(headerElement);

        headerElement.innerHTML = `
            <svg viewBox="0 0 512 512" style="pointer-events: none; margin-left: 10px;" width="45" height="45">
                <path fill="var(--generic-white)" d="M0 0c5.3.3 7.8 3.3 11.3 6.9.8.8.8.8 1.7 1.7 4 4.1 4 4.1 4 6.4.6.2 1.1.4 1.7.6 3.4 2.1 5.4 5.1 7.6 8.3.5.7 1 1.3 1.5 2 3.5 4.9 6.7 10 9.6 15.3 2.4 4.1 5 7.9 7.6 11.8 0-6.3 0-12.5 0-19 .7 0 1.3 0 2 0 .1.5.1 1.1.2 1.6C48.9 47.4 55.3 59 63 68c.7 1 1.5 1.9 2.3 2.9 1.5 2.2 1.5 2.2 3.7 3.1-1.1-8.4-2.7-16.6-4.5-24.9-4.7-22-4.7-22-4.5-32.1 3.2 1.6 4.2 5 5.7 8.2.7 1.5 1.4 2.9 2.2 4.4.4.7.7 1.5 1.1 2.2 1 2 2 4 3 6 .6 1.2 1.2 2.3 1.8 3.6.8 1.6.8 1.6 1.6 3.1 1.3 2.7 2.4 5.4 3.5 8.2 2.1 5.5 4.8 10.6 7.6 15.8 3.2 6 6.2 11.9 8.6 18.3 1.3 3.3 3.1 6.2 4.9 9.2 1-2.9 1.1-4.6 1.1-7.6 0-.9 0-1.8 0-2.8 0-1.5 0-1.5 0-3 0-1 0-2 0-3.1 0-3.3 0-6.5 0-9.8 0-2.2 0-4.4 0-6.6 0-5.4 0-10.8 0-16.2 3.1 2.8 4.7 5 6 8.9.3 1 .7 1.9 1 2.9s.7 2.1 1 3.1c.5 1.6.5 1.6 1.1 3.2 3.6 11.4 5.8 22.8 7.7 34.5.1.8.3 1.5.4 2.3.2 1.4.5 2.8.7 4.3.8 4.7 1.8 8.5 4.1 12.6 3.1 1.1 3.1 1.1 6 1 2.8-14.7 5.5-30 3-45 1 0 2 0 3 0 4.7 19.2 8.3 38 8.5 57.8.1 6.4 1.2 9.8 5.7 14.5.6.6 1.2 1.1 1.8 1.7.1-.7.1-1.4.2-2.1 1.6-12.7 5.5-25.3 9.7-37.6 1 0 2 0 3 0 .9 6.8 1.2 13.5 1.2 20.4 0 1.6 0 1.6 0 3.2 0 7.5-.5 14.9-1.6 22.3-.9 6.8-.9 11.5 3.4 17.2 3.6-9.6 7.3-19.1 11-29 1 0 2 0 3 0 .7 10.7-.9 20.9-2.7 31.5-1.8 10.6-1.8 10.6 1.7 20.4 1 1.5 1 1.5 1.9 3.1 4.2-4.6 6.5-9.9 9.1-15.4.4-.9.9-1.9 1.3-2.8 2.1-4.5 4.1-9 5.5-13.7 1 0 2 0 3 0-.2 8.6-1.6 16.8-3.3 25.1-.3 1.5-.3 1.5-.6 3-1.3 6.1-3 11.7-5.4 17.4-.8 2.9-.6 4.6.3 7.5.7 1 1.3 2 2 3 .7-1.1.7-1.1 1.3-2.3 3.9-6.6 7.7-12.9 11.9-18.9.5-.7 1-1.5 1.5-2.3.5-.6 1-1.2 1.5-1.8.7 0 1.3 0 2 0-.4 13-5.6 25.3-12 36.4-1.2 3.3-.8 5.3 0 8.6 5-3.7 8-7.6 11-13 .7.3 1.3.7 2 1-.1.9-.3 1.8-.4 2.7-.2 1.2-.4 2.4-.6 3.6s-.4 2.3-.6 3.6c-.5 3.1-.5 3.1-.4 6.1.7-.6.7-.6 1.4-1.3 21.8-19.2 21.8-19.2 29.6-20.6 0-.7 0-1.3 0-2 1.6-1.3 1.6-1.3 3.8-2.8 1.2-.8 1.2-.8 2.4-1.6.9-.6 1.7-1.2 2.6-1.7.9-.6 1.7-1.2 2.6-1.8 6.2-4.2 12.3-8.2 18.6-12.1.9-.6 1.8-1.2 2.7-1.8 5.3-3.4 10.7-6.6 16.3-9.6 2.3-1.3 4.5-2.6 6.8-3.9.7-.4 1.3-.8 2-1.2 1.3-.8 2.5-1.6 3.8-2.4 3.8-2.3 7.5-4 11.7-5.5 2.3-.9 4.3-2 6.3-3.4 4.2-2.6 8.5-4.8 13-7 15.9-7.8 31.5-16.8 42.9-30.6.5-.6 1.1-1.1 1.6-1.7.7 0 1.3 0 2 0 .4-.8.4-.8.7-1.6 1.6-2.9 3.6-5.4 5.7-8 4.2-5.3 7.9-10.9 11.5-16.6.5-.7.9-1.5 1.4-2.2 12.3-20.4 10.9-44.8 7.4-67.5-.2-1.3-.4-2.6-.6-3.9-1.2-7.2-2.9-13.9-5.4-20.7C401 12 401 12 401 9c2.6.4 3.8.8 5.6 2.7 1.8 2.7 3.6 5.5 5.4 8.3.6.9.6.9 1.1 1.8 11.1 17.7 12.4 33.7 12.7 54.2.1 2.7.4 5.3.7 8 .4 3.5.2 5.8-1.4 9-1.4 3-2.6 6-3.6 9.2-1.7 5.1-3.9 9.9-6.2 14.7-.4.9-.9 1.8-1.3 2.7-6 12.3-12.1 24.7-19.6 36.1-2 3-3.7 6.1-5.5 9.2 4.7-1.4 7.4-4.2 10.6-7.8.8-.9.8-.9 1.6-1.7 5.7-6.1 10.8-12.7 15.9-19.4.7-.8 1.4-1.7 2.1-2.5 2-2.6 3.6-5.3 5.1-8.3.5-1 1-2 1.6-3 .4-.7.8-1.5 1.2-2.2.7 0 1.3 0 2 0 .4-1.1.4-1.1.9-2.2 4.7-11.5 11-25.4 19.1-34.8 1 0 2 0 3 0-2.4 24-9.5 49.4-24 69-1.1 1.7-2.3 3.3-3.4 5-1.2 1.7-2.4 3.3-3.6 5-.6.9-1.3 1.8-1.9 2.7-6.1 8.6-12.9 16.5-20.7 23.6-1.7 2.1-2.5 4.1-3.4 6.7 13.2-8.2 25.4-17.3 37.1-27.6 2.9-2.4 2.9-2.4 4.9-2.4.3-.6.5-1.2.8-1.8 1.4-2.5 2.9-3.9 5.1-5.7.7-.6 1.4-1.2 2.2-1.8.7-.6 1.3-1.1 2-1.7.9-.8 1.9-1.6 2.8-2.4 2.1-1.6 2.1-1.6 5.1-1.6-1.5 7.8-7.2 14.5-12.1 20.6-2.2 2.7-4.2 5.5-6.3 8.3-4.2 5.7-8.8 10.9-13.6 16.1-1 1-1 1-2 2.1-3.5 3.6-7.1 6.8-11 9.9-5.3 4.2-10.2 8.8-15.2 13.4-.8.7-1.5 1.4-2.3 2.2-.7.7-1.4 1.3-2.1 2-.6.6-1.3 1.2-1.9 1.8-1.6 1.5-1.6 1.5-2.5 3.6 13.8-1.9 26-8 37.5-15.7 2.5-1.3 2.5-1.3 6.5-1.3-.5 4.2-2.9 6.3-6 9-.7 0-1.3 0-2 0-.3 1-.7 2-1 3-1.7 1.6-3.5 3.1-5.4 4.6-1 .8-2 1.6-3 2.4-2.6 2-2.6 2-5.6 3-.3 1-.7 2-1 3-10 7.1-22.4 13.1-34 16.9-2.7 1.5-3.6 3.4-5 6.1 1.1-.4 2.2-.8 3.4-1.2 1.5-.5 3-1.1 4.5-1.6.8-.3 1.6-.6 2.4-.8 3.8-1.3 7.6-2.6 11.4-3.8 7.9-2.6 15.6-6 22.9-9.9 3.4-1.7 3.4-1.7 7.4-1.7-4 10.2-19 17.5-28 23-.8.5-1.7 1-2.6 1.6-3.4 2-6.8 3.6-10.5 4.9-.8.3-1.6.5-2.4.8-.8.3-1.7.5-2.5.8-3.4 1.1-6.9 2.3-10.3 3.4-1.3.4-1.3.4-2.7.9-.8.3-1.7.6-2.6.9-.8.3-1.5.5-2.3.8-2.6 1.3-4.2 2.9-6.1 5 9.3-.4 18.1-1.9 27.1-4.1 2.4-.6 4.8-1.1 7.1-1.7 1-.2 2.1-.5 3.1-.7 2.7-.6 2.7-.6 5.7-.6 0 1 0 2 0 3-15.6 8.1-31.6 16-48.7 20.4-3.7 1-6.4 2-9.3 4.6 8.2.3 16.2-.4 24.4-1.3 5.2-.5 10.3-.8 15.6-.7-1 3-1 3-2.7 4-.7.3-1.5.6-2.2.9-.8.3-1.7.7-2.5 1-.9.3-1.8.7-2.8 1-.9.4-1.9.7-2.8 1.1-13.8 5-28 8.2-42.6 9.4-3.8.3-6.9 1-10.4 2.6 13 .1 26-.3 39-1-.3 1-.7 2-1 3-2.5 1-4.9 1.8-7.4 2.5-.8.2-1.5.4-2.3.6-7.1 1.9-14.3 3.2-21.6 4.3-2.7.4-5.1.9-7.7 1.6 1 .6 1 .6 2 1.2 7.4 4.4 7.4 4.4 10.6 6.9 2.2 1.8 4.3 3 6.8 4.3 8.9 4.9 14.7 10.5 20.7 18.6.8 1 1.5 2.1 2.3 3.1 6.4 8.7 10.8 17.3 12.9 27.9 1.6 7.2 5.9 11.6 10.8 16.9 4 4.7 4 4.7 4 7 .7 0 1.3 0 2 0 0 1 0 2 0 3-3.9 1.8-6.9 2.2-11.1 2.2-1 0-2.1 0-3.1 0-2.9-.1-2.9-.1-5.9-1.1 4.7 8.4 10.5 13.3 19.1 17.5 8.1 1.4 13.8-.8 20.5-5.4 3.8-3.3 5.6-6.1 6.4-11.1 0-4.7-.4-9.3-1-14 3 1 3 1 4.6 3.6.8 1.6.8 1.6 1.6 3.2.5 1.1 1 2.1 1.6 3.2 3.4 7.7 3.9 18.3 1.2 26.4-5 10.9-13.2 17.2-24 21.6-13.3 4.7-26.6.9-38.9-5-1-.7-2-1.3-3-2 0-.7 0-1.3 0-2-.6-.3-1.2-.5-1.7-.8-2.4-1.3-4.3-2.8-6.3-4.6-.7-.6-1.3-1.2-2-1.8-4.4-4.3-5.9-8.3-7.6-14.1-.2-.7-.4-1.5-.7-2.3-.6-1.8-1.1-3.7-1.6-5.5-.8.8-1.6 1.6-2.4 2.4-3.7 3.7-6.4 5.8-11.6 5.9-3.3-.1-6-.8-9-2.3.4-.4.8-.8 1.2-1.3 7.2-8 11.4-17.2 11.1-28.2-.8-6.3-2.3-14-6.8-18.8-4.9-3.5-8.5-4.1-14.6-3.8-1.7.3-3.3.6-5 1-1.3 9.7-1.3 9.7 1 19 1 .3 2 .7 3 1 0 1.3 0 2.6 0 4-2.8 1.4-4.9 1.2-8 1-1.4-.6-2.7-1.3-4-2 .4 1 .4 1 .9 2.1.4.9.7 1.8 1.1 2.7.4.9.7 1.8 1.1 2.7.8 2.7.8 2.7.8 5.7-5.3.7-10.6 1.3-16 2 .7 1 1.3 2 2 3 0 1 0 2 0 3 .6.2 1.3.5 1.9.8 4.1 1.7 8.1 3.4 12.1 5.3 1.5.7 1.5.7 3.1 1.4 1.9 1.5 1.9 1.5 2.6 4.2-1.3 6-6 11.4-10.7 15.3-1 0-2 0-3 0 0-.8-.1-1.5-.1-2.3-.1-1-.1-2-.2-3 0-1-.1-2-.1-3-.2-.9-.4-1.7-.6-2.6-1.3-.7-2.6-1.3-4-2 .3 6.9.7 13.9 1 21 3.6.7 7.3 1.3 11 2 0 4 0 4-1.8 5.9-.8.6-1.6 1.2-2.4 1.8-.8.6-1.6 1.2-2.4 1.8-2.6 1.6-4.4 2.2-7.5 2.5-5.3-2-5.3-2-7.1-4.6-1.3-3.5-1.6-7.1-2-10.9-.1-.8-.2-1.5-.3-2.3-.4-3.8-.7-7.5-.6-11.3-3.6 1-3.6 1-5.9 3.6-.2 3.5.3 6.9.9 10.4-3.1-.5-6-1-9-2-2.4 2-2.4 2-2.2 5.6.1 4.2.6 8.2 1.2 12.4-3.3-.6-5.1-1.6-7.6-3.8-.6-.5-1.2-1-1.8-1.5-1.7-1.8-2.7-3.3-3.6-5.7.3-3.3.3-3.3 1-7 .4-2.3.7-4.7 1-7-.3-.3-.7-.7-1-1-.5-3.2-.7-5 0-8 3.9-4.9 9.4-8.3 15-11 1 0 2 0 3 0 1.5-4.3.8-7.7-.8-11.8-4.4-8-17-11.6-25.1-15.2-2.6 4-5.3 7.9-8 12 1.5.9 3 1.8 4.5 2.7 2.5 1.5 2.5 1.5 4.5 3.3.6 3.1.3 4.5-1.4 7.2-.9 1-.9 1-1.9 2-.6.7-1.2 1.3-1.8 2-2 1.8-3.4 2.9-5.9 3.8-1.3-.3-2.6-.7-4-1 .3-3 .7-5.9 1-9-2 .3-4 .7-6 1-.3 3.6-.7 7.3-1 11 1.7-.3 3.5-.7 5.3-1 3.4-.6 6.3-1 9.8-1-.6 3.4-1.5 4.8-4.3 6.9-2.5 2-4.4 3.9-6.3 6.6-.8.8-1.7 1.7-2.5 2.6-4.3 0-6.4-.6-10-3-1.3 2-2.6 4-4 6-1.4-.1-2.9-.2-4.3-.4-.8-.1-1.6-.1-2.4-.2-2.3-.5-2.3-.5-5.3-2.5.1-1 .2-1.9.3-2.9.1-1.3.2-2.5.3-3.8.1-1.3.2-2.5.4-3.8 0-3.4-.3-4.6-2-7.5 0-7.2 2.7-12.4 7-18 5.4-5 5.4-5 9-5-.3-2.3-.7-4.6-1-7-1.2.1-1.2.1-2.4.2-28.4 2.5-56.8 2.7-83.1-10-4.4-2.1-8.8-4.1-13.2-6.2-2.5-1.1-4.9-2.3-7.4-3.4-3.2-1.5-6.6-3.1-9.9-4.6-.9-.4-1.8-.8-2.8-1.3-10.8-4.7-18.2-2.5-28.9 1.7-2.2.8-4.4 1.6-6.6 2.5-1 .4-1.9.7-2.9 1.1-2.8 1-2.8 1-6.1 1.9-.9.3-1.8.7-2.7 1.1-2 6.1-1.1 12.7 0 19-10.8-1.3-20.7-8.1-28-16-3-4.2-3.7-8.2-3.6-13.3 1.1-5.3 4.4-9.4 7.6-13.7 2.3-3.4 2.2-4.5 2-8.5-.2-13.1 2.8-26.7 12-36.5 4.3-4.1 8.6-5.6 14.2-7.3 7.9-2.4 15.6-5 23.3-7.8 2.1-.8 4.2-1.5 6.3-2.2 13.6-5 25.9-10.2 36.2-20.7.7-.6 1.4-1.3 2.1-2 4.3-4.8 4.3-9.9 4.2-16-.7-7.1-4.2-11.2-9.3-16 0-.7 0-1.3 0-2-.8-.4-.8-.4-1.6-.8-2-1-3.9-2.1-5.9-3.3-7.4-4.2-14.8-3.5-22.8-1.4-1.5.4-1.5.4-3 .9-2.7.6-2.7.6-5.2-.1-3.9-.5-5.7 1.4-8.9 3.5-4.6 3.1-8 5.1-13.6 5.1-4-1.9-7.1-4.6-10-8-.5-3.3-.3-4.1 1-7 .7-1.9 1.5-3.7 2.2-5.6.4-1.1.9-2.3 1.4-3.4C49 180.3 50.7 126.4 34.7 77.2c-.6-1.9-1.2-3.9-1.8-5.9-3.6-11.8-9.2-22.7-14.7-33.7-1.1-2.5-2.2-5-3.2-7.6-1.2-2.3-2.5-4.6-3.8-6.8-.4-.6-.7-1.2-1.1-1.9-1.9-3.3-3.9-6.6-6-9.9C1.7 7.7 0 4.5 0 0Z" />
            </svg>
            <div style="pointer-events: none; margin-left: 3px;">
                <div style="font-size: 34px; color: var(--generic-white);">FALCON</div>
                <div style="color: var(--theme-primary); margin-top: -12px;">v1.0.0-pub</div>
            </div>
        `;

        const closeMenuButton = document.createElement("div");
        closeMenuButton.id = "closeMenuButton";
        closeMenuButton.innerHTML = `<i class="material-icons" style="color: var(--theme-secondary); font-size: 20px;">close</i>`;
        closeMenuButton.onclick = () => menuElement.style.display = "none";
        headerElement.appendChild(closeMenuButton);

        const contentHolderElement = document.createElement("div");
        contentHolderElement.id = "contentHolderElement";
        menuElement.appendChild(contentHolderElement);

        const tabHolder = document.createElement("div");
        tabHolder.id = "tabHolder";
        this.tabHolder = tabHolder;
        contentHolderElement.appendChild(tabHolder);

        const contentElement = document.createElement("div");
        contentElement.id = "contentElement";
        this.contentElement = contentElement;
        contentHolderElement.appendChild(contentElement);

        const utilsHolder = document.createElement("div");
        utilsHolder.id = "utilsHolder";
        headerElement.appendChild(utilsHolder);

        const backwardButton = document.createElement("div");
        backwardButton.classList.add("arrowButton");
        backwardButton.innerHTML = `
            <span class="material-icons" style="font-size: inherit; color: inherit;">arrow_back_ios</span>
        `;

        const forwardButton = document.createElement("div");
        forwardButton.classList.add("arrowButton");
        forwardButton.innerHTML = `
            <span class="material-icons" style="font-size: inherit; color: inherit;">arrow_forward_ios</span>
        `;

        const utilsTitle = document.createElement("div");
        utilsTitle.classList.add("utilsTitle");

        this.backwardButton = backwardButton;
        this.forwardButton = forwardButton;
        this.utilsTitle = utilsTitle;

        utilsHolder.appendChild(backwardButton);
        utilsHolder.appendChild(forwardButton);
        utilsHolder.appendChild(utilsTitle);

        backwardButton.onclick = (ev) => {
            ev.stopPropagation();
            ev.preventDefault();

            if (!this.backwardStack.isEmpty()) {
                const prev = this.backwardStack.pop()!;
                this.forwardStack.push(this.currentItem);
                this.goToItem(prev);
            }
        };

        forwardButton.onclick = (ev) => {
            ev.stopPropagation();
            ev.preventDefault();

            if (!this.forwardStack.isEmpty()) {
                const next = this.forwardStack.pop()!;
                this.backwardStack.push(this.currentItem);
                this.goToItem(next);
            }
        };

        document.addEventListener("keydown", (event) => {
            if (event.key === "Escape" && !event.repeat) {
                const opening = menuElement.style.display === "none";
                menuElement.style.display = opening ? "block" : "none";
                if (opening && this.selectedTab === 5) drawChatLog();
            }
        });

        this.updateUtilsBar(menuTabs[1].label);
        this.makeDraggable(menuElement, headerElement);
        this.buildItemMap();

        await this.loadSettings();
        this.loadFavorites();
        this.renderTabs();

        window.addEventListener("pagehide", () => {
            if (Menu.getValue("autoSaveSettings")) Menu.saveSettings();
        });
    }

    static goToItem(stackItem: IMenuItem, items?: IMenuItem[], parentLabel: string = "", tabIndex: number = 0): boolean {
        if (!items) {
            let i = 0;

            if (this.isInFavoritesTab) {
                getElem(`menuTab:0`).click();
                return true;
            }

            for (const category of Object.values(menuContent)) {
                if (this.goToItem(stackItem, category as IMenuItem[], "", i)) return true;
                i++;
            }

            return false;
        }

        for (const item of items) {
            if (item === stackItem) {
                const title = parentLabel || menuTabs[tabIndex].label;
                this.updateUtilsBar(title);
                this.renderItems(items);
                this.currentItem = item;
                return true;
            }

            if (item.settings) {
                if (this.goToItem(stackItem, item.settings, item.type === "group" ? item.label : `${item.label} Settings`, tabIndex)) return true;
            }
        }

        return false;
    }

    static updateUtilsBar(title = "") {
        this.utilsTitle.innerText = title;

        if (this.backwardStack.isEmpty()) {
            this.backwardButton.style.color = "var(--generic-white-3)";
            this.backwardButton.style.pointerEvents = "none";
        } else {
            this.backwardButton.style.color = "var(--generic-white-2)";
            this.backwardButton.style.pointerEvents = "all";
        }

        if (this.forwardStack.isEmpty()) {
            this.forwardButton.style.color = "var(--generic-white-3)";
            this.forwardButton.style.pointerEvents = "none";
        } else {
            this.forwardButton.style.color = "var(--generic-white-2)";
            this.forwardButton.style.pointerEvents = "all";
        }
    }

    private static readonly oldItems = new Set<IMenuItem>();

    static renderItems(items: IMenuItem[], contentElement?: HTMLElement, tabIndex?: number, isNested: boolean = false) {
        contentElement = contentElement ?? this.contentElement;
        const isInDropdownContent = contentElement !== this.contentElement;
        contentElement.innerHTML = "";

        if (!isInDropdownContent) {
            for (const item of this.oldItems) item.update = undefined;
            this.oldItems.clear();
        }
        for (const item of items) {
            this.oldItems.add(item);
        }

        if (items.length) {
            const frag = document.createDocumentFragment();
            const target = frag as unknown as HTMLElement;
            let hasDirectSpecial = false;

            for (const item of items) {
                if (item.type === "chat-log" || item.type === "config-ui" || item.type === "saved-configs") {
                    hasDirectSpecial = true;
                    break;
                }
            }

            if (hasDirectSpecial) {
                for (const item of items) {
                    if (item.type === "toggle") drawMenuToggle(item, contentElement, isNested, isInDropdownContent);
                    else if (item.type === "select") drawMenuSelect(item, contentElement, isInDropdownContent);
                    else if (item.type === "slider") drawMenuSlider(item, contentElement, isInDropdownContent);
                    else if (item.type === "paragraph") drawMenuParagraph(item, contentElement);
                    else if (item.type === "group") drawMenuGroup(item, contentElement);
                    else if (item.type === "number") drawNumberInput(item, contentElement, isInDropdownContent);
                    else if (item.type === "chat-log") drawChatLog();
                    else if (item.type === "config-ui") drawConfigUI();
                    else if (item.type === "saved-configs") drawSavedConfigs();
                }
            } else {
                for (const item of items) {
                    if (item.type === "toggle") drawMenuToggle(item, target, isNested, isInDropdownContent);
                    else if (item.type === "select") drawMenuSelect(item, target, isInDropdownContent);
                    else if (item.type === "slider") drawMenuSlider(item, target, isInDropdownContent);
                    else if (item.type === "paragraph") drawMenuParagraph(item, target);
                    else if (item.type === "group") drawMenuGroup(item, target);
                    else if (item.type === "number") drawNumberInput(item, target, isInDropdownContent);
                }
                contentElement.appendChild(frag);
            }
        } else {
            const noItemsElem = document.createElement("div");
            noItemsElem.classList.add("noTabTtems");
            noItemsElem.innerHTML = tabIndex === 0 ? "You haven't favorited any toggles just yet." : "There are no items in this tab yet.<br>Please check back in a future update.";
            contentElement.appendChild(noItemsElem);
        }
    }

    static selectedTab = 1;
    static isInFavoritesTab = false;

    static renderTabs() {
        const tabHolder = this.tabHolder;

        for (let i = 0; i < menuTabs.length; i++) {
            const tab = menuTabs[i];

            const tabElem = document.createElement("div");
            tabElem.id = `menuTab:${i}`;
            tabElem.classList.add("menuTab");
            tabElem.innerHTML = `
                ${tab.icon.replace(/REPLACE_WITH_COLOR/g, "var(--generic-white)")}
                ${tab.label}
            `;

            tabElem.onclick = () => {
                if (this.selectedTab !== i) {
                    const oldElem = getElem(`menuTab:${this.selectedTab}`);
                    const oldTab = menuTabs[this.selectedTab];

                    oldElem.classList.remove("activeTab");
                    oldElem.innerHTML = `
                        ${oldTab.icon.replace(/REPLACE_WITH_COLOR/g, "var(--generic-white)")}
                        ${oldTab.label}
                    `;
                    this.selectedTab = i;
                }

                tabElem.classList.add("activeTab");
                tabElem.innerHTML = `
                    ${tab.icon.replace(/REPLACE_WITH_COLOR/g, "var(--theme-primary)")}
                    ${tab.label}
                `;

                const key = tab.label.toLowerCase() as keyof typeof menuContent;

                if (i === 0) {
                    const favoriteItems = [];

                    for (const id in this.itemMap) {
                        const item = this.itemMap[id];
                        if (!item.isFavorited) continue;
                        favoriteItems.push(item);
                    }

                    this.renderItems(favoriteItems, undefined, i);
                    this.isInFavoritesTab = true;
                    this.currentItem = favoriteItems[0];
                } else {
                    this.renderItems(menuContent[key]);
                    this.currentItem = menuContent[key][0];
                    this.isInFavoritesTab = false;
                }

                this.backwardStack.clear();
                this.forwardStack.clear();
                this.updateUtilsBar(tab.label);
            };

            tabHolder.appendChild(tabElem);
        }

        getElem(`menuTab:1`).click();
    }

    static makeDraggable(menu: HTMLElement, handle: HTMLElement) {
        let offsetX = 0;
        let offsetY = 0;
        let pendingX = 0;
        let pendingY = 0;
        let rafId = 0;
        let previousUserSelect = "";
        let dragging = false;

        const applyPos = () => {
            rafId = 0;
            menu.style.left = `${pendingX}px`;
            menu.style.top = `${pendingY}px`;
        };

        const onMouseMove = (e: MouseEvent) => {
            e.preventDefault();
            pendingX = e.clientX - offsetX;
            pendingY = e.clientY - offsetY;
            if (!rafId) rafId = requestAnimationFrame(applyPos);
        };

        const onMouseUp = () => {
            if (!dragging) return;
            dragging = false;
            window.removeEventListener("blur", onMouseUp);
            document.removeEventListener("mousemove", onMouseMove);
            document.removeEventListener("mouseup", onMouseUp);
            if (rafId) {
                cancelAnimationFrame(rafId);
                applyPos();
            }
            document.body.style.userSelect = previousUserSelect;
        };

        handle.addEventListener("mousedown", (e) => {
            if (e.button !== 0 || dragging) return;
            dragging = true;
            previousUserSelect = document.body.style.userSelect;
            menu.style.transform = "none";

            const rect = menu.getBoundingClientRect();
            offsetX = e.clientX - rect.left;
            offsetY = e.clientY - rect.top;

            document.body.style.userSelect = "none";
            window.addEventListener("blur", onMouseUp);
            document.addEventListener("mousemove", onMouseMove);
            document.addEventListener("mouseup", onMouseUp);
        });
    }
}
