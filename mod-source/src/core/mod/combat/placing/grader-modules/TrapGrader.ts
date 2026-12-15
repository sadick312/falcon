import Player from "@constants/Player";
import Angle from "@core/mod/combat/placing/Angle";
import Grader from "@core/mod/combat/placing/grader-modules/Grader";
import getDistSq from "@utils/geometry/getDistSq";

export default class TrapGrader extends Grader {
    private static readonly CLOSEST_OBJ_DISTANCE_SQ = 20 * 20;
    private static readonly TRAP_SCALE_SQ = 49 * 49;

    private factorTrapHit(trap: Angle, enemy: Player) {
        const distanceSq = getDistSq(enemy.real_position, trap);

        if (distanceSq < TrapGrader.TRAP_SCALE_SQ) {
            trap.grade++;
        } else if (!trap.preplace && getDistSq(enemy.next_position, trap) < TrapGrader.TRAP_SCALE_SQ) {
            trap.grade += .4;
        }

        if (distanceSq < TrapGrader.CLOSEST_OBJ_DISTANCE_SQ) trap.grade += .5;
        const placeReach = enemy.placePotential.range + trap.scale;
        if (distanceSq <= placeReach * placeReach) {
            trap.grade += this.canAbuse ? 1 : .5;
        }
    }

    grade(trap: Angle, enemy: Player) {
        if (!trap.preplace) {
            this.countNearby(enemy);
            trap.grade += this.spikesNear;
            trap.grade += this.directionScore(trap, enemy);
        }

        if (!this.isEnemyInTrap(enemy, trap.preplace)) {
            trap.grade += .5;
            if (enemy.wasTrapped) trap.grade += .5;
        }

        this.factorTrapHit(trap, enemy);
    }
}
