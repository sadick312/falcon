// Compatibility matrix, computed from the weapon table (items.weapons) and checked against the code: the build planner
// (planBuild) and the upgrade bar (updateUpgrades). A new or edited weapon row fails the snapshot first, then shows up here.
// Katana + musket going back to the katana after a shot: combat-controller.test.ts "holds the primary..." covers the
// selection rule; the last test here pins it for this combo. Enemy-side musket reload is reload-timing.test.ts:184.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

type Items = typeof import("@constants/items").default;
type Weapon = Items["weapons"][number];
let items: Items;
let Menu: typeof import("@menu/Menu").default;
let Client: typeof import("@core/Client").default;
let updateUpgrades: typeof import("@core/events/updateUpgrades").default;
let planBuild: typeof import("@core/events/classicUpgrades").planBuild;

beforeAll(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    await import("@core/socket/SocketListener");
    items = (await import("@constants/items")).default;
    Menu = (await import("@menu/Menu")).default;
    await Menu.init();
    Client = (await import("@core/Client")).default;
    updateUpgrades = (await import("@core/events/updateUpgrades")).default;
    planBuild = (await import("@core/events/classicUpgrades")).planBuild;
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

const UPGRADE_AGES = [2, 6, 8, 9];
const byName = (name: string) => items.weapons.find((w) => w.name === name)!;
const chain = (w: Weapon): Weapon[] => (w.pre === undefined ? [] : [items.weapons[w.pre]!, ...chain(items.weapons[w.pre]!)]);

describe("weapon table", () => {
    it("ids are unique and equal their index", () => {
        expect(new Set(items.weapons.map((w) => w.id)).size).toBe(items.weapons.length);
        items.weapons.forEach((w, i) => expect(w.id).toBe(i));
    });

    it("every age is a real upgrade age; every pre is a same-slot weapon of a lower age", () => {
        for (const w of items.weapons) {
            if (w.age !== undefined) expect(UPGRADE_AGES, w.name).toContain(w.age);
            if (w.pre === undefined) continue;
            const pre = items.weapons[w.pre]!;
            expect(pre.type, w.name).toBe(w.type);
            expect(pre.age, w.name).toBeLessThan(w.age!);
        }
    });

    it("snapshot of name -> [slot, age, pre]", () => {
        const table = Object.fromEntries(
            items.weapons.map((w) => [w.name, [w.type, w.age ?? null, w.pre === undefined ? null : items.weapons[w.pre]!.name]])
        );
        expect(table).toEqual({
            "tool hammer": [0, null, null],
            "hand axe": [0, 2, null],
            "great axe": [0, 8, "hand axe"],
            "short sword": [0, 2, null],
            katana: [0, 8, "short sword"],
            polearm: [0, 2, null],
            bat: [0, 2, null],
            daggers: [0, 2, null],
            stick: [0, 2, null],
            "hunting bow": [1, 6, null],
            "great hammer": [1, 6, null],
            "wooden shield": [1, 6, null],
            crossbow: [1, 8, "hunting bow"],
            "repeater crossbow": [1, 9, "crossbow"],
            "mc grabby": [1, 6, null],
            musket: [1, 9, "crossbow"]
        });
    });
});

type Verdict = "NORMAL" | "CLASSIC" | "IMPOSSIBLE";

/** From the data only: NORMAL = the wishes and their pre chains never need two different weapons at one age. */
function classify(primary: Weapon, secondary: Weapon): Verdict {
    const wishAges = [primary, secondary].map((w) => w.age).filter((a) => a !== undefined);
    if (new Set(wishAges).size < wishAges.length) return "IMPOSSIBLE";
    const needed = new Map<number, number>();
    for (const w of [primary, secondary, ...chain(primary), ...chain(secondary)]) {
        if (w.age === undefined) continue;
        if (needed.has(w.age) && needed.get(w.age) !== w.id) return "CLASSIC";
        needed.set(w.age, w.id);
    }
    return "NORMAL";
}

describe("primary x secondary matrix", () => {
    it("planner agrees with the data for every pair, normal and classic mode", () => {
        const pairs: [Weapon, Weapon, Verdict][] = [];
        for (const p of items.weapons.filter((w) => w.type === 0))
            for (const s of items.weapons.filter((w) => w.type === 1)) pairs.push([p, s, classify(p, s)]);
        expect(pairs).toHaveLength(9 * 7);

        for (const [p, s, verdict] of pairs) {
            const normal = planBuild(p.id, s.id, false);
            const classic = planBuild(p.id, s.id, true);
            const label = `${p.name} + ${s.name}`;
            expect(normal !== undefined, label).toBe(verdict === "NORMAL");
            expect(classic !== undefined, label).toBe(verdict !== "IMPOSSIBLE");
            if (normal) {
                // One pick per age, and every wish plus its whole chain is in the plan.
                for (const w of [p, s, ...chain(p), ...chain(s)]) if (w.age !== undefined) expect(normal.get(w.age), label).toBe(w.id);
                expect(normal.size, label).toBe(
                    new Set([p, s, ...chain(p), ...chain(s)].filter((w) => w.age !== undefined).map((w) => w.age)).size
                );
            }
            if (classic) for (const w of [p, s]) if (w.age !== undefined) expect(classic.get(w.age), label).toBe(w.id);
        }
    });

    it("tool hammer (no primary pick) is never the problem; -1 means no wish", () => {
        for (const s of items.weapons.filter((w) => w.type === 1)) {
            expect(planBuild(0, s.id, false) !== undefined, s.name).toBe(true);
            expect(planBuild(-1, s.id, false)?.get(s.age ?? -1) ?? s.age, s.name).toBe(s.age === undefined ? undefined : s.id);
        }
    });

    it.each([
        ["katana", "musket", "CLASSIC"],
        ["great axe", "musket", "CLASSIC"],
        ["katana", "crossbow", "IMPOSSIBLE"],
        ["short sword", "crossbow", "NORMAL"],
        ["polearm", "musket", "NORMAL"],
        ["katana", "great hammer", "NORMAL"]
    ] as const)("%s + %s = %s", (p, s, verdict) => {
        expect(classify(byName(p), byName(s))).toBe(verdict);
        expect(planBuild(byName(p).id, byName(s).id, false) !== undefined).toBe(verdict === "NORMAL");
        expect(planBuild(byName(p).id, byName(s).id, true) !== undefined).toBe(verdict !== "IMPOSSIBLE");
    });
});

const DEFAULTS: Record<string, unknown> = { autoUpgrade: false, classicUpgrades: false, buildPrimary: -1, buildSecondary: -1 };
beforeEach(() => {
    for (const [id, v] of Object.entries(DEFAULTS)) Menu.itemMap[id]!.status = v as never;
    vi.spyOn(Client.socket, "sendMsg").mockImplementation((() => {}) as never);
});
afterEach(() => vi.restoreAllMocks());

/** Weapon ids shown in the upgrade bar for an upgrade point at `age` while holding `weapons`. */
function offer(age: number, weapons: number[]) {
    Client.player = { items: [0, 3, 6, 10], weapons, upgradePoints: 1, upgrAge: age } as never;
    Client.socket.isPrivateServer = false;
    updateUpgrades(1, age);
    return [...document.querySelectorAll("#upgrade-holder > [id^='upgrade-item-']")]
        .map((e) => Number(e.id.replace("upgrade-item-", "")))
        .filter((id) => id < items.weapons.length);
}

describe("upgrade bar per age", () => {
    it("offers exactly the weapons of the age whose pre is owned, for any owned set", () => {
        const all = items.weapons.map((w) => w.id);
        const ownedSets = [[], all, ...items.weapons.filter((w) => w.pre !== undefined).map((w) => [w.pre!])];
        for (const age of UPGRADE_AGES) {
            for (const owned of ownedSets) {
                const expected = items.weapons
                    .filter((w) => w.age === age && (w.pre === undefined || owned.includes(w.pre)))
                    .map((w) => w.id);
                expect(offer(age, owned), `age ${age}, owning [${owned}]`).toEqual(expected);
            }
        }
    });

    it("ages without weapons offer none", () => {
        for (const age of [1, 3, 4, 5, 7]) expect(offer(age, [])).toEqual([]);
    });

    it("Classic Upgrades offers every weapon of age 8 and 9, nothing else changes", () => {
        Menu.itemMap["classicUpgrades"]!.status = true as never;
        for (const age of [8, 9]) expect(offer(age, [])).toEqual(items.weapons.filter((w) => w.age === age).map((w) => w.id));
        Menu.itemMap["classicUpgrades"]!.status = false as never;
        expect(offer(8, [])).toEqual([]);
    });
});

describe("katana + musket", () => {
    let game: Game | undefined;
    afterEach(() => game?.done());

    it("after a musket shot (musket held) Select Best Weapon goes back to the katana", async () => {
        game = await startGame({ enable: ["selectBestWeapon"] });
        game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: byName("musket").id });
        game.spawn({ sid: 2, x: 3000, y: 3000 });
        game.setLoadout([byName("katana").id, byName("musket").id], [0, 3, 6, 15]);
        game.update();
        const start = game.sent.length;
        for (let i = 0; i < 3; i++) game.update();
        expect(
            game.sent
                .slice(start)
                .filter((p) => p.type === "z")
                .map((p) => p.args[0])
        ).toContain(byName("katana").id);
    });
});
