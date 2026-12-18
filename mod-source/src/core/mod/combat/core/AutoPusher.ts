import GameObject from "@constants/GameObject";
import Player from "@constants/Player";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import Vec2 from "@mod-types/geometry/Vec2";
import { Point } from "@mod-types/index";
import { Input } from "@ui/Hook";
import getDir from "@utils/angle/getDir";
import getDist from "@utils/geometry/getDist";
import getDistSq from "@utils/geometry/getDistSq";
import withinDist from "@utils/geometry/withinDist";
import lineInCircle from "@utils/geometry/lineInCircle";
import { PLAYER_RADIUS } from "@utils/geometry/placeDistance";
import hurtsMe from "@core/mod/defense/utils/hurtsMe";
import Pathfinder from "../../../../services/pathfinding/Pathfinder";
import { computePushVectorWasm } from "../../../../wasm/falconWasmCore";

export default class AutoPusher {
    static moveDir: number | null = 0;
    static autoPushing = false;
    static theSpike: GameObject | undefined;
    static targetEnemy: Player | undefined;
    static readonly ringTraps: GameObject[] = [];
    static ringHoldActive = false;
    static ringChainTrap: GameObject | undefined;

    static readonly AUTO_PUSH_DISTANCE = 70;

    static visuals = {
        target: { x: 0, y: 0 }
    };

    private static readonly VECTOR_POWER = 170;
    private static readonly DISTANCE_TO_MAINTAIN = 70;
    private static readonly RING_SCAN_RADIUS = 175;
    private static readonly RING_SCAN_RADIUS_SQ = AutoPusher.RING_SCAN_RADIUS * AutoPusher.RING_SCAN_RADIUS;
    private static readonly PIN_BACKING_RADIUS_SQ = 145 * 145;
    private static readonly GAP_PENALTY_WEIGHT = 45;
    private static readonly RING_ORBIT_RADIUS = 96;
    /** A new trapped enemy must be this much closer than the current target before we switch. */
    private static readonly TARGET_SWITCH_MARGIN = 60;
    /** Alignment bonus for the orbit side picked last tick, so near-equal sides do not flip every tick. */
    private static readonly ORBIT_SIDE_HYSTERESIS = 0.25;
    /** Orbit points inside a spike that hurts us lose this much alignment (alignment is in [-1, 1]). */
    private static readonly ORBIT_HAZARD_PENALTY = 2;
    /** How far ahead the next step is checked against spikes that hurt us (about one tick at full speed). */
    private static readonly STEER_LOOKAHEAD = 40;
    private static readonly STEER_OFFSETS = [0.4, 0.8, 1.2];
    private static readonly PATH_GOAL_TOLERANCE = 35;
    /** Far goals need less precision: the path only has to bring us into direct-push range. */
    private static readonly PATH_GOAL_TOLERANCE_RATIO = 0.3;
    /** After an empty A* answer, wait this many ticks before asking again. */
    private static readonly PATH_RETRY_TICKS = 3;
    /** Walk straight at the goal for at most this many ticks while the first path is computed. */
    private static readonly PATH_PENDING_FALLBACK_TICKS = 3;
    private static readonly STUCK_TICKS = 4;
    private static readonly STUCK_MOVE_SQ = 2 * 2;

    private static readonly pushVectorBuf = new Vec2(0, 0);
    private static readonly enemyToCenterBuf = new Vec2(0, 0);
    private static readonly spikeDirBuf = new Vec2(0, 0);
    private static readonly moveTargetBuf: Point = { x: 0, y: 0 };
    private static readonly ringAnglesBuf = new Float64Array(16);
    private static readonly localSpikesBuf: GameObject[] = [];
    private static readonly steerEndBuf: Point = { x: 0, y: 0 };
    private static readonly lastPathPos: Point = { x: NaN, y: NaN };
    /** -1 or 1 once refineTarget picked a side around the enemy; 0 until then. Kept until the target changes. */
    private static orbitSide = 0;
    private static pathIndex = 0;
    private static pathRetryTick = -Infinity;
    private static pendingSinceTick = 0;
    private static stuckTicks = 0;
    /** Route the push-vector weighting loop through Rust/WASM. */
    static useWasm = true;
    /** Below this many local spikes the JS loop is as fast as the WASM call (see tests/autopush-wasm.mjs --bench). */
    static WASM_MIN_SPIKES = 16;

