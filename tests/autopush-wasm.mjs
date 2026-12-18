// node tests/autopush-wasm.mjs [--bench]
// Differential test: AutoPusher.calculatePushVector() WASM weighting loop vs the
// original TypeScript loop, plus benchmark of AutoPusher.main() and
// MultiTrapRingPlacer.execute() on dense scenes. Harness mirrors
// tests/multi-trap-ring-push.mjs, with the real falconWasmCore bundled in.
import { build } from "esbuild";
import { performance as perf } from "node:perf_hooks";
import path from "node:path";
const ROOT = path.resolve(import.meta.dirname, "..");
process.chdir(ROOT);
const coreBuild = await build({
    absWorkingDir: ROOT, tsconfig: "mod-source/tsconfig.json",
    stdin: { contents: `export * from "./wasm/falconWasmCore";`, resolveDir: path.join(ROOT, "mod-source/src") },
    bundle: true, write: false, platform: "node", format: "cjs"
});
const coreModule = {};
new Function("module", "require", coreBuild.outputFiles[0].text)(coreModule, () => ({}));
const wasmCore = coreModule.exports;
for (let i = 0; i < 200 && !wasmCore.getFalconWasm(); i++) await new Promise(r => setTimeout(r, 10));
if (!wasmCore.getFalconWasm()) throw new Error("embedded WASM failed to initialise");
import { transformSync } from "esbuild";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

function loadTs(relPath, mocks) {
    const src = readFileSync("mod-source/src/" + relPath + ".ts", "utf8");
    const js = transformSync(src, { loader: "ts", format: "cjs" }).code;
    const mod = { exports: {} };
    new Function("module", "exports", "require", js)(mod, mod.exports, k => {
        if (k in mocks) return mocks[k];
        throw new Error(`Unmocked import ${k} in ${relPath}`);
    });
    return mod.exports;
}

const getDir = (a, b) => Math.atan2(a.y - b.y, a.x - b.x);
const getDistSq = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const getDist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const withinDist = (a, b, d) => getDistSq(a, b) <= d * d;
const getAngleDist = (a, b) => {
    const diff = Math.abs(b - a) % (Math.PI * 2);
    return diff > Math.PI ? Math.PI * 2 - diff : diff;
};

class Vec2 {
    constructor(x = 0, y = 0) { this.x = x; this.y = y; }
    copy(x, y) { this.x = x; this.y = y; return this; }
    add(x, y) { this.x += x; this.y += y; return this; }
    dot(v) { return this.x * v.x + this.y * v.y; }
    magSq() { return this.x * this.x + this.y * this.y; }
}

class Angle {
    constructor(x, y, scale, angle, id) {
        this.x = x; this.y = y; this.scale = scale; this.angle = angle; this.id = id;
    }
    redefine(x, y, scale, angle, id) {
        this.x = x; this.y = y; this.scale = scale; this.angle = angle; this.id = id;
    }
}

const makeObj = (x, y, opts = {}) => ({
    x,
    y,
    scale: opts.scale ?? 50,
    active: opts.active ?? true,
    isGhost: opts.isGhost ?? false,
    willBreak: opts.willBreak ?? false,
    ownerSID: opts.ownerSID ?? 1,
    dmg: opts.dmg ?? 0,
    getScale() { return this.scale; }
});

const makePlayer = (sid, x, y, opts = {}) => ({
    sid,
    health: opts.health ?? 100,
    dir: opts.dir ?? 0,
    real_position: { x, y },
    next_position: { x: opts.nextX ?? x, y: opts.nextY ?? y },
    trap: opts.trap,
    damages: opts.damages ?? [],
    items: opts.items ?? [0, 3, 6, 10, 15]
});

// Shared mutable world state for tests
const menuValues = {
    autoPush: true,
    autoPushRange: 250,
    multiTrapRingPush: true,
    multiTrapRingCount: 4,
    multiTrapRingHold: true,
    multiTrapRingChain: true,
    multiTrapRingMultiTarget: true
};

const Client = {
    player: makePlayer(1, 0, 0),
    isTeam: (player, ownerSID) => player.sid === ownerSID,
    isFriendly: sid => sid === Client.player.sid
};

const lineInCircle = (a, b, c, r) => {
    const lx = b.x - a.x, ly = b.y - a.y;
    const magSq = lx * lx + ly * ly;
    const t = magSq === 0 ? 0 : Math.max(0, Math.min(1, ((c.x - a.x) * lx + (c.y - a.y) * ly) / magSq));
    return withinDist({ x: a.x + t * lx, y: a.y + t * ly }, c, r);
};

const ObjectManager = {
    pool: { allSpikes: [], allTraps: [] },
    checkItem: () => true
};

const ModManager = {
    tick: 10,
    enemyData: { nearest: null, all: [] },
    activityList: []
};

const Input = { keys: {} };
const Pathfinder = { find: async () => [] };

