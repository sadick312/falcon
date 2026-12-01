import { at } from "@utils/array/at";
import CombatUtils from "@combat-utils/CombatUtils";
import { accessories, CORRUPT_X_WINGS_INDEX, hats, SPIKE_GEAR_INDEX, STORE_ACCESSORY_MAP, STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import CombatModule from "@core/mod/combat/utils/CombatModule";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import { tickState } from "@core/TickState";
import Menu from "@menu/Menu";
import withinDist from "@utils/geometry/withinDist";
import { BULL_DAMAGE_MULT } from "@constants/world";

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

    override reset() {
        this.consider = false;
    }

    private commit() {
        const attackAction = this.attackAction;
        AttackManager.prepareBullHitSequence(attackAction.sequence, "pAB");
        AttackManager.addAttackQueue(attackAction);
    }

    private hasPredictedBullHit() {
        const nearestEnemy = tickState.enemyData.nearest!;

        if (!nearestEnemy.damages.length) return false;

        const player = Client.player;
        if (player.skinIndex !== STORE_HAT_MAP.SPIKE_GEAR || player.tailIndex !== STORE_ACCESSORY_MAP.CORRUPT_X_WINGS) return false;

        const primary = PlayerCombatManager.fetch(player, 0);
        const enemyPrimary = PlayerCombatManager.fetch(nearestEnemy, 0);
        const sgReflection = at(hats, SPIKE_GEAR_INDEX).dmg!;
        const cxReflection = at(accessories, CORRUPT_X_WINGS_INDEX).dmg!;

        // Spike Gear (0.45) and Corrupt X Wings (0.25) each reflect a share of the hit taken. This used to add the
        // enemy's whole hit plus a flat 0.25 (dmg * 0.45 + dmg + 0.25).
        // "Count Bull in Reflect": the enemy's hit was a bull hit, so the reflected share is of that bigger hit.
        const enemyHit = enemyPrimary.dmg * (Menu.getValue("antiBullBullReflect") ? BULL_DAMAGE_MULT : 1);
        const lowestTotalDamage = enemyHit * (sgReflection + cxReflection);

        this.consider = false;
        if (primary.dmg * BULL_DAMAGE_MULT + lowestTotalDamage >= 100 && player.health + enemyPrimary.dmg <= 100) {
            this.commit();
            return true;
        }

        return false;
    }

    protected execute() {
        const player = Client.player;

        // At 4+ shame Anti Bull stood down unless "Keep On at High Shame" is on. It used to return with `consider`
        // still up from an earlier tick, so the Hat System could keep putting on Spike Gear for an old decision.
        if (player.shameCount >= 4 && !Menu.getValue("antiBullHighShame")) {
            this.consider = false;
            return;
        }
        if (!Menu.getValue("antiBull")) {
            this.consider = false;
            return;
        }

        const ourPrimary = PlayerCombatManager.fetch(player, 0);
        const nearby = tickState.enemyData.nearby;
        const nearestEnemy = tickState.enemyData.nearest;

        // Clear `consider` here too, or the Hat System keeps Spike Gear on for a decision made with the old primary.
        if (!CombatUtils.isAttackPrimary(player.weapons[0] ?? NaN)) {
            this.consider = false;
            return;
        }
        if (!nearestEnemy) {
            this.consider = false;
            return;
        }

        // The counter hit waits for an attack in progress, like every other attack module (it's first in AttackManager's
        // list, so it used to cut off combos). The hat request below still runs.
        if (ourPrimary.reload === 1 && !AttackManager.isAttacking() && this.hasPredictedBullHit()) return;
        this.consider = false;

        let totalDamage = 0;
        let consider = false;
        let spikesNear = false;
        const allSpikes = ObjectManager.pool.allSpikes;

        for (let i = 0, len = allSpikes.length; i < len; i++) {
            const gameObject = allSpikes[i];
            if (!gameObject) continue;

            if (Client.isFriendly(gameObject.ownerSID ?? -1)) continue;
            if (!withinDist(player.real_position, gameObject, 150)) continue;

            spikesNear = true;
            break;
        }

        const canForceAntiBull = Menu.getValue("forceAntiBull") && !DefenseSystem.canPlaceOnMe && !spikesNear;

        for (let i = 0, len = nearby.length; i < len; i++) {
            const enemy = nearby[i];
            if (enemy === undefined) continue;
            const enemyPrimary = PlayerCombatManager.fetch(enemy, 0);
            const wasPrimaryReloaded = enemy.getLastReload(0) === 1;
            const isCorrectPrimary = CombatUtils.isAttackPrimary(enemyPrimary.id);

            if (enemyPrimary.reload < 1) continue;
            if (enemy === nearestEnemy && isCorrectPrimary && (canForceAntiBull || !wasPrimaryReloaded)) {
                consider = true;
            }

            totalDamage += enemyPrimary.dmg * BULL_DAMAGE_MULT;
        }

        if (totalDamage >= 100) return;
        if (!consider) return;
        this.consider = true;
    }
}