import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PerformanceObserver, performance } from "node:perf_hooks";
import { transformSync } from "esbuild";

// Unit tests for the trap breaker rework:
// 1. BreakPlanner: the earliest-break search (tick model, Tank / Soldier scenarios, chip weapons, two targets).
// 2. DefenseSystem.processEnemy: Tank Gear risk (the logged deaths: Bull Polearm from 206-232 px plus a Turret shot).
// 3. SimulationProjectile.skipSpawnSegment: the server's first update of a new shot.
// Damage values are the game's structure damage: Great Hammer 10 x sDmg 7.5 = 75 (stone), x1.18 = 88.5 (diamond),
// Tank Gear x3.3. Katana 40, Daggers 20 (stone). Reload cycles come from items.ts.

const noop = () => {};
const stub = () => new Proxy(function () {}, {
    get: (t, k) => k === "__esModule" ? false : (k in t ? t[k] : (t[k] = stub())),
    apply: noop, construct: () => ({})
});
const imports = {};
const provide = (name, value, named = {}) => Object.assign(imports[name] ??= {}, { __esModule: true, default: value }, named);
function load(path) {
    const name = path.split("/").pop();
    const mod = { exports: {} };
    const code = transformSync(readFileSync("mod-source/src/" + path + ".ts", "utf8"), { loader: "ts", format: "cjs" }).code;
    new Function("module", "exports", "require", code)(mod, mod.exports, id => imports[id.split("/").pop()] ?? stub());
    provide(name, mod.exports.default, mod.exports);
    return mod.exports.default;
}

const store = load("utils/constants/store");
load("utils/constants/items");
const { default: items, WEAPON_ID_MAP: W } = imports.items;
const { STORE_HAT_MAP } = imports.store;
provide("scriptConfiguration.json", JSON.parse(readFileSync("mod-source/src/utils/utils/config/scriptConfiguration.json", "utf8")));
const config = load("utils/utils/config/ScriptConfig");
for (const path of ["geometry/getDistSq", "geometry/getMagSq", "geometry/withinDist", "geometry/placeDistance", "angle/getDir", "angle/getAngleDist"])
    load("utils/utils/" + path);
const P = load("core/mod/defense/utils/BreakPlanner");

// ---------------------------------------------------------------- 1. BreakPlanner
const { HOLD_MAIN, SWING_MAIN, SWING_CHIP, NEVER } = P;
const GH_STONE = [75, 247.5], GH_DIAMOND = [88.5, 88.5 * 3.3], KATANA = [40, 132], DAGGERS = [20, 66];
const cyc = id => P.cycleTicks(items.weapons[id].speed);
function plan({ hp, hp2 = 0, main, mainLeft = 0, chip = null, chipId = W.KATANA, chipLeft = 0, tankNow, tankFrom, force = -1, forceTank = false }) {
    Object.assign(P.input, {
        hp, hp2, mainSoldier: main[0], mainTank: main[1], mainCycle: cyc(W.GREAT_HAMMER), mainLeft,
        chipSoldier: chip ? chip[0] : 0, chipTank: chip ? chip[1] : 0, chipCycle: chip ? cyc(chipId) : 1, chipLeft,
        allowChip: !!chip, tankNow, tankFrom, forceAction: force, forceTank
    });
    const ticks = P.plan();
    return { ticks, first: P.firstAction, tank: P.firstTank, chips: P.chips };
}

// Tick model against the logs: Great Hammer swings 5 decisions apart, Katana 4, Daggers 2, Polearm 8.
assert.deepEqual([W.GREAT_HAMMER, W.KATANA, W.DAGGERS, W.POLEARM].map(id => cyc(id) + 1), [5, 4, 2, 8], "swing spacing in decisions");
assert.equal(P.ticksLeft(1, 400), 0, "ready");
assert.equal(P.ticksLeft(0, 400), 4, "just swung");
assert.equal(P.ticksLeft(0.5, 400), 2, "half reloaded: ceil(0.5 x 400 / 111)");
assert.equal(P.ticksLeft(Number.NaN, 400), 1, "unknown reload: one tick, never 0");
assert.equal(P.cycleTicks(0), 1, "unknown speed: one tick");
console.log("PASS: planner tick model (GH 5, Katana 4, Daggers 2, Polearm 8 decisions per swing)");

