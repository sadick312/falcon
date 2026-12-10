import { Point } from "@mod-types/index";

export interface KnockbackVector {
    attacker?: number;
    pos: Point;
    kb: number;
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
    target.push(vec);
}
