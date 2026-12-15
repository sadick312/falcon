import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const WASM_PATH = path.join(
    ROOT,
    "rust",
    "falcon-wasm",
    "target",
    "wasm32-unknown-unknown",
    "release",
    "falcon_wasm.wasm"
);

// Build ESM copy of TS reference into temp memory via esbuild
const esbuild = await import("esbuild");
const built = await esbuild.build({
    entryPoints: [path.join(ROOT, "mod-source", "src", "services", "pathfinding", "findPath.ts")],
    bundle: true,
    format: "esm",
    write: false,
});
const refModule = await import(
    "data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text, "utf8").toString("base64")
);
const { findPathFlat } = refModule;

// Load WASM
const wasmBytes = fs.readFileSync(WASM_PATH);
const wasmInst = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), {});
const exp = wasmInst.exports;

function wasmFindPathFlat(gridU8, xCells, yCells, sx, sy, gx, gy) {
    if (!Number.isInteger(xCells) || !Number.isInteger(yCells) || xCells <= 0 || yCells <= 0) return [];
    if (xCells * yCells !== gridU8.length) return [];
    if (!Number.isInteger(sx) || !Number.isInteger(sy) || !Number.isInteger(gx) || !Number.isInteger(gy)) return [];
    const ptr = exp.pf_grid_ptr(gridU8.length);
    if (!ptr) return [];
    new Uint8Array(exp.memory.buffer, ptr, gridU8.length).set(gridU8);
    const len = exp.pf_find_path(xCells, yCells, sx, sy, gx, gy);
    if (len === 0) return [];
    const outPtr = exp.pf_out_ptr();
    return Array.from(new Int32Array(exp.memory.buffer, outPtr, len));
}

// 1. Replay all rust-anything recorded cases (cases.jsonl)
const decodeVal = (v) => {
    if (Array.isArray(v)) return v.map(decodeVal);
    if (v && typeof v === "object" && "$num" in v) {
        if (v.$num === "NaN") return NaN;
        if (v.$num === "Infinity") return Infinity;
        if (v.$num === "-Infinity") return -Infinity;
        if (v.$num === "-0") return -0;
        return Number(v.$num);
    }
    return v;
};
const casesPath = path.join(ROOT, "tests", "fixtures", "pathfinder-cases.jsonl");
if (fs.existsSync(casesPath)) {
    const lines = fs.readFileSync(casesPath, "utf8").trim().split(/\r?\n/);
    let checked = 0;
    for (const line of lines) {
        if (!line) continue;
        const rec = JSON.parse(line);
        const [grid, w, h, sx, sy, gx, gy] = decodeVal(rec.args);
        const expected = decodeVal(rec.ok);
        const jsGot = findPathFlat(grid, w, h, sx, sy, gx, gy);
        assert.deepEqual(jsGot, expected, `JS reference mismatch on recorded case #${checked}`);
        // For valid u8 grids, check WASM matches recorded case identically
        if (
            Array.isArray(grid) &&
            Number.isInteger(w) && Number.isInteger(h) &&
            w > 0 && h > 0 && w * h === grid.length &&
            grid.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)
        ) {
            const u8 = Uint8Array.from(grid);
            const wasmGot = wasmFindPathFlat(u8, w, h, sx, sy, gx, gy);
            assert.deepEqual(wasmGot, expected, `WASM mismatch on recorded case #${checked}`);
        }
        checked++;
    }
    console.log(`PASS rust-anything recorded cases (${checked}/${checked} exact match)`);
}

// 2. Differential fuzz on 300 realistic MooMoo grids (16x16 to 64x64)
let seed = 0x5EED1234;
const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
};

