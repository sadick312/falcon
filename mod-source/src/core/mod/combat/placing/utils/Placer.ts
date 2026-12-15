import items, { LIST_ID_MAP } from "@constants/items";
import Player from "@constants/Player";
import Client from "@core/Client";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import Angle from "@core/mod/combat/placing/Angle";
import AngleFinder, { FinderOptions } from "@core/mod/combat/placing/AngleFinder";
import { Preplacement } from "@core/mod/combat/placing/modules/AutoPlacer";
import Menu from "@menu/Menu";
import ModManager from "@core/ModManager";
import { Replacement } from "@placing/modules/AutoReplacer";
import PlacerUtils from "@placing/utils/PlacerUtils";
import getDistSq from "@utils/geometry/getDistSq";
import withinDist from "@utils/geometry/withinDist";

interface RawPlacement {
    x: number;
    y: number;
    id: number;
    scale: number;
}

export const PlacementTypes = {
    NORMAL: 1,
    REPLACE: 2,
    PREPLACE: 3,
    RESERVED: 4,
    PREDICTIVE: 5
} as const;

export type PlacementType = typeof PlacementTypes[keyof typeof PlacementTypes];

const sortCandidates = (a: Angle, b: Angle) => b.grade - a.grade || +(b.isTrap) - +(a.isTrap);

function combatPriority(angle: Angle) {
    return angle.kill.size || angle.appleInsta || angle.spikeTick || angle.shameGrind ? 2 : angle.priority ? 1 : 0;
}

const sortCombat = (a: Angle, b: Angle) => combatPriority(b) - combatPriority(a) || sortCandidates(a, b);

export default abstract class Placer {
    private readonly overlapRetryIndices: number[] = [];

    protected shouldSkip(item: RawPlacement) {
        if (item.id !== LIST_ID_MAP.PIT_TRAP) return false;
        const placementBlock = PlacementSystem.getTrapPlacementBlock();
        if (ModManager.tick > placementBlock.untilTick) return false;

        const scale = items.list[item.id].scale;
        return withinDist(item, placementBlock, scale + placementBlock.scale);
    }

    protected process(buffer: Angle[], count: number, totalAngles: number, options: FinderOptions, dontPlace?: boolean) {
        const player = Client.player;

        PlacementSystem.bestAngles.length = 0;
        PlacementSystem.bestAnglesSet.clear();
        PlacementSystem.angleCandidates.length = 0;

        const playerPos = player.real_position;
        const playerNext = player.next_position;
        const speedMag = getDistSq(playerPos, playerNext);

        const limit = Math.min(totalAngles, 4 - PlacementSystem.totalPlacements);
        if (limit <= 0) return PlacementSystem.bestAngles;
        const candidates = PlacementSystem.angleCandidates;
        const bestAngles = PlacementSystem.bestAngles;
        const bestAnglesSet = PlacementSystem.bestAnglesSet;
        const preplacements = PlacementSystem.AutoPlacer.preplacements;
        const replacements = PlacementSystem.AutoReplacer.replacements;

        const compare = !options.replace && Menu.getValue("prioritizeCombatPlacements") ? sortCombat : sortCandidates;
        let needsSort = false;

        for (let i = 0; i < count; i++) {
            const angle = buffer[i];
            if (!angle || angle.dontUse || Number.isNaN(angle.grade) || this.shouldSkip(angle)) continue;

            if (!needsSort) {
                const len = candidates.length;
                if (Number.isNaN(angle.grade) ||
                    (len > 0 && compare(candidates[len - 1], angle) > 0)) {
                    needsSort = true;
                }
            }

            candidates.push(angle);
        }

        if (needsSort && candidates.length > 1) candidates.sort(compare);

        const oldUsedAnglesCount = PlacementSystem.usedAnglesCount;
        if (speedMag >= 25) PlacementSystem.usedAnglesCount = 0;
        const currentTick = ModManager.tick;

        const retryIndices = this.overlapRetryIndices;
        const canRetry = !options.replace;
        let retryCount = 0;

        for (let i = 0, len = candidates.length; i < len && bestAngles.length < limit; i++) {
            const angle = candidates[i];

            if (!angle.preplace &&
                PlacerUtils.checkForPreplacements(preplacements, angle, currentTick)) continue;

            if (PlacerUtils.filterOverlapWithReplacements(replacements, angle, currentTick)) continue;

            if (PlacerUtils.filterWithoutOverlap(bestAngles, angle)) {
                if (canRetry && !(angle.grade <= 0)) {
                    retryIndices[retryCount++] = i;
                }
                continue;
            }

            bestAngles.push(angle);
            bestAnglesSet.add(angle);
        }

        for (let i = 0; i < retryCount && bestAngles.length < limit; i++) {
            const angle = candidates[retryIndices[i]];

            if (bestAnglesSet.has(angle)) continue;
            if (angle.preplace && PlacerUtils.checkPreplacementOverlap(bestAngles, angle)) continue;
            if (PlacerUtils.filterWithOverlap(bestAngles, angle)) continue;

            bestAngles.push(angle);
            bestAnglesSet.add(angle);
        }

        if (dontPlace) PlacementSystem.usedAnglesCount = oldUsedAnglesCount;
        return bestAngles;
    }

