import { Point } from "@mod-types/index";

const dirComp: Point = { x: 0, y: 0 };

export default function getDirComp(end: Point, start: Point): Readonly<Point> {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const distSq = dx * dx + dy * dy;
    if (distSq === 0) {
        dirComp.x = 0;
        dirComp.y = 0;
        return dirComp;
    }

    const invDist = 1 / Math.sqrt(distSq);
    dirComp.x = dx * invDist;
    dirComp.y = dy * invDist;
    return dirComp;
}