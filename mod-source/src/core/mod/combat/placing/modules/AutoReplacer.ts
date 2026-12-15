import CombatUtils from "@combat-utils/CombatUtils";
import GameObject from "@constants/GameObject";
import Player from "@constants/Player";
import AttackManager from "@core/mod/combat/core/AttackManager";
import Angle from "@core/mod/combat/placing/Angle";
import { FinderOptions } from "@core/mod/combat/placing/AngleFinder";
import ModManager from "@core/ModManager";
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

    execute(player: Player, killedObject?: GameObject, peek?: boolean) {
        if (!player || player.health <= 0) return;
        const totalActions = PacketTracker.request("PLACE", 4);
        if (!totalActions) return;
        this.replacementFinderOptions.obj = killedObject;

        const now = peek ? 0 : performance.now();
        const bestAngles = this.start(player, totalActions, this.replacementFinderOptions, peek);
        const len = bestAngles.length;
        if (!len) return;

        if (peek) {
            const peekAngles = this.peekAngles;
            peekAngles.length = len;

            for (let i = 0; i < len; i++) {
                peekAngles[i] = bestAngles[i];
            }

            return peekAngles;
        }

        let isSpikeTick = false;
        let placedAny = false;
        for (let i = 0; i < len; i++) {
            const item = bestAngles[i];
            if (this.shouldSkip(item) || !this.place(item, PlacementTypes.REPLACE)) continue;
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