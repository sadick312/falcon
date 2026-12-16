import GameObject from "@constants/GameObject";
import items, { ListItem } from "@constants/items";
import Player from "@constants/Player";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import ModManager from "@core/ModManager";
import Menu from "@core/menu/Menu";
import { Point } from "@mod-types/index";
import Angle from "@placing/Angle";
import AngleGrader from "@placing/AngleGrader";
import normalizeAngle from "@utils/angle/normalizeAngle";
import ScriptConfig from "@utils/config/ScriptConfig";
import placeDistance from "@utils/geometry/placeDistance";
import { computeAnglesWasm } from "@root/wasm/falconWasmCore";

const TWO_PI = Math.PI * 2;
const PIT_TRAP_ID = 15;
const FALLBACK_SPIKE_ID = 6;
const RIVER_Y = ScriptConfig.MAP_SIZE / 2;
const RIVER_SCALE = 362;
const RIVER_EFFECTIVE_SCALE = RIVER_SCALE - 20;
const RIVER_EFFECTIVE_SCALE_SQ = RIVER_EFFECTIVE_SCALE * RIVER_EFFECTIVE_SCALE;

interface AngleItemContext {
    rawIndex: number;
    invalidIndex: number;
    validIndex: number;
    openIndex: number;

    // Precomputed per-compute() geometry for this item type.
    offset: number;
    offsetSq: number;
    scale: number;
    baseReach: number;

    /** Angular footprints of objects that are about to break (only used in 'preplace' mode). */
    open: Float32Array;
    /** Raw slices of blocked angles before merging. */
    raw: Float32Array;
    /** Merged blocked angles. */
    invalid: Float32Array;
    /** Valid placement angles. */
    valid: Float32Array;
}

interface FinderSampleContext {
    trapSamples: Float32Array;
    spikeSamples: Float32Array;

    trapPreplaceSamples: Float32Array;
    trapPreplaceSamplesIndex: number;

    spikePreplaceSamples: Float32Array;
    spikePreplaceSamplesIndex: number;
}

interface FinderComputeContext {
    spike: AngleItemContext;
    trap: AngleItemContext;
    samples: FinderSampleContext;
}

export interface FinderOptions {
    obj?: GameObject;
    grade?: boolean;
    replace?: boolean;
    trap?: boolean;
    spike?: boolean;
    budgetMlt?: number;
    preplace?: boolean;
}

function createItemContext(bufferLength: number): AngleItemContext {
    return {
        raw: new Float32Array(bufferLength),
        invalid: new Float32Array(bufferLength),
        valid: new Float32Array(bufferLength),
        open: new Float32Array(bufferLength),
        openIndex: 0,
        rawIndex: 0,
        invalidIndex: 0,
        validIndex: 0,
        offset: 0,
        offsetSq: 0,
        scale: 0,
        baseReach: 0
    };
}

function insertionSortIntervals(arr: Float32Array, n: number) {
    for (let i = 2; i < n; i += 2) {
        const currentStart = arr[i];
        const currentEnd = arr[i + 1];

        let j = i - 2;
        while (j >= 0 && arr[j] > currentStart) {
            arr[j + 2] = arr[j];
            arr[j + 3] = arr[j + 1];
            j -= 2;
        }

        arr[j + 2] = currentStart;
        arr[j + 3] = currentEnd;
    }
}

export default class AngleFinder {
    private static readonly riverObject = new GameObject(0, RIVER_Y, 0, RIVER_SCALE, -1, -1);

    static readonly HIGHEST_ANGLE_COUNT = 140;
    static readonly CLOSEST_OBJ_DISTANCE_SQ = 20 * 20;
    static readonly CLOSEST_BLOCKER_DISTANCE_SQ = 270 * 270;
    private static readonly defaultOptions: FinderOptions = { grade: true };

    static angleBuffer: Angle[] = Array.from({ length: this.HIGHEST_ANGLE_COUNT }, () => new Angle(0, 0, 0, 0, 0));

