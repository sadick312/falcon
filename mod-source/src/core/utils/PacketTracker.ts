import HealerUtils from "@core/mod/defense/utils/HealerUtils";
import Timing from "@core/mod/utils/Timing";
import Menu from "@menu/Menu";
import ScriptConfig from "@utils/config/ScriptConfig";

const PacketAllocationPool = {
    ATTACK: 1,
    FOOD: 3,
    PLACE: 3,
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
    private static isInitialized = false;
    private static history = new Float64Array(500);

    private static head = 0;
    private static count = 0;
    /** Every entry is >= the one before it (performance.now never goes back), so countInWindow can binary search.
     *  Stays false once an entry is out of order (not expected); countInWindow then scans linearly as before. */
    private static inOrder = true;
    private static BASELINE = 14;
    private static currentBaseline = 14;
    private static reservedPackets = 0;
    static TOTAL_FOOD = 3;

    private static get maxCapacity() {
        const parsed = parseInt(Menu.getValue("packetBudgetLimit"));
        return isNaN(parsed) ? 110 : parsed;
    }

    private static preallocationPool: AllocationPool = {
        ATTACK: PacketAllocationPool.ATTACK,
        AIM: PacketAllocationPool.AIM,
        HAT_SWITCH: PacketAllocationPool.HAT_SWITCH,
        FOOD: PacketAllocationPool.FOOD * this.TOTAL_FOOD,
        MOVE: PacketAllocationPool.MOVE,
        WEAPON_SELECT: PacketAllocationPool.WEAPON_SELECT
    };

    static init() {
        if (this.isInitialized) return;
        this.isInitialized = true;
    }

    static use(type: keyof typeof PacketAllocationPool, amount: number) {
        this.reservedPackets += PacketAllocationPool[type] * amount;
    }

    static adjustFoodAllocation(foodID: number) {
        const val = HealerUtils.getFoodValue(foodID);
        const total = Math.ceil(100 / val);

        if (total === this.TOTAL_FOOD) return;
        this.TOTAL_FOOD = total;

        const totalFoodCost = PacketAllocationPool.FOOD * this.TOTAL_FOOD;
        this.BASELINE =
            PacketAllocationPool.ATTACK +
            PacketAllocationPool.AIM +
            PacketAllocationPool.HAT_SWITCH +
            totalFoodCost +
            PacketAllocationPool.MOVE +
            PacketAllocationPool.WEAPON_SELECT;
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
        let totalCost: number;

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

    static request(type: keyof typeof PacketAllocationPool, amount: number, paddingAmount: number = 0) {
        if (!this.isInitialized) return 0;
        if (amount <= 0) return 0;

        // History holds our send times. Every packet takes the same one-way trip to the server, so the trip cancels
        // out: a packet sent at s is still in the server's 1 s window when tick i's packet arrives while
        // (now + 111 * i) - s <= 1000 (F-07; subtracting half the ping here and per tick kept old packets counted up to
        // 450 ms too long at 300 ms ping). With "Jitter-Safe Timing", older packets are counted for one jitter longer:
        // an old packet that was late and a new one that is early reach the server up to one jitter closer together.
        const windowNow = performance.now() - Timing.jitterMargin();
        const unitCost = PacketAllocationPool[type];

        const currentUsage = this.getCurrent() + this.currentBaseline + this.reservedPackets;
        const maxAllowedCost = this.maxCapacity - currentUsage;
        if (maxAllowedCost < unitCost) return 0;

        amount = Math.min(amount, Math.floor(maxAllowedCost / unitCost));
        const ticksAhead = parseInt(Menu.getValue("packetBudgetStrictness"));
        const ticksToPredict = isNaN(ticksAhead) ? 2 : ticksAhead;

        for (let i = 1; i <= ticksToPredict; i++) {
            const futureTime = windowNow + ScriptConfig.SERVER_UPDATE_SPEED * i;
            const survivingHistory = this.countInWindow(futureTime);

            const futureGuaranteedBaseline = this.currentBaseline + this.reservedPackets + i * this.BASELINE;
            const futureLoadBeforeRequest = survivingHistory + futureGuaranteedBaseline;
            const futureHeadroom = this.maxCapacity - futureLoadBeforeRequest;

            if (futureHeadroom < unitCost + paddingAmount) return 0;
            amount = Math.min(amount, Math.floor(futureHeadroom / unitCost));
        }

        return amount;
    }

    /** `now`: when the packet goes out; later than performance.now() for a packet Artificial Ping holds back. */
    static add(now = performance.now()) {
        if (!this.isInitialized) return;

        // Full buffer whose oldest entry is still inside the 1 s window: more than 500/s, stop recording. This also
        // fired on the empty slots (time 0), so nothing was counted in the first second after the page loaded.
        if (this.count === this.history.length && now - (this.history[this.head] ?? 0) <= 1e3) return;

        if (this.count > 0 && now < (this.history[(this.head - 1 + this.history.length) % this.history.length] ?? 0)) {
            this.inOrder = false;
        }
        this.history[this.head] = now;
        this.head = (this.head + 1) % this.history.length;
        this.count = Math.min(this.count + 1, this.history.length);
    }

    /**
     * Entries counted newest first until the first one with `refTime - time > 1000` (the old linear scan's rule,
     * same comparison). With the entries in time order that rule is false for a newest run and true after it, so a
     * binary search finds the same count in ~9 steps instead of one step per packet of the last second.
     */
    private static countInWindow(refTime: number) {
        const totalLength = this.history.length;
        const head = this.head;
        const count = this.count;

        if (!this.inOrder) {
            let n = 0;
            for (let j = 0; j < count; j++) {
                if (refTime - (this.history[(head - 1 - j + totalLength) % totalLength] ?? 0) > 1e3) break;
                n++;
            }
            return n;
        }

        // First j (0 = newest) whose entry is outside the window; `count` if none is.
        let lo = 0;
        let hi = count;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (refTime - (this.history[(head - 1 - mid + totalLength) % totalLength] ?? 0) > 1e3) hi = mid;
            else lo = mid + 1;
        }
        return lo;
    }

    static getCurrent() {
        if (!this.isInitialized) return 0;

        return this.countInWindow(performance.now());
    }
}
