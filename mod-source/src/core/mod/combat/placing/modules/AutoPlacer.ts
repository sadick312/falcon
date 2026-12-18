import { LIST_ID_MAP } from "@constants/items";
import Player from "@constants/Player";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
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
    private scheduled?: PreplacementQueue;
    private scheduledPlayer?: Player;
    private scheduledTarget?: number;
    private originX = 0;
    private originY = 0;
    private deadline = 0;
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
        if (this.scheduled) TaskScheduler.cancel(this.fire);
        this.release();
    }

    reset() {
        this.releasePlan();
        this.cancelReservation();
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

    private executePreplaceBatch(arr: Preplacement[], count: number, planSeq: number, timing: "immediate" | "delayed" | "recovered") {
        const player = Client.player;
        if (!Client.alive || !player || player.health <= 0) return;

        // A replacement (socket handler) or another placer may have taken the spot while this batch waited
        const batchSeq = PlacementSystem.placementSeq;
        const recovered = timing === "recovered";
        let placedAny = false;
        try {
            for (let i = 0; i < count; i++) {
                const item = arr[i];
                if (this.shouldSkip(item)) continue;
                if (PlacementSystem.overlapsRecentPlacement(item.x, item.y, item.scale, planSeq, batchSeq)) continue;
                if (recovered && !ObjectManager.checkItem(item.x, item.y, item.scale, item.id)) continue;
                if (this.place(item, item.predict ? PlacementTypes.PREDICTIVE : PlacementTypes.PREPLACE)) {
                    placedAny = true;
                    if (recovered) PlacementSystem.totalPlacements++;
                }
            }
        } finally {
            // In-tick batches share the final weapon and aim restore with later placements.
            if (timing === "delayed" && placedAny) {
                PlacementSystem.flushWeaponReselect();
                ModManager.updateDirection(true);
            }
            if (recovered && !placedAny) ModManager.brainState.preplaceDrops++;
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
            this.executePreplaceBatch(arr, count, planSeq, "immediate");
            return;
        }

        this.cancelReservation();
        this.scheduled = preplacement;
        const player = Client.player;
        this.scheduledPlayer = player;
        this.scheduledTarget = ModManager.enemyData.nearest?.sid;
        this.originX = player.real_position.x;
        this.originY = player.real_position.y;
        this.deadline = performance.now() + waitMs;
        this.reservedCount = count;
        this.reservationTrackerGeneration = PacketTracker.generation;
        PacketTracker.use("PLACE", count);
        TaskScheduler.setTimeout(this.fire, waitMs, this.release);
    }

    private readonly release = () => {
        this.scheduled = undefined;
        this.scheduledPlayer = undefined;
        this.releaseReservation();
    };

    private readonly fire = () => {
        try {
            this.finishPending(false);
        } finally {
            this.release();
        }
    };

    private finishPending(recover: boolean) {
        const batch = this.scheduled;
        if (!batch) return;
        const player = Client.player;
        if (this.reservationTrackerGeneration !== PacketTracker.generation || player !== this.scheduledPlayer ||
            !Client.alive || !player || player.health <= 0 || !Menu.getValue("autoPlacing") ||
            batch.tick + Number(recover) !== ModManager.tick || batch.count !== this.reservedCount ||
            (recover && (Math.abs(this.deadline - performance.now()) > 4 ||
                this.scheduledTarget !== ModManager.enemyData.nearest?.sid ||
                player.real_position.x !== this.originX || player.real_position.y !== this.originY))) {
            ModManager.brainState.preplaceDrops++;
            return;
        }
        this.executePreplaceBatch(batch.placements, batch.count, batch.planSeq ?? 0, recover ? "recovered" : "delayed");
    }

    preStart(player: Player) {
        this.releasePlan();
        this.planSeq = PlacementSystem.placementSeq;
        if (this.scheduled) {
            try {
                this.finishPending(true);
            } finally {
                this.cancelReservation();
            }
        }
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
        const preplacer = !!Menu.getValue("preplacer");
        this.finderOptions.preplace = preplacer;

        const bestAngles = this.start(player, 4, this.finderOptions);
        const preplacement = this.potentialPreplacements;
        const count = bestAngles.length;
        this.cachedBestAnglesCount = count;

        const shouldTick = ModManager.tick % 2 === 0 || !Menu.getValue("twoTickPlacements");
        let requirePadding = 0;

        for (let i = 0; i < count; i++) {
            const item = bestAngles[i];
            const cached = this.cachedBestAngles[i];
            cached.redefine(item.x, item.y, item.scale, item.angle, item.id, item.preplace, item.predict);
            cached.spikeTick = item.spikeTick;
            cached.appleInsta = item.appleInsta;
            cached.shameGrind = item.shameGrind;
            if (item.preplace || item.predict) requirePadding++;
        }

        this.shouldTick = shouldTick;
        this.requested = shouldTick ? count : requirePadding;
        this.padding = requirePadding;
        const prioritize = Menu.getValue("prioritizeCombatPlacements");
        const totalActions = requirePadding || prioritize ? PacketTracker.request("PLACE", this.requested, requirePadding) : 0;
        if (prioritize && totalActions > 0) {
            this.planReserved = totalActions;
            this.planGeneration = PacketTracker.generation;
            PacketTracker.use("PLACE", totalActions);
        }
        let counted = 0;
        for (let i = 0; i < count && counted < totalActions; i++) {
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
        const batch = this.preplacements[currentIndex];
        batch.count = 0;
        batch.planSeq = this.planSeq;
        // Placed between planning (preStart) and now: macros, MultiTrapRingPlacer, replacements.
        const executeSeq = PlacementSystem.placementSeq;
        this.preplacementsBufferHead = (currentIndex + 1) % this.preplacements.length;
        // Macros and healing run between planning and execution.
        const remaining = Math.min(this.requested, 4 - PlacementSystem.totalPlacements);
        const totalActions = PacketTracker.request("PLACE", remaining, this.padding);
        // Placements from earlier ticks the server hasn't echoed yet (the finder can't see them; usedAngles
        // stops covering them once we move). Own picks of this batch are left out: overlap is a fallback there.
        const inFlightUntil = Menu.getValue("placementConfirm") ? executeSeq : -1;
        let executedCount = 0;
        for (let i = 0; i < bestAnglesCount; i++) {
            if (executedCount >= totalActions) break;
            const item = bestAngles[i];
            const delayed = item.preplace || item.predict;
            if (!delayed && !this.shouldTick) continue;
            if (this.shouldSkip(item)) continue;
            if (PlacementSystem.overlapsRecentPlacement(item.x, item.y, item.scale, this.planSeq, executeSeq)) continue;
            if (inFlightUntil >= 0 && PlacementSystem.isInFlight(item.x, item.y, item.scale, inFlightUntil)) continue;

            if (delayed) {
                if (!PlacementSystem.hasRoom(item.id) || !PlacementSystem.canAfford(item.id)) continue;
                hasPreplacements = true;
                this.updatePreplacement(currentIndex, item);
                executedCount++;
                continue;
            }

            if (this.place(item)) executedCount++;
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
