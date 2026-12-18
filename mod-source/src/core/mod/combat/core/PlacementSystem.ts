import GameObject from "@constants/GameObject";
import items from "@constants/items";
import Client, { Marker } from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import CombatController from "@core/mod/combat/core/CombatController";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import ModManager from "@core/ModManager";
import SocketListener from "@core/socket/SocketListener";
import PingTracker from "@core/mod/utils/PingTracker";
import PacketTracker from "@core/utils/PacketTracker";
import TickArbiter, { ArbiterPriority, ArbiterSlot } from "@core/utils/TickArbiter";
import Menu from "@menu/Menu";
import Angle from "@placing/Angle";
import AutoMiller from "@placing/modules/AutoMiller";
import AutoPlacer, { Preplacement } from "@placing/modules/AutoPlacer";
import AutoReplacer, { Replacement } from "@placing/modules/AutoReplacer";
import MultiTrapRingPlacer from "@placing/modules/MultiTrapRingPlacer";
import { PlacementType, PlacementTypes } from "@placing/utils/Placer";
import PlacerUtils from "@placing/utils/PlacerUtils";
import PacketMap from "@root/utils/socket/PacketMap";
import { Input } from "@ui/Hook";
import ScriptConfig from "@utils/config/ScriptConfig";
import placeDistance from "@utils/geometry/placeDistance";

export class Placement {
    tick: number = -1000000;
    angle: number = -1000000;

    redefine(angle: number, tick: number) {
        this.angle = angle;
        this.tick = tick;
    }
}

export default class PlacementSystem {
    static AutoPlacer = new AutoPlacer();
    static AutoReplacer = new AutoReplacer();
    static MultiTrapRingPlacer = new MultiTrapRingPlacer();

    private static placementBlock = { x: -111000, y: -111000, scale: 0, untilTick: -1 };

    static getTrapPlacementBlock(): Readonly<typeof PlacementSystem.placementBlock> {
        return this.placementBlock;
    }

    private static macro(limit: number) {
        const keys = Input.keys;
        if (!keys.KeyK && !keys.KeyH && !keys.KeyQ && !keys.KeyF && !keys.KeyV) return;
        const before = this.totalPlacements;

        const player = Client.player;
        const angle = keys.KeyK || keys.KeyH || keys.KeyF || keys.KeyV ? Input.getAttackDir() : 0;
        const activityList = ModManager.activityList;

        if (keys["KeyK"] && player.items.includes(20)) {
            const totalAllowedActions = PacketTracker.request("PLACE", 4);
            const len = Math.min(limit, totalAllowedActions);
            let placedK = false;

            for (let i = 0; i < len; i++) {
                if (this.checkPlace(20, angle + (Math.PI / 2) * i)) {
                    this.totalPlacements++;
                    placedK = true;
                }
            }

            if (placedK) activityList.push("macroKeyK");
        }

        if (!keys.KeyH && !keys.KeyQ && !keys.KeyF && !keys.KeyV) return;

        const sevenSlotId = keys["KeyH"] ? PlacerUtils.placeSevenSlot(player) : undefined;
        const foodId = player.items[0];
        const trapId = player.items[4];
        const spikeId = player.items[2];

        const useH = keys["KeyH"] && typeof sevenSlotId === "number";
        // AutoHealer already ate this tick (DefenseSystem.respond runs first) or we are full: one more food only
        // wastes food and a PLACE slot, and eating again right after a hit raises shame.
        const useQ = keys["KeyQ"] && typeof foodId === "number" &&
            !DefenseSystem.alreadyHealed && player.health < player.maxHealth;
        const useF = keys["KeyF"] && typeof trapId === "number";
        const useV = keys["KeyV"] && typeof spikeId === "number";

        const requested = (useH ? 1 : 0) + (useQ ? 1 : 0) + (useF ? 1 : 0) + (useV ? 1 : 0);
        if (requested === 0) return;

        let remaining = PacketTracker.request("PLACE", Math.min(requested, limit - (this.totalPlacements - before)));
        if (remaining <= 0) return;

        if (useH && this.checkPlace(sevenSlotId, angle)) {
            this.totalPlacements++;
            remaining--;
            activityList.push("macroKeyH");
        }

        if (useQ && remaining > 0 && this.tryPlace(foodId, ModManager.getAttackDir())) {
            this.totalPlacements++;
            remaining--;
            activityList.push("macroKeyQ");
        }

        if (useF && remaining > 0 && this.checkPlace(trapId, angle)) {
            this.totalPlacements++;
            remaining--;
            activityList.push("macroKeyF");
        }

        if (useV && remaining > 0 && this.checkPlace(spikeId, angle)) {
            this.totalPlacements++;
            remaining--;
            activityList.push("macroKeyV");
        }
    }

