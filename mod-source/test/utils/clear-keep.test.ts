import { clearKeep } from "@utils/array/clearKeep";
import { describe, expect, it } from "vitest";

describe("clearKeep", () => {
    it("empties the same list (callers keep their reference), like length = 0", () => {
        const list = [1, 2, 3];
        const ref = list;
        clearKeep(list);
        expect(list).toEqual([]);
        expect(list).toBe(ref);
        list.push(4);
        expect(list).toEqual([4]);
    });

    it("does nothing to an empty list", () => {
        const list: number[] = [];
        clearKeep(list);
        expect(list.length).toBe(0);
    });
});
