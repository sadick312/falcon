import ScriptConfig from "@utils/config/ScriptConfig";

/**
 * Earliest-break planner for AutoBreaker: a bounded breadth-first search over update ticks.
 *
 * Tick model (PlayerCombatManager.updateReloads; matches the logs, where the Great Hammer swings every 5 updates
 * and a Katana swing right after a Hammer swing moves the next Hammer swing from +5 to +6):
 * - `left` = updates a weapon must still be held before it can swing (0 = it can swing now).
 * - The weapon selected at decision t is the one held in update t+1, and only that weapon reloads.
 * - After a swing, that weapon's `left` is `cycle` = ceil(reload ms / update ms) at the next decision.
 * - Holding the main weapon while it is ready costs nothing: it is waiting, not reloading.
 * - Reload the chip weapon in free waiting ticks or for a guaranteed earlier final hit. Holding it while the main weapon reloads
 *   would pay main reload ticks for a chip that a kill module (AutoAttacker runs first) may take at the enemy.
 *
 * Two targets in a row (a spike, then the trap that holds us): the plan ends when the last one breaks, so a chip
 * that breaks the spike a tick sooner but leaves the Hammer and the chip weapon worse for the trap is not chosen.
 *
 * States with the same (main left, chip left) keep only the best (target, health) pair: past the first target, then
 * lower health. One layer holds at most 16 x 16 cells. All buffers are preallocated: a call allocates nothing.
 */
export default class BreakPlanner {
    static readonly HOLD_MAIN = 0;
    static readonly SWING_MAIN = 1;
    static readonly SWING_CHIP = 2;
    static readonly HOLD_CHIP = 3;
    // Covers Soldier-only breaks of a 600 HP Poison Spike plus the 500 HP trap with a stone Great Hammer (75 ticks).
    static readonly MAX_TICKS = 80;
    static readonly NEVER = 1 << 30;

    /** Inputs of plan(). The caller fills them in place. */
    static readonly input = {
        hp: 0,
        /** Health of the target after this one (the trap behind a spike); 0 = none. */
        hp2: 0,
        mainSoldier: 0,
        mainTank: 0,
        mainCycle: 1,
        mainLeft: 0,
        chipSoldier: 0,
        chipTank: 0,
        chipCycle: 1,
        chipLeft: 0,
        allowChip: false,
        /** Tank Gear allowed on a swing at decision 0. */
        tankNow: false,
        /** First later decision (>= 1) with Tank Gear allowed; NEVER = no Tank Gear later. */
        tankFrom: 1 << 30,
        /** -1: any action. Otherwise the only action allowed at decision 0, worn with forceTank if it swings. */
        forceAction: -1,
        forceTank: false
    };

    /** First action, its hat and the chip swings of the best plan of the last plan() call. */
    static firstAction = 0;
    static firstTank = false;
    static chips = 0;
    /** plan() calls since the caller last reset it (debug). */
    static runs = 0;

    private static readonly SIDE = 16;
    private static readonly MAX_LEFT = 15;
    private static readonly hp = [new Float64Array(256), new Float64Array(256)];
    // 0: on the first target, 1: on the second
    private static readonly target = [new Uint8Array(256), new Uint8Array(256)];
    private static readonly root = [new Uint8Array(256), new Uint8Array(256)];
    private static readonly chipCount = [new Uint8Array(256), new Uint8Array(256)];
    private static readonly stamp = [new Int32Array(256), new Int32Array(256)];
    private static readonly active = [new Uint16Array(256), new Uint16Array(256)];
    private static readonly activeLen = new Int32Array(2);
    // Health goes to put() through this array: a double argument of a call V8 does not inline is boxed (allocates).
    private static readonly nextHp = new Float64Array(1);
    private static readonly layerStamp = new Int32Array(2);
    private static stampCounter = 0;

    private static found = false;
    private static bestRoot = 0;
    private static bestChips = 0;
    private static bestFinalTank = false;
    private static bestMainLeft = 0;

    /** Updates of holding a weapon from one swing to the next. */
    static cycleTicks(reloadMs: number) {
        if (!(reloadMs > 0) || !Number.isFinite(reloadMs)) return 1;
        return Math.min(this.MAX_LEFT, Math.max(1, Math.ceil(reloadMs / ScriptConfig.SERVER_UPDATE_SPEED - 1e-9)));
    }

