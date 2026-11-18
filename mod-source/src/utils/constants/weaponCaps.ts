import items, { WEAPON_ID_MAP } from "@constants/items";

/**
 * What each weapon can do, read from the weapon table (`items.weapons` and `items.projectiles`) instead of from
 * hard-coded ids, so a check like "is the secondary a projectile weapon" works for every weapon the table has.
 * Built once when the module loads; each lookup is an array read, with no allocation per tick.
 * An id the table doesn't have reads as slot 1, neither melee nor ranged, and 0 for every number
 * (slot 1 matches the old `id < 9 ? 0 : 1` for every id past the table).
 */
interface WeaponCaps {
    readonly slot: 0 | 1;
    readonly melee: boolean;
    readonly ranged: boolean;
    readonly meleeRange: number;
    readonly projectileDamage: number;
    readonly projectileSpeed: number;
    readonly projectileRange: number;
    readonly reloadMs: number;
}

const CAPS: readonly WeaponCaps[] = items.weapons.map((weapon) => {
    const projectile = weapon.projectile === undefined ? undefined : items.projectiles[weapon.projectile];
    // The shield (range -1, no projectile) is neither melee nor ranged.
    const melee = projectile === undefined && weapon.range > 0;
    return {
        slot: weapon.type === 0 ? 0 : 1,
        melee,
        ranged: projectile !== undefined,
        meleeRange: melee ? weapon.range : 0,
        projectileDamage: projectile?.dmg ?? 0,
        projectileSpeed: projectile?.speed ?? 0,
        projectileRange: projectile?.range ?? 0,
        reloadMs: weapon.speed
    };
});

/** The weapon slot: 0 primary, 1 secondary. */
export const slot = (id: number): 0 | 1 => CAPS[id]?.slot ?? 1;
/** Hits up close (no projectile, positive reach): every primary, the great hammer and mc grabby. */
export const isMelee = (id: number) => CAPS[id]?.melee ?? false;
/** Fires a projectile: hunting bow, crossbow, repeater crossbow, musket. */
export const isRanged = (id: number) => CAPS[id]?.ranged ?? false;
export const meleeRange = (id: number) => CAPS[id]?.meleeRange ?? 0;
export const projectileDamage = (id: number) => CAPS[id]?.projectileDamage ?? 0;
/** Pixels per millisecond. */
export const projectileSpeed = (id: number) => CAPS[id]?.projectileSpeed ?? 0;
export const projectileRange = (id: number) => CAPS[id]?.projectileRange ?? 0;
export const reloadMs = (id: number) => CAPS[id]?.reloadMs ?? 0;

// Identity on purpose: the tool hammer is the starting gatherer that never opens a combo, and the great hammer is
// the one weapon with building damage (sDmg). Same ids as WEAPON_ID_MAP, the one place weapon ids are named.
export const isToolHammer = (id: number) => id === WEAPON_ID_MAP.TOOL_HAMMER;
export const isGreatHammer = (id: number) => id === WEAPON_ID_MAP.GREAT_HAMMER;
export const isHammer = (id: number) => isToolHammer(id) || isGreatHammer(id);
