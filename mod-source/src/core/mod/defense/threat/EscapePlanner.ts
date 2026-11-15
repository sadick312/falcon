/**
 * Advanced Defence escape direction. Tries ESCAPE_DIRECTIONS directions around "straight away from the top threat"
 * and keeps the one most away from it that `isBlocked` lets through (the controller passes Safe Walk's projection plus
 * an enemy-trap check). Never picks a direction that leads toward the threat: if only those are free, there is no
 * escape direction and the player's own movement stays in charge.
 */

const ESCAPE_DIRECTIONS = 8;
const STEP = (Math.PI * 2) / ESCAPE_DIRECTIONS;

export function chooseEscapeDir(myX: number, myY: number, threatX: number, threatY: number, isBlocked: (dir: number) => boolean): number | null {
    const away = Math.atan2(myY - threatY, myX - threatX);
    let best: number | null = null;
    let bestScore = -Infinity;

    for (let k = 0; k < ESCAPE_DIRECTIONS; k++) {
        // k = 0 is straight away; then 1, -1, 2, -2 ... steps either side, so ties keep the more direct one.
        const offset = (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * STEP;
        const score = Math.cos(offset);
        if (score < -1e-9 || score <= bestScore) continue;

        const dir = away + offset;
        if (isBlocked(dir)) continue;
        best = dir;
        bestScore = score;
    }

    return best;
}
