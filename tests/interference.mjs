import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { transformSync } from "esbuild";

// Real tick coordinator, defense, action queue, controller and equipment.
// Drive the threat scan and attack proposals directly, without a game server.
const benchmark = process.argv.includes("--bench");
let damage = 110;
const noop = () => {};
const stub = () => new Proxy(function () {}, {
    get: (t, k) => k === "__esModule" ? false : (k in t ? t[k] : (t[k] = stub())),
    apply: noop, construct: () => ({})
});

function fixture(baseline) {
    const imports = {};
    function provide(name, value, named = {}) {
        Object.assign(imports[name] ??= {}, { __esModule: true, default: value }, named);
        return value;
    }
    function load(path) {
        const name = path.split("/").pop();
        const file = "mod-source/src/" + path + ".ts";
        const src = baseline ? execFileSync("git", ["show", "ef35680:"+file], {encoding:"utf8"}) : readFileSync(file, "utf8");
        const mod = { exports: {} };
        new Function("module", "exports", "require", transformSync(src, {loader:"ts", format:"cjs"}).code)(
            mod, mod.exports, id => imports[id.split("/").pop()] ?? stub());
        return provide(name, mod.exports.default, mod.exports);
    }
    const sent = [];
    const options = { defensiveHatSwitching: true };
    const player = {
        visible: true, items: [0], weapons: [3, 10], weaponIndex: 10, buildIndex: -1, reloads: {3:1, 10:1},
        getReload: () => 1, health: 100, maxHealth: 100, damages: [], shameCount: 0,
        real_position: {x:0,y:5000}, skins: {6:true, 7:true}, tails: {19:true}, skinIndex: 0, tailIndex: 19
    };
    const client = provide("Client", { player, alive:true, weaponIndex:10, socket:{ sendMsg: (...p) => sent.push(p) } });
    const input = { keys:{}, getAttackDir: () => 0.75 };
    provide("Hook", {}, {Input:input});
    provide("Menu", { getValue:k => options[k] });
    provide("PacketMap", { CLIENT_TO_SERVER:{ SELECT_TO_BUILD:"z", STORE:"c", AUTO_GATHER:"K", SEND_HIT:"F", SEND_AIM:"D" } });
    provide("TickProfiler", {enabled:false});
    provide("PacketRecorder", {isRecording:()=>false});
    provide("MovementManager", {main:noop, getMoveDir:()=>null});
    provide("AutoBreaker", {allSpikesBuffer:[], preTick:noop, yieldsToBreaker:() => false, reservePrimaryForEscape: () => false, katanaEscape:() => false});
    provide("ObjectBreaker", {gameObjectQueue:[], main:noop});
    provide("PlacementSystem", {AutoPlacer:{preStart:noop,releasePlan:noop}, main:noop, flushWeaponReselect:noop});
    provide("PingTracker", {getCurrentPing:()=>55, getSmoothedPing:()=>55});
    const budget = provide("PacketTracker", {request:()=>1, free:noop, keepFood:noop, allocate:noop, adjustFoodAllocation:noop});
    for (const key of ["AutoBuyer","ModManager","CombatController","HatSystem","AttackManager","AutoHealer","DefenseSystem"])
        provide(key, null);
    load("core/utils/TickArbiter");
    load("utils/constants/store");
    load("utils/constants/items");
    provide("scriptConfiguration.json", JSON.parse(readFileSync("mod-source/src/utils/utils/config/scriptConfiguration.json","utf8")));
    load("utils/utils/config/ScriptConfig");
    const core = "core/mod/combat/core/";
    const def = "core/mod/defense/";
    const pool = load(core+"AttackQueuePool");
    const attacks = load(core+"AttackManager");
    const combat = load(core+"CombatController");
    const hats = load(def+"defense-modules/HatSystem");
    const healer = load(def+"defense-modules/AutoHealer");
    const defense = load(def+"DefenseSystem");
    const buyer = load("core/mod/utils/AutoBuyer");
    const mod = load("core/ModManager");
    const updateDirection = mod.updateDirection;
    mod.updateStates = mod.updateObjects = mod.autoPlayMovement = mod.updateDirection = mod.postTick = noop;
    defense.scanEnvironment = () => (defense.state.totalDamage = damage);
    defense.considerProjectiles = noop;
    const proposal = pool.createAttackQueue();
    attacks.prepareBullHitSequence(proposal.sequence, "insta");
    proposal.sequence[1].dontUse = false;
    proposal.grade = Infinity;
    attacks.moduleList = [{init:noop, update:noop, run:()=>attacks.addAttackQueue(proposal)}];
    function tick(synthetic = false) {
        sent.length = mod.activityList.length = 0;
        mod.tick++;
        if (!synthetic) mod.serverTick++;
        mod.main(synthetic);
        if (!benchmark) assert.deepEqual(mod.stepErrorCounts, {});
    }
    return { imports, provide, load, sent, options, player, client, budget, core, attacks, combat, hats, healer, defense, buyer, mod, updateDirection, proposal, tick };
}

