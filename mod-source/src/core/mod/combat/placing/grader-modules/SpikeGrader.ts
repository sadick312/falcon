import CombatUtils from "@combat-utils/CombatUtils";
import GameObject from "@constants/GameObject";
import items from "@constants/items";
import Player from "@constants/Player";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import PlayerStateManager from "@core/logic/players/core/PlayerStateManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import Angle from "@core/mod/combat/placing/Angle";
import Grader from "@core/mod/combat/placing/grader-modules/Grader";
import MovementManager from "@core/mod/defense/defense-modules/MovementManager";
import MovementPhysicsSimulator, { DamageSimAction, KnockbackSimAction, PlacementSimAction, SimulationOptions } from "@core/mod/simulation/MovementPhysicsSimulator";
import type { GameObjectSimulationState } from "@simulation/SimulationStates";
import Menu from "@menu/Menu";
import getDistSq from "@utils/geometry/getDistSq";
import withinDist from "@utils/geometry/withinDist";
import { PLAYER_RADIUS } from "@utils/geometry/placeDistance";
import {
    runSimBatchWasm,
    syncSimWorldToWasm,
    WASM_BATCH_F64_STRIDE,
    WASM_BATCH_I32_STRIDE,
    type WasmBatchAction,
    type WasmBatchPlacementInput
} from "../../../../../wasm/falconWasmCore";

type GraderSimActions = [
    [PlacementSimAction, DamageSimAction, KnockbackSimAction],
    [KnockbackSimAction]
];

export default class SpikeGrader extends Grader {
    private static readonly GOLD_HAMMER_DAMAGE = 7.5 * 3.3 * 10 * 1.1;
    private static readonly CLOSE_DIST_SQ = 150 * 150;
    private static readonly HIT_SCALE_OFFSET = 34.5;

    private readonly projectionBuf = { x: 0, y: 0 };

    private projectionReady = false;
    private hasProjection = false;
    private allowLowDamage?: boolean;
    private isAttackPrimary = false;
    private myPositionalSpot?: number;

    beginBatch() {
        this.projectionReady = false;
        this.allowLowDamage = undefined;

        const player = Client.player;
        this.isAttackPrimary = CombatUtils.isAttackPrimary(player.weapons[0]);
        this.myPositionalSpot = PlayerStateManager.placementMap.get(player.sid);
        this.simulationActions[0][0].placementData.ownerSID = Client.mySID;
    }

    private factorBlockedMovement(spike: Angle, isEnemyInTrap: boolean) {
        if (!this.projectionReady) {
            const dir = MovementManager.getMoveDir(true);
            this.hasProjection = typeof dir === "number";
            if (typeof dir === "number") MovementManager.project(Client.player, dir, false, undefined, this.projectionBuf);
            this.projectionReady = true;
        }
        if (!this.hasProjection) return;
        if (!withinDist(this.projectionBuf, spike, spike.scale + PLAYER_RADIUS)) return;

        spike.grade -= this.spikesNear > 0 && isEnemyInTrap ? 4 : 2.5;
    }

    private readonly simulationActions: GraderSimActions = [
        [{
            type: "place",
            placementData: {
                pos: { x: 0, y: 0 },
                id: 9,
                ownerSID: -9999
            }
        }, {
            dontUse: true,
            type: "damage",
            damage: -1
        }, {
            dontUse: true,
            type: "knockback",
            pos: { x: 0, y: 0 },
            knockPower: 67.69
        }],
        [{
            dontUse: true,
            type: "knockback",
            pos: { x: 0, y: 0 },
            knockPower: 67.69
        }]
    ];

    private readonly simulationOptions = new SimulationOptions();
    private readonly wasmBatchInputs: WasmBatchPlacementInput[] = [];
    private readonly wasmExtraActions: [WasmBatchAction, WasmBatchAction] = [
        { tick: 0, kind: 3, x: 0, y: 0, knockPower: 0, damage: 0 },
        { tick: 0, kind: 1, x: 0, y: 0, knockPower: 0, damage: 0 }
    ];

