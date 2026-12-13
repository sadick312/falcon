import items from "@constants/items";
import Client from "@core/Client";
import { renderUpgrades } from "@core/events/updateUpgrades";
import getElem from "@utils/dom/getElem";

export default function updateItems(data: number[] | null, wpn: boolean) {
    const player = Client.player;
    if (!player || !Client.alive) return;

    if (data) {
        if (wpn) {
            player.weapons = data;
            // Apply a confirmed replacement in the currently selected slot.
            // A manual slot switch while waiting must survive the inventory reply.
            const slot = items.weapons[Client.weaponIndex]?.type;
            const replacement = data[slot];
            if (slot !== undefined && items.weapons[replacement]?.type === slot) Client.weaponIndex = replacement;
        } else player.items = data;
    } else if (!player.weapons.includes(Client.weaponIndex)) {
        Client.weaponIndex = player.weapons[0];
    }

    for (let i = 0; i < items.list.length; i++) {
        const tmpId = items.weapons.length + i;
        getElem<"div">(`action-bar-item-${tmpId}`).style.display = player.items.includes(items.list[i].id) ? "inline-block" : "none";
    }

    for (let i = 0; i < items.weapons.length; i++) {
        getElem<"div">(`action-bar-item-${i}`).style.display = player.weapons[items.weapons[i].type] == items.weapons[i].id ? "inline-block" : "none";
    }

    // U can precede V. Refresh eligibility using the new inventory without
    // spending a point. The spawn snapshot also clears the previous life's UI.
    renderUpgrades(false);
}
