// Unit test for ComboTelemetry bookkeeping (listen-only combo telemetry behind !combo).
// Loads the real module with small mocks for the game clock, ping and player.
import { transformSync } from "esbuild";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const stub = () => new Proxy(function () { }, {
    get: (t, k) => k === "__esModule" ? false : (k in t ? t[k] : (t[k] = stub())),
    apply: () => undefined,
    construct: () => ({})
});

function loadTs(relPath, mocks) {
    const src = readFileSync("mod-source/src/" + relPath + ".ts", "utf8");
    const js = transformSync(src, { loader: "ts", format: "cjs" }).code;
    const mod = { exports: {} };
    new Function("module", "exports", "require", js)(mod, mod.exports, k => (k in mocks ? mocks[k] : stub()));
    return mod.exports;
}

const items = loadTs("utils/constants/items", {});
const store = loadTs("utils/constants/store", {});
const { STORE_HAT_MAP } = store;
const ModManager = { tick: 0, serverTick: 0, enemyData: { nearest: { sid: 5, skinIndex: 0 } } };
const PingTracker = { ping: 60, getSmoothedPing() { return this.ping; } };
const ScriptConfig = { __esModule: true, default: { SERVER_UPDATE_SPEED: 111, WEAPON_VARIANTS: [{ val: 1 }, { val: 1.1 }, { val: 1.18 }, { val: 1.18 }] } };
const Client = { __esModule: true, default: { player: { weaponData: { primaryVariant: 0, secondaryVariant: 0 } } } };

const T = loadTs("core/utils/ComboTelemetry", {
    "@constants/items": items,
    "@constants/store": store,
    "@core/Client": Client,
    "@core/mod/utils/PingTracker": { __esModule: true, default: PingTracker },
    "@core/ModManager": { __esModule: true, default: ModManager },
    "@utils/config/ScriptConfig": ScriptConfig
}).default;

const POLEARM = 5, GREAT_HAMMER = 10;
const action = (hat, wpnId, reason, extra = {}) => ({ skinData: [hat, false], wpnId, reason, noAttack: undefined, dontUse: false, ...extra });
const at = t => { ModManager.tick = t; ModManager.serverTick = t; };
const bullPolearm = items.default.weapons[POLEARM].dmg * 1.5;
const hammer = items.default.weapons[GREAT_HAMMER].dmg;

// 1. Off by default; toggle on, then off returns a summary
{
    assert.equal(T.enabled, false, "off by default");
    assert.equal(T.toggle(), null, "first toggle turns it on");
    assert.equal(T.enabled, true);
}

// 2. Normal insta: Bull + polearm, then Turret + hammer, target dies -> kill, expected damage summed
{
    const seq = [action(STORE_HAT_MAP.BULL_HELMET, POLEARM, "autoInstaKill"), action(STORE_HAT_MAP.TURRET_GEAR, GREAT_HAMMER, "autoInstaKill")];
    at(10);
    T.onQueueStart(seq);
    T.onStep(seq[0]);
    T.onEquip(STORE_HAT_MAP.BULL_HELMET, false);
    T.onResolve(true);
    at(11);
    T.onEcho(false, STORE_HAT_MAP.BULL_HELMET);   // echo one tick later (60 ms ping)
    T.onDamage(5, bullPolearm, 100 - bullPolearm);
    T.onStep(seq[1]);
    T.onEquip(STORE_HAT_MAP.TURRET_GEAR, false);
    T.onResolve(true);
    at(12);
    T.onEcho(false, STORE_HAT_MAP.TURRET_GEAR);
    T.onDamage(5, 25 + hammer, 0);
    T.onDamage(7, 50, 10);                         // another player: ignored
    for (let t = 13; t <= 16; t++) { at(t); T.onResolve(false); }
    const last = T.log[T.log.length - 1];
    assert.equal(last.outcome, "kill");
    assert.equal(last.attempt.steps.length, 2);
    assert.equal(last.attempt.damage, bullPolearm + 25 + hammer, "only the target's damage counts");
    assert.equal(last.attempt.steps[0].expected + last.attempt.steps[1].expected, bullPolearm + 25 + hammer);
    assert.equal(last.attempt.steps[0].hitTick, 10);
    assert.equal(last.attempt.steps[0].echoServerTick, 11);
    assert.equal(last.attempt.hatPackets, 2);
    assert.ok(!T.echoAfterHit(last.attempt, last.attempt.steps[0]), "echo with the damage is not late");
}