    private findTrapBySid(sid: number): Readonly<GameObjectSimulationState> | undefined {
        if (sid < 0) return undefined;
        const simObjects = ObjectManager.pool.simObjects;
        let lo = 0;
        let hi = simObjects.length - 1;
        while (lo <= hi) {
            const mid = (lo + hi) >>> 1;
            const cur = simObjects[mid].sid;
            if (cur === sid) return simObjects[mid];
            if (cur < sid) lo = mid + 1;
            else hi = mid - 1;
        }
        return undefined;
    }

    private applyBounceOutcome(
        spike: Angle,
        player: Player,
        enemy: Player,
        isEnemyInTrap: boolean,
        isAttackPrimary: boolean,
        spikesHit: number,
        trapped: boolean,
        pitTrapped: boolean,
        teleported: boolean,
        oneTicked: boolean,
        totalDamage: number,
        trap: Readonly<GameObjectSimulationState> | undefined
    ) {
        if (teleported) {
            spike.dontUse = true;
            return;
        }

        if (pitTrapped || oneTicked) {
            spike.grade += 3;
            spike.kill.add(enemy.sid);
            if (isAttackPrimary && spike.spikeTick) spike.grade += 2.5;
        }

        if (totalDamage > 133) {
            spike.grade += .25;
        }

        if (spikesHit > 1) {
            spike.grade += (spikesHit - 1) * .5;

            if (spikesHit > 2) {
                spike.grade += .5;

                if (isAttackPrimary) {
                    spike.kill.add(enemy.sid);
                    if (spike.spikeTick) spike.grade += 2;
                }
            }
        }

        if (trapped && trap && !isEnemyInTrap) {
            spike.grade += 1.5;

            const simulationObjects = ObjectManager.pool.simObjects;
            const desertTop = Grader.DESERT_TOP;
            const pushDistance = AutoPusher.AUTO_PUSH_DISTANCE;

            for (let i = 0, len = simulationObjects.length; i < len; i++) {
                const obj = simulationObjects[i];
                if (!obj || !obj.active || obj.sid === trap.sid) continue;

                const isCactus = obj.type === 1 && obj.y >= desertTop;
                const hasCombatEffect = !!(obj.dmg || obj.trap);
                if (!hasCombatEffect && !isCactus && !obj.teleport) continue;
                if (!withinDist(trap, obj, pushDistance + obj.scale)) continue;

                const isEnemy = hasCombatEffect && !Client.isTeam(enemy, obj.ownerSID ?? -1);
                const isSpike = isEnemy && obj.dmg;
                const isTrap = isEnemy && obj.trap;

                if ((isTrap || isSpike) && obj.health <= SpikeGrader.GOLD_HAMMER_DAMAGE) continue;

                if (isSpike || isCactus) spike.grade += .5;
                if (isTrap) spike.grade += .25;
                if (obj.teleport) spike.grade -= 1;
            }

            if (!player.trap || (player.trap.active && player.trap.willBreak)) {
                spike.grade += .5;
            } else {
                spike.grade--;
            }
        }

        const isImportant = spike.kill.size > 0 || spike.pitSpike.size > 0;
        if (!isAttackPrimary && !isImportant) {
            spike.spikeTick = false;
            spike.appleInsta = false;
        }
    }