    private static commit(playerPos: Point, target: Point) {
        this.moveDir = getDir(target, playerPos);
    }

    private static commitDir(dir: number | null) {
        this.moveDir = dir;
    }

    /** commit(), but the step is turned away from spikes that would hurt us; null when every turn would. */
    private static commitSafe(playerPos: Point, target: Point) {
        this.moveDir = this.steerAwayFromHazards(playerPos, getDir(target, playerPos));
    }

    private static steerAwayFromHazards(playerPos: Point, dir: number): number | null {
        const spikes = ObjectManager.pool.allSpikes;
        if (!spikes.length || !this.stepHitsHazard(playerPos, dir, spikes)) return dir;

        // Try the remembered orbit side first so the turn does not alternate left/right between ticks.
        const side = this.orbitSide || 1;
        const offsets = this.STEER_OFFSETS;
        for (let i = 0; i < offsets.length; i++) {
            const first = dir + offsets[i] * side;
            if (!this.stepHitsHazard(playerPos, first, spikes)) return first;
            const second = dir - offsets[i] * side;
            if (!this.stepHitsHazard(playerPos, second, spikes)) return second;
        }
        return null;
    }

    private static stepHitsHazard(playerPos: Point, dir: number, spikes: readonly GameObject[]): boolean {
        const cos = Math.cos(dir);
        const sin = Math.sin(dir);
        const lookahead = this.STEER_LOOKAHEAD;
        const end = this.steerEndBuf;
        end.x = playerPos.x + cos * lookahead;
        end.y = playerPos.y + sin * lookahead;

        for (let i = 0, len = spikes.length; i < len; i++) {
            const spike = spikes[i];
            if (!spike.active || spike.isGhost) continue;
            const reach = PLAYER_RADIUS + spike.getScale();
            const dx = spike.x - playerPos.x;
            const dy = spike.y - playerPos.y;
            const near = lookahead + reach;
            if (dx * dx + dy * dy > near * near) continue;
            // Moving sideways or away never brings us deeper into it (also lets us leave one we already touch).
            if (dx * cos + dy * sin <= 0) continue;
            if (hurtsMe(spike) && lineInCircle(playerPos, end, spike, reach)) return true;
        }
        return false;
    }

    private static hazardAt(x: number, y: number): boolean {
        const spikes = ObjectManager.pool.allSpikes;
        for (let i = 0, len = spikes.length; i < len; i++) {
            const spike = spikes[i];
            if (!spike.active || spike.isGhost) continue;
            const reach = PLAYER_RADIUS + spike.getScale();
            const dx = spike.x - x;
            const dy = spike.y - y;
            if (dx * dx + dy * dy <= reach * reach && hurtsMe(spike)) return true;
        }
        return false;
    }

    private static resetState() {
        if (!this.autoPushing) {
            if (!this.findingPath && this.currentPath.length) this.currentPath.length = 0;
            this.stopTicks = 0;
        }

        this.findingPath = false;
        this.moveDir = null;
        this.theSpike = undefined;
        this.targetEnemy = undefined;
        this.ringTraps.length = 0;
        this.ringHoldActive = false;
        this.ringChainTrap = undefined;
        this.autoPushing = false;
    }

    private static hasNearbySpike(enemy: Player, enemyTrap: GameObject): boolean {
        const allSpikes = ObjectManager.pool.allSpikes;
        for (let i = 0, len = allSpikes.length; i < len; i++) {
            const spike = allSpikes[i];
            if (!spike.active || spike.isGhost) continue;
            const radius = this.AUTO_PUSH_DISTANCE + spike.getScale();
            if (getDistSq(enemyTrap, spike) <= radius * radius && !Client.isTeam(enemy, spike.ownerSID ?? -1)) return true;
        }
        return false;
    }

