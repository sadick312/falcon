import Player from "@constants/Player";
import Angle from "@core/mod/combat/placing/Angle";
import Grader from "@core/mod/combat/placing/grader-modules/Grader";
import getDistSq from "@utils/geometry/getDistSq";

export default class TrapGrader extends Grader {
    private static readonly CLOSEST_OBJ_DISTANCE_SQ = 20 * 20;
    private static readonly TRAP_SCALE_SQ = 49 * 49;

    grade(trap: Angle, enemy: Player) {
        const preplace = trap.preplace;
        let grade = trap.grade;
        if (!preplace) {
            this.countNearby(enemy);
            grade += this.spikesNear;
            grade += this.directionScore(trap, enemy);
        }

        if (!this.isEnemyInTrap(enemy, preplace)) {
            grade += .5;
            if (enemy.wasTrapped) grade += .5;
        }

        const distanceSq = getDistSq(enemy.real_position, trap);
        if (distanceSq < TrapGrader.TRAP_SCALE_SQ) {
            grade++;
        } else if (!preplace && getDistSq(enemy.next_position, trap) < TrapGrader.TRAP_SCALE_SQ) {
            grade += .4;
        }

        if (distanceSq < TrapGrader.CLOSEST_OBJ_DISTANCE_SQ) grade += .5;
        const placeReach = enemy.placePotential.range + trap.scale;
        if (distanceSq <= placeReach * placeReach) grade += this.canAbuse ? 1 : .5;
        trap.grade = grade;
    }
}
