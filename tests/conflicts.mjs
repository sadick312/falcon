// Regression tests for cross-module conflicts (placement, weapon select, healing macro).
// Loads the real TypeScript modules; imports a test does not care about get an inert stub.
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

const getDistSq = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const withinDist = (a, b, d) => getDistSq(a, b) <= d * d;
const getDir = (a, b) => Math.atan2(a.y - b.y, a.x - b.x);
const getAngleDist = (a, b) => {
    const diff = Math.abs(b - a) % (Math.PI * 2);
    return diff > Math.PI ? Math.PI * 2 - diff : diff;
};

const ModManager = { tick: 100, serverTick: 100, activityList: [], enemyData: { nearest: null, all: [] }, getAttackDir: () => 0 };
const PingTracker = { ping: 60, getSmoothedPing() { return this.ping; } };
const ScriptConfig = { __esModule: true, default: { SERVER_UPDATE_SPEED: 111 } };
const Menu = { values: {}, getValue(k) { return this.values[k]; } };
const Input = { keys: {}, getAttackDir: () => 0 };
const sent = [];
const Client = {
    weaponIndex: 0,
    unlimitedBuilds: true,
    alive: true,
    markers: [],
    socket: { sendMsg: (...args) => sent.push(args) },
    getItemLimit: () => Infinity,
    isTeam: () => false,
    player: null
};
const DefenseSystem = { alreadyHealed: false };
const TickArbiter = loadTs("core/utils/TickArbiter", {});

// ---------- PlacementSystem (real) ----------
class StubPlacer { reset() { } execute() { return 0; } }
const PlacementSystem = loadTs("core/mod/combat/core/PlacementSystem", {
    "@core/Client": { __esModule: true, default: Client, Marker: class { constructor(x, y) { this.x = x; this.y = y; this.active = true; } redefine() { } } },
    "@core/ModManager": ModManager,
    "@core/mod/utils/PingTracker": PingTracker,
    "@utils/config/ScriptConfig": ScriptConfig,
    "@core/mod/defense/DefenseSystem": DefenseSystem,
    "@menu/Menu": Menu,
    "@ui/Hook": { Input },
    "@placing/modules/AutoPlacer": { __esModule: true, default: StubPlacer, Preplacement: class { } },
    "@placing/modules/AutoReplacer": { __esModule: true, default: class extends StubPlacer { replacements = []; clearPending() {} flushPending() {} }, Replacement: class { } },
    "@placing/modules/MultiTrapRingPlacer": { __esModule: true, default: StubPlacer },
    "@placing/modules/AutoMiller": { __esModule: true, default: { main() { } } },
    "@placing/utils/Placer": { PlacementTypes: { NORMAL: 1, REPLACE: 2, PREPLACE: 3, RESERVED: 4, PREDICTIVE: 5 } },
    "@constants/items": { __esModule: true, default: { list: { 0: { req: [], group: { id: 0 }, scale: 0 }, 15: { req: [], group: { id: 4 }, scale: 50 } } } },
    "@core/socket/SocketListener": { __esModule: true, default: { logPacket() { } } },
    "@core/mod/combat/core/CombatController": { __esModule: true, default: { selectWeapon() { }, currentMode: "none" } },
    "@root/utils/socket/PacketMap": { __esModule: true, default: { CLIENT_TO_SERVER: { SELECT_TO_BUILD: "z", SEND_HIT: "F" }, CUSTOM_PACKETS: { SERVER_TO_CLIENT: {} } } },
    "@core/utils/PacketTracker": { __esModule: true, default: { request: (_t, n) => n } },
    "@core/utils/TickArbiter": TickArbiter
}).default;

