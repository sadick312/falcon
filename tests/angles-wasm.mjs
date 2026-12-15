// node tests/angles-wasm.mjs [--bench]
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "mod-source", "src");
const WASM_PATH = path.join(
    ROOT,
    "rust",
    "falcon-wasm",
    "target",
    "wasm32-unknown-unknown",
    "release",
    "falcon_wasm.wasm"
);

// Load JS AngleFinder + ObjectManager with WASM disabled for reference comparison
async function loadJsEngine() {
    const { outputFiles } = await build({
        absWorkingDir: ROOT,
        tsconfig: "mod-source/tsconfig.json",
        stdin: {
            contents: `
                export { default as world } from "@core/logic/ObjectManager";
                export { default as client } from "@core/Client";
                export { default as items } from "@constants/items";
                export { default as finder } from "@placing/AngleFinder";
                export { default as placeDistance } from "@utils/geometry/placeDistance";
            `,
            resolveDir: SRC,
        },
        bundle: true,
        write: false,
        platform: "node",
        format: "cjs",
        external: [
            "@ui/*", "@services/*", "@menu/*", "@core/socket/*", "@core/utils/*",
            "@core/ModManager", "@core/mod/combat/*", "@core/mod/defense/*", "@constants/Player",
            "@core/logic/PotentialObjectManager", "@core/logic/players/core/*", "@utils/dom/*",
            "@core/menu/Menu", "@placing/AngleGrader", "@rendering/*", "@root/wasm/*",
        ],
    });
    const mod = {};
    const mocks = {
        "@utils/dom/getElem": () => ({}),
        "@core/logic/PotentialObjectManager": { update() {} },
        "@core/mod/combat/core/AutoPusher": { currentPath: [] },
        "@core/logic/players/core/PlayerStateManager": { placementMap: new Map() },
        "@core/ModManager": { enemyData: { nearby: [] }, avgBrainRuntime: 0 },
        "@menu/Menu": { getValue: () => false },
        "@core/menu/Menu": { getValue: () => "7" },
        "@rendering/utils/core/renderPlayers": { clearFailedRenders() {} },
        "@root/wasm/falconWasmCore": { computeAnglesWasm: () => null },
        "@constants/Player": class { static copyState(p) { return { ...p }; } },
    };
    new Function("module", "require", outputFiles[0].text)(mod, (id) => mocks[id] ?? {});
    const { client } = mod.exports;
    client.mySID = 1;
    client.player = { real_position: { x: 5000, y: 5000 }, trap: null };
    return mod.exports;
}

const { world, client, items, finder, placeDistance } = await loadJsEngine();
const wasmInst = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(WASM_PATH)), {});
const exp = wasmInst.exports;

function makeScene(count, seedStart) {
    world.removeAll();
    let s = seedStart;
    const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
    for (let i = 0; i < count; i++) {
        const id = [3, 6, 9, 15, 16, 17][i % 6];
        const x = 5000 + (rand() - 0.5) * 1800;
        const y = 5000 + (rand() - 0.5) * 1800;
        world.add(i, x, y, rand() * Math.PI, items.list[id].scale, -1, id, true, 2 + (i % 10));
        if (i % 7 === 0) world.pool.closeObjects; // keep world clean
    }
    world.pool.populate();
    for (let i = 0; i < world.pool.closeObjects.length; i++) {
        if (i % 9 === 0) world.pool.closeObjects[i].willBreak = true;
    }
}

function runWasmAngles(player, options) {
    const spikeItem = items.list[player.items[2]];
    const trapItem = items.list[15];
    const isOurs = player.sid === client.mySID;
    const hasSpike = !options.trap && !!spikeItem;
    const hasTrap = !options.spike && !!trapItem && (!isOurs || player.items[4] === 15);
    const preplace = !!options.preplace;
    const nextPos = isOurs ? player.next_state : player.next_position;
    const normalOrigin = options.replace ? nextPos : player.real_position;
    const spikeOffset = hasSpike ? placeDistance(spikeItem) : 0;
    const spikeScale = spikeItem.scale;
    const trapOffset = hasTrap ? placeDistance(trapItem) : 0;
    const trapScale = trapItem.scale;
    const reach = Math.ceil(Math.max(hasSpike ? spikeOffset + spikeScale : 0, hasTrap ? trapOffset + trapScale : 0) + 0.01);
    const candidates = world.pool.placementCandidates(normalOrigin, reach, preplace ? nextPos : undefined);

    let written = 0;
    if (candidates.length > 0) {
        const fp = exp.af_obs_f64_ptr(candidates.length);
        const ip = exp.af_obs_i32_ptr(candidates.length);
        const fv = new Float64Array(exp.memory.buffer, fp, candidates.length * 4);
        const iv = new Int32Array(exp.memory.buffer, ip, candidates.length);
        for (let i = 0; i < candidates.length; i++) {
            const o = candidates[i];
            if (!o || !o.active || o.isGhost) continue;
            const opening = preplace && o.willBreak;
            const fi = written * 4;
            fv[fi] = o.x;
            fv[fi + 1] = o.y;
            fv[fi + 2] = o.placementScale;
            fv[fi + 3] = o.blocker || o.scale;
            iv[written] = (o.blocker ? 1 : 0) | (opening ? 2 : 0);
            written++;
        }
    }

    const flags = (hasSpike ? 1 : 0) | (hasTrap ? 2 : 0) | (isOurs ? 4 : 0) | (preplace ? 8 : 0);
    const total = exp.af_compute(
        written, normalOrigin.x, normalOrigin.y, nextPos.x, nextPos.y,
        spikeOffset, spikeScale, trapOffset, trapScale, 52, flags
    );
    const counts = new Int32Array(exp.memory.buffer, exp.af_out_counts_ptr(), 4);
    const samples = new Float32Array(exp.memory.buffer, exp.af_out_samples_ptr(), 280);
    return { total, counts, samples };
}