// Scenario A: Tank stays safe. 500 HP trap, diamond Hammer: two Tank hits, 5 updates apart.
let r = plan({ hp: 500, main: GH_DIAMOND, tankNow: true, tankFrom: 1 });
assert.deepEqual(r, { ticks: 5, first: SWING_MAIN, tank: true, chips: 0 }, "A: Tank now, Tank at +5");
// The planner wears Tank whenever it may; AutoBreaker.tankSavesTime then keeps Soldier unless Tank is strictly
// sooner. 80 HP: a forced Soldier swing breaks at 0 too, so the hit goes out with Soldier.
const soldierNow = { force: SWING_MAIN, forceTank: false }, tankNowSwing = { force: SWING_MAIN, forceTank: true };
assert.equal(plan({ hp: 80, main: GH_DIAMOND, tankNow: true, tankFrom: 1, ...soldierNow }).ticks,
    plan({ hp: 80, main: GH_DIAMOND, tankNow: true, tankFrom: 1, ...tankNowSwing }).ticks, "A: 80 HP: Tank saves nothing");
assert.ok(plan({ hp: 500, main: GH_DIAMOND, tankNow: true, tankFrom: 1, ...soldierNow }).ticks >
    plan({ hp: 500, main: GH_DIAMOND, tankNow: true, tankFrom: 1, ...tankNowSwing }).ticks, "A: 500 HP: Tank saves a cycle");
console.log("PASS: scenario A (Tank safe): 500 HP in 2 Tank hits; Tank only on a hit where it saves time");

// Scenario B: Soldier forced and no verified Tank window. Never wait with the Hammer ready.
r = plan({ hp: 500, main: GH_DIAMOND, tankNow: false, tankFrom: NEVER });
assert.deepEqual(r, { ticks: 25, first: SWING_MAIN, tank: false, chips: 0 }, "B: 6 Soldier hits, the first one now");
console.log("PASS: scenario B (Soldier forced): hit now, 6 Soldier hits by +25, no hold-off");

// Scenario C: Soldier now, Tank verified from the next tick (the anti pre-hit 1-tick wait).
// Wait only when it breaks sooner: 500 HP: wait -> Tank +1, +6 = 6; Soldier now -> 88.5, Tank +5, +10 = 10.
r = plan({ hp: 500, main: GH_DIAMOND, tankNow: false, tankFrom: 1 });
assert.deepEqual(r, { ticks: 6, first: HOLD_MAIN, tank: false, chips: 0 }, "C: 1-tick wait for Tank wins at 500 HP");
r = plan({ hp: 290, main: GH_DIAMOND, tankNow: false, tankFrom: 1 });
assert.deepEqual(r, { ticks: 1, first: HOLD_MAIN, tank: false, chips: 0 }, "C: one Tank hit at +1 beats two Soldier hits");
r = plan({ hp: 88, main: GH_DIAMOND, tankNow: false, tankFrom: 1 });
assert.deepEqual(r, { ticks: 0, first: SWING_MAIN, tank: false, chips: 0 }, "C: a Soldier hit that breaks now is never delayed");
// The same 500 HP with no verified Tank later: no wait (scenario B again).
assert.equal(plan({ hp: 500, main: GH_DIAMOND, tankNow: false, tankFrom: NEVER }).first, SWING_MAIN, "C without a verified window = B");
console.log("PASS: scenario C (Tank verified later): wait only when it breaks sooner");

// Forced first action (AutoBreaker.tankSavesTime): Tank on this swing saves a whole Hammer cycle at 500 HP.
assert.equal(plan({ hp: 500, main: GH_DIAMOND, tankNow: false, tankFrom: 1, force: SWING_MAIN, forceTank: true }).ticks, 5);
assert.equal(plan({ hp: 500, main: GH_DIAMOND, tankNow: false, tankFrom: 1, force: SWING_MAIN, forceTank: false }).ticks, 10);
console.log("PASS: forced swing: Tank 5 vs Soldier 10");

