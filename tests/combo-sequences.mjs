// Offline combo-sequence harness (baseline numbers, no fixes).
// Drives the real queues of OneTicker, AutoInstakiller (normal + reverse), AppleInstakiller and SpikeTicker
// through the real AttackManager, CombatController, HatSystem and ComboTelemetry, against a fake socket that
// records outgoing packets and a fake server that applies them (and echoes hats) after the ping delay.
// The modules' decision logic (canExecute / simulation) is NOT run: each combo is triggered the way the
// module itself fills and submits its queue (commit/execute). Checks packet ordering, equipment, retries and queue selection.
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
// Late-bound default export, for the HatSystem <-> AttackManager <-> CombatController cycle.
const refs = {};
const lazy = name => ({ __esModule: true, get default() { return refs[name]; } });

// ---------- constants (real) ----------
const items = loadTs("utils/constants/items", {});
const store = loadTs("utils/constants/store", {});
const { STORE_HAT_MAP: HAT, STORE_ACCESSORY_MAP: ACC } = store;
const { WEAPON_ID_MAP: W } = items;
const STORE = "c", SELECT = "z", GATHER = "K";

// ---------- game state mocks ----------
const ScriptConfig = { __esModule: true, default: { SERVER_UPDATE_SPEED: 111, MAP_SIZE: 14400, SNOW_BIOME_TOP: 2400, TURRET_GEAR_RELOAD: 2500, WEAPON_VARIANTS: [{ val: 1 }, { val: 1.1 }, { val: 1.18 }, { val: 1.18 }] } };
const PingTracker = { ping: 60, getSmoothedPing() { return this.ping; } };
const Menu = { values: { defensiveHatSwitching: true, speedNearEnemy: true, dynamicOneTick: true, selectBestWeapon: true }, getValue(k) { return this.values[k]; } };
const sent = [];
const ModManager = {
    SAFE_MODE_THRESHOLD: 50,
    tick: 0, serverTick: 0, activityList: [],
    enemyData: { nearest: null, nearby: [], all: [], rangedInstaThreats: 0, angle: 0 },
    brainState: { hatUsed: -1, accUsed: -1, totalDamage: 0, sources: [] }
};
// The real outgoing filter (PacketManager) drops duplicate weapon selects before they reach the wire.
let packetFilter = null;
const Client = {
    weaponIndex: W.GREAT_HAMMER, player: null,
    socket: { sendMsg: (...args) => { if (!packetFilter || packetFilter.manage(args[0], args.slice(1))) sent.push({ tick: ModManager.tick, args }); } }
};
const DefenseSystem = { skinIndex: -1, state: { totalDamage: 0, spikeThreats: 0, sources: [] }, canPlaceOnMe: false, bullDamageIncluded: false, includeBullDamage() { } };
const TickArbiter = loadTs("core/utils/TickArbiter", {});
const PacketMap = { __esModule: true, default: { CLIENT_TO_SERVER: { STORE, SELECT_TO_BUILD: SELECT, AUTO_GATHER: GATHER, SEND_HIT: "F" } } };
const PacketTracker = { budget: 1, request() { return this.budget; }, free() { } };
const withinDist = { __esModule: true, default: (a, b, d) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= d * d };
const getDistSq = { __esModule: true, default: (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 };
const def = v => ({ __esModule: true, default: v });

// ---------- real modules ----------
const Telemetry = loadTs("core/utils/ComboTelemetry", {
    "@constants/items": items, "@constants/store": store, "@core/Client": def(Client),
    "@core/mod/utils/PingTracker": def(PingTracker), "@core/ModManager": def(ModManager), "@utils/config/ScriptConfig": ScriptConfig
}).default;
const AttackQueuePool = loadTs("core/mod/combat/core/AttackQueuePool", {});
const CombatUtils = loadTs("core/mod/combat/utils/CombatUtils", { "@constants/items": items, "@constants/store": store, "@core/Client": def(Client), "@core/ModManager": def(ModManager) });
const ModModule = loadTs("core/mod/utils/ModModule", {});
const CombatModule = loadTs("core/mod/combat/utils/CombatModule", { "@core/mod/utils/ModModule": ModModule });

const common = {
    "@constants/items": items, "@constants/store": store, "@core/Client": def(Client), "@core/ModManager": def(ModManager),
    "@menu/Menu": { __esModule: true, default: Menu, ChatLog: class { } }, "@utils/config/ScriptConfig": ScriptConfig,
    "@core/mod/defense/DefenseSystem": def(DefenseSystem), "@core/utils/TickArbiter": TickArbiter, "@root/utils/socket/PacketMap": PacketMap,
    "@core/utils/PacketTracker": def(PacketTracker), "@core/mod/utils/PingTracker": def(PingTracker), "@core/utils/ComboTelemetry": def(Telemetry),
    "@core/mod/combat/core/AttackQueuePool": AttackQueuePool, "@core/mod/combat/utils/CombatUtils": CombatUtils, "@combat-utils/CombatUtils": CombatUtils,
    "@core/mod/combat/utils/CombatModule": CombatModule, "@combat-utils/CombatModule": CombatModule,
    "@utils/geometry/withinDist": withinDist, "@utils/geometry/getDistSq": getDistSq,
    "@core/mod/defense/defense-modules/HatSystem": lazy("HatSystem"), "@core/mod/combat/core/AttackManager": lazy("AttackManager"),
    "@core/mod/combat/core/CombatController": lazy("CombatController"),
    "@core/mod/defense/defense-modules/MovementManager": def({ getMoveDir: () => null }),
    "@core/mod/defense/modules/AutoBreaker": def({ main: () => false, allSpikesBuffer: [], isTankSafeNow: () => true }),
    "@core/mod/defense/modules/ObjectBreaker": def({ main: () => false, gameObjectQueue: [], isObjectBreaking: false }),
    "@placing/modules/AutoGrinder": def({ main: () => false }),
    "@ui/Hook": { Input: { keys: {} } },
    "@constants/Ai": { ais: { all: [] } },
    "@core/mod/combat/core/PlacementSystem": def({ blockTrapPlacement() { }, AutoPlacer: { potentialPreplacements: { tick: -1 } } })
};

// AttackManager's other modules are inert; one slot submits the combo under test on its run().
let inject = null;
let injectTries = 0;
let runTick = -1;
let schedule = null;
class FakeModule {
    tapMode = false;
    consider = false;
    init() { }
    update() { }
    // Re-runs each tick until the combo submits its queue, like a module whose conditions still hold.
    run() {
        if (runTick === ModManager.tick) return;
        runTick = ModManager.tick;
        schedule?.get(ModManager.tick)?.();
        if (!inject) return;
        const queue = refs.AttackManager.attackQueue;
        const before = queue.length;
        inject();
        if (queue.length > before || ++injectTries >= 4) inject = null;
    }
    getMoveHat() { return HAT.IGNORE; }
}
const fakeModules = {};
for (const n of ["AntiBuller", "AppleInstakiller", "AutoAttacker", "AutoInstakiller", "AutoMeleeSyncer", "AutoPushStriker", "BarbarianKnockbacker",
    "OneTicker", "ProjectileSyncer", "ShameGrinder", "SpikeTicker", "TurretAPAssister", "TurretGearKnockbacker", "VelocityAttacker"])
    fakeModules["@combat-modules/" + n] = def(FakeModule);
fakeModules["@core/mod/defense/modules/DefensiveKnockbacker"] = def(FakeModule);

refs.HatSystem = loadTs("core/mod/defense/defense-modules/HatSystem", common).default;
refs.AttackManager = loadTs("core/mod/combat/core/AttackManager", { ...common, ...fakeModules }).default;
refs.CombatController = loadTs("core/mod/combat/core/CombatController", common).default;
const { HatSystem, AttackManager, CombatController } = refs;
const PacketManager = loadTs("core/utils/PacketManager", { ...common, "@core/utils/TickProfiler": def({}) }).default;
packetFilter = new PacketManager();

const OneTicker = loadTs("core/mod/combat/modules/OneTicker", common).default;
const AutoInstakiller = loadTs("core/mod/combat/modules/AutoInstakiller", common).default;
const AppleInstakiller = loadTs("core/mod/combat/modules/AppleInstakiller", common).default;
const SpikeTicker = loadTs("core/mod/combat/modules/SpikeTicker", common).default;

// ---------- players ----------
const player = {
    sid: 1, visible: true, clowned: false, trap: null, shameCount: 0, health: 100, turretThreats: 0, bullTick: 0,
    skins: { 0: true, [HAT.SOLDIER_HELMET]: true, [HAT.BULL_HELMET]: true, [HAT.TURRET_GEAR]: true, [HAT.TANK_GEAR]: true, [HAT.EMP_HELMET]: true },
    tails: { 0: true, [ACC.MONKEY_TAIL]: true, [ACC.SHADOW_WINGS]: true },
    skinIndex: HAT.SOLDIER_HELMET, tailIndex: ACC.MONKEY_TAIL,
    weapons: [W.POLEARM, W.GREAT_HAMMER], reloads: { [W.POLEARM]: 1, [W.GREAT_HAMMER]: 1 }, getReload: () => 1,
    weaponIndex: W.GREAT_HAMMER, buildIndex: -1,
    weaponData: { primary: W.POLEARM, secondary: W.GREAT_HAMMER, primaryVariant: 2, secondaryVariant: 0 },
    real_position: { x: 5000, y: 5000 }, next_position: { x: 5000, y: 5000 }
};
const enemy = {
    sid: 5, health: 100, skinIndex: 0, trap: null, damages: [],
    real_position: { x: 5100, y: 5000 }, next_position: { x: 5100, y: 5000 },
    weaponData: { primary: W.POLEARM }, getReload: () => 0, getReloadSpeed: () => 1000
};
Client.player = player;
ModManager.enemyData.nearest = enemy;

// ---------- fake server ----------
const server = { hat: 0, tail: 0, weapon: 0, inflight: [], seq: 0, turretHitTick: -1 };
const rttTicks = () => Math.max(1, Math.ceil(PingTracker.ping / 111));
const hitLog = [];
let lastConsumed = 0;

function serverProcess(t) {
    // in send order: a STORE sent in the same client tick as the hit lands first
    for (const p of server.inflight) {
        if (p.done || p.at > t) continue;
        p.done = true;
        if (p.kind === "hit") {
            p.serverHat = server.hat;
            p.serverTail = server.tail;
            hitLog.push(p);
            const w = items.default.weapons[p.wpnId];
            let dmg = (w?.dmg ?? 0) * (ScriptConfig.default.WEAPON_VARIANTS[p.wpnId < 9 ? 2 : 0].val);
            if (server.hat === HAT.BULL_HELMET && p.wpnId < 9) dmg *= 1.5;
            if (server.tail === ACC.MONKEY_TAIL) dmg *= .2;
            p.damage = dmg;
            continue;
        }
        const [type, a, b, c] = p.args;
        if (type === STORE && a === false) {
            if (c) server.tail = b; else server.hat = b;
            if (!c && b === HAT.TURRET_GEAR && server.turretHitTick < 0) server.turretHitTick = t + 1;
        } else if (type === SELECT && b === true) {
            server.weapon = a;
        }
    }
}

function deliver(t) {
    // the client sees the state of server tick t at client tick t
    player.skinIndex = server.hat;
    player.tailIndex = server.tail;
    player.weaponIndex = server.weapon;
    enemy.damages.length = 0; // this update's health drops (CombatController's one-tick turret check reads them)
    for (const h of hitLog) {
        if (h.at === t && h.damage > 0) {
            enemy.health -= h.damage;
            enemy.damages.push(h.damage);
            if (Telemetry.enabled) Telemetry.onDamage(enemy.sid, h.damage, enemy.health);
        }
    }
    // Turret Gear fires once when it is first worn on the server (reload assumed full); at one-tick range
    // (~200 px) its projectile needs one more server tick to land.
    if (server.turretHitTick === t) {
        enemy.health -= 25;
        enemy.damages.push(25);
        if (Telemetry.enabled) Telemetry.onDamage(enemy.sid, 25, enemy.health);
    }
}

// ---------- tick (ModManager order for the combat steps) ----------
const drops = [];
const origStoreEquip = HatSystem.storeEquip;
HatSystem.storeEquip = function (id, isAccessory, allowExtraPacket = false) {
    const before = sent.length;
    const competing = HatSystem.sentHatPacket;
    const worn = isAccessory ? HatSystem.wornTail() : HatSystem.wornHat();
    const owned = id === 0 || (isAccessory ? player.tails : player.skins)[id];
    origStoreEquip.call(HatSystem, id, isAccessory, allowExtraPacket);
    if (sent.length === before && competing && worn !== id && owned)
        drops.push({ tick: ModManager.tick, id, isAccessory, allowExtraPacket });
};

const hitIntents = [];
function resolveAttackState() {
    const st = CombatController.attackState;
    const desired = !CombatController.suppressAttackThisTick && (st.confirm || CombatController.manualAutoGather);
    if (desired !== st.status) {
        CombatController.sendAutoGather();
        st.status = desired;
    }
    const hit = desired && st.confirm;
    if (hit) {
        const action = AttackManager.currentAttackAction;
        const required = action && !action.skinData[1] ? action.skinData[0] : HAT.IGNORE;
        const intent = {
            kind: "hit", tick: ModManager.tick, at: ModManager.tick + rttTicks(), seq: server.seq++,
            reason: action?.reason ?? "plain", required, wpnId: action?.wpnId ?? Client.weaponIndex,
            hatSentBefore: required === HAT.IGNORE || HatSystem.wornHat() === required,
            tailOk: HatSystem.wornTail() !== ACC.MONKEY_TAIL
        };
        hitIntents.push(intent);
        server.inflight.push(intent);
    }
    if (Telemetry.enabled) Telemetry.onResolve(hit);
    st.confirm = false;
}

function clientTick(t) {
    ModManager.tick = ModManager.serverTick = t;
    serverProcess(t);
    deliver(t);
    // packets sent from now on go in flight
    const firstNew = sent.length;
    ModManager.activityList.length = 0;
    TickArbiter.default.resetTick();
    CombatController.beginTick();
    AttackManager.beginTick();
    HatSystem.beginTick();
    AttackManager.main();
    CombatController.main();
    CombatController.reconcileDefense();
    HatSystem.main();
    CombatController.verifyEquipment();
    CombatController.postTick();
    resolveAttackState();
    // queue this tick's packets (the hit intent was queued inside resolve, after the equips: fix order by seq)
    const tickPackets = sent.slice(firstNew).map(p => ({ kind: "pkt", args: p.args, at: t + rttTicks(), seq: 0 }));
    // equips/selects/gather are sent before the hit decision is processed by the server
    const hits = server.inflight.filter(p => p.kind === "hit" && p.tick === t);
    server.inflight = server.inflight.filter(p => !(p.kind === "hit" && p.tick === t));
    server.inflight.push(...tickPackets, ...hits);
    return AttackManager.currentAttackAction !== undefined || AttackManager.hasPendingAttack();
}

// ---------- combos ----------
const oneTicker = new OneTicker(); oneTicker.init();
const insta = new AutoInstakiller(); insta.init();
const apple = new AppleInstakiller(); apple.init();
const spike = new SpikeTicker(); spike.init();

const combos = {
    oneTick: () => oneTicker.commit(0, W.POLEARM, 0, W.POLEARM),
    autoInstaKill: () => {
        const q = insta.normalAttackAction;
        q.sequence[0].reason = q.sequence[1].reason = "autoInstaKill";
        q.sequence[0].wpnId = W.POLEARM; q.sequence[1].wpnId = W.GREAT_HAMMER; q.grade = 0;
        AttackManager.addAttackQueue(q);
    },
    reverseInsta: () => {
        const q = insta.reverseAttackAction;
        q.sequence[0].reason = q.sequence[1].reason = "autoInstaKill";
        q.sequence[0].wpnId = W.GREAT_HAMMER; q.sequence[1].wpnId = W.POLEARM; q.grade = 0;
        AttackManager.addAttackQueue(q);
    },
    appleInsta: () => { AttackManager.placeIntent.appleInstaIntent = true; apple.execute(); },
    spikeTick: () => spike.execute()
};

function resetWorld(startHat, startTail) {
    AttackManager.stopAttackAction();
    CombatController.reset();
    HatSystem.reset();
    server.hat = player.skinIndex = startHat;
    server.tail = player.tailIndex = startTail;
    server.weapon = player.weaponIndex = Client.weaponIndex = W.GREAT_HAMMER;
    server.inflight = [];
    server.turretHitTick = -1;
    enemy.health = 100;
    enemy.trap = null;
    packetFilter.reset();
    sent.length = 0;
    hitLog.length = 0;
    hitIntents.length = 0;
    drops.length = 0;
}

function runCombo(name, ping, budget, startHat = HAT.SOLDIER_HELMET, startTail = ACC.MONKEY_TAIL) {
    PingTracker.ping = ping;
    PacketTracker.budget = budget;
    resetWorld(startHat, startTail);
    if (name === "appleInsta") enemy.trap = { active: true, isGhost: false, sid: 900 };
    let t = 1000;
    for (let i = 0; i < 4; i++) clientTick(t++); // idle warm-up (Soldier + Monkey Tail settle)
    sent.length = 0;
    hitIntents.length = 0;
    drops.length = 0;
    Telemetry.reset();
    Telemetry.enabled = true;
    const start = t;
    inject = combos[name];
    injectTries = 0;
    runTick = -1;
    let lastBusy = start;
    for (let i = 0; i < 14; i++) {
        if (clientTick(t)) lastBusy = t;
        t++;
    }
    Telemetry.finish();
    Telemetry.enabled = false;
    inject = null;

    const inCombo = p => p.tick >= start && p.tick <= lastBusy;
    const count = pred => sent.filter(p => inCombo(p) && pred(p.args)).length;
    const after = sent.filter(p => p.tick > lastBusy && p.tick <= lastBusy + 4 && p.args[0] === STORE).length;
    const comboHits = hitIntents.filter(h => h.reason === (name === "reverseInsta" ? "autoInstaKill" : name));
    const served = hitLog.filter(h => comboHits.includes(h));
    const attempt = Telemetry.log.find(l => l.attempt.reason === comboHits[0]?.reason || l.attempt.reason === name)?.attempt;
    const steps = attempt?.steps ?? [];
    return {
        name, ping, budget,
        ticks: lastBusy - start + 1,
        hat: count(a => a[0] === STORE && a[1] === false && a[3] === false),
        acc: count(a => a[0] === STORE && a[1] === false && a[3] === true),
        wpn: count(a => a[0] === SELECT && a[2] === true),
        atk: count(a => a[0] === GATHER),
        hits: comboHits.length,
        hatSent: comboHits.filter(h => h.hatSentBefore).length,
        serverHat: served.filter(h => h.required === HAT.IGNORE || h.serverHat === h.required).length,
        monkeyAtHit: served.filter(h => h.serverTail === ACC.MONKEY_TAIL).length,
        defer: steps.reduce((s, x) => s + x.deferrals, 0),
        drops: drops.filter(d => d.tick >= start && d.tick <= lastBusy).length,
        dropDetail: drops.filter(d => d.tick >= start && d.tick <= lastBusy).map(d => `t+${d.tick - start} ${d.isAccessory ? "acc" : "hat"} ${d.id}`).join(" "),
        echoLate: steps.filter(s => Telemetry.echoAfterHit(attempt, s)).length,
        cancel: attempt?.cancel || "",
        swapBack: after,
        damage: Math.round((100 - enemy.health) * 10) / 10,
        expected: Math.round(steps.reduce((s, x) => s + x.expected, 0) * 10) / 10,
        stepsRun: steps.length
    };
}

// budget 1: a spare HAT_SWITCH packet is available this tick; budget 0: the packet budget is full
const rows = [];
for (const budget of [1, 0])
    for (const ping of [30, 110, 220])
        for (const name of Object.keys(combos)) rows.push(runCombo(name, ping, budget));

// ---------- table ----------
const cols = [["combo", r => r.name], ["ping", r => r.ping], ["budget", r => r.budget], ["ticks", r => r.ticks], ["hat", r => r.hat], ["acc", r => r.acc],
["wpn", r => r.wpn], ["atk", r => r.atk], ["hits", r => r.hits], ["hatSent%", r => r.hits ? Math.round(r.hatSent / r.hits * 100) : "-"],
["srvHat%", r => r.hits ? Math.round(r.serverHat / r.hits * 100) : "-"], ["monkey@hit", r => r.monkeyAtHit], ["defer", r => r.defer],
["drops", r => r.drops], ["echoLate", r => r.echoLate], ["dmg/exp", r => `${r.damage}/${r.expected}`], ["cancel", r => r.cancel || "-"], ["swapBack", r => r.swapBack]];
const table = [cols.map(c => c[0]), ...rows.map(r => cols.map(c => String(c[1](r))))];
const widths = cols.map((_, i) => Math.max(...table.map(row => row[i].length)));
console.log("Combo sequences baseline (fake server, start: Soldier + Monkey Tail; packets after the real PacketManager filter):");
for (const row of table) console.log("  " + row.map((v, i) => v.padEnd(widths[i])).join("  "));
for (const r of rows) if (r.dropDetail) console.log(`  drops ${r.name}@${r.ping}/b${r.budget}: ${r.dropDetail}`);

// ---------- checks ----------
for (const r of rows) {
    const id = `${r.name}@${r.ping}/b${r.budget}`;
    assert.ok(r.stepsRun >= 1, `${id}: combo executed at least one step`);
    assert.ok(r.hits >= 1 && !r.cancel, `${id}: combo hit and was not cancelled (got ${r.cancel || "no hit"})`);
    assert.equal(r.hatSent, r.hits, `${id}: every hit went out after its hat was sent`);
    assert.equal(r.serverHat, r.hits, `${id}: the server wore the required hat at every hit`);
    assert.equal(r.monkeyAtHit, 0, `${id}: no hit on Monkey Tail`);
}
// OneTicker: the Bull tick needs only its hat (the wing went on with the Turret tick or before).
for (const r of rows.filter(r => r.name === "oneTick")) assert.equal(r.defer, 0, `oneTick@${r.ping}/b${r.budget}: Bull hit not deferred`);
console.log("PASS combo sequences harness (" + rows.length + " runs)");

// ---------- pre-wing scenarios (A: insta pre-wing, B: one-tick wing grace) ----------
// Each scenario is a schedule: offset -> what the combat modules decide that tick. The insta / one-tick
// condition first holds at offset 1 (A) or 0 (B); hitAt is the client tick of the first combo hit.
const once = f => { let done = false; return () => { if (done) return; const q = AttackManager.attackQueue.length; f(); done = AttackManager.attackQueue.length > q; }; };
// A: an insta pre-wing (only with no spare packet) was measured here and not shipped: a miss costs 2 wing packets.
const pre = () => { if (PacketTracker.request() < 1) HatSystem.preHitWing(); };
function runSchedule(steps, ping, budget, grace, len = 12) {
    PingTracker.ping = ping;
    PacketTracker.budget = budget;
    const defaultGrace = HatSystem.PREP_WING_GRACE;
    HatSystem.PREP_WING_GRACE = grace;
    resetWorld(HAT.SOLDIER_HELMET, ACC.MONKEY_TAIL);
    runTick = -1;
    let t = 1000;
    for (let i = 0; i < 4; i++) clientTick(t++);
    sent.length = 0;
    hitIntents.length = 0;
    drops.length = 0;
    const start = t;
    schedule = new Map(Object.entries(steps).map(([k, f]) => [start + Number(k), f]));
    let offMonkeyIdle = 0;
    for (let i = 0; i < len; i++) {
        const busy = clientTick(t);
        if (!busy && server.tail !== ACC.MONKEY_TAIL && !hitIntents.some(h => h.tick === t)) offMonkeyIdle++;
        t++;
    }
    schedule = null;
    HatSystem.PREP_WING_GRACE = defaultGrace;
    const hits = hitIntents.filter(h => h.reason !== "plain");
    return {
        hitAt: hits.length ? hits[0].tick - start : "-",
        hits: hits.length,
        hatSent: hits.filter(h => h.hatSentBefore).length,
        monkeyAtHit: hitLog.filter(h => hits.includes(h) && h.serverTail === ACC.MONKEY_TAIL).length,
        hat: sent.filter(p => p.args[0] === STORE && p.args[3] === false).length,
        acc: sent.filter(p => p.args[0] === STORE && p.args[3] === true).length,
        drops: drops.length,
        offMonkeyIdle
    };
}
const instaNow = () => combos.autoInstaKill();
const oneNow = () => oneTicker.commit(0, W.POLEARM, 0, W.POLEARM);
const scenarios = [
    ["A insta, no pre-wing", 0, () => ({ 1: once(instaNow), 2: once(instaNow) })],
    ["A insta, pre-wing t-1", 0, () => ({ 0: pre, 1: once(instaNow), 2: once(instaNow) })],
    ["A pre-wing, insta stalls 1", 0, () => ({ 0: pre, 1: pre, 2: once(instaNow), 3: once(instaNow) })],
    ["A pre-wing, no insta", 0, () => ({ 0: pre })],
    ["A pre-wing x3, no insta", 0, () => ({ 0: pre, 1: pre, 2: pre })],
    ["A pre-wing, no insta", 2, () => ({ 0: pre })],
    ["A pre-wing x3, no insta", 2, () => ({ 0: pre, 1: pre, 2: pre })],
    ["A insta, pre-wing t-1", 2, () => ({ 0: pre, 1: once(instaNow), 2: once(instaNow) })]
];
for (const grace of [0, 2, 3]) {
    const one = () => once(oneNow);
    scenarios.push(
        ["B one-tick holds", grace, () => { const f = one(); return { 0: f, 1: f, 2: f }; }],
        ["B one-tick lost 1 tick", grace, () => { const f = one(); return { 0: f, 2: f, 3: f }; }],
        ["B one-tick lost 2 ticks", grace, () => { const f = one(); return { 0: f, 3: f, 4: f }; }],
        ["B one-tick gone", grace, () => { const f = one(); return { 0: f }; }]
    );
}
const preRows = [];
for (const budget of [1, 0])
    for (const ping of [30, 110, 220])
        for (const [name, grace, steps] of scenarios) preRows.push({ name, grace, budget, ping, ...runSchedule(steps(), ping, budget, grace) });
console.log("\nPre-wing scenarios (hitAt: client tick offset of the first combo hit; offMonkeyIdle: ticks off Monkey Tail while not attacking):");
const pcols = [["scenario", r => r.name], ["grace", r => r.grace], ["budget", r => r.budget], ["ping", r => r.ping], ["hitAt", r => r.hitAt], ["hits", r => r.hits],
    ["hat", r => r.hat], ["acc", r => r.acc], ["drops", r => r.drops], ["offMonkeyIdle", r => r.offMonkeyIdle]];
const ptable = [pcols.map(c => c[0]), ...preRows.map(r => pcols.map(c => String(c[1](r))))];
const pw = pcols.map((_, i) => Math.max(...ptable.map(row => row[i].length)));
for (const row of ptable) console.log("  " + row.map((v, i) => v.padEnd(pw[i])).join("  "));
for (const r of preRows) {
    const id = `${r.name}/g${r.grace}@${r.ping}/b${r.budget}`;
    assert.equal(r.hatSent, r.hits, `${id}: every hit went out after its hat was sent`);
    assert.equal(r.monkeyAtHit, 0, `${id}: no hit on Monkey Tail`);
}
console.log("PASS combo pre-wing scenarios (" + preRows.length + " runs)");
// P4: drive real queue selection and follow-ups with deterministic module offers.
{
    const A = AttackManager;
    Telemetry.enabled = false;
    schedule = inject = null;
    resetWorld(HAT.SOLDIER_HELMET, ACC.SHADOW_WINGS);
    const offer = (reason, grade = 1, cost = 1) => {
        const q = AttackQueuePool.default.createAttackQueue();
        q.grade = grade;
        q.cost = cost;
        for (const [i, step] of q.sequence.entries()) {
            step.dontUse = false;
            step.reason = reason;
            step.wpnId = player.weapons[i];
            step.skinData[0] = HAT.BULL_HELMET;
        }
        return q;
    };
    let now = 30000;
    const decide = (...queues) => {
        ModManager.tick = ModManager.serverTick = ++now;
        A.beginTick();
        inject = () => { for (const q of queues) A.addAttackQueue(q); };
        A.main();
        inject = null;
        return A.currentAttackAction?.reason;
    };
    Telemetry.reset();
    Telemetry.enabled = true;
    const checks = [];
    for (const bad of ["missing", "reload", "ghost", "unused", "grade"]) {
        A.stopAttackAction();
        const q = offer("bad", Infinity);
        const first = q.sequence[0];
        if (bad === "missing") first.wpnId = W.KATANA;
        if (bad === "reload") player.reloads[W.POLEARM] = .5;
        if (bad === "ghost") first.aimType = "enemy-trap";
        if (bad === "unused") first.dontUse = true;
        if (bad === "grade") q.grade = NaN;
        const fallback = offer("fallback");
        fallback.sequence[0].wpnId = W.GREAT_HAMMER;
        if (decide(q, fallback) !== "fallback") checks.push(bad);
        player.reloads[W.POLEARM] = 1;
    }
    A.stopAttackAction();
    const broken = offer("failed");
    broken.onSelect = () => { throw Error("test selection fault"); };
    const logError = console.error;
    const errors = [];
    console.error = (...args) => errors.push(args);
    try {
        try { decide(broken); } catch (error) { checks.push(String(error)); }
        if (A.hasPendingAttack() || A.hasCurrentAttack() || decide()) checks.push("stale selection");
    } finally { console.error = logError; }
    assert.deepEqual(checks, []);
    const reasons = Telemetry.summary().find(s => s.startsWith("Rejected proposals:"));
    for (const label of ["invalidPlan x2", "trapLost x1", "weaponLost x1", "reloading x1", "selectionFailed x1"])
        assert.ok(reasons.includes(label), label);
    Telemetry.enabled = false;
    Telemetry.reset();
    assert.ok(!Telemetry.summary().some(s => s.startsWith("Rejected proposals:")));
    assert.ok(errors.some(e => String(e[0]).includes("onSelect")));
    A.stopAttackAction();
    assert.equal(decide(offer("costly", 5, 2), offer("first", 5), offer("second", 5)), "first");
    assert.equal(decide(offer("interrupt", Infinity)), "first");
    A.stopAttackAction();
    assert.equal(decide(offer("kill", Infinity), offer("normal", 4)), "kill");
    enemy.health = 0;
    assert.equal(decide(), undefined, "dead target cancels follow-up");
    enemy.health = 100;
    for (const kind of ["sid", "hidden", "expired", "reload", "trap", "clown", "defense"]) {
        A.stopAttackAction();
        const q = offer("planned");
        if (kind === "trap") {
            enemy.trap = {sid: 123, active: true, isGhost: false};
            q.sequence[1].aimType = "enemy-trap";
        }
        assert.equal(decide(q), "planned");
        if (kind === "sid") enemy.sid++;
        if (kind === "hidden") enemy.visible = false;
        if (kind === "expired") now++;
        if (kind === "reload") player.reloads[W.GREAT_HAMMER] = .9;
        if (kind === "trap") enemy.trap.sid++;
        if (kind === "clown") player.clowned = true;
        if (kind === "defense") DefenseSystem.skinIndex = HAT.SOLDIER_HELMET;
        assert.equal(decide(), undefined, kind);
        if (kind === "sid") enemy.sid--;
        enemy.visible = true;
        enemy.trap = null;
        player.clowned = false;
        DefenseSystem.skinIndex = HAT.IGNORE;
        player.reloads[W.GREAT_HAMMER] = 1;
    }
    const prep = offer("prep");
    prep.sequence[0].noAttack = true;
    player.reloads[W.POLEARM] = 0;
    assert.equal(decide(prep), "prep", "preparation may start during reload");
    player.reloads[W.POLEARM] = 1;
    A.stopAttackAction();
    assert.equal(decide(offer("retry")), "retry");
    A.deferCurrentHit();
    assert.equal(decide(), "retry");
    A.deferCurrentHit();
    assert.equal(decide(), undefined, "no third try after equipment timeout");
    console.log("PASS P4 selection, priority, cancellation and retry");
}