const benchGrids = [];
for (let k = 0; k < 300; k++) {
    const w = 16 + Math.floor(rand() * 49);
    const h = 16 + Math.floor(rand() * 49);
    const u8 = new Uint8Array(w * h);
    for (let i = 0; i < u8.length; i++) {
        const r = rand();
        u8[i] = r < 0.24 ? 1 : (r < 0.34 ? 2 : 0);
    }
    const sx = Math.floor(rand() * w);
    const sy = Math.floor(rand() * h);
    const gx = Math.floor(rand() * w);
    const gy = Math.floor(rand() * h);
    u8[sy * w + sx] = 0;
    u8[gy * w + gx] = 0;

    const jsPath = findPathFlat(u8, w, h, sx, sy, gx, gy);
    const wasmPath = wasmFindPathFlat(u8, w, h, sx, sy, gx, gy);
    assert.deepEqual(wasmPath, jsPath, `Differential mismatch on grid #${k} (${w}x${h})`);

    if (k < 40 && jsPath.length > 20) {
        benchGrids.push({ u8, w, h, sx, sy, gx, gy });
    }
}
console.log("PASS 300 randomized 16x16..64x64 differential grids (100% exact match)");

// 3. Benchmark if --bench
if (process.argv.includes("--bench")) {
    const measure = (fn, warmup = 300, samples = 1500) => {
        for (let i = 0; i < warmup; i++) fn(i);
        const times = new Float64Array(samples);
        for (let i = 0; i < samples; i++) {
            const t0 = performance.now();
            fn(i);
            times[i] = (performance.now() - t0) * 1000; // µs
        }
        times.sort();
        const pct = (p) => times[Math.min(samples - 1, Math.floor(samples * p))].toFixed(2);
        return { p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), max: times[samples - 1].toFixed(2) };
    };

    // 48x48 realistic crowded grid
    const W = 48, H = 48;
    const grid = new Uint8Array(W * H);
    for (let i = 0; i < grid.length; i++) {
        const r = rand();
        grid[i] = r < 0.25 ? 1 : (r < 0.35 ? 2 : 0);
    }
    grid[0] = 0;
    grid[W * H - 1] = 0;
    // Clear a winding corridor so a long path exists
    for (let x = 0; x < W; x++) grid[x] = 0;
    for (let y = 0; y < H; y++) grid[y * W + (W - 1)] = 0;
    // Add wall forcing detour
    for (let x = 2; x < W - 4; x++) grid[12 * W + x] = 1;
    for (let x = 4; x < W - 2; x++) grid[28 * W + x] = 1;

    const jsRes = measure(() => findPathFlat(grid, W, H, 0, 0, W - 1, H - 1));
    const wasmRes = measure(() => {
        const ptr = exp.pf_grid_ptr(grid.length);
        new Uint8Array(exp.memory.buffer, ptr, grid.length).set(grid);
        const len = exp.pf_find_path(W, H, 0, 0, W - 1, H - 1);
        const outPtr = exp.pf_out_ptr();
        return new Int32Array(exp.memory.buffer, outPtr, len);
    });
    const wasmObjRes = measure(() => {
        const ptr = exp.pf_grid_ptr(grid.length);
        new Uint8Array(exp.memory.buffer, ptr, grid.length).set(grid);
        const len = exp.pf_find_path(W, H, 0, 0, W - 1, H - 1);
        const view = new Int32Array(exp.memory.buffer, exp.pf_out_ptr(), len);
        const n = len >> 1;
        const pts = new Array(n);
        for (let i = 0; i < n; i++) pts[i] = { x: view[i * 2], y: view[i * 2 + 1] };
        return pts;
    });

    console.log(`\nBenchmark (48x48 obstacle+hazard grid, µs/call, 1500 samples):`);
    console.log(`  JS findPathFlat          : p50=${jsRes.p50}  p95=${jsRes.p95}  p99=${jsRes.p99}  max=${jsRes.max}`);
    console.log(`  WASM flat (zero-alloc)   : p50=${wasmRes.p50}  p95=${wasmRes.p95}  p99=${wasmRes.p99}  max=${wasmRes.max}`);
    console.log(`  WASM + worker Point[]    : p50=${wasmObjRes.p50}  p95=${wasmObjRes.p95}  p99=${wasmObjRes.p99}  max=${wasmObjRes.max}`);
    console.log(`  WASM binary size         : ${wasmBytes.byteLength} bytes`);
}
