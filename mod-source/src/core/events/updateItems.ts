import items from "@constants/items";
import Client from "@core/Client";
import { renderUpgrades } from "@core/events/updateUpgrades";
import getElem from "@utils/dom/getElem";

const actionBarItemCache: (HTMLDivElement | undefined)[] = [];

function getActionBarItem(index: number): HTMLDivElement {
    let elem = actionBarItemCache[index];
    if (!elem || !elem.isConnected) {
        elem = getElem<"div">(`action-bar-item-${index}`);
        actionBarItemCache[index] = elem;
    }
    return elem;
}

export default function updateItems(data: number[] | null, wpn: boolean) {
    const player = Client.player;
    if (!player || !Client.alive) return;

    if (data) {
        if (wpn) {
            player.weapons = data;
            if (player.weaponData) {
                if (typeof data[0] === "number") {
                    player.weaponData.primary = data[0];
                    player.weaponData.primaryConfirmed = true;
                }
                if (typeof data[1] === "number") {
                    player.weaponData.secondary = data[1];
                    player.weaponData.secondaryConfirmed = true;
                }
            }
            // Apply a confirmed replacement in the currently selected slot.
            // A manual slot switch while waiting must survive the inventory reply.
            const slot = items.weapons[Client.weaponIndex]?.type;
            const replacement = data[slot];
            if (slot !== undefined && items.weapons[replacement]?.type === slot) {
                Client.weaponIndex = replacement;
            } else if (!data.includes(Client.weaponIndex) && Number.isInteger(data[0]) && items.weapons[data[0]]) {
                Client.weaponIndex = data[0];
            }
        } else player.items = data;
    } else if (!player.weapons.includes(Client.weaponIndex) && items.weapons[player.weapons[0]]) {
        Client.weaponIndex = player.weapons[0];
    }

    for (let i = 0; i < items.list.length; i++) {
        const tmpId = items.weapons.length + i;
        getActionBarItem(tmpId).style.display = player.items.includes(items.list[i].id) ? "inline-block" : "none";
    }

    for (let i = 0; i < items.weapons.length; i++) {
        getActionBarItem(i).style.display = player.weapons[items.weapons[i].type] == items.weapons[i].id ? "inline-block" : "none";
    }

    // U can precede V. Refresh eligibility using the new inventory without
    // spending a point. The spawn snapshot also clears the previous life's UI.
    renderUpgrades(false);
}
