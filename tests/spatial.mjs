// node tests/spatial.mjs [--bench] [--compare]   (--compare needs the original Git history)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const root = path.resolve(import.meta.dirname, "..");
const src = path.join(root, "mod-source/src");

// Bundle the real grid, simulation, game data and team checks in memory. No DOM or socket.
async function loadEngine(baseline = false) {
    const { outputFiles } = await build({
        absWorkingDir: root, tsconfig: "mod-source/tsconfig.json",
        stdin: {
            contents: `
                export { default as world, gameObjects } from "@core/logic/ObjectManager";
                export { default as client } from "@core/Client";
                export { default as sim } from "@core/mod/simulation/MovementPhysicsSimulator";
                export { default as items } from "@constants/items";
                export { default as finder } from "@placing/AngleFinder";
            `,
            resolveDir: src
        },
        bundle: true, write: false, platform: "node", format: "cjs",
        external: ["@ui/*", "@services/*", "@menu/*", "@core/socket/*", "@core/utils/*",
            "@core/ModManager", "@core/mod/combat/*", "@core/mod/defense/*", "@constants/Player",
            "@core/logic/PotentialObjectManager", "@core/logic/players/core/*", "@utils/dom/*",
            "@core/menu/Menu", "@placing/AngleGrader", "@rendering/*", "@root/wasm/*"],
        plugins: baseline ? [{
            name: "baseline",
            setup(plugin) {
                const gitShow = rel => execFileSync("git", ["show", "a5ffc69:" + rel], { cwd: root, encoding: "utf8" });
                plugin.onResolve({ filter: /^@utils\/.+$/ }, args => {
                    const rel = "mod-source/src/utils/utils/" + args.path.slice("@utils/".length) + ".ts";
                    if (!fs.existsSync(path.join(root, rel))) {
                        return { path: rel, namespace: "baseline-git" };
                    }
                    return null;
                });
                plugin.onLoad({ filter: /.*/, namespace: "baseline-git" }, ({ path: rel }) => ({
                    contents: gitShow(rel),
                    loader: "ts"
                }));
                plugin.onLoad({ filter: /[/\\](ObjectManager|ObjectPool|MovementPhysicsSimulator|AngleFinder|Angle)\.ts$/ }, ({ path: file }) => ({
                    contents: gitShow(path.relative(root, file).split(path.sep).join("/")),
                    loader: "ts"
                }));
            }
        }] : []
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
        "@rendering/utils/core/renderPlayers": { clearFailedRenders() {} },
        "@root/wasm/falconWasmCore": { computeAnglesWasm: () => null },
        "@constants/Player": class { static copyState(p) { return { ...p }; } }
    };
    new Function("module", "require", outputFiles[0].text)(module, id => mocks[id] ?? {});
    const { client } = module.exports;
    client.mySID = 1;
    client.player = { real_position: { x: 5000, y: 5000 } };
    client.allianceMap.set("A", new Set([1, 3]));
    return module.exports;
}

function victim(team = "A") {
    return {
        sid: 1, x: 5000, y: 5000, team, velX: 0, velY: 0, scale: 35, health: 100,
        maxHealth: 100, skinIndex: 0, tailIndex: 0, lockMove: false, weaponIndex: 0,
        buildIndex: -1, slowMult: 1, spikeDamages: 0
    };
}

function scene({ world, items, client }, count) {
    world.removeAll();
    const pos = client.player.real_position;
    pos.x = pos.y = 5000;
    let seed = 31;
    function random() {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 2 ** 32;
    }
    for (let i = 0; i < count; i++) {
        const id = [3, 6, 9, 15, 16, 17][i % 6];
        const x = 5000 + (random() - .5) * 2600;
        const y = 5000 + (random() - .5) * 2600;
        world.add(i, x, y, random() * Math.PI, items.list[id].scale, -1, id, true, 2 + i % 10);
    }
    world.pool.populate();
}

function measure(label, fn) {
    const iterations = 2000;
    const elapsed = new Float64Array(iterations);
    for (let i = 0; i < iterations; i++) fn(i);
    for (let i = 0; i < iterations; i++) {
        const start = performance.now();
        fn(i);
        elapsed[i] = (performance.now() - start) * 1000;
    }
    elapsed.sort();
    console.log(label, ...[.5, .95, .99, 1].map(p => elapsed[Math.ceil(iterations * p) - 1].toFixed(2)));
}

function benchmark(engine) {
    const { world, sim, client, finder } = engine;
    console.log(process.version, "microseconds per call, 2000 warmup + 2000 samples, p50 p95 p99 max");
    for (const count of [64, 512]) {
        scene(engine, count);
        const pos = client.player.real_position;
        measure(`pool ${count}`, i => {
            pos.x = 5000 + (i % 50);
            world.pool.populate();
        });
        measure(`pool with SID replacement ${count}`, i => {
            world.add(i % 4, 5500 + i % 50, 5500, 0, 30, -1, 3, true, 2);
            world.pool.populate();
        });
        scene(engine, count);
        const other = placer(2, 5600);
        const options = { spike: true, preplace: true };
        measure(`off-center angles ${count}`, i => {
            other.real_position.x = 5600 + (i % 50);
            finder.compute(other, options);
        });
        const local = placer(1, 5000);
        measure(`local angles ${count}`, i => {
            local.real_position.x = 5000 + (i % 50);
            finder.compute(local, options);
        });
        const actions = [[{ type: "knockback", pos: { x: 4910, y: 4900 }, knockPower: .8 }]];
        const state = victim();
        for (const team of [null, "A"]) {
            const start = victim(team);
            measure(`simulation ${count} ${team ?? "solo"}`, i => {
                Object.assign(state, start);
                state.x += i % 50;
                sim.simulate(state, actions, 9);
            });
        }
    }
}

function placer(sid, x) {
    const next = { x, y: 5000 };
    return { sid, real_position: { x, y: 5000 }, next_position: next, next_state: next,
        items: [0, 3, 6, 10, 15], itemCounts: [] };
}

function checkAngles(engine) {
    const { world, finder } = engine;
    scene(engine, 0);
    const other = placer(2, 5600);
    const local = placer(1, 5000);
    const options = { spike: true };
    world.add(1, 5600, 5000, 0, 50, -1, 3, true, 2);
    world.pool.populate();
    assert.equal(finder.compute(other, options), 0, "use the placing player's origin");
    assert.ok(finder.compute(local, options) > 0, "don't reuse an enemy's blockers");
    const sample = finder.angleBuffer[0];
    sample.spikePush.add(3);
    sample.pitSpike.add(4);
    sample.kill.add(5);
    finder.compute(local, options);
    assert.equal(sample.spikePush.size + sample.pitSpike.size + sample.kill.size, 0, "drop grades on reuse");
    local.next_state.x = 5600;
    assert.equal(finder.compute(local, { spike: true, replace: true }), 0, "check predicted replacement origin");
    const sampleBuf = new Float32Array(70);
    const intervals = Float32Array.of(0, 0.02, 0.03, 0.05, 0.06, 1.06);
    const sampleCount = finder.getSample(sampleBuf, intervals, 6, 1.04, 16);
    assert.ok(sampleCount <= 16, `AngleFinder.getSample must never exceed budget (got ${sampleCount})`);
    world.getObject(1).willBreak = true;
    const n = finder.compute(local, { spike: true, preplace: true });
    assert.ok(n > 0 && finder.angleBuffer[0].preplace, "check predicted preplacement origin");

    world.add(1, 5400, 5000, 0, 45, -1, 21, true, 2);
    world.pool.populate();
    const count = finder.compute(local, options);
    assert.ok(count > 0);
    for (const sample of finder.angleBuffer.slice(0, count)) {
        assert.ok(world.checkItem(sample.x, sample.y, sample.scale, sample.id), "300-radius blocker outside old window");
    }
    console.log("PASS distant enemy, replacement, preplacement and extended blocker radius");
}

function checkGrid(engine) {
    const { client, world, gameObjects } = engine;
    const pool = world.pool;
    const pos = client.player.real_position;
    scene(engine, 256);
    for (let i = 0; i < 300; i++) {
        // Repeated cells, boundary crossings, teleports, mutations and SID reuse.
        pos.x = [5000, 5100, 5759, 5760, 5760, 12000][i % 6];
        if (i % 11 === 0) world.remove(i % 30);
        if (i % 19 === 0) world.add(i % 30, pos.x, 5000, 1, 30, -1, 15, true, 8);
        if (i === 50) world.removeAll(4);
        const obj = gameObjects.get(31);
        obj.health = i;
        obj.dir = i / 10;
        obj.isGhost = i % 2 === 0;
        obj.willBreak = i % 3 === 0;
        const expected = gameObjects.all.filter(o =>
            Math.abs(Math.floor(o.x / 1440) - Math.floor(pos.x / 1440)) <= 1 &&
            Math.abs(Math.floor(o.y / 1440) - Math.floor(pos.y / 1440)) <= 1
        ).sort((a, b) => a.sid - b.sid);
        pool.populate();
        assert.deepEqual(pool.closeObjects, expected);
        assert.deepEqual(pool.allTraps, expected.filter(o => o.trap));
        assert.deepEqual(pool.allSpikes, expected.filter(o => o.dmg));
        for (let j = 0; j < expected.length; j++) {
            const o = expected[j];
            const state = pool.simObjects[j];
            assert.equal(state.sid, o.sid);
            assert.equal(state.active, o.active && !o.isGhost);
            assert.equal(state.health, o.health);
            assert.equal(state.dir, o.dir);
            assert.equal(state.willBreak, o.willBreak);
        }
    }

    scene(engine, 64);
    const before = pool.simObjects.find(o => o.ownerSID === 2);
    world.removeAll(2);
    assert.equal(before.active, false, "bulk removal must immediately retire simulated objects");
    world.removeAll();
    for (const list of [pool.closeObjects, pool.simObjects, pool.blockableObjects, pool.allSpikes, pool.allTraps]) {
        assert.equal(list.length, 0, "reset must release all cached world references");
    }
    console.log("PASS spatial grid, live state, bulk removal and world reset");
}

function checkBoundaries({ world, sim }) {
    world.removeAll();
    for (const [sid, owner, padding] of [[1, 2, 1], [2, 4, .5], [1, 3, 0]]) {
        for (const epsilon of [0, .00001]) {
            world.add(1, 5065 + padding + epsilon, 5000, 0, 30, -1, 6, true, owner);
            world.pool.populate();
            const state = victim();
            state.sid = sid;
            const result = sim.simulate(state, [], 1);
            assert.equal(result.spikesHit, Number(epsilon === 0 && owner !== 3));
        }
    }
    console.log("PASS exact padded contact, near miss and friendly spikes");
}

function compare(reference, current, scalar) {
    // Preserve the exact historical JS comparison. WASM trigonometry can
    // differ by a few ULPs, so allow only small absolute drift on floats.
    scalar.sim.useWasm = false;
    function compareWasm(actual, expected) {
        for (const [a, b] of [[actual.v, expected.v], [actual.tick, expected.tick], [actual.result.pos, expected.result.pos]]) {
            for (const key of ["x", "y", "velX", "velY"]) {
                if (a[key] === b[key]) continue;
                assert.ok(Math.abs(a[key] - b[key]) <= 1e-9, `${key}: ${a[key]} vs ${b[key]}`);
                a[key] = b[key];
            }
        }
        assert.deepEqual(actual, expected);
    }
    function trace(engine, count, i) {
        const { sim, world } = engine;
        const v = victim(i % 3 ? "A" : null);
        const target = world.pool.closeObjects[i % count];
        v.sid = i % 2 + 1;
        v.x = target.x + Math.cos(i) * (i % 100);
        v.y = target.y + Math.sin(i) * (i % 100);
        v.velX = Math.sin(i * 2);
        v.velY = Math.cos(i * 2);
        const tick = sim.simTick(v, i / 50);
        const actions = [[{ type: "place", placementData: { pos: { x: v.x + 55, y: v.y }, id: 6, ownerSID: 2 } }]];
        const result = sim.simulate(v, actions, 1 + i % 9);
        return { tick, result, v };
    }
    for (const count of [64, 512]) {
        scene(reference, count);
        scene(current, count);
        scene(scalar, count);
        for (let i = 0; i < 1000; i++) {
            const expected = trace(reference, count, i);
            assert.deepEqual(trace(scalar, count, i), expected);
            const before = current.sim.wasmCalls;
            const actual = trace(current, count, i);
            assert.ok(current.sim.wasmCalls > before, "WASM simulation must run");
            compareWasm(actual, expected);
        }
        // Compare the new early rejection against the previous exact geometry
        // with its erroneous local-only candidate filter removed.
        reference.world.pool.blockableObjects = reference.world.pool.closeObjects;
        function angles({ finder }, p, options) {
            const n = finder.compute(p, options);
            return finder.angleBuffer.slice(0, n).map(a => [a.x, a.y, a.id, a.preplace]);
        }
        for (let i = 0; i < 300; i++) {
            const p = placer(i % 2 + 1, 4100 + i * 6);
            p.next_state.x += 79;
            const options = { preplace: i % 3 === 0, replace: i % 3 === 1, spike: i % 5 === 1, trap: i % 5 === 2 };
            for (const { world } of [reference, current]) {
                world.pool.closeObjects[i % count].willBreak = true;
            }
            assert.deepEqual(angles(current, p, options), angles(reference, p, options));
        }
    }
    console.log("PASS 2000 simulations and single ticks match a5ffc69");
    console.log("PASS 600 angle queries match full-window geometry");
}

async function profilePool(engine) {
    const {world,client}=engine;
    for (const count of [64,512,1024]) {
        scene(engine,count);
        const pos=client.player.real_position;
        const pool=world.pool;
        const log=(...args)=>fs.writeSync(1,args.join(" ")+"\n");
        for (const mode of ["still","moving","mutating","crossing"]) {
            const samples=new Float64Array(mode==="crossing"?2000:12000);
            function step(i) {
                if (mode==="crossing") pos.x=5759+i%2;
                if (mode==="moving") pos.x=5000+i%50;
                if (mode==="mutating") pool.closeObjects[i%count].dir=i;
                pool.populate();
            }
            for(let i=0;i<Math.min(5000,samples.length);i++) step(i);
            global.gc();
            log("BEGIN",count,mode);
            const heap=process.memoryUsage().heapUsed;
            for(let i=0;i<samples.length;i++) {
                const start=performance.now();
                step(i);
                samples[i]=(performance.now()-start)*1000;
            }
            const delta=process.memoryUsage().heapUsed-heap;
            samples.sort();
            log("END",count,mode,...[.5,.95,.99,1].map(q=>samples[Math.ceil(q*samples.length)-1].toFixed(2)),delta);
        }
    }
}

function checkSnapshot({world}) {
    const pool=world.pool;
    const object=pool.closeObjects[0];
    const state=pool.simObjects[0];
    for (const [key,value] of [["health",0],["dir",1.25],["willBreak",true],["isGhost",true],
        ["active",false],["isGhost",false],["active",true],["willBreak",false]]) {
        const previous={...state};
        object[key]=value;
        assert.deepEqual(state,previous);
        pool.populate();
        assert.equal(state,pool.simObjects[0]);
        assert.equal(state.active,object.active && !object.isGhost);
        for (const field of ["dir","health","willBreak"]) assert.equal(state[field],object[field]);
    }
    console.log("PASS snapshot identity and independent mutations");
}

const engine = await loadEngine();
scene(engine,64);
checkSnapshot(engine);
if (process.argv.includes("--pool-profile")) await profilePool(engine);
const reference = process.argv.includes("--compare") && await loadEngine(true);
if (process.argv.includes("--bench")) {
    if (reference) {
        console.log("Baseline a5ffc69 (spatial files)");
        benchmark(reference);
    }
    console.log("Working tree");
    benchmark(engine);
}
if (reference) compare(reference, engine, await loadEngine());
checkBoundaries(engine);
checkGrid(engine);
checkAngles(engine);
