// TEMPORARY measurement probe for the perf/optimization branch; remove before merging.
// Console: __falconPerf.report() prints and returns the numbers, __falconPerf.reset() starts a new window.
// Hot path cost: a few performance.now() calls and number adds; no per-call allocation.

interface Stat { n: number; sum: number; max: number }

const FRAME_CAP = 8192;
const SLOW_FRAME_MS = 16.7;
const HEAP_SAMPLE_MS = 10e3;

const newStat = (): Stat => ({ n: 0, sum: 0, max: 0 });
const round = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

export default class PerfProbe {
    private static frameWork = new Float64Array(FRAME_CAP);
    private static frameGap = new Float64Array(FRAME_CAP);
    private static frameCount = 0;
    private static lastFrameStart = 0;
    private static startedAt = performance.now();

    private static stats: Record<string, Stat> = {};
    private static handlers: Record<string, Stat> = {};
    private static longTaskCount = 0;
    private static longTaskMs = 0;
    private static heapMB: number[] = [];

    static frame(start: number, end: number) {
        const i = this.frameCount++ % FRAME_CAP;
        this.frameWork[i] = end - start;
        this.frameGap[i] = this.lastFrameStart ? start - this.lastFrameStart : 0;
        this.lastFrameStart = start;
    }

    static add(name: string, ms: number) {
        let s = this.stats[name];
        if (!s) s = this.stats[name] = newStat();
        s.n++;
        s.sum += ms;
        if (ms > s.max) s.max = ms;
    }

    static handler(type: string, ms: number) {
        let s = this.handlers[type];
        if (!s) s = this.handlers[type] = newStat();
        s.n++;
        s.sum += ms;
        if (ms > s.max) s.max = ms;
    }

    static reset() {
        this.frameCount = 0;
        this.lastFrameStart = 0;
        this.startedAt = performance.now();
        this.stats = {};
        this.handlers = {};
        this.longTaskCount = 0;
        this.longTaskMs = 0;
        this.heapMB.length = 0;
        this.sampleHeap();
    }

    private static sampleHeap() {
        const mem = (performance as any).memory;
        if (mem) this.heapMB.push(round(mem.usedJSHeapSize / 1048576, 1));
    }

    private static pct(sorted: Float64Array, p: number) {
        if (sorted.length === 0) return 0;
        return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
    }

    private static summarize(rec: Record<string, Stat>, seconds: number) {
        return Object.entries(rec)
            .map(([name, s]) => ({ name, perSec: round(s.n / seconds, 1), avgMs: round(s.sum / s.n), maxMs: round(s.max), totalMsPerSec: round(s.sum / seconds) }))
            .sort((a, b) => b.totalMsPerSec - a.totalMsPerSec);
    }

    static report() {
        const seconds = (performance.now() - this.startedAt) / 1e3;
        const n = Math.min(this.frameCount, FRAME_CAP);
        const work = this.frameWork.slice(0, n).sort();
        const gap = this.frameGap.slice(0, n).sort();
        let workSum = 0;
        let slow = 0;
        for (let i = 0; i < n; i++) {
            workSum += work[i];
            if (work[i] > SLOW_FRAME_MS) slow++;
        }
        let gapSum = 0;
        let jank = 0;
        for (let i = 0; i < n; i++) {
            gapSum += gap[i];
            if (gap[i] > 2 * SLOW_FRAME_MS) jank++;
        }
        this.sampleHeap();

        const result = {
            seconds: round(seconds, 1),
            fps: round(this.frameCount / seconds, 1),
            frameWorkMs: { avg: round(n ? workSum / n : 0), p50: round(this.pct(work, .5)), p95: round(this.pct(work, .95)), p99: round(this.pct(work, .99)), max: round(work[n - 1] ?? 0), over16_7: slow },
            frameGapMs: { avg: round(n ? gapSum / n : 0), p95: round(this.pct(gap, .95)), max: round(gap[n - 1] ?? 0), over33: jank },
            longTasks: { count: this.longTaskCount, totalMs: round(this.longTaskMs, 1) },
            heapMB: this.heapMB.length ? { first: this.heapMB[0], last: this.heapMB[this.heapMB.length - 1], peak: Math.max(...this.heapMB) } : "n/a",
            stats: this.summarize(this.stats, seconds),
            handlers: this.summarize(this.handlers, seconds).slice(0, 12)
        };

        console.log("[Falcon perf]", JSON.stringify(result));
        return result;
    }

    static init() {
        try {
            new PerformanceObserver((list) => {
                for (const e of list.getEntries()) {
                    this.longTaskCount++;
                    this.longTaskMs += e.duration;
                }
            }).observe({ type: "longtask", buffered: true });
        } catch { /* longtask unsupported: count stays 0 */ }

        this.sampleHeap();
        setInterval(() => this.sampleHeap(), HEAP_SAMPLE_MS);
        (window as any).__falconPerf = { report: () => this.report(), reset: () => this.reset() };
    }
}

PerfProbe.init();
