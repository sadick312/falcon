import type Menu from "@menu/Menu";
import type { IMenuItem } from "@menu/Menu";
import drawItemBody from "./drawItemBody";
import drawItemLabel from "./drawItemLabel";

/** "KeyF" -> "F", "Digit3" -> "3", "" -> "None"; anything else as the browser names it ("Space", "ShiftLeft"). */
export function keyLabel(code: string) {
    if (!code) return "None";
    return code.replace(/^Key(?=[A-Z]$)/, "").replace(/^Digit(?=\d$)/, "");
}

/** Keys the game and Falcon always use (movement, chat, menu): never bindable. */
const FIXED_KEYS = /^(Key[WASD]|Arrow\w+|Enter|Escape)$/;

/** Stops the key button that is waiting for a key, if any. */
let stopWaiting: (() => void) | null = null;

/**
 * A keybind setting: a button showing the key. Click it, then press a key: that key's KeyboardEvent.code is stored.
 * Esc cancels (and so do the fixed keys WASD, arrows and Enter: the old key stays), Backspace or Delete unbinds. The key press is kept from the game and the menu's own Esc toggle.
 */
export default function drawMenuKeybind(item: IMenuItem, contentElement: HTMLElement, menu: typeof Menu) {
    const isInDropdownContent = contentElement !== menu.contentElement;
    const body = drawItemBody();

    drawItemLabel(item, body, isInDropdownContent);

    const button = document.createElement("button");
    button.type = "button";
    // The original Falcon Keybinds tab's key button.
    button.classList.add("keybindButton");
    const show = () => {
        button.textContent = keyLabel(typeof item.status === "string" ? item.status : "");
        button.setAttribute("aria-label", `${item.label}: ${button.textContent}. Click to change.`);
    };
    show();

    button.onclick = (ev) => {
        ev.stopPropagation();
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

            stop();
            menu.saveSettings();
        };

        // A click anywhere else (closing the menu, another tab, the game) stops waiting, so a later key press in the
        // game isn't taken as the new key.
        const onMouseDown = (event: MouseEvent) => {
            if (event.target !== button) stop();
        };

        // Capture on window runs before the game's and the menu's document listeners.
        window.addEventListener("keydown", onKey, true);
        window.addEventListener("mousedown", onMouseDown, true);
        stopWaiting = stop;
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
