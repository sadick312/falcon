import Player from "@entities/Player";
import Client from "@core/Client";
import { tickState } from "@core/TickState";
import Keybinds, { type KeybindId } from "@menu/Keybinds";
import getDistSq from "@utils/geometry/getDistSq";

/**
 * Links from placement to modules other packages own. Keys come from Package 4's Keybinds (defaults K/H/Q/F/V, as
 * before); `setKeybinds` overrides it (tests). The threat ranking is plugged in by Package 2 with `setThreatSource`
 * (not imported here: DefenceController imports PlacementSystem); without it the nearest enemy is used.
 */

interface KeybindSource {
    isDown(id: KeybindId): boolean;
}

/** What placement needs from Package 2's `ThreatEntry`: the enemy it is about. */
interface ThreatLike {
    readonly player?: Player | null;
}

interface ThreatSource {
    /** Highest threat first. */
    getRankedThreats(): readonly ThreatLike[];
}

export default class PlacementAdapters {
    private static keybinds: KeybindSource = Keybinds;
    private static threats: ThreatSource | null = null;

    /** Overrides the key source; null goes back to Keybinds. */
    static setKeybinds(source: KeybindSource | null) {
        this.keybinds = source ?? Keybinds;
    }

    static setThreatSource(source: ThreatSource | null) {
        this.threats = source;
    }

    static isKeyDown(id: KeybindId): boolean {
        return this.keybinds.isDown(id);
    }

    /**
     * The highest-ranked threat within `maxDistSq` of us, or, without a threat source (or none of its threats in range),
     * the nearest enemy when it is in range. Null when neither is.
     */
    static getTopThreat(maxDistSq: number): Player | null {
        const myPos = Client.player.real_position;
        const threats = this.threats;

        if (threats) {
            const ranked = threats.getRankedThreats();
            for (let i = 0, len = ranked.length; i < len; i++) {
                const enemy = ranked[i]?.player;
                if (enemy && getDistSq(enemy.real_position, myPos) <= maxDistSq) return enemy;
            }
        }

        const nearest = tickState.enemyData.nearest;
        if (nearest && getDistSq(nearest.real_position, myPos) <= maxDistSq) return nearest;
        return null;
    }
}
