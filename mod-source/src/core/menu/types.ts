// Shapes of the menu's tabs and settings.
import type Menu from "./Menu";
export interface IMenuTab {
    label: string;
    icon: string;
}

interface IMenuOptions {
    label: string;
    value: unknown;
}

export interface IMenuItem {
    label: string;
    description?: string;
    id: string;
    type:
        | "toggle"
        | "select"
        | "number"
        | "slider"
        | "paragraph"
        | "group"
        | "chat-log"
        | "saved-configs"
        | "config-ui"
        | "keybind"
        | "keybind-reset"
        | "category";
    settings?: IMenuItem[];
    icon?: string;
    options?: IMenuOptions[];
    status?: unknown;
    min?: number;
    max?: number;
    step?: number;
    disabled?: boolean;
    isDropdownToggled?: boolean;
    isFavorited?: boolean;
    unchangable?: boolean;
    neverSave?: boolean;
    /** Left out of every menu list (tabs, groups, dropdowns, Favorites); the setting itself still loads, saves and works. */
    hidden?: boolean;
    /** Drawn only while this returns true (checked on every draw, e.g. a slider that only matters for one select option). */
    visibleIf?: (menu: typeof Menu) => boolean;
    update?: () => void;
    /** Selects only: runs after the user picks an option in the menu, before it saves. Never on load. */
    onChange?: (menu: typeof Menu) => void;
    /** Set while the item is drawn: shows or hides its reset-to-default button. */
}

/** "falcon-configs" in localStorage: config name -> saved item statuses (undefined once deleted). */
export type SavedConfigs = Record<string, Record<string, unknown> | undefined>;

export interface IMenuContent {
    favorites: IMenuItem[];
    combat: IMenuItem[];
    utility: IMenuItem[];
    defense: IMenuItem[];
    visual: IMenuItem[];
    console: IMenuItem[];
    configs: IMenuItem[];
    keybinds: IMenuItem[];
    experimentals: IMenuItem[];
    credits: IMenuItem[];
}
