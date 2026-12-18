// Placement engine: confirmation tracking, delayed/rejected results, and in-flight conflicts between
// AutoPlacer, AutoReplacer and checkPlace users (AutoMiller, AutoGrinder, macros).
// Loads the real PlacementSystem, Placer, AutoPlacer and AutoReplacer; everything else is mocked.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { transformSync } from "esbuild";

const root = path.resolve(import.meta.dirname, "..");
const noop = () => {};
const stub = () => new Proxy(function () {}, {
    get: (t, k) => k === "__esModule" ? false : (k in t ? t[k] : (t[k] = stub())),
    apply: noop, construct: () => ({})
});
const imports = {};
function provide(name, value, named = {}) {
    Object.assign(imports[name] ??= {}, { __esModule: true, default: value }, named);
    return value;
}
function load(rel) {
    const src = readFileSync(path.join(root, "mod-source/src", rel + ".ts"), "utf8");
    const mod = { exports: {} };
    new Function("module", "exports", "require", transformSync(src, { loader: "ts", format: "cjs" }).code)(
        mod, mod.exports, id => imports[id.split("/").pop()] ?? stub());
    return provide(rel.split("/").pop(), mod.exports.default, mod.exports);
}

const options = { autoPlacing: true, replacer: true, autoPlaceRange: "400", placementConfirm: false };
provide("Menu", { getValue: k => options[k] }, { ChatLog: class {} });
const sent = [];
const player = {
    sid: 1, items: [0, 3, 6, 10, 15], itemCounts: [], weapons: [0], health: 100, maxHealth: 100, buildIndex: -1,
    real_position: { x: 5000, y: 5000 }, next_position: { x: 5000, y: 5000 }
};
const client = provide("Client", {
    player, mySID: 1, alive: true, unlimitedBuilds: true, weaponIndex: 0, markers: [],
    placementTime: ["0", "0", "0", "0", "0"], placementTimeHead: 0,
    socket: { sendMsg: (...p) => sent.push(p) }, getItemLimit: () => Infinity, isTeam: () => false
}, { Marker: class { active = true; redefine() {} } });
const mod = provide("ModManager", {
    tick: 100, activityList: [], brainState: { preplaceDrops: 0 }, enemyData: { nearest: null, nearby: [] },
    updateDirection: noop, getAttackDir: () => 0
});
const ping = provide("PingTracker", { ping: 60, getSmoothedPing() { return this.ping; } });
provide("PacketTracker", { generation: 0, TOTAL_FOOD: 3, request: (_t, n) => n, use: noop, freeAfterUse: noop });
const world = provide("ObjectManager", { checkItem: () => true, pool: {} });
provide("PacketMap", { CLIENT_TO_SERVER: { SELECT_TO_BUILD: "z", SEND_HIT: "F" }, CUSTOM_PACKETS: { SERVER_TO_CLIENT: {} } });
provide("Hook", {}, { Input: { keys: {}, getAttackDir: () => 0 } });
provide("TaskScheduler", { setTimeout: noop, cancel: noop });
provide("TickArbiter", { observe: () => true }, { ArbiterSlot: {}, ArbiterPriority: {} });
provide("PlayerUpdateEvent", { lastReceive: 0 });
provide("scriptConfiguration.json", JSON.parse(readFileSync(path.join(root, "mod-source/src/utils/utils/config/scriptConfiguration.json"), "utf8")));
load("utils/utils/config/ScriptConfig");
load("utils/constants/store");
const items = load("utils/constants/items");
for (const util of ["geometry/withinDist", "geometry/getDistSq", "geometry/placeDistance", "angle/getAngleDist"]) load("utils/utils/" + util);
const placing = "core/mod/combat/placing/";
provide("PlacementSystem", undefined); // circular import: placers keep this module object, filled in below
const Angle = load(placing + "Angle");
load(placing + "utils/PlacerUtils");
load(placing + "utils/Placer");
load(placing + "modules/AutoPlacer");
load(placing + "modules/AutoReplacer");
provide("MultiTrapRingPlacer", class { reset() {} execute() {} });
provide("AutoMiller", { main: noop });
const ps = load("core/mod/combat/core/PlacementSystem");

