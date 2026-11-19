interface ITaskAction {
    /** Time left, counted from lastPolled. */
    dt: number;
    active: boolean;
    /** Added by a callback during this poll: this poll's dt (time before it existed) must not be taken off it. */
    fresh: boolean;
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
    private static polling = false;

    static setTimeout(cb: () => void, speed: number) {
        if (speed <= this.minDt && isFinite(this.minDt)) return cb();

        const now = performance.now();
        const starting = !this.isRunning;
        if (starting) this.lastPolled = now;
        // Due time relative to the last poll; a long sleep since then must not make this task fire early.
        const dt = speed + (now - this.lastPolled);

        const timers = this.timers;
        let hasScheduled = false;

        for (let i = 0, len = timers.length; i < len; i++) {
            const timer = timers[i];

            if (timer && !timer.active) {
                timer.dt = dt;
                timer.callback = cb;
                timer.active = true;
                timer.fresh = this.polling;
                hasScheduled = true;
                break;
            }
        }

        if (!hasScheduled) this.timers.push({ callback: cb, dt, active: true, fresh: this.polling });

        if (starting) {
            this.isRunning = true;
            this.channel.port2.postMessage(null);
        } else if (this.sleepTimer !== undefined && this.lastPolled + dt - this.SPIN_MS < this.wakeAt) {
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
        this.polling = true;

        for (let i = 0, len = timers.length; i < len; i++) {
            const timer = timers[i];
            if (!timer || !timer.active || timer.fresh) continue;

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
            }
        }
        this.polling = false;

        // Counted after the callbacks, so a task one of them scheduled keeps the loop going (it used to be stranded
        // until the next setTimeout from outside).
        let activeTimers = 0;
        let nextDue = Infinity;
        for (let i = 0, len = timers.length; i < len; i++) {
            const timer = timers[i];
            if (!timer || !timer.active) continue;
            timer.fresh = false;
            activeTimers++;
            if (timer.dt < nextDue) nextDue = timer.dt;
        }

        if (activeTimers === 0) {
            this.isRunning = false;
            return;
        }

        // The callbacks took time: sleep from now, not from lastPolled.
        const now = performance.now();
        const sleep = this.lastPolled + nextDue - now - this.SPIN_MS;
        // Hidden tabs throttle setTimeout to ~1 s, too late for a held heal: keep spinning there.
        if (sleep > 0 && document.visibilityState === "visible") {
            this.wakeAt = now + sleep;
            this.sleepTimer = setTimeout(() => {
                this.sleepTimer = undefined;
                this.poll();
            }, sleep);
            return;
        }

        this.channel.port2.postMessage(null);
    }
}
