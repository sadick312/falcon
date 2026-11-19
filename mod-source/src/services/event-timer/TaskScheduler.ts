interface ITaskAction {
    dt: number;
    active: boolean;
    callback: () => void;
}

export default class TaskScheduler {
    private static lastPolled = performance.now();
    private static timers: ITaskAction[] = [];
    private static isRunning = false;
    private static channel = new MessageChannel();
    /** A coarse setTimeout wait before the next due task, so the MessageChannel loop doesn't spin a core meanwhile. */
    private static sleepTimer: ReturnType<typeof setTimeout> | undefined;
    private static wakeAt = 0;

    /** Spin (exact) only for the last few ms: browsers can fire setTimeout a few ms late. */
    static SPIN_MS = 4;

    static minDt = Infinity;

    static init() {
        this.channel.port1.onmessage = () => this.poll();
        // Hidden mid-sleep: the pending setTimeout may now be throttled, so go back to spinning.
        if (this.listening) return;
        this.listening = true;
        document.addEventListener("visibilitychange", () => {
            if (this.sleepTimer !== undefined) this.wake();
        });
    }

    private static listening = false;

    static setTimeout(cb: () => void, speed: number) {
        if (speed <= this.minDt && isFinite(this.minDt)) return cb();

        const timers = this.timers;
        let hasScheduled = false;

        for (let i = 0, len = timers.length; i < len; i++) {
            const timer = timers[i];

            if (timer && !timer.active) {
                timer.dt = speed;
                timer.callback = cb;
                timer.active = true;
                hasScheduled = true;
                break;
            }
        }

        if (!hasScheduled) this.timers.push({ callback: cb, dt: speed, active: true });

        if (!this.isRunning) {
            this.isRunning = true;
            this.lastPolled = performance.now();
            this.channel.port2.postMessage(null);
        } else if (this.sleepTimer !== undefined && performance.now() + speed - this.SPIN_MS < this.wakeAt) {
            // Asleep past this task's time: wake up now and let poll pick the right wait.
            this.wake();
        }
    }

    private static wake() {
        clearTimeout(this.sleepTimer);
        this.sleepTimer = undefined;
        this.channel.port2.postMessage(null);
    }

    private static poll() {
        const timers = this.timers;
        const dt = performance.now() - this.lastPolled;

        if (dt > 0 && dt < this.minDt) {
            this.minDt = dt;
        }

        const threshold = isFinite(this.minDt) ? this.minDt : 0;
        this.lastPolled = performance.now();
        let activeTimers = 0;
        let nextDue = Infinity;

        for (let i = 0, len = timers.length; i < len; i++) {
            const timer = timers[i];
            if (!timer || !timer.active) continue;

            timer.dt -= dt;
            if (timer.dt <= threshold) {
                timer.active = false;
                // A throwing task used to end this poll before it re-posted, with isRunning left true: no task ever
                // ran again.
                try {
                    timer.callback();
                } catch (err) {
                    console.error("[Falcon] A scheduled task failed.", err);
                }
            } else {
                activeTimers++;
                if (timer.dt < nextDue) nextDue = timer.dt;
            }
        }

        if (activeTimers === 0 && this.isRunning) {
            this.isRunning = false;
            return;
        }

        // A task scheduled by a callback above is active but not in nextDue: re-check the list before sleeping.
        for (let i = 0, len = timers.length; i < len; i++) {
            const timer = timers[i];
            if (timer && timer.active && timer.dt < nextDue) nextDue = timer.dt;
        }

        const sleep = nextDue - this.SPIN_MS;
        // Hidden tabs throttle setTimeout to ~1 s, too late for a held heal: keep spinning there.
        if (sleep > 0 && document.visibilityState === "visible") {
            this.wakeAt = this.lastPolled + sleep;
            this.sleepTimer = setTimeout(() => {
                this.sleepTimer = undefined;
                this.poll();
            }, sleep);
            return;
        }

        this.channel.port2.postMessage(null);
    }
}
