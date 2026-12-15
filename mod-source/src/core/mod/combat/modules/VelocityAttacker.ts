import CombatModule from "@combat-utils/CombatModule";
import CombatUtils from "@combat-utils/CombatUtils";
import items from "@constants/items";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import PlayerStateManager from "@core/logic/players/core/PlayerStateManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import AutoBreaker from "@core/mod/defense/modules/AutoBreaker";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import withinDist from "@utils/geometry/withinDist";

export default class VelocityAttacker extends CombatModule {
    private attackAction!: AttackQueue;

    protected initialize() {
        this.attackAction = AttackQueuePool.createAttackQueue();

        const attackAction = this.attackAction;
        attackAction.grade = 2;
        attackAction.cost = 1;
    }

    protected canExecute() {
        if (AttackManager.isAttacking()) return false;
        if (!HatSystem.canUseHat(AttackManager.getBullHitHat(Client.player.weapons[0]))) return false;
        if (!ModManager.enemyData.nearest) return false;
        if (!Menu.getValue("velocityHits")) return false;
        if (DefenseSystem.canPlaceOnMe) return false;
        if (AutoBreaker.allSpikesBuffer.length) return false;
        return true;
    }

    protected execute() {
        const player = Client.player;
        const enemy = ModManager.enemyData.nearest;
        if (!player || !enemy || enemy.trap) return;

        const placementMap = PlayerStateManager.placementMap;
        const enemyPosition = placementMap.get(enemy.sid);
        const playerPosition = placementMap.get(player.sid);

        // Both players must have a known update order.
        if (!PlayerStateManager.updatesBefore(playerPosition, enemyPosition)) return;

        const primary = PlayerCombatManager.fetch(player, 0);
        if (primary.reload !== 1 || !CombatUtils.isAttackPrimary(primary.id)) return;

        const weapon = items.weapons[primary.id];
        if (!weapon || !CombatUtils.getCombatDistance(player, enemy, weapon.range)) return;

        const allSpikes = ObjectManager.pool.allSpikes;
        const nextPosition = enemy.next_position;

        let damage = AttackManager.getBullHitDamage(primary.dmg);
        for (let i = 0, len = allSpikes.length; i < len; i++) {
            const gameObj = allSpikes[i];
            if (!gameObj?.active || gameObj.isGhost) continue;
            if (!withinDist(nextPosition, gameObj, gameObj.scale + 34)) continue;
            if (Client.isTeam(enemy, gameObj.ownerSID ?? -1)) continue;

            damage += gameObj.dmg || 35;
            break;
        }

        if (damage < 100) return;
        const attackAction = this.attackAction;
        AttackManager.prepareBullHitSequence(attackAction.sequence, "velBullHit");
        AttackManager.addAttackQueue(attackAction);
    }

    update() { }
}