// 1. In-flight placements: seq window, own-batch exclusion, expiry by ping
{
    PlacementSystem.reset();
    ModManager.tick = 100;
    const seq0 = PlacementSystem.placementSeq;
    PlacementSystem.recordPlacement(100, 0, 50, 15);
    assert.ok(PlacementSystem.overlapsRecentPlacement(150, 0, 50), "trap placed 50 px away overlaps");
    assert.ok(!PlacementSystem.overlapsRecentPlacement(201, 0, 50), "100+ px away does not overlap");
    assert.ok(!PlacementSystem.overlapsRecentPlacement(150, 0, 50, PlacementSystem.placementSeq), "placed before sinceSeq is ignored");
    assert.ok(!PlacementSystem.overlapsRecentPlacement(150, 0, 50, 0, seq0), "own batch (after untilSeq) is ignored");

    ModManager.tick = 102;
    assert.ok(PlacementSystem.overlapsRecentPlacement(150, 0, 50), "still in flight 2 ticks later at 60 ms ping");
    ModManager.tick = 103;
    assert.ok(!PlacementSystem.overlapsRecentPlacement(150, 0, 50), "expired after 2 ticks at 60 ms ping");

    PingTracker.ping = 300; // 1 + ceil(300/111) = 4 ticks
    assert.ok(PlacementSystem.overlapsRecentPlacement(150, 0, 50), "high ping keeps it in flight longer");
    PingTracker.ping = 60;
    PlacementSystem.reset();
    ModManager.tick = 102;
    assert.ok(!PlacementSystem.overlapsRecentPlacement(150, 0, 50), "reset (death) forgets in-flight placements");
}

// 2. Manual heal macro (Q) does not eat again after AutoHealer ate this tick, nor at full health
{
    const player = { items: [0, 3, 6, 10, 15], weapons: [0], itemCounts: [], health: 60, maxHealth: 100, real_position: { x: 0, y: 0 } };
    Client.player = player;
    Input.keys = { KeyQ: true };
    const foodPlaces = () => sent.filter(m => m[0] === "z" && m[1] === 0 && m[2] === false).length;

    sent.length = 0;
    DefenseSystem.alreadyHealed = true;
    PlacementSystem.main();
    assert.equal(foodPlaces(), 0, "AutoHealer already ate this tick: macro must not eat again");

    sent.length = 0;
    DefenseSystem.alreadyHealed = false;
    player.health = 100;
    PlacementSystem.main();
    assert.equal(foodPlaces(), 0, "full health: macro must not waste food");

    sent.length = 0;
    player.health = 60;
    PlacementSystem.main();
    assert.equal(foodPlaces(), 1, "hurt and not healed yet: macro eats");
    Input.keys = {};
    await Promise.resolve(); // let the batch microtasks run
}

// ---------- MultiTrapRingPlacer (real) on the real in-flight tracker ----------
{
    let worldTraps = [];
    const items = { __esModule: true, default: { list: { 15: { scale: 50, placeOffset: 0 } } }, LIST_ID_MAP: { PIT_TRAP: 15 } };
    const ObjectManager = {
        pool: { allTraps: worldTraps, allSpikes: [] },
        checkItem: (x, y, s) => worldTraps.every(t => getDistSq({ x, y }, t) >= (s + t.scale) ** 2)
    };
    const placed = [];
    const PS = {
        totalPlacements: 0,
        getTrapPlacementBlock: () => ({ x: 0, y: 0, scale: 0, untilTick: -1 }),
        hasRoom: () => true,
        canAfford: () => true,
        tryPlace: (_id, angle) => { placed.push(angle); return true; },
        sendMarker: a => PlacementSystem.recordPlacement(a.x, a.y, a.scale, a.id),
        overlapsRecentPlacement: (...a) => PlacementSystem.overlapsRecentPlacement(...a),
        inFlightTicks: () => PlacementSystem.inFlightTicks(),
        get recentPlacements() { return PlacementSystem.recentPlacements; }
    };
    class Angle { redefine(x, y, scale, angle, id) { Object.assign(this, { x, y, scale, angle, id }); } }
    const MTRP = loadTs("core/mod/combat/placing/modules/MultiTrapRingPlacer", {
        "@constants/items": items,
        "@core/Client": { __esModule: true, default: { isTeam: () => false } },
        "@core/logic/ObjectManager": { __esModule: true, default: ObjectManager },
        "@core/mod/combat/core/AutoPusher": { __esModule: true, default: { autoPushing: true, targetEnemy: undefined } },
        "@core/mod/combat/core/PlacementSystem": { __esModule: true, default: PS },
        "@core/mod/defense/defense-modules/MovementManager": { __esModule: true, default: { getMoveDir: () => null } },
        "@core/ModManager": { __esModule: true, default: ModManager },
        "@core/utils/PacketTracker": { __esModule: true, default: { request: (_t, n) => n } },
        "@menu/Menu": { __esModule: true, default: { getValue: k => ({ autoPush: true, multiTrapRingPush: true, multiTrapRingCount: 2, autoPushRange: 250 })[k] } },
        "@placing/Angle": { __esModule: true, default: Angle },
        "@placing/utils/Placer": { PlacementTypes: { NORMAL: 1 } },
        "@ui/Hook": { Input: { keys: {} } },
        "@utils/angle/getAngleDist": { __esModule: true, default: getAngleDist },
        "@utils/angle/getDir": { __esModule: true, default: getDir },
        "@utils/geometry/getDistSq": { __esModule: true, default: getDistSq },
        "@utils/geometry/placeDistance": { __esModule: true, default: it => 35 + it.scale + (it.placeOffset ?? 0), PLAYER_RADIUS: 35 },
        "@utils/geometry/withinDist": { __esModule: true, default: withinDist }
    }).default;

    PlacementSystem.reset();
    ModManager.tick = 200;
    const enemyTrap = { x: 120, y: 0, scale: 50, active: true, isGhost: false, willBreak: false, ownerSID: 9 };
    worldTraps.push(enemyTrap);
    const enemy = { sid: 2, real_position: { x: 120, y: 0 }, next_position: { x: 120, y: 0 }, dir: 0, trap: enemyTrap };
    ModManager.enemyData.nearest = enemy;
    const me = { health: 100, items: [0, 3, 6, 10, 15], real_position: { x: 50, y: 0 } };
    const ring = new MTRP();

    const first = ring.execute(me);
    assert.equal(first, 1, "ring of 2 with the enemy's own trap counted: one more trap");
    // Next tick: our trap is still in flight (world does not show it yet)
    ModManager.tick = 201;
    PS.totalPlacements = 0;
    assert.equal(ring.execute(me), 0, "in-flight ring trap counts as placed: no second ring trap");
    assert.equal(placed.length, 1);
    // Once it is in flight long enough to have arrived (or been rejected), the ring may be refilled
    ModManager.tick = 210;
    assert.equal(ring.execute(me), 1, "after the echo window the ring is refilled if the trap never appeared");
}

