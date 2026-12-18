// node tests/autopush-movement.mjs
// AutoPusher movement behaviour: no left/right orbit flip, sticky target, path reuse instead of
// re-planning every tick, no hand-back to the keyboard while a path is computed, retry cooldown,
// stuck recovery, world-change invalidation, target loss, steering away from spikes/cactus that
// hurt us, and the Pathfinder's spike-risk cost (narrow passage next to an enemy spike).
// Harness mirrors tests/multi-trap-ring-push.mjs.
import { build, transformSync } from "esbuild";
import { readFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const ROOT = path.resolve(import.meta.dirname, "..");
process.chdir(ROOT);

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
const lineInCircle = (a, b, c, r) => {
    const lx = b.x - a.x, ly = b.y - a.y;
    const magSq = lx * lx + ly * ly;
    const t = magSq === 0 ? 0 : Math.max(0, Math.min(1, ((c.x - a.x) * lx + (c.y - a.y) * ly) / magSq));
    return withinDist({ x: a.x + t * lx, y: a.y + t * ly }, c, r);
};
const flush = () => new Promise(r => setTimeout(r, 0));

class Vec2 {
    constructor(x = 0, y = 0) { this.x = x; this.y = y; }
    copy(x, y) { this.x = x; this.y = y; return this; }
    add(x, y) { this.x += x; this.y += y; return this; }
    dot(v) { return this.x * v.x + this.y * v.y; }
    magSq() { return this.x * this.x + this.y * this.y; }
}

const makeObj = (x, y, opts = {}) => ({
    x, y,
    type: opts.type ?? 2,
    scale: opts.scale ?? 50,
    active: true,
    isGhost: false,
    willBreak: false,
    ignoreCollision: opts.ignoreCollision ?? false,
    ownerSID: opts.ownerSID ?? 1,
    dmg: opts.dmg ?? 0,
    getScale() { return this.scale; }
});
const makeSpike = (x, y, ownerSID = 1) => makeObj(x, y, { scale: 45, dmg: 35, ownerSID });
const makePlayer = (sid, x, y, opts = {}) => ({
    sid,
    dir: 0,
    real_position: { x, y },
    next_position: { x, y },
    trap: opts.trap,
    damages: []
});
const moveTo = (p, x, y) => {
    p.real_position.x = p.next_position.x = x;
    p.real_position.y = p.next_position.y = y;
};

const menuValues = { autoPush: true, autoPushRange: 500, multiTrapRingPush: false, multiTrapRingMultiTarget: false };
const Client = {
    mySID: 1,
    player: makePlayer(1, 0, 0),
    isTeam: (player, ownerSID) => player.sid === ownerSID,
    isFriendly: sid => sid === Client.mySID
};
const ObjectManager = { pool: { allSpikes: [], allTraps: [], closeObjects: [] } };
const ModManager = { tick: 0, enemyData: { nearest: null, all: [] }, activityList: [] };
const Input = { keys: {} };

let pathCalls = 0;
let pathMode = "line"; // "line": straight path start -> goal, "empty": no route
const Pathfinder = {
    find: async (start, goal) => {
        pathCalls++;
        if (pathMode === "empty") return [];
        const out = [];
        const n = Math.max(1, Math.ceil(getDist(start, goal) / 30));
        for (let i = 0; i <= n; i++) out.push({ x: start.x + (goal.x - start.x) * i / n, y: start.y + (goal.y - start.y) * i / n });
        return out;
    }
};

const ScriptConfig = { MAP_SIZE: 14400, SNOW_BIOME_TOP: 2400 };
const hurtsMeModule = loadTs("core/mod/defense/utils/hurtsMe", { "@core/Client": Client, "@utils/config/ScriptConfig": ScriptConfig });
const hurtsMe = hurtsMeModule.default;
const placeDistance = { __esModule: true, default: item => 35 + item.scale, PLAYER_RADIUS: 35 };

const AutoPusher = loadTs("core/mod/combat/core/AutoPusher", {
    "@core/Client": Client,
    "@core/logic/ObjectManager": ObjectManager,
    "@core/ModManager": ModManager,
    "@menu/Menu": { getValue: k => menuValues[k] },
    "@mod-types/geometry/Vec2": Vec2,
    "@ui/Hook": { Input },
    "@utils/angle/getDir": getDir,
    "@utils/geometry/getDist": getDist,
    "@utils/geometry/getDistSq": getDistSq,
    "@utils/geometry/withinDist": withinDist,
    "@utils/geometry/lineInCircle": lineInCircle,
    "@utils/geometry/placeDistance": placeDistance,
    "@core/mod/defense/utils/hurtsMe": hurtsMeModule,
    "../../../../services/pathfinding/Pathfinder": Pathfinder,
    "../../../../wasm/falconWasmCore": { computePushVectorWasm: () => null }
}).default;

function scene({ enemies, spikes, player }) {
    AutoPusher.reset();
    Client.player = player;
    ModManager.enemyData.all = enemies;
    ModManager.enemyData.nearest = enemies[0] ?? null;
    ObjectManager.pool.allSpikes = spikes;
    ObjectManager.pool.allTraps = enemies.map(e => e.trap).filter(Boolean);
    pathCalls = 0;
    pathMode = "line";
}
function tick() {
    ModManager.tick++;
    ModManager.activityList.length = 0;
    AutoPusher.main();
}

// 1. Normal terrain, player behind the spike side, exactly between both orbit sides: the side must not flip.
{
    const trap = makeObj(500, 500, { ignoreCollision: true });
    const enemy = makePlayer(2, 500, 500, { trap });
    const player = makePlayer(1, 570, 500);
    const runSides = () => {
        scene({ enemies: [enemy], spikes: [makeSpike(600, 500)], player });
        const sides = [];
        for (let k = 0; k < 8; k++) {
            moveTo(player, 570, 500 + (k % 2 ? -0.3 : 0.3));
            tick();
            assert.equal(AutoPusher.autoPushing, true);
            sides.push(Math.sign(Math.sin(AutoPusher.moveDir)));
        }
        return sides.filter((s, i) => i > 0 && s !== sides[i - 1]).length;
    };
    const hysteresis = AutoPusher.ORBIT_SIDE_HYSTERESIS;
    AutoPusher.ORBIT_SIDE_HYSTERESIS = 0; // the old behaviour, to prove the scene really oscillates
    assert.ok(runSides() >= 6, "scene must flip sides without the side memory");
    AutoPusher.ORBIT_SIDE_HYSTERESIS = hysteresis;
    assert.equal(runSides(), 0, "orbit side must not flip left/right between ticks");
}

// 2. Two trapped enemies at about the same distance swap "nearest": keep the target, switch when one is clearly closer.
{
    const a = makePlayer(2, 150, 0, { trap: makeObj(150, 0, { ignoreCollision: true }) });
    const b = makePlayer(3, 0, 160, { trap: makeObj(0, 160, { ignoreCollision: true }) });
    scene({ enemies: [a, b], spikes: [makeSpike(250, 0), makeSpike(0, 260)], player: makePlayer(1, 0, 0) });
    tick();
    assert.equal(AutoPusher.targetEnemy, a);
    moveTo(a, 165, 0); moveTo(b, 0, 155);
    ModManager.enemyData.nearest = b;
    tick();
    assert.equal(AutoPusher.targetEnemy, a, "10 units closer must not steal the target");
    moveTo(a, 200, 0); moveTo(b, 0, 80);
    tick();
    assert.equal(AutoPusher.targetEnemy, b, "a clearly closer enemy takes over");
}

// 3. Moving target: path is reused while its end stays near the goal; while the first path is computed
//    the move is not handed back to the keyboard; a big goal jump re-plans but keeps walking the old path.
{
    const enemy = makePlayer(2, 300, 0, { trap: makeObj(300, 0, { ignoreCollision: true }) });
    const player = makePlayer(1, 0, 0);
    scene({ enemies: [enemy], spikes: [makeSpike(400, 0)], player });
    tick();
    assert.equal(pathCalls, 1);
    assert.equal(AutoPusher.autoPushing, true, "pending first path must keep autopush in control");
    assert.equal(typeof AutoPusher.moveDir, "number");
    assert.ok(ModManager.activityList.includes("calculatingPath"));
    await flush();
    assert.ok(AutoPusher.currentPath.length > 1);
    for (let k = 1; k <= 5; k++) {
        moveTo(player, 15 * k, 0);
        moveTo(enemy, 300, k % 2 ? 3 : -3);
        tick();
        await flush();
        assert.equal(AutoPusher.autoPushing, true);
        assert.ok(ModManager.activityList.includes("pathfindingAutoPush"));
    }
    assert.equal(pathCalls, 1, "small goal drift must reuse the path");
    moveTo(enemy, 300, 200);
    tick();
    assert.equal(pathCalls, 2, "goal moved far: re-plan");
    assert.equal(AutoPusher.autoPushing, true, "old path is walked while the new one is computed");
    assert.ok(ModManager.activityList.includes("pathfindingAutoPush"));
    await flush();
    const end = AutoPusher.currentPath[AutoPusher.currentPath.length - 1];
    assert.ok(end.y > 100, "new path ends near the new goal");
}

// 4. No route: wait PATH_RETRY_TICKS before asking A* again, keyboard keeps control meanwhile.
{
    const enemy = makePlayer(2, 300, 0, { trap: makeObj(300, 0, { ignoreCollision: true }) });
    scene({ enemies: [enemy], spikes: [makeSpike(400, 0)], player: makePlayer(1, 0, 0) });
    pathMode = "empty";
    tick();
    await flush();
    assert.equal(pathCalls, 1);
    tick(); await flush();
    tick(); await flush();
    assert.equal(pathCalls, 1, "no A* spam after an empty answer");
    assert.equal(AutoPusher.autoPushing, false, "no route: movement goes back to the player");
    tick(); await flush();
    assert.equal(pathCalls, 2, "retry after the cooldown");
}

// 5. Stuck on a path (not moving for STUCK_TICKS ticks) re-plans from the current position.
{
    const enemy = makePlayer(2, 300, 0, { trap: makeObj(300, 0, { ignoreCollision: true }) });
    const player = makePlayer(1, 0, 0);
    scene({ enemies: [enemy], spikes: [makeSpike(400, 0)], player });
    tick(); await flush();
    let stuckSeen = false;
    for (let k = 0; k < 6 && !stuckSeen; k++) {
        tick();
        stuckSeen = ModManager.activityList.includes("autoPushStuck");
        await flush();
    }
    assert.ok(stuckSeen, "standing still on a path must trigger recovery");
    assert.equal(pathCalls, 2);

    // Our own player trapped: not moving is expected, no recovery spam.
    scene({ enemies: [enemy], spikes: [makeSpike(400, 0)], player });
    player.trap = makeObj(0, 0, { ignoreCollision: true });
    tick(); await flush();
    for (let k = 0; k < 6; k++) { tick(); await flush(); }
    assert.equal(pathCalls, 1);
    player.trap = undefined;
}

// 6. Changing world: an object placed on the path empties it (ObjectManager.add); autopush keeps control while re-planning.
{
    const enemy = makePlayer(2, 300, 0, { trap: makeObj(300, 0, { ignoreCollision: true }) });
    const player = makePlayer(1, 0, 0);
    scene({ enemies: [enemy], spikes: [makeSpike(400, 0)], player });
    tick(); await flush();
    AutoPusher.currentPath.length = 0;
    moveTo(player, 10, 0);
    tick();
    assert.equal(pathCalls, 2);
    assert.equal(AutoPusher.autoPushing, true);
    await flush();
    assert.ok(AutoPusher.currentPath.length > 1);
}

// 7. Target loss for one tick: stop cleanly, pick it up again.
{
    const enemy = makePlayer(2, 300, 0, { trap: makeObj(300, 0, { ignoreCollision: true }) });
    scene({ enemies: [enemy], spikes: [makeSpike(400, 0)], player: makePlayer(1, 0, 0) });
    tick(); await flush();
    ModManager.enemyData.nearest = null;
    ModManager.enemyData.all = [];
    tick();
    assert.equal(AutoPusher.autoPushing, false);
    assert.equal(AutoPusher.currentPath.length, 0);
    ModManager.enemyData.nearest = enemy;
    ModManager.enemyData.all = [enemy];
    tick();
    assert.equal(AutoPusher.targetEnemy, enemy);
    assert.equal(AutoPusher.autoPushing, true);
    await flush();
}

// 8. Own spike damage risk: the step toward the goal is turned away from an enemy spike (normal terrain)
//    and from a cactus (desert); our own spike is not avoided.
{
    const stepHits = (pos, dir, spike) => lineInCircle(pos, { x: pos.x + Math.cos(dir) * 40, y: pos.y + Math.sin(dir) * 40 }, spike, 35 + spike.scale);
    for (const [label, baseY, blocker, expectSteer] of [
        ["enemy spike", 0, (x, y) => makeSpike(x, y, 9), true],
        ["own spike", 0, (x, y) => makeSpike(x, y, 1), false],
        ["desert cactus", 13000, (x, y) => makeObj(x, y, { type: 1, scale: 45, ownerSID: undefined }), true]
    ]) {
        const enemy = makePlayer(2, 300, baseY, { trap: makeObj(300, baseY, { ignoreCollision: true }) });
        const player = makePlayer(1, 0, baseY);
        const obstacle = blocker(100, baseY);
        scene({ enemies: [enemy], spikes: [makeSpike(400, baseY), obstacle], player });
        tick();
        assert.equal(AutoPusher.autoPushing, true, label);
        const dir = AutoPusher.moveDir;
        if (expectSteer) {
            assert.equal(typeof dir, "number", label);
            assert.ok(Math.abs(dir) >= 0.39, `${label}: must turn away`);
            assert.equal(stepHits(player.real_position, dir, obstacle), false, `${label}: step must be clear`);
        } else {
            assert.ok(Math.abs(dir) < 0.05, `${label}: no detour for a spike that cannot hurt us`);
        }
        await flush();
    }
}

// 9. hurtsMe: enemy spike yes, own/ally spike no, cactus only in the desert, plain objects no.
{
    assert.equal(hurtsMe(makeSpike(0, 0, 9)), true);
    assert.equal(hurtsMe(makeSpike(0, 0, 1)), false);
    assert.equal(hurtsMe(makeObj(0, 13000, { type: 1, ownerSID: undefined })), true);
    assert.equal(hurtsMe(makeObj(0, 5000, { type: 1, ownerSID: undefined })), false);
    assert.equal(hurtsMe(makeObj(0, 0, { ownerSID: 9 })), false);
}

// 10. Pathfinder: dense wall with a narrow gap next to a spike. The route keeps our body off an enemy
//     spike (cost ring), but may brush our own spike. A* runs through the shared reference findPathFlat.
{
    const built = await build({
        entryPoints: [path.join(ROOT, "mod-source/src/services/pathfinding/findPath.ts")],
        bundle: true, format: "esm", write: false
    });
    const { findPathFlat } = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));

    let workerListener;
    class WorkerMock {
        addEventListener(type, fn) { if (type === "message") workerListener = fn; }
        postMessage(msg) {
            if (!msg.grid) return;
            const flat = findPathFlat(Array.from(msg.grid), msg.xCells, msg.yCells, msg.start.x, msg.start.y, msg.goal.x, msg.goal.y);
            workerListener({ data: { requestId: msg.requestId, grid: msg.grid, flatPath: Int32Array.from(flat) } });
        }
        terminate() { }
    }
    const pfObjects = { pool: { closeObjects: [] } };
    const RealPathfinder = loadTs("services/pathfinding/Pathfinder", {
        "@core/Client.js": Client,
        "@core/logic/ObjectManager.js": pfObjects,
        "@core/logic/players/PlayerManager.js": { players: { visible: { all: [] } } },
        "@utils/geometry/placeDistance": placeDistance,
        "@core/mod/defense/utils/hurtsMe": hurtsMeModule,
        "../../wasm/falconWasmBytes": { getFalconWasmModule: () => Promise.reject(new Error("no wasm in test")) },
        "./Pathfinder.worker.js": WorkerMock
    }).default;

    const wall = [];
    for (let y = 0; y <= 660; y += 60) if (y < 240 || y > 360) wall.push(makeObj(600, y, { type: 0 })); // gap 245..355
    const minClearance = (route, spike) => Math.min(...route.map(p => getDist(p, spike)));
    const start = { x: 300, y: 300 }, goal = { x: 900, y: 300 };

    const hostile = makeSpike(680, 250, 9);
    pfObjects.pool.closeObjects = [...wall, hostile];
    const safeRoute = await RealPathfinder.find(start, goal);
    assert.ok(safeRoute.length > 1, "route through the gap exists");
    assert.ok(minClearance(safeRoute, hostile) >= 35 + 45, `route must keep our body off the enemy spike (got ${minClearance(safeRoute, hostile).toFixed(1)})`);

    const own = makeSpike(680, 250, 1);
    pfObjects.pool.closeObjects = [...wall, own];
    const ownRoute = await RealPathfinder.find(start, goal);
    assert.ok(ownRoute.length > 1);
    assert.ok(minClearance(ownRoute, own) < 35 + 45, "our own spike costs nothing extra (shorter route)");
}

console.log("PASS autopush movement (no orbit flip, sticky target, path reuse, retry cooldown, stuck recovery, world change, target loss, spike/cactus steering, spike-risk route)");
