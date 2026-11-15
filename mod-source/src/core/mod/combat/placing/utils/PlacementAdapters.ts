import Player from "@entities/Player";
import Client from "@core/Client";
import { tickState } from "@core/TickState";
import { Input } from "@ui/Input";
import getDistSq from "@utils/geometry/getDistSq";

/**
 * Guarded links from placement to modules other packages own (Package 2's threat ranking, Package 4's keybinds).
 * They are plugged in with `setThreatSource` / `setKeybinds` once those modules exist; until then placement
 * behaves exactly as before (nearest enemy, hard-coded keys).
 */

/** The placement hotkeys, with the keys they always had. Matches Package 4's `Keybinds` ids and defaults. */
const DEFAULT_KEYS = {
    macroSpawnPad: "KeyK",
    macroSeven: "KeyH",
    macroFood: "KeyQ",
    macroTrap: "KeyF",
    macroSpike: "KeyV"
} as const;

export type MacroKeyId = keyof typeof DEFAULT_KEYS;

export interface KeybindSource {
    isDown(id: MacroKeyId): boolean;
}

/** What placement needs from Package 2's `ThreatEntry`: the enemy it is about. */
export interface ThreatLike {
    readonly player?: Player | null;
}

export interface ThreatSource {
    /** Highest threat first. */
    getRankedThreats(): readonly ThreatLike[];
}

export default class PlacementAdapters {
    private static keybinds: KeybindSource | null = null;
    private static threats: ThreatSource | null = null;

    static setKeybinds(source: KeybindSource | null) {
        this.keybinds = source;
    }

    static setThreatSource(source: ThreatSource | null) {
        this.threats = source;
    }

    static isKeyDown(id: MacroKeyId): boolean {
        const keybinds = this.keybinds;
        if (keybinds) return keybinds.isDown(id);
        return !!Input.keys[DEFAULT_KEYS[id]];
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
