import CombatModule from "@combat-utils/CombatModule";
import CombatUtils from "@combat-utils/CombatUtils";
import items from "@constants/items";
import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import AutoBreaker from "@core/mod/defense/modules/AutoBreaker";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import MovementPhysicsSimulator, { KnockbackSimAction } from "@simulation/MovementPhysicsSimulator";

type BarbarianKnockbackerSimActions = [
    [],
    [KnockbackSimAction]
]

export default class BarbarianKnockbacker extends CombatModule {
    private attackAction!: AttackQueue;

    protected initialize() {
        this.attackAction = AttackQueuePool.createAttackQueue();

        const attackAction = this.attackAction;
        const firstAction = attackAction.sequence[0];

        firstAction.skinData[0] = STORE_HAT_MAP.BARBARIAN_ARMOR;
        firstAction.skinData[1] = false;
        firstAction.reason = "barbKB";
        firstAction.dontUse = false;
        firstAction.noAttack = true;

        attackAction.grade = Infinity;
        attackAction.cost = .5;
    }

    private simActions: BarbarianKnockbackerSimActions = [
        [],
        [{
            type: "knockback",
            pos: { x: 0, y: 0 },
            knockPower: .6
        }]
    ];

    protected canExecute() {
        if (AttackManager.isAttacking()) return false;
        if (!ModManager.enemyData.nearest || !Menu.getValue("barbKnockback")) return false;
        if (!HatSystem.canUseHat(STORE_HAT_MAP.BARBARIAN_ARMOR)) return false;
        if (DefenseSystem.canPlaceOnMe) return false;
        if (AutoBreaker.yieldsToBreaker()) return false;
        if (AutoBreaker.katanaEscape()) return false;
        const player = Client.player;
        return !player.clowned && !!player.skins[STORE_HAT_MAP.BARBARIAN_ARMOR];
    }

    protected execute() {
        const player = Client.player;
        const nearestEnemy = ModManager.enemyData.nearest;
        if (!player || !nearestEnemy || nearestEnemy.trap) return;

        const weaponIndex = nearestEnemy.weaponIndex;
        const wpnData = items.weapons[weaponIndex];
        if (!wpnData || wpnData.projectile !== undefined) return;

        const group = weaponIndex < 9 ? 0 : 1;
        if (nearestEnemy.getLastReload(group) === 1) return;
        if (nearestEnemy.reloads[weaponIndex] !== 1) return;
        if (!CombatUtils.getCombatDistance(player, nearestEnemy, wpnData.range - 1)) return;

        const pos = this.simActions[1][0].pos;
        const next = player.next_position;
        pos.x = next.x;
        pos.y = next.y;

        const res = MovementPhysicsSimulator.simulate(nearestEnemy.getSimulationState(), this.simActions, 2);
        if (!(res.oneTicked || res.spikesHit >= 3 || res.pitTrapped)) return;

        const attackAction = this.attackAction;
        attackAction.sequence[0].wpnId = Client.weaponIndex;
        AttackManager.addAttackQueue(attackAction);
    }

    update() { }
}