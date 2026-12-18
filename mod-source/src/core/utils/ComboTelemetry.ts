import items from "@constants/items";
import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import PingTracker from "@core/mod/utils/PingTracker";
import ModManager from "@core/ModManager";
import ScriptConfig from "@utils/config/ScriptConfig";

/** The fields of an attack step telemetry reads (structurally an AttackAction). */
interface ComboAction {
    readonly skinData: readonly [number, boolean];
    readonly wpnId: number;
    readonly reason: string;
    readonly noAttack: boolean | undefined;
}

interface ComboStep {
    action: ComboAction;
    skin: number;
    isAccessory: boolean;
    noAttack: boolean;
    firstTick: number;
    lastExecTick: number;
    deferrals: number;
    awaitingRetry: boolean;
    equipTick: number;
    equipServerTick: number;
    echoServerTick: number;
    hitTick: number;
    hitServerTick: number;
    expected: number;
}

interface ComboAttempt {
    reason: string;
    targetSid: number;
    targetSoldier: boolean;
    startTick: number;
    startServerTick: number;
    plannedSteps: number;
    steps: ComboStep[];
    cancel: string;
    hatPackets: number;
    accPackets: number;
    damage: number;
    /** Server ticks of the target's health drops, in order. */
    damageTicks: number[];
    killed: boolean;
    windowEnd: number;
}

interface ComboStats {
    attempts: number;
    kills: number;
    cancelled: number;
    short: number;
    full: number;
    steps: number;
    deferrals: number;
    hits: number;
    hitsHatEchoLate: number;
    observed: number;
    expected: number;
    cancels: Record<string, number>;
}

export type ComboOutcome = "kill" | "cancelled" | "damage short" | "full damage";

/**
 * Listen-only combo telemetry, toggled with the `!combo` chat command. It records each attack queue
 * the mod executes (reason, per-step hat/equip/echo/hit ticks, deferrals, cancels, damage seen on the
 * target) and summarizes per reason. It sends nothing; while off, each hook costs one boolean check.
 */
export default class ComboTelemetry {
    static enabled = false;
    private static current: ComboAttempt | null = null;
    /** Earlier attempts whose damage window is still open. */
    private static readonly closing: ComboAttempt[] = [];
    private static readonly stats = new Map<string, ComboStats>();
    /** Finished attempts with their outcome, newest last (bounded). */
    static readonly log: { attempt: ComboAttempt; outcome: ComboOutcome }[] = [];
    private static readonly rejected = new Map<string, number>();
    private static readonly LOG_LIMIT = 200;
    private static startedAt = 0;

    /** Turns recording on, or off with the summary lines. */
    static toggle(): string[] | null {
        if (!this.enabled) {
            this.reset();
            this.enabled = true;
            this.startedAt = ModManager.tick;
            return null;
        }
        this.finish();
        this.enabled = false;
        return this.summary();
    }

    static reset() {
        this.current = null;
        this.closing.length = 0;
        this.stats.clear();
        this.rejected.clear();
        this.log.length = 0;
    }

    private static rttTicks() {
        return Math.max(1, Math.ceil(PingTracker.getSmoothedPing() / ScriptConfig.SERVER_UPDATE_SPEED));
    }

    private static expectedDamage(action: ComboAction, soldier: boolean) {
        const hat = action.skinData[1] ? -1 : action.skinData[0];
        let dmg = hat === STORE_HAT_MAP.TURRET_GEAR ? 25 : 0;
        if (!action.noAttack) {
            const weapon = items.weapons[action.wpnId];
            if (weapon) {
                if (weapon.projectile !== undefined) {
                    dmg += items.projectiles[weapon.projectile]?.dmg ?? 0;
                } else {
                    const data = Client.player?.weaponData;
                    const variant = data ? (action.wpnId < 9 ? data.primaryVariant : data.secondaryVariant) : 0;
                    const mult = ScriptConfig.WEAPON_VARIANTS?.[variant]?.val ?? 1;
                    dmg += weapon.dmg * mult * (hat === STORE_HAT_MAP.BULL_HELMET ? 1.5 : 1);
                }
            }
        }
        return soldier ? dmg * .75 : dmg;
    }

    private static begin(reason: string, plannedSteps: number) {
        const previous = this.current;
        // Its damage may still be on the way: keep it open until its window ends.
        if (previous && previous.windowEnd >= ModManager.serverTick) {
            this.closing.push(previous);
            this.current = null;
        } else {
            this.finish();
        }
        const target = ModManager.enemyData.nearest;
        this.current = {
            reason,
            targetSid: target ? target.sid : -1,
            targetSoldier: !!target && target.skinIndex === STORE_HAT_MAP.SOLDIER_HELMET,
            startTick: ModManager.tick,
            startServerTick: ModManager.serverTick,
            plannedSteps,
            steps: [],
            cancel: "",
            hatPackets: 0,
            accPackets: 0,
            damage: 0,
            damageTicks: [],
            killed: false,
            windowEnd: -1
        };
    }

