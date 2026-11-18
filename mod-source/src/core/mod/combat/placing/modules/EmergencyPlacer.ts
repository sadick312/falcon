import Actions from "@core/actions/Actions";
import { at } from "@utils/array/at";
import { getItem, LIST_ID_MAP } from "@constants/items";
import Player from "@entities/Player";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import { tickState } from "@core/TickState";
import PacketTracker from "@core/utils/PacketTracker";
import Menu from "@menu/Menu";
import Angle from "@placing/Angle";
import Placer from "@placing/utils/Placer";
import PlacementAdapters from "@placing/utils/PlacementAdapters";
import getDir from "@utils/angle/getDir";
import withinDist from "@utils/geometry/withinDist";

export type PriorityKind = "wall" | "spike" | "trap";

class PriorityRequest {
    kind: PriorityKind = "wall";
    reason = "";
    readonly spot = new Angle(0, 0, 0, 0, 0);
}

const MAX_PLACEMENTS_PER_TICK = 4;

/**
 * Offsets (radians) tried around the direction of the threat, closest to it first. ±1.4 is the first that clears a
 * wall/spike already placed straight at the threat (two ~50-scale items around us need ~1.2 rad between them).
 */
const SWEEP_OFFSETS = [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.4, -1.4];

const ACTIVITY: Readonly<Record<PriorityKind, string>> = {
    wall: "priorityPlaceWall",
    spike: "priorityPlaceSpike",
    trap: "priorityPlaceTrap"
};

/**
 * Placements other modules ask for this tick (Advanced Defence: emergency walls, spikes, traps). Requests are
 * checked when made and queued; PlacementSystem.main sends them first, before the hotkeys and Auto Place, through
 * the same Placer.place (building limit, usedAngles, 4-per-tick cap, marker). One request per kind per tick.
 * Everything here is gated by "defencePlacement", so with it off nothing is ever queued.
 */
export default class EmergencyPlacer extends Placer {
    private readonly queue = [new PriorityRequest(), new PriorityRequest(), new PriorityRequest()];
    private count = 0;
    /** The tick the queue belongs to; a queue from an earlier tick is dropped. */
    private queueTick = -1;
    /** The tick the queue was sent; requests after that are refused (they would never be sent). */
    private drainedTick = -1;

    private readonly placed = Array.from({ length: MAX_PLACEMENTS_PER_TICK }, () => new Angle(0, 0, 0, 0, 0));
    private placedCount = 0;

    /** Why the last priority placement was sent, for debugging. */
    lastReason = "";

    private static itemFor(player: Player, kind: PriorityKind): number | undefined {
        const id = kind === "wall" ? player.items[1] : kind === "spike" ? player.items[2] : player.items[4];
        if (id === undefined) return undefined;
        if (kind === "trap" && id !== LIST_ID_MAP.PIT_TRAP) return undefined;
        return id;
    }

    request(kind: PriorityKind, angle: number | null, reason: string): boolean {
        if (!Menu.getValue("defencePlacement")) return false;
        if (kind === "wall" && !Menu.getValue("defenceEmergencyWalls")) return false;
        if (kind === "spike" && !Menu.getValue("defenceEmergencySpikes")) return false;

        const tick = tickState.tick;
        if (this.drainedTick === tick) return false;
        if (this.queueTick !== tick) {
            this.queueTick = tick;
            this.count = 0;
        }

        for (let i = 0; i < this.count; i++) {
            if (at(this.queue, i).kind === kind) return true;
        }
        if (this.count >= this.queue.length) return false;

        const player = Client.player;
        const id = EmergencyPlacer.itemFor(player, kind);
        if (id === undefined || !player.items.includes(id)) return false;

        const limit = PlacementSystem.getPlaceLimit(id);
        if (limit !== undefined && (player.itemCounts[getItem(id).group.id] ?? 0) + 1 > limit) return false;

        const pending = this.count + 1;
        if (PlacementSystem.totalPlacements + pending > MAX_PLACEMENTS_PER_TICK) return false;
        if (PacketTracker.request("PLACE", pending) < pending) {
            if (__DEV__) Actions.skip("emergencyPlace: packet budget");
            return false;
        }

        const req = at(this.queue, this.count);
        if (!this.findSpot(player, id, angle, req.spot)) return false;

        req.kind = kind;
        req.reason = reason;
        this.count++;
        return true;
    }

    /**
     * Fills `out` with a free spot for item `id`: at `angle` when given; otherwise (spikes, traps) the best spot Auto
     * Place's graders picked this tick, else the free spot closest to the direction of the top threat.
     */
    private findSpot(player: Player, id: number, angle: number | null, out: Angle) {
        if (angle !== null) return this.trySpot(id, angle, out);

        if (PlacementSystem.AutoPlacer.findCachedSpot(id, out) && !this.shouldSkip(out) && !this.overlapsQueued(out)) return true;

        const target = PlacementAdapters.getTopThreat(Infinity);
        if (!target) return false;

        const base = getDir(target.real_position, player.real_position);
        for (let i = 0; i < SWEEP_OFFSETS.length; i++) {
            if (this.trySpot(id, base + (SWEEP_OFFSETS[i] ?? 0), out)) return true;
        }

        return false;
    }

    private trySpot(id: number, angle: number, out: Angle) {
        if (!PlacementSystem.getFreeSpot(id, angle, out)) return false;
        if (this.shouldSkip(out)) return false;
        return !this.overlapsQueued(out);
    }

    private overlapsQueued(spot: Angle) {
        for (let i = 0; i < this.count; i++) {
            const other = at(this.queue, i).spot;
            if (withinDist(other, spot, other.scale + spot.scale)) return true;
        }
        return false;
    }

    /** Whether `item` overlaps a priority placement sent this tick (Auto Place skips those spots). */
    overlapsPlaced(item: { x: number; y: number; scale: number }) {
        for (let i = 0; i < this.placedCount; i++) {
            const spot = at(this.placed, i);
            if (withinDist(spot, item, spot.scale + item.scale)) return true;
        }
        return false;
    }

    /** Sends this tick's queue. Called by PlacementSystem.main before anything else places. */
    execute(_player: Player) {
        this.placedCount = 0;
        const tick = tickState.tick;
        this.drainedTick = tick;

        const count = this.queueTick === tick ? this.count : 0;
        this.count = 0;
        if (count === 0) return;

        const allowed = PacketTracker.request("PLACE", count);
        for (let i = 0; i < count && i < allowed; i++) {
            if (PlacementSystem.totalPlacements >= MAX_PLACEMENTS_PER_TICK) break;

            const req = at(this.queue, i);
            const spot = req.spot;
            if (!ObjectManager.checkItem(spot.x, spot.y, spot.scale, spot.id)) continue;
            if (!this.place(spot)) continue;

            at(this.placed, this.placedCount++).redefine(spot.x, spot.y, spot.scale, spot.angle, spot.id);
            this.lastReason = req.reason;
            tickState.activityList.push(ACTIVITY[req.kind]);
        }
    }
}