const sharedMocks = {
    "@core/Client": Client,
    "@core/logic/ObjectManager": ObjectManager,
    "@core/ModManager": ModManager,
    "@menu/Menu": { getValue: k => menuValues[k] },
    "@mod-types/geometry/Vec2": Vec2,
    "@ui/Hook": { Input },
    "@utils/angle/getDir": getDir,
    "@utils/angle/getAngleDist": getAngleDist,
    "@utils/geometry/getDist": getDist,
    "@utils/geometry/getDistSq": getDistSq,
    "@utils/geometry/withinDist": withinDist,
    "@utils/geometry/lineInCircle": lineInCircle,
    "@core/mod/defense/utils/hurtsMe": loadTs("core/mod/defense/utils/hurtsMe", {
        "@core/Client": Client,
        "@utils/config/ScriptConfig": { MAP_SIZE: 14400, SNOW_BIOME_TOP: 2400 }
    }),
    "@utils/geometry/placeDistance": { __esModule: true, default: item => 35 + item.scale + (item.placeOffset ?? 0), PLAYER_RADIUS: 35 },
    "../../../../services/pathfinding/Pathfinder": Pathfinder,
    // Behaviour test keeps the TypeScript path; tests/autopush-wasm.mjs covers the WASM path.
    "../../../../wasm/falconWasmCore": wasmCore
};

const AutoPusher = loadTs("core/mod/combat/core/AutoPusher", sharedMocks).default;
// --- Test 6: MultiTrapRingPlacer geometry, budget, and overlap protection ---
let placedAngles = [];
let packetBudget = 4;
let canAffordFlag = true;
let hasRoomFlag = true;
let trapBlock = { x: -111000, y: -111000, scale: 0, untilTick: -1 };

const PlacementSystemMock = {
    totalPlacements: 0,
    recentPlacements: [],
    inFlightTicks: () => 2,
    overlapsRecentPlacement: () => false,
    getTrapPlacementBlock: () => trapBlock,
    hasRoom: () => hasRoomFlag,
    canAfford: () => canAffordFlag,
    tryPlace: (id, angle) => {
        if (id !== 15) return false;
        placedAngles.push(angle);
        return true;
    },
    sendMarker: () => {}
};

const placerMocks = {
    ...sharedMocks,
    "@constants/items": {
        __esModule: true,
        default: { list: { 15: { scale: 50, placeOffset: 0 } } },
        LIST_ID_MAP: { PIT_TRAP: 15 }
    },
    "@core/mod/combat/core/AutoPusher": AutoPusher,
    "@core/mod/combat/core/PlacementSystem": PlacementSystemMock,
    "@core/mod/defense/defense-modules/MovementManager": {
        getMoveDir: () => null,
        project: () => ({ x: 0, y: 0 })
    },
    "@core/utils/PacketTracker": {
        request: (_type, count) => Math.min(count, packetBudget)
    },
    "@placing/Angle": Angle,
    "@placing/utils/Placer": { PlacementTypes: { NORMAL: 1 } }
};

const MultiTrapRingPlacer = loadTs("core/mod/combat/placing/modules/MultiTrapRingPlacer", placerMocks).default;
const ringPlacer = new MultiTrapRingPlacer();
let s = 11;
const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };

function scene(spikeCount, trapCount) {
    const cx = 5000 + (rnd() - 0.5) * 200, cy = 5000 + (rnd() - 0.5) * 200;
    const primaryTrap = makeObj(cx + (rnd() - 0.5) * 20, cy + (rnd() - 0.5) * 20, { scale: 50, ownerSID: 1, willBreak: rnd() < 0.3 });
    const traps = [primaryTrap];
    for (let i = 0; i < trapCount - 1; i++) {
        const a = rnd() * 6.283, d = 60 + rnd() * 300;
        traps.push(makeObj(cx + Math.cos(a) * d, cy + Math.sin(a) * d, { scale: 50, ownerSID: rnd() < .75 ? 1 : 5, willBreak: rnd() < 0.2, isGhost: rnd() < 0.05 }));
    }
    const spikes = [];
    for (let i = 0; i < spikeCount; i++) {
        const a = rnd() * 6.283, d = 40 + rnd() * 520;
        const o = makeObj(cx + Math.cos(a) * d, cy + Math.sin(a) * d, { scale: rnd() < .5 ? 45 : 52, dmg: 35, ownerSID: rnd() < .75 ? 1 : 5, isGhost: rnd() < 0.05 });
        // getScale() is the cached collision scale (differs from scale for some items)
        o.getScale = rnd() < 0.3 ? () => o.scale * 0.8 : () => o.scale;
        spikes.push(o);
    }
    // occasional duplicates at the same position (zero-distance and tie cases)
    if (spikes.length > 2 && rnd() < 0.2) { spikes[1].x = spikes[0].x; spikes[1].y = spikes[0].y; }
    ObjectManager.pool.allTraps = traps;
    ObjectManager.pool.allSpikes = spikes;
    const enemy = makePlayer(2, cx, cy, { trap: primaryTrap });
    const a = rnd() * 6.283;
    Client.player = makePlayer(1, cx + Math.cos(a) * 110, cy + Math.sin(a) * 110);
    return { enemy, primaryTrap };
}