    private static shouldExecute(previousEnemy?: Player) {
        if (!Menu.getValue("autoPush")) return null;
        if (Input.keys["ShiftLeft"]) return null;

        const nearestEnemy = ModManager.enemyData.nearest;
        const playerPos = Client.player.real_position;
        const range = Number(Menu.getValue("autoPushRange"));
        if (!Number.isFinite(range) || range < 0) return null;

        if (nearestEnemy?.trap?.active && !nearestEnemy.trap.isGhost) {
            if ((this.currentPath.length && nearestEnemy === previousEnemy && nearestEnemy.trap === this.pathTrap) || withinDist(nearestEnemy.real_position, playerPos, range)) {
                return this.stickyTarget(nearestEnemy, previousEnemy, playerPos, range);
            }
        }

        if (!Menu.getValue("multiTrapRingPush") || !Menu.getValue("multiTrapRingMultiTarget")) {
            return null;
        }

        const enemies = ModManager.enemyData.all;
        const rangeSq = range * range;
        let bestEnemy: Player | null = null;
        let bestHasSpike = false;
        let bestDistSq = Infinity;

        for (let i = 0, len = enemies.length; i < len; i++) {
            const enemy = enemies[i];
            const trap = enemy?.trap;
            if (!trap?.active || trap.isGhost) continue;

            const distSq = getDistSq(enemy.real_position, playerPos);
            if (distSq > rangeSq) continue;
            if (bestHasSpike && distSq >= bestDistSq) continue;

            const hasSpike = this.hasNearbySpike(enemy, trap);
            if (hasSpike && !bestHasSpike) {
                bestHasSpike = true;
                bestDistSq = distSq;
                bestEnemy = enemy;
            } else if (hasSpike === bestHasSpike && distSq < bestDistSq) {
                bestDistSq = distSq;
                bestEnemy = enemy;
            }
        }

        return this.stickyTarget(bestEnemy, previousEnemy, playerPos, range);
    }

    // Two trapped enemies at about the same distance swap "nearest" every few ticks; each swap reset the
    // path and the orbit side. Keep the current target unless the new one is clearly better.
    private static stickyTarget(choice: Player | null, previous: Player | undefined, playerPos: Point, range: number): Player | null {
        if (!choice?.trap || !previous || previous === choice) return choice;
        const trap = previous.trap;
        if (!trap?.active || trap.isGhost || !ModManager.enemyData.all.includes(previous)) return choice;
        const previousDist = getDist(previous.real_position, playerPos);
        if (previousDist > range) return choice;
        if (this.hasNearbySpike(choice, choice.trap) && !this.hasNearbySpike(previous, trap)) return choice;
        return previousDist <= getDist(choice.real_position, playerPos) + this.TARGET_SWITCH_MARGIN ? previous : choice;
    }

    private static collectRingTraps(enemyPos: Point, enemy: Player) {
        const ringTraps = this.ringTraps;
        let count = 0;

        const allTraps = ObjectManager.pool.allTraps;
        for (let i = 0, len = allTraps.length; i < len; i++) {
            const trap = allTraps[i];
            if (!trap.active || trap.isGhost) continue;
            if (getDistSq(enemyPos, trap) <= this.RING_SCAN_RADIUS_SQ && !Client.isTeam(enemy, trap.ownerSID ?? -1)) {
                ringTraps[count++] = trap;
            }
        }
        if (ringTraps.length > count) ringTraps.length = count;
    }

    private static findChainTrap(enemyPos: Point, enemyTrap: GameObject): GameObject | undefined {
        if (!enemyTrap.willBreak) return undefined;

        const ringTraps = this.ringTraps;
        let bestTrap: GameObject | undefined;
        let bestDistSq = Infinity;

        for (let i = 0, len = ringTraps.length; i < len; i++) {
            const trap = ringTraps[i];
            if (trap === enemyTrap || trap.willBreak || !trap.active || trap.isGhost) continue;
            const distSq = getDistSq(enemyPos, trap);
            if (distSq < bestDistSq) {
                bestDistSq = distSq;
                bestTrap = trap;
            }
        }

        return bestTrap;
    }

    private static spikeNearRing(spike: GameObject, enemyTrap: GameObject, ringMode: boolean): number {
        const radius = this.AUTO_PUSH_DISTANCE + spike.getScale();
        const radiusSq = radius * radius;
        let minDistSq = getDistSq(enemyTrap, spike);

        if (ringMode && this.ringTraps.length > 1) {
            const ringTraps = this.ringTraps;
            for (let i = 0, len = ringTraps.length; i < len; i++) {
                const trap = ringTraps[i];
                if (trap === enemyTrap) continue;
                const dSq = getDistSq(trap, spike);
                if (dSq < minDistSq) minDistSq = dSq;
            }
        }

        return minDistSq <= radiusSq ? minDistSq : -1;
    }

