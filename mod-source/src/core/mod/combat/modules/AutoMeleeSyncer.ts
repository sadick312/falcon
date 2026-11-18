import CombatModule from "@combat-utils/CombatModule";
import CombatUtils from "@combat-utils/CombatUtils";
import { getWeapon } from "@constants/items";
import Player from "@entities/Player";
import { STORE_ACCESSORY_MAP } from "@constants/store";
import Client from "@core/Client";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import PlayerStateManager from "@core/logic/players/core/PlayerStateManager";
import PlayerManager from "@core/logic/players/PlayerManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import { tickState } from "@core/TickState";
import Menu from "@menu/Menu";
import getDir from "@utils/angle/getDir";
import { BULL_DAMAGE_MULT } from "@constants/world";

export default class AutoMeleeSyncer extends CombatModule {
    private attackAction!: AttackQueue;

    protected initialize() {
        this.attackAction = AttackQueuePool.createAttackQueue();

        const attackAction = this.attackAction;
        attackAction.grade = Infinity;
        attackAction.cost = 1;
    }

    protected canExecute() {
        if (!tickState.enemyData.all.length) return false;
        if (AttackManager.isAttacking()) return false;
        if (!HatSystem.allowHatSwitch()) return false;
        if (Client.player.tailIndex === STORE_ACCESSORY_MAP.MONKEY_TAIL) return false;
        if (!Menu.getValue("meleeSync")) return false;
        return true;
    }

    protected execute() {
        const player = Client.player;

        const meleeSyncTarget = parseInt(Menu.getValue("meleeSyncTarget"));
        if (isNaN(meleeSyncTarget) || meleeSyncTarget === -1 || meleeSyncTarget === Client.mySID) return;

        let partner: Player | undefined = undefined;
        const players = PlayerManager.players.visible.all;

        for (const other of players) {
            if (other.sid === meleeSyncTarget) {
                partner = other;
                break;
            }
        }

        if (!partner) return;

        const ourPrimary = PlayerCombatManager.fetch(player, 0);
        const partnerPrimary = PlayerCombatManager.fetch(partner, 0);
        if (ourPrimary.reload !== 1 || partnerPrimary.reload !== 1) return;
        if (ourPrimary.dmg * BULL_DAMAGE_MULT + partnerPrimary.dmg * BULL_DAMAGE_MULT < 100) return;

        const allEnemies = tickState.enemyData.all;

        let angleX = 0;
        let angleY = 0;
        let commit = false;

        for (let i = 0; i < allEnemies.length; i++) {
            const enemy = allEnemies[i];
            if (enemy === undefined) continue;
            if (enemy.sid === meleeSyncTarget) continue;

            // Who updates before this enemy decides which positions the hits are measured from; skip the enemy on fake ticks.
            const partnerFirst = PlayerStateManager.updatesBefore(partner.sid, enemy.sid);
            const weFirst = PlayerStateManager.updatesBefore(player.sid, enemy.sid);
            if (partnerFirst === null || weFirst === null) continue;

            const allyRangeDecrement = 1;
            const myRangeDecrement = 1;

            const canPartnerHit = CombatUtils.getCombatDistance(
                partner,
                enemy,
                getWeapon(partnerPrimary.id).range - allyRangeDecrement,
                partnerFirst
            );
            const canWeHit = CombatUtils.getCombatDistance(player, enemy, getWeapon(ourPrimary.id).range - myRangeDecrement, weFirst);

            if (canPartnerHit && canWeHit) {
                const angleTo = getDir(enemy.next_position, player.next_position);
                angleX += Math.cos(angleTo);
                angleY += Math.sin(angleTo);
                commit = true;
            }
        }

        if (!commit) return;

        const attackAction = this.attackAction;
        AttackManager.prepareBullHitSequence(attackAction.sequence, "meleeSync");
        attackAction.sequence[0].customAim = Math.atan2(angleY, angleX);
        AttackManager.addAttackQueue(attackAction);
    }
}
