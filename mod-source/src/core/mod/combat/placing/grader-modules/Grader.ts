import GameObject from "@constants/GameObject";
import Player from "@constants/Player";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import PotentialObjectManager from "@core/logic/PotentialObjectManager";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import Angle from "@core/mod/combat/placing/Angle";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import getAngleDist from "@utils/angle/getAngleDist";
import getDir from "@utils/angle/getDir";
import ScriptConfig from "@utils/config/ScriptConfig";

const TWO_PI = Math.PI * 2;
const DECAY_TICKS = 18;
const DECAY_ANGLE_TOLERANCE = .12;

export default abstract class Grader {
    protected static readonly DESERT_TOP = ScriptConfig.MAP_SIZE - ScriptConfig.SNOW_BIOME_TOP;

    protected canAbuse = true;
    protected trapsNear = 0;
    protected spikesNear = 0;
    private readonly nearObjects: GameObject[] = [];
    private nearCount = 0;

    // Spikes/traps that can touch any angle of the current batch, in pool order. Built by one pool
    // scan per batch instead of one scan per angle (the per-angle scan was ~80% of grading CPU).
    private readonly batchSpikes: GameObject[] = [];
    private readonly batchTraps: GameObject[] = [];
    private batchX = 0;
    private batchY = 0;
    private batchReach = -1;

    beginBatch() {
        this.batchReach = -1;
    }

    protected isEnemyInTrap(enemy: Player, ignoreBreaking: boolean): boolean {
        const trap = enemy.trap;
        return !!(trap && trap.active && !trap.isGhost && (!ignoreBreaking || !trap.willBreak));
    }

    factorAngleAbuse(item: Angle, enemy: Player): boolean {
        const placePotential = enemy.placePotential;
        const len = placePotential.allBufferIndex;
        if (len === 0) return true;

        const scale = item.scale + placePotential.objectScale;
        const scaleSq = scale * scale;
        const all = placePotential.all;
        const ix = item.x;
        const iy = item.y;

        for (let i = 0; i < len; i++) {
            const placeData = all[i];
            const dx = placeData.x - ix;
            const dy = placeData.y - iy;

            if (dx * dx + dy * dy <= scaleSq) {
                item.priority = true;
                return false;
            }
        }

        return true;
    }

    private factorAlignment(obj: GameObject, item: Angle, distanceSq?: number) {
        const totalScale = obj.scale + item.scale;
        const dx = obj.x - item.x;
        const dy = obj.y - item.y;
        const dir = Math.atan2(dy, dx);

        item.grade += 1.5 * (1 - (getAngleDist(dir, item.angle) / Math.PI));
        if (totalScale > 0) {
            item.grade += 1.5 * (1 - (Math.sqrt(distanceSq ?? dx * dx + dy * dy) / totalScale));
        }
    }

    private factorPreplaceAlignment(item: Angle) {
        let distanceSq = 0;
        let obj: GameObject | undefined;
        const willBreakObjects = ModManager.willBreakObjects;
        const ix = item.x;
        const iy = item.y;
        const itemScale = item.scale;

        for (let i = 0, len = willBreakObjects.length; i < len; i++) {
            const gameObj = willBreakObjects[i];
            if (!gameObj) continue;

            const radius = gameObj.scale + itemScale;
            const dx = ix - gameObj.x;
            const dy = iy - gameObj.y;
            const d2 = dx * dx + dy * dy;
            if (d2 >= radius * radius) continue;

            if (obj) {
                item.overlap = true;
                item.dontUse = true;
                return;
            }
            distanceSq = d2;
            obj = gameObj;
        }

        if (!obj || item.overlap) return;
        this.factorAlignment(obj, item, distanceSq);
    }

    protected applyDecay(item: Angle) {
        const usedAnglesCount = PlacementSystem.usedAnglesCount;
        if (usedAnglesCount === 0) return;

        const usedAngles = PlacementSystem.usedAngles;
        const tick = ModManager.tick;
        const len = usedAngles.length;
        const itemAngle = item.angle;
        let idx = PlacementSystem.usedAnglesHead - 1;
        if (idx < 0) idx += len;

        for (let i = 0; i < usedAnglesCount; i++) {
            // Newest first from the write head: Placer resets the count (fast movement) without moving the head,
            // so slots 0..count-1 were often stale and the same angle got placed again.
            const used = usedAngles[idx];
            if (--idx < 0) idx = len - 1;

            if (tick - used.tick > DECAY_TICKS) break;

            if (getAngleDist(itemAngle, used.angle) <= DECAY_ANGLE_TOLERANCE) {
                item.dontUse = true;
                break;
            }
        }
    }

    private factorPotentialObjects(item: Angle, allowPreplace: boolean): number {
        const closeObjects = PotentialObjectManager.closeObjects;
        const len = closeObjects.length;
        if (len === 0) return 0;

        const tick = ModManager.tick;
        const radius = item.scale + 50;
        const radiusSq = radius * radius;
        const canPredict = !item.preplace && allowPreplace;
        const penalty = item.preplace ? 1 : .5;
        const ix = item.x;
        const iy = item.y;
        let predictBoost = 0;

        for (let i = 0; i < len; i++) {
            const obj = closeObjects[i];
            if (!obj || !obj.active || tick - obj.tick <= 1) continue;

            const dx = ix - obj.x;
            const dy = iy - obj.y;
            if (dx * dx + dy * dy > radiusSq) continue;

            if (canPredict && obj.willBreak) {
                item.predict = true;
                item.grade += .75;
                predictBoost += .75;
                continue;
            }

            item.grade -= penalty;
        }

        return predictBoost;
    }

