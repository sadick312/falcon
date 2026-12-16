import { ListItem } from "@constants/items";
import Player from "@constants/Player";
import ObjectManager from "@core/logic/ObjectManager";
import getDir from "@utils/angle/getDir";
import normalizeAngle from "@utils/angle/normalizeAngle";
import getDistSq from "@utils/geometry/getDistSq";
import placeDistance, { PLAYER_RADIUS } from "@utils/geometry/placeDistance";
import IntervalHelper, { Interval } from "@utils/geometry/IntervalHelper";

const TWO_PI = Math.PI * 2;

export default class ObjectUtils {
    private static readonly MAX_INTERVALS = 64;
    public static readonly spikeArcBuffer: Interval[] = Array.from({ length: ObjectUtils.MAX_INTERVALS }, () => [0, 0]);

    static getSpikeBounceArc(builder: Player, victim: Player, item: ListItem, ignoreSID?: number, placementRadius = placeDistance(item)): number {
        const builderPos = builder.real_position;
        const victimPos = victim.real_position;

        const distSq = getDistSq(builderPos, victimPos);
        const hitBoxScale = item.scale + PLAYER_RADIUS;
        const maxDist = placementRadius + hitBoxScale;

        if (distSq === 0 || distSq > maxDist * maxDist) {
            return 0;
        }

        const dist = Math.sqrt(distSq);
        const builderToVictim = getDir(victimPos, builderPos);

        const num = (placementRadius * placementRadius) + distSq - (hitBoxScale * hitBoxScale);
        const den = 2 * dist * placementRadius;

        let cosVal = num / den;
        if (cosVal < -1) cosVal = -1;
        else if (cosVal > 1) cosVal = 1;

        const theta = Math.acos(cosVal);
        const arcs = ObjectUtils.spikeArcBuffer;
        // Blocked intervals from computeInterval are in [0, 2PI]: keep the arc in the same range (getDir gives
        // [-PI, PI]), split at 0 when it wraps, and keep the arcs sorted, or no blocker is ever subtracted.
        const start = normalizeAngle(builderToVictim - theta);
        const end = start + 2 * theta;
        let count = 1;
        if (end > TWO_PI) {
            arcs[0][0] = 0;
            arcs[0][1] = end - TWO_PI;
            arcs[1][0] = start;
            arcs[1][1] = TWO_PI;
            count = 2;
        } else {
            arcs[0][0] = start;
            arcs[0][1] = end;
        }

        const candidates = ObjectManager.pool.placementCandidates(builderPos, placementRadius + item.scale);
        const computeBuf = IntervalHelper.computeBuffer;
        const intervalBuf = IntervalHelper.intervalBuffer;

        for (let i = 0, len = candidates.length; i < len && count > 0; i++) {
            const gameObject = candidates[i];
            if (!gameObject.active || gameObject.isGhost || ignoreSID === gameObject.sid) continue;

            const blockedCount = IntervalHelper.computeInterval(builderPos, gameObject, item, placementRadius);
            if (blockedCount === 0) continue;

            for (let j = 0; j < blockedCount && count > 0; j++) {
                const bStart = computeBuf[j][0];
                const bEnd = computeBuf[j][1];
                // Subtraction keeps the remaining arcs in order, even after a split.
                if (bEnd <= arcs[0][0] || bStart >= arcs[count - 1][1]) continue;

                count = IntervalHelper.subtractInterval(count, bStart, bEnd, arcs);
                if (count > arcs.length) count = arcs.length;
                for (let k = 0; k < count; k++) {
                    const arc = arcs[k];
                    const interval = intervalBuf[k];
                    arc[0] = interval[0];
                    arc[1] = interval[1];
                }
            }
        }

        return count;
    }
}