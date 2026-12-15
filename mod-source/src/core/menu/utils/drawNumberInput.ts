import Menu, { IMenuItem } from "@menu/Menu";
import drawItemBody from "@menu/utils/drawItemBody";
import drawItemLabel from "@menu/utils/drawItemLabel";

export default function drawNumberInput(
    item: IMenuItem,
    contentElement: HTMLElement,
    isInDropdownContent: boolean = contentElement !== Menu.contentElement
) {

    const body = drawItemBody();
    body.style.pointerEvents = "none";

    const iconHolderElem = document.createElement("div");

    if (item.icon) {
        iconHolderElem.classList.add("menuItemIconHolder");
        iconHolderElem.innerHTML = `
            ${item.icon.replace(/REPLACE_WITH_COLOR/g, `var(--generic-white-2)`)}
        `;

        body.appendChild(iconHolderElem);
    }

    drawItemLabel(item, body, isInDropdownContent);

    const input = document.createElement("input");
    input.type = "number";
    input.classList.add("menuNumberInput");
    input.value = item.status;
    body.appendChild(input);

    if (typeof item.min === "number") input.min = String(item.min);
    if (typeof item.step === "number") input.step = String(item.step);
    if (typeof item.max === "number") input.max = String(item.max);

    item.update = () => {
        input.value = String(item.status);
    };

    input.addEventListener("input", () => {
        if (!input.validity.valid || !Number.isFinite(input.valueAsNumber)) return;
        item.status = input.value;
    });

    input.addEventListener("change", () => {
        input.value = String(item.status);
        if (!item.neverSave) Menu.saveSettings();
    });
    contentElement.appendChild(body);
}