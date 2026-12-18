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
        if (!ModManager.enemyData.nearest || !Menu.getValue("attackFactoringKB:hits")) return false;
        if (!HatSystem.canUseHat(AttackManager.getBullHitHat(Client.player.weapons[0]))) return false;
        if (AutoBreaker.yieldsToBreaker()) return false;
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
        const order = PlayerStateManager.placementMap;
        const sameTick = PlayerStateManager.updatesBefore(order.get(player.sid), order.get(nearestEnemy.sid));
        const first = this.simulationActions[0];
        const damageAction = first[0];
        const sameTickKbAction = first[1];
        const nextTickKbAction = this.simulationActions[1][0];

        damageAction.damage = AttackManager.getBullHitDamage(primary.dmg);
        sameTickKbAction.knockPower = nextTickKbAction.knockPower = primary.totalKnock;
        sameTickKbAction.pos = nextTickKbAction.pos = player.real_position;

        sameTickKbAction.dontUse = !sameTick;
        nextTickKbAction.dontUse = sameTick;
        return sameTick ? 1 : 2;
    }

    execute() {
        const nearestEnemy = ModManager.enemyData.nearest;
        const player = Client.player;
        if (!player || !nearestEnemy || nearestEnemy.trap) return;

        const primary = PlayerCombatManager.fetch(player, 0);
        if (primary.reload !== 1) return;

        if (!CombatUtils.canAttack(nearestEnemy, player, primary.id)) return;

        const ticks = this.modifyActions(player, nearestEnemy, primary);
        const simResult = MovementPhysicsSimulator.simulate(nearestEnemy.getSimulationState(), this.simulationActions, ticks);
        if (!(simResult.spikesHit >= 3 || simResult.pitTrapped || simResult.oneTicked)) return;
        if (!simResult.oneTicked && (AutoBreaker.katanaEscape() || AutoBreaker.reservePrimaryForEscape())) return; // trapped: only a sure kill beats escaping

        const attackAction = this.attackAction;
        attackAction.grade = 0; // reset
        AttackManager.gradeAttackQueue(attackAction, simResult);
        AttackManager.prepareBullHitSequence(attackAction.sequence);
        AttackManager.addAttackQueue(attackAction);
    }

    update() { }
}