if (benchmark) {
    // Interleave both builds on this thread so timer resolution, CPU speed
    // and background work affect the two samples as evenly as possible.
    const cases = [fixture(true), fixture(false)];
    const samples = [[], []];
    for (let i = 0; i < 2400; i++) {
        for (let j = 0; j < 2; j++) {
            const index = (i + j) % 2;
            const run = cases[index].tick;
            const start = performance.now();
            for (let k = 0; k < 50; k++) run();
            if (i >= 400) samples[index].push((performance.now() - start) * 20);
        }
    }
    for (let i = 0; i < 2; i++) {
        assert.deepEqual(cases[i].mod.stepErrorCounts, {});
        samples[i].sort((a,b) => a-b);
        console.log(i ? "working" : "ef35680", "mock combat tick us, 50/timing p50/p99",
            samples[i][1000].toFixed(3), samples[i][1980].toFixed(3));
    }
    process.exit(0);
}

const { imports, provide, load, sent, options, player, client, budget, core, attacks, combat, hats, healer, defense, buyer, mod, updateDirection, proposal, tick } = fixture(false);

tick();
assert.deepEqual(sent, [["c",false,6,false]], "lethal damage: only Soldier, no weapon or attack");
assert.equal(healer.requiredSurvivalHat,6);
assert.equal(attacks.hasPendingAttack(),false);
assert.equal(attacks.hasCurrentAttack(),false);
console.log("PASS: A1 survival before weapon selection and follow-up");

function resetAttack() {
    combat.reset();
    attacks.stopAttackAction();
    hats.reset();
    damage = 0;
    player.tailIndex = 11;
    player.skinIndex = 6;
    player.weapons[0] = 3;
    player.weaponIndex = client.weaponIndex = 10;
    mod.enemyData.nearest = { sid:2, real_position:{x:100,y:5000}, weaponData:{primary:3} };
    proposal.sequence[1].dontUse = true;
    budget.request = () => 1;
}
resetAttack();
budget.request = () => 0;
tick();
assert.deepEqual(sent, [["z",3,true],["c",false,19,true]], "one equip: no hit without Bull");
assert.equal(attacks.hasPendingAttack(),true);
attacks.moduleList = [];
player.tailIndex = 19;
tick();
assert.ok(sent.some(p=>p[0]==="K"), "retry even without another proposal");
assert.equal(hats.wornHat(),7);
resetAttack();
attacks.moduleList = [{init:noop,update:noop,run:()=>attacks.addAttackQueue(proposal)}];
tick();
assert.deepEqual(sent.slice(1), [["c",false,19,true],["c",false,7,false],["K",1]]);
resetAttack();
player.skins[7] = false;
tick();
assert.equal(attacks.hasPendingAttack(),true);
tick();
assert.equal(attacks.hasPendingAttack(),false,"an impossible equip must not hold the queue indefinitely");
assert.ok(!sent.some(p=>p[0]==="K"));
player.skins[7] = true;
console.log("PASS: A2 one equip defers, two equips hit");

resetAttack();
player.clowned = true;
player.skinIndex = 45;
player.tailIndex = 19;
hats.lastClownProbeTick = mod.tick;
tick();
assert.deepEqual(sent.filter(p=>p[0]==="c"), [["c",false,7,false]], "attack gear outranks probe cooldown");
assert.ok(!sent.some(p=>p[0]==="K"), "a clown lock cannot confirm the attack");
player.clowned = false;
console.log("PASS: A3 attack hat wins over recovery probe");

