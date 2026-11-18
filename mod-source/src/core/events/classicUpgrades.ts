import items from "@constants/items";

/**
 * Classic upgrades (1.6.9 style): any age 8 weapon followed by any age 9 weapon, e.g. katana + musket.
 *
 * Verified on the sandbox server (UPGRADES.md, section 9): it gives a weapon when its `age` equals the current upgrade
 * age and never checks `pre`. So everything here is read from `items.weapons` (id, type, age): a new weapon needs only
 * a new row there.
 */
export const CLASSIC_AGES = [8, 9] as const;

export interface ClassicCombo {
    /** Menu value: age 8 weapon id * 100 + age 9 weapon id. */
    value: number;
    label: string;
    /** The weapon to send at each of CLASSIC_AGES, in that order. */
    picks: readonly number[];
}

const title = (name: string) => name.replace(/\b\w/g, (c) => c.toUpperCase());

function buildCombos(): ClassicCombo[] {
    const [age8, age9] = CLASSIC_AGES.map((age) => items.weapons.filter((w) => w.age === age));
    const combos: ClassicCombo[] = [];

    for (const first of age8!) {
        for (const second of age9!) {
            // Same slot (crossbow, then musket): the second replaces the first and the other slot is kept.
            const label =
                first.type === second.type
                    ? `Keep ${second.type === 0 ? "Secondary" : "Primary"} + ${title(second.name)} (via ${title(first.name)})`
                    : first.type === 0
                      ? `${title(first.name)} + ${title(second.name)}`
                      : `${title(second.name)} + ${title(first.name)}`;
            combos.push({ value: first.id * 100 + second.id, label, picks: [first.id, second.id] });
        }
    }
    return combos;
}

/** Every combo the server accepts, built once from the weapon table. */
export const CLASSIC_COMBOS: readonly ClassicCombo[] = buildCombos();

/** The combo for a Menu value, or undefined for "None" (-1) and anything unknown (an old or edited config). */
export function comboFromValue(value: number): ClassicCombo | undefined {
    return CLASSIC_COMBOS.find((combo) => combo.value === value);
}

/**
 * The weapon to send for `picks` when an upgrade point for `age` arrives, or undefined: no pick is for this age, or
 * it's already owned (so a repeated or late upgrade packet sends nothing twice).
 */
export function planClassicPick(picks: readonly number[], age: number, ownedWeapons: readonly number[]): number | undefined {
    const id = picks.find((pick) => items.weapons[pick]?.age === age);
    return id === undefined || ownedWeapons.includes(id) ? undefined : id;
}

/** The ages that offer weapons (2, 6, 8, 9 in 1.8.2), read from the weapon table. */
export const WEAPON_AGES: readonly number[] = [
    ...new Set(items.weapons.map((w) => w.age).filter((age): age is number => age !== undefined))
].sort((a, b) => a - b);

/** Menu option for a weapon or building upgrade id (weapons by id, buildings by weapons.length + item index). */
interface UpgradeOption {
    label: string;
    value: number;
}

/** Every upgrade offered at `age` (weapons, then buildings), labelled from the item tables. */
export function upgradeOptionsAt(age: number): UpgradeOption[] {
    const weapons = items.weapons.filter((w) => w.age === age).map((w) => ({ label: title(w.name), value: w.id }));
    const buildings = items.list.flatMap((item, i) =>
        item.age === age ? [{ label: title(item.name), value: items.weapons.length + i }] : []
    );
    return [...weapons, ...buildings];
}

/** Weapons of a slot (0 primary, 1 secondary) for the Weapon Build menu, starting weapon included. */
export function weaponOptions(type: 0 | 1): UpgradeOption[] {
    return items.weapons.filter((w) => w.type === type).map((w) => ({ label: title(w.name), value: w.id }));
}

/** age -> weapon id to send at that age. */
type BuildPlan = ReadonlyMap<number, number>;

/** The weapons `id` upgrades from, nearest first (katana: short sword). */
function prerequisites(id: number): number[] {
    const out: number[] = [];
    for (let cur = items.weapons[id]?.pre; cur !== undefined && !out.includes(cur); cur = items.weapons[cur]?.pre) out.push(cur);
    return out;
}

/**
 * Which weapon to pick at each age so you end with `primary` + `secondary` (-1: no wish for that slot). The wished
 * weapons get their ages first, then their prerequisites fill the ages before (katana: short sword at 2), so every age
 * on the way gets a pick and the game moves on. A prerequisite whose age is already taken (katana + musket: the
 * crossbow at 8) makes the build impossible, unless `classic`: the sandbox server checks only the age (UPGRADES.md
 * section 9), so that prerequisite is skipped. Undefined too when both wishes need the same age (katana + crossbow)
 * or an id isn't a weapon of that slot. Starting weapons (no age) need no pick.
 */
export function planBuild(primary: number, secondary: number, classic: boolean): BuildPlan | undefined {
    const plan = new Map<number, number>();
    const wishes = (
        [
            [primary, 0],
            [secondary, 1]
        ] as const
    ).filter(([id]) => id !== -1);
    if (wishes.some(([id, type]) => items.weapons[id]?.type !== type)) return undefined;

    for (const [id] of wishes) {
        const age = items.weapons[id]?.age;
        if (age === undefined) continue;
        if (plan.has(age)) return undefined;
        plan.set(age, id);
    }
    for (const [id] of wishes) {
        for (const step of prerequisites(id)) {
            const age = items.weapons[step]?.age;
            if (age === undefined || plan.get(age) === step) continue;
            if (plan.has(age)) {
                if (classic) continue;
                return undefined;
            }
            plan.set(age, step);
        }
    }
    return plan;
}

/**
 * The combos to show as buttons at `age`: those with a pick for this age not owned yet, whose picks for earlier
 * classic ages are all owned (at age 9 after a katana: only the katana combos).
 */
export function combosAt(age: number, ownedWeapons: readonly number[]): ClassicCombo[] {
    return CLASSIC_COMBOS.filter(
        (combo) =>
            planClassicPick(combo.picks, age, ownedWeapons) !== undefined &&
            combo.picks.every((pick) => (items.weapons[pick]?.age ?? age) >= age || ownedWeapons.includes(pick))
    );
}
