import GameObject from "@constants/GameObject";
import { ListItem } from "@constants/items";
import { Point } from "@mod-types/index";
import AngleFinder from "@placing/AngleFinder";
import getDir from "@utils/angle/getDir";
import normalizeAngle from "@utils/angle/normalizeAngle";
import getDistSq from "@utils/geometry/getDistSq";
import placeDistance from "@utils/geometry/placeDistance";

export type Interval = [start: number, end: number];

export default class IntervalHelper {
    private static readonly MAX_INTERVALS = 64;
    public static readonly intervalBuffer: Interval[] = Array.from({ length: IntervalHelper.MAX_INTERVALS }, () => [0, 0]);

    public static readonly computeBuffer: Interval[] = Array.from({ length: 2 }, () => [0, 0]);

    private static readonly scratchBuffer: Interval[] = Array.from({ length: IntervalHelper.MAX_INTERVALS }, () => [0, 0]);

    static subtractInterval(
        inputCount: number,
        bStart: number,
        bEnd: number,
        inputBuffer: Interval[] = IntervalHelper.intervalBuffer
    ): number {
        let resultCount = 0;
        const out = IntervalHelper.intervalBuffer;
        inputCount = Math.min(inputCount, inputBuffer.length);
        while (out.length < inputCount * 2) {
            out.push([0, 0]);
            IntervalHelper.scratchBuffer.push([0, 0]);
        }
        let source = inputBuffer;
        if (source === out) {
            const copyCount = Math.min(inputCount, out.length);
            const scratch = IntervalHelper.scratchBuffer;
            for (let i = 0; i < copyCount; i++) {
                scratch[i][0] = out[i][0];
                scratch[i][1] = out[i][1];
            }
            source = scratch;
        }

        for (let i = 0; i < inputCount && resultCount < out.length; i++) {
            const iStart = source[i][0];
            const iEnd = source[i][1];

            if (bEnd <= iStart || bStart >= iEnd) {
                out[resultCount][0] = iStart;
                out[resultCount][1] = iEnd;
                resultCount++;
                continue;
            }

            if (bStart > iStart) {
                out[resultCount][0] = iStart;
                out[resultCount][1] = bStart;
                resultCount++;
            }

            if (bEnd < iEnd && resultCount < out.length) {
                out[resultCount][0] = bEnd;
                out[resultCount][1] = iEnd;
                resultCount++;
            }
        }

        return resultCount;
    }

    static computeInterval(playerPos: Point, obj: GameObject, item: ListItem, placementOffset = placeDistance(item)): number {
        const itemScale = item.scale;
        const placeDistanceSq = placementOffset * placementOffset;

        const objScale = obj.blocker ? obj.blocker : (obj.getScale(0.6, obj.isItem) - 0.05);

        const totalRadius = itemScale + objScale;
        const maxReach = placementOffset + totalRadius;
        const distanceSq = getDistSq(playerPos, obj);

        if (distanceSq > maxReach * maxReach) {
            return 0;
        }

        if ((obj.blocker && distanceSq < AngleFinder.CLOSEST_BLOCKER_DISTANCE_SQ) || distanceSq < AngleFinder.CLOSEST_OBJ_DISTANCE_SQ) {
            IntervalHelper.computeBuffer[0][0] = 0;
            IntervalHelper.computeBuffer[0][1] = Math.PI * 2;
            return 1;
        }

        const distance = Math.sqrt(distanceSq);
        if (totalRadius >= distance + placementOffset) {
            IntervalHelper.computeBuffer[0][0] = 0;
            IntervalHelper.computeBuffer[0][1] = Math.PI * 2;
            return 1;
        }
        if (distance === 0 || placementOffset === 0 || placementOffset >= distance + totalRadius) {
            return 0;
        }
        const num = placeDistanceSq + distanceSq - (totalRadius * totalRadius);
        const den = 2 * distance * placementOffset;

        let cosVal = num / den;
        if (cosVal < -1) cosVal = -1;
        else if (cosVal > 1) cosVal = 1;

        const theta = Math.acos(cosVal);
        const dir = getDir(obj, playerPos);
        const start = normalizeAngle(dir - theta);
        const end = normalizeAngle(dir + theta);

        if (start > end) {
            IntervalHelper.computeBuffer[0][0] = start;
            IntervalHelper.computeBuffer[0][1] = Math.PI * 2;
            IntervalHelper.computeBuffer[1][0] = 0;
            IntervalHelper.computeBuffer[1][1] = end;
            return 2;
        }

        IntervalHelper.computeBuffer[0][0] = start;
        IntervalHelper.computeBuffer[0][1] = end;
        return 1;
    }
}