load("core/mod/utils/ModModule");
load("core/mod/combat/utils/CombatModule");
provide("PlayerCombatManager",{fetch:()=>({id:player.weapons[0],reload:1,dmg:20,totalKnock:1})});
provide("PlayerStateManager",{placementMap:new Map(),updatesBefore:()=>true});
provide("CombatUtils",{canAttack:()=>true});
provide("MovementPhysicsSimulator",{simulate:()=>({spikesHit:3})});
const AutoAttacker = load("core/mod/combat/modules/AutoAttacker");
attacks.moduleList = [new AutoAttacker()];
options["attackFactoringKB:hits"] = true;
for (const primary of [7,3]) {
    resetAttack();
    player.weapons[0] = primary;
    player.reloads[primary] = 1;
    player.tailIndex = 19;
    mod.enemyData.nearest.getSimulationState = () => ({});
    defense.forceSoldierTicks = 1;
    tick();
    assert.equal(sent.some(p=>p[0]==="K"), primary===7, "forced Soldier permits only the compatible AutoAttacker hit");
    assert.ok(!sent.some(p=>p[0]==="c" && p[2]===7));
}
console.log("PASS: A4 forced Soldier with real AutoAttacker");

const placing = "core/mod/combat/placing/";
for (const path of ["geometry/getDistSq","geometry/withinDist","geometry/placeDistance","angle/getDir","angle/getAngleDist"])
    load("utils/utils/"+path);
Object.assign(options,{autoPlacing:true,autoPlaceRange:"300",multiTrapRingPush:true,multiTrapRingCount:3,
    autoPush:true,packetBudgetLimit:"30",packetBudgetStrictness:"2"});
Object.assign(client,{getItemLimit:()=>Infinity, unlimitedBuilds:true, markers:[], placementTime:[], placementTimeHead:0, isTeam:()=>false});
Object.assign(player,{items:[0,3,6,10,15],itemCounts:[],next_position:player.real_position});
const trap = {sid:20,x:100,y:5000,active:true,ownerSID:9};
mod.enemyData.nearest = {sid:2,trap,real_position:trap,next_position:trap,dir:0};
provide("AutoPusher",{autoPushing:true});
provide("ObjectManager",{pool:{allTraps:[trap],allSpikes:[],populate:noop},checkItem:()=>true});
provide("AutoMiller",{main:noop});
provide("SocketListener",{logPacket:noop});
imports.Client.Marker = class { active = true; };
imports.PacketMap.default.CUSTOM_PACKETS = {SERVER_TO_CLIENT:{}};
const tracker = load("core/utils/PacketTracker");
client.socket.sendMsg = (...args) => { sent.push(args); tracker.add(); };
const Angle = load(placing+"Angle");
load(placing+"utils/Placer");
let task;
provide("TaskScheduler", {
    setTimeout(callback,ms,cancel) { task = {callback,ms,cancel}; },
    cancel(callback) { if (task?.callback === callback) {task.cancel(); task = null;} }
});
provide("PlayerUpdateEvent",{lastReceive:0});
load(placing+"modules/AutoPlacer");
load(placing+"modules/AutoReplacer");
load(placing+"modules/MultiTrapRingPlacer");
const ps = load(core+"PlacementSystem");
const kill = Object.assign(new Angle(80,5000,49,0,6),{spikeTick:true});
ps.AutoPlacer.start = () => [kill];
for (const enabled of [false,true]) {
    options.prioritizeCombatPlacements = enabled;
    tracker.init();
    ps.reset();
    sent.length = 0;
    mod.tick++;
    ps.AutoPlacer.preStart(player);
    assert.equal(tracker.request("PLACE",2),enabled ? 1 : 2);
    ps.main();
    ps.flushWeaponReselect();
    const ids = sent.filter(p=>p[0]==="z" && !p[2]).map(p=>p[1]);
    assert.deepEqual(ids,enabled ? [6,15] : [15,15]);
    assert.equal(sent.length,enabled ? 5 : 6);
    assert.equal(tracker.reservedPackets,0);
}
console.log("PASS: A5/C4 two places, ring pair 6 packets vs spike and ring 5 packets");

