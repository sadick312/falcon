import items, { WEAPON_ID_MAP, WEAPON_VARIANT_MAP } from "@constants/items";
import Player from "@constants/Player";
import { hatMap } from "@constants/store";
import Client from "@core/Client";
import ModManager from "@core/ModManager";
import ScriptConfig from "@utils/config/ScriptConfig";

export interface WeaponFetchData {
    dmg: number;
    totalKnock: number;
    knock: number;
    reload: number;
    /** ms to reload from 0 to 1 for the current reload (weapon speed × hat atkSpd at the last hit) */
    reloadSpeed: number;
    variant: number;
    id: number;
    recentlyHit: boolean;
}

export default class PlayerCombatManager {
    private static updatePrimary(player: Player, id: number, variant?: number, didHit: boolean = false) {
        const weaponData = player.weaponData;
        const tick = ModManager.tick;

        weaponData.primary = id;
        weaponData.primaryConfirmed = true;

        const isNotPermanentRange = weaponData.secondary === WEAPON_ID_MAP.HUNTING_BOW || weaponData.secondary === WEAPON_ID_MAP.CROSSBOW;

        // Only guess unknown secondary weapons for other players; our own inventory comes from UPDATE_ITEMS.
        if (player !== Client.player && (!weaponData.secondaryConfirmed || isNotPermanentRange || id === WEAPON_ID_MAP.TOOL_HAMMER)) {
            player.reloads[WEAPON_ID_MAP.MUSKET] = 1;
            weaponData.lastTickSinceSecondaryReloaded = tick;
            weaponData.secondary = WEAPON_ID_MAP.MUSKET;
            weaponData.secondaryVariant = WEAPON_VARIANT_MAP.STONE;
            weaponData.secondaryConfirmed = false;
        }

        if (typeof variant === "number") weaponData.primaryVariant = variant;
        if (didHit) weaponData.lastPrimaryTickHit = tick;
    }

    private static updateSecondary(player: Player, id: number, variant?: number, didHit: boolean = false) {
        const weaponData = player.weaponData;
        const tick = ModManager.tick;

        weaponData.secondary = id;
        weaponData.secondaryConfirmed = true;

        const isPermanentRange = id === WEAPON_ID_MAP.MUSKET || id === WEAPON_ID_MAP.REPEATER_CROSSBOW;
        const isPermanentSecondary = id === WEAPON_ID_MAP.GREAT_HAMMER || id === WEAPON_ID_MAP.WOODEN_SHIELD;

        if (player !== Client.player && (!weaponData.primaryConfirmed || weaponData.primary === WEAPON_ID_MAP.TOOL_HAMMER || (weaponData.primary === WEAPON_ID_MAP.SHORT_SWORD && !(isPermanentRange || isPermanentSecondary)))) {
            player.reloads[WEAPON_ID_MAP.POLEARM] = 1;
            weaponData.primary = WEAPON_ID_MAP.POLEARM;
            weaponData.primaryConfirmed = false;
            weaponData.primaryVariant = WEAPON_VARIANT_MAP.DIAMOND;
            weaponData.lastTickSincePrimaryReloaded = tick;
        }

        if (typeof variant === "number") weaponData.secondaryVariant = variant;
        if (didHit) weaponData.lastSecondaryTickHit = tick;
    }

    static update(player: Player, id: number, variant?: number, didHit: boolean = false) {
        if (!Number.isInteger(id) || !items.weapons[id]) return;
        if (id < 9) {
            this.updatePrimary(player, id, variant, didHit);
            return;
        }

        this.updateSecondary(player, id, variant, didHit);
    }

    // The server sets reload = weapon speed × hat atkSpd when the hit happens. The hit's gather/projectile packet comes
    // before UPDATE_PLAYERS in the same batch, so the hat in this update is the hat worn at that hit.
    private static resolveHitReloads(player: Player) {
        const pending = player.pendingHitWeapons;
        if (pending.length === 0) return;

        const atkSpd = hatMap.get(player.skinIndex)?.atkSpd ?? 1;
        for (let i = 0; i < pending.length; i++) {
            const id = pending[i];
            player.reloadSpeeds[id] = items.weapons[id].speed * atkSpd;
        }
        pending.length = 0;
    }