    protected place(item: Angle | Replacement | Preplacement, placementType: PlacementType = PlacementTypes.NORMAL) {
        // nothing is placed when we can't pay for it: don't record the angle, count it or draw a marker
        if (!PlacementSystem.canAfford(item.id)) return false;
        if (!PlacementSystem.tryPlace(item.id, item.angle)) return false;

        PlacementSystem.usedAngles[PlacementSystem.usedAnglesHead].redefine(item.angle, ModManager.tick);
        PlacementSystem.usedAnglesHead = (PlacementSystem.usedAnglesHead + 1) % PlacementSystem.usedAngles.length;
        PlacementSystem.usedAnglesCount = Math.min(PlacementSystem.usedAnglesCount + 1, PlacementSystem.usedAngles.length);
        if (placementType !== PlacementTypes.PREPLACE && placementType !== PlacementTypes.PREDICTIVE) {
            PlacementSystem.totalPlacements++;
        }

        PlacementSystem.sendMarker(item, placementType);
        return true;
    }

    private readonly availableOptions: FinderOptions = {};
    protected emptyBestAngles: Angle[] = [];

    protected start(player: Player, totalAngles: number, options: Readonly<FinderOptions>, dontPlace?: boolean) {
        if (totalAngles <= 0 || PlacementSystem.totalPlacements >= 4) return this.emptyBestAngles;
        const spike = player.items[2];
        const canSpike = PlacementSystem.canAfford(spike) && PlacementSystem.hasRoom(spike);
        const canTrap = player.items[4] === LIST_ID_MAP.PIT_TRAP &&
            PlacementSystem.canAfford(LIST_ID_MAP.PIT_TRAP) && PlacementSystem.hasRoom(LIST_ID_MAP.PIT_TRAP);
        if (!canSpike && !canTrap) return this.emptyBestAngles;
        const finder = this.availableOptions;
        finder.grade = options.grade;
        finder.obj = options.obj;
        finder.replace = options.replace;
        finder.preplace = options.preplace;
        finder.budgetMlt = options.budgetMlt;
        finder.spike = options.spike || !canTrap;
        finder.trap = options.trap || !canSpike;
        const count = AngleFinder.compute(player, finder);
        const buffer = AngleFinder.angleBuffer;

        if (count === 0) return this.emptyBestAngles;

        const bestAngles = this.process(buffer, count, totalAngles, options, dontPlace);
        return bestAngles;
    }

    protected update(took: string) {
        Client.placementTime[Client.placementTimeHead] = took;
        Client.placementTimeHead = (Client.placementTimeHead + 1) % Client.placementTime.length;
    }

    abstract execute(player: Player): void;
}