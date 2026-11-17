// Combat Profile: a shortcut that sets a fixed list of existing combat settings. It is not an engine: nothing
// reads "combatProfile" during play. Only picking a profile in the menu applies it; loading saved settings or a
// config never does, so every setting changed by hand afterwards keeps its value. The dropdown keeps showing the
// profile picked last, even after such a change.
//
// setting                       classic    balanced   aggressive
// musketInsta:anyRanged         off        on         on          bow/crossbow/repeater stand in for the musket
// musketInsta:anyMelee          off        off        on          any non-hammer primary + musket, when it kills
// selectBestWeapon:switchBack   classic    last       last        back to the weapon held before the auto switch
// empAwareInstas                off        on         on          no turret damage counted vs EMP Helmet (safer)
// instaUsesEnemyHealth          off        off        on          Knockback Instakills also fire on a hurt enemy
// syncHitsUseHealth             off        off        on          Velocity Hits / Projectile Sync use enemy health
//
// The Musket Insta sub-settings only matter while Musket Insta itself is on (off by default); profiles leave it alone.
import type Menu from "./Menu";

type CombatProfile = "classic" | "balanced" | "aggressive";

// Classic = the shipped defaults (a test checks this).
const classic: Record<string, boolean | string> = {
    "musketInsta:anyRanged": false,
    "musketInsta:anyMelee": false,
    "selectBestWeapon:switchBack": "classic",
    "empAwareInstas": false,
    "instaUsesEnemyHealth": false,
    "syncHitsUseHealth": false
};
const balanced = { ...classic, "musketInsta:anyRanged": true, "selectBestWeapon:switchBack": "last", "empAwareInstas": true };
const aggressive = { ...balanced, "musketInsta:anyMelee": true, "instaUsesEnemyHealth": true, "syncHitsUseHealth": true };

export const COMBAT_PROFILES: Record<CombatProfile, Record<string, boolean | string>> = { classic, balanced, aggressive };

/** Sets the chosen profile's settings and redraws the menu; the select that called this saves afterwards. */
export function applyCombatProfile(menu: typeof Menu) {
    const values = COMBAT_PROFILES[menu.getValue("combatProfile") as CombatProfile];
    if (!values) return;
    for (const [id, value] of Object.entries(values)) {
        const item = menu.itemMap[id];
        if (item) item.status = value;
    }
    menu.rerender();
}