// 3. Deferral: hit held once for gear, then sent; the deferral is counted on the same step
{
    const seq = [action(STORE_HAT_MAP.BULL_HELMET, POLEARM, "spikeTick"), action(-1, 0, "spikeTick", { dontUse: true })];
    at(20);
    T.onQueueStart(seq);
    T.onStep(seq[0]);
    T.onDefer();
    T.onResolve(false);
    at(21);
    T.onStep(seq[0]);
    T.onEquip(STORE_HAT_MAP.BULL_HELMET, false);
    T.onResolve(true);
    for (let t = 22; t <= 25; t++) { at(t); T.onResolve(false); }
    const last = T.log[T.log.length - 1];
    assert.equal(last.attempt.reason, "spikeTick");
    assert.equal(last.attempt.steps.length, 1, "a deferred step is not a new step");
    assert.equal(last.attempt.steps[0].deferrals, 1);
    assert.equal(last.attempt.steps[0].hitTick, 21);
    assert.equal(last.outcome, "damage short", "no damage seen");
}

// 4. Cancel mid-sequence is labelled; a stop after the last step is not a cancel
{
    const seq = [action(STORE_HAT_MAP.TURRET_GEAR, POLEARM, "oneTick", { noAttack: true }), action(STORE_HAT_MAP.BULL_HELMET, POLEARM, "oneTick")];
    at(30);
    T.onQueueStart(seq);
    T.onStep(seq[0]);
    T.onResolve(false);
    at(31);
    T.onCancel("oneTickTurretEarly");
    for (let t = 32; t <= 35; t++) { at(t); T.onResolve(false); }
    let last = T.log[T.log.length - 1];
    assert.equal(last.outcome, "cancelled");
    assert.equal(last.attempt.cancel, "oneTickTurretEarly");

    const bull = action(STORE_HAT_MAP.BULL_HELMET, POLEARM, "autoBullHit");
    at(40);
    T.onStep(bull);
    T.onResolve(true);
    at(41);
    T.onCancel("stopAttackAction");
    assert.equal(T.log[T.log.length - 1].attempt.reason, "oneTick", "bull attempt still open");
    for (let t = 42; t <= 45; t++) { at(t); T.onResolve(false); }
    last = T.log[T.log.length - 1];
    assert.equal(last.attempt.reason, "autoBullHit");
    assert.equal(last.attempt.cancel, "", "stop after the only step is cleanup");
}

// 5. Bullspam reuses one action object: each swing is its own attempt; damage goes to the older open window
{
    const bull = action(STORE_HAT_MAP.BULL_HELMET, POLEARM, "autoBullHit");
    const before = T.log.length;
    at(50); T.onStep(bull); T.onResolve(true);
    at(51); T.onResolve(false);
    at(52); T.onStep(bull); T.onResolve(true);   // second swing while the first window is open
    at(52); T.onDamage(5, bullPolearm, 50);       // belongs to the first swing
    for (let t = 53; t <= 60; t++) { at(t); T.onResolve(false); }
    const swings = T.log.slice(before);
    assert.equal(swings.length, 2, "two swings, two attempts");
    assert.equal(swings[0].attempt.damage, bullPolearm);
    assert.equal(swings[1].attempt.damage, 0);
}

// 6. H2: the hat echo arrives in a later update than the hit's damage
{
    const seq = [action(STORE_HAT_MAP.BULL_HELMET, POLEARM, "pAB"), action(-1, 0, "pAB", { dontUse: true })];
    PingTracker.ping = 220;
    at(70); T.onQueueStart(seq); T.onStep(seq[0]); T.onEquip(STORE_HAT_MAP.BULL_HELMET, false); T.onResolve(true);
    at(72); T.onDamage(5, 45, 55); T.onResolve(false);
    at(73); T.onEcho(false, STORE_HAT_MAP.BULL_HELMET); T.onResolve(false);
    for (let t = 74; t <= 80; t++) { at(t); T.onResolve(false); }
    const last = T.log[T.log.length - 1];
    assert.ok(T.echoAfterHit(last.attempt, last.attempt.steps[0]), "echo after damage is flagged");
    PingTracker.ping = 60;
}

// 7. Summary per reason, then off
{
    const lines = T.toggle();
    assert.equal(T.enabled, false);
    assert.ok(lines[0].startsWith("Combo telemetry:"));
    const line = r => lines.find(l => l.startsWith(r + ":"));
    assert.match(line("autoInstaKill"), /1 tries, 1 kills \(100%\)/);
    assert.match(line("spikeTick"), /defer 1\.0\/step/);
    assert.match(line("oneTick"), /cancel 1.*oneTickTurretEarly x1/);
    assert.match(line("pAB"), /hat echo after hit 100%/);
    assert.match(line("autoBullHit"), /3 tries/);
}

console.log("PASS combo telemetry: toggle, steps, deferrals, cancels, damage windows, H2 flag, summary");

// Keep only 200 details but report every attempt in the session.
T.toggle();
for (let i = 0; i < 251; i++) {
    at(500 + i);
    const hit = action(STORE_HAT_MAP.BULL_HELMET, POLEARM, "longRun");
    T.onQueueStart([hit]);
    T.onStep(hit);
    T.onResolve(true);
    T.finish();
}
assert.equal(T.log.length, 200);
assert.match(T.toggle()[0], /251 attempts/);
console.log("PASS 251 attempts with 200 retained records");