    static blockTrapPlacement(gameObject: GameObject, ticks: number = 2) {
        this.placementBlock.x = gameObject.x;
        this.placementBlock.y = gameObject.y;
        this.placementBlock.scale = gameObject.scale;
        this.placementBlock.untilTick = Math.max(this.placementBlock.untilTick, ModManager.tick + ticks);
    }

    private static bufferAngle = new Angle(0, 0, 0, 0, 0);

    /** We hold enough of every resource in the item's cost (`req` pairs, e.g. ["wood", 4]); the server ignores a place we can't pay for.
     *  Sandbox (unlimitedBuilds) servers ignore build caps and may not charge, so never block there. */
    static canAfford(id: number) {
        const item = items.list[id];
        if (!item) return false;
        if (Client.unlimitedBuilds) return true;

        const req = item.req;
        const player = Client.player;
        if (!player) return false;
        for (let i = 0; i < req.length; i += 2) {
            const key = req[i];
            const cost = req[i + 1];
            if ((key !== "food" && key !== "wood" && key !== "stone") || typeof cost !== "number") return false;
            if (!(player[key] >= cost + (this.spent[key] ?? 0))) return false;
        }
        return true;
    }

    static checkPlace(id: number, angle: number = Input.getAttackDir()): boolean {
        const player = Client.player;

        if (!player || !player.items.includes(id)) return false;
        if (!this.canAfford(id)) return false;

        const item = items.list[id];
        if (!Number.isFinite(angle) || !this.hasRoom(id)) return false;
        const realPos = player.real_position;

        const tmpScale = placeDistance(item);
        const tmpX = realPos.x + Math.cos(angle) * tmpScale;
        const tmpY = realPos.y + Math.sin(angle) * tmpScale;

        // A higher-priority placer may already have sent this spot in the same burst.
        if (this.overlapsRecentPlacement(tmpX, tmpY, item.scale, this.batchStartSeq)) return false;
        // ...or in an earlier tick, and the server hasn't echoed it yet (mills/grinder/macros vs AutoPlacer).
        if (Menu.getValue("placementConfirm") && this.isInFlight(tmpX, tmpY, item.scale)) return false;
        if (!ObjectManager.checkItem(tmpX, tmpY, item.scale, id)) return false;
        this.bufferAngle.redefine(tmpX, tmpY, item.scale, angle, id);

        this.place(id, angle);
        if (!this.sentPlacement) return false;
        this.sendMarker(this.bufferAngle, PlacementTypes.NORMAL);
        return true;
    }

    static hasRoom(id: number) {
        const group = items.list[id]?.group;
        return !!group && (Client.player.itemCounts[group.id] ?? 0) + (this.pendingCounts[group.id] ?? 0) < Client.getItemLimit(group);
    }

    // place() returns a group count, including 0 on successful unlimited builds.
    static tryPlace(id: number, angle: number) {
        this.place(id, angle);
        return this.sentPlacement;
    }