const replacer = ps.AutoReplacer;
options.replacer = true;
trap.active = false;
ps.reset();
tracker.init();
let runs = 0;
replacer.start = () => { runs++; return []; };
replacer.onRemoval(player,trap);
replacer.onRemoval(player,trap); // duplicate notification: only one job next tick
assert.equal(runs,0, "no immediate placement when surplus cannot cover food");
tracker.allocate();
mod.tick++;
replacer.flushPending(player);
assert.equal(runs,1);
replacer.flushPending(player);
assert.equal(runs,1);
options.packetBudgetLimit = "80";
replacer.onRemoval(player,trap);
assert.equal(runs,2,"surplus permits immediate replacement");
console.log("PASS: A6 replacement waits for a tick when food margin is tight");

combat.beginTick();
combat.requestHat(6,"breaker");
combat.requestHat(40,"grind");
assert.equal(combat.skinIndex,6);
combat.beginTick();
combat.requestHat(40,"grind");
combat.requestHat(6,"breaker");
assert.equal(combat.skinIndex,6);
combat.beginTick();
mod.enemyData.nearest = null;
combat.tankSpam = true;
player.skins[40] = true;
player.skinIndex = 40;
player.getReload = () => .5;
attacks.stopAttackAction();
hats.reset();
combat.main();
assert.equal(combat.skinIndex,40, "keep Tank through a safe stationary reload");
combat.reset();
player.getReload = () => 1;
console.log("PASS: A7 stable hat owner and stationary Tank reload");

mod.updateDirection = updateDirection;
combat.currentMode = "autobreak";
imports.AutoBreaker.default.aimAngle = .25;
sent.length = 0;
mod.updateDirection();
ps.tryPlace(6,.5);
mod.updateDirection();
assert.equal(sent.filter(p=>p[0]==="D").length,1);
mod.tick++;
mod.updateDirection();
assert.deepEqual(sent.at(-1),["D",.25]);
ps.flushWeaponReselect();
console.log("PASS: A8 one aim per tick including a delayed place during reload");

combat.currentMode = "none";
combat.manualAutoGather = true;
ps.aimDirty = false;
mod.tick++;
sent.length = 0;
mod.updateDirection();
assert.deepEqual(sent,[]);
options.manualGatherAim = true;
mod.updateDirection();
assert.deepEqual(sent,[["D",.75]]);
options.manualGatherAim = false;
combat.reset();
console.log("PASS: A9 manual gather mouse aim opt-in");

hats.reset();
player.skinIndex = 6;
hats.storeEquip(7,false);
mod.tick += 4;
mod.serverTick += 4;
assert.equal(hats.wornHat(),7,"reads do not expire an equip mid-step");
hats.beginTick();
assert.equal(hats.wornHat(),6);
assert.equal(hats.pendingId[0],-1);
console.log("PASS: A13 echo settlement only at tick start");

for (const echo of [false,true]) {
    imports.TickArbiter.default.resetTick();
    hats.reset();
    defense.beginTick();
    player.skinIndex = 6;
    player.shameCount = 3;
    const base = player.bullTick = mod.serverTick;
    assert.ok(hats.canTick());
    hats.storeEquip(7,false);
    hats.commitBullTick();
    assert.equal(player.bullTick,base, "sending is not yet a confirmed Bull tick");
    player.skinIndex = echo ? 7 : 6;
    mod.serverTick += echo ? 1 : 4;
    mod.tick += echo ? 1 : 4;
    hats.beginTick();
    assert.equal(player.bullTick,base + Number(echo));
    assert.equal(hats.needTick,Number(echo));
}
player.shameCount = 0;
console.log("PASS: A12 Bull credit only after echo");

imports.PacketMap.default.SERVER_TO_CLIENT = {UPDATE_PLAYERS:"a"};
provide("PlayerUpdateEvent",{lastReceive:performance.now()});
const batcher = load("core/utils/PacketBatcher");
const order = [];
batcher.init({processPacket:key=>order.push(key)});
batcher.add("a",[]);
batcher.add("x",[]);
batcher.firstPacketCollected = performance.now() - .6;
batcher.lastPacketCollected = performance.now() + 1; // simulate a continuing burst
batcher.poll();
batcher.stop();
batcher.channel.port1.close();
assert.deepEqual(order,["x","a"],"flush a continuous burst by half a millisecond, update last");
console.log("PASS: B2 bounded burst, update last");