const TRAP = 15;
const flush = () => new Promise(r => setTimeout(r, 0)); // ends the burst (clearBatch microtasks)
const places = () => sent.filter(p => p[0] === "F").length;
function fresh() {
    ps.reset();
    ps.placementReport(); // zero the counters
    sent.length = 0;
    mod.tick = 100;
    ping.ping = 60;
    ps.totalPlacements = 0;
    world.checkItem = () => true;
    player.real_position.x = player.next_position.x = 5000;
}
const PLACE_DIST = 35 + items.list[TRAP].scale + (items.list[TRAP].placeOffset ?? 0);
// A trap spot at `angle` from our player, as the finder would produce it.
function spot(angle) {
    const p = player.real_position;
    return new Angle(p.x + Math.cos(angle) * PLACE_DIST, p.y + Math.sin(angle) * PLACE_DIST, items.list[TRAP].scale, angle, TRAP);
}

// 1. Confirmation: our ADD_OBJECT matches the placement; it stops counting as in flight
{
    fresh();
    const a = spot(0);
    ps.recordPlacement(a.x, a.y, a.scale, TRAP);
    assert.ok(ps.isInFlight(a.x + 20, a.y, 50), "sent, not echoed: in flight");
    ps.confirmPlacement({ x: a.x + 15, y: a.y - 10, id: TRAP, sid: 900 }); // server drift of ~18 units
    assert.ok(!ps.isInFlight(a.x + 20, a.y, 50), "echoed: the world shows it, no longer in flight");
    assert.ok(ps.overlapsRecentPlacement(a.x + 20, a.y, 50), "legacy overlap check keeps its old meaning");
    ps.confirmPlacement({ x: a.x, y: a.y, id: TRAP, sid: 901 });
    assert.equal(ps.placementStats.confirmed, 1, "one placement confirms once");
    ps.recordPlacement(a.x, a.y, a.scale, TRAP);
    ps.confirmPlacement({ x: a.x, y: a.y, id: 6, sid: 902 });
    ps.confirmPlacement({ x: a.x + 300, y: a.y, id: TRAP, sid: 903 });
    assert.equal(ps.placementStats.confirmed, 1, "other item id or far away: no match");
    console.log("PASS: placement confirmation matches our echoed building (id, drift tolerance, once)");
}

// 2. Delayed confirmation and rejection, by ping
{
    fresh();
    const a = spot(1);
    ping.ping = 300; // window 1 + ceil(300/111) = 4 ticks
    ps.recordPlacement(a.x, a.y, a.scale, TRAP);
    for (let t = 101; t <= 104; t++) {
        mod.tick = t;
        ps.main();
        assert.ok(ps.isInFlight(a.x, a.y, 10), `tick +${t - 100}: still in flight at 300 ms`);
    }
    assert.equal(ps.placementStats.rejected, 0);
    mod.tick = 105;
    ps.main();
    assert.ok(!ps.isInFlight(a.x, a.y, 10), "window over: no longer blocks");
    assert.equal(ps.placementStats.rejected, 1, "never echoed: counted rejected");
    ps.confirmPlacement({ x: a.x, y: a.y, id: TRAP, sid: 910 });
    assert.deepEqual({ ...ps.placementStats }, { sent: 1, confirmed: 1, rejected: 0 }, "late echo undoes the rejection");
    assert.equal(ps.placementReport(), "Placements: 1 sent, 1 confirmed, 0 rejected, valid 100.0%");
    assert.deepEqual({ ...ps.placementStats }, { sent: 0, confirmed: 0, rejected: 0 }, "report starts a new window");

    ps.recordPlacement(a.x, a.y, a.scale, TRAP);
    ps.reset(); // death
    mod.tick = 200;
    ps.main();
    assert.equal(ps.placementStats.rejected, 0, "death: unknown outcome is not a rejection");
    console.log("PASS: delayed confirmation, rejection after the ping window, late echo, death");
}