// ---------- AutoPlacer (real): the tick's plan skips spots taken after planning ----------
{
    const placedIds = [];
    class Placer {
        shouldSkip() { return false; }
        start() { return Placer.plan; }
        place(item) { placedIds.push(`${item.x},${item.y}`); PlacementSystem.recordPlacement(item.x, item.y, item.scale, item.id); return true; }
        update() { }
    }
    const PS = {
        get placementSeq() { return PlacementSystem.placementSeq; },
        overlapsRecentPlacement: (...a) => PlacementSystem.overlapsRecentPlacement(...a),
        totalPlacements: 0,
        hasRoom: () => true,
        canAfford: () => true,
        flushWeaponReselect() { }
    };
    class Angle {
        constructor(x, y, scale, angle, id) { this.redefine(x, y, scale, angle, id); }
        redefine(x, y, scale, angle, id, preplace = false, predict = false) { Object.assign(this, { x, y, scale, angle, id, preplace, predict }); }
    }
    const AutoPlacer = loadTs("core/mod/combat/placing/modules/AutoPlacer", {
        "@constants/items": { LIST_ID_MAP: { PIT_TRAP: 15 } },
        "@core/Client": { __esModule: true, default: Client },
        "@core/mod/combat/core/PlacementSystem": { __esModule: true, default: PS },
        "@core/ModManager": { __esModule: true, default: ModManager },
        "@core/utils/PacketTracker": { __esModule: true, default: { request: (_t, n) => n, use() { }, freeAfterUse() { }, generation: 0 } },
        "@menu/Menu": { __esModule: true, default: { getValue: k => ({ autoPlacing: true, autoPlaceRange: "300", preplacer: false, twoTickPlacements: false })[k] } },
        "@placing/Angle": { __esModule: true, default: Angle },
        "@placing/utils/Placer": { __esModule: true, default: Placer, PlacementTypes: { NORMAL: 1, PREPLACE: 3, PREDICTIVE: 5 } },
        "@utils/geometry/getDistSq": { __esModule: true, default: getDistSq }
    }).default;

    PlacementSystem.reset();
    ModManager.tick = 300;
    const me = { health: 100, items: [0, 3, 6, 10, 15], real_position: { x: 0, y: 0 } };
    Client.player = me;
    ModManager.enemyData.nearest = { real_position: { x: 150, y: 0 } };
    const a = Object.assign(new Angle(85, 0, 50, 0, 15), { tag: "trapA", spikeTick: false, appleInsta: false, shameGrind: false });
    const b = Object.assign(new Angle(0, 85, 50, Math.PI / 2, 15), { tag: "trapB", spikeTick: false, appleInsta: false, shameGrind: false });
    const c = Object.assign(new Angle(10, 85, 50, Math.PI / 2, 15), { tag: "trapC-overlapsB", spikeTick: false, appleInsta: false, shameGrind: false });
    Placer.plan = [a, b, c];

    const placer = new AutoPlacer();
    placer.preStart(me);
    // MultiTrapRingPlacer (or a macro) places on trapA's spot after planning, same tick
    PlacementSystem.recordPlacement(90, 10, 50, 15);
    placer.execute(me);
    assert.deepEqual(placedIds, ["0,85", "10,85"],
        "planned spot taken later in the tick is skipped; the placer's own deliberate overlap (fallback) is kept");
}