    static updateReloads(player: Player, delta: number) {
        this.resolveHitReloads(player);
        if (!Number.isFinite(delta) || delta < 0) return;

        const tick = ModManager.tick;
        const weaponData = player.weaponData;
        const weaponIndex = player.weaponIndex;
        const lastHit = weaponIndex < 9 ? weaponData.lastPrimaryTickHit : weaponData.lastSecondaryTickHit;

        if (player.buildIndex === -1 && tick - lastHit > 1) {
            weaponData.lastPrimaryReload = player.reloads[weaponData.primary];
            weaponData.lastSecondaryReload = player.reloads[weaponData.secondary];
            const reload = player.reloads[weaponIndex];
            if (reload < 1) {
                const duration = player.getReloadSpeed(weaponIndex);
                const next = Number.isFinite(duration) && duration > 0 ? Math.min(1, reload + delta / duration) : reload;
                player.reloads[weaponIndex] = next;
                if (next === 1) {
                    if (weaponIndex < 9) weaponData.lastTickSincePrimaryReloaded = tick;
                    else weaponData.lastTickSinceSecondaryReloaded = tick;
                }
            }
        }

        if (player.reloads[53] < 1 && tick - weaponData.lastTurretTickHit > 1) player.reloads[53] = Math.min(
            1,
            player.reloads[53] + (delta / ScriptConfig.TURRET_GEAR_RELOAD)
        );
    }

    // fetch() returns borrowed data. A result is overwritten after
    // FETCH_BUFFER_SIZE subsequent fetches.
    private static readonly FETCH_BUFFER_SIZE = 20;
    private static dataBufferHead = 0;

    private static readonly weaponFetchDataBuffer: WeaponFetchData[] = Array.from(
        { length: this.FETCH_BUFFER_SIZE },
        () => this.createFetchData()
    );

    private static createFetchData(): WeaponFetchData {
        return { dmg: 0, totalKnock: 0, knock: 0, reload: 0, reloadSpeed: 0, variant: 0, id: 0, recentlyHit: false };
    }

    static fetch(player: Player, group: 0 | 1 | 2): WeaponFetchData {
        const data = this.weaponFetchDataBuffer[this.dataBufferHead];
        this.dataBufferHead = (this.dataBufferHead + 1) % this.weaponFetchDataBuffer.length;

        const tick = ModManager.tick;

        const weaponData = player.weaponData;
        const isMe = player === Client.player;
        const id = group === 0
            ? (isMe && typeof player.weapons[0] === "number" ? player.weapons[0] : weaponData.primary)
            : (isMe && typeof player.weapons[1] === "number" ? player.weapons[1] : weaponData.secondary);
        const weapon = items.weapons[id];

        const variant = group === 0 ? weaponData.primaryVariant : weaponData.secondaryVariant;
        const reload = player.getReload(group);
        const hasProjectile = weapon?.projectile !== undefined;

        const lastHitTick = group === 2 ? weaponData.lastTurretTickHit :
            group === 0 ? weaponData.lastPrimaryTickHit : weaponData.lastSecondaryTickHit;
        const recentlyHit = tick - lastHitTick <= 2;

        const variantMult = ScriptConfig.WEAPON_VARIANTS[variant]?.val ?? 1;
        const dmg = weapon ? weapon.dmg * (hasProjectile ? 1 : variantMult) : 0;
        const knock = weapon?.knock ?? 0;
        const totalKnock = knock + .3;

        data.dmg = dmg;
        data.id = group === 2 ? 53 : id;
        data.knock = knock;
        data.totalKnock = totalKnock;
        data.recentlyHit = recentlyHit;
        data.reload = reload;
        data.reloadSpeed = group === 2 ? ScriptConfig.TURRET_GEAR_RELOAD : player.getReloadSpeed(id);
        data.variant = variant;

        return data;
    }
}