resetAttack();
let queued = 0;
mod.nextTick(()=>queued++);
damage = 110;
combat.manualAutoGather = true;
player.skinIndex = 0;
tick(true);
assert.equal(queued,0);
assert.deepEqual(sent,[["c",false,6,false]]);
assert.equal(mod.brainState.synthetic,true);
combat.reset();
mod.tickQueue.length = 0;
console.log("PASS: B3 synthetic tick only handles survival");

const ap = ps.AutoPlacer;
options.prioritizeCombatPlacements = false;
options.preplacer = true;
mod.enemyData.nearest = {sid:2,real_position:trap,next_position:trap};
mod.brainState.synthetic = false;
for (const valid of [true,false]) {
    tracker.init();
    ps.reset();
    sent.length = 0;
    kill.preplace = true;
    imports.PlayerUpdateEvent.default.lastReceive = performance.now();
    ap.preStart(player);
    ap.execute(player);
    assert.ok(task);
    assert.equal(tracker.reservedPackets,3);
    ap.deadline = performance.now() + (valid ? 2 : 30);
    mod.tick++;
    mod.brainState.preplaceDrops = 0;
    ap.preStart(player);
    assert.equal(sent.filter(p=>p[0]==="F").length, Number(valid));
    assert.equal(mod.brainState.preplaceDrops,Number(!valid));
    assert.equal(tracker.reservedPackets,0);
}
console.log("PASS: B4 valid near-deadline recovery and counted stale drop");

const listeners = {};
class MockSocket {
    readyState = 1;
    on(k,cb) { listeners[k] = cb; }
    sendMsg(...args) {sent.push(args);}
}
provide("Socket",MockSocket);
provide("PlayerUpdateEvent",class {});
const ping = load("core/mod/utils/PingTracker");
const map = imports.PacketMap.default;
map.SERVER_TO_CLIENT.PING_RESPONSE = "p";
map.SERVER_TO_CLIENT.UPDATE_PLAYER_VALUE = "v";
map.CLIENT_TO_SERVER.PING_SOCKET = "0";
imports.Client.pingDisplay = {innerText:"unchanged"};
const listener = load("core/socket/SocketListener");
const timer = globalThis.setInterval;
let interval;
try {
    globalThis.setInterval = (_,ms) => (interval = ms);
    listener.hookEvents(new MockSocket());
} finally { globalThis.setInterval = timer; }
assert.equal(interval,1000);
for(const value of [51,52,2000,50,49]) ping.update(value);
assert.equal(ping.getSmoothedPing(),51);
console.log("PASS: B5 one-second sampling and median");

const recorder = load("services/packet-recorder/PacketRecorder");
globalThis.window = {setInterval:()=>1};
const reusable = mod.resetBrainState();
for (const [key,value] of Object.entries(reusable)) {
    if (Array.isArray(value)) value.push(1);
    else if (typeof value === "object") for (const field in value) value[field] = null;
    else reusable[key] = null;
}
assert.equal(mod.resetBrainState(),reusable);
assert.deepEqual(reusable,mod.createDefaultState());
if (process.argv.includes("--bench-recorder")) {
    const payload = [[]];
    for (const enabled of [true,false]) {
        options.recordLocalReplay = enabled;
        options.improvementLogging = false;
        recorder.init();
        const samples = [];
        for (let i=0; i<1100; i++) {
            const start = performance.now();
            for (let j=0; j<50; j++) {
                mod.brainState = recorder.isRecording() ? mod.createDefaultState() : mod.resetBrainState();
                listener.logPacket("a",payload);
            }
            if (i>=100) samples.push((performance.now()-start)*20);
            recorder.timeSlots[recorder.slotIndex].length = 0;
        }
        samples.sort((a,b)=>a-b);
        console.log("Brain + log us, recording",enabled,"p50/p99",samples[500],samples[990]);
        recorder.destroy();
    }
}
for (const [local, analytics, expected] of [[undefined,false,true],[false,false,false],[false,true,true]]) {
    options.recordLocalReplay = local;
    options.improvementLogging = analytics;
    recorder.init();
    assert.equal(recorder.isRecording(),expected);
    recorder.destroy();
}
delete globalThis.window;
console.log("PASS: C1 default !plog, opt-out, analytics override");

