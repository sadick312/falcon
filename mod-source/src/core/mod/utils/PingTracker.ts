
export default class PingTracker {
    private static readonly pingHistory = new Float64Array(5);
    private static readonly sortedBuf = new Float64Array(5);
    private static instantaneousPing = 50;

    private static average = 50;
    private static smoothed = 50;
    private static head = 0;
    private static count = 0;

    static reset() {
        this.head = this.count = 0;
        this.instantaneousPing = this.average = this.smoothed = 50;
    }

    static update(newPing: number) {
        if (!Number.isFinite(newPing) || newPing < 0 || newPing > 5000) return;

        this.instantaneousPing = newPing;

        this.pingHistory[this.head] = newPing;
        this.count = Math.min(this.count + 1, this.pingHistory.length);
        this.head = (this.head + 1) % this.pingHistory.length;
        // Keep the original summation order even after ring wrap.
        let total = 0;
        for (let i = 0; i < this.count; i++) total += this.pingHistory[i];
        this.average = total / this.count;
        this.smoothed = this.count < 3 ? this.average : this.median();
    }

    static getCurrentPing() {
        return this.instantaneousPing;
    }

    static getAveragePing() {
        return this.average;
    }

    static getSmoothedPing() {
        return this.smoothed;
    }

    private static median() {
        const len = this.count;
        const history = this.pingHistory;
        const buf = this.sortedBuf;

        // Build the sorted buffer directly from the ping history.
        buf[0] = history[0];

        for (let i = 1; i < len; i++) {
            const key = history[i];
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
