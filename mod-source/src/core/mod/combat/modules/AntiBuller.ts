import CombatUtils from "@combat-utils/CombatUtils";
import items from "@constants/items";
import { accessories, CORRUPT_X_WINGS_INDEX, hats, SPIKE_GEAR_INDEX, STORE_ACCESSORY_MAP, STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import ObjectManager from "@core/logic/ObjectManager";
import PlayerCombatManager, { WeaponFetchData } from "@core/logic/players/core/PlayerCombatManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import CombatModule from "@core/mod/combat/utils/CombatModule";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import withinDist from "@utils/geometry/withinDist";

export default class AntiBuller extends CombatModule {
    private attackAction!: AttackQueue;

    protected initialize() {
        this.attackAction = AttackQueuePool.createAttackQueue();

        const attackAction = this.attackAction;
        attackAction.grade = 2;
        attackAction.cost = 1;
    }

    protected canExecute() {
        return true;
    }

    consider = false;

    private commit() {
        const attackAction = this.attackAction;
        AttackManager.prepareBullHitSequence(attackAction.sequence, "pAB");
        AttackManager.addAttackQueue(attackAction);
    }

    private hasPredictedBullHit(primary: WeaponFetchData) {
        const player = Client.player;
        if (AttackManager.isAttacking() || !player.skins[STORE_HAT_MAP.BULL_HELMET]) return false;

        const nearestEnemy = ModManager.enemyData.nearest!;

        if (!nearestEnemy.damages.length) return false;

        if (HatSystem.wornHat() !== STORE_HAT_MAP.SPIKE_GEAR || HatSystem.wornTail() !== STORE_ACCESSORY_MAP.CORRUPT_X_WINGS) return false;

        if (!CombatUtils.getCombatDistance(player, nearestEnemy, items.weapons[primary.id].range)) return false;
        const enemyPrimary = PlayerCombatManager.fetch(nearestEnemy, 0);
        const sgReflection = hats[SPIKE_GEAR_INDEX].dmg!;
        const cxReflection = accessories[CORRUPT_X_WINGS_INDEX].dmg!;

        const lowestTotalDamage = enemyPrimary.dmg * sgReflection + enemyPrimary.dmg * cxReflection;

        this.consider = false;
        if (AttackManager.getBullHitDamage(primary.dmg) + lowestTotalDamage >= 100 && player.health + enemyPrimary.dmg <= 100) {
            this.commit();
            return true;
        }

        return false;
    }

    protected execute() {
        const player = Client.player;

        if (player.shameCount >= 4) {
            this.consider = false;
            return;
        }
        if (!Menu.getValue("antiBull")) {
            this.consider = false;
            return;
        }

        const nearby = ModManager.enemyData.nearby;
        const nearestEnemy = ModManager.enemyData.nearest;

        if (!CombatUtils.isAttackPrimary(player.weapons[0])) {
            this.consider = false;
            return;
        }
        if (!nearestEnemy) {
            this.consider = false;
            return;
        }

        const ourPrimary = PlayerCombatManager.fetch(player, 0);
        if (ourPrimary.reload === 1 && this.hasPredictedBullHit(ourPrimary)) return;
        this.consider = false;

        let totalDamage = 0;
        let consider = false;
        let needsForceCheck = false;

        for (let i = 0, len = nearby.length; i < len; i++) {
            const enemy = nearby[i];
            if (!enemy) continue;
            const enemyPrimary = PlayerCombatManager.fetch(enemy, 0);
            if (enemyPrimary.reload < 1) continue;

            if (enemy === nearestEnemy && CombatUtils.isAttackPrimary(enemyPrimary.id)) {
                if (enemy.getLastReload(0) !== 1) consider = true;
                else needsForceCheck = true;
            }

            totalDamage += enemyPrimary.dmg * 1.5;
            if (totalDamage >= 100) return;
        }

        if (!consider) {
            if (!needsForceCheck || DefenseSystem.canPlaceOnMe || !Menu.getValue("forceAntiBull")) return;

            const spikes = ObjectManager.pool.allSpikes;
            const playerPos = player.real_position;
            for (let i = 0, len = spikes.length; i < len; i++) {
                const obj = spikes[i];
                if (!obj?.active || obj.isGhost || !withinDist(playerPos, obj, 150)) continue;
                if (Client.isFriendly(obj.ownerSID ?? -1)) continue;
                return;
            }
        }

        this.consider = true;
    }

    update() { }
}