    private static hasPinBacking(spike: GameObject, localSpikes: GameObject[]): boolean {
        for (let i = 0, len = localSpikes.length; i < len; i++) {
            const other = localSpikes[i];
            if (other === spike) continue;
            if (getDistSq(spike, other) <= this.PIN_BACKING_RADIUS_SQ) return true;
        }

        const ringTraps = this.ringTraps;
        for (let i = 0, len = ringTraps.length; i < len; i++) {
            const trap = ringTraps[i];
            if (trap.willBreak) continue;
            if (getDistSq(spike, trap) <= this.PIN_BACKING_RADIUS_SQ) return true;
        }

        return false;
    }

    private static isSupportedByRing(enemyPos: Point, dirX: number, dirY: number, enemyTrap: GameObject): boolean {
        const ringTraps = this.ringTraps;
        if (ringTraps.length < 2) return true;

        for (let i = 0, len = ringTraps.length; i < len; i++) {
            const trap = ringTraps[i];
            if (trap === enemyTrap || trap.willBreak) continue;
            const tdx = trap.x - enemyPos.x;
            const tdy = trap.y - enemyPos.y;
            const tMagSq = tdx * tdx + tdy * tdy;
            if (tMagSq <= 1e-6) continue;
            const dot = tdx * dirX + tdy * dirY;
            if (dot >= 0 || dot * dot < 0.04 * tMagSq) return true;
        }

        return false;
    }

    private static calculatePushVector(playerPos: Point, enemyPos: Point, enemyTrap: GameObject, nearestEnemy: Player, ringMode: boolean) {
        const allSpikes = ObjectManager.pool.allSpikes;
        if (!allSpikes.length) return null;

        let closestDistance = Infinity;
        let target: GameObject | undefined;
        // Pre-filter active hostile spikes within generous local radius once (avoids O(S^2) in hasPinBacking).
        const localRadius = this.RING_SCAN_RADIUS + this.VECTOR_POWER + 200;
        const localRadiusSq = localRadius * localRadius;
        const localSpikes = this.localSpikesBuf;
        let localCount = 0;
        let targetLocal = -1;

        for (let i = 0, len = allSpikes.length; i < len; i++) {
            const gameObject = allSpikes[i];
            if (!gameObject.active || gameObject.isGhost) continue;
            const distanceSq = getDistSq(enemyPos, gameObject);
            const isLocal = distanceSq <= localRadiusSq;
            if (!isLocal && distanceSq >= closestDistance) continue;
            if (Client.isTeam(nearestEnemy, gameObject.ownerSID ?? -1)) continue;

            if (isLocal) localSpikes[localCount++] = gameObject;
            if (distanceSq < closestDistance) {
                closestDistance = distanceSq;
                target = gameObject;
                targetLocal = isLocal ? localCount - 1 : -1;
            }
        }
        if (localSpikes.length > localCount) localSpikes.length = localCount;

        if (!target) return null;

        const directDir = getDir(enemyPos, playerPos);
        const pushVector = this.pushVectorBuf;
        pushVector.copy(Math.cos(directDir), Math.sin(directDir));

        if (this.useWasm && localCount >= this.WASM_MIN_SPIKES) {
            const out = computePushVectorWasm(
                localSpikes, localCount, target, targetLocal,
                this.ringTraps, this.ringTraps.indexOf(enemyTrap),
                enemyPos.x, enemyPos.y, enemyTrap.x, enemyTrap.y,
                pushVector.x, pushVector.y, ringMode
            );
            if (out) {
                pushVector.copy(out[0], out[1]);
                const slot = out[2];
                const spike = slot < 0 ? undefined : slot === localCount ? target : localSpikes[slot];
                if (!spike || pushVector.magSq() < 5 * 5) return null;
                return spike;
            }
        }

        const enemyToCenterVector = this.enemyToCenterBuf;
        enemyToCenterVector.copy(enemyTrap.x - enemyPos.x, enemyTrap.y - enemyPos.y);
        const spikeDirVec = this.spikeDirBuf;
        let maxWeight = -Infinity;
        let closestSpike: GameObject | undefined;

        for (let i = 0, len = localCount + 1; i < len; i++) {
            // closestTarget should always be processed first
            const gameObject: GameObject = (i === 0 ? target : localSpikes[i - 1]);
            if (i > 0 && target === gameObject) continue;

            const distSq = this.spikeNearRing(gameObject, enemyTrap, ringMode);
            if (distSq < 0) continue;

            const sdx = gameObject.x - enemyPos.x;
            const sdy = gameObject.y - enemyPos.y;
            const sMag = Math.sqrt(sdx * sdx + sdy * sdy);
            if (sMag > 0) spikeDirVec.copy(sdx / sMag, sdy / sMag);
            else spikeDirVec.copy(1, 0);
            const alignment = spikeDirVec.dot(pushVector);

            if (alignment > -0.1 || !closestSpike) {
                const distance = Math.sqrt(distSq);
                let weight = this.VECTOR_POWER - distance + gameObject.scale;

                if (ringMode) {
                    if (this.hasPinBacking(gameObject, localSpikes)) weight += 28;
                    if (!this.isSupportedByRing(enemyPos, spikeDirVec.x, spikeDirVec.y, enemyTrap)) {
                        weight -= this.GAP_PENALTY_WEIGHT;
                    }
                    if (weight < 10) weight = 10;
                }

                if (weight > maxWeight) {
                    maxWeight = weight;
                    closestSpike = gameObject;
                }

                pushVector.add(
                    spikeDirVec.x * weight,
                    spikeDirVec.y * weight
                );
            }

            const trapAlign = pushVector.dot(enemyToCenterVector);
            if (trapAlign > 0) {
                pushVector.add(enemyToCenterVector.x * 2, enemyToCenterVector.y * 2);
            }
        }

        const minPushMagSq = 5 * 5;
        if (!closestSpike || pushVector.magSq() < minPushMagSq) return null;

        return closestSpike;
    }