const other = {};
const animal = {};
provide("Ai",{}, {ais:{all:[animal]}});
provide("PlayerManager",{players:{visible:{all:[player,other]}}});
load("utils/utils/math/lerp");
load("utils/utils/angle/lerpAngle");
const camera = load("rendering/core/CameraManager");
for (const clamp of [false,true]) {
    options.clampRemoteMotion = clamp;
    for (const entity of [player,other,animal])
        Object.assign(entity,{deltaTime:0,still:false,render_position:{},last_render_position:{x:0,y:0},real_position:{x:10,y:0},d1:0,d2:0});
    camera.lerpEntities(255);
    assert.deepEqual([player,other,animal].map(e=>e.render_position.x),[15,clamp ? 10 : 15,15]);
}
console.log("PASS: B6 optional clamp only for other players");

listener.lastPingSocket = performance.now()-50;
listeners.p();
assert.ok(client.pingTime >= 49);
assert.equal(imports.Client.pingDisplay.innerText,"unchanged");
console.log("PASS: C5 socket updates ping data without writing the HUD");

tracker.init();
buyer.reset();
options.autoBuy = true;
options.autoPlacing = false;
options.multiTrapRingPush = false;
options["attackFactoringKB:hits"] = false;
sent.length = 0;
listeners.v("points",20000);
listeners.v("points",21000);
assert.equal(sent.length,0,"no purchase inside the points callback");
tick(true);
assert.ok(!sent.some(p=>p[0]==="c" && p[1]));
tick();
assert.equal(sent.filter(p=>p[0]==="c" && p[1]).length,1);
tick();
assert.ok(!sent.some(p=>p[0]==="c" && p[1]));
console.log("PASS: A11 coalesced purchases on real ticks only");

{
    // N1-N3: damage kills grade as kills, defensive knockback stays below kills, equal grades pick the cheaper plan.
    const f = fixture(false);
    damage = 0;
    f.player.tailIndex = 11;
    f.player.skinIndex = 6;
    f.mod.enemyData.nearest = { sid:2, real_position:{x:100,y:5000}, weaponData:{primary:3}, health: 60 };
    const graded = { grade: 0 };
    f.attacks.gradeAttackQueue(graded, { spikesHit: 0, pitTrapped: false, oneTicked: false, totalDamage: 60 });
    assert.equal(graded.grade, Infinity, "damage >= enemy health is a kill");
    const weak = { grade: 0 };
    f.attacks.gradeAttackQueue(weak, { spikesHit: 1, pitTrapped: false, oneTicked: false, totalDamage: 59 });
    assert.equal(weak.grade, 1, "non-lethal damage keeps the spike grade");

    const make = (reason, grade, cost) => {
        const queue = f.load("core/mod/combat/core/AttackQueuePool").createAttackQueue();
        f.attacks.prepareBullHitSequence(queue.sequence, "insta");
        queue.sequence[0].reason = reason;
        queue.grade = grade;
        queue.cost = cost;
        queue.onSelect = () => { picked = reason; };
        return { init: noop, update: noop, run: () => f.attacks.addAttackQueue(queue) };
    };
    let picked;
    const pick = (...mods) => {
        picked = undefined;
        f.attacks.stopAttackAction?.();
        f.attacks.moduleList = mods;
        f.mod.tick++;
        f.attacks.main();
        return picked;
    };
    assert.equal(pick(make("escape", 1000, 2), make("oneTick", Infinity, 3)), "oneTick", "a kill beats defensive knockback");
    assert.equal(pick(make("expensiveKill", Infinity, 3), make("cheapKill", Infinity, 1)), "cheapKill", "equal grades: lower cost wins");
    assert.equal(pick(make("first", 2, 1), make("second", 2, 1)), "first", "equal grade and cost keep module order");
    console.log("PASS: N1-N3 kill grading, defensive knockback below kills, cost tie-break");
}
