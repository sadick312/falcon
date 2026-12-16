import Player from "@constants/Player";
import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import PushSpikeMethod, { PushStrikeContext } from "@core/mod/combat/modules/push-strikes/utils/PushStrikeMethod";
import GameEventTracker from "@core/mod/utils/GameEventTracker";
import ModManager from "@core/ModManager";
import PacketMap from "@core/PacketMap";
import withinDist from "@utils/geometry/withinDist";

interface PredictiveHitData {
    enemy: Player | undefined;
    dt: number;
    id: number;
}

export default class PredictiveMethod extends PushSpikeMethod {
    private hasAttacked = false;
    private attackData: PredictiveHitData = { enemy: undefined, dt: 0, id: 0 };
    private attackAction!: AttackQueue;

    initialize() {
        this.attackAction = AttackQueuePool.createAttackQueue();

        const attackAction = this.attackAction;
        attackAction.grade = 2;
        attackAction.cost = 1;
        attackAction.onSelect = () => {
            this.hasAttacked = true;
        };
    }

    private commit(targetEnemy: Player, player: Player) {
        const attackAction = this.attackAction;
        AttackManager.prepareBullHitSequence(attackAction.sequence, "predictiveSpikeStrikes");
        attackAction.sequence[0].customAim = PushSpikeMethod.customAim(targetEnemy, player);
        AttackManager.addAttackQueue(attackAction);
    }

    private ticksSinceReload(enemy: Player, weaponIndex: number) {
        const data = enemy.weaponData;
        const tick = weaponIndex < 9 ? data.lastTickSincePrimaryReloaded : data.lastTickSinceSecondaryReloaded;
        return ModManager.tick - tick;
    }

    update() {
        if (this.hasAttacked) {
            this.hasAttacked = false;

            const data = this.attackData;
            const enemy = data.enemy;
            if (enemy) {
                const wpnHits = enemy.profilingData.tankUseHits[data.id];
                if (wpnHits) {
                    if (enemy.visible) wpnHits[data.dt]--;
                    else wpnHits[data.dt]++;
                }
            }

            data.dt = 0;
            data.enemy = undefined;
        }

        const spike = AutoPusher.theSpike;
        if (!spike) return;
        const nearestEnemy = AutoPusher.targetEnemy ?? ModManager.enemyData.nearest;
        if (!nearestEnemy) return;

        const scale = 35.8 + spike.scale;
        if (!withinDist(nearestEnemy.next_position, spike, scale - .8) &&
            !withinDist(nearestEnemy.real_position, spike, scale)) return;

        const myPrimary = PlayerCombatManager.fetch(Client.player, 0);
        if (myPrimary.reload !== 1 || AttackManager.getBullHitDamage(myPrimary.dmg) + spike.dmg < 100) return;

        if (
            nearestEnemy.skinIndex === STORE_HAT_MAP.TANK_GEAR &&
            GameEventTracker.confirm(nearestEnemy.sid, PacketMap.SERVER_TO_CLIENT.GATHER_ANIMATION)
        ) {
            const weaponIndex = nearestEnemy.weaponIndex;
            const dt = this.ticksSinceReload(nearestEnemy, weaponIndex);
            const wpnHits = nearestEnemy.profilingData.tankUseHits[weaponIndex];
            if (wpnHits && dt >= 0 && dt < wpnHits.length) {
                wpnHits[dt]++;
            }
        }

        GameEventTracker.track(nearestEnemy.sid, PacketMap.SERVER_TO_CLIENT.GATHER_ANIMATION);
    }

    execute(ctx: PushStrikeContext) {
        const { nearestEnemy, primary, spike, scale } = ctx;

        if (primary.reload !== 1) return;
        if (!withinDist(nearestEnemy.next_position, spike, scale - .8) &&
            !withinDist(nearestEnemy.real_position, spike, scale)) return;

        const weaponIndex = nearestEnemy.weaponIndex;
        const tankUseHits = nearestEnemy.profilingData.tankUseHits[weaponIndex];
        if (!tankUseHits) return;
        let highestHits = 0;
        let highestIndex = 0;

        for (let i = 1, len = tankUseHits.length; i < len; i++) {
            const hits = tankUseHits[i];

            if (hits <= 0) {
                tankUseHits[i] = 0;
                continue;
            }

            if (hits > highestHits) {
                highestHits = hits;
                highestIndex = i;
            }
        }

        if (!highestIndex || this.ticksSinceReload(nearestEnemy, weaponIndex) !== highestIndex - 1) return;

        const data = this.attackData;
        data.dt = highestIndex;
        data.enemy = nearestEnemy;
        data.id = weaponIndex;

        this.commit(nearestEnemy, ctx.player);
    }
}