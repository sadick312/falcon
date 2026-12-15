import items, { LIST_ID_MAP } from "@constants/items";
import Player from "@constants/Player";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import MovementManager from "@core/mod/defense/defense-modules/MovementManager";
import ModManager from "@core/ModManager";
import PacketTracker from "@core/utils/PacketTracker";
import Menu from "@menu/Menu";
import { Point } from "@mod-types/index";
import Angle from "@placing/Angle";
import { PlacementTypes } from "@placing/utils/Placer";
import { Input } from "@ui/Hook";
import getAngleDist from "@utils/angle/getAngleDist";
import getDir from "@utils/angle/getDir";
import getDistSq from "@utils/geometry/getDistSq";
import placeDistance, { PLAYER_RADIUS } from "@utils/geometry/placeDistance";
import withinDist from "@utils/geometry/withinDist";

interface RingCandidate {
    x: number;
    y: number;
    placeAngle: number;
    enemyAngle: number;
    enemyDistSq: number;
    score: number;
}

const TWO_PI = Math.PI * 2;
const PIT_TRAP_ID = LIST_ID_MAP.PIT_TRAP;
const MAX_RING_PLACES_PER_TICK = 2;
const SAMPLE_COUNT = 24;
const MAX_CANDIDATES = SAMPLE_COUNT + 2;
const RING_RADIUS_MIN = 68;
const RING_RADIUS_MAX = 152;
const IDEAL_RING_RADIUS = 104;
const SPIKE_POCKET_RADIUS_SQ = 145 * 145;

export default class MultiTrapRingPlacer {
    private readonly candidates: RingCandidate[] = Array.from({ length: MAX_CANDIDATES }, () => ({
        x: 0,
        y: 0,
        placeAngle: 0,
        enemyAngle: 0,
        enemyDistSq: 0,
        score: 0
    }));
    private readonly nearbySpikesBuf: { x: number; y: number }[] = [];
    private readonly existingAngles = new Float64Array(16);
    private readonly placedX = new Float64Array(MAX_RING_PLACES_PER_TICK);
    private readonly placedY = new Float64Array(MAX_RING_PLACES_PER_TICK);
    private readonly projectionBuf: Point = { x: 0, y: 0 };
    private readonly markerAngle = new Angle(0, 0, 50, 0, PIT_TRAP_ID);

    lastPlacedTick = -1;

    reset() {
        this.lastPlacedTick = -1;
    }

    private isTrapBlocked(x: number, y: number, trapScale: number): boolean {
        const block = PlacementSystem.getTrapPlacementBlock();
        if (ModManager.tick > block.untilTick) return false;
        const dx = x - block.x;
        const dy = y - block.y;
        const r = trapScale + block.scale;
        return dx * dx + dy * dy <= r * r;
    }

    private addCandidate(
        count: number,
        playerPos: Point,
        enemyPos: Point,
        placeAngle: number,
        placeDist: number,
        trapScale: number
    ): number {
        if (count >= MAX_CANDIDATES) return count;

        const cx = playerPos.x + Math.cos(placeAngle) * placeDist;
        const cy = playerPos.y + Math.sin(placeAngle) * placeDist;

        const edx = cx - enemyPos.x;
        const edy = cy - enemyPos.y;
        const enemyDistSq = edx * edx + edy * edy;
        if (enemyDistSq < RING_RADIUS_MIN * RING_RADIUS_MIN || enemyDistSq > RING_RADIUS_MAX * RING_RADIUS_MAX) {
            return count;
        }

        if (this.isTrapBlocked(cx, cy, trapScale)) return count;
        // Placed by us but not in the world yet (our own ring trap from last tick, a replacement, a macro)
        if (PlacementSystem.overlapsRecentPlacement(cx, cy, trapScale)) return count;
        if (!ObjectManager.checkItem(cx, cy, trapScale, PIT_TRAP_ID)) return count;

        const cand = this.candidates[count];
        cand.x = cx;
        cand.y = cy;
        cand.placeAngle = placeAngle;
        cand.enemyAngle = Math.atan2(edy, edx);
        cand.enemyDistSq = enemyDistSq;
        cand.score = 0;
        return count + 1;
    }

