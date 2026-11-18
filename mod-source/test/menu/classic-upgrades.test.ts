// Classic Upgrades (1.6.9 style): any age 8 weapon, then any age 9 weapon. The sandbox server checks only a weapon's
// age, not its pre (UPGRADES.md, section 9), so the planner sends exactly one weapon at age 8 and one at age 9.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

let Menu: typeof import("@menu/Menu").default;
let Client: typeof import("@core/Client").default;
let updateUpgrades: typeof import("@core/events/updateUpgrades").default;
let classic: typeof import("@core/events/classicUpgrades");
let sent: number[];

const KATANA = 4,
    GREAT_AXE = 2,
    CROSSBOW = 12,
    REPEATER = 13,
    MUSKET = 15,
    POLEARM = 5,
    GREAT_HAMMER = 10;

beforeAll(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    await import("@core/socket/SocketListener");
    const { default: items } = await import("@constants/items");
    Menu = (await import("@menu/Menu")).default;
    await Menu.init();
    Client = (await import("@core/Client")).default;
    updateUpgrades = (await import("@core/events/updateUpgrades")).default;
    classic = await import("@core/events/classicUpgrades");
    const actionBar = document.getElementById("action-bar")!;
    for (let i = 0; i < items.weapons.length + items.list.length; i++) {
        const item = document.createElement("div");
        item.id = `action-bar-item-${i}`;
        actionBar.appendChild(item);
    }
    Client.mode = "replay";
    await import("@core/Connection");
    await Client.connect();
}, 30_000);

const DEFAULTS: Record<string, unknown> = {
    autoUpgrade: false,
    classicUpgrades: false,
    buildPrimary: -1,
    buildSecondary: -1,
    upgradeAge2: -1,
    upgradeAge6: -1,
    upgradeAge8: -1,
    upgradeAge9: -1
};
const SHORT_SWORD = 3,
    HUNTING_BOW = 9,
    TOOL_HAMMER = 0;
/** Weapons only: Auto Upgrade may also take a building when it's the only one offered. */
const weaponsSent = () => sent.filter((id) => id < 16);
/** The Primary / Secondary Weapon that ends a Classic combo with its weapons (a same-slot combo sets that slot only). */
function buildFor(picks: readonly number[]) {
    const build = { buildPrimary: -1, buildSecondary: -1 };
    for (const id of picks) build[id <= 8 ? "buildPrimary" : "buildSecondary"] = id;
    return build;
}
const set = (values: Record<string, unknown>) => {
    for (const [id, v] of Object.entries(values)) Menu.itemMap[id]!.status = v as never;
};

beforeEach(() => {
    set(DEFAULTS);
    sent = [];
    vi.spyOn(Client.socket, "sendMsg").mockImplementation(((type: string, id: number) => {
        if (type === "H") sent.push(id);
    }) as never);
});

afterEach(() => vi.restoreAllMocks());

/** An upgrade point for `age`, holding `weapons`; returns the weapon ids shown in the bar. */
function offer(age: number, weapons: number[]) {
    Client.player = { items: [0, 3, 6, 10], weapons, upgradePoints: 1, upgrAge: age } as never;
    Client.socket.isPrivateServer = false;
    updateUpgrades(1, age);
    return [...document.querySelectorAll("#upgrade-holder > [id^='upgrade-item-']")]
        .map((e) => Number(e.id.replace("upgrade-item-", "")))
        .filter((id) => id < 16);
}

const buttons = () => [...document.querySelectorAll<HTMLElement>("#upgrade-holder .classic-combo")];

/** The weapons after the server accepts `id` (a primary replaces the primary, a secondary the secondary). */
function hold(weapons: number[], id: number) {
    const next = [...weapons];
    next[id <= 8 ? 0 : 1] = id;
    return next;
}

describe("combo table, from the weapon data", () => {
    it("has every age 8 x age 9 weapon pair, once", () => {
        const values = classic.CLASSIC_COMBOS.map((c) => c.value);
        expect(values.sort((a, b) => a - b)).toEqual([213, 215, 413, 415, 1213, 1215]);
        expect(new Set(values).size).toBe(values.length);
        expect(classic.comboFromValue(415)?.label).toBe("Katana + Musket");
        expect(classic.comboFromValue(1215)?.label).toBe("Keep Primary + Musket (via Crossbow)");
    });

    it("rejects None and unknown values", () => {
        expect(classic.comboFromValue(-1)).toBeUndefined();
        expect(classic.comboFromValue(999)).toBeUndefined();
        expect(classic.comboFromValue(NaN)).toBeUndefined();
    });

    it("plans one weapon per age, never one already owned", () => {
        const picks = [KATANA, MUSKET];
        expect(classic.planClassicPick(picks, 7, [POLEARM])).toBeUndefined();
        expect(classic.planClassicPick(picks, 8, [POLEARM])).toBe(KATANA);
        expect(classic.planClassicPick(picks, 9, [KATANA])).toBe(MUSKET);
        expect(classic.planClassicPick(picks, 8, [KATANA])).toBeUndefined();
        expect(classic.planClassicPick(picks, 10, [KATANA, MUSKET])).toBeUndefined();
    });

    it("shows at age 9 only the combos whose age 8 weapon you own", () => {
        expect(
            classic
                .combosAt(9, [KATANA, GREAT_HAMMER])
                .map((c) => c.value)
                .sort()
        ).toEqual([413, 415]);
        expect(classic.combosAt(9, [POLEARM, GREAT_HAMMER])).toEqual([]);
        expect(classic.combosAt(8, [POLEARM, GREAT_HAMMER])).toHaveLength(6);
    });
});

