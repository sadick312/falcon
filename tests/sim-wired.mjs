// node tests/sim-wired.mjs [--bench] [--full]
//
// Differential test for MovementPhysicsSimulator.simulate() routed through the
// Rust/WASM sim_run (the real falconWasmCore + embedded falconWasmBytes, exactly
// as shipped in the bundle) against the original TypeScript simulateJs().
// Randomised over actions (place spike/trap/boost/teleporter, knockback, damage,
// dontUse), ticks 1..9, teams (alliance + PlayerManager fallback), local player,
// later-player collisions, river + Flipper Hat, gatherRawDamage, clearVelocity,
// ignoreObjectSID. Every SimulationResult field is compared, including the
// gameObjectsHit set and the trap object.
import assert from "node:assert/strict";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { build } from "esbuild";

const root = path.resolve(import.meta.dirname, "..");
const src = path.join(root, "mod-source/src");
const BENCH = process.argv.includes("--bench");
const CASES = process.argv.includes("--full") ? 20000 : 3000;

const placementMap = new Map();

async function loadEngine() {
    const { outputFiles } = await build({
        absWorkingDir: root,
        tsconfig: "mod-source/tsconfig.json",
        stdin: {
            contents: `
                export { default as world } from "@core/logic/ObjectManager";
                export { default as client } from "@core/Client";
                export { default as players } from "@core/logic/players/PlayerManager";
                export { default as sim, SimulationOptions } from "@core/mod/simulation/MovementPhysicsSimulator";
                export { default as items } from "@constants/items";
                export { syncSimWorldToWasm, getFalconWasm, simSyncStats, simSyncConfig } from "./wasm/falconWasmCore";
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
        "@core/mod/combat/core/PlacementSystem": { confirmPlacement() {} },
        "@core/logic/players/core/PlayerStateManager": { placementMap },
        "@core/ModManager": { enemyData: { nearby: [] } },
        "@menu/Menu": { getValue: () => false },
        "@core/menu/Menu": { getValue: () => "7" },
        "@constants/Player": class { static copyState(p) { return { ...p }; } }
    };
    new Function("module", "require", outputFiles[0].text)(module, id => mocks[id] ?? {});
    return module.exports;
}

const engine = await loadEngine();
const { world, client, players, sim, SimulationOptions, items, getFalconWasm, simSyncStats, simSyncConfig } = engine;
simSyncConfig.minObjects = 0; // exercise the incremental path on every world size

for (let i = 0; i < 200 && !getFalconWasm(); i++) await new Promise(r => setTimeout(r, 10));
assert.ok(getFalconWasm(), "embedded WASM failed to initialise");

client.mySID = 1;
client.player = { real_position: { x: 5000, y: 5000 } };
client.allianceMap.set("A", new Set([1, 3]));
// Players 4 and 5 share team "B" but are NOT in allianceMap: exercises Client.isTeam's PlayerManager fallback.
for (const [sid, team, x, y] of [[1, "A", 0, 0], [3, "A", 0, 0], [4, "B", 0, 0], [5, "B", 0, 0], [6, null, 0, 0], [7, null, 0, 0]]) {
    const p = { sid, id: "p" + sid, team, real_position: { x, y } };
    players.players.handler.add(p);
    players.players.visible.add(p);
}

let seed = 7;
const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

const RIVER_Y = 14400 / 2;
const DESERT_Y = 14400 - 2400 + 300;
const WORLD_IDS = [3, 6, 7, 9, 15, 16, 17, 21, 22];
const OWNERS = [-1, 1, 2, 3, 4, 5, 6, 7];

function makeScene(count, cx, cy) {
    world.removeAll();
    client.player.real_position.x = cx;
    client.player.real_position.y = cy;
    for (let i = 0; i < count; i++) {
        const id = WORLD_IDS[i % WORLD_IDS.length];
        const x = cx + (rand() - 0.5) * 1400;
        const y = cy + (rand() - 0.5) * 1400;
        world.add(i, x, y, rand() * Math.PI * 2, items.list[id].scale, -1, id, true, pick(OWNERS));
    }
    // A few cacti (type 1) when the scene is in the desert.
    if (cy > 14400 - 2400) {
        for (let i = 0; i < 12; i++) {
            world.add(count + i, cx + (rand() - 0.5) * 600, cy + (rand() - 0.5) * 600, 0, 90, 1, undefined, true, undefined);
        }
    }
    world.pool.populate();
}

function makeVictim(sid, team, x, y) {
    return {
        sid, x, y, team,
        velX: (rand() - 0.5) * 3, velY: (rand() - 0.5) * 3,
        scale: 35, health: 100, maxHealth: 100,
        skinIndex: pick([0, 0, 6, 31, 7]), tailIndex: 0, lockMove: rand() < 0.1,
        weaponIndex: 0, buildIndex: -1, slowMult: rand() < 0.2 ? 0.5 : 1, spikeDamages: 0
    };
}

function makeActions(x, y, ticks) {
    const actions = [];
    const queues = Math.min(ticks, 1 + Math.floor(rand() * 3));
    for (let t = 0; t < queues; t++) {
        const q = [];
        const n = Math.floor(rand() * 4);
        for (let k = 0; k < n; k++) {
            const r = rand();
            let a;
            if (r < 0.45) {
                a = { type: "place", placementData: { id: pick([6, 7, 9, 15, 15, 16, 22, 3]), pos: { x: x + (rand() - 0.5) * 140, y: y + (rand() - 0.5) * 140 }, ownerSID: pick(OWNERS) } };
            } else if (r < 0.85) {
                a = { type: "knockback", pos: { x: x + (rand() - 0.5) * 120, y: y + (rand() - 0.5) * 120 }, knockPower: rand() * 1.6, damage: rand() < 0.5 ? Math.floor(rand() * 60) : undefined };
            } else {
                a = { type: "damage", damage: Math.floor(rand() * 70) };
            }
            if (rand() < 0.15) a.dontUse = true;
            q.push(a);
        }
        actions.push(q);
    }
    return actions;
}

function snapshot(res) {
    return {
        x: res.pos.x, y: res.pos.y, totalDamage: res.totalDamage, spikesHit: res.spikesHit,
        trapped: res.trapped, pitTrapped: res.pitTrapped, teleported: res.teleported, oneTicked: res.oneTicked,
        hits: [...res.gameObjectsHit].sort((a, b) => a - b).join(","),
        trap: res.trap ? `${res.trap.sid}@${res.trap.x.toFixed(6)},${res.trap.y.toFixed(6)}` : "-"
    };
}

function close(a, b) { return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a)); }

const scenes = [
    ["plains/64", 64, 5000, 5000],
    ["plains/512", 512, 5000, 5000],
    ["river/96", 96, 5000, RIVER_Y],
    ["desert/96", 96, 5000, DESERT_Y]
];

let total = 0;
const stats = { spikesHit: 0, trapped: 0, tmpTrap: 0, teleported: 0, oneTicked: 0, pitTrapped: 0 };
for (const [name, count, cx, cy] of scenes) {
    makeScene(count, cx, cy);
    for (let k = 0; k < CASES; k++) {
        const sid = pick([1, 2, 3, 4, 6]);
        const team = sid === 1 || sid === 3 ? "A" : sid === 4 ? "B" : rand() < 0.5 ? null : "Z";
        const x = cx + (rand() - 0.5) * 900;
        const y = cy + (rand() - 0.5) * (cy === RIVER_Y ? 500 : 900);
        const ticks = 1 + Math.floor(rand() * 9);
        const actions = makeActions(x, y, ticks);

        placementMap.clear();
        if (rand() < 0.6) {
            for (const p of players.players.visible.all) {
                p.real_position.x = x + (rand() - 0.5) * 120;
                p.real_position.y = y + (rand() - 0.5) * 120;
                placementMap.set(p.sid, Math.floor(rand() * 8));
            }
            placementMap.set(sid, 3);
        }

        const flags = rand();
        const ignore = rand() < 0.2 ? Math.floor(rand() * count) : -1;
        const opts = () => {
            const o = SimulationOptions.get();
            if (flags < 0.3) o.toggleGatherRawDamage();
            if (flags > 0.8) o.clearVelocity = true;
            if (ignore >= 0) o.ignoreObject(ignore);
            return o;
        };

        const victim = makeVictim(sid, team, x, y);
        const vJs = { ...victim };
        const vWasm = { ...victim };

        const js = snapshot(sim.simulateJs(vJs, actions, ticks, opts()));
        const before = sim.wasmCalls;
        sim.useWasm = true;
        const wasm = snapshot(sim.simulate(vWasm, actions, ticks, opts()));
        assert.equal(sim.wasmCalls, before + 1, "simulate() did not take the WASM path");

        const ctx = `${name} #${k} ticks=${ticks} sid=${sid} team=${team}`;
        assert.ok(close(wasm.x, js.x), `x ${ctx}: ${wasm.x} vs ${js.x}`);
        assert.ok(close(wasm.y, js.y), `y ${ctx}: ${wasm.y} vs ${js.y}`);
        assert.ok(close(wasm.totalDamage, js.totalDamage), `dmg ${ctx}: ${wasm.totalDamage} vs ${js.totalDamage}`);
        for (const key of ["spikesHit", "trapped", "pitTrapped", "teleported", "oneTicked", "hits", "trap"]) {
            assert.equal(wasm[key], js[key], `${key} ${ctx}`);
        }
        if (js.spikesHit) stats.spikesHit++;
        if (js.trapped) stats.trapped++;
        if (js.trap.startsWith("-") && js.trap !== "-") stats.tmpTrap++;
        if (js.teleported) stats.teleported++;
        if (js.oneTicked) stats.oneTicked++;
        if (js.pitTrapped) stats.pitTrapped++;
        for (const key of ["x", "y", "velX", "velY", "health", "slowMult", "spikeDamages"]) {
            assert.ok(close(vWasm[key], vJs[key]), `victim ${key} ${ctx}: ${vWasm[key]} vs ${vJs[key]}`);
        }
        for (const key of ["skinIndex", "lockMove"]) {
            assert.equal(vWasm[key], vJs[key], `victim ${key} ${ctx}`);
        }
        total++;
    }
    console.log(`PASS wired simulate() WASM vs TS (${name}, ${CASES}/${CASES} identical results)`);
}

// Fallback: useWasm=false must take the TS path.
{
    const before = sim.jsCalls;
    sim.useWasm = false;
    sim.simulate(makeVictim(2, null, 5000, 5000), [[]], 2);
    assert.equal(sim.jsCalls, before + 1);
    sim.useWasm = true;
    console.log(`PASS useWasm=false falls back to TypeScript (${total} differential cases total)`);
    console.log(`  coverage: ${JSON.stringify(stats)}`);
    for (const [k, v] of Object.entries(stats)) assert.ok(v > 0, `differential cases never exercised ${k}`);
}

// simTick(): Rust sim_tick vs original TS simTickJs, every PlayerSimulationState field.
{
    const tickScenes = [...scenes, ["snow/96", 96, 5000, 1200]];
    const FIELDS = ["x", "y", "velX", "velY", "health", "spikeDamages", "slowMult", "lockMove", "skinIndex", "weaponIndex", "sid"];
    let tickTotal = 0;
    for (const [name, count, cx, cy] of tickScenes) {
        makeScene(count, cx, cy);
        for (let k = 0; k < CASES; k++) {
            const sid = pick([1, 2, 3, 4, 6]);
            const team = sid === 1 || sid === 3 ? "A" : sid === 4 ? "B" : rand() < 0.5 ? null : "Z";
            const x = cx + (rand() - 0.5) * 900;
            const y = Math.max(40, cy + (rand() - 0.5) * (cy === RIVER_Y ? 500 : 900));
            const v = makeVictim(sid, team, x, y);
            v.skinIndex = pick([0, 6, 7, 31, 15, 12, 40, 26, 11, 53]);
            v.tailIndex = pick([0, 11, 13, 19]);
            v.weaponIndex = pick([0, 1, 3, 5, 8, 9, 10, 12, 13]);
            v.buildIndex = rand() < 0.2 ? 6 : -1;
            v.spikeDamages = rand() < 0.3 ? 20 : 0;
            const moveDir = rand() < 0.25 ? null : rand() * Math.PI * 2 - Math.PI;

            placementMap.clear();
            if (rand() < 0.6) {
                for (const p of players.players.visible.all) {
                    p.real_position.x = x + (rand() - 0.5) * 120;
                    p.real_position.y = y + (rand() - 0.5) * 120;
                    placementMap.set(p.sid, Math.floor(rand() * 8));
                }
                placementMap.set(sid, 3);
            }
            const clear = rand() < 0.15;
            const ignore = rand() < 0.2 ? Math.floor(rand() * count) : -1;
            const opts = () => {
                const o = SimulationOptions.get();
                if (clear) o.clearVelocity = true;
                if (ignore >= 0) o.ignoreObject(ignore);
                return o;
            };

            const js = sim.simTickJs({ ...v }, moveDir, opts());
            const before = sim.wasmTickCalls;
            const wasm = sim.simTick({ ...v }, moveDir, opts());
            assert.equal(sim.wasmTickCalls, before + 1, "simTick() did not take the WASM path");
            const ctx = `simTick ${name} #${k} sid=${sid} dir=${moveDir}`;
            for (const f of FIELDS) {
                if (typeof js[f] === "number") assert.ok(close(wasm[f], js[f]), `${f} ${ctx}: ${wasm[f]} vs ${js[f]}`);
                else assert.equal(wasm[f], js[f], `${f} ${ctx}`);
            }
            tickTotal++;
        }
        console.log(`PASS wired simTick() WASM vs TS (${name}, ${CASES}/${CASES} identical states)`);
    }
}

// World churn: ghost/active toggles, rotating boost pads, adds and removals between
// ticks. Exercises the incremental world sync (patch path) and the full resync.
{
    const before = { ...simSyncStats };
    for (const count of [64, 512]) {
        makeScene(count, 5000, 5000);
        let nextSid = 100000;
        const ROUNDS = process.argv.includes("--full") ? 2000 : 400;
        for (let round = 0; round < ROUNDS; round++) {
            const objs = world.pool.closeObjects;
            const r = rand();
            if (r < 0.5) {
                for (let k = 0; k < 1 + Math.floor(rand() * 6); k++) {
                    const o = objs[Math.floor(rand() * objs.length)];
                    if (rand() < 0.5) o.isGhost = !o.isGhost; else o.dir = rand() * Math.PI * 2;
                }
            } else if (r < 0.65) {
                const id = pick(WORLD_IDS);
                world.add(nextSid++, 5000 + (rand() - 0.5) * 1200, 5000 + (rand() - 0.5) * 1200, rand() * 6, items.list[id].scale, -1, id, true, pick(OWNERS));
            } else if (r < 0.75 && objs.length > 8) {
                world.remove(objs[Math.floor(rand() * objs.length)].sid);
            } // else: unchanged world, version bump only
            world.pool.populate();

            for (let k = 0; k < 4; k++) {
                const sid = pick([2, 4, 6]);
                const team = sid === 4 ? "B" : null;
                const x = 5000 + (rand() - 0.5) * 900;
                const y = 5000 + (rand() - 0.5) * 900;
                const ticks = 1 + Math.floor(rand() * 4);
                const actions = makeActions(x, y, ticks);
                placementMap.clear();
                const v = makeVictim(sid, team, x, y);
                const js = snapshot(sim.simulateJs({ ...v }, actions, ticks));
                const wasm = snapshot(sim.simulate({ ...v }, actions, ticks));
                const ctx = `churn ${count} round ${round}`;
                for (const key of Object.keys(js)) {
                    if (typeof js[key] === "number") assert.ok(close(wasm[key], js[key]), `${key} ${ctx}: ${wasm[key]} vs ${js[key]}`);
                    else assert.equal(wasm[key], js[key], `${key} ${ctx}`);
                }
                const dir = rand() < 0.3 ? null : rand() * 6;
                const tJs = sim.simTickJs({ ...v }, dir);
                const tWasm = sim.simTick({ ...v }, dir);
                for (const f of ["x", "y", "velX", "velY", "health", "lockMove"]) {
                    if (typeof tJs[f] === "number") assert.ok(close(tWasm[f], tJs[f]), `tick ${f} ${ctx}`);
                    else assert.equal(tWasm[f], tJs[f], `tick ${f} ${ctx}`);
                }
            }
        }
        console.log(`PASS world churn ${count} objects (${ROUNDS} rounds of toggles/rotations/adds/removals, simulate + simTick identical)`);
    }
    const d = Object.fromEntries(Object.keys(simSyncStats).map(k => [k, simSyncStats[k] - before[k]]));
    console.log(`  world sync: ${JSON.stringify(d)}`);
    assert.ok(d.full > 0 && d.patched > 0 && d.unchanged > 0, "churn test must exercise full, patched and unchanged sync paths");
}

{
    const list = world.pool.simObjects.slice();
    const version = world.pool.simVersion;
    const full = simSyncStats.full;
    assert.ok(engine.syncSimWorldToWasm(list, version));
    assert.ok(engine.syncSimWorldToWasm(list, version));
    assert.equal(simSyncStats.full, full + 1);
    assert.ok(engine.syncSimWorldToWasm(world.pool.simObjects, version));
    assert.equal(simSyncStats.full, full + 2);
    console.log("PASS distinct worlds sharing the same version, repeated sync cached");
}

if (BENCH) {
    const measure = (fn, warmup = 2000, samples = 4000, inner = 20) => {
        for (let i = 0; i < warmup; i++) fn();
        const t = new Float64Array(samples);
        for (let i = 0; i < samples; i++) {
            const t0 = performance.now();
            for (let j = 0; j < inner; j++) fn();
            t[i] = (performance.now() - t0) * 1000 / inner;
        }
        t.sort();
        const pct = (p) => t[Math.min(samples - 1, Math.floor(samples * p))].toFixed(2);
        return { p50: pct(0.5), p95: pct(0.95), p99: pct(0.99) };
    };

    // Call shapes used by the mod: AutoInstakiller (3 ticks), AutoAttacker / knockbackers (2), DefenseSystem / OneTicker (1).
    const shapes = [
        ["DefenseSystem kb (1 tick, 1 kb)", 1, () => [[{ type: "knockback", pos: { x: 4960, y: 4980 }, knockPower: 1.2 }]]],
        ["AutoAttacker (2 ticks, dmg+kb)", 2, () => [[{ type: "damage", damage: 40 }], [{ type: "knockback", pos: { x: 4960, y: 4980 }, knockPower: 1.2 }]]],
        ["AutoInstakiller (3 ticks, 4 actions)", 3, () => [[{ type: "damage", damage: 40 }, { type: "knockback", pos: { x: 4960, y: 4980 }, knockPower: 1.2 }], [{ type: "damage", damage: 25 }], [{ type: "knockback", pos: { x: 4960, y: 4980 }, knockPower: 0.6 }]]],
        ["Full second (9 ticks, place+kb)", 9, () => [[{ type: "place", placementData: { id: 9, pos: { x: 5050, y: 5030 }, ownerSID: 1 } }, { type: "knockback", pos: { x: 4960, y: 4980 }, knockPower: 1.3, damage: 35 }]]]
    ];

    for (const count of [64, 512]) {
        seed = 99;
        makeScene(count, 5000, 5000);
        placementMap.clear();
        console.log(`\nsimulate() benchmark, ${count} world objects (µs/call):`);
        for (const [label, ticks, mk] of shapes) {
            const actions = mk();
            const v0 = { sid: 2, x: 5000, y: 5000, team: null, velX: 0.4, velY: -0.3, scale: 35, health: 100, maxHealth: 100, skinIndex: 0, tailIndex: 0, lockMove: false, weaponIndex: 0, buildIndex: -1, slowMult: 1, spikeDamages: 0 };
            const ts = measure(() => sim.simulateJs({ ...v0 }, actions, ticks));
            const ws = measure(() => sim.simulate({ ...v0 }, actions, ticks));
            const speed = (Number(ts.p50) / Number(ws.p50)).toFixed(2);
            console.log(`  ${label.padEnd(38)} TS p50=${ts.p50} p95=${ts.p95} p99=${ts.p99} | WASM p50=${ws.p50} p95=${ws.p95} p99=${ws.p99} | ${speed}x`);
        }
    }

    for (const count of [64, 512]) {
        seed = 99;
        makeScene(count, 5000, 5000);
        placementMap.clear();
        const base = { sid: 1, x: 5000, y: 5000, team: "A", velX: 0.4, velY: -0.3, scale: 35, health: 100, maxHealth: 100, skinIndex: 7, tailIndex: 11, lockMove: false, weaponIndex: 5, buildIndex: -1, slowMult: 1, spikeDamages: 0 };
        const enemy = { ...base, sid: 2, team: null, x: 5120, y: 5040 };
        // ModManager.updatePredictedState: one tick for the local player.
        const tsOne = measure(() => sim.simTickJs(base, 0.7));
        const wsOne = measure(() => sim.simTick(base, 0.7));
        // OneTicker.execute worst case: enemy tick + 3 player ticks + enemy tick + 3 player ticks.
        const dirs = [0.3, null, 0.3 + Math.PI];
        const oneTicker = (fn) => () => {
            let e = fn(enemy, 2.1);
            for (const d of dirs) fn(base, d);
            e = fn(e, 2.1);
            for (const d of dirs) fn(base, d);
        };
        const tsOT = measure(oneTicker((a, d) => sim.simTickJs(a, d)));
        const wsOT = measure(oneTicker((a, d) => sim.simTick(a, d)));
        console.log(`\nsimTick() benchmark, ${count} world objects (µs/call):`);
        console.log(`  ${"ModManager predicted state (1 tick)".padEnd(38)} TS p50=${tsOne.p50} p95=${tsOne.p95} p99=${tsOne.p99} | WASM p50=${wsOne.p50} p95=${wsOne.p95} p99=${wsOne.p99} | ${(tsOne.p50 / wsOne.p50).toFixed(2)}x`);
        console.log(`  ${"OneTicker search (8 simTicks)".padEnd(38)} TS p50=${tsOT.p50} p95=${tsOT.p95} p99=${tsOT.p99} | WASM p50=${wsOT.p50} p95=${wsOT.p95} p99=${wsOT.p99} | ${(tsOT.p50 / wsOT.p50).toFixed(2)}x`);
    }
}
