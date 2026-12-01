// L-03: safeStorage wraps localStorage so blocked or full browser storage can't throw.
import safeStorage from "@utils/storage/Storage";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => vi.restoreAllMocks());

describe("safeStorage", () => {
    it("reads, writes and removes under the same key names as localStorage", () => {
        safeStorage.set("falcon-test-key", "1");
        expect(localStorage.getItem("falcon-test-key")).toBe("1");
        expect(safeStorage.get("falcon-test-key")).toBe("1");
        safeStorage.remove("falcon-test-key");
        expect(safeStorage.get("falcon-test-key")).toBeNull();
    });

    it("doesn't throw when storage is blocked: reads give null, writes warn", () => {
        const blocked = () => {
            throw new DOMException("blocked", "SecurityError");
        };
        vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
        vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

        expect(safeStorage.get("falcon-settings")).toBeNull();
        expect(() => safeStorage.set("falcon-settings", "{}")).not.toThrow();
        expect(() => safeStorage.remove("falcon-settings")).not.toThrow();
        expect(warn).toHaveBeenCalledTimes(1);
    });
});