    /** Updates of holding a weapon until it can swing, from its reload (0..1). */
    static ticksLeft(reload: number, reloadMs: number) {
        if (reload >= 1) return 0;
        if (!(reloadMs > 0) || !Number.isFinite(reloadMs) || !Number.isFinite(reload)) return 1;
        const left = Math.ceil((1 - Math.max(0, reload)) * reloadMs / ScriptConfig.SERVER_UPDATE_SPEED - 1e-9);
        return Math.min(this.MAX_LEFT, Math.max(1, left));
    }

    // Lower is preferred among equal plans: deal damage now rather than later.
    private static rank(root: number) {
        const action = root & 3;
        return action === this.SWING_MAIN ? 0 : action === this.SWING_CHIP ? 1 : action === this.HOLD_CHIP ? 2 : 3;
    }

    private static begin(buf: number) {
        this.layerStamp[buf] = ++this.stampCounter;
        this.activeLen[buf] = 0;
    }

    /** Adds a state to layer `buf`; its target health is in nextHp[0]. */
    private static put(buf: number, mainLeft: number, chipLeft: number, target: number, root: number, chips: number) {
        const hp = this.nextHp[0];
        const cell = mainLeft * this.SIDE + chipLeft;
        const hpBuf = this.hp[buf];
        const stamp = this.stamp[buf];

        if (stamp[cell] !== this.layerStamp[buf]) {
            stamp[cell] = this.layerStamp[buf];
            this.active[buf][this.activeLen[buf]++] = cell;
        } else {
            // Past the first target beats any health left on it (the second target is never above its full health).
            const oldTarget = this.target[buf][cell];
            if (target < oldTarget) return;
            if (target === oldTarget) {
                const old = hpBuf[cell];
                if (hp > old + 1e-9) return;
                if (hp >= old - 1e-9) {
                    const oldChips = this.chipCount[buf][cell];
                    if (chips > oldChips) return;
                    if (chips === oldChips && this.rank(root) >= this.rank(this.root[buf][cell])) return;
                }
            }
        }

        hpBuf[cell] = hp;
        this.target[buf][cell] = target;
        this.root[buf][cell] = root;
        this.chipCount[buf][cell] = chips;
    }

    private static finish(root: number, chips: number, finalTank: boolean, mainLeft: number) {
        if (this.found) {
            if (chips !== this.bestChips) {
                if (chips > this.bestChips) return;
            } else if (finalTank !== this.bestFinalTank) {
                if (finalTank) return;
            } else if (mainLeft !== this.bestMainLeft) {
                if (mainLeft > this.bestMainLeft) return;
            } else if (this.rank(root) >= this.rank(this.bestRoot)) return;
        }

        this.found = true;
        this.bestRoot = root;
        this.bestChips = chips;
        this.bestFinalTank = finalTank;
        this.bestMainLeft = mainLeft;
    }