    private static calculateRingHoldTarget(enemyPos: Point, enemyTrap: GameObject, enemy: Player): Point {
        const ringTraps = this.ringTraps;
        const angles = this.ringAnglesBuf;
        let angleCount = 0;

        for (let i = 0, len = ringTraps.length; i < len && angleCount < angles.length; i++) {
            const trap = ringTraps[i];
            if (trap === enemyTrap || trap.willBreak) continue;
            angles[angleCount++] = getDir(trap, enemyPos);
        }

        let targetAngle: number;
        if (angleCount === 0) {
            targetAngle = enemy.dir;
        } else if (angleCount === 1) {
            targetAngle = angles[0] + Math.PI;
        } else {
            // Sort small array in-place and find the midpoint of the largest angular gap.
            for (let i = 1; i < angleCount; i++) {
                const v = angles[i];
                let j = i - 1;
                while (j >= 0 && angles[j] > v) {
                    angles[j + 1] = angles[j];
                    j--;
                }
                angles[j + 1] = v;
            }

            let bestGap = -1;
            let bestMid = enemy.dir;
            for (let i = 0; i < angleCount; i++) {
                const a0 = angles[i];
                const a1 = i + 1 < angleCount ? angles[i + 1] : angles[0] + Math.PI * 2;
                const gap = a1 - a0;
                if (gap > bestGap) {
                    bestGap = gap;
                    bestMid = a0 + gap * 0.5;
                }
            }
            targetAngle = bestMid;
        }

        this.moveTargetBuf.x = enemyPos.x + Math.cos(targetAngle) * this.RING_ORBIT_RADIUS;
        this.moveTargetBuf.y = enemyPos.y + Math.sin(targetAngle) * this.RING_ORBIT_RADIUS;
        return this.moveTargetBuf;
    }

