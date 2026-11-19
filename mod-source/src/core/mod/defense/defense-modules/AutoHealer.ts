import Actions from "@core/actions/Actions";
import { STORE_ACCESSORY_MAP, STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import DefenseSystem, { DefenseContext } from "@core/mod/defense/DefenseSystem";
import DefenceController from "@core/mod/defense/threat/DefenceController";
import HealerUtils from "@core/mod/defense/utils/HealerUtils";
import WingsUtils from "@core/mod/defense/utils/WingsUtils";
import { tickState } from "@core/TickState";
import Menu from "@menu/Menu";
import { SOLDIER_DAMAGE_TAKEN } from "@constants/hatNumbers";

export interface AutoHealerInternal {
    healthAfterDamage: number;
    willDieIfDoNothing: boolean;
    alreadyForcedHat: boolean;
    empDamage: number;
    healthAfterSoldier: number;
    currentHealth: number;
    expectedDamage: number;
}

export default class AutoHealer {
    /**
     * 1.8.2: the first food within 120 ms of a hit adds a shame; reaching 8 locks eating for 30 s, and the server
     * locks it before using that food, so it doesn't heal either. A hit we saw this tick or last (tick - hitTime <= 1)
     * is within those 120 ms when our food reaches the server.
     */
    static wouldShameLock(player: { shameCount: number; hitTime: number }) {
        return player.shameCount >= 7 && player.hitTime > 0 && tickState.tick - player.hitTime <= 1;
    }

    /** From this shame count on, a coming Blood Wings hit replaces eating (8 locks healing for 30 s in 1.8.2). */
    static readonly BLOOD_WINGS_SHAME = 4;

    static heal() {
        if (DefenseSystem.alreadyHealed || !Menu.getValue("autoHeal")) return;

        // Shame-Safe Healing: eating now would lock eating for 30 s without healing; the next tick it works.
        if (Menu.getValue("shameSafeHealing") && this.wouldShameLock(Client.player)) {
            tickState.activityList.push("shameSafeWait");
            if (__DEV__) Actions.skip("heal: waits a tick (eating now would lock eating)");
            return;
        }

        const player = Client.player;
        const remainingHealth = player.maxHealth - player.health;

        const foodId = player.items[0] ?? NaN;
        const amount = HealerUtils.getFoodValue(foodId);
        const times = Math.ceil(remainingHealth / amount);

        // Nothing missing (or no usable count): eating would send nothing, so don't mark this tick as healed.
        if (!Number.isFinite(times) || times <= 0) return;

        DefenseSystem.alreadyHealed = true;
        for (let i = 0; i < times; i++) PlacementSystem.place(foodId);
        tickState.brainState.healingUsed = times;
        tickState.activityList.push(`autoHealing x${times}`);
    }

    /** Nothing can hit us this tick and the missing health is less than one of our food heals. */
    static isSmallLoss(player: { maxHealth: number; health: number; items: number[] }) {
        const missing = player.maxHealth - player.health;
        return tickState.brainState.healingInternal.expectedDamage <= 0 && missing < HealerUtils.getFoodValue(player.items[0] ?? NaN);
    }

    private static healIfNoShame() {
        const player = Client.player;
        if (tickState.tick - player.hitTime <= 1) return;

        // Blood Wings Optimizations: at high shame, let a hit with Blood Wings (already on) heal instead of eating:
        // that healing doesn't add shame. Only for this non-lethal heal; lethal damage is handled above.
        if (
            Menu.getValue("bloodWingsOptimizations") &&
            player.shameCount >= AutoHealer.BLOOD_WINGS_SHAME &&
            player.tailIndex === STORE_ACCESSORY_MAP.BLOOD_WINGS &&
            WingsUtils.willHitPlayer()
        ) {
            tickState.brainState.healingResponse = "blood wings heal";
            return;
        }

        // "Don't Top Up Small Losses": no threat this tick and less missing than one food heals: wait, don't waste it.
        // Not during an Advanced Defence emergency (healPriority stays false while "defenceSystem" is off).
        if (Menu.getValue("noSmallTopUp") && !DefenceController.healPriority && this.isSmallLoss(player)) {
            tickState.brainState.healingResponse = "small loss, no top-up";
            return;
        }

        this.heal();
        tickState.brainState.healingResponse = "0shame heal";
    }

    static main(ctx: DefenseContext) {
        const player = Client.player;
        tickState.brainState.healingInternal.currentHealth = player.health;
        if (player.health === 100 || player.health <= 0 || player.clowned) return;

        const healthAfterDamage = player.health - ctx.totalDamage;
        const willDieIfDoNothing = healthAfterDamage <= 0;
        const alreadyForcedHat = DefenseSystem.skinIndex !== STORE_HAT_MAP.IGNORE;

        tickState.brainState.healingInternal.healthAfterDamage = healthAfterDamage;
        tickState.brainState.healingInternal.willDieIfDoNothing = willDieIfDoNothing;
        tickState.brainState.healingInternal.alreadyForcedHat = alreadyForcedHat;
        tickState.brainState.healingInternal.empDamage = ctx.empDamage;
        tickState.brainState.healingInternal.healthAfterSoldier = player.health - ctx.totalDamage * SOLDIER_DAMAGE_TAKEN;
        tickState.brainState.healingInternal.expectedDamage = ctx.totalDamage;

        if (willDieIfDoNothing && alreadyForcedHat) {
            // The Hat System can't put on a hat we don't own, so only count on soldier's 0.75× when we have it.
            if (DefenseSystem.skinIndex === STORE_HAT_MAP.SOLDIER_HELMET && player.skins[STORE_HAT_MAP.SOLDIER_HELMET]) {
                if (player.health - ctx.totalDamage * SOLDIER_DAMAGE_TAKEN <= 0) {
                    this.heal();
                    tickState.brainState.healingResponse = "instant soldier + heal";
                    return;
                } else {
                    tickState.brainState.healingResponse = "instant soldier + no heal";
                    return;
                }
            } else {
                this.heal();
                tickState.brainState.healingResponse = "instant random hat + heal";
                return;
            }
        }

        if (willDieIfDoNothing) {
            if (ctx.canEMP && ctx.empDamage > 0 && healthAfterDamage + ctx.empDamage > 0 && player.skins[STORE_HAT_MAP.EMP_HELMET]) {
                DefenseSystem.skinIndex = STORE_HAT_MAP.EMP_HELMET;
                tickState.brainState.healingResponse = "0shame emp anti";
            } else if (
                ctx.canSoldier &&
                player.health - ctx.totalDamage * SOLDIER_DAMAGE_TAKEN > 0 &&
                player.skins[STORE_HAT_MAP.SOLDIER_HELMET]
            ) {
                DefenseSystem.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
                tickState.brainState.healingResponse = "0shame soldier anti";
            } else {
                this.heal();
                tickState.brainState.healingResponse = "instant heal";
                return;
            }
        }

        // Advanced Defence emergency (soldierPriority stays false while "defenceSystem" is off): soldier helmet when
        // nothing chose a hat yet and soldier is allowed this tick.
        if (
            DefenceController.soldierPriority &&
            ctx.canSoldier &&
            DefenseSystem.skinIndex === STORE_HAT_MAP.IGNORE &&
            player.skins[STORE_HAT_MAP.SOLDIER_HELMET]
        ) {
            DefenseSystem.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
        }

        this.healIfNoShame();
    }
}
