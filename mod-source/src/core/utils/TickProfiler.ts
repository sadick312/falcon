/**
 * Opt-in per-step timing for the tick (`ModManager.safe`) and the render loop.
 * Toggled with the `!prof` chat command; while off, callers only pay one boolean check.
 * Used to find what really costs time in a fight before optimizing anything.
 */
export default class TickProfiler {
    static enabled = false;
    private static startedAt = 0;
    // name -> [totalMs, maxMs, count]; one array per step name, reused for the whole session
    private static readonly stats = new Map<string, Float64Array>();

    static record(name: string, ms: number) {
        let s = this.stats.get(name);
        if (!s) {
            s = new Float64Array(3);
            this.stats.set(name, s);
        }
        s[0] += ms;
        if (ms > s[1]) s[1] = ms;
        s[2]++;
    }

    /** Starts a fresh run, or stops the current one and returns its report lines (slowest total first). */
    static toggle(): string[] | null {
        if (!this.enabled) {
            for (const s of this.stats.values()) s.fill(0);
            this.startedAt = performance.now();
            this.enabled = true;
            return null;
        }

        this.enabled = false;
        const seconds = (performance.now() - this.startedAt) / 1000;
        const rows = [...this.stats.entries()]
            .filter(([, s]) => s[2] > 0)
            .sort((a, b) => b[1][0] - a[1][0]);

        const lines = [`profile ${seconds.toFixed(1)} s (avg / max ms, calls)`];
        for (const [name, s] of rows) {
            lines.push(`${name}: ${(s[0] / s[2]).toFixed(3)} / ${s[1].toFixed(2)}, ${s[2]}`);
        }
        return lines;
    }
}
