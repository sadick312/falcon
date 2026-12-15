import items from "@constants/items";
import Client from "@core/Client";
import Menu from "@menu/Menu";

// v1.8.2 stores weapon prerequisites as IDs. The native client converts each
// raw item prerequisite to an ID by subtracting its offset from the item index.
export function canUpgrade(id: number, age: number) {
    if (!Number.isInteger(id) || id < 0) return false;

    const weapon = items.weapons[id];
    const choice = weapon ?? items.list[id - items.weapons.length];
    if (!choice || choice.age !== age) return false;

    const pre = choice.pre;
    if (pre === undefined) return true;
    if ((age === 8 || age === 9) && Menu.getValue("allLateWeapons")) return true;

    const player = Client.player;
    if (!player) return false;

    // Weapons store prerequisite IDs directly. Items store relative offsets.
    return weapon
        ? player.weapons.includes(pre)
        : player.items.includes(choice.id - pre);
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
