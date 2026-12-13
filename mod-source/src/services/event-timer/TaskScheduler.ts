interface Task {
    deadline: number;
    callback: () => void;
}

// Short per-connection queue. Incoming and outgoing latency simulation share
// this clock with preplacements, so a late wake must still honor wire order.
export default class TaskScheduler {
    private static readonly timers: Task[] = [];
    private static readonly channel = new MessageChannel();
    private static sleepTimer: ReturnType<typeof setTimeout> | null = null;
    private static isRunning = false;
    private static generation = 0;
    private static readonly SPIN_THRESHOLD_MS = 18;

    static init() {
        this.stop();
        this.channel.port1.onmessage = event => {
            if (event.data === this.generation) this.poll();
        };
    }

    static stop() {
        this.generation++;
        this.timers.length = 0;
        this.isRunning = false;
        if (this.sleepTimer !== null) clearTimeout(this.sleepTimer);
        this.sleepTimer = null;
    }

    static setTimeout(callback: () => void, speed: number) {
        if (!(speed > 0) || !Number.isFinite(speed)) return callback();
        const deadline = performance.now() + speed;
        const queue = this.timers;
        let i = queue.length;
        while (i > 0 && queue[i - 1].deadline > deadline) {
            queue[i] = queue[i - 1];
            i--;
        }
        queue[i] = { deadline, callback };

        if (this.isRunning) {
            if (i !== 0 || this.sleepTimer === null) return;
            clearTimeout(this.sleepTimer);
            this.sleepTimer = null;
        }
        this.isRunning = true;
        this.channel.port2.postMessage(this.generation);
    }

    private static poll() {
        const generation = this.generation;
        const now = performance.now();
        const queue = this.timers;
        while (queue.length && queue[0].deadline <= now) {
            const task = queue.shift()!;
            try {
                task.callback();
            } catch (error) {
                console.error("[Falcon] TaskScheduler callback threw:", error);
            }
            if (generation !== this.generation) return;
        }
        if (!queue.length) {
            this.isRunning = false;
            return;
        }

        const remaining = queue[0].deadline - performance.now();
        if (remaining > this.SPIN_THRESHOLD_MS) {
            this.sleepTimer = setTimeout(() => {
                this.sleepTimer = null;
                this.poll();
            }, Math.max(1, Math.floor(remaining - this.SPIN_THRESHOLD_MS)));
        } else {
            this.channel.port2.postMessage(generation);
        }
    }
}
