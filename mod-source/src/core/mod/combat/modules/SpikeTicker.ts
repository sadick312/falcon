import Player from "@constants/Player";
import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import Angle from "@core/mod/combat/placing/Angle";
import CombatModule from "@core/mod/combat/utils/CombatModule";
import CombatUtils from "@core/mod/combat/utils/CombatUtils";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";

export default class SpikeTicker extends CombatModule {
    private attackAction!: AttackQueue;

    protected initialize() {
        this.attackAction = AttackQueuePool.createAttackQueue();

        const attackAction = this.attackAction;
        attackAction.grade = 2;
        attackAction.cost = 1;
    }

    consider = false;

    // consider is a one-tick signal from AutoReplacer: clear it even when canExecute fails,
    // otherwise a stale flag fires a spike tick later when no spike was placed
    run() {
        try {
            super.run();
        } finally {
            this.consider = false;
        }
    }

    protected canExecute() {
        if (!this.consider) return false;
        if (AttackManager.isAttacking()) return false;
        if (!HatSystem.canUseHat(AttackManager.getBullHitHat(Client.player.weapons[0]))) return false;
        const target = ModManager.enemyData.nearest;
        const player = Client.player;
        if (!target || player.getReload(0) !== 1 || !CombatUtils.canAttack(target, player, player.weapons[0])) return false;
        if (Client.player.clowned || !Client.player.skins[STORE_HAT_MAP.BULL_HELMET]) return false;
        if (!Menu.getValue("autoPlacing")) return false;
        if (!Menu.getValue("replacer")) return false;
        if (!Menu.getValue("spikeTick")) return false;
        return true;
    }

    process(angle: Angle, enemy: Player, allowLowDamage = Menu.getValue("appleAllowsLowDamagePri")) {
        if (!enemy.trap || enemy !== ModManager.enemyData.nearest) return;

        const player = Client.player;
        if (player.getReload(0) !== 1) return;

        const primaryId = player.weapons[0];
        if (!allowLowDamage && !CombatUtils.isAttackPrimary(primaryId)) return;
        if (!CombatUtils.canAttack(enemy, player, primaryId)) return;

        if (DefenseSystem.canPlaceOnMe) angle.grade -= 1.5;
        angle.spikeTick = true;
        angle.grade -= .5;
    }

    private commit() {
        const attackAction = this.attackAction;
        AttackManager.prepareBullHitSequence(attackAction.sequence, "spikeTick");
        AttackManager.addAttackQueue(attackAction);
    }

    protected execute() {
        this.commit();
    }

    update() { }
}