    private static readonly MAX_INTERVALS = 64; // bounded buffer for dense fights
    private static readonly MAX_INTERVAL_LEN = AngleFinder.MAX_INTERVALS * 2;
    private static readonly tmpBuffer = new Float32Array(AngleFinder.MAX_INTERVAL_LEN);

    private static readonly data: FinderComputeContext = {
        spike: createItemContext(AngleFinder.MAX_INTERVAL_LEN),
        trap: createItemContext(AngleFinder.MAX_INTERVAL_LEN),
        samples: {
            trapSamples: new Float32Array(70),
            spikeSamples: new Float32Array(70),
            trapPreplaceSamples: new Float32Array(70),
            trapPreplaceSamplesIndex: 0,
            spikePreplaceSamples: new Float32Array(70),
            spikePreplaceSamplesIndex: 0
        }
    };

    private static resetCtx(ctx: FinderComputeContext) {
        ctx.trap.rawIndex = 0;
        ctx.trap.invalidIndex = 0;
        ctx.trap.openIndex = 0;
        ctx.trap.validIndex = 0;

        ctx.spike.rawIndex = 0;
        ctx.spike.invalidIndex = 0;
        ctx.spike.openIndex = 0;
        ctx.spike.validIndex = 0;

        ctx.samples.spikePreplaceSamplesIndex = 0;
        ctx.samples.trapPreplaceSamplesIndex = 0;
    }

    // Both item types share the obstacle's distance, scale and direction.
    private static addObstacle(
        dx: number,
        dy: number,
        distanceSq: number,
        obj: GameObject,
        hasSpike: boolean,
        hasTrap: boolean,
        isOurs: boolean,
        opening: boolean
    ): boolean {
        const river = obj === this.riverObject;
        const radius = (river ? obj.scale : obj.placementScale) + (isOurs ? .01 : -.05);
        const spikeCtx = this.data.spike;
        const trapCtx = this.data.trap;

        let blocksSpike = false;
        if (hasSpike) {
            const reach = spikeCtx.baseReach + radius;
            blocksSpike = distanceSq <= reach * reach;
        }

        let blocksTrap = false;
        if (hasTrap) {
            const reach = trapCtx.baseReach + radius;
            blocksTrap = distanceSq <= reach * reach;
        }

        if (!blocksSpike && !blocksTrap) return false;

        const full = distanceSq < this.CLOSEST_OBJ_DISTANCE_SQ ||
            (obj.blocker && distanceSq < this.CLOSEST_BLOCKER_DISTANCE_SQ) ||
            (river && distanceSq <= RIVER_EFFECTIVE_SCALE_SQ) ||
            (opening && isOurs && Client.player.trap?.sid === obj.sid);

        if (full && !opening && (!hasSpike || blocksSpike) && (!hasTrap || blocksTrap)) return true;

        const distance = full ? 0 : Math.sqrt(distanceSq);
        const dir = full ? 0 : Math.atan2(dy, dx);

        if (blocksSpike) {
            this.computeInterval(spikeCtx, opening, spikeCtx.scale + radius, distanceSq, distance, dir);
        }
        if (blocksTrap) {
            this.computeInterval(trapCtx, opening, trapCtx.scale + radius, distanceSq, distance, dir);
        }

        return false;
    }

    private static computeInterval(
        ctx: AngleItemContext,
        opening: boolean,
        totalRadius: number,
        distanceSq: number,
        distance: number,
        dir: number
    ) {
        const interval = opening ? ctx.open : ctx.raw;
        let index = opening ? ctx.openIndex : ctx.rawIndex;
        if (index + 4 > interval.length) return;

        if (distance === 0) {
            interval[index++] = 0;
            interval[index++] = TWO_PI;
        } else {
            const cosVal = (ctx.offsetSq + distanceSq - totalRadius * totalRadius) / (2 * distance * ctx.offset);
            const clamped = cosVal < -1 ? -1 : cosVal > 1 ? 1 : cosVal;
            const theta = Math.acos(clamped);
            const start = normalizeAngle(dir - theta);
            const end = normalizeAngle(dir + theta);
            interval[index++] = start;
            if (start > end) {
                interval[index++] = TWO_PI;
                interval[index++] = 0;
            }
            interval[index++] = end;
        }

        if (opening) ctx.openIndex = index;
        else ctx.rawIndex = index;
    }

