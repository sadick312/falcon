// Keybind registry (F-08): which key each macro uses, chosen in the menu's Keybinds group (utility tab).
// isDown reads the same Input.keys state the hard-coded keys did, so with the default keys nothing changes.
import Menu from "./Menu";
import { Input } from "@ui/Input";
import { KEYBIND_DEFAULTS, KEYBIND_SETTING_PREFIX, type KeybindId } from "./content/keybinds";

export type { KeybindId } from "./content/keybinds";

// "keybind:<id>" built once, not on every isDown call (it runs every tick).
const settingIds = Object.fromEntries(
    (Object.keys(KEYBIND_DEFAULTS) as KeybindId[]).map(id => [id, KEYBIND_SETTING_PREFIX + id])
) as Record<KeybindId, string>;

export default class Keybinds {
    /** The KeyboardEvent.code bound to `id` ("" = unbound). The default until the menu has loaded. */
    static get(id: KeybindId): string {
        const code: unknown = Menu.getValue(settingIds[id]);
        return typeof code === "string" ? code : KEYBIND_DEFAULTS[id];
    }

    /** Whether the key bound to `id` is held now. Always false while unbound. */
    static isDown(id: KeybindId): boolean {
        const code = this.get(id);
        return code !== "" && Input.keys[code] === true;
    }
}