// Katana under forced Soldier: 40 damage cannot save a Hammer hit, and the switch costs the Hammer a tick.
r = plan({ hp: 500, main: GH_DIAMOND, chip: [47.2, 155.76], tankNow: false, tankFrom: NEVER });
assert.deepEqual(r, { ticks: 25, first: SWING_MAIN, tank: false, chips: 0 }, "Soldier: no useless Katana chip");
// Katana with Tank (stone Hammer): 247.5 + 132 + 132 breaks at +5 instead of +10.
r = plan({ hp: 500, main: GH_STONE, chip: KATANA, tankNow: true, tankFrom: 1 });
assert.deepEqual(r, { ticks: 5, first: SWING_MAIN, tank: true, chips: 2 }, "Tank: Katana chip right after the Hammer");
// Daggers (2-decision cycle) the same way.
r = plan({ hp: 500, main: GH_STONE, chip: DAGGERS, chipId: W.DAGGERS, tankNow: true, tankFrom: 1 });
assert.deepEqual(r, { ticks: 6, first: SWING_MAIN, tank: true, chips: 1 }, "Tank: Daggers chip right after the Hammer");
// Reload a chip only when it can finish sooner.
r = plan({ hp: 500, main: GH_STONE, chip: KATANA, chipLeft: 2, tankNow: true, tankFrom: 1 });
assert.deepEqual(r, { ticks: 8, first: SWING_MAIN, tank: true, chips: 1 }, "Katana finishes after two Hammer hits");
// Finish with the chip weapon while the Hammer reloads (Katana 40 on 30 HP, Daggers 20 on 15 HP).
r = plan({ hp: 30, main: GH_STONE, mainLeft: 3, chip: KATANA, tankNow: false, tankFrom: NEVER });
assert.deepEqual(r, { ticks: 0, first: SWING_CHIP, tank: false, chips: 1 }, "Katana finishes now");
r = plan({ hp: 15, main: GH_STONE, mainLeft: 3, chip: DAGGERS, chipId: W.DAGGERS, tankNow: false, tankFrom: NEVER });
assert.deepEqual(r, { ticks: 0, first: SWING_CHIP, tank: false, chips: 1 }, "Daggers finish now");
console.log("PASS: chip weapons: Katana / Daggers only when they break sooner; never under Soldier at 500 HP; they finish a weak trap");

// Two targets: 400 HP spike, then the 500 HP trap. The Katana chip goes where it saves a Hammer hit (the trap).
// Spike: Tank +0, +5. Trap: Hammer +10, Katana +11 and +15.
r = plan({ hp: 400, hp2: 500, main: GH_STONE, chip: KATANA, tankNow: true, tankFrom: 1 });
assert.deepEqual(r, { ticks: 15, first: SWING_MAIN, tank: true, chips: 2 }, "spike then trap: plan to the escape");
assert.equal(plan({ hp: 400, hp2: 500, main: GH_STONE, tankNow: true, tankFrom: 1 }).ticks, 20, "no chip: +20");
console.log("PASS: spike then trap planned to the escape (15 with the chip on the trap, 20 without)");

// Bounds and bad input.
r = plan({ hp: 1e6, main: GH_STONE, tankNow: true, tankFrom: 1 });
assert.deepEqual(r, { ticks: NEVER, first: SWING_MAIN, tank: true, chips: 0 }, "past the horizon: swing when ready");
assert.equal(plan({ hp: 1e6, main: GH_STONE, mainLeft: 2, tankNow: true, tankFrom: 1 }).first, HOLD_MAIN, "past the horizon: reload");
assert.deepEqual(plan({ hp: 500, main: [0, 0], tankNow: true, tankFrom: 1 }), { ticks: NEVER, first: HOLD_MAIN, tank: false, chips: 0 }, "no damage");
assert.equal(plan({ hp: 0, main: GH_STONE, tankNow: true, tankFrom: 1 }).ticks, 0, "already broken");
assert.equal(plan({ hp: Number.NaN, main: GH_STONE, tankNow: true, tankFrom: 1 }).first, HOLD_MAIN, "NaN health: no swing on garbage");
console.log("PASS: planner bounds (horizon, zero damage, NaN)");

// Cost: plan() reuses typed arrays; time it and count garbage collections in the steady state.
{
    const worst = { hp: 600, hp2: 500, main: GH_STONE, chip: DAGGERS, chipId: W.DAGGERS, tankNow: false, tankFrom: 1 };
    for (let i = 0; i < 20000; i++) plan(worst);
    let gcs = 0;
    const obs = new PerformanceObserver(list => { gcs += list.getEntries().length; });
    obs.observe({ entryTypes: ["gc"] });
    const N = 100000, t0 = performance.now();
    for (let i = 0; i < N; i++) P.plan();
    const us = (performance.now() - t0) * 1000 / N;
    await new Promise(res => setTimeout(res, 50));
    obs.disconnect();
    console.log(`INFO: BreakPlanner.plan() on a 600 HP spike + 500 HP trap with Daggers: ${us.toFixed(2)} µs per call, ${gcs} GCs in ${N} calls`);
    assert.ok(us < 100, `plan() ${us} µs, target < 100 µs`);
}