// ---------- AutoMiller (real): a blocked spot no longer blocks the other two ----------
{
    const tried = [];
    let blocked = new Set();
    const PS = {
        totalPlacements: 0,
        checkPlace: (_id, angle) => { const k = angle.toFixed(3); tried.push(k); return !blocked.has(k); }
    };
    const player = { items: [0, 3, 6, 10], itemCounts: [], real_position: { x: 500, y: 500 } };
    const ClientMock = { player, getItemLimit: () => Infinity };
    const Miller2 = loadTs("core/mod/combat/placing/modules/AutoMiller", {
        "@constants/items": { __esModule: true, default: { list: { 10: { group: { id: 3 } } } } },
        "@core/Client": { __esModule: true, default: ClientMock },
        "@core/mod/combat/core/AttackManager": { __esModule: true, default: { hasCurrentAttack: () => false, hasPendingAttack: () => false } },
        "@core/mod/combat/core/AutoPusher": { __esModule: true, default: { autoPushing: false } },
        "@core/mod/combat/core/CombatController": { __esModule: true, default: { attackState: { confirm: false }, manualAutoGather: false } },
        "@core/mod/combat/core/PlacementSystem": { __esModule: true, default: PS },
        "@core/mod/defense/defense-modules/MovementManager": { __esModule: true, default: { getMoveDir: () => 0 } },
        "@core/mod/defense/DefenseSystem": { __esModule: true, default: { alreadyHealed: false, state: { totalDamage: 0 } } },
        "@core/ModManager": { __esModule: true, default: ModManager },
        "@core/utils/PacketTracker": { __esModule: true, default: { request: (_t, n) => n } },
        "@utils/geometry/getDistSq": { __esModule: true, default: getDistSq }
    }).default;
    Miller2.data.status = true;
    blocked = new Set([Math.PI.toFixed(3)]); // straight behind us is taken
    Miller2.main();
    assert.equal(tried.length, 3, "all three mill spots are tried");
    assert.equal(Miller2.data.x, 500, "two mills placed: position recorded");

    tried.length = 0;
    player.real_position = { x: 1000, y: 500 };
    blocked = new Set(tried.concat([Math.PI, Math.PI - 1.20427718, Math.PI + 1.20427718].map(v => v.toFixed(3))));
    Miller2.main();
    assert.equal(Miller2.data.x, 500, "nothing placed: retry next tick from the same spot");
}

// ---------- CombatController (real): item still in hand forces the weapon select ----------
{
    const CC = loadTs("core/mod/combat/core/CombatController", {
        "@core/Client": { __esModule: true, default: Client },
        "@root/utils/socket/PacketMap": { __esModule: true, default: { CLIENT_TO_SERVER: { SELECT_TO_BUILD: "z", AUTO_GATHER: "K" } } },
        "@core/mod/combat/core/AttackManager": { __esModule: true, default: { currentAttackAction: undefined } },
        "@core/utils/TickArbiter": TickArbiter
    }).default;
    Client.player = { weaponIndex: 5, buildIndex: -1 };
    Client.weaponIndex = 5;
    sent.length = 0;
    CC.selectWeapon(5, true);
    assert.equal(sent.length, 0, "weapon already in hand: no packet");
    Client.player.buildIndex = 6; // a spike is still in hand (manual key or rejected place)
    CC.selectWeapon(5, true);
    assert.deepEqual(sent[0], ["z", 5, true], "item in hand: weapon is selected again");
}

