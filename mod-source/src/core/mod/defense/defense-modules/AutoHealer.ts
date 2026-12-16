import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import DefenseSystem, { DefenseContext } from "@core/mod/defense/DefenseSystem";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import HealerUtils from "@core/mod/defense/utils/HealerUtils";
import ModManager from "@core/ModManager";
import PacketTracker from "@core/utils/PacketTracker";
import Menu from "@menu/Menu";
import { Input } from "@ui/Hook";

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
    static requiredSurvivalHat: number = STORE_HAT_MAP.IGNORE;

    static beginTick() {
        this.requiredSurvivalHat = STORE_HAT_MAP.IGNORE;
    }

    static verifySurvivalHat() {
        const required = this.requiredSurvivalHat;
        if (required === STORE_HAT_MAP.IGNORE) return;
        if (DefenseSystem.alreadyHealed) return;
        if (HatSystem.wornHat() === required) return;

        if (this.heal()) {
            ModManager.brainState.healingResponse = "defensive hat unavailable + heal";
        }
    }

    private static readonly HEAL_LABELS: readonly string[] = [
        "",
        "autoHealing x1",
        "autoHealing x2",
        "autoHealing x3",
        "autoHealing x4",
        "autoHealing x5"
    ];

    static heal(): boolean {
        if (DefenseSystem.alreadyHealed || !Menu.getValue("autoHeal"))
            return false;

        const player = Client.player;
        if (!player || player.clowned || !(player.health > 0) || !Number.isFinite(player.food)) return false;
        const remainingHealth = player.maxHealth - player.health;
        if (!Number.isFinite(remainingHealth) || remainingHealth <= 0) return false;

        const foodId = player.items[0];
        if (!HealerUtils.isFood(foodId)) return false;

        const amount = HealerUtils.getFoodValue(foodId);
        if (amount <= 0) return false;

        const foodCost = HealerUtils.getFoodCost(foodId);
        if (foodCost > 0 && player.food < foodCost) return false;
        const maxAffordable = foodCost > 0 ? Math.floor(player.food / foodCost) : Infinity;
        const times = Math.min(Math.ceil(remainingHealth / amount), maxAffordable, PacketTracker.TOTAL_FOOD);
        if (times <= 0) return false;

        // FOOD is preallocated. Only count successful uses, since earlier
        // placements may already have spent some of the displayed resources.
        const angle = Input.getAttackDir();
        let used = 0;
        while (used < times && PlacementSystem.tryPlace(foodId, angle)) used++;
        if (!used) return false;
        DefenseSystem.alreadyHealed = true;
        ModManager.brainState.healingUsed = used;
        ModManager.activityList.push(
            AutoHealer.HEAL_LABELS[used] ?? `autoHealing x${used}`
        );
        return true;
    }

    private static healIfNoShame() {
        if (ModManager.serverTick - Client.player.hitTime <= 1)
            return;

        if (this.heal()) {
            ModManager.brainState.healingResponse = "0shame heal";
        }
    }

    // Commit only the hat here. Reflection damage depends on the eventual aim and weapon.
    static decideSurvivalHat(ctx: DefenseContext) {
        const player = Client.player;
        if (player.clowned || player.health <= 0 || ctx.totalDamage < player.health ||
            HatSystem.forcedDefenseHat() !== STORE_HAT_MAP.IGNORE || !Menu.getValue("defensiveHatSwitching")) return;

        if (ctx.canEMP && ctx.empDamage > 0 && player.health - ctx.totalDamage + ctx.empDamage > 0 &&
            player.skins[STORE_HAT_MAP.EMP_HELMET]) {
            DefenseSystem.skinIndex = STORE_HAT_MAP.EMP_HELMET;
        } else if (ctx.canSoldier && player.health > ctx.totalDamage * .75 && player.skins[STORE_HAT_MAP.SOLDIER_HELMET]) {
            DefenseSystem.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
        }
        this.requiredSurvivalHat = HatSystem.forcedDefenseHat();
    }

    static main(ctx: DefenseContext, allowDefensiveHats = !!Menu.getValue("defensiveHatSwitching")) {
        const player = Client.player;
        const brain = ModManager.brainState;
        const internal = brain.healingInternal;
        const health = player.health;

        internal.currentHealth = health;
        if (health <= 0 || player.clowned) return;

        const totalDamage = ctx.totalDamage;
        const healthAfterDamage = health - totalDamage;
        const willDieIfDoNothing = healthAfterDamage <= 0;
        const planned = this.requiredSurvivalHat;
        const alreadyForcedHat = planned === STORE_HAT_MAP.IGNORE && HatSystem.forcedDefenseHat() !== STORE_HAT_MAP.IGNORE;
        const healthAfterSoldier = health - totalDamage * .75;

        internal.healthAfterDamage = healthAfterDamage;
        internal.willDieIfDoNothing = willDieIfDoNothing;
        internal.alreadyForcedHat = alreadyForcedHat;
        internal.empDamage = ctx.empDamage;
        internal.healthAfterSoldier = healthAfterSoldier;
        internal.expectedDamage = totalDamage;

        if (willDieIfDoNothing && alreadyForcedHat) {
            const forcedSoldier = allowDefensiveHats &&
                DefenseSystem.skinIndex === STORE_HAT_MAP.SOLDIER_HELMET &&
                player.skins[STORE_HAT_MAP.SOLDIER_HELMET];

            if (!forcedSoldier) {
                this.heal();
                brain.healingResponse = "instant random hat + heal";
                return;
            }

            if (!ctx.canSoldier || healthAfterSoldier <= 0) {
                this.heal();
                brain.healingResponse = "instant soldier + heal";
            } else {
                this.requiredSurvivalHat = STORE_HAT_MAP.SOLDIER_HELMET;
                brain.healingResponse = "instant soldier + no heal";
            }

            return;
        }

        if (willDieIfDoNothing) {
            if (allowDefensiveHats && planned === STORE_HAT_MAP.EMP_HELMET && ctx.canEMP && healthAfterDamage + ctx.empDamage > 0) {
                brain.healingResponse = "0shame emp anti";
            } else if (allowDefensiveHats && planned === STORE_HAT_MAP.SOLDIER_HELMET && ctx.canSoldier && healthAfterSoldier > 0) {
                brain.healingResponse = "0shame soldier anti";
            } else {
                this.heal();
                brain.healingResponse = "instant heal";
                return;
            }
        }

        if (health < player.maxHealth) {
            this.healIfNoShame();
        }
    }
}
