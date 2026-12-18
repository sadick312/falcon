import items, { LIST_ID_MAP } from "@constants/items";
import Client from "@core/Client";
import { canUpgrade } from "@core/events/upgradeChoices";
import Menu from "@menu/Menu";
import PacketMap from "@root/utils/socket/PacketMap";
import getElem from "@utils/dom/getElem";

const upgradeHolder = getElem<"div">("upgrade-holder");
const upgradeCounter = getElem<"div">("upgrade-counter");
const choices: number[] = [];

function hideUpgrades() {
    upgradeHolder.replaceChildren();
    upgradeHolder.style.display = "none";
    upgradeCounter.style.display = "none";
}

function submit(id: number) {
    Client.socket?.sendMsg(PacketMap.CLIENT_TO_SERVER.SEND_UPGRADE, id);
    if (Client.player && Client.upgradesObtained.has(Client.player.upgrAge)) hideUpgrades();
}

export default function updateUpgrades(points: number, age: number) {
    const player = Client.player;
    if (!player || !Client.alive || !Number.isInteger(points) || points < 0 ||
        !Number.isInteger(age) || age < player.upgrAge) return;
    player.upgradePoints = points;
    player.upgrAge = age;
    renderUpgrades(true);
}

export function refreshLateUpgrades() {
    const age = Client.player?.upgrAge;
    if (Client.alive && (age === 8 || age === 9)) renderUpgrades(false);
}

export function renderUpgrades(allowAuto: boolean) {
    const { upgradePoints: points, upgrAge: age } = Client.player;
    if (!points || Client.mode !== "normal" || Client.upgradesObtained.has(age)) return hideUpgrades();

    choices.length = 0;
    const offset = items.weapons.length;
    for (const weapon of items.weapons) {
        if (canUpgrade(weapon.id, age)) choices.push(weapon.id);
    }
    for (const item of items.list) {
        if (canUpgrade(offset + item.id, age)) choices.push(offset + item.id);
    }
    if (!choices.length) return hideUpgrades();

    // Preserve earlier Auto Upgrade preferences. Even a single Age 8/9 option
    // needs a manual click, including when the preceding inventory is late.
    if (allowAuto && age < 8 && Menu.getValue("autoUpgrade")) {
        if (choices.length === 1) return submit(choices[0]);
        const seventhSlot = Number(Menu.getValue("7thSlot"));
        for (const id of choices) {
            if (id === offset + LIST_ID_MAP.COOKIE || id === offset + LIST_ID_MAP.PIT_TRAP ||
                id === offset + LIST_ID_MAP.GREATER_SPIKES || (age === 7 && id === seventhSlot)) {
                return submit(id);
            }
        }
    }

    upgradeHolder.replaceChildren();
    for (const id of choices) {
        const weapon = items.weapons[id];
        const elem = document.createElement("div");
        elem.id = `upgrade-item-${id}`;
        elem.className = "action-bar-item";
        elem.title = (weapon ?? items.list[id - offset]).name;
        // The age 6 secondary may be the last route to an eligible Age 8 pick.
        if (age === 6 && !items.weapons.some(w => w.age === 8 && (w.pre === id || canUpgrade(w.id, 8))) &&
            !items.list.some(item => canUpgrade(offset + item.id, 8))) {
            elem.title += " — This loadout has no Age 8 upgrade.";
        }
        const image = getElem<"div">(`action-bar-item-${id}`).style.backgroundImage;
        elem.style.backgroundImage = image || (weapon ? `url("../../img/weapons/${weapon.src}.png")` : "");
        elem.onclick = () => {
            if (document.getElementById(elem.id) === elem) submit(id);
        };
        upgradeHolder.appendChild(elem);
    }
    upgradeHolder.style.display = "flex";
    upgradeCounter.style.display = "block";
    upgradeCounter.textContent = `SELECT ITEMS (${Math.min(9, points)})`;
}