    // Writes never overtake the reader, even when merging open in place.
    private static mergeRawInterval(source: Float32Array, sourceCount: number, dest: Float32Array): number {
        if (sourceCount < 2) return 0;
        insertionSortIntervals(source, sourceCount);

        let currentStart = source[0];
        let currentEnd = source[1];
        let writeIdx = 0;

        for (let i = 2; i < sourceCount; i += 2) {
            const nextStart = source[i];
            const nextEnd = source[i + 1];

            if (nextStart <= currentEnd) {
                if (nextEnd > currentEnd) currentEnd = nextEnd;
            } else {
                dest[writeIdx++] = currentStart;
                dest[writeIdx++] = currentEnd;
                currentStart = nextStart;
                currentEnd = nextEnd;
            }
        }

        dest[writeIdx++] = currentStart;
        dest[writeIdx++] = currentEnd;
        return writeIdx;
    }

    private static resolveIntervals(ctx: AngleItemContext) {
        ctx.invalidIndex = this.mergeRawInterval(ctx.raw, ctx.rawIndex, ctx.invalid);
        ctx.validIndex = this.invertInterval(ctx.invalid, ctx.invalidIndex, ctx.valid);
        if (!ctx.openIndex) return;

        ctx.openIndex = this.mergeRawInterval(ctx.open, ctx.openIndex, ctx.open);
        if (ctx.invalidIndex) {
            ctx.openIndex = this.shrinkInterval(ctx.open, ctx.openIndex, ctx.invalid, ctx.invalidIndex);
        }
        if (ctx.openIndex) {
            ctx.validIndex = this.shrinkInterval(ctx.valid, ctx.validIndex, ctx.open, ctx.openIndex);
        }
    }

    private static invertInterval(invalid: Float32Array, invalidIndex: number, valid: Float32Array): number {
        if (invalidIndex === 0) {
            valid[0] = 0;
            valid[1] = TWO_PI;
            return 2;
        }

        let lastEnd = 0;
        let index = 0;
        const maxLen = valid.length;

        for (let i = 0; i < invalidIndex; i += 2) {
            const start = invalid[i];
            const end = invalid[i + 1];

            if (start > lastEnd) {
                if (index + 2 > maxLen) break;
                valid[index++] = lastEnd;
                valid[index++] = start;
            }

            if (end > lastEnd) lastEnd = end;
        }

        if (lastEnd < TWO_PI && index + 2 <= maxLen) {
            valid[index++] = lastEnd;
            valid[index++] = TWO_PI;
        }

        return index;
    }

    // Two-pointer O(N + M) subtraction of sorted, disjoint cut intervals from sorted, disjoint target intervals.
    private static shrinkInterval(target: Float32Array, targetLen: number, cuts: Float32Array, cutsLen: number): number {
        if (targetLen === 0 || cutsLen === 0) return targetLen;

        const out = this.tmpBuffer;
        const maxLen = out.length;
        let outLen = 0;
        let ci = 0;

        for (let ti = 0; ti < targetLen; ti += 2) {
            let start = target[ti];
            const end = target[ti + 1];

            while (ci < cutsLen && cuts[ci + 1] <= start) {
                ci += 2;
            }

            while (ci < cutsLen && cuts[ci] < end) {
                const cutStart = cuts[ci];
                const cutEnd = cuts[ci + 1];

                if (cutStart > start) {
                    if (outLen + 2 > maxLen) {
                        for (let k = 0; k < outLen; k++) target[k] = out[k];
                        return outLen;
                    }
                    out[outLen++] = start;
                    out[outLen++] = cutStart;
                }

                if (cutEnd < end) {
                    start = cutEnd;
                    ci += 2;
                } else {
                    start = end;
                    break;
                }
            }

            if (start < end) {
                if (outLen + 2 > maxLen) break;
                out[outLen++] = start;
                out[outLen++] = end;
            }
        }

        for (let k = 0; k < outLen; k++) target[k] = out[k];
        return outLen;
    }