// ---------------------------------------------------------------- 2. DefenseSystem Tank Gear risk
const player = {
    sid: 1, health: 100, real_position: { x: 1000, y: 1000 }, next_position: { x: 1000, y: 1000 },
    trap: { sid: 9 }, wasTrapped: true, projDamages: [], hadProjDamages: false,
    weaponData: { primary: W.POLEARM, secondary: W.GREAT_HAMMER }
};
provide("Client", { player, isFriendly: () => false });
provide("AutoBreaker", { allSpikesBuffer: [] });
let fetched;
provide("PlayerCombatManager", { fetch: (e, group) => fetched[group] });
load("core/mod/defense/utils/HealerUtils");
const DefenseUtils = load("core/mod/defense/utils/DefenseUtils");
const D = load("core/mod/defense/DefenseSystem");
for (const [hp, total, extra, allowed] of [
    [100, 25, 74, true], [100, 25, 75, false], [100, 25, 76, false],
    [100, 100, -1, false], [100, NaN, 0, false], [Infinity, 5, 0, false], [0, 0, 0, false]
]) {
    player.health = hp;
    D.state.totalDamage = total;
    D.state.tankExtra = extra;
    assert.equal(D.isTankSafe(), allowed, [hp, total, extra].join("/"));
}
player.health = 100;
D.state.totalDamage = D.state.tankExtra = 0;
const DIAMOND = 1.18, polearmDmg = items.weapons[W.POLEARM].dmg * DIAMOND;

function enemyAt(dist, fields = {}) {
    const enemy = {
        sid: 7, skinIndex: 0, tailIndex: 0, real_position: { x: 1000 + dist, y: 1000 }, next_position: { x: 1000 + dist, y: 1000 },
        weaponData: { primary: W.POLEARM, primaryVariant: 2, secondary: -1, secondaryVariant: 0, lastPrimaryTickHit: 0, lastSecondaryTickHit: 0, lastTurretTickHit: 0 },
        placePotential: { onMeBufferIndex: 0 },
        profilingData: { preHitAttacks: 0, latePreHitAttacks: 0, randomHitAttacks: 0, checkLateHit: false },
        getLastReload: () => 1, ...fields
    };
    return enemy;
}
function scan(enemy, { turretReady = false, inFlight = 0, health = 100, patternRec = false, spikes = 0, reload = 1 } = {}) {
    fetched = [
        { id: W.POLEARM, dmg: polearmDmg, reload, reloadSpeed: 700, variant: 2, recentlyHit: false, totalKnock: 0 },
        { id: -1, dmg: 0, reload: 0, reloadSpeed: 0, variant: 0, recentlyHit: false, totalKnock: 0 },
        { id: 53, dmg: 25, reload: turretReady ? 1 : 0, reloadSpeed: config.TURRET_GEAR_RELOAD, variant: 0, recentlyHit: false, totalKnock: 0 }
    ];
    player.health = health;
    player.projDamages = inFlight ? [{ dmg: inFlight }] : [];
    imports.AutoBreaker.default.allSpikesBuffer.length = spikes;
    D.clearDamage();
    D.state.totalDamage = inFlight; // considerProjectiles counts a shot in flight; processEnemy never re-counts it
    D.processEnemy(enemy, false, undefined, [], false, 0, patternRec);
    return { counted: D.state.totalDamage, risk: D.tankRisk(), safe: D.isTankSafe() };
}
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);

// Reach: 142 range + 63 hitbox = 205 px; one enemy step at the Polearm speed adds about 27 px while we are trapped.
assert.equal(DefenseUtils.isInRange(player, enemyAt(220), fetched?.[0] ?? { id: W.POLEARM }), false, "220 px: out of plain Polearm reach");
assert.equal(DefenseUtils.isInTankReach(player, enemyAt(220), { id: W.POLEARM }), true, "220 px: inside one-step Tank reach");
assert.equal(DefenseUtils.isInTankReach(player, enemyAt(240), { id: W.POLEARM }), false, "240 px: out of Tank reach");

