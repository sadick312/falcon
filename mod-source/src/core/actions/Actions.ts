import { clearKeep } from "@utils/array/clearKeep";
import Client from "@core/Client";
import { tickState } from "@core/TickState";
import PacketMap, { MOOMOO_CLIENT_TO_SERVER_MAP } from "@root/utils/socket/PacketMap";

/**
 * The one gateway for gameplay packets (weapon, item, hit, gather, aim, move, hat, accessory). Every packet the mod tick
 * or a gameplay hotkey sends goes through `Actions.send`, so each one has an owner, a priority and a reason.
 *
 * It never reorders or delays a packet: the tick order in ModManager stays the contract (replay fingerprints). The only
 * thing it may hold back is a second, different value for an exclusive kind (move, aim, hat, accessory) in the same tick
 * from a lower priority. The owners already keep these to one per tick (MovementManager.lastMoveDir, HatSystem's one
 * store packet per tick), so today this is a guard against a new module bypassing them, not a behaviour change.
 * Weapon arbitration (priority, loop guard, duplicates) stays in CombatController.selectWeapon.
 */

/** Lower number wins. Same order as the master plan: survival first, background last. */
export const ActionPriority = {
    emergency: 1,
    defence: 2,
    escape: 3,
    manual: 4,
    combat: 5,
    combo: 6,
    placement: 7,
    background: 8
} as const;
type ActionPriorityValue = (typeof ActionPriority)[keyof typeof ActionPriority];

type ActionOwner = "weapon" | "placement" | "hat" | "movement" | "aim" | "gather" | "manual";

type C2S = MOOMOO_CLIENT_TO_SERVER_MAP;

interface ActionRecord {
    tick: number;
    owner: ActionOwner;
    priority: number;
    reason: string;
    type: keyof C2S;
}

// Exclusive kinds, as array slots.
const MOVE = 0,
    AIM = 1,
    HAT = 2,
    ACC = 3,
    NONE = -1;
const LOG_SIZE = 128;
const SKIP_LOG_SIZE = 32;

const C = PacketMap.CLIENT_TO_SERVER;

export default class Actions {
    static readonly stats = {
        sent: 0,
        /** Lower-priority different values held back for an exclusive kind. */
        blocked: 0,
        lastBlocked: null as string | null,
        /** A higher priority replaced a lower one's value in the same tick (both went out). */
        inversions: 0,
        /** Packets sent per owner since the last reset. */
        byOwner: {} as Record<string, number>,
        /** Log entries overwritten (more than 128 packets were sent since). */
        overwritten: 0,
        /** How often each skip reason was recorded (development builds only; see skip). */
        skips: {} as Record<string, number>
    };

    private static readonly skipLog: { tick: number; reason: string }[] = [];

    private static readonly claimTick = [-1, -1, -1, -1];
    private static readonly claimPriority = [0, 0, 0, 0];
    private static readonly claimValue: unknown[] = [undefined, undefined, undefined, undefined];

    private static readonly log: ActionRecord[] = Array.from({ length: LOG_SIZE }, () => ({
        tick: -1,
        owner: "weapon" as ActionOwner,
        priority: 0,
        reason: "",
        type: C.SEND_HIT
    }));
    private static logNext = 0;
    private static logCount = 0;

    private static exclusiveKind(type: keyof C2S, args: readonly unknown[]): number {
        if (type === C.MOVE) return MOVE;
        if (type === C.SEND_AIM) return AIM;
        // STORE (buy, id, isAccessory): equipping is exclusive, buying is not.
        if (type === C.STORE && args[0] === false) return args[2] === true ? ACC : HAT;
        return NONE;
    }

    /**
     * Sends a gameplay packet. Returns false only when it was held back (a higher priority already chose a different
     * value for this exclusive kind this tick); the caller must then leave its own state unchanged. An identical repeat
     * is sent on: only the socket layer (PacketManager) knows the wire state, e.g. a hit's angle changed the aim since.
     */
    static send<K extends keyof C2S>(owner: ActionOwner, priority: ActionPriorityValue, reason: string, type: K, ...args: C2S[K]): boolean {
        const kind = this.exclusiveKind(type, args);
        if (kind !== NONE) {
            const tick = tickState.tick;
            const value = kind === HAT || kind === ACC ? args[1] : args[0];
            if (this.claimTick[kind] !== tick) {
                this.claimTick[kind] = tick;
                this.claimPriority[kind] = priority;
            } else if (this.claimValue[kind] !== value && priority > this.claimPriority[kind]!) {
                this.stats.blocked++;
                this.stats.lastBlocked = `${owner}: ${reason}`;
                if (__DEV__) this.skip(`${owner} (${reason}): a higher priority chose another value this tick`);
                return false;
            } else if (priority < this.claimPriority[kind]!) {
                this.stats.inversions++;
                this.claimPriority[kind] = priority;
            }
            this.claimValue[kind] = value;
        }

        Client.socket.sendMsg(type, ...args);
        this.stats.sent++;
        this.stats.byOwner[owner] = (this.stats.byOwner[owner] ?? 0) + 1;
        if (this.logCount === LOG_SIZE) this.stats.overwritten++;
        const record = this.log[this.logNext]!;
        record.tick = tickState.tick;
        record.owner = owner;
        record.priority = priority;
        record.reason = reason;
        record.type = type;
        this.logNext = (this.logNext + 1) % LOG_SIZE;
        if (this.logCount < LOG_SIZE) this.logCount++;
        return true;
    }

    /** The last packets sent through the gateway, newest first (copies; for __falconDebug and tests). */
    static recent(): ActionRecord[] {
        const out: ActionRecord[] = [];
        for (let i = 1; i <= this.logCount; i++) {
            out.push({ ...this.log[(this.logNext - i + LOG_SIZE) % LOG_SIZE]! });
        }
        return out;
    }

    /**
     * Records why an action did not happen ("musketInsta: enemy would survive"), for __falconDebug. Call it only
     * behind `if (__DEV__)`, so production builds drop the call and its string.
     */
    static skip(reason: string) {
        this.stats.skips[reason] = (this.stats.skips[reason] ?? 0) + 1;
        const last = this.skipLog[this.skipLog.length - 1];
        // The same reason every tick is one entry with its latest tick, so a busy reason doesn't flush the others.
        if (last && last.reason === reason) {
            last.tick = tickState.tick;
            return;
        }
        this.skipLog.push({ tick: tickState.tick, reason });
        if (this.skipLog.length > SKIP_LOG_SIZE) this.skipLog.shift();
    }

    /** The last skip reasons, newest first (copies). */
    static recentSkips() {
        return this.skipLog.map((s) => ({ ...s })).reverse();
    }

    /** New game: forget this tick's claims, the log and the counters. */
    static reset() {
        this.claimTick.fill(-1);
        this.logNext = 0;
        this.logCount = 0;
        this.stats.sent = this.stats.blocked = this.stats.inversions = this.stats.overwritten = 0;
        this.stats.byOwner = {};
        this.stats.skips = {};
        clearKeep(this.skipLog);
        this.stats.lastBlocked = null;
    }
}
