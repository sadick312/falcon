import TickArbiter from "@core/utils/TickArbiter";

/**
 * Opt-in per-step timing for the tick (`ModManager.safe`) and the render loop.
 * Toggled with the `!prof` chat command; while off, callers only pay one boolean check.
 * Used to find what really costs time in a fight before optimizing anything.
 */
export default class TickProfiler {
    static enabled = false;
    private static startedAt = 0;
    // Header [totalMs, maxMs, count], then a bounded ring. Sort only on stop.
    private static readonly SAMPLES = 1024;
    private static readonly stats = new Map<string, Float64Array>();

    static record(name: string, ms: number) {
        if (!Number.isFinite(ms) || ms < 0) return;
        let s = this.stats.get(name);
        if (!s) {
            s = new Float64Array(3 + this.SAMPLES);
            this.stats.set(name, s);
        }
        s[0] += ms;
        if (ms > s[1]) s[1] = ms;
        s[3 + s[2] % this.SAMPLES] = ms;
        s[2]++;
    }

    /** Starts a fresh run, or stops the current one and returns its report lines (slowest total first). */
    static toggle(): string[] | null {
        if (!this.enabled) {
            for (const s of this.stats.values()) s.fill(0);
            TickArbiter.resetStats();
            this.startedAt = performance.now();
            this.enabled = true;
            TickArbiter.enabled = true;
            return null;
        }

        this.enabled = false;
        TickArbiter.enabled = false;
        const seconds = (performance.now() - this.startedAt) / 1000;
        const rows = [...this.stats.entries()]
            .filter(([, s]) => s[2] > 0)
            .sort((a, b) => b[1][0] - a[1][0]);

        const lines = [`profile ${seconds.toFixed(1)} s (avg / max ms, calls, p50 / p95 / p99 ms over last ${this.SAMPLES})`];
        for (const [name, s] of rows) {
            const sorted = s.subarray(3, 3 + Math.min(this.SAMPLES, s[2])).sort();
            const pct = (q: number) => sorted[Math.ceil(q * sorted.length) - 1].toFixed(3);
            lines.push(`${name}: ${(s[0] / s[2]).toFixed(3)} / ${s[1].toFixed(2)}, ${s[2]}, ${pct(.5)} / ${pct(.95)} / ${pct(.99)}`);
        }
        const arbiterLines = TickArbiter.formatReport();
        for (let i = 0; i < arbiterLines.length; i++) lines.push(arbiterLines[i]);
        return lines;
    }
}
