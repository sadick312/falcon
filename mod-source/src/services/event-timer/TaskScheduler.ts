interface Task {
    deadline: number;
    callback: () => void;
    onCancel?: () => void;
}

// Short per-connection queue. Incoming and outgoing latency simulation share
// this clock with preplacements, so a late wake must still honor wire order.
export default class TaskScheduler {
    private static readonly timers: Task[] = [];
    private static readonly freeTasks: Task[] = [];
    private static head = 0;
    private static readonly wake = () => {
        this.sleepTimer = null;
        this.poll();
    };
    private static readonly channel = new MessageChannel();
    private static sleepTimer: ReturnType<typeof setTimeout> | null = null;
    private static isRunning = false;
    private static generation = 0;
    private static readonly SPIN_THRESHOLD_MS = 4;

    private static ensureChannel() {
        if (!this.channel.port1.onmessage) {
            this.channel.port1.onmessage = event => {
                if (event.data === this.generation) this.poll();
            };
        }
    }

    static init() {
        this.stop();
        this.ensureChannel();
    }

    static stop() {
        this.generation++;
        if (this.sleepTimer !== null) clearTimeout(this.sleepTimer);
        this.sleepTimer = null;

        const canceled = this.head < this.timers.length ? this.timers.slice(this.head) : null;
        this.head = this.timers.length = 0;
        this.isRunning = false;

        if (!canceled) return;
        for (let i = 0; i < canceled.length; i++) {
            const task = canceled[i];
            try {
                task.onCancel?.();
            } catch (error) {
                console.error("[Falcon] TaskScheduler cancellation failed:", error);
            }
            task.callback = this.wake;
            task.onCancel = undefined;
            if (this.freeTasks.length < 256) {
                this.freeTasks.push(task);
            }
        }
    }

    // Remove one outstanding timer by its stable callback. An already armed
    // wake may run early for the next timer, which poll will re-arm.
    static cancel(callback: () => void) {
        const queue = this.timers;
        for (let i = this.head; i < queue.length; i++) {
            const task = queue[i];
            if (task.callback !== callback) continue;
            queue.copyWithin(i, i + 1);
            queue.pop();
            task.onCancel?.();
            task.callback = this.wake;
            task.onCancel = undefined;
            if (this.freeTasks.length < 256) this.freeTasks.push(task);
            return;
        }
    }

    static setTimeout(callback: () => void, speed: number, onCancel?: () => void) {
        if (!(speed > 0) || !Number.isFinite(speed)) return callback();
        const deadline = performance.now() + speed;
        const queue = this.timers;
        let i = queue.length;
        while (i > this.head && queue[i - 1].deadline > deadline) {
            queue[i] = queue[i - 1];
            i--;
        }
        const task = this.freeTasks.pop();
        if (task) {
            task.deadline = deadline;
            task.callback = callback;
            task.onCancel = onCancel;
            queue[i] = task;
        } else queue[i] = { deadline, callback, onCancel };

        if (this.isRunning) {
            if (i !== this.head || this.sleepTimer === null) return;
            clearTimeout(this.sleepTimer);
            this.sleepTimer = null;
        }
        this.ensureChannel();
        this.isRunning = true;
        this.channel.port2.postMessage(this.generation);
    }

    private static armNext(deadline: number) {
        const remaining = deadline - performance.now();
        if (remaining > this.SPIN_THRESHOLD_MS) {
            this.sleepTimer = setTimeout(this.wake, Math.max(1, Math.floor(remaining - this.SPIN_THRESHOLD_MS)));
        } else {
            this.channel.port2.postMessage(this.generation);
        }
    }

    private static poll() {
        const generation = this.generation;
        const now = performance.now();
        const queue = this.timers;
        while (this.head < queue.length && queue[this.head].deadline <= now) {
            const task = queue[this.head++];
            try {
                task.callback();
            } catch (error) {
                console.error("[Falcon] TaskScheduler callback threw:", error);
            }
            if (generation !== this.generation) return;
            task.callback = this.wake; // release the packet closure
            task.onCancel = undefined;
            if (this.freeTasks.length < 256) {
                this.freeTasks.push(task);
            }
        }
        // Drain overdue bursts without shifting the remaining queue once per task.
        if (this.head === queue.length) {
            this.head = queue.length = 0;
            this.isRunning = false;
            return;
        }

        if (this.head >= 32 && this.head * 2 >= queue.length) {
            queue.copyWithin(0, this.head);
            queue.length -= this.head;
            this.head = 0;
        }
        this.armNext(queue[this.head].deadline);
    }
}
