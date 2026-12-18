// node tests/placement-bench.mjs [--compare]
// Real AngleFinder + AngleGrader (SpikeGrader, TrapGrader) + movement simulation in a dense world.
// --compare also loads the grader/finder files from BASE (before the placement-engine pass) and runs the same scenes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { build } from "esbuild";

const root = path.resolve(import.meta.dirname, "..");
const src = path.join(root, "mod-source/src");
const BASE = "2a0fc53";
const BASELINE_FILES = /[/\\](Grader|SpikeGrader|TrapGrader|AngleGrader|AngleFinder)\.ts$/;

async function loadEngine(baseline = false) {
    const plugins = [{
        name: "wasm-off",
        setup(b) {
            // JS paths only: the WASM module is not loaded in Node.
            b.onResolve({ filter: /falconWasmCore$/ }, () => ({ path: "@wasm-off", external: true }));
        }
    }];
    if (baseline) plugins.push({
        name: "baseline",
        setup(b) {
            b.onLoad({ filter: BASELINE_FILES }, ({ path: file }) => ({
                contents: execFileSync("git", ["show", BASE + ":" + path.relative(root, file).split(path.sep).join("/")], { cwd: root, encoding: "utf8" }),
                loader: "ts"
            }));
        }
    });
    const { outputFiles } = await build({
        absWorkingDir: root, tsconfig: "mod-source/tsconfig.json",
        stdin: {
            contents: `
                export { default as world } from "@core/logic/ObjectManager";
                export { default as client } from "@core/Client";
                export { default as items } from "@constants/items";
                export { default as finder } from "@placing/AngleFinder";
            `,
            resolveDir: src
        },
        bundle: true, write: false, platform: "node", format: "cjs", plugins,
        external: ["@ui/*", "@services/*", "@menu/*", "@core/socket/*", "@core/utils/*",
            "@core/ModManager", "@core/mod/combat/core/*", "@combat-utils/*", "@core/mod/defense/*", "@constants/Player",
            "@core/logic/PotentialObjectManager", "@core/logic/players/core/*", "@utils/dom/*",
            "@core/menu/Menu", "@rendering/*", "@root/wasm/*"]
    });
    const nearby = [];
    const flags = {};
    const placementSystem = { usedAngles: [], usedAnglesCount: 0, usedAnglesHead: 0, confirmPlacement() {} };
    const mocks = {
        "@wasm-off": { computeAnglesWasm: () => null, syncSimWorldToWasm: () => false, runSimBatchWasm: () => null },
        "@root/wasm/falconWasmCore": { computeAnglesWasm: () => null, syncSimWorldToWasm: () => false },
        "@utils/dom/getElem": () => ({}),
        "@core/logic/PotentialObjectManager": { update() {}, closeObjects: [] },
        "@core/mod/combat/core/AutoPusher": { currentPath: [], AUTO_PUSH_DISTANCE: 70 },
        "@core/mod/combat/core/PlacementSystem": placementSystem,
        "@core/mod/combat/core/AttackManager": {
            getBullHitDamage: d => d * 1.5, spikeTicker: { process() {} }, appleInstakiller: { process() {} }
        },
        "@core/mod/defense/defense-modules/MovementManager": { getMoveDir: () => null, project() {} },
        "@combat-utils/CombatUtils": { isAttackPrimary: () => true },
        "@core/logic/players/core/PlayerStateManager": { placementMap: new Map(), updatesBefore: () => false },
        "@core/logic/players/core/PlayerCombatManager": { fetch: () => ({ dmg: 45, totalKnock: .3 }) },
        "@core/ModManager": { tick: 100, enemyData: { nearby }, willBreakObjects: [], avgBrainRuntime: 0 },
        "@menu/Menu": { getValue: k => flags[k] ?? false },
        "@core/menu/Menu": { getValue: k => k === "angleFinderLevel" ? "7" : false },
        "@constants/Player": class { static copyState(p) { return { ...p }; } }
    };
    const module = {};
    new Function("module", "require", outputFiles[0].text)(module, id => mocks[id] ?? {});
    const engine = module.exports;
    engine.nearby = nearby;
    engine.flags = flags;
    engine.placementSystem = placementSystem;
    engine.client.mySID = 1;
    return engine;
}

