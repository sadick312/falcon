import OneTicker from "@combat-modules/OneTicker";
import CombatModule from "@combat-utils/CombatModule";
import CombatUtils from "@combat-utils/CombatUtils";
import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import getDistSq from "@utils/geometry/getDistSq";
import withinDist from "@utils/geometry/withinDist";
import inRange from "@utils/math/inRange";

export default class TurretAPAssister extends CombatModule {
    private attackAction!: AttackQueue;

    protected initialize() {
        this.attackAction = AttackQueuePool.createAttackQueue();

        const attackAction = this.attackAction;
        const firstAction = attackAction.sequence[0];

        firstAction.skinData[0] = STORE_HAT_MAP.TURRET_GEAR;
        firstAction.skinData[1] = false;
        firstAction.reason = "turretAPAssist";
        firstAction.dontUse = false;
        firstAction.noAttack = true;

        attackAction.grade = 3;
        attackAction.cost = 1;
    }

    protected canExecute() {
        if (!ModManager.enemyData.nearest) return false;
        if (!Menu.getValue("attackInPush") || !Menu.getValue("turretBulletAssistOnAP")) return false;
        if (!HatSystem.canUseHat(STORE_HAT_MAP.TURRET_GEAR)) return false;
        if (AttackManager.isAttacking()) return false;
        if (AttackManager.oneTicker.tapMode) return false;
        if (Client.player.clowned || !Client.player.skins[STORE_HAT_MAP.TURRET_GEAR]) return false;
        return true;
    }

    private static readonly MAX_RANGE_SQ = 300 * 300;
    private static readonly ONE_TICK_MIN_SQ = (OneTicker.MIN_DIST - 45) ** 2;
    private static readonly ONE_TICK_MAX_SQ = (OneTicker.MAX_DIST + 45) ** 2;

    protected execute() {
        const player = Client.player;
        const enemy = ModManager.enemyData.nearest;
        if (!player || !enemy?.trap) return;
        if (enemy.damages.length === 0) return;
        if (enemy.skinIndex === STORE_HAT_MAP.EMP_HELMET) return;
        if (AutoPusher.autoPushing && !player.trap) return;

        const enemyPosition = enemy.real_position;
        if (getDistSq(enemyPosition, enemy.next_position) >= 25) return;

        const distSq = getDistSq(enemyPosition, player.real_position);
        if (distSq > TurretAPAssister.MAX_RANGE_SQ) return;
        if (player.getReload(2) !== 1) return;

        if (inRange(distSq, TurretAPAssister.ONE_TICK_MIN_SQ, TurretAPAssister.ONE_TICK_MAX_SQ) && OneTicker.canOneTick()) return;
        if (!CombatUtils.canTurretHit(enemy)) return;

        const allSpikes = ObjectManager.pool.allSpikes;
        for (let i = 0, len = allSpikes.length; i < len; i++) {
            const obj = allSpikes[i];
            if (!obj?.active || obj.isGhost) continue;
            if (!withinDist(enemyPosition, obj, obj.scale + 36)) continue;
            if (Client.isTeam(enemy, obj.ownerSID ?? -1)) continue;

            const attackAction = this.attackAction;
            attackAction.sequence[0].wpnId = Client.weaponIndex;
            AttackManager.addAttackQueue(attackAction);
            return;
        }
    }

    update() { }
}