    private runBounceGroup(
        group: readonly Angle[],
        count: number,
        isSpikeTick: boolean,
        preplace: boolean,
        player: Player,
        enemy: Player,
        isEnemyInTrap: boolean
    ) {
        if (count === 0) return;

        const isAttackPrimary = this.isAttackPrimary;
        const pool = ObjectManager.pool;
        if (count >= 4 && syncSimWorldToWasm(pool.simObjects, pool.simVersion)) {
            const inputs = this.wasmBatchInputs;
            const ownerSid = Client.mySID;
            for (let i = 0; i < count; i++) {
                const spike = group[i];
                const item = items.list[spike.id];
                let slot = inputs[i];
                if (!slot) {
                    slot = { x: 0, y: 0, scale: 0, dmg: 0, ownerSID: ownerSid, type: -1, flags: 1 };
                    inputs[i] = slot;
                }
                slot.x = spike.x;
                slot.y = spike.y;
                slot.scale = item.scale * (item.colDiv ?? 1);
                slot.dmg = item.dmg ?? 0;
                slot.ownerSID = ownerSid;
                slot.type = item.type ?? -1;
                slot.flags =
                    1 |
                    (item.ignoreCollision ? 2 : 0) |
                    (item.trap ? 4 : 0) |
                    (item.teleport ? 8 : 0);
            }

            let extraActionCount = 0;
            if (isSpikeTick) {
                const enemyPositionalSpot = PlayerStateManager.placementMap.get(enemy.sid);
                const primary = PlayerCombatManager.fetch(player, 0);
                const dmgAction = this.wasmExtraActions[0];
                dmgAction.tick = 0;
                dmgAction.kind = 3;
                dmgAction.damage = AttackManager.getBullHitDamage(primary.dmg);

                const kbAction = this.wasmExtraActions[1];
                kbAction.tick = PlayerStateManager.updatesBefore(this.myPositionalSpot, enemyPositionalSpot) ? 0 : 1;
                kbAction.kind = 1;
                kbAction.x = player.real_position.x;
                kbAction.y = player.real_position.y;
                kbAction.knockPower = primary.totalKnock;
                kbAction.damage = 0;
                extraActionCount = 2;
            }

            const ignoreObjSid = preplace ? (enemy.trap?.sid ?? -1) : -1;
            const enemyState = enemy.getSimulationState();
            // Same team rule as Client.isTeam (alliance + PlayerManager team fallback).
            const teamSids = MovementPhysicsSimulator.getTeamSidsFor(enemyState);
            const laterPlayers = MovementPhysicsSimulator.getLaterPlayersFor(enemy.sid);
            const res = runSimBatchWasm(
                enemyState,
                enemy.sid === Client.mySID,
                teamSids,
                laterPlayers,
                inputs,
                count,
                isSpikeTick ? 2 : 1,
                this.wasmExtraActions,
                extraActionCount,
                ignoreObjSid,
                0
            );

            if (res) {
                const f64 = res.f64;
                const i32 = res.i32;
                for (let i = 0; i < count; i++) {
                    const fi = i * WASM_BATCH_F64_STRIDE;
                    const ii = i * WASM_BATCH_I32_STRIDE;
                    const trapSid = i32[ii + 5];
                    this.applyBounceOutcome(
                        group[i],
                        player,
                        enemy,
                        isEnemyInTrap,
                        isAttackPrimary,
                        i32[ii],
                        i32[ii + 1] !== 0,
                        i32[ii + 2] !== 0,
                        i32[ii + 3] !== 0,
                        i32[ii + 4] !== 0,
                        f64[fi],
                        trapSid >= 0 ? this.findTrapBySid(trapSid) : undefined
                    );
                }
                return;
            }
        }

        for (let i = 0; i < count; i++) {
            this.factorSpikeBounce(group[i], player, enemy, isEnemyInTrap);
        }
    }

