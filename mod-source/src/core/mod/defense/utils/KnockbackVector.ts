import getDirComp from "@utils/angle/getDirComp";
import { Point } from "@mod-types/index";

export interface KnockbackVector {
    attacker?: number;
    pos: Point;
    kb: number;
    projected?: Point;
    nextProjected?: Point;
    prepared?: boolean;
    used: boolean;
    canceled: boolean;
}

// reuses pooled vectors so the per-tick knockback lists allocate nothing
export function pushKnockVector(target: KnockbackVector[], pool: KnockbackVector[], enemyPos: Point, kb: number, attacker?: number) {
    const idx = target.length;
    let vec = pool[idx];
    if (!vec) {
        vec = {
            pos: { x: enemyPos.x, y: enemyPos.y },
            kb,
            canceled: false,
            used: false,
            attacker
        };
        pool[idx] = vec;
    } else {
        vec.pos.x = enemyPos.x;
        vec.pos.y = enemyPos.y;
        vec.kb = kb;
        vec.canceled = false;
        vec.used = false;
        vec.attacker = attacker;
    }
    vec.prepared = false;
    target.push(vec);
}

// The same vector can be tested against many spikes. Keep both endpoints
// with its pool slot and refresh them on first use, including delayed hits.
export function projectKnockback(vec: KnockbackVector, pos: Point, next: Point, delta: number) {
    const travel = vec.kb * delta;
    const a = vec.projected ??= { x: 0, y: 0 };
    const b = vec.nextProjected ??= { x: 0, y: 0 };
    const dir = getDirComp(pos, vec.pos);
    a.x = pos.x + dir.x * travel;
    a.y = pos.y + dir.y * travel;
    if (Object.is(next.x, pos.x) && Object.is(next.y, pos.y)) {
        b.x = a.x;
        b.y = a.y;
    } else {
        const nextDir = getDirComp(next, vec.pos);
        b.x = next.x + nextDir.x * travel;
        b.y = next.y + nextDir.y * travel;
    }
    vec.prepared = true;
}
