import Player from "@constants/Player";
import Angle from "@core/mod/combat/placing/Angle";
import { PreplacementQueue } from "@core/mod/combat/placing/modules/AutoPlacer";
import { Replacement } from "@placing/modules/AutoReplacer";
import getAngleDist from "@utils/angle/getAngleDist";
import withinDist from "@utils/geometry/withinDist";

export default class PlacerUtils {
    private static sevenSlotIds = new Set([17, 18, 19, 21, 22]);

    static placeSevenSlot(player: Player) {
        const tpId = player.items[5];

        if (!this.sevenSlotIds.has(tpId)) {
            return player.items[6];
        }

        return tpId;
    }

    static filterWithoutOverlap(bestAngles: Angle[], currentAngle: Angle) {
        const len = bestAngles.length;
        if (len === 0) return false;

        const isNewImportant = currentAngle.kill.size > 0 ||
            currentAngle.pitSpike.size > 0 || currentAngle.spikePush.size > 0;
        const scale = currentAngle.scale;

        for (let i = 0; i < len; i++) {
            const item = bestAngles[i];

            if (isNewImportant &&
                (item.kill.size > 0 || item.pitSpike.size > 0 || item.spikePush.size > 0)) return true;

            if (withinDist(item, currentAngle, item.scale + scale)) return true;
        }

        return false;
    }

    static checkForPreplacements(preplacements: PreplacementQueue[], currentAngle: Angle, currentTick: number) {
        const scale = currentAngle.scale;

        for (let i = 0, len = preplacements.length; i < len; i++) {
            const preplacement = preplacements[i];
            const count = preplacement.count;
            if (count === 0 || currentTick - preplacement.tick > 1) continue;

            const placements = preplacement.placements;
            for (let j = 0; j < count; j++) {
                const item = placements[j];
                if (withinDist(item, currentAngle, item.scale + scale)) return true;
            }
        }

        return false;
    }

    static filterWithOverlap(bestAngles: Angle[], currentAngle: Angle) {
        const isNewImportant = currentAngle.kill.size > 0 || currentAngle.pitSpike.size > 0 || currentAngle.spikePush.size > 0;

        for (let i = 0, len = bestAngles.length; i < len; i++) {
            const item = bestAngles[i];

            const isImportant = item.kill.size > 0 || item.pitSpike.size > 0 || item.spikePush.size > 0;
            if (isImportant && (isNewImportant || withinDist(item, currentAngle, item.scale + currentAngle.scale))) return true;
            if (getAngleDist(item.angle, currentAngle.angle) < 0.3) return true;
        }

        return false;
    }

    static checkPreplacementOverlap(bestAngles: Angle[], currentAngle: Angle) {
        for (let i = 0, len = bestAngles.length; i < len; i++) {
            const item = bestAngles[i];
            if (!item.preplace && !item.predict) continue;

            const isOverlapping = withinDist(item, currentAngle, item.scale + currentAngle.scale);
            if (isOverlapping) return true;
        }

        return false;
    }

    static filterOverlapWithReplacements(replacements: Replacement[], currentAngle: Angle, currentTick: number) {
        const scale = currentAngle.scale;

        for (let i = 0, len = replacements.length; i < len; i++) {
            const replacement = replacements[i];
            if (currentTick - replacement.tick > 2) continue;

            if (withinDist(replacement, currentAngle, replacement.scale + scale)) return true;
        }

        return false;
    }
}