// ---------- CombatController (real): a kill action does not resend a weapon already in hand ----------
{
    const activityList = [];
    const CC = loadTs("core/mod/combat/core/CombatController", {
        "@core/Client": { __esModule: true, default: Client },
        "@core/ModManager": { __esModule: true, default: { enemyData: { nearest: null }, activityList } },
        "@core/mod/defense/defense-modules/HatSystem": { __esModule: true, default: { canUseHat: () => true } },
        "@root/utils/socket/PacketMap": { __esModule: true, default: { CLIENT_TO_SERVER: { SELECT_TO_BUILD: "z", AUTO_GATHER: "K" } } },
        "@core/mod/combat/core/AttackManager": { __esModule: true, default: { currentAttackAction: undefined, stopAttackAction() { } } },
        "@core/utils/TickArbiter": TickArbiter
    }).default;
    const action = { wpnId: 5, skinData: [0, true], reason: "test", noAttack: false };
    Client.player = { weapons: [5, 10], weaponIndex: 5, buildIndex: -1, health: 100 };
    Client.weaponIndex = 5;
    sent.length = 0;
    for (let i = 0; i < 3; i++) {
        CC.beginTick();
        assert.ok(CC.manageHitAction(action), "kill action runs");
        assert.ok(CC.attackState.confirm, "kill action still hits");
        assert.ok(!CC.weaponSelectRequested, "no select: WEAPON_SELECT budget stays free");
    }
    assert.equal(sent.length, 0, "weapon in hand: 3 kill-action ticks send 0 selects (was 3)");
    action.wpnId = 10;
    CC.beginTick();
    CC.manageHitAction(action);
    assert.deepEqual(sent[0], ["z", 10, true], "other weapon: selected once");
}

// ---------- AutoBreaker (real): shared trap gate + one swing for two overlapping traps ----------
{
    const pool = { allTraps: [] };
    const menuValues = { autoBreak: true, trapBreakFirst: false };
    class GO { constructor() { this.x = 0; this.y = 0; this.id = 0; this.scale = 0; this.health = 0; this.dmg = 0; } }
    const AB = loadTs("core/mod/defense/modules/AutoBreaker", {
        "@constants/GameObject": { __esModule: true, default: GO },
        "@constants/items": { __esModule: true, default: { list: {}, weapons: {} }, LIST_ID_MAP: { PIT_TRAP: 15 }, WEAPON_ID_MAP: { KATANA: 3 } },
        "@core/Client": { __esModule: true, default: Client },
        "@core/logic/ObjectManager": { __esModule: true, default: { pool } },
        "@menu/Menu": { __esModule: true, default: { getValue: k => menuValues[k] } },
        "@utils/config/ScriptConfig": { __esModule: true, default: { GATHER_ANGLE: Math.PI / 2.6 } },
        "@utils/angle/getAngleDist": { __esModule: true, default: getAngleDist },
        "@utils/angle/getDir": { __esModule: true, default: getDir },
        "@utils/geometry/withinDist": { __esModule: true, default: withinDist }
    }).default;
    const me = { real_position: { x: 0, y: 0 }, trap: null };
    Client.player = me;
    Client.isTeam = (_p, sid) => sid === 1;

    // Gate truth table: same as the old `trap && spikes` with the toggle off.
    assert.ok(!AB.yieldsToBreaker(), "not trapped: never yields");
    me.trap = { x: 40, y: 0 };
    assert.ok(!AB.yieldsToBreaker(), "trapped, no spike, toggle off: hit modules keep running (old behavior)");
    AB.allSpikesBuffer.push({});
    assert.ok(AB.yieldsToBreaker(), "trapped next to a spike: yields (old behavior)");
    AB.allSpikesBuffer.length = 0;
    menuValues.trapBreakFirst = true;
    assert.ok(AB.yieldsToBreaker(), "Break Trap First on: yields");
    menuValues.autoBreak = false;
    assert.ok(!AB.yieldsToBreaker(), "Auto Break off: never yields (nobody would hit)");
    menuValues.autoBreak = true;
    menuValues.trapBreakFirst = false;

    const trapA = { x: 40, y: 0, health: 300, active: true, isGhost: false, ownerSID: 2 };
    const trapB = { x: 30, y: 30, health: 500, active: true, isGhost: false, ownerSID: 2 };
    const far = { x: 300, y: 0, health: 500, active: true, isGhost: false, ownerSID: 2 };
    const ally = { x: 30, y: -30, health: 500, active: true, isGhost: false, ownerSID: 1 };
    const behind = { x: -40, y: 0, health: 500, active: true, isGhost: false, ownerSID: 2 };
    const t = AB.targetObject;
    const aim = traps => { pool.allTraps = traps; t.x = trapA.x; t.y = trapA.y; t.health = trapA.health; AB.aimBetweenTraps(me, trapA); };

    aim([trapA, trapB]);
    assert.deepEqual([t.x, t.y, t.health], [35, 15, 500], "two touching traps in one arc: aim at the midpoint, hits = stronger trap");
    aim([trapA, far, ally, behind]);
    assert.deepEqual([t.x, t.y, t.health], [40, 0, 300], "far / allied / opposite-side trap: keep the single trap");
    trapB.active = false;
    aim([trapA, trapB]);
    assert.deepEqual([t.x, t.y], [40, 0], "destroyed trap is ignored");
}

