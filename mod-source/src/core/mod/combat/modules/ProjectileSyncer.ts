import Client from "@core/Client";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import CombatModule from "@core/mod/combat/utils/CombatModule";
import CombatUtils from "@core/mod/combat/utils/CombatUtils";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";

export default class ProjectileSyncer extends CombatModule {
    private attackAction!: AttackQueue;

    protected initialize() {
        this.attackAction = AttackQueuePool.createAttackQueue();

        const attackAction = this.attackAction;
        attackAction.grade = Infinity;
        attackAction.cost = 1;
    }

    protected canExecute() {
        if (AttackManager.isAttacking()) return false;
        if (!ModManager.enemyData.nearest || !Menu.getValue("projectileSync")) return false;
        return HatSystem.canUseHat(AttackManager.getBullHitHat(Client.player.weapons[0]));
    }

    protected execute() {
        const myPlayer = Client.player;
        const nearestEnemy = ModManager.enemyData.nearest;
        if (!myPlayer || !nearestEnemy || !(nearestEnemy.health > 0)) return;

        const turretThreats = nearestEnemy.turretThreats;
        const damages = nearestEnemy.projDamages;
        const count = damages.length;
        if (turretThreats === 0 && count === 0) return;

        const primary = PlayerCombatManager.fetch(myPlayer, 0);
        if (primary.reload !== 1) return;
        if (!CombatUtils.canAttack(nearestEnemy, myPlayer, primary.id)) return;

        let totalDamage = turretThreats * 25;
        for (let i = 0; i < count; i++) {
            totalDamage += damages[i];
        }

        if (!CombatUtils.isLethal(nearestEnemy, AttackManager.getBullHitDamage(primary.dmg) + totalDamage)) return;

        const attackAction = this.attackAction;
        AttackManager.prepareBullHitSequence(attackAction.sequence, "projSync");
        AttackManager.addAttackQueue(attackAction);
    }

    update() { }
}