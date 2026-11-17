import type Menu from "@menu/Menu";
import type { IMenuItem } from "@menu/Menu";
import drawItemBody from "./drawItemBody";
import drawItemLabel from "./drawItemLabel";
import { CONTEXT_ONLY, KEYBIND_DEFAULTS, KEYBIND_SETTING_PREFIX, MOUSE_OK, type KeybindId } from "../content/keybinds";

/** Names of the mouse buttons a keybind can hold ("Mouse<MouseEvent.button>"), as the original showed them. */
const MOUSE_LABELS: Record<string, string> = { Mouse0: "Left Click", Mouse1: "Middle Click", Mouse2: "Right Click" };

/** "KeyF" -> "F", "Digit3" -> "3", "Mouse0" -> "Left Click", "" -> "None"; anything else as the browser names it ("Space", "ShiftLeft"). */
export function keyLabel(code: string) {
    if (!code) return "None";
    if (MOUSE_LABELS[code]) return MOUSE_LABELS[code];
    return code.replace(/^Key(?=[A-Z]$)/, "").replace(/^Digit(?=\d$)/, "");
}

/** Keys the game and Falcon always use (movement, chat, menu): never bindable. */
const FIXED_KEYS = /^(Key[WASD]|Arrow\w+|Enter|Escape)$/;

/** Stops the key button that is waiting for a key, if any. */
let stopWaiting: (() => void) | null = null;

/**
 * A keybind setting: a button showing the key. Click it, then press a key (its KeyboardEvent.code is stored) or press
 * the waiting button again with a mouse button ("Mouse<button>"). The click that started waiting is never taken as
 * the new key; a click anywhere else stops waiting. Esc cancels (and so do the fixed keys WASD, arrows and Enter: the old key stays), Backspace or Delete unbinds. The key press is kept from the game and the menu's own Esc toggle.
 */
export default function drawMenuKeybind(item: IMenuItem, contentElement: HTMLElement, menu: typeof Menu) {
    const isInDropdownContent = contentElement !== menu.contentElement;
    const body = drawItemBody();

    drawItemLabel(item, body, isInDropdownContent);

    const button = document.createElement("button");
    button.type = "button";
    // The original Falcon Keybinds tab's key button.
    button.classList.add("keybindButton");
    const ownId = item.id.slice(KEYBIND_SETTING_PREFIX.length) as KeybindId;
    const show = () => {
        const code = typeof item.status === "string" ? item.status : "";
        button.textContent = keyLabel(code);
        // Like the original: a key used by another action too shows in red, with who else uses it. Replay-only
        // keybinds never conflict.
        const others = code && !CONTEXT_ONLY.has(ownId) ? (Object.keys(KEYBIND_DEFAULTS) as KeybindId[])
            .filter(id => !CONTEXT_ONLY.has(id))
            .map(id => menu.itemMap[KEYBIND_SETTING_PREFIX + id])
            .filter(other => other && other !== item && other.status === code)
            .map(other => other!.label) : [];
        button.classList.toggle("keybindConflict", others.length > 0);
        button.title = others.length ? "Also used by: " + others.join(", ") : "";
        button.setAttribute("aria-label", `${item.label}: ${button.textContent}.${others.length ? ` ${button.title}.` : ""} Click to change.`);
    };
    show();

    // The click that follows a mouse button being bound on this button must not start waiting again.
    let skipClick = false;

    button.onclick = (ev) => {
        ev.stopPropagation();
        if (skipClick) {
            skipClick = false;
            return;
        }
        // Only one button waits at a time: clicking another one stops the first.
        stopWaiting?.();
        button.textContent = "Press a key...";
        button.classList.add("keybindCapturing");

        const stop = () => {
            window.removeEventListener("keydown", onKey, true);
            window.removeEventListener("mousedown", onMouseDown, true);
            if (stopWaiting === stop) stopWaiting = null;
            button.classList.remove("keybindCapturing");
            show();
        };

        const onKey = (event: KeyboardEvent) => {
            // The menu redrew and this button is gone: leave the key to the game.
            if (!button.isConnected) {
                stop();
                return;
            }

            event.preventDefault();
            event.stopImmediatePropagation();

            if (event.code === "Backspace" || event.code === "Delete") item.status = "";
            else if (event.code && !FIXED_KEYS.test(event.code)) item.status = event.code;

            done();
            // Redraw the tab so every button's duplicate marking follows the change.
            menu.rerender();
        };

        const done = () => {
            stop();
            menu.saveSettings();
        };

        // A mouse press on this waiting button binds that mouse button. Not anywhere, as in the original: a click
        // anywhere else (closing the menu, another tab, the game) stops waiting instead, so a later key press in the
        // game isn't taken as the new key. Added during the starting click, after its mousedown: it can't bind itself.
        const onMouseDown = (event: MouseEvent) => {
            if (event.target !== button || !button.isConnected) {
                stop();
                return;
            }
            // A pressed-once action can't fire from a mouse button: keep waiting for a key.
            if (!MOUSE_OK.has(ownId)) return;

            event.preventDefault();
            event.stopImmediatePropagation();
            skipClick = true;
            item.status = `Mouse${event.button}`;
            done();
            // Redrawn after this press's click, which the old button takes (skipClick): it can't re-arm a new one.
            setTimeout(() => menu.rerender(), 0);
        };

        // Capture on window runs before the game's and the menu's document listeners.
        window.addEventListener("keydown", onKey, true);
        window.addEventListener("mousedown", onMouseDown, true);
        stopWaiting = stop;
    };

    body.appendChild(button);
    contentElement.appendChild(body);
}

/** The Keybinds tab's intro with the original's "Reset all" button: every keybind back to its default key. */
export function drawKeybindReset(item: IMenuItem, contentElement: HTMLElement, menu: typeof Menu) {
    const body = drawItemBody();
    drawItemLabel(item, body);

    const button = document.createElement("button");
    button.type = "button";
    button.classList.add("keybindButton");
    button.textContent = "Reset all";
    button.style.minWidth = "90px";
    button.onclick = (ev) => {
        ev.stopPropagation();
        for (const id of Object.keys(KEYBIND_DEFAULTS) as KeybindId[]) {
            const setting = menu.itemMap[KEYBIND_SETTING_PREFIX + id];
            if (setting) setting.status = KEYBIND_DEFAULTS[id];
        }
        menu.saveSettings();
        menu.rerender();
    };

    body.appendChild(button);
    contentElement.appendChild(body);
}

/** A category heading in the Keybinds tab ("Combat", "Placement", "Utility"). */
export function drawKeybindCategory(item: IMenuItem, contentElement: HTMLElement) {
    const header = document.createElement("div");
    header.classList.add("keybindCategory");
    header.textContent = item.label;
    contentElement.appendChild(header);
}