    /** AttackManager picked a new queue. */
    // A proposal that never started cannot cancel an earlier attack or count as a miss.
    static onReject(reason: string) {
        if (this.enabled) this.rejected.set(reason, (this.rejected.get(reason) ?? 0) + 1);
    }

    static onQueueStart(sequence: readonly { dontUse: boolean; reason: string }[]) {
        let planned = 0;
        for (let i = 0; i < sequence.length; i++) if (!sequence[i].dontUse) planned++;
        this.begin(sequence[0].reason, planned);
    }

    private static findStep(attempt: ComboAttempt, action: ComboAction) {
        const steps = attempt.steps;
        for (let i = steps.length - 1; i >= 0; i--) if (steps[i].action === action) return steps[i];
        return undefined;
    }

    /** CombatController executes an attack step this tick (manageHitAction accepted it). */
    static onStep(action: ComboAction) {
        let attempt = this.current;
        let step = attempt ? this.findStep(attempt, action) : undefined;
        // A step already run (not waiting on a deferral) means a new attempt (bullspam has no queue).
        const fresh = !attempt || attempt.windowEnd >= 0 || attempt.cancel !== "" ||
            (step !== undefined && !step.awaitingRetry && step.lastExecTick !== ModManager.tick) ||
            (step === undefined && attempt.steps.length >= attempt.plannedSteps);
        if (fresh) {
            this.begin(action.reason, 1);
            attempt = this.current!;
            step = undefined;
        }
        if (!step) {
            step = {
                action,
                skin: action.skinData[0],
                isAccessory: action.skinData[1],
                noAttack: !!action.noAttack,
                firstTick: ModManager.tick,
                lastExecTick: ModManager.tick,
                deferrals: 0,
                awaitingRetry: false,
                equipTick: -1,
                equipServerTick: -1,
                echoServerTick: -1,
                hitTick: -1,
                hitServerTick: -1,
                expected: this.expectedDamage(action, attempt!.targetSoldier)
            };
            attempt!.steps.push(step);
        }
        step.lastExecTick = ModManager.tick;
        step.awaitingRetry = false;
    }

    private static currentStep() {
        const attempt = this.current;
        if (!attempt || attempt.windowEnd >= 0) return undefined;
        const step = attempt.steps[attempt.steps.length - 1];
        return step && step.lastExecTick === ModManager.tick ? step : undefined;
    }

    /** verifyEquipment held this tick's hit for its gear ("waitForEquipment"). */
    static onDefer() {
        const step = this.currentStep();
        if (!step) return;
        step.deferrals++;
        step.awaitingRetry = true;
    }

    /** The attack queue was dropped (stopAttackAction, defenseCancelAttack, one-tick turret abort, ...). */
    static onCancel(why: string) {
        const attempt = this.current;
        if (!attempt || attempt.windowEnd >= 0 || attempt.cancel !== "") return;
        const steps = attempt.steps;
        const last = steps[steps.length - 1];
        // Nothing left to run: a stop after the last step is cleanup, not a cancel.
        if (last && steps.length >= attempt.plannedSteps && !last.awaitingRetry && last.lastExecTick < ModManager.tick) return;
        attempt.cancel = why;
        attempt.windowEnd = ModManager.serverTick + this.rttTicks() + 2;
    }

    /** HatSystem sent a STORE equip. */
    static onEquip(id: number, isAccessory: boolean) {
        const attempt = this.current;
        if (!attempt || attempt.windowEnd >= 0) return;
        if (isAccessory) attempt.accPackets++;
        else attempt.hatPackets++;
        const step = this.currentStep();
        if (step && step.equipTick === -1 && step.skin === id && step.isAccessory === isAccessory) {
            step.equipTick = ModManager.tick;
            step.equipServerTick = ModManager.serverTick;
        }
    }

    /** HatSystem saw the server confirm (or replace) a pending equip. */
    static onEcho(isAccessory: boolean, serverId: number) {
        const attempt = this.current;
        if (!attempt) return;
        const steps = attempt.steps;
        for (let i = 0; i < steps.length; i++) {
            const step = steps[i];
            if (step.equipTick >= 0 && step.echoServerTick === -1 && step.isAccessory === isAccessory && step.skin === serverId) {
                step.echoServerTick = ModManager.serverTick;
                return;
            }
        }
    }

    /** Health drop seen on a player (HealthUpdateEvent). */
    static onDamage(sid: number, amount: number, health: number) {
        // Oldest open window first: an earlier hit's damage arrives before a later one's.
        let attempt: ComboAttempt | null = null;
        const closing = this.closing;
        for (let i = 0; i < closing.length && !attempt; i++) {
            if (closing[i].targetSid === sid && ModManager.serverTick <= closing[i].windowEnd) attempt = closing[i];
        }
        if (!attempt) attempt = this.current;
        if (!attempt || sid !== attempt.targetSid) return;
        attempt.damage += amount;
        attempt.damageTicks.push(ModManager.serverTick);
        if (health <= 0) attempt.killed = true;
    }

