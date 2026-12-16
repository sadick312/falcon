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
import { PLAYER_RADIUS } from "@utils/geometry/placeDistance";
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

    private static readonly pushVectorBuf = new Vec2(0, 0);
    private static readonly enemyToCenterBuf = new Vec2(0, 0);
    private static readonly spikeDirBuf = new Vec2(0, 0);
    private static readonly moveTargetBuf: Point = { x: 0, y: 0 };
    private static readonly ringAnglesBuf = new Float64Array(16);
    private static readonly localSpikesBuf: GameObject[] = [];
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
                return nearestEnemy;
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

        return bestEnemy;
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

            let bestAlignment = moveAlignment;

            for (let i = -1; i <= 1; i += 2) {
                const angle = angleFromEnemyToPlayer + Math.PI / 2 * i;
                const tmpX = enemyPos.x + Math.cos(angle) * distanceToMaintain;
                const tmpY = enemyPos.y + Math.sin(angle) * distanceToMaintain;

                const tdx = origTargetX - tmpX;
                const tdy = origTargetY - tmpY;
                const tMag = Math.sqrt(tdx * tdx + tdy * tdy);
                const alignment = tMag === 0 ? 0 : (tdx * pushDirX + tdy * pushDirY) / tMag;

                if (alignment > bestAlignment) {
                    target.x = tmpX;
                    target.y = tmpY;
                    bestAlignment = alignment;
                }
            }
        }
    }

    static currentPath: Point[] = [];
    private static findingPath = false; // reset every tick by resetState
    private static pathRequestPending = false; // true while a worker request is in flight
    private static generation = 0;

    private static resetPath() {
        this.generation++;
        this.pathRequestPending = false;
        if (this.currentPath.length) this.currentPath.length = 0;
        this.stopTicks = 0;
        this.pathTrap = undefined;
    }

    static reset() {
        this.resetPath();
        this.resetState();
    }

    private static pathTrap?: GameObject;

    private static async requestPath(start: Point, goal: Point, enemy: Player, trap: GameObject) {
        const generation = this.generation;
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
        if (path?.length) this.currentPath = path;
    }

    private static pathfind(start: Point, goal: Point, enemy: Player, trap: GameObject) {
        const activityList = ModManager.activityList;
        // Only create a promise when actually dispatching work to the worker.
        if (!this.currentPath.length || !withinDist(this.currentPath[this.currentPath.length - 1], goal, 35)) {
            this.currentPath.length = 0;
            this.findingPath = true;
            activityList.push("calculatingPath");
            if (!this.pathRequestPending) void this.requestPath(start, goal, enemy, trap);
            return false;
        }

        const path = this.currentPath;

        let closestNode: Point | undefined;
        let closestNodeIndex = -1;
        let closestDistanceSq = Infinity;

        for (let i = 0, len = path.length; i < len; i++) {
            const node = path[i];
            const distanceSq = getDistSq(start, node);

            if (distanceSq < closestDistanceSq) {
                closestNode = node;
                closestNodeIndex = i;
                closestDistanceSq = distanceSq;
                if (distanceSq === 0) break;
            }
        }

        if (!closestNode) return false;

        const targetNode = path[closestNodeIndex + 1] ?? closestNode;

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

                    if (this.currentPath.length) this.currentPath.length = 0;
                    this.autoPushing = true;
                    activityList.push("multiTrapRingChain");
                    this.refineTarget(playerPos, enemyPos, pushVector, target);
                    this.commit(playerPos, target);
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

                if (this.currentPath.length) this.currentPath.length = 0;
                this.ringHoldActive = true;
                this.autoPushing = true;
                activityList.push("multiTrapRingHold");
                this.commit(playerPos, target);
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

        if (this.currentPath.length) this.currentPath.length = 0;
        this.theSpike = closestSpike;
        this.autoPushing = true;

        activityList.push(ringMode ? "multiTrapRingPush" : "autoPush");
        this.refineTarget(playerPos, enemyPos, pushVector, target);
        this.commit(playerPos, target);
    }
}
