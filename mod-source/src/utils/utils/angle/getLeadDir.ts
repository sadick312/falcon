import { Point } from "@mod-types/index";
import getDir from "@utils/angle/getDir";

/** A step longer than this per tick is not walking (spawn, teleport, a stale next_position): aim straight. */
const MAX_STEP = 200;

/**
 * Direction to shoot from `from` so a projectile of `projSpeed` (px per ms) meets a target that keeps its last step
 * (`next_position - real_position` per `tickMs`). Two passes: flight time to where it is, then to where it will be.
 * A prediction: it can't know a turn or a stop.
 */
export default function getLeadDir(
    target: { real_position: Point; next_position: Point },
    from: Point,
    projSpeed: number,
    tickMs: number
): number {
    const pos = target.real_position;
    const stepX = target.next_position.x - pos.x;
    const stepY = target.next_position.y - pos.y;
    if (!(projSpeed > 0) || !(tickMs > 0) || stepX * stepX + stepY * stepY > MAX_STEP * MAX_STEP) return getDir(pos, from);

    let x = pos.x;
    let y = pos.y;
    for (let i = 0; i < 2; i++) {
        const ticks = Math.hypot(x - from.x, y - from.y) / projSpeed / tickMs;
        x = pos.x + stepX * ticks;
        y = pos.y + stepY * ticks;
    }
    return Math.atan2(y - from.y, x - from.x);
}