    private factorSpikeBounce(spike: Angle, player: Player, enemy: Player, isEnemyInTrap: boolean) {
        const actions = this.simulationActions;
        const firstActions = actions[0];
        const placementAction = firstActions[0];
        const damageAction = firstActions[1];
        const sameTickKbAction = firstActions[2];
        const nextTickKbAction = actions[1][0];

        placementAction.placementData.pos.x = spike.x;
        placementAction.placementData.pos.y = spike.y;
        placementAction.placementData.id = spike.id;

        const isAttackPrimary = this.isAttackPrimary;

        if (spike.spikeTick) {
            const enemyPositionalSpot = PlayerStateManager.placementMap.get(enemy.sid);
            const primary = PlayerCombatManager.fetch(player, 0);
            damageAction.dontUse = false;
            damageAction.damage = AttackManager.getBullHitDamage(primary.dmg);

            if (PlayerStateManager.updatesBefore(this.myPositionalSpot, enemyPositionalSpot)) {
                sameTickKbAction.dontUse = false;
                nextTickKbAction.dontUse = true;
            } else {
                sameTickKbAction.dontUse = true;
                nextTickKbAction.dontUse = false;
            }

            sameTickKbAction.pos = player.real_position;
            nextTickKbAction.pos = player.real_position;
            sameTickKbAction.knockPower = primary.totalKnock;
            nextTickKbAction.knockPower = primary.totalKnock;
        } else {
            damageAction.dontUse = true;
            sameTickKbAction.dontUse = true;
            nextTickKbAction.dontUse = true;
        }

        this.simulationOptions.ignoreObject(spike.preplace ? enemy.trap?.sid ?? -1 : -1);

        const simResult = MovementPhysicsSimulator.simulate(
            enemy.getSimulationState(),
            actions,
            spike.spikeTick ? 2 : 1,
            this.simulationOptions
        );

        this.applyBounceOutcome(
            spike,
            player,
            enemy,
            isEnemyInTrap,
            isAttackPrimary,
            simResult.spikesHit,
            simResult.trapped,
            simResult.pitTrapped,
            simResult.teleported,
            simResult.oneTicked,
            simResult.totalDamage,
            simResult.trap
        );
    }

    private factorSpikeHit(spike: Angle, enemy: Player, isEnemyInTrap: boolean) {
        const distanceSq = getDistSq(enemy.real_position, spike);

        if (this.canAbuse) {
            const placeReach = enemy.placePotential.range + spike.scale;
            if (distanceSq <= placeReach * placeReach) {
                spike.grade++;
            }
        }

        if (isEnemyInTrap && distanceSq <= SpikeGrader.CLOSE_DIST_SQ) {
            spike.grade += .5;
        }

        const hitScale = spike.scale + SpikeGrader.HIT_SCALE_OFFSET;
        if (distanceSq >= hitScale * hitScale) return;
        if (enemy.clowned) spike.grade += .25;

        if (isEnemyInTrap) {
            spike.pitSpike.add(enemy.sid);
            spike.grade += 2;
            spike.appleInsta = false;
            spike.spikeTick = false;
            return;
        }

        if ((spike.replace || spike.preplace) && enemy.trap) {
            this.allowLowDamage ??= !!Menu.getValue("appleAllowsLowDamagePri");
            AttackManager.spikeTicker.process(spike, enemy, this.allowLowDamage);
            AttackManager.appleInstakiller.process(spike, enemy, this.allowLowDamage);
        }

        this.factorSpikeBounce(spike, Client.player, enemy, isEnemyInTrap);
    }

    private factorNearTrap(spike: Angle, enemySid: number, trap: GameObject | undefined) {
        if (!trap?.active || trap.isGhost || spike.preplace) return;

        const distanceSq = getDistSq(trap, spike);
        const radius = 85 + spike.scale;
        if (distanceSq > radius * radius) return;

        const preferredRadius = AutoPusher.AUTO_PUSH_DISTANCE + spike.scale;
        const spikesNear = this.spikesNear;
        if (!spikesNear) spike.spikePush.add(enemySid);

        spike.grade += !spikesNear ? .5 : .25;
        if (distanceSq <= preferredRadius * preferredRadius) {
            spike.grade += spikesNear ? 1.5 : .75;
        }
    }

    grade(spike: Angle, enemy: Player) {
        this.countNearby(enemy);
        const isEnemyInTrap = this.isEnemyInTrap(enemy, spike.preplace);
        this.factorBlockedMovement(spike, isEnemyInTrap);

        const trapsNear = this.trapsNear;
        if (trapsNear) spike.grade += .5;
        spike.grade += trapsNear;

        if (!spike.preplace) spike.grade += this.directionScore(spike, enemy);

        this.factorNearTrap(spike, enemy.sid, enemy.trap);
        if (!enemy.trap) this.factorNearTrap(spike, enemy.sid, enemy.potentialTrap);
        this.factorSpikeHit(spike, enemy, isEnemyInTrap);
    }

    private readonly normalBatchesByEnemy: Angle[][] = [];
    private readonly tickBatchesByEnemy: Angle[][] = [];
    private readonly normalBatchCounts: number[] = [];
    private readonly tickBatchCounts: number[] = [];
    private readonly enemyInTrapFlags: boolean[] = [];

