import CombatUtils from "@combat-utils/CombatUtils";
import { LIST_ID_MAP } from "@constants/items";
import withinDist from "@utils/geometry/withinDist";
import GameObject from "@constants/GameObject";
import Player from "@constants/Player";
import AttackManager from "@core/mod/combat/core/AttackManager";
import Angle from "@core/mod/combat/placing/Angle";
import { FinderOptions } from "@core/mod/combat/placing/AngleFinder";
import ModManager from "@core/ModManager";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import PacketTracker from "@core/utils/PacketTracker";
import Menu from "@menu/Menu";
import Placer, { PlacementTypes } from "@placing/utils/Placer";

export class Replacement {
    x: number = -1000000;
    y: number = -1000000;
    id: number = -1000000;
    scale: number = -1000000;
    tick: number = -1000000;
    angle: number = -1000000;

    copyFrom(item: Angle | Replacement) {
        this.x = item.x;
        this.y = item.y;
        this.angle = item.angle;
        this.id = item.id;
        this.scale = item.scale;
        this.tick = ModManager.tick;
    }
}

export default class AutoReplacer extends Placer {
    private replacementFinderOptions: FinderOptions = { grade: true, replace: true };
    private replacementHead = 0;

    replacements: Replacement[] = [
        new Replacement(), new Replacement(),
        new Replacement(), new Replacement()
    ];

    private appendReplacement(item: Angle | Replacement) {
        const replacement = this.replacements[this.replacementHead];
        this.replacementHead = (this.replacementHead + 1) % 4;
        replacement.copyFrom(item);
    }

    private peekAngles: Angle[] = [];

    // Keep only as many removal hints as can be used in a tick. Recompute
    // angles against the new world instead of retaining pooled angle records.
    private readonly pending: GameObject[] = [];
    private readonly pendingSid = new Float64Array(4);
    private pendingTick = -1;
    private pendingGeneration = -1;

    onRemoval(player: Player, obj: GameObject) {
        // request already includes upcoming baselines. Protect one additional
        // food burst outside the tick (FOOD and PLACE both cost three).
        const margin = PacketTracker.TOTAL_FOOD;
        const allowed = PacketTracker.request("PLACE", 4 + margin) - margin;
        if (allowed > 0) {
            this.execute(player, obj, false, allowed);
            return;
        }
        const tick = ModManager.tick;
        const generation = PacketTracker.generation;
        const pending = this.pending;
        if (this.pendingTick !== tick || this.pendingGeneration !== generation) {
            pending.length = 0;
            this.pendingGeneration = generation;
            this.pendingTick = tick;
        }
        // A repeated notification must not displace a different removal.
        for (let i = 0; i < pending.length; i++) {
            if (this.pendingSid[i] === obj.sid) {
                pending[i] = obj;
                return;
            }
        }
        if (pending.length >= this.pendingSid.length) return;
        this.pendingSid[pending.length] = obj.sid;
        pending.push(obj);
    }

    clearPending() {
        this.pending.length = 0;
    }

    flushPending(player: Player) {
        const count = this.pending.length;
        if (!count) return;
        try {
            if (this.pendingGeneration !== PacketTracker.generation || this.pendingTick + 1 !== ModManager.tick) return;
            const enemy = ModManager.enemyData.nearest;
            if (!enemy || !Menu.getValue("autoPlacing") || !Menu.getValue("replacer") ||
                player.items[4] !== LIST_ID_MAP.PIT_TRAP ||
                !withinDist(enemy.real_position, player.real_position, Number(Menu.getValue("autoPlaceRange")))) return;
            for (let i = 0; i < count; i++) {
                const obj = this.pending[i];
                if (obj.sid === this.pendingSid[i] && !obj.active && withinDist(obj, player.real_position, 200))
                    this.execute(player, obj);
            }
        } finally {
            this.clearPending();
        }
    }

    execute(player: Player, killedObject?: GameObject, peek?: boolean, limit = 4) {
        if (!player || player.health <= 0) return;
        const totalActions = PacketTracker.request("PLACE", limit);
        if (!totalActions) return;
        const options = this.replacementFinderOptions;
        options.obj = killedObject;

        const now = peek ? 0 : performance.now();
        const bestAngles = this.start(player, totalActions, options, peek);
        const len = bestAngles.length;
        if (!len) return;

        if (peek) {
            const peekAngles = this.peekAngles;
            for (let i = 0; i < len; i++) {
                peekAngles[i] = bestAngles[i];
            }

            if (peekAngles.length > len) peekAngles.length = len;
            return peekAngles;
        }

        let isSpikeTick = false;
        let placedAny = false;
        // The finder only sees the world: skip spots our earlier, not yet echoed placements are flying to.
        const inFlightUntil = Menu.getValue("placementConfirm") ? PlacementSystem.placementSeq : -1;
        for (let i = 0; i < len; i++) {
            const item = bestAngles[i];
            if (this.shouldSkip(item)) continue;
            if (inFlightUntil >= 0 && PlacementSystem.isInFlight(item.x, item.y, item.scale, inFlightUntil)) continue;
            if (!this.place(item, PlacementTypes.REPLACE)) continue;
            if (item.isSpike && item.spikeTick) isSpikeTick = true;

            this.appendReplacement(item);
            placedAny = true;
        }

        if (isSpikeTick && (CombatUtils.isAttackPrimary(player.weapons[0]) || Menu.getValue("appleAllowsLowDamagePri")))
            AttackManager.spikeTicker.consider = true;

        if (placedAny) ModManager.activityList.push("autoReplace");
        const took = performance.now() - now;
        this.update(took.toFixed(2));
    }
}