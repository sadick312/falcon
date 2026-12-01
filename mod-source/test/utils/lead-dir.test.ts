import getLeadDir from "@utils/angle/getLeadDir";
import { describe, expect, it } from "vitest";

const TICK = 111;
const from = { x: 0, y: 0 };

describe("getLeadDir (Insta Shot Lead)", () => {
    it("standing target: aims straight at it", () => {
        const t = { real_position: { x: 300, y: 0 }, next_position: { x: 300, y: 0 } };
        expect(getLeadDir(t, from, 3.6, TICK)).toBeCloseTo(0, 10);
    });

    it("target walking sideways: aims ahead of it, where the shot meets it", () => {
        // 300 px away, 20 px per tick upward; musket 3.6 px/ms -> ~0.75 tick flight -> ~15 px ahead.
        const t = { real_position: { x: 300, y: 0 }, next_position: { x: 300, y: 20 } };
        const dir = getLeadDir(t, from, 3.6, TICK);
        const ticks = Math.hypot(300, 300 * Math.tan(dir)) / 3.6 / TICK;
        expect(dir).toBeGreaterThan(0);
        expect(300 * Math.tan(dir)).toBeCloseTo(20 * ticks, 0);
    });

    it("slower shot leads further", () => {
        const t = { real_position: { x: 300, y: 0 }, next_position: { x: 300, y: 20 } };
        expect(getLeadDir(t, from, 1.6, TICK)).toBeGreaterThan(getLeadDir(t, from, 3.6, TICK));
    });

    it("target walking straight away: same direction as no lead", () => {
        const t = { real_position: { x: 300, y: 0 }, next_position: { x: 320, y: 0 } };
        expect(getLeadDir(t, from, 3.6, TICK)).toBeCloseTo(0, 10);
    });

    it("jump bigger than walking (spawn, stale data): no lead", () => {
        const t = { real_position: { x: 300, y: 0 }, next_position: { x: 300, y: 5000 } };
        expect(getLeadDir(t, from, 3.6, TICK)).toBeCloseTo(0, 10);
    });
});