    private static calculateMoveTarget(enemyPos: Point, pushVector: Vec2, closestSpike: GameObject) {
        const totalScale = PLAYER_RADIUS + closestSpike.scale;
        const distanceFromSpike = getDist(closestSpike, enemyPos) - totalScale;

        const pushMag = Math.sqrt(pushVector.x * pushVector.x + pushVector.y * pushVector.y);
        const pushDirX = pushMag === 0 ? 1 : pushVector.x / pushMag;
        const pushDirY = pushMag === 0 ? 0 : pushVector.y / pushMag;
        const impactDist = Math.max(10, 70 - Math.max(10, distanceFromSpike));

        this.moveTargetBuf.x = enemyPos.x - pushDirX * impactDist;
        this.moveTargetBuf.y = enemyPos.y - pushDirY * impactDist;
        return this.moveTargetBuf;
    }

    private static stopTicks = 0;

    private static shouldStop(playerPos: Point, enemyPos: Point, closestSpike: GameObject, targetEnemy: Player) {
        const enemyNext = targetEnemy.next_position;
        const activityList = ModManager.activityList;

        if (!withinDist(enemyPos, playerPos, 95)) return false;
        const scale = closestSpike.getScale();
        const contact = 35.7 + scale;
        if (withinDist(enemyNext, closestSpike, PLAYER_RADIUS + scale) || getDistSq(closestSpike, enemyPos) <= contact * contact) {
            if (this.stopTicks > 0) {
                const hits = targetEnemy.damages;
                if (!hits.includes(closestSpike.dmg) && !hits.includes(closestSpike.dmg * .75)) return false;
            }

            this.stopTicks++;
            this.commitDir(null);
            activityList.push("autoPushStop");
            return true;
        }

        return false;
    }

    private static refineTarget(playerPos: Point, enemyPos: Point, pushVector: Vec2, target: Point) {
        const pushMag = Math.sqrt(pushVector.x * pushVector.x + pushVector.y * pushVector.y);
        const pushDirX = pushMag === 0 ? 0 : pushVector.x / pushMag;
        const pushDirY = pushMag === 0 ? 0 : pushVector.y / pushMag;

        const mdx = target.x - playerPos.x;
        const mdy = target.y - playerPos.y;
        const mMag = Math.sqrt(mdx * mdx + mdy * mdy);
        const moveDirX = mMag === 0 ? 0 : mdx / mMag;
        const moveDirY = mMag === 0 ? 0 : mdy / mMag;

        const moveAlignment = moveDirX * pushDirX + moveDirY * pushDirY;

        if (moveAlignment < 0) {
            const angleFromEnemyToPlayer = getDir(playerPos, enemyPos);
            const distanceToMaintain = this.DISTANCE_TO_MAINTAIN;
            const origTargetX = target.x;
            const origTargetY = target.y;

            let bestScore = -Infinity;
            let bestSide = 0;

            for (let i = -1; i <= 1; i += 2) {
                const angle = angleFromEnemyToPlayer + Math.PI / 2 * i;
                const tmpX = enemyPos.x + Math.cos(angle) * distanceToMaintain;
                const tmpY = enemyPos.y + Math.sin(angle) * distanceToMaintain;

                const tdx = origTargetX - tmpX;
                const tdy = origTargetY - tmpY;
                const tMag = Math.sqrt(tdx * tdx + tdy * tdy);
                const alignment = tMag === 0 ? 0 : (tdx * pushDirX + tdy * pushDirY) / tMag;
                if (!(alignment > moveAlignment)) continue;

                // Both sides are often within noise of each other when we stand right behind the spike:
                // remember the side we took, and never walk around through a spike that hurts us.
                let score = alignment;
                if (i === this.orbitSide) score += this.ORBIT_SIDE_HYSTERESIS;
                if (this.hazardAt(tmpX, tmpY)) score -= this.ORBIT_HAZARD_PENALTY;

                if (score > bestScore) {
                    target.x = tmpX;
                    target.y = tmpY;
                    bestScore = score;
                    bestSide = i;
                }
            }

            if (bestSide !== 0) this.orbitSide = bestSide;
        }
    }

    static currentPath: Point[] = [];
    private static findingPath = false; // reset every tick by resetState
    private static pathRequestPending = false; // true while a worker request is in flight
    private static generation = 0;

    private static resetPath() {
        this.generation++;
        this.pathRequestPending = false;
        this.leavePathMode();
        this.stopTicks = 0;
        this.pathTrap = undefined;
        this.orbitSide = 0;
        this.pathRetryTick = -Infinity;
    }

