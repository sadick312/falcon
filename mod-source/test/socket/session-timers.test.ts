// Session timers (SocketListener.later): endPreviousSession drops the kill-chat and respawn timers, runs the death
// log export at once, and a failing export must not stop the session reset.
import { afterEach, describe, expect, it, vi } from "vitest";
import SocketListener from "@core/socket/SocketListener";

const later = (fn: () => void, ms: number, runOnEnd = false) =>
    (SocketListener as unknown as { later: (fn: () => void, ms: number, runOnEnd: boolean) => void }).later(fn, ms, runOnEnd);

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("session timers", () => {
    it("drops plain timers, runs runOnEnd ones at once, and survives one that throws", () => {
        vi.useFakeTimers();
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const ran: string[] = [];
        later(() => ran.push("respawn click"), 2000);
        later(
            () => {
                throw new Error("export failed");
            },
            1000,
            true
        );
        later(() => ran.push("log export"), 1000, true);

        expect(() => SocketListener.clearSessionTimers()).not.toThrow();
        expect(ran).toEqual(["log export"]);
        expect(error).toHaveBeenCalledWith("[Falcon] A session-end task failed.", expect.any(Error));

        vi.advanceTimersByTime(5000);
        expect(ran).toEqual(["log export"]); // nothing runs a second time or late
    });
});