    private static readonly budgets = [16, 22, 28, 34, 40, 46, 52, 58, 64, 70];

    private static lastLevel?: string;
    private static sampleBudget = this.budgets[6];

    private static convertToBudget(unparsed: string, options: Readonly<FinderOptions>): number {
        if (unparsed !== this.lastLevel) {
            this.lastLevel = unparsed;
            const parsed = parseInt(unparsed);
            const level = Math.max(1, Math.min(10, isNaN(parsed) ? 7 : parsed));
            this.sampleBudget = this.budgets[level - 1];
        }

        return Math.max(1, Math.min(70, (this.sampleBudget * (options.budgetMlt ?? 1)) | 0));
    }

    private static readonly getSampleResponse = new Int32Array(2);

    private static getSample(
        container: Float32Array,
        intervals: Float32Array,
        intervalIndex: number,
        totalWidth: number,
        budget: number
    ): number {
        if (totalWidth <= 0 || budget <= 0) return 0;

        const maxLen = Math.min(container.length, budget);
        let index = 0;

        for (let i = 0; i < intervalIndex; i += 2) {
            if (index >= maxLen) break;

            const sampleStart = intervals[i];
            const sampleEnd = intervals[i + 1];
            if (sampleEnd < sampleStart) continue;

            const trueWidth = sampleEnd - sampleStart;
            const ratio = trueWidth / totalWidth;
            let count = (ratio * budget) | 0;
            if (count < 0) count = 0;

            // Sample midpoint of tight valid gaps (>= 0.01 rad) when budget is still available
            if (count <= 0 && trueWidth >= 0.01 && index < budget) {
                count = 1;
            }
            if (count <= 0) continue;

            if (count === 1) {
                container[index++] = (sampleStart + sampleEnd) * 0.5;
            } else {
                const step = trueWidth / (count - 1);
                const endJ = Math.min(count, maxLen - index);
                for (let j = 0; j < endJ; j++) {
                    container[index++] = sampleStart + step * j;
                }
            }
        }

        return index;
    }

    private static getSamples(
        samples: Float32Array,
        valid: Float32Array,
        validIndex: number,
        budget: number,
        preplaceSamples?: Float32Array,
        other?: Float32Array,
        otherIndex = 0
    ) {
        const resp = this.getSampleResponse;
        resp[0] = 0;
        resp[1] = 0;

        if (validIndex < 2 && otherIndex < 2) return;
        if (validIndex === 2 && otherIndex === 0) {
            resp[0] = this.getSample(samples, valid, 2, valid[1] - valid[0], budget);
            return;
        }

        let validWidth = 0;
        for (let i = 0; i < validIndex; i += 2) {
            validWidth += valid[i + 1] - valid[i];
        }

        let preplaceWidth = 0;
        if (other && otherIndex > 0) {
            for (let i = 0; i < otherIndex; i += 2) {
                preplaceWidth += other[i + 1] - other[i];
            }
        }

        const totalWidth = validWidth + preplaceWidth;
        if (totalWidth <= 0) return;

        const validBudget = ((validWidth / totalWidth) * budget) | 0;
        resp[0] = this.getSample(samples, valid, validIndex, validWidth, validBudget);
        if (preplaceSamples && other && otherIndex > 0) {
            resp[1] = this.getSample(preplaceSamples, other, otherIndex, preplaceWidth, budget - validBudget);
        }
    }

    // Reuse trig only for exact matches of the sampled Float32 angle.
    private static readonly lastAngle = new Float32Array(this.HIGHEST_ANGLE_COUNT).fill(NaN);
    private static readonly cosine = new Float64Array(this.HIGHEST_ANGLE_COUNT);
    private static readonly sine = new Float64Array(this.HIGHEST_ANGLE_COUNT);

