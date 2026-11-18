import { at } from "@utils/array/at";
import { getWeapon, WEAPON_ID_MAP, WEAPON_VARIANT_MAP } from "@constants/items";
import { hatMap } from "@constants/store";
import Player from "@entities/Player";
import Client from "@core/Client";
import { nextTick, tickState } from "@core/TickState";
import Menu from "@menu/Menu";
import ScriptConfig from "@utils/config/ScriptConfig";
import { combatDebug, combatDebugOn } from "@utils/debug/combatDebug";

export interface WeaponFetchData {
    dmg: number;
    totalKnock: number;
    knock: number;
    reload: number;
    variant: number;
    id: number;
    recentlyHit: boolean;
}

export default class PlayerCombatManager {
    private static updatePrimary(player: Player, id: number, variant?: number, didHit: boolean = false) {
        const weaponData = player.weaponData;
        const tick = tickState.tick;

        weaponData.primary = id;
        weaponData.primaryConfirmed = true;

        // A seen bow or crossbow could still be upgraded to a musket, so by default it is replaced by a loaded musket
        // whenever the primary is held: worst case, but it forgets the real weapon and its reload (a crossbow that just
        // fired looks like a musket ready to insta). "Trust Seen Weapons" keeps it until a different one is seen.
        const isNotPermanentRange =
            !Menu.getValue("trustSeenWeapons") &&
            (weaponData.secondary === WEAPON_ID_MAP.HUNTING_BOW || weaponData.secondary === WEAPON_ID_MAP.CROSSBOW);

        if (!weaponData.secondaryConfirmed || isNotPermanentRange || id === WEAPON_ID_MAP.TOOL_HAMMER) {
            weaponData.lastTickSinceSecondaryReloaded = tick;

            if (id === WEAPON_ID_MAP.DAGGERS || id === WEAPON_ID_MAP.STICK) {
                weaponData.secondary = WEAPON_ID_MAP.GREAT_HAMMER;
                weaponData.secondaryVariant = WEAPON_VARIANT_MAP.GOLD;
            } else {
                weaponData.secondary = WEAPON_ID_MAP.MUSKET;
                weaponData.secondaryVariant = WEAPON_VARIANT_MAP.STONE;
            }

            // The guessed weapon is assumed ready. A leftover line used to set the musket here regardless, undoing the
            // great-hammer guess (and only the musket's reload was set).
            player.reloads[weaponData.secondary] = 1;
            weaponData.secondaryConfirmed = false;
        }

        if (typeof variant === "number") weaponData.primaryVariant = variant;
        if (didHit) weaponData.lastPrimaryTickHit = tick;
    }

    private static updateSecondary(player: Player, id: number, variant?: number, didHit: boolean = false) {
        const weaponData = player.weaponData;
        const tick = tickState.tick;

        weaponData.secondary = id;
        weaponData.secondaryConfirmed = true;

        const isPermanentRange = id === WEAPON_ID_MAP.MUSKET || id === WEAPON_ID_MAP.REPEATER_CROSSBOW;
        const isPermanentSecondary = id === WEAPON_ID_MAP.GREAT_HAMMER || id === WEAPON_ID_MAP.WOODEN_SHIELD;

        const trustSeen = Menu.getValue("trustSeenWeapons") === true;
        // An unconfirmed katana only comes from the short-sword guess below; keep it instead of re-guessing a polearm.
        const keptKatanaGuess = trustSeen && !weaponData.primaryConfirmed && weaponData.primary === WEAPON_ID_MAP.KATANA;

        if (
            !keptKatanaGuess &&
            (!weaponData.primaryConfirmed ||
                weaponData.primary === WEAPON_ID_MAP.TOOL_HAMMER ||
                (weaponData.primary === WEAPON_ID_MAP.SHORT_SWORD && !(isPermanentRange || isPermanentSecondary)))
        ) {
            // A seen short sword can only become a katana (its upgrade); the default guess is a polearm.
            const guess =
                weaponData.primary === WEAPON_ID_MAP.SHORT_SWORD && weaponData.primaryConfirmed && trustSeen
                    ? WEAPON_ID_MAP.KATANA
                    : WEAPON_ID_MAP.POLEARM;
            player.reloads[guess] = 1;
            weaponData.primary = guess;
            weaponData.primaryConfirmed = false;
            weaponData.primaryVariant = WEAPON_VARIANT_MAP.DIAMOND;
            weaponData.lastTickSincePrimaryReloaded = tick;
        }

        if (typeof variant === "number") weaponData.secondaryVariant = variant;
        if (didHit) weaponData.lastSecondaryTickHit = tick;
    }

    /**
     * Our own weapons are known exactly: UPDATE_ITEMS sends them as [primary, secondary]. Without this, the guesses
     * above (made for other players) also applied to us, so e.g. a great hammer was taken for a musket until held once,
     * and combos switched to a weapon we don't own.
     */
    private static updateOwn(player: Player, id: number, variant?: number, didHit: boolean = false) {
        const weaponData = player.weaponData;
        const tick = tickState.tick;
        const [primary, secondary] = player.weapons;

        if (primary !== undefined) {
            weaponData.primary = primary;
            weaponData.primaryConfirmed = true;
        }

        if (secondary !== undefined) {
            weaponData.secondary = secondary;
            weaponData.secondaryConfirmed = true;
        }

        const isSecondary = id >= 9;
        if (typeof variant === "number") {
            if (isSecondary) weaponData.secondaryVariant = variant;
            else weaponData.primaryVariant = variant;
        }

        if (didHit) {
            if (isSecondary) weaponData.lastSecondaryTickHit = tick;
            else weaponData.lastPrimaryTickHit = tick;
        }
    }

