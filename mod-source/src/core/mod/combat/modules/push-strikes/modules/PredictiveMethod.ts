import Player from "@entities/Player";
import { STORE_HAT_MAP } from "@constants/store";
import { slot } from "@constants/weaponCaps";
import Client from "@core/Client";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import PushSpikeMethod, { PushStrikeContext } from "@core/mod/combat/modules/push-strikes/utils/PushStrikeMethod";
import GameEventTracker from "@core/mod/utils/GameEventTracker";
import { tickState } from "@core/TickState";
import PacketMap from "@root/utils/socket/PacketMap";
import withinDist from "@utils/geometry/withinDist";
import { BULL_DAMAGE_MULT } from "@constants/world";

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
    }

    private commit() {
        const attackAction = this.attackAction;
        AttackManager.prepareBullHitSequence(attackAction.sequence, "predictiveSpikeStrikes");
        AttackManager.addAttackQueue(attackAction);
    }

    update() {
        if (this.hasAttacked) {
            this.hasAttacked = false;

            if (this.attackData.enemy) {
                const enemy = this.attackData.enemy;
                const hits = enemy.profilingData.tankUseHits[this.attackData.id];
                const dt = this.attackData.dt;
                if (hits) hits[dt] = (hits[dt] ?? NaN) + (enemy.visible ? -1 : 1);
            }

            this.attackData.dt = 0;
            this.attackData.enemy = undefined;
        }

        const nearestEnemy = tickState.enemyData.nearest;
        const spike = AutoPusher.theSpike;
        const player = Client.player;

        if (!spike) return;
        if (!nearestEnemy) return;

        const enemyPos = nearestEnemy.real_position;
        const scale = 35.8 + spike.scale;

        const willHitSpike = withinDist(nearestEnemy.next_position, spike, scale - 0.8);
        const isHittingSpike = withinDist(enemyPos, spike, scale);
        if (!willHitSpike && !isHittingSpike) return;

        const myPrimary = PlayerCombatManager.fetch(player, 0);
        if (myPrimary.reload !== 1 || myPrimary.dmg * BULL_DAMAGE_MULT + spike.dmg < 100) return;

        if (
            nearestEnemy.skinIndex === STORE_HAT_MAP.TANK_GEAR &&
            GameEventTracker.confirm(nearestEnemy.sid, PacketMap.SERVER_TO_CLIENT.GATHER_ANIMATION)
        ) {
            const tickSinceReloaded =
                slot(nearestEnemy.weaponIndex) === 0
                    ? nearestEnemy.weaponData.lastTickSincePrimaryReloaded
                    : nearestEnemy.weaponData.lastTickSinceSecondaryReloaded;
            const dt = tickState.tick - tickSinceReloaded;
            const hits = nearestEnemy.profilingData.tankUseHits[nearestEnemy.weaponIndex];
            // One slot per tick since reload (9). Later ticks used to grow the list with NaN entries.
            if (hits && dt >= 0 && dt < hits.length) hits[dt] = (hits[dt] ?? NaN) + 1;
        }

        GameEventTracker.track(nearestEnemy.sid, PacketMap.SERVER_TO_CLIENT.GATHER_ANIMATION);
    }

    execute(ctx: PushStrikeContext) {
        const { nearestEnemy, primary, spike, scale } = ctx;

        const enemyPos = nearestEnemy.real_position;
        const willHitSpike = withinDist(nearestEnemy.next_position, spike, scale - 0.8);
        const isHittingSpike = withinDist(enemyPos, spike, scale);

        if (!willHitSpike && !isHittingSpike) return;
        if (primary.reload !== 1) return;

        const tankUseHits = nearestEnemy.profilingData.tankUseHits[nearestEnemy.weaponIndex];
        if (!tankUseHits) return;
        let highestHits = -Infinity;
        let highestIndex = -Infinity;

        for (let i = 0; i < tankUseHits.length; i++) {
            const hits = tankUseHits[i] ?? NaN;
            if (hits <= 0) {
                tankUseHits[i] = 0;
                continue;
            }

            if (highestHits < hits) {
                highestHits = hits;
                highestIndex = i;
            }
        }

        if (!isFinite(highestIndex)) return;

        const tickSinceReloaded =
            slot(nearestEnemy.weaponIndex) === 0
                ? nearestEnemy.weaponData.lastTickSincePrimaryReloaded
                : nearestEnemy.weaponData.lastTickSinceSecondaryReloaded;
        const dt = tickState.tick - tickSinceReloaded;
        if (dt !== highestIndex - 1) return;

        this.attackData.dt = highestIndex;
        this.attackData.enemy = nearestEnemy;
        this.attackData.id = nearestEnemy.weaponIndex;
        this.hasAttacked = true;

        this.commit();
    }
}
