/**
 * Advanced Defence, step 1: remembers where each enemy was over the last ticks and works out how it moves.
 *
 * Per enemy: a ring buffer of the last TRACK_HISTORY positions, an EMA velocity (px per tick), how much that velocity
 * jumps around (variance), the speed it closes in on us, how many ticks in a row it closed faster than 1 px/tick, and
 * whether it just turned by more than 60°. At most MAX_TRACKED enemies; all slots are made up front and reused, so
 * nothing is allocated per tick. An enemy not seen for STALE_TICKS ticks is dropped.
 */

const TRACK_HISTORY = 8;
export const MAX_TRACKED = 16;
export const STALE_TICKS = 3;
/** How fast the velocity follows a new sample (EMA weight). */
const EMA_ALPHA = 0.5;
/** cos(60°): two velocity samples further apart than this angle count as a direction change. */
const DIRECTION_CHANGE_COS = 0.5;
/** Below this speed (px/tick) a direction is noise, not a turn. */
const MIN_TURN_SPEED = 0.5;
/** Closing faster than this (px/tick) counts as closing in. */
export const CLOSING_SPEED = 1;
/** Uncertainty radius per predicted tick even for an enemy that moves perfectly steadily (px). */
const BASE_UNCERTAINTY = 2;
const MIN_HORIZON = 1;
const MAX_HORIZON = 5;

class TrackedEnemy {
    sid = -1;
    active = false;
    readonly xs = new Float64Array(TRACK_HISTORY);
    readonly ys = new Float64Array(TRACK_HISTORY);
    /** Index of the newest sample in xs/ys. */
    head = 0;
    count = 0;
    lastTick = -1;
    vx = 0;
    vy = 0;
    /** EMA of the squared distance between a raw velocity sample and the smoothed velocity (px²/tick²). */
    variance = 0;
    /** Positive when moving toward us (px/tick). */
    closingSpeed = 0;
    /** Ticks in a row with closingSpeed > CLOSING_SPEED. */
    closingTicks = 0;
    /** The last two velocity samples are more than 60° apart. */
    directionChanged = false;
    private rawVx = 0;
    private rawVy = 0;

    get x() {
        return this.xs[this.head]!;
    }
    get y() {
        return this.ys[this.head]!;
    }

    start(sid: number) {
        this.sid = sid;
        this.active = true;
        this.head = 0;
        this.count = 0;
        this.lastTick = -1;
        this.vx = this.vy = this.rawVx = this.rawVy = 0;
        this.variance = 0;
        this.closingSpeed = 0;
        this.closingTicks = 0;
        this.directionChanged = false;
    }

    /** Adds this tick's position. `myX`/`myY` is our position, for the closing speed. */
    sample(x: number, y: number, myX: number, myY: number, tick: number) {
        const sameTick = this.count > 0 && tick === this.lastTick;
        if (sameTick) {
            // Same tick again: keep the newest position, don't count it as movement.
            this.xs[this.head] = x;
            this.ys[this.head] = y;
        } else {
            if (this.count > 0) {
                const gap = Math.max(1, tick - this.lastTick);
                const rvx = (x - this.x) / gap;
                const rvy = (y - this.y) / gap;

                const prevSq = this.rawVx * this.rawVx + this.rawVy * this.rawVy;
                const curSq = rvx * rvx + rvy * rvy;
                const minSq = MIN_TURN_SPEED * MIN_TURN_SPEED;
                this.directionChanged =
                    this.count >= 2 &&
                    prevSq > minSq &&
                    curSq > minSq &&
                    (this.rawVx * rvx + this.rawVy * rvy) / Math.sqrt(prevSq * curSq) < DIRECTION_CHANGE_COS;

                if (this.count === 1) {
                    this.vx = rvx;
                    this.vy = rvy;
                } else {
                    this.vx += EMA_ALPHA * (rvx - this.vx);
                    this.vy += EMA_ALPHA * (rvy - this.vy);
                }

                const dvx = rvx - this.vx;
                const dvy = rvy - this.vy;
                this.variance += EMA_ALPHA * (dvx * dvx + dvy * dvy - this.variance);
                this.rawVx = rvx;
                this.rawVy = rvy;
            }

            this.head = (this.head + 1) % TRACK_HISTORY;
            this.xs[this.head] = x;
            this.ys[this.head] = y;
            if (this.count < TRACK_HISTORY) this.count++;
            this.lastTick = tick;
        }

        const dx = myX - x;
        const dy = myY - y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        this.closingSpeed = dist > 0 ? (this.vx * dx + this.vy * dy) / dist : 0;
        if (!sameTick && this.count > 1) {
            this.closingTicks = this.closingSpeed > CLOSING_SPEED ? this.closingTicks + 1 : 0;
        }
    }
}

/** Where an enemy will be after the horizon, and how sure we are (radius in px). */
export interface PredictedPosition {
    x: number;
    y: number;
    radius: number;
}

export function clampHorizon(horizon: number) {
    if (!Number.isFinite(horizon)) return 2;
    return Math.min(MAX_HORIZON, Math.max(MIN_HORIZON, Math.round(horizon)));
}

export default class ThreatTracker {
    readonly slots: TrackedEnemy[] = [];

    constructor() {
        for (let i = 0; i < MAX_TRACKED; i++) this.slots.push(new TrackedEnemy());
    }

    get(sid: number): TrackedEnemy | null {
        const slots = this.slots;
        for (let i = 0; i < MAX_TRACKED; i++) {
            const slot = slots[i]!;
            if (slot.active && slot.sid === sid) return slot;
        }
        return null;
    }

    /** Records an enemy's position this tick. When all slots are taken, the one seen longest ago is reused. */
    update(sid: number, x: number, y: number, myX: number, myY: number, tick: number): TrackedEnemy {
        let entry = this.get(sid);

        if (entry === null) {
            const slots = this.slots;
            let oldest = slots[0]!;
            for (let i = 0; i < MAX_TRACKED; i++) {
                const slot = slots[i]!;
                if (!slot.active) {
                    oldest = slot;
                    break;
                }
                if (slot.lastTick < oldest.lastTick) oldest = slot;
            }
            entry = oldest;
            entry.start(sid);
        }

        entry.sample(x, y, myX, myY, tick);
        return entry;
    }

    /** Drops every enemy not updated for STALE_TICKS ticks. */
    prune(tick: number) {
        const slots = this.slots;
        for (let i = 0; i < MAX_TRACKED; i++) {
            const slot = slots[i]!;
            if (slot.active && tick - slot.lastTick >= STALE_TICKS) slot.active = false;
        }
    }

    reset() {
        for (const slot of this.slots) slot.active = false;
    }

    activeCount() {
        let n = 0;
        for (const slot of this.slots) if (slot.active) n++;
        return n;
    }

    /**
     * Position after `horizon` ticks (clamped to 1..5, never further) if the enemy keeps its velocity: p + v·h. The
     * radius grows with the horizon and with how unsteady the enemy's velocity has been.
     */
    static predict(entry: TrackedEnemy, horizon: number, out: PredictedPosition) {
        const h = clampHorizon(horizon);
        out.x = entry.x + entry.vx * h;
        out.y = entry.y + entry.vy * h;
        out.radius = (BASE_UNCERTAINTY + Math.sqrt(entry.variance)) * h;
        return out;
    }
}