    /** End of tick (resolveAttackState): did the executed step's hit go out? */
    static onResolve(hitSent: boolean) {
        const serverTick = ModManager.serverTick;
        const closing = this.closing;
        while (closing.length && serverTick > closing[0].windowEnd) this.record(closing.shift()!);
        const attempt = this.current;
        if (!attempt) return;
        if (attempt.windowEnd < 0) {
            const step = this.currentStep();
            if (step && hitSent && !step.noAttack && !step.awaitingRetry) {
                step.hitTick = ModManager.tick;
                step.hitServerTick = serverTick;
            }
            const last = attempt.steps[attempt.steps.length - 1];
            if (attempt.steps.length >= attempt.plannedSteps && last && !last.awaitingRetry && last.lastExecTick === ModManager.tick)
                attempt.windowEnd = serverTick + this.rttTicks() + 2;
        } else if (serverTick > attempt.windowEnd) {
            this.finish();
        }
    }

    /** True when the hat echo came back in a later server update than the hit's own damage (open finding H2). */
    static echoAfterHit(attempt: ComboAttempt, step: ComboStep) {
        if (step.hitServerTick < 0 || step.isAccessory || step.equipTick < 0 || step.echoServerTick < 0) return false;
        // This hit's damage is the first one seen a round trip after it was sent (not an earlier step's).
        const earliest = step.hitServerTick + this.rttTicks();
        let hitSeen = earliest;
        const ticks = attempt.damageTicks;
        for (let i = 0; i < ticks.length; i++) {
            if (ticks[i] >= earliest) {
                hitSeen = ticks[i];
                break;
            }
        }
        return step.echoServerTick > hitSeen;
    }

    static outcome(attempt: ComboAttempt): ComboOutcome {
        if (attempt.killed) return "kill";
        if (attempt.cancel !== "") return "cancelled";
        let expected = 0;
        for (let i = 0; i < attempt.steps.length; i++) expected += attempt.steps[i].expected;
        return attempt.damage + .001 < expected ? "damage short" : "full damage";
    }

    /** Closes every open attempt and adds them to the per-reason stats. */
    static finish() {
        const closing = this.closing;
        while (closing.length) this.record(closing.shift()!);
        const attempt = this.current;
        this.current = null;
        if (attempt) this.record(attempt);
    }

    private static record(attempt: ComboAttempt) {
        if (attempt.steps.length === 0) return;
        const outcome = this.outcome(attempt);
        let s = this.stats.get(attempt.reason);
        if (!s) {
            s = { attempts: 0, kills: 0, cancelled: 0, short: 0, full: 0, steps: 0, deferrals: 0, hits: 0, hitsHatEchoLate: 0, observed: 0, expected: 0, cancels: {} };
            this.stats.set(attempt.reason, s);
        }
        s.attempts++;
        if (outcome === "kill") s.kills++;
        else if (outcome === "cancelled") s.cancelled++;
        else if (outcome === "damage short") s.short++;
        else s.full++;
        if (attempt.cancel !== "") s.cancels[attempt.cancel] = (s.cancels[attempt.cancel] ?? 0) + 1;
        s.observed += attempt.damage;
        const steps = attempt.steps;
        for (let i = 0; i < steps.length; i++) {
            const step = steps[i];
            s.steps++;
            s.deferrals += step.deferrals;
            s.expected += step.expected;
            if (step.hitTick >= 0) {
                s.hits++;
                if (this.echoAfterHit(attempt, step)) s.hitsHatEchoLate++;
            }
        }
        this.log.push({ attempt, outcome });
        if (this.log.length > this.LOG_LIMIT) this.log.shift();
    }

    static summary(): string[] {
        // The detail log is capped, but aggregate counters cover the entire run.
        let attempts = 0;
        for (const s of this.stats.values()) attempts += s.attempts;
        const lines = [`Combo telemetry: ${attempts} attempts over ${ModManager.tick - this.startedAt} ticks`];
        if (this.rejected.size) {
            const reasons = Array.from(this.rejected, ([k, v]) => k + " x" + v);
            lines.push("Rejected proposals: " + reasons.join(", "));
        }
        const pct = (a: number, b: number) => b > 0 ? `${Math.round(a / b * 100)}%` : "-";
        const avg = (a: number, b: number) => b > 0 ? (a / b).toFixed(1) : "-";
        for (const [reason, s] of this.stats) {
            const cancels = Object.entries(s.cancels).map(([k, v]) => `${k} x${v}`).join(", ");
            lines.push(`${reason}: ${s.attempts} tries, ${s.kills} kills (${pct(s.kills, s.attempts)}), ` +
                `cancel ${s.cancelled}, short ${s.short}, full ${s.full}, defer ${avg(s.deferrals, s.steps)}/step, ` +
                `hat echo after hit ${pct(s.hitsHatEchoLate, s.hits)}, dmg ${avg(s.observed, s.attempts)}/${avg(s.expected, s.attempts)} seen/expected` +
                (cancels ? ` [${cancels}]` : ""));
        }
        return lines;
    }
}