// Kill checks use the enemy's real health and Soldier's x0.75, not a flat 100.
{
    const SOLDIER = 6;
    const { default: CU } = loadTs("core/mod/combat/utils/CombatUtils", { "@constants/store": { STORE_HAT_MAP: { SOLDIER_HELMET: SOLDIER } } });
    assert.ok(CU.isLethal({ health: 60, skinIndex: 0 }, 67.5), "damaged enemy: one bull hit kills below 100 dmg");
    assert.ok(!CU.isLethal({ health: 100, skinIndex: 0 }, 92.5), "full health: 92.5 is not a kill");
    assert.ok(!CU.isLethal({ health: 100, skinIndex: SOLDIER }, 120), "Soldier: 120 x .75 = 90 < 100");
    assert.ok(CU.isLethal({ health: 90, skinIndex: SOLDIER }, 120), "Soldier: 90 >= 90 kills");
    assert.ok(!CU.isLethal({ health: 0, skinIndex: 0 }, 500), "dead / unknown health: never a kill");
}

console.log("PASS: conflicts (in-flight placements, macro heal, ring re-place, AutoPlacer late overlap, AutoMiller blocked spot, item-in-hand weapon select, kill-action select dedup, trap gate, two-trap aim, lethal check)");

// A tick can commit one MOVE, but keyboard events must remain responsive.
{
    const def = value => ({ __esModule:true, default:value });
    const packets = [];
    class TestSocket {
        readyState = WebSocket.OPEN;
        sendMsg(...p) { packets.push(p); }
    }
    const client = {alive:true,player:{health:100},socket:new TestSocket(),lastMoveDir:0};
    const attack = {oneTicker:{tapMode:false}};
    const push = {autoPushing:false, moveDir:1};
    const flags = {autoPlay:false, safeWalk:false};
    const manager = {activityList:[],autoPlayMoveDir:2,enemyData:{angle:0.5}};
    const move = loadTs("core/mod/defense/defense-modules/MovementManager", {
        "@core/Client":def(client), "@core/socket/Socket":def(TestSocket),
        "@core/ModManager":def(manager), "@menu/Menu":def({getValue:k=>flags[k]}),
        "@core/mod/combat/core/AttackManager":def(attack),
        "@core/mod/combat/core/AutoPusher":def(push),
        "@ui/Hook":{Input:{keys:{}}}, "@core/utils/TickArbiter":TickArbiter,
        "@root/utils/socket/PacketMap":def({CLIENT_TO_SERVER:{MOVE:"MOVE"}})
    }).default;
    const arb = TickArbiter.default;
    arb.resetTick();
    move.main();
    client.lastMoveDir = 0.3;
    move.main();
    assert.deepEqual(packets,[["MOVE",0]], "second resolution cannot overwrite the first");
    move.onInputChange();
    client.lastMoveDir = null;
    move.onInputChange();
    assert.deepEqual(packets.slice(1),[["MOVE",0.3],["MOVE",null]]);
    flags.autoPlay = true;
    push.autoPushing = true;
    arb.resetTick();
    move.main();
    assert.equal(packets.at(-1)[1],1);
    attack.currentAttackAction = {reason:"oneTick",tickMode:"toward"};
    arb.resetTick();
    move.main();
    assert.equal(packets.at(-1)[1],0.5);
    move.checkAngleCollision = () => true;
    flags.safeWalk = true;
    arb.resetTick();
    move.main();
    assert.equal(packets.at(-1)[1],null);
    assert.ok(arb.owns(TickArbiter.ArbiterSlot.MOVE,"safeWalk"));
    move.reset();
    console.log("PASS: MOVE single commit, key-up, autoPlay, push, oneTick and Safe Walk");
}
