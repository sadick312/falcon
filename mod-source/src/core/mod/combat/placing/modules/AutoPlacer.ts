import { LIST_ID_MAP } from "@constants/items";
import Player from "@constants/Player";
import Client from "@core/Client";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import { FinderOptions } from "@core/mod/combat/placing/AngleFinder";
import PingTracker from "@core/mod/utils/PingTracker";
import ModManager from "@core/ModManager";
import PlayerUpdateEvent from "@core/socket/events/core/PlayerUpdateEvent";
import PacketTracker from "@core/utils/PacketTracker";
import Menu from "@menu/Menu";
import Angle from "@placing/Angle";
import Placer, { PlacementTypes } from "@placing/utils/Placer";
import TaskScheduler from "@services/event-timer/TaskScheduler";
import ScriptConfig from "@utils/config/ScriptConfig";
import getDistSq from "@utils/geometry/getDistSq";

export interface PreplacementQueue {
    count: number;
    tick: number;
    placements: Preplacement[];
    /** PlacementSystem.placementSeq when this batch was planned. */
    planSeq?: number;
}

export class Preplacement {
    x: number = -111000;
    y: number = -111000;
    angle: number = -111000;
    id: number = -111000;
    scale: number = 52;
    spikeTick = false;
    appleInsta = false;
    shameGrind = false;
    predict = false;

    copyFrom(item: Angle) {
        this.x = item.x;
        this.y = item.y;
        this.angle = item.angle;
        this.id = item.id;
        this.spikeTick = item.spikeTick;
        this.appleInsta = item.appleInsta;
        this.scale = item.scale;
        this.predict = item.predict;
        this.shameGrind = item.shameGrind;
    }
}

export default class AutoPlacer extends Placer {
    private finderOptions: FinderOptions = { grade: true };
    private cachedBestAngles: Angle[] = Array.from({ length: 4 }, () => new Angle(-1, -1, -1, -1, -1));
    private cachedBestAnglesCount = 0;
    private preComputeDuration = 0;

    potentialPreplacements: PreplacementQueue = {
        tick: 0,
        count: 0,
        placements: Array.from({ length: 4 }, () => new Preplacement())
    };

    preplacementsBufferHead = 0;
    preplacements: PreplacementQueue[] = [{
        count: 0,
        tick: 0,
        placements: Array.from({ length: 4 }, () => new Preplacement())
    }, {
        count: 0,
        tick: 0,
        placements: Array.from({ length: 4 }, () => new Preplacement())
    }, {
        count: 0,
        tick: 0,
        placements: Array.from({ length: 4 }, () => new Preplacement())
    }];

    private preparedTick = -1;
    private requested = 0;
    private padding = 0;
    private shouldTick = false;
    private resetVersion = 0;
    private reservationVersion = 0;
    private reservedCount = 0;
    private reservationTrackerGeneration = -1;
    private planSeq = 0;
    private planReserved = 0;
    private planGeneration = -1;

    releasePlan() {
        if (this.planReserved && this.planGeneration === PacketTracker.generation)
            PacketTracker.freeAfterUse("PLACE", this.planReserved);
        this.planReserved = 0;
    }
    private rangeRaw: unknown;
    private rangeSq = 0;

    private releaseReservation() {
        const count = this.reservedCount;
        if (!count) return;
        this.reservedCount = 0;
        if (this.reservationTrackerGeneration === PacketTracker.generation) {
            PacketTracker.freeAfterUse("PLACE", count);
        }
    }

    private cancelReservation() {
        this.reservationVersion++;
        this.releaseReservation();
    }

    reset() {
        this.releasePlan();
        this.cancelReservation();
        this.resetVersion++;
        this.preparedTick = -1;
        this.preComputeDuration = 0;
        this.requested = 0;
        this.padding = 0;
        this.shouldTick = false;
        this.cachedBestAnglesCount = this.potentialPreplacements.count = 0;

        for (let i = 0, len = this.preplacements.length; i < len; i++) {
            this.preplacements[i].count = 0;
        }
    }

