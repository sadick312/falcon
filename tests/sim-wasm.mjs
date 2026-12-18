// node tests/sim-wasm.mjs [--bench]
import assert from "node:assert/strict";
import fs from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { build } from "esbuild";

const root = path.resolve(import.meta.dirname, "..");
const src = path.join(root, "mod-source/src");
const WASM_PATH = path.join(
    root,
    "rust",
    "falcon-wasm",
    "target",
    "wasm32-unknown-unknown",
    "release",
    "falcon_wasm.wasm"
);

async function loadEngine() {
    const { outputFiles } = await build({
        absWorkingDir: root,
        tsconfig: "mod-source/tsconfig.json",
        stdin: {
            contents: `
                export { default as world } from "@core/logic/ObjectManager";
                export { default as client } from "@core/Client";
                export { default as sim } from "@core/mod/simulation/MovementPhysicsSimulator";
                export { default as items } from "@constants/items";
            `,
            resolveDir: src
        },
        bundle: true,
        write: false,
        platform: "node",
        format: "cjs",
        external: [
            "@ui/*", "@services/*", "@menu/*", "@core/socket/*", "@core/utils/*",
            "@core/ModManager", "@core/mod/combat/*", "@core/mod/defense/*", "@constants/Player",
            "@core/logic/PotentialObjectManager", "@core/logic/players/core/*", "@utils/dom/*",
            "@core/menu/Menu", "@placing/AngleGrader"
        ]
    });
    const module = {};
    const mocks = {
        "@utils/dom/getElem": () => ({}),
        "@core/logic/PotentialObjectManager": { update() {} },
        "@core/mod/combat/core/AutoPusher": { currentPath: [] },
        "@core/logic/players/core/PlayerStateManager": { placementMap: new Map() },
        "@core/ModManager": { enemyData: { nearby: [] } },
        "@menu/Menu": { getValue: () => false },
        "@core/menu/Menu": { getValue: () => "7" },
        "@constants/Player": class { static copyState(p) { return { ...p }; } }
    };
    new Function("module", "require", outputFiles[0].text)(module, id => mocks[id] ?? {});
    const { client } = module.exports;
    client.mySID = 1;
    client.player = { real_position: { x: 5000, y: 5000 } };
    client.allianceMap.set("A", new Set([1, 3]));
    return module.exports;
}

const engine = await loadEngine();
const { world, client, sim, items } = engine;

const wasmBytes = fs.readFileSync(WASM_PATH);
const embedded = fs.readFileSync(path.join(src, "wasm/falconWasmBytes.ts"), "utf8")
    .match(/const WASM_GZIP_BASE64 = "([^"]+)"/);
assert.ok(embedded, "missing embedded WASM bytes");
assert.ok(gunzipSync(Buffer.from(embedded[1], "base64")).equals(wasmBytes),
    "release WASM differs from the client payload. Run npm run wasm:build before testing");
const wasmInst = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), {});
const exp = wasmInst.exports;

function syncWorldToWasm(simObjects) {
    const count = simObjects.length;
    const fPtr = exp.sim_obj_f64_ptr(count);
    const iPtr = exp.sim_obj_i32_ptr(count);
    const fView = new Float64Array(exp.memory.buffer, fPtr, count * 6);
    const iView = new Int32Array(exp.memory.buffer, iPtr, count * 4);
    for (let i = 0; i < count; i++) {
        const o = simObjects[i];
        const fi = i * 6;
        fView[fi] = o.x;
        fView[fi + 1] = o.y;
        fView[fi + 2] = o.scale;
        fView[fi + 3] = o.dmg || 0;
        fView[fi + 4] = o.boostSpeed || 0;
        fView[fi + 5] = o.dir || 0;

        const ii = i * 4;
        iView[ii] = o.sid;
        iView[ii + 1] = o.type ?? -1;
        iView[ii + 2] = o.ownerSID ?? -1;
        iView[ii + 3] =
            (o.active ? 1 : 0) |
            (o.ignoreCollision ? 2 : 0) |
            (o.trap ? 4 : 0) |
            (o.teleport ? 8 : 0);
    }
    exp.sim_sync_objects(count);
}

function writeVictimToWasm(v, teamSids) {
    const vf = new Float64Array(exp.memory.buffer, exp.sim_victim_f64_ptr(), 11);
    vf[0] = v.x;
    vf[1] = v.y;
    vf[2] = v.velX;
    vf[3] = v.velY;
    vf[4] = v.scale;
    vf[5] = v.health;
    vf[6] = v.maxHealth;
    vf[7] = v.slowMult;
    vf[8] = v.spikeDamages;
    vf[9] = 1.0;
    vf[10] = 0.75;

    const vi = new Int32Array(exp.memory.buffer, exp.sim_victim_i32_ptr(), 5);
    vi[0] = v.sid;
    vi[1] = v.skinIndex;
    vi[2] = v.lockMove ? 1 : 0;
    vi[3] = v.sid === client.mySID ? 1 : 0;
    vi[4] = 0;

    if (teamSids.length > 0) {
        const tPtr = exp.sim_team_ptr(teamSids.length);
        new Int32Array(exp.memory.buffer, tPtr, teamSids.length).set(teamSids);
    }
}

