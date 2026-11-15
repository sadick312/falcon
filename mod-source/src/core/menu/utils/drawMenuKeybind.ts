import type Menu from "@menu/Menu";
import type { IMenuItem } from "@menu/Menu";
import drawItemBody from "./drawItemBody";
import drawItemLabel from "./drawItemLabel";

/** "KeyF" -> "F", "Digit3" -> "3", "" -> "None"; anything else as the browser names it ("Space", "ShiftLeft"). */
export function keyLabel(code: string) {
    if (!code) return "None";
    return code.replace(/^Key(?=[A-Z]$)/, "").replace(/^Digit(?=\d$)/, "");
}

/**
 * A keybind setting: a button showing the key. Click it, then press a key: that key's KeyboardEvent.code is stored.
 * Esc cancels, Backspace or Delete unbinds. The key press is kept from the game and the menu's own Esc toggle.
 */
export default function drawMenuKeybind(item: IMenuItem, contentElement: HTMLElement, menu: typeof Menu) {
    const isInDropdownContent = contentElement !== menu.contentElement;
    const body = drawItemBody();

    drawItemLabel(item, body, isInDropdownContent);

    const button = document.createElement("button");
    button.type = "button";
    // Same look as the selects next to it.
    button.classList.add("menuSelector");
    const show = () => {
        button.textContent = keyLabel(typeof item.status === "string" ? item.status : "");
        button.setAttribute("aria-label", `${item.label}: ${button.textContent}. Click to change.`);
    };
    show();

    button.onclick = (ev) => {
        ev.stopPropagation();
        button.textContent = "Press a key...";

        const onKey = (event: KeyboardEvent) => {
            event.preventDefault();
            event.stopImmediatePropagation();
            window.removeEventListener("keydown", onKey, true);

            if (event.code === "Backspace" || event.code === "Delete") item.status = "";
            else if (event.code !== "Escape" && event.code) item.status = event.code;

            show();
            menu.saveSettings();
        };
        // Capture on window runs before the game's and the menu's document listeners.
        window.addEventListener("keydown", onKey, true);
    };

    body.appendChild(button);
    contentElement.appendChild(body);
}