    updatePreplacement(i: number, item: Angle) {
        const preplacement = this.preplacements[i];
        if (!preplacement) return;

        const destination = preplacement.placements[preplacement.count];
        if (!destination) return;

        destination.copyFrom(item);
        preplacement.count++;
        preplacement.tick = ModManager.tick;
    }

    private executePreplaceBatch(arr: Preplacement[], count: number, planSeq: number) {
        const player = Client.player;
        if (!Client.alive || !player || player.health <= 0) return;

        // A replacement (socket handler) or another placer may have taken the spot while this batch waited
        const batchSeq = PlacementSystem.placementSeq;
        let placedAny = false;
        try {
            for (let i = 0; i < count; i++) {
                const item = arr[i];
                if (this.shouldSkip(item)) continue;
                if (PlacementSystem.overlapsRecentPlacement(item.x, item.y, item.scale, planSeq, batchSeq)) continue;
                if (this.place(item, item.predict ? PlacementTypes.PREDICTIVE : PlacementTypes.PREPLACE)) placedAny = true;
            }
        } finally {
            PlacementSystem.flushWeaponReselect();
            if (placedAny) ModManager.updateDirection();
        }
    }

    private placePreplacement(index: number) {
        const padding = Menu.getValue("prenorounding") ? 0 : .5;
        let waitMs = ScriptConfig.SERVER_UPDATE_SPEED - PingTracker.getSmoothedPing() + padding;

        const preplacement = this.preplacements[index];
        const arr = preplacement.placements;
        const count = preplacement.count;
        const planSeq = preplacement.planSeq ?? 0;
        PlacementSystem.totalPlacements += count;

        waitMs -= performance.now() - PlayerUpdateEvent.lastReceive;

        if (waitMs <= 0) {
            this.executePreplaceBatch(arr, count, planSeq);
            return;
        }

        const tick = ModManager.tick;
        const player = Client.player;
        const resetVersion = this.resetVersion;

        this.cancelReservation();
        const reservationVersion = this.reservationVersion;
        this.reservedCount = count;
        this.reservationTrackerGeneration = PacketTracker.generation;
        PacketTracker.use("PLACE", count);

        const release = () => {
            if (reservationVersion !== this.reservationVersion) return;
            this.releaseReservation();
        };

        TaskScheduler.setTimeout(() => {
            try {
                if (reservationVersion !== this.reservationVersion) return;
                if (resetVersion !== this.resetVersion) return;
                if (tick !== ModManager.tick || preplacement.tick !== tick) return;
                if (preplacement.count !== count || Client.player !== player) return;
                if (!Menu.getValue("autoPlacing")) return;

                this.executePreplaceBatch(arr, count, planSeq);
            } finally {
                release();
            }
        }, waitMs, release);
    }