    static update(player: Player, id: number, variant?: number, didHit: boolean = false) {
        if (player.sid === Client.mySID) {
            this.updateOwn(player, id, variant, didHit);
            return;
        }

        if (id < 9) {
            this.updatePrimary(player, id, variant, didHit);
            return;
        }

        this.updateSecondary(player, id, variant, didHit);
    }

    /**
     * A weapon was just used: its reload restarts. 1.8.2 sets it to `weapon.speed × hat.atkSpd` (Samurai Armor 0.78);
     * Falcon used weapon.speed alone. The hat is read once this tick's player update is in, since the swing packet
     * arrives before it and the server uses the hat worn at the swing.
     */
    static startReload(player: Player, weaponId: number) {
        player.reloads[weaponId] = 0;
        player.reloadTimes[weaponId] = getWeapon(weaponId).speed;

        nextTick(() => {
            const atkSpd = hatMap.get(player.skinIndex)?.atkSpd ?? 1;
            player.reloadTimes[weaponId] = getWeapon(weaponId).speed * atkSpd;

            if (combatDebugOn()) {
                this.debugSwingTick.set(`${player.sid}:${weaponId}`, tickState.tick);
                combatDebug("reload", {
                    event: "swing",
                    who: player.sid === Client.mySID ? "me" : `sid ${player.sid}`,
                    weapon: getWeapon(weaponId).name,
                    reloadMs: player.reloadTimes[weaponId] ?? NaN,
                    tick: tickState.tick
                });
            }
        });
    }

    /** "Combat Debug Log" only: the tick of each player's last swing per weapon, to log how long the reload took. */
    private static debugSwingTick = new Map<string, number>();

    private static logReady(player: Player, weaponId: number, tick: number) {
        if (!combatDebugOn()) return;
        const key = `${player.sid}:${weaponId}`;
        const swingTick = this.debugSwingTick.get(key);
        this.debugSwingTick.delete(key);
        combatDebug("reload", {
            event: "ready",
            who: player.sid === Client.mySID ? "me" : `sid ${player.sid}`,
            weapon: getWeapon(weaponId).name,
            ticksAfterSwing: swingTick === undefined ? "?" : tick - swingTick,
            tick
        });
    }

    static updateReloads(player: Player, delta: number) {
        const tick = tickState.tick;
        const weaponData = player.weaponData;
        const weaponIndex = player.weaponIndex;
        const lastHit = player.weaponIndex < 9 ? weaponData.lastPrimaryTickHit : weaponData.lastSecondaryTickHit;

        if (player.buildIndex === -1 && tick - lastHit > 1) {
            const wpn = getWeapon(weaponIndex);

            // NaN for a weapon with no reload yet: compares and adds up just like the missing entry did.
            weaponData.lastPrimaryReload = player.reloads[weaponData.primary] ?? NaN;
            weaponData.lastSecondaryReload = player.reloads[weaponData.secondary] ?? NaN;
            const reload = player.reloads[weaponIndex] ?? NaN;
            const wasReloaded = reload === 1;

            player.reloads[weaponIndex] = Math.min(1, reload + delta / (player.reloadTimes[weaponIndex] ?? wpn.speed));

            if (player.reloads[weaponIndex] === 1 && !wasReloaded) {
                if (weaponIndex < 9) weaponData.lastTickSincePrimaryReloaded = tick;
                else weaponData.lastTickSinceSecondaryReloaded = tick;
                this.logReady(player, weaponIndex, tick);
            }
        }

        if (tick - weaponData.lastTurretTickHit > 1)
            player.reloads[53] = Math.min(1, (player.reloads[53] ?? NaN) + delta / ScriptConfig.TURRET_GEAR_RELOAD);
    }

    // holy 20 data objects should be enough, if somehow a module uses it all, then holy shit coding wtf these are suppose to be short-lived
    private static dataBufferHead = 0;
    private static weaponFetchDataBuffer: WeaponFetchData[] = [
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData(),
        this.createFetchData()
    ];

    private static createFetchData(): WeaponFetchData {
        return { dmg: 0, totalKnock: 0, knock: 0, reload: 0, variant: 0, id: 0, recentlyHit: false };
    }

    static fetch(player: Player, group: 0 | 1 | 2): WeaponFetchData {
        const data = at(this.weaponFetchDataBuffer, this.dataBufferHead);
        this.dataBufferHead = (this.dataBufferHead + 1) % this.weaponFetchDataBuffer.length;

        const tick = tickState.tick;

        const weaponData = player.weaponData;
        const id = group === 0 ? weaponData.primary : weaponData.secondary;
        const weapon = getWeapon(id);

        const variant = group === 0 ? weaponData.primaryVariant : weaponData.secondaryVariant;
        const reload = player.getReload(group);
        const hasProjectile = weapon.projectile !== undefined;

        const lastHitTick =
            group === 2 ? weaponData.lastTurretTickHit : group === 0 ? weaponData.lastPrimaryTickHit : weaponData.lastSecondaryTickHit;
        const recentlyHit = tick - lastHitTick <= 2;

        const dmg = weapon.dmg * (hasProjectile ? 1 : at(ScriptConfig.WEAPON_VARIANTS, variant).val);
        const knock = weapon.knock ?? 0;
        const totalKnock = knock + 0.3;

        data.dmg = dmg;
        data.id = group === 2 ? 53 : id;
        data.knock = knock;
        data.totalKnock = totalKnock;
        data.recentlyHit = recentlyHit;
        data.reload = reload;
        data.variant = variant;

        return data;
    }
}