    private static leavePathMode() {
        if (this.currentPath.length) this.currentPath.length = 0;
        this.pathIndex = 0;
        this.stuckTicks = 0;
        this.lastPathPos.x = NaN;
    }

    /** Walking a path but not moving for STUCK_TICKS ticks. Pushing a trapped enemy stands still on purpose; that never gets here. */
    private static isStuck(pos: Point): boolean {
        const last = this.lastPathPos;
        const moved = !(getDistSq(pos, last) <= this.STUCK_MOVE_SQ); // NaN (first tick on the path) counts as moved
        last.x = pos.x;
        last.y = pos.y;
        if (moved || Client.player.trap) {
            this.stuckTicks = 0;
            return false;
        }
        return ++this.stuckTicks >= this.STUCK_TICKS;
    }

    static reset() {
        this.resetPath();
        this.resetState();
    }

    private static pathTrap?: GameObject;

    private static async requestPath(start: Point, goal: Point, enemy: Player, trap: GameObject) {
        const generation = this.generation;
        const trapSid = trap.sid, enemySid = enemy.sid;
        const goalX = goal.x, goalY = goal.y;
        this.pathRequestPending = true;
        let path: Point[] | undefined;
        try {
            path = await Pathfinder.find(start, goal);
        } catch {
            path = undefined;
        }
        if (generation !== this.generation) return;
        this.pathRequestPending = false;
        if (!this.findingPath || this.targetEnemy !== enemy || enemy.trap !== trap || !trap.active || trap.isGhost || Input.keys["ShiftLeft"] || !Menu.getValue("autoPush")) return;
        if (trap.sid !== trapSid || enemy.sid !== enemySid) return;
        const end = path?.[path.length - 1];
        if (path && end && (end.x - goalX) ** 2 + (end.y - goalY) ** 2 <= 35 * 35) {
            this.currentPath = path;
            this.pathIndex = 0;
            this.stuckTicks = 0;
        } else {
            // No route (boxed in, goal inside objects, worker timeout): retry later instead of running A* every tick.
            this.pathRetryTick = ModManager.tick + this.PATH_RETRY_TICKS;
        }
    }

    private static pathfind(start: Point, goal: Point, enemy: Player, trap: GameObject) {
        const activityList = ModManager.activityList;
        const tick = ModManager.tick;
        const path = this.currentPath;

        if (path.length && this.isStuck(start)) {
            // Recovery: the route runs through something we cannot pass (a player, an object the grid missed). Re-plan from here.
            this.leavePathMode();
            activityList.push("autoPushStuck");
        }

        // Reuse the current path while its end is still near the goal; the goal drifts a little every tick.
        const tolerance = Math.max(this.PATH_GOAL_TOLERANCE, getDist(start, goal) * this.PATH_GOAL_TOLERANCE_RATIO);
        const fresh = path.length > 0 && withinDist(path[path.length - 1], goal, tolerance);
        if (!fresh && !this.pathRequestPending && tick >= this.pathRetryTick) {
            this.pendingSinceTick = tick;
            void this.requestPath(start, goal, enemy, trap);
        }
        if (this.pathRequestPending) this.findingPath = true;

        if (!path.length) {
            // The first answer normally lands before the next tick: keep heading for the goal meanwhile instead of
            // handing the move back to the keyboard (a one-tick stop). No answer for a while, or no route: hand it back.
            if (!this.pathRequestPending || tick - this.pendingSinceTick > this.PATH_PENDING_FALLBACK_TICKS) return false;
            activityList.push("calculatingPath");
            this.commitSafe(start, goal);
            return true;
        }

        // A stale path is still walked while its replacement is computed. Progress only moves forward,
        // so two nodes at the same distance cannot pull us back and forth.
        let closestNodeIndex = this.pathIndex < path.length ? this.pathIndex : 0;
        let closestDistanceSq = Infinity;
        for (let i = closestNodeIndex, len = path.length; i < len; i++) {
            const distanceSq = getDistSq(start, path[i]);
            if (distanceSq < closestDistanceSq) {
                closestNodeIndex = i;
                closestDistanceSq = distanceSq;
                if (distanceSq === 0) break;
            }
        }
        this.pathIndex = closestNodeIndex;

        // Past the last node: walk to the goal itself, not back onto the node.
        const targetNode = path[closestNodeIndex + 1] ?? goal;

        activityList.push("pathfindingAutoPush");
        this.commit(start, targetNode);
        return true;
    }