function makeScene(count) {
    world.removeAll();
    client.player.real_position.x = 5000;
    client.player.real_position.y = 5000;
    let seed = 31;
    const rand = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 2 ** 32;
    };
    for (let i = 0; i < count; i++) {
        const id = [3, 6, 9, 15, 16, 17][i % 6];
        const x = 5000 + (rand() - 0.5) * 2600;
        const y = 5000 + (rand() - 0.5) * 2600;
        world.add(i, x, y, rand() * Math.PI, items.list[id].scale, -1, id, true, 2 + (i % 10));
    }
    world.pool.populate();
    syncWorldToWasm(world.pool.simObjects);
}

function makeVictim(x, y, vx, vy, team = "A", sid = 2) {
    return {
        sid, x, y, team, velX: vx, velY: vy, scale: 35, health: 100,
        maxHealth: 100, skinIndex: 0, tailIndex: 0, lockMove: false, weaponIndex: 0,
        buildIndex: -1, slowMult: 1, spikeDamages: 0
    };
}

// 1. Differential test: 64 and 512 object worlds, 250 random simulations each
const DIFF_CASES = process.argv.includes("--full") ? 5000 : 250;
for (const objCount of [64, 512]) {
    makeScene(objCount);
    let s = 1000 + objCount;
    const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
    const spikeItem = items.list[9];
    const spikeScale = spikeItem.scale * (spikeItem.colDiv ?? 1);

    for (let k = 0; k < DIFF_CASES; k++) {
        const x = 4400 + rand() * 1200;
        const y = 4400 + rand() * 1200;
        const vx = (rand() - 0.5) * 4;
        const vy = (rand() - 0.5) * 4;
        const isMe = k % 3 === 0;
        const sid = isMe ? 1 : 2;
        const team = isMe ? "A" : null;
        const teamSids = team === "A" ? [1, 3] : [];

        const vJs = makeVictim(x, y, vx, vy, team, sid);
        const vWasm = makeVictim(x, y, vx, vy, team, sid);

        const px = x + (rand() - 0.5) * 120;
        const py = y + (rand() - 0.5) * 120;
        const actions = [[
            { type: "place", placementData: { id: 9, pos: { x: px, y: py }, ownerSID: 1 } },
            { type: "knockback", pos: { x: x - 50, y: y - 50 }, knockPower: 1.3, damage: 35 }
        ]];

        const jsRes = sim.simulate(vJs, actions, 6);

        writeVictimToWasm(vWasm, teamSids);
        const af = new Float64Array(exp.memory.buffer, exp.sim_actions_f64_ptr(2), 10);
        const ai = new Int32Array(exp.memory.buffer, exp.sim_actions_i32_ptr(2), 8);
        // action 0: place (kind=2)
        af[0] = px; af[1] = py; af[2] = spikeScale; af[3] = spikeItem.dmg ?? 0; af[4] = 0;
        ai[0] = 0; ai[1] = 2; ai[2] = 1; ai[3] = 1; // active=1
        // action 1: knockback (kind=1)
        af[5] = x - 50; af[6] = y - 50; af[7] = 1.3; af[8] = 35; af[9] = 0;
        ai[4] = 0; ai[5] = 1; ai[6] = 0; ai[7] = 0;

        exp.sim_run(6, teamSids.length, 0, 2, -1, 0);
        const outF = new Float64Array(exp.memory.buffer, exp.sim_out_f64_ptr(), 8);
        const outI = new Int32Array(exp.memory.buffer, exp.sim_out_i32_ptr(), 9);

        assert.ok(Math.abs(outF[0] - jsRes.pos.x) < 1e-6, `x mismatch (${objCount} #${k}): ${outF[0]} vs ${jsRes.pos.x}`);
        assert.ok(Math.abs(outF[1] - jsRes.pos.y) < 1e-6, `y mismatch (${objCount} #${k}): ${outF[1]} vs ${jsRes.pos.y}`);
        assert.ok(Math.abs(outF[2] - jsRes.totalDamage) < 1e-6, `dmg mismatch (${objCount} #${k}): ${outF[2]} vs ${jsRes.totalDamage}`);
        assert.equal(outI[0], jsRes.spikesHit, `spikesHit mismatch (${objCount} #${k})`);
        assert.equal(!!outI[1], jsRes.trapped, `trapped mismatch (${objCount} #${k})`);
        assert.equal(!!outI[2], jsRes.pitTrapped, `pitTrapped mismatch (${objCount} #${k})`);
        assert.equal(!!outI[3], jsRes.teleported, `teleported mismatch (${objCount} #${k})`);
        assert.equal(!!outI[4], jsRes.oneTicked, `oneTicked mismatch (${objCount} #${k})`);
    }
    console.log(`PASS differential sim (${objCount} objects, ${DIFF_CASES}/${DIFF_CASES} exact match)`);
}

