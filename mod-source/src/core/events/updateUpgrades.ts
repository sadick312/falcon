import items from "@constants/items";
import Client from "@core/Client";
import Menu from "@menu/Menu";
import PacketMap from "@root/utils/socket/PacketMap";
import getElem from "@utils/dom/getElem";
import { CLASSIC_AGES, ClassicCombo, combosAt, planBuild, planClassicPick } from "./classicUpgrades";

const upgradeHolder = getElem<"div">("upgrade-holder");
const upgradeCounter = getElem<"div">("upgrade-counter");
const tmpUpgradeList: number[] = [];

/**
 * The Menu value for "leave this age to me", in the age 2 / 6 / 8 / 9 choices ("upgradeAge2" ...): mostly weapons,
 * which Auto Upgrade used to leave to you.
 */
const MANUAL_PICK = -1;

/** Upgrade ids Auto Upgrade always takes when offered (cookie, pit trap, greater spikes), plus the 7th Slot choice. */
const PREFERRED = [17, 31, 23];

let fallbackTimer: number | undefined;

/** The Classic combo button clicked this life: its age 9 pick is sent when age 9 comes. Forgotten below age 8. */
let clickedCombo: ClassicCombo | undefined;

const isClassicAge = (age: number) => (CLASSIC_AGES as readonly number[]).includes(age);

/** Classic Upgrades' pick at `age` from the combo button clicked this life, if it's offered. */
function classicPick(age: number, offered: readonly number[]): number | undefined {
    const id = clickedCombo && planClassicPick(clickedCombo.picks, age, Client.player.weapons);
    return id !== undefined && offered.includes(id) ? id : undefined;
}

/** The Weapon Build's wish per slot (-1: none), from the Auto Upgrade menu. */
function buildWish(): [primary: number, secondary: number] {
    const toId = (value: number) => isNaN(value) ? -1 : value;
    return [toId(parseInt(Menu.getValue("buildPrimary"))), toId(parseInt(Menu.getValue("buildSecondary")))];
}

let warnedBuild = "";

/**
 * The Weapon Build's pick at `age` if it's offered: the normal path (with prerequisites) when one exists, else with
 * Classic Upgrades on the path that skips them. Undefined when the build has no pick here or can't be made.
 */
function buildPick(age: number, offered: readonly number[]): number | undefined {
    const [primary, secondary] = buildWish();
    if (primary === -1 && secondary === -1) return undefined;

    const classic = !!Menu.getValue("classicUpgrades");
    const plan = planBuild(primary, secondary, false) ?? (classic ? planBuild(primary, secondary, true) : undefined);
    if (!plan) {
        const key = `${primary},${secondary},${classic}`;
        if (warnedBuild !== key) {
            warnedBuild = key;
            console.warn(`[Falcon] Weapon Build ${primary} + ${secondary} can't be made${classic ? "" : " without Classic Upgrades"}; using the Age Picks.`);
        }
        return undefined;
    }

    const id = plan.get(age);
    return id !== undefined && offered.includes(id) && !Client.player.weapons.includes(id) ? id : undefined;
}

/** Weapon slots the build keeps on their starting weapon (Tool Hammer): Auto Upgrade picks no weapon for them. */
function lockedSlots(): number[] {
    return buildWish().flatMap((id, type) => id !== -1 && items.weapons[id] && items.weapons[id].age === undefined ? [type] : []);
}

/** One button per Classic combo under the upgrade bar ("Katana + Musket", ...). */
function addComboButtons(age: number) {
    const combos = combosAt(age, Client.player.weapons);
    if (combos.length === 0) return;

    const row = document.createElement("div");
    row.style.cssText = "flex-basis: 100%; display: flex; flex-wrap: wrap; justify-content: center; gap: 6px;";
    for (const combo of combos) {
        const button = document.createElement("div");
        button.className = "classic-combo";
        button.textContent = combo.label;
        // pointer-events: #game-ui has none, like .action-bar-item the button takes clicks back from the canvas.
        button.style.cssText = "padding: 4px 8px; border-radius: 4px; background: rgba(0, 0, 0, 0.35); color: #fff; font-size: 14px; cursor: pointer; pointer-events: all;";
        button.onclick = () => {
            clickedCombo = combo;
            const id = planClassicPick(combo.picks, age, Client.player.weapons);
            if (id !== undefined) Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SEND_UPGRADE, id);
        };
        row.appendChild(button);
    }
    // The full-width row makes the holder full width: keep the icons centred above it.
    upgradeHolder.style.flexWrap = "wrap";
    upgradeHolder.style.justifyContent = "center";
    upgradeHolder.appendChild(row);
}

