import { at } from "@utils/array/at";
import CombatUtils from "@combat-utils/CombatUtils";
import GameObject from "@constants/GameObject";
import { LIST_ID_MAP } from "@constants/items";
import Player from "@entities/Player";
import AttackManager from "@core/mod/combat/core/AttackManager";
import Angle from "@core/mod/combat/placing/Angle";
import { FinderOptions } from "@core/mod/combat/placing/AngleFinder";
import { tickState } from "@core/TickState";
import PacketTracker from "@core/utils/PacketTracker";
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
        // The overlap check (PlacerUtils.filterOverlapWithReplacements) adds this to the spot's size; left at the
        // -1000000 default, the sum squared made every spot on the map overlap for 3 ticks.
        this.scale = item.scale;
        this.tick = tickState.tick;
    }
}

export default class AutoReplacer extends Placer {
    private replacementFinderOptions: FinderOptions = { grade: true, replace: true };
    private replacementHead = 0;

    replacements: Replacement[] = [new Replacement(), new Replacement(), new Replacement(), new Replacement()];

    private appendReplacement(item: Angle | Replacement) {
        const replacement = at(this.replacements, this.replacementHead);
        this.replacementHead = (this.replacementHead + 1) % 4;
        replacement.copyFrom(item);
    }

    private peekAngles: Angle[] = [];

    /** With `peek`, returns the angles it would place at instead of placing; otherwise places and returns undefined. */
    execute(player: Player, killedObject?: GameObject, peek?: boolean): Angle[] | undefined {
        this.replacementFinderOptions.obj = killedObject;
        // No pit trap in the trap slot (e.g. a boost pad): spikes only.
        this.replacementFinderOptions.spike = player.items[4] !== LIST_ID_MAP.PIT_TRAP;

        const now = performance.now();
        const bestAngles = this.start(player, 4, this.replacementFinderOptions, peek);
        if (!bestAngles.length) return;

        let isSpikeTick = false;
        const totalActions = PacketTracker.request("PLACE", 4);
        const len = Math.min(bestAngles.length, totalActions);

        if (peek) {
            this.peekAngles.length = len;
            for (let i = 0; i < len; i++) {
                this.peekAngles[i] = at(bestAngles, i);
            }

            return this.peekAngles;
        }

        for (let i = 0; i < len; i++) {
            const item = bestAngles[i];
            if (item === undefined) continue;
            if (this.shouldSkip(item)) continue;
            // Nothing sent (building limit, item not owned): don't block the spot or plan a spike tick on it.
            if (!this.place(item, PlacementTypes.REPLACE)) continue;
            if (item.isSpike && item.spikeTick) isSpikeTick = true;

            this.appendReplacement(item);
        }

        if (isSpikeTick && CombatUtils.isAttackPrimary(player.weapons[0] ?? NaN)) AttackManager.spikeTicker.consider = true;

        tickState.activityList.push("autoReplace");
        const took = performance.now() - now;
        this.update(took);
        return undefined;
    }
}