// 3. AutoMiller/grinder/macros (checkPlace) vs an AutoPlacer trap from the previous tick
{
    for (const enabled of [false, true]) {
        fresh();
        options.placementConfirm = enabled;
        const a = spot(0);
        assert.ok(ps.checkPlace(TRAP, 0)); // AutoPlacer's trap, tick 100
        await flush();
        sent.length = 0;
        mod.tick = 101; // next tick: the server hasn't echoed it, the world (checkItem) is still empty
        assert.equal(ps.checkPlace(TRAP, 0), !enabled, enabled ? "in-flight spot skipped" : "old behaviour: placed again");
        assert.equal(places(), enabled ? 0 : 1);
        assert.equal(ps.checkPlace(TRAP, Math.PI), true, "a free spot still places");
        await flush();
        ps.confirmPlacement({ x: a.x, y: a.y, id: TRAP, sid: 920 });
        world.checkItem = () => true; // (the real world would now block it; only the in-flight part is tested)
        if (enabled) assert.equal(ps.checkPlace(TRAP, 0), true, "echoed: in-flight check releases the spot");
        await flush();
    }
    options.placementConfirm = false;
    console.log("PASS: checkPlace skips spots still in flight from earlier ticks (toggle on only)");
}

// 4. AutoReplacer vs placements still in flight
{
    const replacer = ps.AutoReplacer;
    for (const enabled of [false, true]) {
        fresh();
        options.placementConfirm = enabled;
        const free = spot(2), flying = spot(0);
        assert.ok(ps.checkPlace(TRAP, 0)); // placed last tick
        await flush();
        sent.length = 0;
        mod.tick = 101;
        replacer.start = () => [flying, free];
        replacer.execute(player, { sid: 77 });
        assert.equal(places(), enabled ? 1 : 2, enabled ? "only the free spot" : "old behaviour: both");
        await flush();
    }
    options.placementConfirm = false;
    console.log("PASS: AutoReplacer skips spots still in flight (toggle on only)");
}

// 5. AutoPlacer: earlier-tick placements block, its own same-batch fallback overlap does not
{
    const ap = ps.AutoPlacer;
    mod.enemyData.nearest = { sid: 2, real_position: { x: 5150, y: 5000 } };
    for (const enabled of [false, true]) {
        fresh();
        options.placementConfirm = enabled;
        assert.ok(ps.checkPlace(TRAP, 0)); // MultiTrapRingPlacer/AutoMiller, last tick
        await flush();
        sent.length = 0;
        mod.tick = 101;
        const first = spot(1.5), fallback = spot(1.6); // overlapping picks on purpose
        ap.start = () => [spot(0), first, fallback];
        ap.preStart(player);
        ap.execute(player);
        assert.equal(places(), enabled ? 2 : 3, enabled ? "in-flight spot skipped, own fallback kept" : "old behaviour");
        await flush();
    }
    options.placementConfirm = false;
    mod.enemyData.nearest = null;
    console.log("PASS: AutoPlacer skips earlier in-flight spots but keeps its own fallback overlap");
}

// 6. Simultaneous requests in one burst: replacer then mill on the same spot sends once
{
    fresh();
    options.placementConfirm = true;
    const a = spot(0);
    ps.AutoReplacer.start = () => [a];
    ps.AutoReplacer.execute(player, { sid: 78 });
    assert.equal(ps.checkPlace(TRAP, 0), false, "same burst: second placer skips the spot");
    assert.equal(places(), 1);
    await flush();
    options.placementConfirm = false;
    console.log("PASS: two placers asking for one spot in the same burst send one placement");
}