    /**
     * Earliest decision tick whose swing breaks the target (0 = a swing now breaks it), or NEVER past MAX_TICKS.
     * firstAction / firstTank / chips describe the best plan; ties go to fewer chip swings, then Soldier on the
     * last swing, then a sooner main weapon reload, then damage now.
     */
    static plan(): number {
        this.runs++;
        const inp = this.input;
        const maxLeft = this.MAX_LEFT;
        const mainCycle = Math.min(maxLeft, Math.max(1, inp.mainCycle | 0));
        const chipCycle = Math.min(maxLeft, Math.max(1, inp.chipCycle | 0));
        const mainLeft0 = Math.min(maxLeft, Math.max(0, inp.mainLeft | 0));
        const chipLeft0 = Math.min(maxLeft, Math.max(0, inp.chipLeft | 0));
        const allowChip = inp.allowChip && inp.chipSoldier > 0;
        const mainTankGain = inp.mainTank > inp.mainSoldier;
        const chipTankGain = inp.chipTank > inp.chipSoldier;

        this.found = false;
        if (!(inp.hp > 0) || !(inp.mainSoldier > 0) || !Number.isFinite(inp.hp)) {
            this.firstAction = this.HOLD_MAIN;
            this.firstTank = false;
            this.chips = 0;
            return inp.hp > 0 ? this.NEVER : 0;
        }

        const hp2 = inp.hp2 > 0 && Number.isFinite(inp.hp2) ? inp.hp2 : 0;
        let cur = 0;
        this.begin(cur);
        this.nextHp[0] = inp.hp;
        this.put(cur, mainLeft0, chipLeft0, 0, 0, 0);

        for (let t = 0; t < this.MAX_TICKS; t++) {
            const next = cur ^ 1;
            this.begin(next);

            const forced = t === 0 ? inp.forceAction : -1;
            const tank = t === 0 ? (forced >= 0 ? inp.forceTank : inp.tankNow) : t >= inp.tankFrom;
            // Waiting with the main weapon ready only pays for a Tank Gear chance the caller has verified.
            const canWait = !tank && inp.tankFrom < this.MAX_TICKS && t < inp.tankFrom;

            const cells = this.active[cur];
            const hpBuf = this.hp[cur];
            const targetBuf = this.target[cur];
            const rootBuf = this.root[cur];
            const chipBuf = this.chipCount[cur];

            for (let i = 0, len = this.activeLen[cur]; i < len; i++) {
                const cell = cells[i];
                const hp = hpBuf[cell];
                const target = targetBuf[cell];
                const mainLeft = (cell / this.SIDE) | 0;
                const chipLeft = cell - mainLeft * this.SIDE;
                const root = rootBuf[cell];
                const chips = chipBuf[cell];
                // A swing that breaks the first target moves on to the second at its full health.
                const more = target === 0 && hp2 > 0;

                if (mainLeft === 0 && (forced < 0 || forced === this.SWING_MAIN)) {
                    const useTank = tank && mainTankGain;
                    const left = hp - (useTank ? inp.mainTank : inp.mainSoldier);
                    const r = t === 0 ? this.SWING_MAIN | (useTank ? 4 : 0) : root;
                    if (left > 1e-6) {
                        if (!this.found) {
                            this.nextHp[0] = left;
                            this.put(next, mainCycle, chipLeft, target, r, chips);
                        }
                    } else if (more) {
                        if (!this.found) {
                            this.nextHp[0] = hp2;
                            this.put(next, mainCycle, chipLeft, 1, r, chips);
                        }
                    } else this.finish(r, chips, useTank, mainCycle);
                }

                if (allowChip && chipLeft === 0 && (forced < 0 || forced === this.SWING_CHIP)) {
                    const useTank = tank && chipTankGain;
                    const left = hp - (useTank ? inp.chipTank : inp.chipSoldier);
                    const r = t === 0 ? this.SWING_CHIP | (useTank ? 4 : 0) : root;
                    if (left > 1e-6) {
                        if (!this.found) {
                            this.nextHp[0] = left;
                            this.put(next, mainLeft, chipCycle, target, r, chips + 1);
                        }
                    } else if (more) {
                        if (!this.found) {
                            this.nextHp[0] = hp2;
                            this.put(next, mainLeft, chipCycle, 1, r, chips + 1);
                        }
                    } else this.finish(r, chips + 1, useTank, mainLeft);
                }

                if (this.found) continue;

                if ((mainLeft > 0 || canWait) && (forced < 0 || forced === this.HOLD_MAIN)) {
                    this.nextHp[0] = hp;
                    this.put(next, mainLeft > 0 ? mainLeft - 1 : 0, chipLeft, target, t === 0 ? this.HOLD_MAIN : root, chips);
                }

                if (allowChip && chipLeft > 0 && ((mainLeft === 0 && canWait) ||
                    (!more && chipLeft < mainLeft && hp <= (t + chipLeft >= inp.tankFrom ? inp.chipTank : inp.chipSoldier))) && (forced < 0 || forced === this.HOLD_CHIP)) {
                    this.nextHp[0] = hp;
                    this.put(next, mainLeft, chipLeft - 1, target, t === 0 ? this.HOLD_CHIP : root, chips);
                }
            }

            if (this.found) {
                this.firstAction = this.bestRoot & 3;
                this.firstTank = (this.bestRoot & 4) !== 0;
                this.chips = this.bestChips;
                return t;
            }
            if (this.activeLen[next] === 0) break;
            cur = next;
        }

        // Past the horizon: swing whenever the main weapon is ready.
        this.firstAction = mainLeft0 === 0 ? this.SWING_MAIN : this.HOLD_MAIN;
        this.firstTank = mainLeft0 === 0 && inp.tankNow && mainTankGain;
        this.chips = 0;
        return this.NEVER;
    }
}