// 1. Differential parity across 2,000 randomized scenes (normal, river, preplace, replace, spike, trap, both)
let checked = 0;
for (const objCount of [64, 512]) {
    makeScene(objCount, 700 + objCount);
    let s = 900 + objCount;
    const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
    for (let k = 0; k < 1000; k++) {
        const x = 4400 + rand() * 1200;
        const y = k % 10 === 0 ? 7100 + (rand() - 0.5) * 600 : 4400 + rand() * 1200;
        const p = {
            sid: k % 2 === 0 ? 1 : 2,
            real_position: { x, y },
            next_position: { x: x + (rand() - 0.5) * 80, y: y + (rand() - 0.5) * 80 },
            next_state: { x: x + (rand() - 0.5) * 80, y: y + (rand() - 0.5) * 80 },
            items: [0, 3, 6, 10, 15],
            itemCounts: [],
        };
        const options = {
            grade: false,
            spike: k % 3 === 1,
            trap: k % 3 === 2,
            preplace: k % 4 === 0,
            replace: k % 4 === 1,
        };
        const jsTotal = finder.compute(p, options);
        const wasmRes = runWasmAngles(p, options);
        assert.equal(wasmRes.total, jsTotal, `Angle count mismatch (${objCount} #${k}): wasm=${wasmRes.total} js=${jsTotal}`);

        // Compare every sampled angle in order: trap, spike, trapPreplace, spikePreplace
        let idx = 0;
        const checkBucket = (startOff, count) => {
            for (let i = 0; i < count && idx < jsTotal; i++, idx++) {
                const diff = Math.abs(wasmRes.samples[startOff + i] - finder.angleBuffer[idx].angle);
                assert.ok(diff < 1e-4, `Angle value mismatch (${objCount} #${k} idx=${idx}): ${wasmRes.samples[startOff + i]} vs ${finder.angleBuffer[idx].angle}`);
            }
        };
        checkBucket(0, wasmRes.counts[0]);
        checkBucket(70, wasmRes.counts[1]);
        if (options.preplace) {
            checkBucket(140, wasmRes.counts[2]);
            checkBucket(210, wasmRes.counts[3]);
        }
        checked++;
    }
}
console.log(`PASS AngleFinder differential (${checked}/${checked} exact count & angle match)`);

if (process.argv.includes("--bench")) {
    const pct = (arr, p) => arr[Math.min(arr.length - 1, Math.floor(arr.length * p))];
    const bench = (label, fn, iters = 2000) => {
        for (let i = 0; i < 400; i++) fn(i);
        const times = new Float64Array(iters);
        for (let i = 0; i < iters; i++) {
            const t0 = performance.now();
            fn(i);
            times[i] = (performance.now() - t0) * 1000;
        }
        times.sort();
        console.log(
            `  ${label.padEnd(26)}: p50=${pct(times, 0.5).toFixed(2)}  p95=${pct(times, 0.95).toFixed(2)}  p99=${pct(times, 0.99).toFixed(2)}  max=${times[iters - 1].toFixed(2)}`
        );
    };
    for (const objCount of [64, 512]) {
        makeScene(objCount, 700 + objCount);
        const p = {
            sid: 1,
            real_position: { x: 5000, y: 5000 },
            next_position: { x: 5030, y: 5010 },
            next_state: { x: 5030, y: 5010 },
            items: [0, 3, 6, 10, 15],
            itemCounts: [],
        };
        const options = { grade: false, preplace: true };
        console.log(`\nAngleFinder Benchmark (${objCount} world objects, spike+trap+preplace, µs/call):`);
        bench("JS AngleFinder.compute", (i) => {
            p.real_position.x = 4950 + (i % 100);
            finder.compute(p, options);
        });
        bench("WASM af_compute", (i) => {
            p.real_position.x = 4950 + (i % 100);
            runWasmAngles(p, options);
        });
    }
}
