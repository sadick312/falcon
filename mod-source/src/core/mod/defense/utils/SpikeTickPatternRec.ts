import Client from "@core/Client";
import Menu from "@menu/Menu";

export interface ISpikeTickPatternRec {
    amount: number;
    resolveOccurances: number;
    hasOccuredBefore: boolean;
    currentMax: number;
    max: number;
    reset: boolean;
    resetTicks: number;
    lastOccured: number;
}

/** Spike-tick pattern recognition (menu "usePatternRec"): process() returns false when a predicted spike tick should be ignored. */
export default class SpikeTickPatternRec {
    static data: ISpikeTickPatternRec = {
        amount: 0,
        resolveOccurances: 0,
        hasOccuredBefore: false,
        reset: false,
        lastOccured: performance.now(),
        currentMax: 3,
        resetTicks: 0,
        max: 3
    };

    static process(reset: boolean = false) {
        if (!Menu.getValue("usePatternRec")) return true;

        const data = this.data;
        if (!reset && data.currentMax === 1 && Client.player.shameCount === 0) return true;

        if (reset) {
            data.resetTicks++;

            if (data.resetTicks >= 2) {
                data.amount = 0;
                data.currentMax = data.max;
                data.resolveOccurances = 0;
                data.hasOccuredBefore = false;
                data.reset = true;
                data.resetTicks = 0;
            }
            return true;
        }

        if (data.resolveOccurances > 0) {
            data.resolveOccurances--;
            return false;
        }

        data.amount++;
        data.reset = false;

        if (data.amount >= data.currentMax) {
            if (data.hasOccuredBefore) {
                data.currentMax = Math.max(data.currentMax - 1, 1);
                data.resolveOccurances = Math.floor(Math.random() * 2) + 1;
            } else {
                data.resolveOccurances = 1;
            }

            data.amount = 0;
            data.hasOccuredBefore = true;
        }

        return true;
    }
}
