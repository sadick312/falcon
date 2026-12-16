import HealerUtils from "@core/mod/defense/utils/HealerUtils";
import PingTracker from "@core/mod/utils/PingTracker";
import Menu from "@menu/Menu";
import ScriptConfig from "@utils/config/ScriptConfig";

export const PacketAllocationPool = {
    ATTACK: 1,
    FOOD: 3,
    PLACE: 3,
    // PREPLACE: 4,
    AIM: 1,
    HAT_SWITCH: 1,
    MOVE: 1,
    WEAPON_SELECT: 1
} as const;

interface AllocationPool {
    ATTACK: number;
    AIM: number;
    HAT_SWITCH: number;
    FOOD: number;
    MOVE: number;
    WEAPON_SELECT: number;
}

export default class PacketTracker {
    static generation = 0;
    private static isInitialized = false;
    private static history = new Float64Array(500);

    private static head = 0;
    private static count = 0;
    private static BASELINE = 14;
    // Per-tick reserve for future ticks: everything except FOOD. A full heal is
    // reserved once (current tick); reserving it again per lookahead tick starved PLACE.
    private static readonly FUTURE_BASELINE = PacketAllocationPool.ATTACK + PacketAllocationPool.AIM +
        PacketAllocationPool.HAT_SWITCH + PacketAllocationPool.MOVE + PacketAllocationPool.WEAPON_SELECT;
    private static currentBaseline = 14;
    private static reservedPackets = 0;
    private static queuedPackets = 0;
    static TOTAL_FOOD = 3;

    private static limitSetting?: string;
    private static strictnessSetting?: string;
    private static capacity = 60;
    private static ticksAhead = 2;

    // One hint for now and one for each of the four prediction horizons.
    private static readonly recentCounts = new Uint16Array(5);

    private static preallocationPool: AllocationPool = {
        ATTACK: PacketAllocationPool.ATTACK,
        AIM: PacketAllocationPool.AIM,
        HAT_SWITCH: PacketAllocationPool.HAT_SWITCH,
        FOOD: PacketAllocationPool.FOOD * this.TOTAL_FOOD,
        MOVE: PacketAllocationPool.MOVE,
        WEAPON_SELECT: PacketAllocationPool.WEAPON_SELECT
    };

    static init() {
        this.generation++;
        this.isInitialized = true;
        this.head = 0;
        this.count = 0;
        this.reservedPackets = 0;
        this.queuedPackets = 0;
        this.recentCounts.fill(0);
        this.allocate();
    }

    static use(type: keyof typeof PacketAllocationPool, amount: number) {
        this.reservedPackets += PacketAllocationPool[type] * amount;
    }

    static adjustFoodAllocation(foodID: number) {
        const val = HealerUtils.getFoodValue(foodID);
        if (!(val > 0)) return;
        const total = Math.ceil(100 / val);

        if (total === this.TOTAL_FOOD) return;
        const oldCost = PacketAllocationPool.FOOD * this.TOTAL_FOOD;
        const newCost = PacketAllocationPool.FOOD * total;
        this.TOTAL_FOOD = total;

        this.BASELINE = PacketAllocationPool.ATTACK + PacketAllocationPool.AIM +
            PacketAllocationPool.HAT_SWITCH + newCost +
            PacketAllocationPool.MOVE + PacketAllocationPool.WEAPON_SELECT;

        if (this.isInitialized) {
            const prevRemaining = this.preallocationPool.FOOD;
            const consumed = Math.max(0, oldCost - prevRemaining);
            const nextRemaining = Math.max(0, newCost - consumed);
            this.preallocationPool.FOOD = nextRemaining;
            this.currentBaseline += nextRemaining - prevRemaining;
        }
    }

    static allocate() {
        if (!this.isInitialized) return;
        this.currentBaseline = this.BASELINE;

        this.preallocationPool.ATTACK = PacketAllocationPool.ATTACK;
        this.preallocationPool.AIM = PacketAllocationPool.AIM;
        this.preallocationPool.HAT_SWITCH = PacketAllocationPool.HAT_SWITCH;
        this.preallocationPool.FOOD = PacketAllocationPool.FOOD * this.TOTAL_FOOD;
        this.preallocationPool.MOVE = PacketAllocationPool.MOVE;
        this.preallocationPool.WEAPON_SELECT = PacketAllocationPool.WEAPON_SELECT;
    }

    static freeAfterUse(type: keyof typeof PacketAllocationPool, amount: number) {
        const totalAmount = PacketAllocationPool[type] * amount;
        this.reservedPackets = Math.max(0, this.reservedPackets - totalAmount);
    }

