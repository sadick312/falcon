/**
 * Advanced Defence escape direction. Tries ESCAPE_DIRECTIONS directions around "straight away from the top threat"
 * and keeps the best one that `isBlocked` lets through (the controller passes Safe Walk's projection plus an
 * enemy-trap check). Never picks a direction that leads toward the top threat: if only those are free, there is no
 * escape direction and the player's own movement stays in charge.
 *
 * Score = how directly it leads away from the top threat (cos of the offset), minus, for every threat, its weight
 * (1 + threat level) times how close the escape step passes it (1 at contact, 0 beyond DANGER_RADIUS). With one
 * threat the penalty is the same for every allowed direction, so the result is the plain "most away" pick.
 * With several threats the previous direction is kept unless the new best beats it by HYSTERESIS.
 */

const ESCAPE_DIRECTIONS = 8;
const STEP = (Math.PI * 2) / ESCAPE_DIRECTIONS;
/** How far ahead along a direction we check for threats, px (a few ticks of walking). */
const ESCAPE_STEP = 150;
/** A threat farther than this from the escape step adds no penalty, px. */
const DANGER_RADIUS = 300;
/** A new direction must score this much more than the previous one to replace it (anti flip-flop). */
const HYSTERESIS = 0.1;
/** Scores closer than this are ties: the earlier (more direct) candidate wins. */
const TIE = 1e-9;

/** What the planner reads from a threat (DefenceController's ThreatEntry fits as is: no copy per tick). */
export interface EscapeThreat {
    level: number;
    player: { real_position: { x: number; y: number } } | null;
}

/** Sum of weight * closeness of each threat (from index `from`) to the segment from (x, y), ESCAPE_STEP px along `dir`. */
function threatPenalty(x: number, y: number, dir: number, threats: readonly EscapeThreat[], from = 0) {
    const ux = Math.cos(dir);
    const uy = Math.sin(dir);
    let penalty = 0;
    for (let i = from, len = threats.length; i < len; i++) {
        const threat = threats[i]!;
        if (threat.player === null) continue;
        const pos = threat.player.real_position;
        const dx = pos.x - x;
        const dy = pos.y - y;
        // Closest point of the step to the threat (conservative: anywhere along it, not just the end).
        const t = Math.max(0, Math.min(ESCAPE_STEP, dx * ux + dy * uy));
        const cx = dx - t * ux;
        const cy = dy - t * uy;
        const closeness = 1 - Math.sqrt(cx * cx + cy * cy) / DANGER_RADIUS;
        if (closeness > 0) penalty += (1 + threat.level) * closeness;
    }
    return penalty;
}

export function chooseEscapeDir(
    myX: number,
    myY: number,
    threatX: number,
    threatY: number,
    isBlocked: (dir: number) => boolean,
    threats: readonly EscapeThreat[] = [],
    prevDir: number | null = null
): number | null {
    const away = Math.atan2(myY - threatY, myX - threatX);
    let best: number | null = null;
    let bestScore = -Infinity;
    // Hysteresis only matters once a non-top threat really adds a penalty to some candidate (a far one adds 0).
    const multi = prevDir !== null && threats.length > 1;
    let othersMatter = false;

    for (let k = 0; k < ESCAPE_DIRECTIONS; k++) {
        // k = 0 is straight away; then 1, -1, 2, -2 ... steps either side, so ties keep the more direct one.
        const offset = (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * STEP;
        const directness = Math.cos(offset);
        if (directness < -1e-9) continue;

        const dir = away + offset;
        if (multi && !othersMatter) othersMatter = threatPenalty(myX, myY, dir, threats, 1) > 0;
        const score = directness - threatPenalty(myX, myY, dir, threats);
        if (score <= bestScore + TIE || isBlocked(dir)) continue;
        best = dir;
        bestScore = score;
    }

    // Anti flip-flop, only when other threats matter (otherwise the plain single-threat result).
    if (best !== null && prevDir !== null && othersMatter && Math.cos(prevDir - away) >= -1e-9) {
        const prevScore = Math.cos(prevDir - away) - threatPenalty(myX, myY, prevDir, threats);
        if (bestScore < prevScore + HYSTERESIS && !isBlocked(prevDir)) return prevDir;
    }

    return best;
}
