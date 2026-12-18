import GameObject from "@constants/GameObject";
import items, { LIST_ID_MAP, WEAPON_ID_MAP } from "@constants/items";
import Player from "@constants/Player";
import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import { PotentialObject } from "@core/logic/PotentialObjectManager";
import { Point } from "@mod-types/index";
import ScriptConfig from "@utils/config/ScriptConfig";

export default class BreakerUtils {
    private static readonly TANK_MULT = 3.3;
    private static readonly variantCount = ScriptConfig.WEAPON_VARIANTS.length;
    private static readonly damageCache = new Array<number | undefined>(
        items.weapons.length * BreakerUtils.variantCount * 2
    ).fill(undefined);

    static getObjectDamage(player: Player, group: 0 | 1, dontUseTank?: boolean) {
        const useTank = !dontUseTank && (player.sid !== Client.mySID || !!player.skins[STORE_HAT_MAP.TANK_GEAR]);
        const data = player.weaponData;
        const id = player === Client.player ? player.weapons[group] : (group === 0 ? data.primary : data.secondary);
        const variant = group === 0 ? data.primaryVariant : data.secondaryVariant;

        if (Number.isInteger(id) && id >= 0 && id < items.weapons.length && Number.isInteger(variant) && variant >= 0 && variant < this.variantCount) {
            const slot = (id * this.variantCount + variant) * 2 + (useTank ? 1 : 0);
            const cached = this.damageCache[slot];
            if (cached !== undefined) return cached;

            const wpnData = items.weapons[id];
            if (!wpnData) return 0;
            const wpn = PlayerCombatManager.fetch(player, group);
            const base = wpn.dmg * (wpnData.sDmg ?? 1);
            const tankDamage = base * this.TANK_MULT;
            const baseSlot = slot & ~1;

            this.damageCache[baseSlot] = base;
            this.damageCache[baseSlot + 1] = tankDamage;

            return useTank ? tankDamage : base;
        }

        const wpn = PlayerCombatManager.fetch(player, group);
        const wpnData = items.weapons[wpn.id];
        if (!wpnData) return 0;

        let dmg = wpn.dmg;
        if (useTank) dmg *= this.TANK_MULT;
        dmg *= (wpnData.sDmg ?? 1);

        return dmg;
    }

    static hitsUntilBreak(player: Player, id: number, health: number, dontUseTank?: boolean) {
        const damage = this.getObjectDamage(player, id < 9 ? 0 : 1, dontUseTank);
        if (!(damage > 0) || !Number.isFinite(damage) || !Number.isFinite(health)) return Infinity;
        if (health <= 0) return 0;
        const hits = health / damage;
        return Math.max(1, Math.ceil(hits - 1e-9));
    }

    // Earliest finishing offset if the weapon is held continuously.
    // Only the held weapon reloads. The tick immediately after a hit is skipped.
    static finishOffset(player: Player, id: number, health: number, noTank: boolean): number {
        const hits = this.hitsUntilBreak(player, id, health, noTank);
        if (hits === 0) return 0;
        const duration = player.getReloadSpeed(id);
        const group = id < 9 ? 0 : 1;
        const ready = player.getReload(group);
        if (!Number.isFinite(duration) || duration <= 0 || !(ready >= 0 && ready <= 1)) return Infinity;
        const ticks = duration / ScriptConfig.SERVER_UPDATE_SPEED;
        const delay = ready === 1 ? 0 : Math.ceil((1 - ready) * ticks);
        return delay + (hits - 1) * (1 + Math.ceil(ticks));
    }

    static getObjectAttackDistance(a: Player | Point, b: GameObject | PotentialObject, range: number) {
        const totalRange = range + b.scale;
        const posA = a instanceof Player ? a.real_position : a;
        const dx = posA.x - b.x;
        const dy = posA.y - b.y;

        return dx * dx + dy * dy < totalRange * totalRange;
    }

    static isDoubleHitPrimary(id: number, targetObjectId?: number) {
        return id !== WEAPON_ID_MAP.POLEARM ||
            (targetObjectId === LIST_ID_MAP.POISON_SPIKES && Client.player.shameCount >= 4);
    }
}
