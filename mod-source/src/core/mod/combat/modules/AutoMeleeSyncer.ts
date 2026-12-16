import CombatModule from "@combat-utils/CombatModule";
import CombatUtils from "@combat-utils/CombatUtils";
import items from "@constants/items";
import Client from "@core/Client";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import PlayerStateManager from "@core/logic/players/core/PlayerStateManager";
import PlayerManager from "@core/logic/players/PlayerManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import getDir from "@utils/angle/getDir";

export default class AutoMeleeSyncer extends CombatModule {
    private attackAction!: AttackQueue;

    protected initialize() {
        this.attackAction = AttackQueuePool.createAttackQueue();

        const attackAction = this.attackAction;
        attackAction.grade = Infinity;
        attackAction.cost = 1;
    }

    protected canExecute() {
        if (!ModManager.enemyData.all.length) return false;
        if (AttackManager.isAttacking()) return false;
        if (!Menu.getValue("meleeSync")) return false;
        return HatSystem.canUseHat(AttackManager.getBullHitHat(Client.player.weapons[0]));
    }

    protected execute() {
        const meleeSyncTarget = parseInt(Menu.getValue("meleeSyncTarget"));
        if (isNaN(meleeSyncTarget) || meleeSyncTarget === -1 || meleeSyncTarget === Client.mySID) return;

        const partner = PlayerManager.get(meleeSyncTarget);
        if (!partner?.visible) return;

        const player = Client.player;

        const ourPrimary = PlayerCombatManager.fetch(player, 0);
        if (ourPrimary.reload !== 1) return;

        const partnerPrimary = PlayerCombatManager.fetch(partner, 0);
        if (partnerPrimary.reload !== 1) return;
        const syncDamage = AttackManager.getBullHitDamage(ourPrimary.dmg) + partnerPrimary.dmg * 1.5;

        const partnerWeapon = items.weapons[partnerPrimary.id];
        const ourWeapon = items.weapons[ourPrimary.id];
        if (!partnerWeapon || !ourWeapon) return;

        const allEnemies = ModManager.enemyData.all;
        const order = PlayerStateManager.placementMap;
        const myPositionalSpot = order.get(player.sid);
        const partnerPositionalSpot = order.get(partner.sid);
        const playerPosition = player.next_position;

        const partnerRange = partnerWeapon.range - 1;
        const ourRange = ourWeapon.range - 1;
        let angleX = 0;
        let angleY = 0;
        let commit = false;

        for (let i = 0, len = allEnemies.length; i < len; i++) {
            const enemy = allEnemies[i];
            if (enemy.sid === meleeSyncTarget || !CombatUtils.isLethal(enemy, syncDamage)) continue;

            const enemyPositionalSpot = order.get(enemy.sid);
            if (!CombatUtils.getCombatDistance(partner, enemy, partnerRange,
                PlayerStateManager.updatesBefore(partnerPositionalSpot, enemyPositionalSpot))) continue;

            if (!CombatUtils.getCombatDistance(player, enemy, ourRange,
                PlayerStateManager.updatesBefore(myPositionalSpot, enemyPositionalSpot))) continue;

            const angleTo = getDir(enemy.next_position, playerPosition);
            angleX += Math.cos(angleTo);
            angleY += Math.sin(angleTo);
            commit = true;
        }

        if (!commit) return;

        const attackAction = this.attackAction;
        AttackManager.prepareBullHitSequence(attackAction.sequence, "meleeSync");
        attackAction.sequence[0].customAim = Math.atan2(angleY, angleX);
        AttackManager.addAttackQueue(attackAction);
    }

    update() { }
}