    static place(id: number, angle: number = Input.getAttackDir(), itemCount?: number) {
        this.sentPlacement = false;
        if (!Number.isFinite(angle)) return 0;
        const player = Client.player;
        const item = items.list[id];
        if (!item || !player.items.includes(id)) return 0;

        const groupId = item.group.id;
        const limit = Client.getItemLimit(item.group);
        let count = 0;
        if (limit !== Infinity) {
            count = Math.max(itemCount ?? 0, (player.itemCounts[groupId] ?? 0) + (this.pendingCounts[groupId] ?? 0));
            if (count + 1 > limit) return limit;
        }

        // can't pay for it: don't spend 3 packets on a place the server ignores (count stays as it was)
        if (!this.canAfford(id)) return count;
        if (limit !== Infinity) count++;

        if (groupId === 0) {
            TickArbiter.observe(ArbiterSlot.HELD_ITEM, ArbiterPriority.SURVIVE, "heal");
        } else if (groupId === 2 || groupId === 4) {
            TickArbiter.observe(ArbiterSlot.HELD_ITEM, ArbiterPriority.TRAP, "place");
        } else {
            TickArbiter.observe(ArbiterSlot.HELD_ITEM, ArbiterPriority.UTILITY, "place_util");
        }

        // Selecting the item still held after a failed use puts it away (the hit would swing the weapon): re-select the weapon first
        const firstInBatch = !this.weaponReselectPending;
        if (firstInBatch && player.buildIndex === id) CombatController.selectWeapon(Client.weaponIndex, true, true);
        else if (this.weaponReselectPending && this.lastPlacedId === id) this.flushWeaponReselect();

        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SELECT_TO_BUILD, id, false);
        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SEND_HIT, 1, angle);
        this.aimDirty = true;
        this.lastPlacedId = id;

        this.sentPlacement = true;
        if (!Client.unlimitedBuilds) {
            this.pendingCounts[groupId] = (this.pendingCounts[groupId] ?? 0) + 1;
            const req = item.req;
            const spent = this.spent;
            for (let i = 0; i < req.length; i += 2) {
                const key = req[i] as string;
                const cost = req[i + 1] as number;
                const previous = spent[key] ?? 0;
                if (!(previous > 0)) this.spentKeys.push(key);
                spent[key] = previous + cost;
            }
        }
        this.weaponReselectPending = true;
        if (firstInBatch) {
            queueMicrotask(this.clearBatch);
            queueMicrotask(this.flushWeaponReselect);
        }
        return count;
    }

    // Measured on moomodding (2026-12-10): a used item puts the weapon back in hand by itself, a failed one stays held,
    // selecting a different item switches to it, and selecting the held item again puts it away.
    // So the weapon re-select is skipped when a different item comes next, and sent once when the run ends.
    private static weaponReselectPending = false;
    private static lastPlacedId = -1;
    private static sentPlacement = false;
    static aimDirty = false;

    // Only reserve within this synchronous burst. Server inventory stays authoritative.
    private static batchStartSeq = 0;
    private static readonly pendingCounts: number[] = [];
    private static readonly spent: Record<string, number> = Object.create(null);
    private static readonly spentKeys: string[] = [];
    private static clearBatch() {
        PlacementSystem.batchStartSeq = PlacementSystem.placementSeq;
        PlacementSystem.pendingCounts.fill(0);
        const spent = PlacementSystem.spent;
        const keys = PlacementSystem.spentKeys;
        for (let i = 0; i < keys.length; i++) {
            spent[keys[i]] = 0;
        }
        keys.length = 0;
    }

    static flushWeaponReselect = () => {
        if (!PlacementSystem.weaponReselectPending) return;
        PlacementSystem.weaponReselectPending = false;
        CombatController.selectWeapon();
    };

    private static readonly MAX_MARKERS = 64;
    private static markerOverwriteIdx = 0;

    static addMarkerRaw(x: number, y: number, angle: number, id: number, placementType: PlacementType) {
        const markers = Client.markers;
        for (let i = 0; i < markers.length; i++) {
            const marker = markers[i];

            if (marker && !marker.active) {
                marker.redefine(x, y, angle, id, placementType);
                return;
            }
        }

        if (markers.length >= PlacementSystem.MAX_MARKERS) {
            const slot = markers[PlacementSystem.markerOverwriteIdx % PlacementSystem.MAX_MARKERS];
            PlacementSystem.markerOverwriteIdx = (PlacementSystem.markerOverwriteIdx + 1) % PlacementSystem.MAX_MARKERS;
            if (slot) {
                slot.redefine(x, y, angle, id, placementType);
                return;
            }
        }

        markers.push(new Marker(x, y, angle, id, placementType));
    }

    static addMarker(angleData: Angle | Replacement | Preplacement, placementType: PlacementType) {
        PlacementSystem.addMarkerRaw(
            angleData.x,
            angleData.y,
            angleData.angle,
            angleData.id,
            placementType
        );
    }

    static sendMarker(angleData: Angle | Replacement | Preplacement, placementType: PlacementType) {
        this.addMarker(angleData, placementType);
        this.recordPlacement(angleData.x, angleData.y, angleData.scale, angleData.id);

        // allows the packet replayer to show where our player wanted to place
        SocketListener.logPacket(
            PacketMap.CUSTOM_PACKETS.SERVER_TO_CLIENT.ADD_PLACEMENT_MARKER,
            [angleData.x, angleData.y, angleData.angle, angleData.id, placementType]
        );
    }

    // Every building we sent, until the server's ADD_OBJECT can reach us (one RTT + a tick).
    // Placers plan against ObjectManager, which can't see these yet: without this, AutoPlacer's plan (made
    // in preStart) lands on a trap MultiTrapRingPlacer placed later in the same tick, MultiTrapRingPlacer
    // re-places a ring trap that is still in flight, and a preplace lands on a replacement placed between
    // ticks. Each of those costs packets for a place the server rejects (spot taken).
    private static readonly RECENT_CAPACITY = 32;
    // `sid`: the server object that confirmed the record (>= 0), or one of the states below.
    static readonly recentPlacements = Array.from({ length: this.RECENT_CAPACITY }, () => ({ x: 0, y: 0, scale: 0, id: -1, tick: -Infinity, seq: 0, sid: -2 }));
    private static readonly PENDING = -1;
    private static readonly CLOSED = -2;
    private static readonly REJECTED = -3;
    /** A confirmation arriving this many ticks late still counts (and undoes the "rejected" count). */
    private static readonly LATE_CONFIRM_TICKS = 20;
    private static recentHead = 0;
    /** Increases with every recorded placement, so a planner can ask "placed since I planned?". */
    static placementSeq = 0;
    /** Since the last `!place`: buildings sent, echoed back by the server, and never echoed (rejected). */
    static readonly placementStats = { sent: 0, confirmed: 0, rejected: 0 };

    static recordPlacement(x: number, y: number, scale: number, id: number) {
        const slot = this.recentPlacements[this.recentHead];
        this.recentHead = (this.recentHead + 1) % this.RECENT_CAPACITY;
        slot.x = x;
        slot.y = y;
        slot.scale = scale;
        slot.id = id;
        slot.tick = ModManager.tick;
        slot.seq = ++this.placementSeq;
        slot.sid = this.PENDING;
        this.placementStats.sent++;
    }

    /** The server added one of our buildings: match it to the placement we sent for it. */
    static confirmPlacement(obj: { x: number; y: number; id: number; sid: number }) {
        const minTick = ModManager.tick - this.LATE_CONFIRM_TICKS;
        const recent = this.recentPlacements;
        let best: typeof recent[number] | undefined;
        let bestDistSq = Infinity;
        for (let i = 0; i < recent.length; i++) {
            const r = recent[i];
            if (r.id !== obj.id || r.tick < minTick || (r.sid !== this.PENDING && r.sid !== this.REJECTED)) continue;
            // The server places from its own copy of our position, so allow up to one building scale of drift.
            const dx = r.x - obj.x;
            const dy = r.y - obj.y;
            const distSq = dx * dx + dy * dy;
            if (distSq < r.scale * r.scale && distSq < bestDistSq) {
                best = r;
                bestDistSq = distSq;
            }
        }
        if (!best) return;
        if (best.sid === this.REJECTED) this.placementStats.rejected--;
        best.sid = obj.sid;
        this.placementStats.confirmed++;
    }

    /** Count placements whose echo window ended without a confirmation. Once per tick. */
    private static sweepRejected() {
        const minTick = ModManager.tick - this.inFlightTicks();
        const recent = this.recentPlacements;
        for (let i = 0; i < recent.length; i++) {
            const r = recent[i];
            if (r.sid !== this.PENDING || r.tick >= minTick) continue;
            r.sid = this.REJECTED;
            this.placementStats.rejected++;
        }
    }

    /**
     * A placement we sent (up to `untilSeq`) that the server has not echoed yet overlaps (x, y, scale).
     * Unlike overlapsRecentPlacement, confirmed placements don't count: the world already shows them.
     */
    static isInFlight(x: number, y: number, scale: number, untilSeq = Infinity) {
        const minTick = ModManager.tick - this.inFlightTicks();
        const recent = this.recentPlacements;
        for (let i = 0; i < recent.length; i++) {
            const r = recent[i];
            if (r.sid !== this.PENDING || r.tick < minTick || r.seq > untilSeq) continue;
            const dx = r.x - x;
            const dy = r.y - y;
            const reach = r.scale + scale;
            if (dx * dx + dy * dy < reach * reach) return true;
        }
        return false;
    }

    /** `!place` chat report; resets the counters so the next report covers a fresh window. */
    static placementReport() {
        const s = this.placementStats;
        const decided = s.confirmed + s.rejected;
        const rate = decided ? (s.confirmed / decided * 100).toFixed(1) + "%" : "n/a";
        const report = `Placements: ${s.sent} sent, ${s.confirmed} confirmed, ${s.rejected} rejected, valid ${rate}`;
        s.sent = s.confirmed = s.rejected = 0;
        return report;
    }

    /** Ticks a placement can be in flight: our packet plus the server's echo. */
    static inFlightTicks() {
        const ticks = 1 + Math.ceil(PingTracker.getSmoothedPing() / ScriptConfig.SERVER_UPDATE_SPEED);
        return Number.isFinite(ticks) ? Math.min(6, Math.max(2, ticks)) : 2;
    }

    /**
     * A placement we sent (after `sinceSeq`) and that the world may not show yet overlaps (x, y, scale).
     * `sinceSeq` = 0 checks everything still in flight; `untilSeq` leaves out the caller's own batch
     * (a placer may overlap its own picks on purpose, as a fallback if the first one is rejected).
     */
    static overlapsRecentPlacement(x: number, y: number, scale: number, sinceSeq = 0, untilSeq = Infinity) {
        if (sinceSeq >= untilSeq || sinceSeq >= this.placementSeq) return false;

        const minTick = ModManager.tick - this.inFlightTicks();
        const recent = this.recentPlacements;
        // Newest first. Reset expires ticks but preserves sequence order and the write head.
        let index = this.recentHead;
        for (let i = 0; i < recent.length; i++) {
            if (--index < 0) index = recent.length - 1;
            const r = recent[index];
            if (r.seq <= sinceSeq) break;
            if (r.seq > untilSeq || r.tick < minTick) continue;
            const dx = r.x - x;
            const dy = r.y - y;
            const reach = r.scale + scale;
            if (dx * dx + dy * dy < reach * reach) return true;
        }
        return false;
    }

    static bestAngles: Angle[] = [];
    static bestAnglesSet = new Set<Angle>();
    static angleCandidates: Angle[] = [];

    static usedAngles: Placement[] = Array.from({ length: 64 }, () => new Placement());
    static usedAnglesCount = 0;
    static usedAnglesHead = 0;
    static totalPlacements = 0;

    static reset() {
        this.AutoPlacer.reset();
        this.AutoReplacer.clearPending();
        this.MultiTrapRingPlacer.reset();
        for (const replacement of this.AutoReplacer.replacements) replacement.tick = -Infinity;
        this.usedAnglesCount = this.usedAnglesHead = this.totalPlacements = 0;
        this.lastPlacedId = -1;
        this.sentPlacement = false;
        this.aimDirty = false;
        this.placementBlock.untilTick = -1;
        this.weaponReselectPending = false;
        for (const recent of this.recentPlacements) {
            recent.tick = -Infinity;
            // Outcome unknown after death/disconnect: neither confirmed nor rejected.
            recent.sid = this.CLOSED;
        }
        this.clearBatch();
    }

    static main() {
        const player = Client.player;

        this.sweepRejected();
        if (player.health <= 0) return;

        const grinding = CombatController.currentMode === "autogrind";
        const priority = Menu.getValue("prioritizeCombatPlacements");
        if (priority && !grinding) this.AutoPlacer.execute(player);
        this.macro(priority ? 4 - this.totalPlacements : Infinity);
        if (grinding) return;

        this.AutoReplacer.flushPending(player);
        this.MultiTrapRingPlacer.execute(player);
        if (!priority) this.AutoPlacer.execute(player);
        AutoMiller.main();
    }
}