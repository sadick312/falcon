import { tickState } from "@core/TickState";
import Menu from "@menu/Menu";

/**
 * Peaceful Until Attacked (off by default): attack modules (instas, One Tick, knockbacks, auto hits) and Auto Push
 * stay quiet until we take damage with an enemy player nearby. From then on they work as usual for the rest of
 * that life. Defense, healing, placing and breaking traps are never held back.
 */
export default class PeacefulMode {
    /** We were hurt with an enemy close during this life. */
    static provoked = false;

    /** Called when we spawn and when a new connection starts. */
    static reset() {
        this.provoked = false;
    }

    /**
     * Our health dropped. The bull helmet's own drain doesn't count. Damage with no enemy player nearby (an animal, a
     * lone spike) doesn't either.
     */
    static onOwnDamage(isBullDrain: boolean) {
        if (isBullDrain || this.provoked) return;
        if (tickState.enemyData.nearby.length > 0) this.provoked = true;
    }

    static blocksAttacks() {
        return !this.provoked && !!Menu.getValue("peacefulUntilAttacked");
    }
}
