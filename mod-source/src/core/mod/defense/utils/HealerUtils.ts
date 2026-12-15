import ScriptConfig from "@utils/config/ScriptConfig";

export default class HealerUtils {
    static readonly RELOAD_BUFFER = 0.9;

    /**
     * Weapon is a threat once it is ready by the next server tick (reload grows SERVER_UPDATE_SPEED / speed per tick).
     * A flat 0.9 missed 300-400 ms weapons (katana at .74, great hammer at .83 hit next tick); slow weapons keep the 0.9 lead.
     */
    static isReloadThreat(reload: number, speed: number) {
        if (!(speed > 0)) return reload >= this.RELOAD_BUFFER; // unknown speed: NaN would silently drop the threat
        return reload >= Math.min(this.RELOAD_BUFFER, 1 - ScriptConfig.SERVER_UPDATE_SPEED / speed - 1e-6);
    }

    static isFood(id: number) {
        return id === 0 || id === 1 || id === 2;
    }

    static getFoodValue(foodId: number) {
        if (foodId === 0) return 20;
        if (foodId === 1) return 40;
        return 30;
    }

    static getFoodCost(foodId: number) {
        if (foodId === 0) return 10;
        if (foodId === 1) return 15;
        return 25;
    }
}