interface AutoUpgradeChoice {
    /** Send this upgrade now. */
    now?: number;
    /** Send this one after the manual-pick wait, if the same upgrade is still waiting. */
    later?: number;
}

/**
 * What Auto Upgrade picks from `offered` (upgrade ids: weapons by id, buildings by weapons.length + item id) at `age`:
 * the only option; else cookie / pit trap / greater spikes / the 7th Slot choice; else this age's Menu choice. With
 * "Spend Every Point", a point is never left unspent: a chosen upgrade that isn't offered (its prerequisite is
 * missing) is replaced by the first offered one, buildings before weapons; and an age left to you is picked the same
 * way once only buildings are offered, or after the manual-pick wait when weapons are.
 */
function chooseAutoUpgrade(offered: readonly number[], age: number): AutoUpgradeChoice {
    if (offered.length === 0) return {};
    if (offered.length === 1) return { now: offered[0] };

    const seventh = parseInt(Menu.getValue("7thSlot"));
    const preferred = offered.find(id => PREFERRED.includes(id) || id === seventh);
    if (preferred !== undefined) return { now: preferred };

    const choiceId = age === 2 ? parseInt(Menu.getValue("upgradeAge2")) :
        age === 6 ? parseInt(Menu.getValue("upgradeAge6")) :
            age === 8 ? parseInt(Menu.getValue("upgradeAge8")) :
                age === 9 ? parseInt(Menu.getValue("upgradeAge9")) : MANUAL_PICK;
    const chosen = isNaN(choiceId) ? MANUAL_PICK : choiceId;
    if (chosen !== MANUAL_PICK && offered.includes(chosen)) return { now: chosen };

    if (!Menu.getValue("upgradeSpendAll")) return {};

    const firstBuilding = offered.find(id => id >= items.weapons.length);
    const fallback = firstBuilding ?? offered[0];
    if (chosen !== MANUAL_PICK) return { now: fallback };
    if (firstBuilding !== undefined && offered.every(id => id >= items.weapons.length)) return { now: fallback };
    return { later: fallback };
}

// Auto-pick paths return early after clearing the bar: hide it so no empty "SELECT ITEMS (n)" stays.
function hideUpgradeBar() {
    upgradeHolder.style.display = "none";
    upgradeCounter.style.display = "none";
}

/** Weapons forgetRejectedUpgrades stopped holding at the last U. */
const letGo = new Set<number>();

/**
 * Forgets sent upgrades we don't own. The server ignores a rejected upgrade without a reply, and sends V before U for
 * an accepted one (UPGRADES.md), so at each U a sent upgrade we don't own was rejected: let it be sent again, and stop
 * holding the weapon PacketManager switched to when it was sent.
 */
function forgetRejectedUpgrades() {
    const player = Client.player;
    // A weapon let go at the last U whose reply was only late (a level-up U came first): hold it again once owned.
    for (const id of letGo) {
        const type = items.weapons[id]?.type;
        if (player.weapons.includes(id) && items.weapons[Client.weaponIndex]?.type === type) {
            Client.weaponIndex = id;
            Client.upgradesObtained.add(id);
        }
    }
    letGo.clear();

    for (const id of Client.upgradesObtained) {
        const owned = id < items.weapons.length
            ? player.weapons.includes(id)
            : player.items.includes(items.list[id - items.weapons.length]?.id ?? -1);
        if (owned) continue;

        Client.upgradesObtained.delete(id);
        if (Client.weaponIndex === id) {
            Client.weaponIndex = player.weapons[items.weapons[id]?.type ?? 0] ?? player.weapons[0] ?? 0;
            letGo.add(id);
        }
    }
}