    private static grade(
        playerPos: Point,
        samples: Float32Array,
        samplesIndex: number,
        itemId: number,
        scale: number,
        offset: number,
        currentIdx: number,
        isPreplacement: boolean,
        options: Readonly<FinderOptions>
    ): number {
        const angleBuffer = this.angleBuffer;
        const limit = Math.min(samplesIndex, angleBuffer.length - currentIdx);
        if (limit <= 0) return currentIdx;

        const lastAngle = this.lastAngle;
        const cosine = this.cosine;
        const sine = this.sine;
        const px = playerPos.x;
        const py = playerPos.y;
        const shouldGrade = !!options.grade;

        const startIdx = currentIdx;
        const batchSpikes = shouldGrade && itemId !== PIT_TRAP_ID && limit >= 4;
        const gradeIndividually = shouldGrade && !batchSpikes;

        for (let i = 0; i < limit; i++) {
            const ang = samples[i];
            if (ang !== lastAngle[currentIdx]) {
                lastAngle[currentIdx] = ang;
                // Trap and spike sweeps often share the same samples.
                if (i < startIdx && Object.is(ang, lastAngle[i])) {
                    cosine[currentIdx] = cosine[i];
                    sine[currentIdx] = sine[i];
                } else {
                    cosine[currentIdx] = Math.cos(ang);
                    sine[currentIdx] = Math.sin(ang);
                }
            }

            const angleData = angleBuffer[currentIdx];
            angleData.redefine(
                px + cosine[currentIdx] * offset,
                py + sine[currentIdx] * offset,
                scale,
                ang,
                itemId,
                isPreplacement
            );

            if (gradeIndividually) AngleGrader.grade(angleData, options);
            currentIdx++;
        }

        if (batchSpikes) {
            AngleGrader.gradeSpikesBatch(angleBuffer, startIdx, currentIdx, options);
        }

        return currentIdx;
    }

    private static gradeAll(
        playerPos: Point,
        playerNextPos: Point,
        spikeId: number,
        spikeScale: number,
        spikeOffset: number,
        trapScale: number,
        trapOffset: number,
        samples: FinderSampleContext,
        spikeSamplesIndex: number,
        trapSamplesIndex: number,
        options: Readonly<FinderOptions>
    ) {
        const normalPos = options.replace ? playerNextPos : playerPos;

        let currentIdx = 0;
        currentIdx = this.grade(
            normalPos,
            samples.trapSamples,
            trapSamplesIndex,
            PIT_TRAP_ID,
            trapScale,
            trapOffset,
            currentIdx,
            false,
            options
        );

        currentIdx = this.grade(
            normalPos,
            samples.spikeSamples,
            spikeSamplesIndex,
            spikeId,
            spikeScale,
            spikeOffset,
            currentIdx,
            false,
            options
        );

        if (options.preplace) {
            currentIdx = this.grade(
                playerNextPos,
                samples.trapPreplaceSamples,
                samples.trapPreplaceSamplesIndex,
                PIT_TRAP_ID,
                trapScale,
                trapOffset,
                currentIdx,
                true,
                options
            );

            this.grade(
                playerNextPos,
                samples.spikePreplaceSamples,
                samples.spikePreplaceSamplesIndex,
                spikeId,
                spikeScale,
                spikeOffset,
                currentIdx,
                true,
                options
            );
        }
    }

    // Copy before grading can grow WASM memory and detach the packed view.
    private static copySamples(dest: Float32Array, packed: Float32Array, offset: number, count: number) {
        for (let i = 0; i < count; i++) dest[i] = packed[offset + i];
    }

    private static isItemAtCap(player: Player, item: ListItem): boolean {
        return (player.itemCounts[item.group.id] ?? 0) >= Client.getItemLimit(item.group);
    }

