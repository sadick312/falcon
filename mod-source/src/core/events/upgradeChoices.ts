import items from "@constants/items";
import Client from "@core/Client";

// v1.8.2 stores weapon prerequisites as IDs. The native client converts each
// raw item prerequisite to an ID by subtracting its offset from the item index.
export function canUpgrade(id: number, age: number) {
    if (!Number.isInteger(id) || id < 0) return false;
    const weapon = items.weapons[id];
    if (weapon) {
        return weapon.age === age && (weapon.pre === undefined || Client.player.weapons.includes(weapon.pre));
    }
    const item = items.list[id - items.weapons.length];
    return !!item && item.age === age && (item.pre === undefined || Client.player.items.includes(item.id - item.pre));
}

// Called only by the outgoing filter, after the socket's OPEN check. A second
// click on a different icon spends the same point, even if U or V is delayed.
export function claimUpgrade(id: number) {
    const player = Client.player;
    if (Client.mode !== "normal" || !Client.alive || !player || player.upgradePoints <= 0) return false;
    if (Client.upgradesObtained.has(player.upgrAge) || !canUpgrade(id, player.upgrAge)) return false;
    Client.upgradesObtained.add(player.upgrAge);
    return true;
}