// 2. Batch differential + benchmark: 140 candidate spike placements (SpikeGrader workload)
if (process.argv.includes("--bench")) {
    const spikeItem = items.list[9];
    const spikeScale = spikeItem.scale * (spikeItem.colDiv ?? 1);
    const spikeDmg = spikeItem.dmg ?? 0;

    for (const objCount of [64, 512]) {
        makeScene(objCount);
        const BATCH = 140;
        const baseX = 5020, baseY = 5020;
        const candidates = [];
        for (let i = 0; i < BATCH; i++) {
            const ang = (i / BATCH) * Math.PI * 2;
            candidates.push({ x: baseX + Math.cos(ang) * 85, y: baseY + Math.sin(ang) * 85 });
        }

        const actions = [[
            { type: "place", placementData: { id: 9, pos: { x: 0, y: 0 }, ownerSID: 1 } },
            { type: "knockback", pos: { x: baseX - 40, y: baseY - 20 }, knockPower: 1.2, damage: 40 }
        ]];

        // Verify batch parity
        const jsTotals = new Float64Array(BATCH);
        for (let i = 0; i < BATCH; i++) {
            actions[0][0].placementData.pos.x = candidates[i].x;
            actions[0][0].placementData.pos.y = candidates[i].y;
            const v = makeVictim(baseX, baseY, 0.4, -0.3, null, 2);
            jsTotals[i] = sim.simulate(v, actions, 6).totalDamage;
        }

        const runWasmBatch = () => {
            const v = makeVictim(baseX, baseY, 0.4, -0.3, null, 2);
            writeVictimToWasm(v, []);
            const af = new Float64Array(exp.memory.buffer, exp.sim_actions_f64_ptr(1), 5);
            const ai = new Int32Array(exp.memory.buffer, exp.sim_actions_i32_ptr(1), 4);
            af[0] = baseX - 40; af[1] = baseY - 20; af[2] = 1.2; af[3] = 40; af[4] = 0;
            ai[0] = 0; ai[1] = 1; ai[2] = 0; ai[3] = 0;

            const bf = new Float64Array(exp.memory.buffer, exp.sim_batch_in_f64_ptr(BATCH), BATCH * 4);
            const bi = new Int32Array(exp.memory.buffer, exp.sim_batch_in_i32_ptr(BATCH), BATCH * 3);
            for (let i = 0; i < BATCH; i++) {
                bf[i * 4] = candidates[i].x;
                bf[i * 4 + 1] = candidates[i].y;
                bf[i * 4 + 2] = spikeScale;
                bf[i * 4 + 3] = spikeDmg;
                bi[i * 3] = 1;
                bi[i * 3 + 1] = -1;
                bi[i * 3 + 2] = 1; // active
            }
            exp.sim_run_batch(BATCH, 6, 0, 0, 1, -1, 0);
            return new Float64Array(exp.memory.buffer, exp.sim_batch_out_f64_ptr(), BATCH * 3);
        };

        const batchOut = runWasmBatch();
        for (let i = 0; i < BATCH; i++) {
            assert.ok(
                Math.abs(batchOut[i * 3] - jsTotals[i]) < 1e-6,
                `batch mismatch (${objCount} cand #${i}): ${batchOut[i * 3]} vs ${jsTotals[i]}`
            );
        }

        const measure = (fn, warmup = 80, samples = 400) => {
            for (let i = 0; i < warmup; i++) fn();
            const t = new Float64Array(samples);
            for (let i = 0; i < samples; i++) {
                const t0 = performance.now();
                fn();
                t[i] = (performance.now() - t0) * 1000;
            }
            t.sort();
            const pct = (p) => t[Math.min(samples - 1, Math.floor(samples * p))].toFixed(2);
            return { p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), max: t[samples - 1].toFixed(2) };
        };

        const jsBench = measure(() => {
            let sum = 0;
            for (let i = 0; i < BATCH; i++) {
                actions[0][0].placementData.pos.x = candidates[i].x;
                actions[0][0].placementData.pos.y = candidates[i].y;
                const v = makeVictim(baseX, baseY, 0.4, -0.3, null, 2);
                sum += sim.simulate(v, actions, 6).totalDamage;
            }
            return sum;
        });

        const wasmBench = measure(() => {
            const out = runWasmBatch();
            let sum = 0;
            for (let i = 0; i < BATCH; i++) sum += out[i * 3];
            return sum;
        });

        console.log(`\nBatch Benchmark (${BATCH} SpikeGrader candidates, ${objCount} world objects, 6 ticks, µs/batch):`);
        console.log(`  JS simulate x${BATCH}    : p50=${jsBench.p50}  p95=${jsBench.p95}  p99=${jsBench.p99}  max=${jsBench.max}`);
        console.log(`  WASM sim_run_batch : p50=${wasmBench.p50}  p95=${wasmBench.p95}  p99=${wasmBench.p99}  max=${wasmBench.max}`);
    }
}
