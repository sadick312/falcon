const NOOP = () => {};

interface ITaskAction {
    deadline: number;
    active: boolean;
    callback: () => void;
}

export default class TaskScheduler {
    private static lastPolled = performance.now();
    private static timers: ITaskAction[] = [];
    private static isRunning = false;
    private static sleepTimer: ReturnType<typeof setTimeout> | null = null;
    private static channel = new MessageChannel();

    // Yield via setTimeout until the final 18ms so MessageChannel doesn't saturate 100% CPU
    // and starve WebSocket onmessage / rAF while waiting for ~70-100ms preplacements.
    private static readonly SPIN_THRESHOLD_MS = 18;
    static minDt = Infinity;

    static init() {
        this.channel.port1.onmessage = () => this.poll();
    }

    static setTimeout(cb: () => void, speed: number) {
        if (speed <= this.minDt && isFinite(this.minDt)) return cb();

        const now = performance.now();
        const deadline = now + speed;
        const timers = this.timers;
        let hasScheduled = false;

        for (let i = 0, len = timers.length; i < len; i++) {
            const timer = timers[i];

            if (!timer.active) {
                timer.deadline = deadline;
                timer.callback = cb;
                timer.active = true;
                hasScheduled = true;
                break;
            }
        }

        if (!hasScheduled)
            this.timers.push({ callback: cb, deadline, active: true });

        if (!this.isRunning) {
            this.isRunning = true;
            this.lastPolled = now;
            this.channel.port2.postMessage(null);
        } else if (this.sleepTimer !== null) {
            // Wake immediately so a shorter timer is never delayed by an earlier sleep
            clearTimeout(this.sleepTimer);
            this.sleepTimer = null;
            this.channel.port2.postMessage(null);
        }
    }

    private static poll() {
        const now = performance.now();
        const dt = now - this.lastPolled;

        if (dt > 0 && dt < this.minDt) {
            this.minDt = dt;
        }

        const threshold = isFinite(this.minDt) ? this.minDt : 0;
        this.lastPolled = now;

        const timers = this.timers;
        let minRemaining = Infinity;

        for (let i = 0, len = timers.length; i < len; i++) {
            const timer = timers[i];
            if (!timer.active) continue;

            const remaining = timer.deadline - now;
            if (remaining <= threshold) {
                timer.active = false;
                const cb = timer.callback;
                timer.callback = NOOP;

                // a throwing callback must not stop the loop: isRunning would stay true and no timer would ever fire again
                try {
                    cb();
                } catch (error) {
                    console.error("[Falcon] TaskScheduler callback threw:", error);
                }
            } else if (remaining < minRemaining) {
                minRemaining = remaining;
            }
        }

        // Re-check in case a callback scheduled a new timer synchronously
        for (let i = 0, len = timers.length; i < len; i++) {
            const timer = timers[i];
            if (timer.active) {
                const rem = timer.deadline - performance.now();
                if (rem < minRemaining) minRemaining = rem;
            }
        }

        if (!isFinite(minRemaining)) {
            this.isRunning = false;
            return;
        }

        if (minRemaining > this.SPIN_THRESHOLD_MS) {
            const sleepMs = Math.max(1, Math.floor(minRemaining - this.SPIN_THRESHOLD_MS));
            this.sleepTimer = setTimeout(() => {
                this.sleepTimer = null;
                this.poll();
            }, sleepMs);
            return;
        }

        this.channel.port2.postMessage(null);
    }
}