export default function updateUpgrades(points: number, age: number) {
    Client.player.upgradePoints = points;
    Client.player.upgrAge = age;
    forgetRejectedUpgrades();
    if (age === 2) Client.upgradesObtained.clear();
    if (age < CLASSIC_AGES[0]) clickedCombo = undefined;

    if (points > 0) {
        const tmpList = tmpUpgradeList;
        tmpUpgradeList.length = 0;
        upgradeHolder.innerHTML = "";
        // The server checks a weapon's age, not its pre (UPGRADES.md): Classic shows every weapon of the age.
        const classic = Menu.getValue("classicUpgrades") && isClassicAge(age);

        for (const [i, wpn] of items.weapons.entries()) {
            const isWithinAge = wpn.pre === undefined || Client.player.weapons.indexOf(wpn.pre) >= 0;

            if (wpn.age === age && (Client.socket.isPrivateServer || isWithinAge || classic)) {
                const elem = document.createElement("div");
                elem.id = `upgrade-item-${i}`;
                elem.className = "action-bar-item";

                elem.style.backgroundImage = getElem<"div">(`action-bar-item-${i}`).style.backgroundImage;
                upgradeHolder.appendChild(elem);
                tmpList.push(i);
            }
        }

        for (const [i, item] of items.list.entries()) {
            // Like weapons above, and like the game: a building is only offered once you own its prerequisite.
            const hasPrerequisite = item.pre === undefined || Client.player.items.indexOf(item.pre) >= 0;

            if (item.age == age && (Client.socket.isPrivateServer || hasPrerequisite)) {
                const tmpId = i + items.weapons.length;
                const elem = document.createElement("div");
                elem.id = `upgrade-item-${tmpId}`;
                elem.className = "action-bar-item";

                elem.style.backgroundImage = getElem<"div">(`action-bar-item-${tmpId}`).style.backgroundImage;
                upgradeHolder.appendChild(elem);
                tmpList.push(tmpId);
            }
        }

        // A new offer (or a pick made by hand) replaces any waiting fallback pick.
        if (fallbackTimer !== undefined) {
            clearTimeout(fallbackTimer);
            fallbackTimer = undefined;
        }

        if (classic) {
            const id = classicPick(age, tmpList);
            if (id !== undefined) {
                Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SEND_UPGRADE, id);
                hideUpgradeBar();
                return;
            }
        }

        if (Menu.getValue("autoUpgrade")) {
            const planned = buildPick(age, tmpList);
            if (planned !== undefined) {
                Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SEND_UPGRADE, planned);
                hideUpgradeBar();
                return;
            }

            const locked = lockedSlots();
            const offered = locked.length === 0 ? tmpList : tmpList.filter(id => !locked.includes(items.weapons[id]?.type ?? -1));
            const choice = chooseAutoUpgrade(offered, age);
            if (choice.now !== undefined) {
                Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SEND_UPGRADE, choice.now);
                hideUpgradeBar();
                return;
            }

            const later = choice.later;
            if (later !== undefined) {
                const waitSeconds = parseInt(Menu.getValue("upgradeManualWait"));
                fallbackTimer = window.setTimeout(() => {
                    fallbackTimer = undefined;
                    const player = Client.player;
                    // Only if that upgrade is still waiting: no pick by hand, no new age since.
                    if (!player || player.upgradePoints <= 0 || player.upgrAge !== age || !Menu.getValue("autoUpgrade")) return;
                    Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SEND_UPGRADE, later);
                }, (isNaN(waitSeconds) ? 10 : waitSeconds) * 1e3);
            }
        }

        for (const tmpId of tmpList) {
            const elem = getElem(`upgrade-item-${tmpId}`);

            elem.onclick = () => {
                Client.socket.sendMsg(
                    PacketMap.CLIENT_TO_SERVER.SEND_UPGRADE,
                    tmpId
                );
            };
        }

        upgradeHolder.style.flexWrap = "";
        upgradeHolder.style.justifyContent = "";
        if (classic) addComboButtons(age);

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