    execute(player: Player): number {
        if (!Menu.getValue("autoPush") || !Menu.getValue("multiTrapRingPush")) return 0;
        if (Input.keys["ShiftLeft"]) return 0;
        if (!player || player.health <= 0 || player.items[4] !== PIT_TRAP_ID) return 0;

        const enemy = AutoPusher.targetEnemy ?? ModManager.enemyData.nearest;
        const enemyTrap = enemy?.trap;
        if (!enemy || !enemyTrap?.active || enemyTrap.isGhost) return 0;

        const playerPos = player.real_position;
        const enemyPos = enemy.real_position;
        const pushRange = Number(Menu.getValue("autoPushRange")) || 250;
        if (!AutoPusher.autoPushing && !withinDist(enemyPos, playerPos, pushRange)) return 0;

        const trapItem = items.list[PIT_TRAP_ID];
        if (!trapItem) return 0;
        if (!PlacementSystem.hasRoom(PIT_TRAP_ID) || !PlacementSystem.canAfford(PIT_TRAP_ID)) return 0;

        const rawCount = Number(Menu.getValue("multiTrapRingCount"));
        const targetCount = Math.max(2, Math.min(6, Number.isFinite(rawCount) ? Math.round(rawCount) : 4));

        const allTraps = ObjectManager.pool.allTraps;
        const ringScanRadiusSq = (RING_RADIUS_MAX + 24) * (RING_RADIUS_MAX + 24);
        let intactCount = 0;
        let existingAngleCount = 0;

        for (let i = 0, len = allTraps.length; i < len; i++) {
            const trap = allTraps[i];
            if (!trap.active || trap.isGhost) continue;
            if (Client.isTeam(enemy, trap.ownerSID ?? -1)) continue;
            if (getDistSq(enemyPos, trap) > ringScanRadiusSq) continue;

            const isBreaking = !!trap.willBreak;
            if (!isBreaking) {
                intactCount++;
                if (trap !== enemyTrap && existingAngleCount < this.existingAngles.length) {
                    this.existingAngles[existingAngleCount++] = getDir(trap, enemyPos);
                }
            }
        }

        // Ring traps we already sent count as placed until the server shows them; otherwise a 2-tick echo
        // makes us place the ring twice.
        const minTick = ModManager.tick - PlacementSystem.inFlightTicks();
        const recent = PlacementSystem.recentPlacements;
        for (let i = 0; i < recent.length; i++) {
            const r = recent[i];
            if (r.id !== PIT_TRAP_ID || r.tick < minTick) continue;
            if (getDistSq(enemyPos, r) > ringScanRadiusSq) continue;
            if (ObjectManager.checkItem(r.x, r.y, 1, PIT_TRAP_ID)) intactCount++;
        }

        if (intactCount >= targetCount) return 0;

        const remainingTickBudget = 4 - PlacementSystem.totalPlacements;
        const desiredPlaces = Math.min(MAX_RING_PLACES_PER_TICK, targetCount - intactCount, remainingTickBudget);
        if (desiredPlaces <= 0) return 0;

        const allowed = PacketTracker.request("PLACE", desiredPlaces);
        if (allowed <= 0) return 0;

        const trapScale = trapItem.scale;
        const placeDist = placeDistance(trapItem);
        const dxPE = enemyPos.x - playerPos.x;
        const dyPE = enemyPos.y - playerPos.y;
        const distPE = Math.sqrt(dxPE * dxPE + dyPE * dyPE);

        // Player cannot reach any point on the enemy's ring if too far away.
        if (distPE > placeDist + RING_RADIUS_MAX) return 0;

        let candidateCount = 0;
        const baseAngle = distPE > 0 ? Math.atan2(dyPE, dxPE) : 0;

        // 1. Exact circle-circle intersections of (playerPos, placeDist) and (enemyPos, IDEAL_RING_RADIUS).
        if (distPE > 1e-3 && distPE < placeDist + IDEAL_RING_RADIUS && distPE > Math.abs(placeDist - IDEAL_RING_RADIUS)) {
            const cosAlpha = (placeDist * placeDist + distPE * distPE - IDEAL_RING_RADIUS * IDEAL_RING_RADIUS) / (2 * placeDist * distPE);
            if (cosAlpha >= -1 && cosAlpha <= 1) {
                const alpha = Math.acos(cosAlpha);
                candidateCount = this.addCandidate(candidateCount, playerPos, enemyPos, baseAngle + alpha, placeDist, trapScale);
                candidateCount = this.addCandidate(candidateCount, playerPos, enemyPos, baseAngle - alpha, placeDist, trapScale);
            }
        }

        // 2. Uniform angular sweep around the player's placement circle.
        const step = TWO_PI / SAMPLE_COUNT;
        for (let i = 0; i < SAMPLE_COUNT; i++) {
            const angle = baseAngle + step * i;
            candidateCount = this.addCandidate(candidateCount, playerPos, enemyPos, angle, placeDist, trapScale);
        }

        if (candidateCount === 0) return 0;

        // Prepare scoring context once per tick.
        const moveDir = MovementManager.getMoveDir(true);
        const hasProjection = typeof moveDir === "number";
        if (hasProjection) {
            MovementManager.project(player, moveDir, false, undefined, this.projectionBuf);
        }

        const velX = enemy.next_position.x - enemyPos.x;
        const velY = enemy.next_position.y - enemyPos.y;
        const velMagSq = velX * velX + velY * velY;
        const hasVelocity = velMagSq > 1;
        const invVelMag = hasVelocity ? 1 / Math.sqrt(velMagSq) : 0;
        const velDirX = velX * invVelMag;
        const velDirY = velY * invVelMag;
        const aimDirX = Math.cos(enemy.dir);
        const aimDirY = Math.sin(enemy.dir);
        const trapWillBreak = !!enemyTrap.willBreak;
        const idealSector = TWO_PI / Math.max(1, targetCount - 1);
        const allSpikes = ObjectManager.pool.allSpikes;
        const selfBlockRadiusSq = (trapScale + PLAYER_RADIUS) * (trapScale + PLAYER_RADIUS);

        // Pre-filter active hostile spikes within ring + pocket radius once before scoring candidates.
        const spikePrefilterRadiusSq = (RING_RADIUS_MAX + 145) * (RING_RADIUS_MAX + 145);
        const nearbySpikes = this.nearbySpikesBuf;
        let nearbySpikeCount = 0;
        for (let s = 0, sLen = allSpikes.length; s < sLen; s++) {
            const spike = allSpikes[s];
            if (!spike.active || spike.isGhost) continue;
            if (Client.isTeam(enemy, spike.ownerSID ?? -1)) continue;
            if (getDistSq(enemyPos, spike) <= spikePrefilterRadiusSq) {
                nearbySpikes[nearbySpikeCount++] = spike;
            }
        }
        nearbySpikes.length = nearbySpikeCount;

        for (let i = 0; i < candidateCount; i++) {
            const cand = this.candidates[i];
            let score = 0;

            // Gap-sealing score: prefer spots furthest in angle from existing surrounding ring traps.
            if (existingAngleCount === 0) {
                score += 2.0;
            } else {
                let minAngDist = Math.PI;
                for (let j = 0; j < existingAngleCount; j++) {
                    const angDist = getAngleDist(cand.enemyAngle, this.existingAngles[j]);
                    if (angDist < minAngDist) minAngDist = angDist;
                }
                score += (minAngDist / Math.PI) * 3.0;
                if (minAngDist >= idealSector * 0.65) score += 0.8;
            }

            // Ideal ring distance score: tighter ring seals better.
            const distFromEnemy = Math.sqrt(cand.enemyDistSq);
            const distErr = Math.abs(distFromEnemy - IDEAL_RING_RADIUS) / (RING_RADIUS_MAX - RING_RADIUS_MIN);
            score += Math.max(0, 1.2 - distErr * 1.4);

            // Escape interception: align with enemy breaking aim / velocity via dot product.
            const invDist = 1 / distFromEnemy;
            const cDirX = (cand.x - enemyPos.x) * invDist;
            const cDirY = (cand.y - enemyPos.y) * invDist;
            const aimAlign = cDirX * aimDirX + cDirY * aimDirY;
            score += aimAlign * (trapWillBreak ? 1.8 : 0.7);
            if (hasVelocity) {
                const velAlign = cDirX * velDirX + cDirY * velDirY;
                score += velAlign * (trapWillBreak ? 1.5 : 0.6);
            }

            // Spike-pocket synergy: reward traps adjacent to friendly spikes near the enemy.
            for (let s = 0; s < nearbySpikeCount; s++) {
                if (getDistSq(cand, nearbySpikes[s]) <= SPIKE_POCKET_RADIUS_SQ) {
                    score += 0.65;
                    break;
                }
            }

            // Anti-self-block: avoid blocking our own projected movement path.
            if (hasProjection && getDistSq(this.projectionBuf, cand) <= selfBlockRadiusSq) {
                score -= 2.2;
            }

            cand.score = score;
        }

        // Select up to `allowed` best non-overlapping candidates (selection sort for small N, zero alloc).
        const minSepSq = (trapScale * 2) * (trapScale * 2);
        let placedCount = 0;

        for (let pick = 0; pick < allowed; pick++) {
            let bestIdx = -1;
            let bestScore = -Infinity;

            for (let i = 0; i < candidateCount; i++) {
                const cand = this.candidates[i];
                if (cand.score <= bestScore) continue;

                let overlapsPlaced = false;
                for (let p = 0; p < placedCount; p++) {
                    const dx = cand.x - this.placedX[p];
                    const dy = cand.y - this.placedY[p];
                    if (dx * dx + dy * dy < minSepSq) {
                        overlapsPlaced = true;
                        break;
                    }
                }
                if (overlapsPlaced) continue;

                bestScore = cand.score;
                bestIdx = i;
            }

            if (bestIdx < 0) break;
            const chosen = this.candidates[bestIdx];
            chosen.score = -Infinity;

            if (!PlacementSystem.hasRoom(PIT_TRAP_ID) || !PlacementSystem.canAfford(PIT_TRAP_ID)) break;
            if (!PlacementSystem.tryPlace(PIT_TRAP_ID, chosen.placeAngle)) continue;

            this.markerAngle.redefine(chosen.x, chosen.y, trapScale, chosen.placeAngle, PIT_TRAP_ID);
            PlacementSystem.sendMarker(this.markerAngle, PlacementTypes.NORMAL);
            PlacementSystem.totalPlacements++;

            this.placedX[placedCount] = chosen.x;
            this.placedY[placedCount] = chosen.y;
            placedCount++;
        }

        if (placedCount > 0) {
            this.lastPlacedTick = ModManager.tick;
            ModManager.activityList.push("multiTrapRingPlace");
        }

        return placedCount;
    }
}