// 7. Delayed-echo server model: valid placement rate, toggle off vs on.
// Our placers only see buildings the server has echoed (2 ticks after sending); the server rejects a
// building that overlaps one it already holds. The player walks 6 units a tick (the angle decay is
// reset while moving, so only the in-flight check guards earlier placements). AutoPlacer and
// AutoReplacer pick the first free spots on a 12-angle wheel from the world they can see; a
// mill-style checkPlace runs behind the player; every 4th tick the server breaks our oldest building.
const ANGLES = Array.from({ length: 12 }, (_, i) => i * Math.PI / 6);
async function serverRun(enabled) {
    fresh();
    options.placementConfirm = enabled;
    const server = [], known = [], queue = [];
    let nextSid = 5000, accepted = 0, rejected = 0;
    const overlaps = (list, x, y, scale) => list.some(o => (o.x - x) ** 2 + (o.y - y) ** 2 < (o.scale + scale) ** 2);
    world.checkItem = (x, y, scale) => !overlaps(known, x, y, scale);
    const pick = n => {
        const out = [];
        for (const a of ANGLES) {
            const s = spot(a);
            if (world.checkItem(s.x, s.y, s.scale) && !overlaps(out, s.x, s.y, s.scale)) out.push(s);
            if (out.length === n) break;
        }
        return out;
    };
    ps.AutoPlacer.start = () => pick(2);
    ps.AutoReplacer.start = () => pick(1);
    mod.enemyData.nearest = { sid: 2, real_position: player.real_position };
    for (let t = 101; t <= 400; t++) {
        mod.tick = t;
        ps.totalPlacements = 0;
        for (const q of queue) {
            if (q.echo === t) { known.push(q.obj); ps.confirmPlacement(q.obj); }
            if (q.serve === t) {
                if (overlaps(server, q.x, q.y, q.scale)) rejected++;
                else {
                    accepted++;
                    q.obj = { x: q.x, y: q.y, scale: q.scale, id: q.id, sid: nextSid++ };
                    server.push(q.obj);
                    q.echo = t + 1;
                }
            }
        }
        if (t % 4 === 0 && server.length) {
            const broken = server.shift();
            known.splice(known.indexOf(broken), 1);
            ps.AutoReplacer.onRemoval(player, broken);
        }
        ps.AutoPlacer.preStart(player);
        ps.main();
        ps.checkPlace(TRAP, Math.PI);
        await flush();
        const p = player.real_position;
        for (let i = 0; i + 1 < sent.length; i++) {
            if (sent[i][0] !== "z" || sent[i + 1][0] !== "F") continue;
            const angle = sent[i + 1][2];
            queue.push({ serve: t + 1, id: sent[i][1], scale: items.list[sent[i][1]].scale,
                x: p.x + Math.cos(angle) * PLACE_DIST, y: p.y + Math.sin(angle) * PLACE_DIST });
        }
        sent.length = 0;
        p.x += 6;
        player.next_position.x = p.x;
    }
    mod.tick += 10;
    ps.main(); // final sweep
    const stats = { ...ps.placementStats };
    options.placementConfirm = false;
    mod.enemyData.nearest = null;
    return { accepted, rejected, stats };
}
const before = await serverRun(false);
const after = await serverRun(true);
for (const run of [before, after]) {
    assert.equal(run.stats.confirmed, run.accepted, "every building the server echoed was confirmed");
    assert.equal(run.stats.rejected, run.rejected, "every placement the server refused was counted rejected");
}
assert.ok(after.rejected < before.rejected, "fewer rejected placements with the toggle on");
const rate = r => (r.accepted / (r.accepted + r.rejected) * 100).toFixed(1) + "%";
console.log(`PASS: delayed-echo model, 300 ticks: valid ${rate(before)} -> ${rate(after)} ` +
    `(sent ${before.accepted + before.rejected} -> ${after.accepted + after.rejected}, ` +
    `rejected ${before.rejected} -> ${after.rejected}, accepted ${before.accepted} -> ${after.accepted}); !place counters match the server`);