describe("Classic Upgrades off (default)", () => {
    it("is the normal 1.8.2 bar: no katana without the short sword, no buttons, no weapon sent", () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        set({ autoUpgrade: true, ...buildFor([KATANA, MUSKET]) });
        expect(offer(8, [POLEARM, GREAT_HAMMER])).toEqual([]);
        expect(buttons()).toEqual([]);
        expect(weaponsSent()).toEqual([]);
    });
});

describe("Weapon Build plan, from the weapon data", () => {
    const plan = (p: number, s: number, classicOn: boolean) => {
        const result = classic.planBuild(p, s, classicOn);
        return result && Object.fromEntries(result);
    };

    it("plans the prerequisites in normal mode", () => {
        expect(plan(KATANA, GREAT_HAMMER, false)).toEqual({ 2: SHORT_SWORD, 6: GREAT_HAMMER, 8: KATANA });
        expect(plan(POLEARM, MUSKET, false)).toEqual({ 2: POLEARM, 6: HUNTING_BOW, 8: CROSSBOW, 9: MUSKET });
        expect(plan(POLEARM, GREAT_HAMMER, false)).toEqual({ 2: POLEARM, 6: GREAT_HAMMER });
        expect(plan(SHORT_SWORD, MUSKET, false)).toEqual({ 2: SHORT_SWORD, 6: HUNTING_BOW, 8: CROSSBOW, 9: MUSKET });
        expect(plan(SHORT_SWORD, CROSSBOW, false)).toEqual({ 2: SHORT_SWORD, 6: HUNTING_BOW, 8: CROSSBOW });
    });

    it("needs Classic Upgrades when two weapons fall on one age", () => {
        expect(plan(KATANA, MUSKET, false)).toBeUndefined();
        // Every age on the way still gets a pick (the game needs one to move on); only the crossbow at 8 is skipped.
        expect(plan(KATANA, MUSKET, true)).toEqual({ 2: SHORT_SWORD, 6: HUNTING_BOW, 8: KATANA, 9: MUSKET });
        expect(plan(GREAT_AXE, MUSKET, false)).toBeUndefined();
        expect(plan(GREAT_AXE, MUSKET, true)).toEqual({ 2: 1, 6: HUNTING_BOW, 8: GREAT_AXE, 9: MUSKET });
        // A build normal mode can make is planned the same way with Classic on.
        expect(plan(KATANA, GREAT_HAMMER, true)).toEqual(plan(KATANA, GREAT_HAMMER, false));
    });

    it("refuses what no mode can make, and weapons in the wrong slot", () => {
        expect(plan(KATANA, CROSSBOW, false)).toBeUndefined();
        expect(plan(KATANA, CROSSBOW, true)).toBeUndefined();
        expect(plan(MUSKET, -1, false)).toBeUndefined();
        expect(plan(-1, KATANA, true)).toBeUndefined();
    });

    it("needs no pick for a starting weapon or an empty wish", () => {
        expect(plan(TOOL_HAMMER, -1, false)).toEqual({});
        expect(plan(-1, -1, false)).toEqual({});
    });

    it("lists every weapon of each slot once, and every upgrade of each age", () => {
        expect(classic.weaponOptions(0).map((o) => o.value)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
        expect(classic.weaponOptions(1).map((o) => o.value)).toEqual([9, 10, 11, 12, 13, 14, 15]);
        expect(classic.WEAPON_AGES).toEqual([2, 6, 8, 9]);
        expect(classic.upgradeOptionsAt(8).map((o) => o.value)).toEqual(expect.arrayContaining([GREAT_AXE, KATANA, CROSSBOW]));
        expect(classic.upgradeOptionsAt(9).map((o) => o.label)).toEqual(expect.arrayContaining(["Repeater Crossbow", "Musket"]));
    });
});

describe("saved settings from before the Weapon Build (version 1)", () => {
    it("turns an auto-picked Favourite Combo into Primary / Secondary Weapon and drops the old ids", async () => {
        const { migrateSettings } = await import("@menu/settingsVersion");
        expect(migrateSettings({ __version: 1, classicPreset: 415, classicAutoPick: true, autoUpgrade: true })).toEqual({
            autoUpgrade: true,
            buildPrimary: KATANA,
            buildSecondary: MUSKET
        });
        // Crossbow then musket: same slot, the later pick wins, the primary stays the user's choice.
        expect(migrateSettings({ __version: 1, classicPreset: 1215, classicAutoPick: true })).toEqual({ buildSecondary: MUSKET });
        // A Favourite that wasn't auto-picked set nothing: nothing to carry over.
        expect(migrateSettings({ __version: 1, classicPreset: 415, classicAutoPick: false })).toEqual({});
        expect(migrateSettings({ __version: 1, classicPreset: 999, classicAutoPick: true })).toEqual({});
    });
});

describe("Weapon Build with Auto Upgrade, normal mode", () => {
    beforeEach(() => {
        set({ autoUpgrade: true });
        offer(2, [TOOL_HAMMER]);
        sent = [];
    });

    it("Katana + Great Hammer: short sword at 2, great hammer at 6, katana at 8", () => {
        set(buildFor([KATANA, GREAT_HAMMER]));
        offer(2, [TOOL_HAMMER]);
        offer(6, [SHORT_SWORD]);
        offer(8, [SHORT_SWORD, GREAT_HAMMER]);
        expect(weaponsSent()).toEqual([SHORT_SWORD, GREAT_HAMMER, KATANA]);
    });

    it("wins over the Age Picks, which still decide the ages the build leaves open", () => {
        set({ ...buildFor([POLEARM]), upgradeAge2: SHORT_SWORD, upgradeAge6: GREAT_HAMMER });
        offer(2, [TOOL_HAMMER]);
        offer(6, [POLEARM]);
        expect(weaponsSent()).toEqual([POLEARM, GREAT_HAMMER]);
    });

    it("Tool Hammer keeps the hammer: no primary is picked even with an Age 2 Pick", () => {
        set({ buildPrimary: TOOL_HAMMER, upgradeAge2: POLEARM });
        offer(2, [TOOL_HAMMER]);
        expect(weaponsSent()).toEqual([]);
    });
});

describe("Classic Upgrades on", () => {
    beforeEach(() => {
        set({ classicUpgrades: true });
        offer(2, [0]); // a new life: forgets a combo clicked in an earlier test
        sent = [];
    });

    it("shows every age 8 / 9 weapon, pre or not", () => {
        expect(offer(8, [POLEARM, GREAT_HAMMER]).sort((a, b) => a - b)).toEqual([GREAT_AXE, KATANA, CROSSBOW]);
        expect(offer(9, [KATANA, GREAT_HAMMER]).sort((a, b) => a - b)).toEqual([REPEATER, MUSKET]);
        expect(sent).toEqual([]);
    });

    it("leaves other ages alone", () => {
        offer(6, [POLEARM]);
        expect(buttons()).toEqual([]);
    });

    it("a Weapon Build makes every combo in order: age 8 weapon, then age 9 weapon", () => {
        set({ autoUpgrade: true });
        for (const combo of classic.CLASSIC_COMBOS) {
            sent = [];
            set(buildFor(combo.picks));
            const start = [POLEARM, GREAT_HAMMER];
            offer(7, start);
            offer(8, start);
            offer(9, hold(start, weaponsSent()[0]!));
            expect(weaponsSent(), combo.label).toEqual([...combo.picks]);
        }
    });

    it("turned on late (already at age 9, age 8 spent on something else): still sends the build's age 9 weapon", () => {
        set({ autoUpgrade: true, ...buildFor([KATANA, MUSKET]) });
        offer(9, [POLEARM, GREAT_HAMMER]);
        expect(weaponsSent()).toEqual([MUSKET]);
    });

    it("sends no weapon when the build's weapon for this age is already owned", () => {
        set({ autoUpgrade: true, ...buildFor([KATANA, MUSKET]) });
        offer(8, [KATANA, GREAT_HAMMER]);
        expect(weaponsSent()).toEqual([]);
    });

    it("sends no weapon for a build no mode can make (katana + crossbow), and says so once", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        set({ autoUpgrade: true, ...buildFor([KATANA, CROSSBOW]) });
        offer(8, [POLEARM, GREAT_HAMMER]);
        offer(8, [POLEARM, GREAT_HAMMER]);
        expect(weaponsSent()).toEqual([]);
        expect(warn).toHaveBeenCalledTimes(1);
    });

    it("needs Auto Upgrade: with it off the build sends nothing", () => {
        set(buildFor([KATANA, MUSKET]));
        offer(8, [POLEARM, GREAT_HAMMER]);
        expect(sent).toEqual([]);
    });

    it("a clicked button sends the age 8 weapon now and the age 9 weapon at age 9", () => {
        offer(8, [POLEARM, GREAT_HAMMER]);
        const katanaMusket = buttons().find((b) => b.textContent === "Katana + Musket")!;
        katanaMusket.click();
        expect(sent).toEqual([KATANA]);
        offer(9, [KATANA, GREAT_HAMMER]);
        expect(sent).toEqual([KATANA, MUSKET]);
    });

    it("forgets a clicked combo after death (back to age 2)", () => {
        offer(8, [POLEARM, GREAT_HAMMER]);
        buttons()
            .find((b) => b.textContent === "Katana + Musket")!
            .click();
        offer(2, [0]);
        sent = [];
        offer(9, [KATANA, GREAT_HAMMER]);
        expect(sent).toEqual([]);
    });
});
