// ObjectPool.sortBySid replaces `closeObjects.sort((a, b) => a.sid - b.sid)` with a merge of the sorted runs the
// list already has. Property test: for random lists (a few sorted runs like the 3×3 chunks, fully random, equal sids,
// odd sids such as NaN or decimals) the result is exactly the old sort's, object for object.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type GameObject from "@constants/GameObject";
import ObjectManager from "@core/logic/ObjectManager";

type Obj = { sid: number; tag: number };
const pool = ObjectManager.pool;
const sortNew = (list: Obj[]) => pool.sortBySid(list as unknown as GameObject[]);
const sortOld = (list: Obj[]) => list.sort((a, b) => a.sid - b.sid);

/** `chunks` lists, each sorted by sid, one after another: what ObjectManager.getObjects returns in practice. */
const chunkedArb = fc
    .array(fc.array(fc.integer({ min: 0, max: 400 }), { maxLength: 60 }), { maxLength: 12 })
    .map((chunks) => chunks.flatMap((c) => [...c].sort((a, b) => a - b)));
const sidArb = fc.oneof(
    { weight: 8, arbitrary: fc.integer({ min: -50, max: 50 }) },
    { weight: 1, arbitrary: fc.double({ noNaN: false }) },
    { weight: 1, arbitrary: fc.constantFrom(NaN, Infinity, -Infinity, 0.5, -0) }
);

function check(sids: number[]) {
    const objects = sids.map((sid, tag) => ({ sid, tag }));
    const a = objects.slice();
    const b = objects.slice();
    sortOld(a);
    sortNew(b);
    expect(b.map((o) => o.tag)).toEqual(a.map((o) => o.tag));
}

describe("ObjectPool.sortBySid gives exactly the old sort's order", () => {
    it("lists made of sorted chunks (the real shape), with equal sids", () => {
        fc.assert(fc.property(chunkedArb, check), { numRuns: 3000 });
    });

    it("any list of integers, and lists with NaN, infinities and decimals (falls back for NaN)", () => {
        fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 30 }), { maxLength: 300 }), check), { numRuns: 2000 });
        fc.assert(fc.property(fc.array(sidArb, { maxLength: 80 }), check), { numRuns: 2000 });
    });

    it("more runs than its run buffer starts with (a reversed list of 500: 500 runs)", () => {
        check(Array.from({ length: 500 }, (_, i) => 500 - i));
        check(Array.from({ length: 1000 }, (_, i) => (i * 7919) % 1000));
    });

    it("reuses its scratch arrays across calls without mixing lists up", () => {
        for (let round = 0; round < 50; round++) {
            check(Array.from({ length: 40 + round * 3 }, (_, i) => ((i + round) * 31) % 97));
            check([3, 1, 2]);
            check([]);
            check([5]);
        }
    });
});