function rng(seed) {
    return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

function enemy(sid, x, y) {
    const state = {
        sid, x, y, velX: 0, velY: 0, scale: 35, health: 100, maxHealth: 100, skinIndex: 0, tailIndex: 0,
        lockMove: false, weaponIndex: 0, buildIndex: -1, slowMult: 1, spikeDamages: 0, team: null
    };
    return {
        sid, real_position: { x, y }, next_position: { x: x + 12, y: y - 6 }, wasTrapped: false,
        clowned: false, trap: undefined, potentialTrap: undefined,
        placePotential: { all: [], allBufferIndex: 0, objectScale: 50, range: 0 },
        getSimulationState: () => ({ ...state })
    };
}

// dense: `count` buildings scattered over 2600x2600 around the player, plus a tight ring of
// enemy spikes/traps 130-330 units out (the part placement and grading actually touch).
function scene(engine, count, enemies, trapped = false) {
    const { world, items, client, nearby } = engine;
    world.removeAll();
    const random = rng(31);
    const player = {
        sid: 1, real_position: { x: 5000, y: 5000 }, next_position: { x: 5000, y: 5000 }, next_state: { x: 5000, y: 5000 },
        items: [0, 3, 6, 10, 15], itemCounts: [], weapons: [0], trap: undefined
    };
    client.player = player;
    let sid = 1;
    for (let i = 0; i < count; i++) {
        const id = [3, 6, 9, 15, 16, 17][i % 6];
        const x = 5000 + (random() - .5) * 2600, y = 5000 + (random() - .5) * 2600;
        if (Math.hypot(x - 5000, y - 5000) < 250) continue; // keep the player's own spot free
        world.add(sid++, x, y, 0, items.list[id].scale, -1, id, true, 2 + i % 10);
    }
    for (let i = 0; i < 40; i++) {
        const a = random() * Math.PI * 2, d = 130 + random() * 200, id = i % 2 ? 6 : 15;
        world.add(sid++, 5000 + Math.cos(a) * d, 5000 + Math.sin(a) * d, 0, items.list[id].scale, -1, id, true, 5);
    }
    world.pool.populate();
    nearby.length = 0;
    for (let i = 0; i < enemies; i++) nearby.push(enemy(10 + i, 5000 + 150 * Math.cos(i * 2.1), 5000 + 150 * Math.sin(i * 2.1)));
    if (trapped) {
        // enemy 0 stands in one of our traps
        const e = nearby[0], trapSid = sid++;
        world.add(trapSid, e.real_position.x, e.real_position.y, 0, items.list[15].scale, -1, 15, true, 1);
        world.pool.populate();
        e.trap = world.getObject(trapSid);
    }
    return player;
}

function measure(fn, iterations = 1500) {
    const t = new Float64Array(iterations);
    for (let i = 0; i < 300; i++) fn(i);
    for (let i = 0; i < iterations; i++) {
        const s = performance.now();
        fn(i);
        t[i] = (performance.now() - s) * 1000;
    }
    t.sort();
    return { p50: t[(iterations * .5) | 0], p95: t[(iterations * .95) | 0] };
}

// Same scene, same angles: grades must match the baseline exactly (pure CPU change).
function snapshot(engine, player, options) {
    const n = engine.finder.compute(player, options);
    const out = [];
    for (let i = 0; i < n; i++) {
        const a = engine.finder.angleBuffer[i];
        out.push([a.id, a.angle.toFixed(6), a.dontUse ? "x" : a.grade.toFixed(6), a.kill.size, a.pitSpike.size, a.spikePush.size]);
    }
    return out;
}

const SCENES = [[256, 1], [512, 1], [512, 3], [900, 3], [512, 2, true]];
const OPTIONS = { grade: true, preplace: true };

const engine = await loadEngine();
const baseline = process.argv.includes("--compare") ? await loadEngine(true) : null;

for (const [count, enemies, trapped] of SCENES) {
    const player = scene(engine, count, enemies, trapped);
    const n = engine.finder.compute(player, OPTIONS);
    assert.ok(n > 0, `dense ${count}: finder still yields angles`);
    if (baseline) {
        const basePlayer = scene(baseline, count, enemies, trapped);
        assert.deepEqual(snapshot(engine, player, OPTIONS), snapshot(baseline, basePlayer, OPTIONS),
            `${count} objects / ${enemies} enemies: same angles and grades as ${BASE}`);
    }
}
// Replacement grading and the 18-tick angle decay: an angle we placed at 3 ticks ago is blocked for
// normal placements; for a replacement it is blocked only while "Track Placement Results" is off.
{
    const player = scene(engine, 256, 1);
    const n = engine.finder.compute(player, { grade: true });
    const target = engine.finder.angleBuffer[(n / 2) | 0];
    const used = { angle: target.angle, tick: 97 };
    Object.assign(engine.placementSystem, { usedAngles: [used], usedAnglesCount: 1, usedAnglesHead: 1 });
    const blockedAt = options => {
        const count = engine.finder.compute(player, options);
        for (let i = 0; i < count; i++) {
            const a = engine.finder.angleBuffer[i];
            if (a.id === target.id && Math.abs(a.angle - used.angle) < 1e-9) return a.dontUse;
        }
        throw new Error("decay angle not sampled");
    };
    const removed = { x: target.x, y: target.y, scale: target.scale };
    assert.equal(blockedAt({ grade: true }), true, "normal placement: recent angle decays");
    assert.equal(blockedAt({ grade: true, replace: true, obj: removed }), true, "replacement, toggle off: old behaviour");
    engine.flags.placementConfirm = true;
    assert.equal(blockedAt({ grade: true }), true, "normal placement keeps the decay with the toggle on");
    assert.equal(blockedAt({ grade: true, replace: true, obj: removed }), false, "replacement, toggle on: can reuse the spot");
    engine.flags.placementConfirm = false;
    Object.assign(engine.placementSystem, { usedAngles: [], usedAnglesCount: 0, usedAnglesHead: 0 });
    console.log("PASS replacement decay only lifted with Track Placement Results on");
}

console.log(`PASS placement engine: ${baseline ? "grades identical to " + BASE + " in " : ""}${SCENES.length} dense scenes`);

console.log(process.version, "AngleFinder.compute(grade+preplace), µs per call, best of 5 interleaved runs, p50 / p95");
const engines = baseline ? [["before", baseline], ["after", engine]] : [["now", engine]];
for (const [count, enemies, trapped] of SCENES) {
    const best = engines.map(() => ({ p50: Infinity, p95: Infinity }));
    for (let round = 0; round < 5; round++) {
        engines.forEach(([, e], k) => {
            const player = scene(e, count, enemies, trapped);
            const pos = player.real_position;
            const r = measure(i => {
                pos.x = player.next_state.x = player.next_position.x = 5000 + (i % 7);
                e.finder.compute(player, OPTIONS);
            });
            best[k].p50 = Math.min(best[k].p50, r.p50);
            best[k].p95 = Math.min(best[k].p95, r.p95);
        });
    }
    const row = engines.map(([label], k) => `${label} ${best[k].p50.toFixed(1)} / ${best[k].p95.toFixed(1)}`);
    console.log(`  ${String(count + 40).padStart(4)} objects, ${enemies} enemy${trapped ? " (1 trapped)" : ""}: ${row.join("   ")}`);
}
