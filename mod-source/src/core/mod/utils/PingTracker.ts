
export default class PingTracker {
    private static pingHistory = new Float64Array(5);
    private static sortedBuf = new Float64Array(5);
    private static instantaneousPing = 50;

    private static head = 0;
    private static count = 0;

    static reset() {
        this.head = this.count = 0;
        this.instantaneousPing = 50;
    }

    static update(newPing: number) {
        if (!Number.isFinite(newPing) || newPing < 0 || newPing > 5000) return;

        this.instantaneousPing = newPing;

        this.pingHistory[this.head] = newPing;
        this.count = Math.min(this.count + 1, this.pingHistory.length);
        this.head = (this.head + 1) % this.pingHistory.length;
    }

    static getCurrentPing() {
        return this.instantaneousPing;
    }

    static getAveragePing() {
        if (this.count === 0) return this.instantaneousPing;
        let total = 0;

        for (let i = 0; i < this.count; i++) {
            total += this.pingHistory[i];
        }

        return total / this.count;
    }

    static getSmoothedPing() {
        const len = this.count;
        if (len < 3) return this.getAveragePing();

        const buf = this.sortedBuf;
        for (let i = 0; i < len; i++) {
            buf[i] = this.pingHistory[i];
        }

        // insertion sort on <= 5 elements (zero allocations)
        for (let i = 1; i < len; i++) {
            const key = buf[i];
            let j = i - 1;
            while (j >= 0 && buf[j] > key) {
                buf[j + 1] = buf[j];
                j--;
            }
            buf[j + 1] = key;
        }

        return buf[len >> 1];
    }
}
