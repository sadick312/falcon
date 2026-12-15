import Player from "@constants/Player";
import Client from "@core/Client";
import PlayerCombatManager, { WeaponFetchData } from "@core/logic/players/core/PlayerCombatManager";
import PlayerStateManager from "@core/logic/players/core/PlayerStateManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import CombatModule from "@core/mod/combat/utils/CombatModule";
import CombatUtils from "@core/mod/combat/utils/CombatUtils";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import AutoBreaker from "@core/mod/defense/modules/AutoBreaker";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import MovementPhysicsSimulator, { DamageSimAction, KnockbackSimAction } from "@simulation/MovementPhysicsSimulator";

type AutoAttackerSimActions = [
    [DamageSimAction, KnockbackSimAction],
    [KnockbackSimAction]
];

export default class AutoAttacker extends CombatModule {
    private attackAction!: AttackQueue;

    protected initialize() {
        this.attackAction = AttackQueuePool.createAttackQueue();

        const attackAction = this.attackAction;
        attackAction.cost = 1;
    }

    canExecute() {
        if (AttackManager.isAttacking()) return false;
        if (!HatSystem.canUseHat(AttackManager.getBullHitHat(Client.player.weapons[0]))) return false;
        if (!ModManager.enemyData.nearest) return false;
        if (!Menu.getValue("attackFactoringKB:hits")) return false;
        if (Client.player.trap && AutoBreaker.allSpikesBuffer.length) return false;
        return true;
    }

    private simulationActions: AutoAttackerSimActions = [
        [{
            type: "damage",
            damage: -1
        }, {
            type: "knockback",
            dontUse: true,
            pos: { x: 0, y: 0 },
            knockPower: 9999
        }],
        [{
            type: "knockback",
            dontUse: true,
            pos: { x: 0, y: 0 },
            knockPower: 9999
        }]
    ];

    private modifyActions(player: Player, nearestEnemy: Player, primary: WeaponFetchData) {
        const myPositionalSpot = PlayerStateManager.placementMap.get(player.sid);
        const enemyPositionalSpot = PlayerStateManager.placementMap.get(nearestEnemy.sid);
        const actions = this.simulationActions;

        const firstActions = actions[0];
        const secondActions = actions[1];

        const damageAction = firstActions[0];
        const sameTickKbAction = firstActions[1];
        const nextTickKbAction = secondActions[0];

        damageAction.damage = AttackManager.getBullHitDamage(primary.dmg);
        sameTickKbAction.knockPower = nextTickKbAction.knockPower = primary.totalKnock;
        sameTickKbAction.pos = nextTickKbAction.pos = player.real_position;

        const sameTick = PlayerStateManager.updatesBefore(myPositionalSpot, enemyPositionalSpot);
        sameTickKbAction.dontUse = !sameTick;
        nextTickKbAction.dontUse = sameTick;
    }

    execute() {
        const nearestEnemy = ModManager.enemyData.nearest;
        const player = Client.player;
        if (!player || !nearestEnemy || nearestEnemy.trap) return;

        const primary = PlayerCombatManager.fetch(player, 0);
        if (primary.reload !== 1) return;

        if (!CombatUtils.canAttack(nearestEnemy, player, primary.id)) return;

        this.modifyActions(player, nearestEnemy, primary);

        const ticks = this.simulationActions[1][0].dontUse ? 1 : 2;
        const simResult = MovementPhysicsSimulator.simulate(nearestEnemy.getSimulationState(), this.simulationActions, ticks);
        if (!(simResult.spikesHit >= 3 || simResult.pitTrapped || simResult.oneTicked)) return;

        const attackAction = this.attackAction;
        attackAction.grade = 0; // reset
        AttackManager.gradeAttackQueue(attackAction, simResult);
        AttackManager.prepareBullHitSequence(attackAction.sequence);
        AttackManager.addAttackQueue(attackAction);
    }

    update() { }
}