    static compute(player: Player, options?: Readonly<FinderOptions>): number {
        if (!options) options = AngleFinder.defaultOptions;
        if (options.replace && options.preplace) return 0;

        const spikeId = player.items[2];
        const spikeItem = typeof spikeId === "number" ? items.list[spikeId] : undefined;
        const trapItem = items.list[PIT_TRAP_ID];

        const isOurPlayer = player.sid === Client.mySID;
        const skipSpike = !!options.trap || !spikeItem || (isOurPlayer && this.isItemAtCap(player, spikeItem));
        const skipTrap = !!options.spike || !trapItem || (isOurPlayer && (player.items[4] !== PIT_TRAP_ID || this.isItemAtCap(player, trapItem)));
        if (skipSpike && skipTrap) return 0;

        let budget = this.convertToBudget(Menu.getValue("angleFinderLevel"), options);
        if (ModManager.enemyData.nearby.length >= 4 || ModManager.avgBrainRuntime > 4) {
            // Under load only shrink: a budget already below 16 (AutoBreaker budgetMlt) must not be raised
            budget = Math.min(budget, Math.max(16, (budget * 0.75) | 0));
        }

        const playerPos = player.real_position;
        const playerNextPos = isOurPlayer ? player.next_state : player.next_position;
        const normalOrigin = options.replace ? playerNextPos : playerPos;

        const ctx = this.data;

        const activeSpikeItem = spikeItem ?? items.list[FALLBACK_SPIKE_ID];
        const hasSpike = !skipSpike;
        const hasTrap = !skipTrap;

        const spikeCtx = ctx.spike;
        const trapCtx = ctx.trap;

        const spikeOffset = hasSpike ? placeDistance(activeSpikeItem) : 0;
        const spikeScale = activeSpikeItem.scale;
        spikeCtx.offset = spikeOffset;
        spikeCtx.offsetSq = spikeOffset * spikeOffset;
        spikeCtx.scale = spikeScale;
        spikeCtx.baseReach = spikeOffset + spikeScale;

        const trapOffset = hasTrap ? placeDistance(trapItem) : 0;
        const trapScale = trapItem.scale;
        trapCtx.offset = trapOffset;
        trapCtx.offsetSq = trapOffset * trapOffset;
        trapCtx.scale = trapScale;
        trapCtx.baseReach = trapOffset + trapScale;

        // Objects can block placements outside a local 300-unit circle. Test the
        // correct origin and round up to cover computeInterval's .01 padding.
        const reach = Math.ceil(Math.max(
            hasSpike ? spikeCtx.baseReach : 0,
            hasTrap ? trapCtx.baseReach : 0
        ) + .01);

        const preplace = !!options.preplace;
        const blockableObjects = ObjectManager.pool.placementCandidates(normalOrigin, reach, preplace ? playerNextPos : undefined);

        const wasmRes = computeAnglesWasm(
            blockableObjects,
            normalOrigin.x,
            normalOrigin.y,
            playerNextPos.x,
            playerNextPos.y,
            spikeOffset,
            spikeScale,
            trapOffset,
            trapScale,
            budget,
            hasSpike,
            hasTrap,
            isOurPlayer,
            preplace,
            Client.player?.trap?.sid ?? -1
        );

        let spikeSamplesIndex = 0;
        let spikePreplaceSamplesIndex = 0;
        let trapSamplesIndex = 0;
        let trapPreplaceSamplesIndex = 0;

        if (wasmRes !== null) {
            if (wasmRes.total === 0) return 0;
            const counts = wasmRes.counts;
            const packed = wasmRes.samples;
            trapSamplesIndex = counts[0];
            spikeSamplesIndex = counts[1];
            trapPreplaceSamplesIndex = counts[2];
            spikePreplaceSamplesIndex = counts[3];
            ctx.samples.trapPreplaceSamplesIndex = trapPreplaceSamplesIndex;
            ctx.samples.spikePreplaceSamplesIndex = spikePreplaceSamplesIndex;

            const samples = ctx.samples;
            this.copySamples(samples.trapSamples, packed, 0, trapSamplesIndex);
            this.copySamples(samples.spikeSamples, packed, 70, spikeSamplesIndex);
            this.copySamples(samples.trapPreplaceSamples, packed, 140, trapPreplaceSamplesIndex);
            this.copySamples(samples.spikePreplaceSamples, packed, 210, spikePreplaceSamplesIndex);
        } else {
            this.resetCtx(ctx);
            const maxBufLen = AngleFinder.MAX_INTERVAL_LEN;

            for (let i = 0, len = blockableObjects.length; i < len; i++) {
                const gameObject = blockableObjects[i];
                if (!gameObject || !gameObject.active || gameObject.isGhost) continue;

                const opening = preplace && gameObject.willBreak;
                const origin = opening ? playerNextPos : normalOrigin;
                const dx = gameObject.x - origin.x;
                const dy = gameObject.y - origin.y;
                const distanceSq = dx * dx + dy * dy;
                const radius = reach + (gameObject.blocker || gameObject.scale);
                if (distanceSq > radius * radius) continue;

                // Each obstacle writes at most 4 floats, so overflow cannot occur before 32 obstacles.
                if (i >= 32 && (
                    (hasSpike && spikeCtx.rawIndex + 4 > maxBufLen) ||
                    (hasTrap && trapCtx.rawIndex + 4 > maxBufLen) ||
                    (preplace && ((hasSpike && spikeCtx.openIndex + 4 > maxBufLen) || (hasTrap && trapCtx.openIndex + 4 > maxBufLen)))
                )) {
                    break;
                }

                if (this.addObstacle(dx, dy, distanceSq, gameObject, hasSpike, hasTrap, isOurPlayer, opening)) {
                    return 0;
                }
            }

            const riverDy = RIVER_Y - normalOrigin.y;
            const maxRiverReach = reach + RIVER_SCALE;
            if (riverDy <= maxRiverReach && riverDy >= -maxRiverReach) {
                this.riverObject.x = normalOrigin.x;
                if (this.addObstacle(0, riverDy, riverDy * riverDy, this.riverObject, hasSpike, hasTrap, isOurPlayer, false)) {
                    return 0;
                }
            }

            if (hasSpike) {
                this.resolveIntervals(spikeCtx);
                this.getSamples(
                    ctx.samples.spikeSamples,
                    ctx.spike.valid,
                    ctx.spike.validIndex,
                    budget,
                    preplace ? ctx.samples.spikePreplaceSamples : undefined,
                    preplace ? ctx.spike.open : undefined,
                    preplace ? ctx.spike.openIndex : 0
                );
                spikeSamplesIndex = this.getSampleResponse[0];
                spikePreplaceSamplesIndex = ctx.samples.spikePreplaceSamplesIndex = this.getSampleResponse[1];
            }

            if (hasTrap) {
                this.resolveIntervals(trapCtx);
                this.getSamples(
                    ctx.samples.trapSamples,
                    ctx.trap.valid,
                    ctx.trap.validIndex,
                    budget,
                    preplace ? ctx.samples.trapPreplaceSamples : undefined,
                    preplace ? ctx.trap.open : undefined,
                    preplace ? ctx.trap.openIndex : 0
                );
                trapSamplesIndex = this.getSampleResponse[0];
                trapPreplaceSamplesIndex = ctx.samples.trapPreplaceSamplesIndex = this.getSampleResponse[1];
            }
        }

        if (options.grade) AngleGrader.beginBatch();
        this.gradeAll(
            playerPos,
            playerNextPos,
            activeSpikeItem.id,
            spikeScale,
            spikeOffset,
            trapScale,
            trapOffset,
            ctx.samples,
            spikeSamplesIndex,
            trapSamplesIndex,
            options
        );

        return Math.min(
            spikeSamplesIndex + spikePreplaceSamplesIndex + trapSamplesIndex + trapPreplaceSamplesIndex,
            this.angleBuffer.length
        );
    }
}