    gradeBatch(
        angles: readonly Angle[],
        startIdx: number,
        endIdx: number,
        nearby: Player[],
        preplace: boolean,
        obj: GameObject | undefined
    ) {
        if (startIdx >= endIdx) return;

        const enemyLen = nearby.length;
        if (enemyLen === 0) {
            for (let i = startIdx; i < endIdx; i++) {
                this.prepare(angles[i], nearby, preplace, obj);
            }
            return;
        }

        const isPreplace = angles[startIdx].preplace;
        for (let e = 0; e < enemyLen; e++) {
            if (!this.normalBatchesByEnemy[e]) this.normalBatchesByEnemy[e] = [];
            if (!this.tickBatchesByEnemy[e]) this.tickBatchesByEnemy[e] = [];
            this.normalBatchCounts[e] = 0;
            this.tickBatchCounts[e] = 0;
            this.enemyInTrapFlags[e] = this.isEnemyInTrap(nearby[e], isPreplace);
        }

        const player = Client.player;

        for (let i = startIdx; i < endIdx; i++) {
            const spike = angles[i];
            this.prepare(spike, nearby, preplace, obj);
            if (spike.dontUse) continue;

            for (let e = 0; e < enemyLen; e++) {
                const enemy = nearby[e];
                this.countNearby(enemy);
                const isEnemyInTrap = this.enemyInTrapFlags[e];
                const trapsNear = this.trapsNear;

                this.factorBlockedMovement(spike, isEnemyInTrap);
                if (trapsNear) spike.grade += .5;
                spike.grade += trapsNear;

                if (!spike.preplace) spike.grade += this.directionScore(spike, enemy);

                this.factorNearTrap(spike, enemy.sid, enemy.trap);
                if (!enemy.trap) this.factorNearTrap(spike, enemy.sid, enemy.potentialTrap);

                const distanceSq = getDistSq(enemy.real_position, spike);
                if (this.canAbuse) {
                    const placeReach = enemy.placePotential.range + spike.scale;
                    if (distanceSq <= placeReach * placeReach) {
                        spike.grade++;
                    }
                }
                if (isEnemyInTrap && distanceSq <= SpikeGrader.CLOSE_DIST_SQ) {
                    spike.grade += .5;
                }

                const hitScale = spike.scale + SpikeGrader.HIT_SCALE_OFFSET;
                if (distanceSq >= hitScale * hitScale) continue;
                if (enemy.clowned) spike.grade += .25;

                if (isEnemyInTrap) {
                    spike.pitSpike.add(enemy.sid);
                    spike.grade += 2;
                    spike.appleInsta = false;
                    spike.spikeTick = false;
                    continue;
                }

                if ((spike.replace || spike.preplace) && enemy.trap) {
                    this.allowLowDamage ??= !!Menu.getValue("appleAllowsLowDamagePri");
                    AttackManager.spikeTicker.process(spike, enemy, this.allowLowDamage);
                    AttackManager.appleInstakiller.process(spike, enemy, this.allowLowDamage);
                }

                if (spike.spikeTick) {
                    const batch = this.tickBatchesByEnemy[e];
                    batch[this.tickBatchCounts[e]++] = spike;
                } else {
                    const batch = this.normalBatchesByEnemy[e];
                    batch[this.normalBatchCounts[e]++] = spike;
                }
            }
        }

        for (let e = 0; e < enemyLen; e++) {
            const enemy = nearby[e];
            const isEnemyInTrap = this.enemyInTrapFlags[e];
            const normalCount = this.normalBatchCounts[e];
            const tickCount = this.tickBatchCounts[e];

            if (normalCount > 0) {
                this.runBounceGroup(this.normalBatchesByEnemy[e], normalCount, false, isPreplace, player, enemy, isEnemyInTrap);
            }
            if (tickCount > 0) {
                this.runBounceGroup(this.tickBatchesByEnemy[e], tickCount, true, isPreplace, player, enemy, isEnemyInTrap);
            }
        }
    }
}
