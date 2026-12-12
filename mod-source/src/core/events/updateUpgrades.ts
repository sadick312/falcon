import items from "@constants/items";
import Client from "@core/Client";
import Menu from "@menu/Menu";
import PacketMap from "@root/utils/socket/PacketMap";
import getElem from "@utils/dom/getElem";

const upgradeHolder = getElem<"div">("upgrade-holder");
const upgradeCounter = getElem<"div">("upgrade-counter");
const tmpUpgradeList: number[] = [];
let selectionSent = false;

function isWeaponChoiceAge(age: number) {
    return age === 8 || age === 9;
}

export function refreshWeaponChoices() {
    const player = Client.player;
    if (player?.upgradePoints > 0 && isWeaponChoiceAge(player.upgrAge)) {
        updateUpgrades(player.upgradePoints, player.upgrAge);
    }
}

export default function updateUpgrades(points: number, age: number) {
    // A repeated U packet or a toggle redraw must not unlock a second choice.
    if (age !== Client.player.upgrAge) selectionSent = false;
    Client.player.upgradePoints = points;
    Client.player.upgrAge = age;
    if (age === 2) Client.upgradesObtained.clear();

    if (points > 0) {
        const tmpList = tmpUpgradeList;
        tmpUpgradeList.length = 0;
        upgradeHolder.innerHTML = "";

        const manualChoice = isWeaponChoiceAge(age);
        const requirePre = manualChoice && !Menu.getValue("allWeaponUpgrades");
        for (let i = 0; i < items.weapons.length; i++) {
            const wpn = items.weapons[i];
            if (wpn.age === age) {
                if (requirePre && wpn.pre !== undefined && !Client.player.weapons.includes(wpn.pre)) continue;
                const elem = document.createElement("div");
                elem.id = `upgrade-item-${i}`;
                elem.className = "action-bar-item";

                elem.style.backgroundImage = getElem<"div">(`action-bar-item-${i}`).style.backgroundImage;
                upgradeHolder.appendChild(elem);
                tmpList.push(i);
            }
        }

        for (let i = 0; i < items.list.length; i++) {
            const item = items.list[i];

            if (item.age == age) {
                const tmpId = i + items.weapons.length;
                const elem = document.createElement("div");
                elem.id = `upgrade-item-${tmpId}`;
                elem.className = "action-bar-item";

                elem.style.backgroundImage = getElem<"div">(`action-bar-item-${tmpId}`).style.backgroundImage;
                upgradeHolder.appendChild(elem);
                tmpList.push(tmpId);
            }
        }

        if (!manualChoice && Menu.getValue("autoUpgrade")) {
            if (tmpList.length === 1) {
                Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SEND_UPGRADE, tmpList[0]);
                return;
            } else {
                const _7thSlot = parseInt(Menu.getValue("7thSlot"));

                for (const id of tmpList) {
                    if (id === 17 || id === 31 || id === 23 || id === _7thSlot) {
                        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SEND_UPGRADE, id);
                        return;
                    }
                }
            }
        }

        for (let i = 0; i < tmpList.length; i++) {
            const tmpId = tmpList[i];
            const elem = getElem(`upgrade-item-${tmpId}`);

            elem.onclick = () => {
                if (manualChoice) {
                    if (selectionSent || Client.player?.upgrAge !== age || Client.player.upgradePoints <= 0) return;
                    selectionSent = true;
                }
                Client.socket.sendMsg(
                    PacketMap.CLIENT_TO_SERVER.SEND_UPGRADE,
                    tmpId
                );
            };
        }

        if (tmpList.length) {
            upgradeHolder.style.display = "flex";
            upgradeCounter.style.display = "block";
            upgradeCounter.innerHTML = `SELECT ITEMS (${Math.min(9, points)})`;
        } else {
            upgradeHolder.style.display = "none";
            upgradeCounter.style.display = "none";
        }
    } else {
        upgradeHolder.style.display = "none";
        upgradeCounter.style.display = "none";
    }
}