    static main() {
        const previousEnemy = this.targetEnemy;
        this.resetState();

        const targetEnemy = this.shouldExecute(previousEnemy);
        if (!targetEnemy?.trap) {
            this.resetPath();
            return;
        }
        if (targetEnemy !== previousEnemy || targetEnemy.trap !== this.pathTrap) {
            this.resetPath();
        }
        this.pathTrap = targetEnemy.trap;
        const activityList = ModManager.activityList;
        const playerPos = Client.player.real_position;
        const enemyPos = targetEnemy.real_position;
        const enemyTrap = targetEnemy.trap;
        const ringMode = !!Menu.getValue("multiTrapRingPush");

        this.targetEnemy = targetEnemy;
        if (ringMode) {
            this.collectRingTraps(enemyPos, targetEnemy);
        }

        // Chain-trap push: when current trap is about to break, drive enemy into the nearest intact ring trap.
        if (ringMode && Menu.getValue("multiTrapRingChain")) {
            const chainTrap = this.findChainTrap(enemyPos, enemyTrap);
            if (chainTrap) {
                this.ringChainTrap = chainTrap;
                const cdx = chainTrap.x - enemyPos.x;
                const cdy = chainTrap.y - enemyPos.y;
                const cMag = Math.sqrt(cdx * cdx + cdy * cdy);
                if (cMag > 1e-3) {
                    const pushVector = this.pushVectorBuf;
                    pushVector.copy((cdx / cMag) * this.VECTOR_POWER, (cdy / cMag) * this.VECTOR_POWER);
                    const target = this.calculateMoveTarget(enemyPos, pushVector, chainTrap);

                    this.visuals.target.x = target.x;
                    this.visuals.target.y = target.y;

                    if (!withinDist(enemyPos, playerPos, 110)) {
                        if (this.pathfind(playerPos, target, targetEnemy, enemyTrap)) {
                            this.autoPushing = true;
                        }
                        return;
                    }

                    this.leavePathMode();
                    this.autoPushing = true;
                    activityList.push("multiTrapRingChain");
                    this.refineTarget(playerPos, enemyPos, pushVector, target);
                    this.commitSafe(playerPos, target);
                    return;
                }
            }
        }

        const closestSpike = this.calculatePushVector(playerPos, enemyPos, enemyTrap, targetEnemy, ringMode);
        if (!closestSpike) {
            // Ring-orbit hold: keep enemy pinned inside the trap ring while positioning to seal remaining gaps.
            if (ringMode && Menu.getValue("multiTrapRingHold")) {
                const target = this.calculateRingHoldTarget(enemyPos, enemyTrap, targetEnemy);
                this.visuals.target.x = target.x;
                this.visuals.target.y = target.y;

                if (!withinDist(enemyPos, playerPos, 110)) {
                    if (this.pathfind(playerPos, target, targetEnemy, enemyTrap)) {
                        this.ringHoldActive = true;
                        this.autoPushing = true;
                    }
                    return;
                }

                this.leavePathMode();
                this.ringHoldActive = true;
                this.autoPushing = true;
                activityList.push("multiTrapRingHold");
                this.commitSafe(playerPos, target);
            }
            return;
        }

        const pushVector = this.pushVectorBuf;
        const target = this.calculateMoveTarget(enemyPos, pushVector, closestSpike);

        this.visuals.target.x = target.x;
        this.visuals.target.y = target.y;

        if (this.shouldStop(playerPos, enemyPos, closestSpike, targetEnemy)) {
            this.theSpike = closestSpike;
            this.autoPushing = true;
            return;
        }

        if (!withinDist(enemyPos, playerPos, 110)) {
            if (this.pathfind(playerPos, target, targetEnemy, enemyTrap)) {
                this.theSpike = closestSpike;
                this.autoPushing = true;
            }

            return;
        }

        this.leavePathMode();
        this.theSpike = closestSpike;
        this.autoPushing = true;

        activityList.push(ringMode ? "multiTrapRingPush" : "autoPush");
        this.refineTarget(playerPos, enemyPos, pushVector, target);
        this.commitSafe(playerPos, target);
    }
}