    preStart(player: Player) {
        this.releasePlan();
        this.cancelReservation();
        this.preparedTick = -1;
        this.cachedBestAnglesCount = this.potentialPreplacements.count = 0;
        this.preComputeDuration = 0;
        const nearestEnemy = ModManager.enemyData.nearest;
        if (!nearestEnemy || player.health <= 0 || player.items[4] !== LIST_ID_MAP.PIT_TRAP || !Menu.getValue("autoPlacing")) return;
        const rawRange = Menu.getValue("autoPlaceRange");
        if (rawRange !== this.rangeRaw) {
            const parsed = parseInt(rawRange);
            this.rangeSq = parsed * parsed;
            this.rangeRaw = rawRange;
        }
        if (!(getDistSq(nearestEnemy.real_position, player.real_position) <= this.rangeSq)) return;

        const now = performance.now();
        this.planSeq = PlacementSystem.placementSeq;
        const preplacer = !!Menu.getValue("preplacer");
        this.finderOptions.preplace = preplacer;

        const bestAngles = this.start(player, 4, this.finderOptions);
        const preplacement = this.potentialPreplacements;
        this.cachedBestAnglesCount = bestAngles.length;
        preplacement.count = 0;

        const shouldTick = ModManager.tick % 2 === 0 || !Menu.getValue("twoTickPlacements");
        let offset = 0;
        let requirePadding = 0;

        for (let i = 0; i < bestAngles.length; i++) {
            const item = bestAngles[i];
            const cached = this.cachedBestAngles[i];
            cached.redefine(item.x, item.y, item.scale, item.angle, item.id, item.preplace, item.predict);
            cached.spikeTick = item.spikeTick;
            cached.appleInsta = item.appleInsta;
            cached.shameGrind = item.shameGrind;
            if (item.preplace || item.predict) requirePadding++;
            else if (!shouldTick) offset++;
        }

        this.shouldTick = shouldTick;
        this.requested = bestAngles.length - offset;
        this.padding = requirePadding;
        const prioritize = Menu.getValue("prioritizeCombatPlacements");
        const totalActions = requirePadding || prioritize ? PacketTracker.request("PLACE", this.requested, requirePadding) : 0;
        if (prioritize && totalActions > 0) {
            this.planReserved = totalActions;
            this.planGeneration = PacketTracker.generation;
            PacketTracker.use("PLACE", totalActions);
        }
        let counted = 0;
        for (let i = 0; i < bestAngles.length && counted < totalActions; i++) {
            const item = bestAngles[i];
            if (!item.preplace && !item.predict && !shouldTick) continue;
            counted++;

            if (item.preplace && !item.overlap) {
                const arr = preplacement.placements[preplacement.count++];
                arr.copyFrom(item);
            }
        }

        this.preComputeDuration = performance.now() - now;
        this.preparedTick = preplacement.tick = ModManager.tick;
    }

    execute(player: Player) {
        // Convert the plan to real sends or a timed reservation, rechecking live capacity.
        this.releasePlan();
        if (this.preparedTick !== ModManager.tick || player !== Client.player || !Client.alive || player.health <= 0 || !Menu.getValue("autoPlacing")) return;
        this.preparedTick = -1;
        const now = performance.now();
        const bestAngles = this.cachedBestAngles;
        const bestAnglesCount = this.cachedBestAnglesCount;
        let hasPreplacements = false;

        const currentIndex = this.preplacementsBufferHead;
        this.preplacements[currentIndex].count = 0;
        this.preplacements[currentIndex].planSeq = this.planSeq;
        // Placed between planning (preStart) and now: macros, MultiTrapRingPlacer, replacements.
        const executeSeq = PlacementSystem.placementSeq;
        this.preplacementsBufferHead = (currentIndex + 1) % this.preplacements.length;
        // Macros and healing run between planning and execution.
        const remaining = Math.min(this.requested, 4 - PlacementSystem.totalPlacements);
        const totalActions = PacketTracker.request("PLACE", remaining, this.padding);
        let executedCount = 0;
        for (let i = 0; i < bestAnglesCount; i++) {
            if (executedCount >= totalActions) break;
            const item = bestAngles[i];
            if (this.shouldSkip(item)) continue;
            if (PlacementSystem.overlapsRecentPlacement(item.x, item.y, item.scale, this.planSeq, executeSeq)) continue;

            if (item.preplace || item.predict) {
                if (!PlacementSystem.hasRoom(item.id) || !PlacementSystem.canAfford(item.id)) continue;
                hasPreplacements = true;
                this.updatePreplacement(currentIndex, item);
                executedCount++;
                continue;
            }

            if (this.shouldTick && this.place(item)) executedCount++;
        }

        if (hasPreplacements) {
            this.placePreplacement(currentIndex);
        }

        const took = (performance.now() - now) + this.preComputeDuration;
        if (executedCount > 0) ModManager.activityList.push("autoPlace");
        this.preComputeDuration = 0;
        this.update(took.toFixed(2));
    }
}