    static free(type: keyof AllocationPool, amount: number | "ALL") {
        if (!this.isInitialized) return;
        let totalCost = 0;

        if (amount === "ALL") {
            totalCost = this.preallocationPool[type];
        } else if (typeof amount === "number" && amount > 0) {
            totalCost = PacketAllocationPool[type] * amount;
            if (this.preallocationPool[type] - totalCost < 0) return;
        } else {
            return;
        }

        this.preallocationPool[type] -= totalCost;
        this.currentBaseline -= totalCost;
    }

    // Shrink this tick's FOOD reserve to `uses` heals (never grows it back).
    static keepFood(uses: number) {
        if (!this.isInitialized) return;
        const keep = PacketAllocationPool.FOOD * Math.max(0, Math.floor(uses));
        const extra = this.preallocationPool.FOOD - keep;
        if (extra <= 0) return;
        this.preallocationPool.FOOD = keep;
        this.currentBaseline -= extra;
    }

    static request(type: keyof typeof PacketAllocationPool, amount: number, paddingAmount: number = 0) {
        if (!this.isInitialized) return 0;
        if (!Number.isFinite(amount) || amount <= 0) return 0;
        amount = Math.floor(amount);
        if (amount <= 0) return 0;
        const padding = Number.isFinite(paddingAmount) ? Math.max(0, paddingAmount) : 0;

        const now = performance.now();
        const unitCost = PacketAllocationPool[type];
        const reserved = this.currentBaseline + this.reservedPackets + this.queuedPackets;
        const limit = Menu.getValue("packetBudgetLimit");
        if (limit !== this.limitSetting) {
            this.limitSetting = limit;
            const parsed = parseInt(limit);
            this.capacity = isNaN(parsed) ? 60 : parsed;
        }
        const capacity = this.capacity;
        const maxAllowedCost = capacity - this.countAt(now) - reserved;
        if (maxAllowedCost < unitCost) return 0;

        amount = Math.min(amount, Math.floor(maxAllowedCost / unitCost));
        const strictness = Menu.getValue("packetBudgetStrictness");
        if (strictness !== this.strictnessSetting) {
            this.strictnessSetting = strictness;
            const parsed = parseInt(strictness);
            this.ticksAhead = isNaN(parsed) ? 2 : parsed;
        }

        if (this.ticksAhead <= 0) return amount;
        // Same ping source (median) as HatSystem echo windows and preplace timing.
        const halfAvgPing = PingTracker.getSmoothedPing() / 2;
        const realNow = now - halfAvgPing;
        for (let i = 1; i <= this.ticksAhead; i++) {
            const futureTime = realNow + (ScriptConfig.SERVER_UPDATE_SPEED * i) - (halfAvgPing * i);
            const futureHeadroom = capacity - this.countAt(futureTime, i) - reserved - i * this.FUTURE_BASELINE;

            if (futureHeadroom < unitCost + padding) return 0;
            amount = Math.min(amount, Math.floor(futureHeadroom / unitCost));
        }

        return amount;
    }

    static add() {
        if (!this.isInitialized) return;

        const now = performance.now();
        const history = this.history;
        history[this.head] = now;
        if (++this.head === history.length) this.head = 0;
        if (this.count < history.length) this.count++;
    }

    static getCurrent() {
        return this.isInitialized ? this.countAt(performance.now()) : 0;
    }

    static queue() { this.queuedPackets++; }
    // Static arrow so it can be passed as a TaskScheduler onCancel without binding.
    static readonly dequeue = () => { if (PacketTracker.queuedPackets) PacketTracker.queuedPackets--; };

    // The history is chronological, even across wrap. Do not discard expired
    // entries here: a high-ping prediction may query an earlier instant.
    private static countAt(now: number, horizon = 0) {
        const count = this.count;
        if (!count) return 0;
        const history = this.history;
        const head = this.head;
        let lo = 0, hi = count;
        // Validate both sides of the previous expiry boundary. This remains
        // exact across writes, ring wrap and a prediction moving backwards.
        if (horizon < this.recentCounts.length) {
            const hint = this.recentCounts[horizon];
            let first = head - hint;
            if (first < 0) first += history.length;
            if (hint && now - history[first] > 1000) {
                hi = hint - 1;
            } else if (hint === count || now - history[first ? first - 1 : history.length - 1] > 1000) {
                return hint;
            } else {
                lo = hint + 1;
            }
        }

        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            const index = head - 1 - mid;
            const time = history[index < 0 ? index + history.length : index];
            if (now - time > 1000) hi = mid;
            else lo = mid + 1;
        }
        if (horizon < this.recentCounts.length) this.recentCounts[horizon] = lo;
        return lo;
    }
}