    prepare(item: Angle, enemies: Player[], allowPreplace: boolean, replaceObj?: GameObject) {
        // Reset per-angle state before any rejection path.
        this.nearCount = 0;
        this.canAbuse = true;

        if (replaceObj) item.replace = true;

        // A replacement fills a spot that just opened, often exactly where a recent placement stood; the
        // 18-tick angle decay would push it off that spot. With confirmations on, AutoReplacer skips
        // spots still in flight by position instead.
        if (!item.preplace && !(replaceObj && Menu.getValue("placementConfirm"))) {
            this.applyDecay(item);
            if (item.dontUse) return;
        }

        const predictBoost = this.factorPotentialObjects(item, allowPreplace);
        for (let i = 0, len = enemies.length; i < len; i++) {
            // Once priority is set no later enemy can change either flag.
            if (!this.factorAngleAbuse(item, enemies[i])) {
                this.canAbuse = false;
                break;
            }
        }

        if (item.predict && !item.priority) {
            item.predict = false;
            item.grade -= predictBoost;
        }

        if (replaceObj) {
            this.factorAlignment(replaceObj, item);
        }

        if (item.preplace) {
            item.grade++;
            if (!item.priority) {
                item.dontUse = true;
                return;
            }
            this.factorPreplaceAlignment(item);
        }

        if (item.dontUse || !enemies.length || (item.isTrap && item.preplace)) return;
        this.ensureBatchObjects(item, 15 + item.scale);
        this.collectNearby(item, this.batchSpikes);
        this.collectNearby(item, this.batchTraps);
    }

    /** Make sure the batch lists hold every pool spike/trap within `radius + obj.scale` of `item`. */
    private ensureBatchObjects(item: Angle, radius: number) {
        const dx = item.x - this.batchX;
        const dy = item.y - this.batchY;
        const need = Math.sqrt(dx * dx + dy * dy) + radius;
        if (need <= this.batchReach) return;

        // Centered on our player: every angle of a batch sits one place offset from it (or its next
        // position), so one rebuild with some slack covers the whole batch.
        const center = Client.player?.real_position ?? item;
        const cx = center.x;
        const cy = center.y;
        const ex = item.x - cx;
        const ey = item.y - cy;
        const reach = Math.sqrt(ex * ex + ey * ey) + radius + 64;
        const pool = ObjectManager.pool;
        this.fillBatch(this.batchSpikes, pool.allSpikes, cx, cy, reach);
        this.fillBatch(this.batchTraps, pool.allTraps, cx, cy, reach);
        this.batchX = cx;
        this.batchY = cy;
        this.batchReach = reach;
    }

    private fillBatch(out: GameObject[], objects: GameObject[], cx: number, cy: number, reach: number) {
        let n = 0;
        for (let i = 0, len = objects.length; i < len; i++) {
            const obj = objects[i];
            if (!obj) continue;
            const dx = obj.x - cx;
            const dy = obj.y - cy;
            // +1 absorbs sqrt rounding in ensureBatchObjects; extra candidates are harmless.
            const r = reach + obj.scale + 1;
            if (dx * dx + dy * dy <= r * r) out[n++] = obj;
        }
        out.length = n;
    }

    private collectNearby(item: Angle, objects: GameObject[]) {
        const len = objects.length;
        if (len === 0) return;

        const baseRadius = 15 + item.scale;
        const ix = item.x;
        const iy = item.y;
        const isPreplace = item.preplace;
        const nearObjects = this.nearObjects;
        let nearCount = this.nearCount;

        for (let i = 0; i < len; i++) {
            const obj = objects[i];
            if (!obj || !obj.active || obj.isGhost || (isPreplace && obj.willBreak)) continue;

            const dx = ix - obj.x;
            const dy = iy - obj.y;
            const r = baseRadius + obj.scale;
            if (dx * dx + dy * dy <= r * r) {
                nearObjects[nearCount++] = obj;
            }
        }

        this.nearCount = nearCount;
    }

    // Each enemy is consumed immediately. No per-angle maps or SID lookups.
    protected countNearby(enemy: Player) {
        let spikes = 0;
        let traps = 0;
        const count = this.nearCount;
        if (count === 0) {
            this.spikesNear = this.trapsNear = 0;
            return;
        }
        const nearObjects = this.nearObjects;
        const desertTop = Grader.DESERT_TOP;

        for (let i = 0; i < count; i++) {
            const obj = nearObjects[i];
            if (obj.type === 1 && obj.y >= desertTop) {
                spikes++;
            } else if (!Client.isTeam(enemy, obj.ownerSID ?? -1)) {
                if (obj.dmg) spikes++;
                else if (obj.trap) traps++;
            }
        }

        this.spikesNear = spikes;
        this.trapsNear = traps;
    }

    protected directionScore(item: Angle, enemy: Player): number {
        const dir = getDir(enemy.real_position, item);
        return (Math.PI - getAngleDist(item.angle, dir)) / TWO_PI;
    }

    abstract grade(item: Angle, enemy: Player): void;
}