// Logged death (ticks 6685, 6907, 7111, 7389): Turret shot in flight (25) and a Bull Polearm (79.65) from 206-232 px.
let s = scan(enemyAt(220), { inFlight: 25 });
close(s.risk, 25 + polearmDmg * 1.5, "shot in flight + Bull Polearm (extended reach while a shot is in flight)");
assert.equal(s.safe, false, "104.65 on 100 HP: no Tank Gear");
// The same enemy before the shot spawned (no projDamages yet): the healer still counts only what is in plain range,
// the Tank check adds the Bull Polearm on top of the shot the defense counted.
s = scan(enemyAt(220), { inFlight: 25, patternRec: false });
player.projDamages = [];
D.clearDamage(); D.state.totalDamage = 25;
D.processEnemy(enemyAt(220), false, undefined, [], false, 0, false);
close(D.state.totalDamage, 25, "healer: Polearm out of plain range is not counted");
close(D.tankRisk(), 25 + polearmDmg * 1.5, "Tank risk: Bull Polearm counted on top");
assert.equal(D.isTankSafe(), false, "no Tank Gear on 104.65");
// One hat per update: Bull Polearm (79.65) or Turret + Polearm (78.1), never both. Safe on 100 HP.
s = scan(enemyAt(220), { turretReady: true });
close(s.counted, 25, "healer counts the Turret");
close(s.risk, Math.max(polearmDmg * 1.5, polearmDmg + 25), "no double count of Turret and Bull");
assert.equal(s.safe, true, "79.65 on 100 HP: Tank Gear allowed");
// Out of Tank reach: only the shot.
s = scan(enemyAt(240), { inFlight: 25 });
assert.ok(s.risk === 25 && s.safe, "240 px: only the shot in flight");
// Enemy Polearm still reloading (it swung last tick): it cannot hit next update.
s = scan(enemyAt(220), { inFlight: 25, reload: 0.1 });
assert.ok(s.risk === 25 && s.safe, "reloading Polearm adds nothing");
// Pattern recognition may ignore a pre-hitter for the healer, but the Tank check keeps its worst case.
s = scan(enemyAt(150, { profilingData: { preHitAttacks: 2, latePreHitAttacks: 0, randomHitAttacks: 0, checkLateHit: false } }),
    { patternRec: true, spikes: 1, health: 70 });
assert.equal(s.counted, 0, "pattern recognition still ignores the pre-hitter for the healer");
close(s.risk, polearmDmg * 1.5, "Tank risk keeps the ignored enemy");
assert.equal(s.safe, false, "79.65 on 70 HP: no Tank Gear");
// Several enemies: one Bull Polearm in Tank reach is safe on 100 HP, two in the same update are not (full weight
// each; the healer's "has not attacked yet" weight does not apply to the Tank check).
s = scan(enemyAt(220));
assert.equal(s.safe, true, "one Bull Polearm (79.65): Tank Gear allowed");
D.processEnemy(enemyAt(220, { sid: 8, real_position: { x: 1000, y: 1220 }, next_position: { x: 1000, y: 1220 } }), false, undefined, [], true, 0, false);
close(D.tankRisk(), 2 * polearmDmg * 1.5, "two Bull Polearms");
assert.equal(D.isTankSafe(), false, "159.3 on 100 HP: no Tank Gear");
// A spike placed on us while trapped (35 contact damage): the healer may skip it (the random shame check),
// the Tank check never does, and it is never counted twice.
player.shameCount = 5;
s = scan(enemyAt(220));
D.handleSpikePlacement(false, 0, 35, true, false);
close(D.state.totalDamage, 0, "healer skipped the spike at 5 shame");
close(D.tankRisk(), polearmDmg * 1.5 + 35, "Tank risk: Bull Polearm + spike");
assert.equal(D.isTankSafe(), false, "114.65 on 100 HP: no Tank Gear");
player.shameCount = 0;
s = scan(enemyAt(240));
D.handleSpikePlacement(false, 0, 35, true, false);
close(D.state.totalDamage, 35, "healer counts the spike at 0 shame");
close(D.tankRisk(), 35, "counted once");
console.log("PASS: Tank Gear risk: logged 104.65 death case unsafe, no double count, pattern rec cannot hide a lethal hit, several enemies and a spike on us add up");

// ---------------------------------------------------------------- 3. SimulationProjectile spawn segment
const SimulationProjectile = load("constants/SimulationProjectile");
{
    const turretShot = items.projectiles.findIndex(p => p && p.dmg === 25);
    const proj = new SimulationProjectile(1, turretShot, 0, 0, 0, 1.5, 700, 1, 7);
    proj.skipSpawnSegment();
    close(proj.x, 1.5 * config.SERVER_UPDATE_SPEED, "spawn update covers speed x 111 ms");
    close(proj.range, 700 - 1.5 * config.SERVER_UPDATE_SPEED, "range spent");
    const short = new SimulationProjectile(2, turretShot, 0, 0, 0, 1.5, 100, 1, 7);
    short.skipSpawnSegment();
    assert.ok(!short.active && short.x === 100, "a shot shorter than one update ends at its range");
    const x = short.x;
    short.skipSpawnSegment();
    proj.skipSpawnSegment(Number.NaN);
    assert.ok(short.x === x && Math.abs(proj.x - 1.5 * config.SERVER_UPDATE_SPEED) < 1e-6, "inactive shot / bad dt: no move");
    console.log("PASS: projectile spawn segment matches the server's first update");
}

console.log("PASS: break planner unit tests");
