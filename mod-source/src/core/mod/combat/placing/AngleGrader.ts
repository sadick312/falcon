import ModManager from "@core/ModManager";
import Angle from "@placing/Angle";
import type { FinderOptions } from "@placing/AngleFinder";
import SpikeGrader from "@placing/grader-modules/SpikeGrader";
import TrapGrader from "@placing/grader-modules/TrapGrader";

export default class AngleGrader {
    private static readonly spikeGrader = new SpikeGrader();
    private static readonly trapGrader = new TrapGrader();

    static beginBatch() {
        this.spikeGrader.beginBatch();
        this.trapGrader.beginBatch();
    }

    static grade(angleData: Angle, options: Readonly<FinderOptions>) {
        const nearby = ModManager.enemyData.nearby;
        const grader = angleData.isSpike ? this.spikeGrader : this.trapGrader;

        grader.prepare(angleData, nearby, !!options.preplace, options.obj);
        if (angleData.dontUse) return;

        const len = nearby.length;
        if (len === 1) return grader.grade(angleData, nearby[0]);

        for (let i = 0; i < len; i++) {
            grader.grade(angleData, nearby[i]);
            if (angleData.dontUse) return;
        }
    }

    static gradeSpikesBatch(
        angles: readonly Angle[],
        startIdx: number,
        endIdx: number,
        options: Readonly<FinderOptions>
    ) {
        const nearby = ModManager.enemyData.nearby;
        this.spikeGrader.gradeBatch(angles, startIdx, endIdx, nearby, !!options.preplace, options.obj);
    }
}