// 1. Differential
{
    const CASES = process.argv.includes("--full") ? 40000 : 6000;
    AutoPusher.WASM_MIN_SPIKES = 0;
    let found = 0;
    for (let k = 0; k < CASES; k++) {
        const { enemy, primaryTrap } = scene(1 + Math.floor(rnd() * 120), 1 + Math.floor(rnd() * 14));
        const ringMode = rnd() < 0.7;
        AutoPusher.collectRingTraps(enemy.real_position, enemy);
        const args = [Client.player.real_position, enemy.real_position, primaryTrap, enemy, ringMode];

        AutoPusher.useWasm = false;
        const jsSpike = AutoPusher.calculatePushVector(...args);
        const jsVec = { x: AutoPusher.pushVectorBuf.x, y: AutoPusher.pushVectorBuf.y };
        AutoPusher.useWasm = true;
        const wSpike = AutoPusher.calculatePushVector(...args);
        const wVec = { x: AutoPusher.pushVectorBuf.x, y: AutoPusher.pushVectorBuf.y };

        assert.equal(wSpike, jsSpike, `closest spike differs (case ${k})`);
        assert.ok(Math.abs(wVec.x - jsVec.x) <= 1e-9 * Math.max(1, Math.abs(jsVec.x)) && Math.abs(wVec.y - jsVec.y) <= 1e-9 * Math.max(1, Math.abs(jsVec.y)),
            `push vector differs (case ${k}): ${wVec.x},${wVec.y} vs ${jsVec.x},${jsVec.y}`);
        if (jsSpike) found++;
    }
    assert.ok(found > CASES * 0.3 && found < CASES, `scenes should mix hits and misses (${found}/${CASES})`);
    console.log(`PASS AutoPusher push vector WASM vs TS (${CASES}/${CASES} identical, ${found} with a target spike)`);
    AutoPusher.WASM_MIN_SPIKES = 16;
}

// 2. Benchmark
if (process.argv.includes("--bench")) {
    function measure(fn, warmup = 3000, samples = 3000, inner = 20) {
        for (let i = 0; i < warmup; i++) fn();
        const t = new Float64Array(samples);
        for (let i = 0; i < samples; i++) { const t0 = perf.now(); for (let j = 0; j < inner; j++) fn(); t[i] = (perf.now() - t0) * 1000 / inner; }
        t.sort();
        return { p50: t[samples >> 1], p95: t[Math.floor(samples * .95)], p99: t[Math.floor(samples * .99)] };
    }
    const f = r => `p50=${r.p50.toFixed(2)} p95=${r.p95.toFixed(2)} p99=${r.p99.toFixed(2)}`;
    ObjectManager.checkItem = () => true;
    packetBudget = 1e9; canAffordFlag = true; hasRoomFlag = true;
    console.log("\nAutoPusher / MultiTrapRingPlacer benchmark, ring mode, trapped enemy (µs/call):");
    for (const [spikes, traps] of [[12, 4], [24, 6], [40, 8], [60, 16], [100, 24], [150, 40]]) {
        s = 99;
        const { enemy, primaryTrap } = scene(spikes, traps);
        primaryTrap.willBreak = false;
        ModManager.enemyData.nearest = enemy;
        ModManager.enemyData.all = [enemy];
        AutoPusher.collectRingTraps(enemy.real_position, enemy);
        const args = [Client.player.real_position, enemy.real_position, primaryTrap, enemy, true];
        AutoPusher.WASM_MIN_SPIKES = 0;
        AutoPusher.useWasm = false;
        const vJs = measure(() => AutoPusher.calculatePushVector(...args));
        AutoPusher.useWasm = true;
        const vW = measure(() => AutoPusher.calculatePushVector(...args));
        AutoPusher.WASM_MIN_SPIKES = 16;
        const mainCall = () => { ModManager.activityList.length = 0; AutoPusher.main(); };
        AutoPusher.useWasm = false;
        const mJs = measure(mainCall);
        AutoPusher.useWasm = true;
        const mW = measure(mainCall);
        const ring = measure(() => { ModManager.activityList.length = 0; placedAngles.length = 0; PlacementSystemMock.totalPlacements = 0; AutoPusher.targetEnemy = enemy; AutoPusher.autoPushing = true; ringPlacer.execute(Client.player); });
        console.log(`  ${String(spikes).padStart(3)} spikes/${String(traps).padStart(2)} traps | pushVector TS ${f(vJs)} | WASM ${f(vW)} | ${(vJs.p50 / vW.p50).toFixed(2)}x || main() TS ${vJs && mJs.p50.toFixed(2)} -> ${mW.p50.toFixed(2)} (threshold 16) || RingPlacer TS ${f(ring)}`);
    }
}
