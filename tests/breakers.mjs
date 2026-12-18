import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

// Trap breaker (Auto Break) offline harness. Runs the real tick (ModManager.main) with the real
// CombatController, AttackManager, HatSystem, DefenseSystem, AutoBreaker, ObjectBreaker, BreakerUtils and
// PlayerCombatManager. After each tick a small server step applies our packets in send order (weapon
// select "z", hat "c", aim "D", auto-gather toggle "K") and swings when the held weapon's reload is 1.
// The swing hits every object in range inside the gather arc, like the game server.
//
// "Wasted ready tick": trapped, the breaker's weapon is ready (reload === 1) and no swing hit an object.

const noop = () => {};
const stub = () => new Proxy(function () {}, {
    get: (t, k) => k === "__esModule" ? false : (k in t ? t[k] : (t[k] = stub())),
    apply: noop, construct: () => ({})
});
const compiled = new Map();
const compile = file => {
    let code = compiled.get(file);
    if (!code) compiled.set(file, code = transformSync(readFileSync(file, "utf8"), { loader: "ts", format: "cjs" }).code);
    return code;
};

const TICK_MS = 111;

// threat: damage the healer counts (DefenseSystem.state.totalDamage). tankExtra: worst case on Tank Gear the healer
// does not count (state.tankExtra, e.g. a Bull Polearm one step out of plain reach).
function fixture({ weapons, ownsTank = true, enemy = null, spikeAt = null, trapAt = 0, threat = 0, tankExtra = 0, proj = [], hp = 100, envHat = null, options: extra = {}, modules = [], loadModules = [], sureKill = false }) {
    const imports = {};
    function provide(name, value, named = {}) {
        Object.assign(imports[name] ??= {}, { __esModule: true, default: value }, named);
        return value;
    }
    function load(path) {
        const name = path.split("/").pop();
        const mod = { exports: {} };
        new Function("module", "exports", "require", compile("mod-source/src/" + path + ".ts"))(
            mod, mod.exports, id => imports[id.split("/").pop()] ?? stub());
        provide(name, mod.exports.default, mod.exports);
        return imports[name];
    }

    const sent = [];
    const options = { autoBreak: true, walkBreaker: true, defensiveHatSwitching: true, usePatternRec: true, ...extra };
    for (const key of ["AutoBuyer", "ModManager", "CombatController", "HatSystem", "AttackManager", "AutoHealer", "DefenseSystem",
        "AutoBreaker", "ObjectBreaker", "BreakerUtils", "PlayerCombatManager"])
        provide(key, null);

    const store = load("utils/constants/store");
    const itemsModule = load("utils/constants/items");
    const items = itemsModule.default;
    const { WEAPON_ID_MAP, LIST_ID_MAP } = itemsModule;
    provide("scriptConfiguration.json", JSON.parse(readFileSync("mod-source/src/utils/utils/config/scriptConfiguration.json", "utf8")));
    const config = load("utils/utils/config/ScriptConfig");
    for (const path of ["geometry/getDistSq", "geometry/getMagSq", "geometry/withinDist", "geometry/placeDistance", "angle/getDir", "angle/getAngleDist"])
        load("utils/utils/" + path);
    const GameObject = load("utils/constants/GameObject").default;
    const { STORE_HAT_MAP } = store;

    // Player.getReload / getReloadSpeed / getLastReload copied from constants/Player.ts
    class Player {
        getReload(group) {
            if (group === 2) return this.reloads[53];
            return this.reloads[group === 1 ? this.weaponData.secondary : this.weaponData.primary];
        }
        getReloadSpeed(id) { return this.reloadSpeeds[id] ?? items.weapons[id].speed; }
        getLastReload(group) { return group === 1 ? this.weaponData.lastSecondaryReload : this.weaponData.lastPrimaryReload; }
    }
    provide("Player", Player);
    const newPlayer = (sid, x, ws, fields = {}) => Object.assign(new Player(), {
        sid, visible: true, items: [0], weapons: ws, weaponIndex: ws[ws.length - 1], buildIndex: -1,
        reloads: Object.fromEntries([...ws.map(w => [w, 1]), [53, 1]]), reloadSpeeds: {}, pendingHitWeapons: [],
        health: 100, maxHealth: 100, damages: [], projDamages: [], shameCount: 0, clowned: false, hitTime: -Infinity, food: 100,
        real_position: { x, y: 5000 }, next_position: { x, y: 5000 }, skins: {}, tails: {}, skinIndex: 0, tailIndex: 0,
        turretThreats: 0, next_state: { spikeDamages: 0 }, placePotential: { onMeBufferIndex: 0 }, spikeId: LIST_ID_MAP.SPIKES, trap: undefined, profilingData: { preHitAttacks: 0, latePreHitAttacks: 0, checkLateHit: false },
        weaponData: {
            primary: ws[0], secondary: ws[1] ?? -1, primaryVariant: 0, secondaryVariant: 0,
            lastPrimaryTickHit: -10, lastSecondaryTickHit: -10, lastTurretTickHit: -10,
            lastPrimaryReload: 1, lastSecondaryReload: 1
        }
    }, fields);

    const player = newPlayer(1, 1000, weapons, { skins: { [STORE_HAT_MAP.SOLDIER_HELMET]: true, [STORE_HAT_MAP.TANK_GEAR]: ownsTank, [STORE_HAT_MAP.BULL_HELMET]: true, [STORE_HAT_MAP.EMP_HELMET]: true } });
    player.skinIndex = STORE_HAT_MAP.SOLDIER_HELMET;
    player.projDamages = proj;
    player.health = hp;
    const client = provide("Client", {
        player, alive: true, mySID: 1, weaponIndex: player.weaponIndex, socket: { sendMsg: (...p) => sent.push(p) },
        isFriendly: sid => sid === 1, isTeam: (p, sid) => sid === p.sid
    });

    // World: an enemy pit trap under us, optionally a spike next to us
    const objects = [];
    const addObject = (listId, x, y, ownerSID) => {
        const obj = new GameObject(x, y, 0, items.list[listId].scale, 1, listId, ownerSID);
        obj.sid = 100 + objects.length;
        objects.push(obj);
        return obj;
    };
    const trap = addObject(LIST_ID_MAP.PIT_TRAP, 1000 + 10 * Math.cos(trapAt), 5000 + 10 * Math.sin(trapAt), 2);
    const spike = spikeAt === null ? null : addObject(LIST_ID_MAP.SPIKES, 1000 + 80 * Math.cos(spikeAt), 5000 + 80 * Math.sin(spikeAt), 2);
    const pool = { allTraps: [], allSpikes: [], closeObjects: objects, populate() {
        this.allTraps = objects.filter(o => o.active && o.trap);
        this.allSpikes = objects.filter(o => o.active && o.dmg);
    }, placementCandidates: () => objects.filter(o => o.active),
    // DefenseUtils.isInLineOfSight: projectile blockers in the ray box (all fixture objects are candidates)
    queryBox: () => objects.filter(o => o.active) };
    provide("ObjectManager", { pool });

    provide("Hook", {}, { Input: { keys: {}, getAttackDir: () => 0 } });
    provide("Menu", { getValue: k => options[k], addChatLog: noop });
    provide("PacketMap", { CLIENT_TO_SERVER: { SELECT_TO_BUILD: "z", STORE: "c", AUTO_GATHER: "K", SEND_HIT: "F", SEND_AIM: "D" } });
    provide("TickProfiler", { enabled: false });
    provide("PacketRecorder", { isRecording: () => false });
    provide("MovementManager", { main: noop, getMoveDir: () => null });
    provide("PlacementSystem", { AutoPlacer: { preStart: noop, releasePlan: noop, potentialPreplacements: { tick: -1 } }, main: noop, flushWeaponReselect: noop, aimDirty: false, tryPlace: () => false });
    provide("PingTracker", { getCurrentPing: () => 55, getSmoothedPing: () => 55 });
    provide("PacketTracker", { request: () => 1, free: noop, keepFood: noop, allocate: noop, adjustFoodAllocation: noop, TOTAL_FOOD: 4 });
    provide("AutoPusher", { AUTO_PUSH_DISTANCE: 70, autoPushing: false, main: noop });
    provide("AngleFinder", { compute: () => 0, angleBuffer: [] });
    provide("ObjectUtils", { getSpikeBounceArc: () => 0, spikeArcBuffer: [] });
    provide("PlayerStateManager", { placementMap: new Map([[1, 1], [2, 0]]), updatesBefore: (a, b) => a !== undefined && b !== undefined && a < b });
    provide("CombatUtils", { canAttack: () => true, isAttackPrimary: () => true, isAntiBullablePrimary: () => false });
    provide("MovementPhysicsSimulator", { simulate: () => ({ spikesHit: 3, oneTicked: sureKill }) });

    load("core/utils/TickArbiter");
    const pcm = load("core/logic/players/core/PlayerCombatManager");
    load("core/mod/defense/utils/BreakPlanner");
    // Real reload / reach rules for AutoBreaker.breakerTankRisk (DefenseSystem's own scan stays stubbed below).
    load("core/mod/defense/utils/HealerUtils");
    load("core/mod/defense/utils/DefenseUtils");
    const breakerUtils = load("core/mod/defense/utils/BreakerUtils");
    const objectBreaker = load("core/mod/defense/modules/ObjectBreaker");
    const autoBreaker = load("core/mod/defense/modules/AutoBreaker");
    const core = "core/mod/combat/core/";
    load(core + "AttackQueuePool");
    const attacks = load(core + "AttackManager").default;
    const combat = load(core + "CombatController").default;
    const hats = load("core/mod/defense/defense-modules/HatSystem").default;
    load("core/mod/defense/defense-modules/AutoHealer");
    const defense = load("core/mod/defense/DefenseSystem").default;
    load("core/mod/utils/AutoBuyer");
    const mod = load("core/ModManager").default;
    for (const path of loadModules) load(path);

    mod.updateObjects = mod.autoPlayMovement = mod.postTick = noop;
    mod.updateStates = () => {
        // PlayerStateManager.checkPlayer: trapped while within 50.5 of an active enemy trap
        player.trap = pool.allTraps.find(t => Math.hypot(t.x - player.real_position.x, t.y - player.real_position.y) <= 50.5);
    };
    // envHat: a hat the environment scan forces for a concrete threat (spike combo, projectiles), before the healer.
    defense.scanEnvironment = () => { defense.state.totalDamage = threat; defense.state.tankExtra = tankExtra; if (envHat !== null) defense.skinIndex = envHat; };
    defense.considerProjectiles = noop;
    attacks.moduleList = modules.map(m => typeof m === "function" ? m(imports) : m);

    const others = [];
    if (enemy) {
        const e = newPlayer(2, 1000 + enemy.dist, enemy.weapons, { skinIndex: STORE_HAT_MAP.SOLDIER_HELMET, getSimulationState: () => ({}) });
        others.push(e);
        Object.assign(mod.enemyData, { nearest: e, nearby: [e], all: [e], angle: 0 });
    }

    const server = { autoGather: false, aim: 0 };
    const variants = config.default.WEAPON_VARIANTS;
    function swing() {
        const w = player.weaponIndex;
        const wpn = items.weapons[w];
        const variant = w < 9 ? player.weaponData.primaryVariant : player.weaponData.secondaryVariant;
        const hatMult = player.skinIndex === STORE_HAT_MAP.TANK_GEAR ? 3.3 : 1;
        const damage = wpn.dmg * (variants[variant]?.val ?? 1) * (wpn.sDmg ?? 1) * hatMult;
        const hit = [];
        for (const obj of objects) {
            if (!obj.active) continue;
            const dist = Math.hypot(obj.x - player.real_position.x, obj.y - player.real_position.y);
            const dir = Math.atan2(obj.y - player.real_position.y, obj.x - player.real_position.x);
            let diff = Math.abs(dir - server.aim) % (Math.PI * 2);
            if (diff > Math.PI) diff = Math.PI * 2 - diff;
            if (dist - obj.scale > wpn.range || diff > config.default.GATHER_ANGLE) continue;
            obj.health -= damage;
            if (obj.health <= 0) obj.active = false;
            hit.push(obj);
        }
        // what the mod learns from the gather animation (GatherAnimationEvent.run)
        pcm.default.update(player, w, undefined, true);
        player.reloads[w] = 0;
        player.pendingHitWeapons.push(w);
        return hit;
    }

    function serverStep() {
        for (const p of sent) {
            if (p[0] === "z") {
                if (p[2]) { player.weaponIndex = p[1]; player.buildIndex = -1; } else player.buildIndex = p[1];
            } else if (p[0] === "c" && !p[1]) {
                if (p[3]) player.tailIndex = p[2]; else player.skinIndex = p[2];
            } else if (p[0] === "K") server.autoGather = !server.autoGather;
            else if (p[0] === "D") server.aim = p[1];
        }
        const w = player.weaponIndex;
        if (!server.autoGather || player.buildIndex !== -1 || player.reloads[w] !== 1) return null;
        return swing();
    }

    function tick() {
        sent.length = mod.activityList.length = 0;
        mod.tick++;
        mod.serverTick++;
        pcm.default.updateReloads(player, TICK_MS);
        for (const e of others) pcm.default.updateReloads(e, TICK_MS);
        mod.main();
        assert.deepEqual(mod.stepErrorCounts, {}, "tick steps must not throw");
        const trapped = !!player.trap;
        const group = autoBreaker.default.currentBestGroup;
        const ready = trapped && player.getReload(group) === 1;
        const activity = mod.activityList.join(",");
        const packets = sent.map(p => p[0]).join("");
        const hit = serverStep();
        return { trapped, ready, group, hit, swung: hit !== null, activity, packets, hat: player.skinIndex, weapon: player.weaponIndex };
    }

    return { imports, items, WEAPON_ID_MAP, LIST_ID_MAP, STORE_HAT_MAP, options, player, client, trap, spike, objects, mod, attacks, combat, hats, defense, autoBreaker: autoBreaker.default, objectBreaker: objectBreaker.default, breakerUtils: breakerUtils.default, pcm: pcm.default, others, tick };
}

// Play up to `ticks` ticks trapped. Returns wasted ready ticks, swings, the tick the trap broke and the longest
// run of ready ticks without a swing that hit something.
function play(setup, ticks = 80) {
    const f = fixture(setup);
    const log = [];
    let wasted = 0, swings = 0, brokeAt = -1, gap = 0, maxGap = 0;
    for (let i = 0; i < ticks; i++) {
        const r = f.tick();
        log.push(r);
        if (r.hit?.length) swings++;
        if (r.ready && !r.hit?.length) { wasted++; maxGap = Math.max(maxGap, ++gap); } else if (r.hit?.length) gap = 0;
        if (!f.trap.active) { brokeAt = i; break; }
    }
    return { f, log, wasted, swings, brokeAt, maxGap };
}

const W = { GH: 10, POLEARM: 5, KATANA: 3 };
{
    const probe = fixture({ weapons: [5, 10] });
    W.GH = probe.WEAPON_ID_MAP.GREAT_HAMMER;
    W.DAGGERS = probe.WEAPON_ID_MAP.DAGGERS;
    W.POLEARM = probe.WEAPON_ID_MAP.POLEARM;
    W.KATANA = probe.WEAPON_ID_MAP.KATANA;
}

// Finalization consumes confirm. A second pass must not toggle the attack back off.
{
    const { combat, mod, imports, STORE_HAT_MAP: H } = fixture({ weapons: [W.KATANA, W.GH] });
    const arbiter = imports.TickArbiter.default;
    let toggles = 0;
    combat.sendAutoGather = () => { toggles++; };
    combat.beginTick();
    combat.requestHat(H.TANK_GEAR, "spam");
    combat.requestHat(H.SOLDIER_HELMET, "escape");
    combat.requestHat(H.TANK_GEAR, "escape");
    assert.equal(combat.skinIndex, H.SOLDIER_HELMET, "escape wins, equal priority keeps first");
    combat.hitOnce();
    mod.resolveAttackState();
    assert.equal(toggles, 1);
    assert.equal(combat.attackState.confirm, false);
    arbiter.resetStats();
    mod.resolveAttackState();
    assert.equal(toggles, 1, "profiler reset cannot reopen an already resolved attack");
    assert.equal(combat.attackState.status, true);
    arbiter.resetTick();
    combat.beginTick();
    assert.equal(combat.skinIndex, H.IGNORE);
    combat.manualAutoGather = true;
    combat.suppressAttack();
    combat.hitOnce();
    mod.resolveAttackState();
    assert.equal(toggles, 2, "suppression overrides manual and automatic attacks");
    assert.equal(combat.attackState.status, false);
    arbiter.resetTick();
    combat.beginTick();
    mod.resolveAttackState();
    assert.equal(toggles, 3, "manual gather resumes on the following tick");
    combat.reset();
    assert.equal(combat.manualAutoGather, false);
    assert.equal(combat.attackState.status, false);
    console.log("PASS: attack finalization, priority, profiler isolation and reset");
}

{
    const f = fixture({ weapons: [W.KATANA, W.GH] });
    const { combat, client, mod, imports } = f;
    const { default: arbiter, ArbiterSlot: slot } = imports.TickArbiter;
    const sends = [];
    client.socket.sendMsg = (...args) => sends.push(args);
    const choose = combat.planCombat;
    combat.planCombat = () => {
        combat.selectWeapon(W.GH, true);
        combat.currentMode = "autobreak";
        combat.selectWeapon(W.KATANA, true);
        combat.selectWeapon(W.GH, true);
        assert.equal(sends.length, 0, "no premature packet");
    };
    combat.main();
    assert.deepEqual(sends, [["z", W.KATANA, true]], "only highest-priority first weapon is sent");
    assert.equal(arbiter.value(slot.HELD_ITEM), W.KATANA);
    arbiter.resetTick();
    combat.beginTick();
    combat.planCombat = () => {
        combat.selectWeapon(W.GH, true);
        throw Error("planned test failure");
    };
    assert.throws(() => combat.main(), /planned test failure/);
    assert.equal(sends.length, 1, "failed plan must not send a staged weapon");
    assert.equal(arbiter.value(slot.HELD_ITEM), undefined, "failed weapon request withdrawn");
    combat.planCombat = choose;
    combat.selectWeapon();
    assert.deepEqual(sends.at(-1), ["z", W.KATANA, true], "post-placement reselect still works");
}
const ENEMY = () => ({ dist: 90, weapons: [W.POLEARM, W.GH] });
const cases = {
    "no enemy near (GH + Polearm)": { weapons: [W.POLEARM, W.GH] },
    "one-shot enemy near, defense lets Tank, no spike": { weapons: [W.POLEARM, W.GH], enemy: ENEMY() },
    "one-shot enemy near, defense lets Tank, adjacent spike": { weapons: [W.POLEARM, W.GH], enemy: ENEMY(), spikeAt: Math.PI / 2 },
    "summed threat forces Soldier, real risk non-lethal": { weapons: [W.POLEARM, W.GH], enemy: ENEMY(), threat: 110 },
    "Tank Gear not owned": { weapons: [W.POLEARM, W.GH], ownsTank: false },
    "Great Hammer + Katana (double hit)": { weapons: [W.KATANA, W.GH] },
    "Great Hammer + Polearm": { weapons: [W.POLEARM, W.GH] }
};
// Suspect 1: a kill module (real AutoAttacker; its knockback sim says the enemy would hit 3 spikes) while trapped
const AUTO_ATTACKER = {
    trapAt: Math.PI, // trap centre behind us: a swing at the enemy (angle 0) misses it
    options: { "attackFactoringKB:hits": true },
    loadModules: ["core/mod/utils/ModModule", "core/mod/combat/utils/CombatModule", "core/mod/combat/modules/AutoAttacker"],
    modules: [i => new i.AutoAttacker.default()]
};
const attackerCases = {
    "AutoAttacker active, GH + Polearm": { weapons: [W.POLEARM, W.GH], enemy: ENEMY(), ...AUTO_ATTACKER },
    "AutoAttacker active, GH + Katana": { weapons: [W.KATANA, W.GH], enemy: ENEMY(), ...AUTO_ATTACKER },
    "AutoAttacker active, Polearm only": { weapons: [W.POLEARM], enemy: ENEMY(), ...AUTO_ATTACKER },
    "AutoAttacker active, Katana only": { weapons: [W.KATANA], enemy: ENEMY(), ...AUTO_ATTACKER },
    "AutoAttacker active, Katana only, sure kill": { weapons: [W.KATANA], enemy: ENEMY(), ...AUTO_ATTACKER, sureKill: true },
    "Break Trap First on, Polearm only": { weapons: [W.POLEARM], enemy: ENEMY(), ...AUTO_ATTACKER, options: { ...AUTO_ATTACKER.options, trapBreakFirst: true } }
};
const extraCases = {
    "GH + Katana, summed threat forces Soldier": { weapons: [W.KATANA, W.GH], enemy: ENEMY(), threat: 110 },
    "GH + Katana, enemy near, adjacent spike": { weapons: [W.KATANA, W.GH], enemy: ENEMY(), spikeAt: Math.PI / 2 },
    // A Soldier forced by a concrete threat (envHat), a forced EMP, or a real lethal risk on low health: never Tank.
    "concrete threat forces Soldier": { weapons: [W.POLEARM, W.GH], enemy: ENEMY(), threat: 110, envHat: 6, lethal: true },
    "GH + Katana, concrete threat forces Soldier": { weapons: [W.KATANA, W.GH], enemy: ENEMY(), threat: 110, envHat: 6, lethal: true },
    "forced EMP": { weapons: [W.POLEARM, W.GH], enemy: ENEMY(), threat: 110, envHat: 22, lethal: true },
    "low HP, real risk lethal": { weapons: [W.POLEARM, W.GH], enemy: ENEMY(), hp: 60, lethal: true },
    "Dagger only": { weapons: [7] },
    "Hammer + Dagger": { weapons: [7, W.GH] },
    "Dagger attacker": { weapons: [7], enemy: ENEMY(), ...AUTO_ATTACKER },
    "Polearm only, no enemy": { weapons: [W.POLEARM] },
    "Katana only, no enemy": { weapons: [W.KATANA] }
};
Object.assign(cases, attackerCases, extraCases, {
    // The healer does not force Soldier, but Tank Gear is unsafe.
    // The breaker sees a 35 shot landing plus the Bull Polearm / Turret in reach: 105 on 100 HP.
    "GH + Katana, Tank risk only": { weapons: [W.KATANA, W.GH], enemy: ENEMY(), threat: 25, tankExtra: 79.65, proj: [35], lethal: true },
    "Tank risk only (Bull Polearm + shot in flight)": { weapons: [W.POLEARM, W.GH], enemy: ENEMY(), threat: 25, tankExtra: 79.65, proj: [35], lethal: true },
});

// A ready Dagger can finish twice faster than charging an empty secondary.
{
    const f = fixture({ weapons: [7, W.GH] });
    f.player.reloads[W.GH] = 0;
    f.trap.health = f.breakerUtils.getObjectDamage(f.player, 0) * 1.5;
    const first = f.tick();
    assert.equal(first.weapon, 7);
    assert.ok(first.hit?.length && f.trap.active);
    for (let i = 0; i < 3 && f.trap.active; i++) f.tick();
    assert.ok(!f.trap.active, "held primary must finish before the empty Hammer");
}
if (process.argv.includes("--stress")) {
    let total = 0;
    for (const setup of Object.values(cases)) {
        const f = fixture(setup);
        f.trap.health = 1e9;
        for (let i = 0; i < 5000; i++) {
            const r = f.tick();
            assert.ok(r.trapped && Number.isFinite(f.trap.health));
            assert.ok(!setup.lethal || r.hat !== 40);
            assert.ok(!r.packets.includes("KK"));
            total++;
        }
    }
    console.log("PASS sustained breaker ticks", total);
}
const report = process.argv.includes("--report");
if (process.argv.includes("--bench")) {
    // Times the real ModManager.main tick only (the harness server step is excluded).
    // Add node --trace-gc to count garbage collections over the same ticks.
    const benches = {
        "trapped, enemy near, spike, AutoAttacker": { weapons: [W.POLEARM, W.GH], enemy: ENEMY(), spikeAt: Math.PI / 2, ...AUTO_ATTACKER },
        "trapped, no enemy": { weapons: [W.POLEARM, W.GH] }
    };
    for (const [name, setup] of Object.entries(benches)) {
        const f = fixture(setup);
        // Sustained load only. Normal HP would let warmup silently remove the trap.
        f.trap.health = 1e9;
        const main = f.mod.main.bind(f.mod), samples = [];
        let timing = false;
        f.mod.main = () => {
            const t = performance.now();
            main();
            if (timing) samples.push(performance.now() - t);
        };
        for (let i = 0; i < 300; i++) f.tick();
        timing = true;
        for (let i = 0; i < 3000; i++) {
            const sample = f.tick();
            assert.ok(sample.trapped && f.trap.active, "benchmark lost its active trap");
        }
        assert.equal(samples.length, 3000);
        samples.sort((a, b) => a - b);
        const q = p => (samples[Math.ceil(samples.length * p) - 1] * 1000).toFixed(1);
        console.log(`tick bench (${name}), 3000 ticks, µs p50/p95/p99/max: ${q(.5)} / ${q(.95)} / ${q(.99)} / ${q(1)}`);
    }
    process.exit(0);
}
const results = {};
for (const [name, setup] of Object.entries(cases)) {
    const r = play(setup);
    results[name] = r;
    if (report) {
        console.log(`\n== ${name}: wasted ${r.wasted}, swings ${r.swings}, broke at tick ${r.brokeAt}, longest ready gap ${r.maxGap}`);
        r.log.forEach((t, i) => console.log(String(i).padStart(2), t.ready ? "READY" : "     ", "g" + t.group, "w" + t.weapon, "hat" + t.hat,
            t.hit?.length ? "HIT " + t.hit.map(o => o.name).join("/") : t.swung ? "SWING(no object)" : "    ", t.packets.padEnd(6), t.activity));
    }
}
if (report) process.exit(0);

const hitTicks = r => r.log.flatMap((t, i) => t.hit?.length ? [i] : []);
const line = (name, r) => `${name}: wasted ${r.wasted}, swings ${r.swings}, broke at tick ${r.brokeAt}, longest ready gap ${r.maxGap}`;

// Rule 1: no threat, so no ready tick may pass without a hit.
for (const name of ["no enemy near (GH + Polearm)", "one-shot enemy near, defense lets Tank, no spike", "Tank Gear not owned",
    "Great Hammer + Katana (double hit)", "Great Hammer + Polearm", "Polearm only, no enemy", "Katana only, no enemy",
    "Hammer + Dagger"]) {
    assert.equal(results[name].wasted, 0, `${name}: wasted ready ticks`);
    console.log("PASS: " + line(name, results[name]));
}

// Rule 2: with a threat, at most 1 wasted ready tick per hit, and the breaker hits (trap, or the spike next to us)
// by the third ready tick in a row.
for (const name of ["one-shot enemy near, defense lets Tank, adjacent spike", "summed threat forces Soldier, real risk non-lethal",
    "GH + Katana, summed threat forces Soldier", "GH + Katana, enemy near, adjacent spike",
    "AutoAttacker active, GH + Polearm", "AutoAttacker active, GH + Katana", "Break Trap First on, Polearm only", "AutoAttacker active, Katana only"]) {
    const r = results[name];
    assert.ok(r.swings > 0 && r.wasted <= r.swings, `${name}: wasted ${r.wasted} > hits ${r.swings}`);
    assert.ok(r.maxGap <= 2, `${name}: ${r.maxGap} ready ticks in a row without a hit`);
    console.log("PASS: " + line(name, r));
}

// Tank rule: Tank Gear when it saves a hit, Soldier for the finishing hit (500 HP: 247.5 + 247.5 + a 75 Soldier hit).
{
    const r = results["no enemy near (GH + Polearm)"];
    const hats = hitTicks(r).map(i => r.log[i].hat);
    assert.deepEqual(hitTicks(r), [0, 5, 10], "GH hits every 5 ticks from the first ready tick");
    assert.deepEqual(hats, [40, 40, 6], "Tank Gear on the hits it saves, Soldier on the last one");
    assert.equal(r.brokeAt, 10);
    assert.ok(!results["Tank Gear not owned"].log.some(t => t.hat === 40), "never Tank Gear when it is not owned");
    console.log("PASS: Tank Gear only on hits it saves, never when not owned");
}

// Double hit: the Katana chip right after a Great Hammer hit breaks the trap one cycle early.
{
    const r = results["Great Hammer + Katana (double hit)"];
    assert.ok(r.brokeAt !== -1 && r.brokeAt <= 5, `GH + Katana broke at tick ${r.brokeAt}`);
    assert.ok(r.log.some(t => t.hit?.length && t.weapon === W.KATANA), "Katana chip hit the trap");
    console.log("PASS: GH + Katana double hit breaks the trap by tick 5");
    const d = results["Hammer + Dagger"];
    assert.ok(d.brokeAt !== -1 && d.brokeAt <= 6, `GH + Daggers broke at tick ${d.brokeAt}`);
    assert.ok(d.log.some(t => t.hit?.length && t.weapon === W.DAGGERS), "Daggers chip hit the trap");
    console.log("PASS: GH + Daggers double hit breaks the trap by tick 6");
    // With the Great Hammer, the trap breaker's primary helper is Katana or Daggers only (Polearm needs poison +
    // 4 shame, the spike-defense double hit kept from before).
    for (const name of ["no enemy near (GH + Polearm)", "Great Hammer + Polearm", "Tank risk only (Bull Polearm + shot in flight)"])
        assert.ok(!results[name].log.some(t => t.hit?.length && t.weapon === W.POLEARM), `${name}: Polearm is not a chip weapon`);
    console.log("PASS: Polearm never chips the trap next to a Great Hammer");
}

// Lethal exposure (concrete threat, forced EMP, real risk at or above health): no Tank, no wasted ready tick.
for (const name of ["concrete threat forces Soldier", "GH + Katana, concrete threat forces Soldier", "forced EMP", "low HP, real risk lethal"]) {
    const r = results[name];
    assert.deepEqual(hitTicks(r), [0, 5, 10, 15, 20, 25, 30], name);
    assert.equal(r.wasted, 0, name);
    assert.ok(r.log.every(t => t.hat !== 40), `${name}: never wear Tank under lethal pressure`);
    assert.ok(!r.log.some(t => t.activity.includes("tankHoldOff")), `${name}: no tankHoldOff`);
}
console.log("PASS: concrete Soldier, forced EMP and low HP keep Soldier hits on every ready tick");

// Aggressive TrapBreaker: a Soldier forced only by the summed worst case (110 on 100 HP) while the real risk
// (one Bull Polearm or Turret = 70) is below health gives way to Tank Gear on the swing: 3 Hammer hits, not 7.
for (const name of ["summed threat forces Soldier, real risk non-lethal", "GH + Katana, summed threat forces Soldier"]) {
    const r = results[name];
    assert.equal(r.wasted, 0, name);
    assert.ok(r.brokeAt !== -1 && r.brokeAt <= 10, `${name}: broke at tick ${r.brokeAt}`);
    assert.ok(r.log.some(t => t.hit?.length && t.hat === 40), `${name}: Tank Gear on a hit`);
    assert.ok(r.log.some(t => t.activity.includes("breakerTankOverride")), `${name}: override logged`);
}
console.log("PASS: summed-threat Soldier gives way to Tank Gear on breaker swings");

// The trap is broken by someone else mid-escape: the breaker lets go on the next tick, no stale target, no throw.
{
    const f = fixture({ weapons: [W.POLEARM, W.GH] });
    assert.ok(f.tick().hit?.includes(f.trap), "first Hammer hit on the trap");
    f.trap.active = false;
    for (let i = 0; i < 6; i++) {
        const t = f.tick();
        assert.ok(!t.trapped && !t.activity.includes("autoBreak"), `tick ${i}: no trap, breaker off (${t.activity})`);
        assert.ok(!t.hit?.length, `tick ${i}: nothing left to hit`);
    }
    console.log("PASS: trap broken by someone else: breaker stops the next tick");
}
{
    const f = fixture({ weapons: [W.POLEARM, W.GH] });
    f.hats.canUseHat = id => id !== 40;
    const trace = Array.from({length: 8}, () => f.tick());
    assert.deepEqual(hitTicks({log: trace}), [0, 5], "a denied Tank window never delays a ready Soldier hit");
}

// Tank risk the healer does not count (Bull Polearm one step out of reach + a shot in flight = 104.65 on 100 HP):
// no Tank Gear, Soldier hits on every ready tick, and no Katana chip that only costs a Hammer tick.
// Only the shot blocks Tank Gear, so a ready swing may wait one tick for it (planner: one tick of waiting vs
// Soldier now), never two in a row; this fixture keeps the shot forever, so every hit still goes out on Soldier.
for (const name of ["Tank risk only (Bull Polearm + shot in flight)", "GH + Katana, Tank risk only"]) {
    const r = results[name];
    assert.ok(r.log.every(t => t.hat !== 40), `${name}: no Tank Gear while it is unsafe`);
    assert.ok(hitTicks(r)[0] <= 1, `${name}: first hit by the second ready tick`);
    assert.ok(r.maxGap <= 1 && r.wasted <= r.swings, `${name}: one waiting tick at most (gap ${r.maxGap}, wasted ${r.wasted})`);
    // A Katana chip only fills the one waiting tick (the Hammer is ready and loses nothing).
    const chips = r.log.filter(t => t.hit?.length && t.weapon === W.KATANA).length;
    assert.ok(chips <= r.log.filter(t => t.hit?.length && t.weapon === W.GH).length, `${name}: ${chips} Katana chips`);
}
console.log("PASS: Tank risk: Soldier hits, one waiting tick at most, chips only in it");

// A new trap (new sid) starts clean: anti pre-hit memory from the last trap is dropped.
{
    const f = fixture({ weapons: [W.POLEARM, W.GH] });
    for (let i = 0; i < 20 && f.trap.active; i++) f.tick();
    assert.ok(!f.trap.active, "first trap broken");
    f.autoBreaker.antiPreHitRejects = 3;
    f.autoBreaker.lastRejectedTank = f.mod.tick;
    const GameObject = f.imports.GameObject.default;
    const next = new GameObject(f.player.real_position.x + 10, f.player.real_position.y, 0, f.items.list[f.LIST_ID_MAP.PIT_TRAP].scale, 1, f.LIST_ID_MAP.PIT_TRAP, 2);
    next.sid = 300;
    f.objects.push(next);
    // The Hammer is still reloading from the last hit: wait until it is ready, then the first ready tick must hit.
    let firstHit = -1;
    for (let i = 0; i < 12 && firstHit < 0; i++) if (f.tick().hit?.includes(next)) firstHit = i;
    assert.equal(f.mod.brainState.breakerInternal.targetSid, 300, "breaker follows the new trap");
    assert.equal(f.autoBreaker.antiPreHitRejects, 0, "anti pre-hit rejects reset on the new trap");
    assert.equal(f.autoBreaker.lastRejectedTank, -Infinity, "last Tank rejection reset on the new trap");
    assert.ok(firstHit >= 0 && firstHit <= 5, `new trap hit by the next Hammer cycle (tick ${firstHit})`);
    console.log(`PASS: new trap sid resets the breaker state; first hit on it ${firstHit} ticks later`);
}

// The server reuses object sids: a trap placed again on the broken trap's sid is a new trap (new object, full
// health). Old trap memory must not carry over (the breaker keyed it by sid before).
{
    const f = fixture({ weapons: [W.POLEARM, W.GH] });
    for (let i = 0; i < 20 && f.trap.active; i++) f.tick();
    assert.ok(!f.trap.active, "first trap broken");
    f.autoBreaker.antiPreHitRejects = 3;
    f.autoBreaker.lastRejectedTank = f.mod.tick;
    const GameObject = f.imports.GameObject.default;
    const again = new GameObject(f.player.real_position.x + 10, f.player.real_position.y, 0, f.items.list[f.LIST_ID_MAP.PIT_TRAP].scale, 1, f.LIST_ID_MAP.PIT_TRAP, 2);
    again.sid = f.trap.sid;
    f.objects.push(again);
    f.tick();
    assert.equal(f.player.trap, again, "trapped by the re-placed trap");
    assert.equal(f.autoBreaker.antiPreHitRejects, 0, "same sid, new trap: anti pre-hit rejects reset");
    assert.equal(f.autoBreaker.lastRejectedTank, -Infinity, "same sid, new trap: Tank rejection reset");
    assert.equal(f.mod.brainState.breakerInternal.targetHp, again.health, "target health is the new trap's");
    console.log("PASS: a trap re-placed on the same sid starts a clean breaker state");
}

// Hammer MISS (logs 23-22-46, trap 449, ticks 8496/8503): a delayed preplace batch sent SEND_HIT toward the enemy
// right before the server update, and the aim restore was skipped (aim already sent this tick), so the queued
// Hammer swing used the placement angle. After a delayed batch the breaker aim must go out again.
{
    const f = fixture({ weapons: [W.POLEARM, W.GH] });
    f.tick();
    const aims = [];
    const real = f.client.socket.sendMsg;
    f.client.socket.sendMsg = (type, ...data) => { if (type === f.imports.PacketMap.default.CLIENT_TO_SERVER.SEND_AIM) aims.push(data[0]); return real(type, ...data); };
    f.combat.currentMode = "autobreak";
    f.mod.updateDirection();
    assert.equal(aims.length, 0, "ordinary call: one aim per tick");
    f.mod.updateDirection(true);
    assert.deepEqual(aims, [f.autoBreaker.aimAngle], "after a delayed placement the breaker aim is restored");
    f.combat.currentMode = "none";
    f.mod.updateDirection(true);
    assert.equal(aims.length, 1, "manual aim keeps the next-tick restore (no extra packet)");
    f.client.socket.sendMsg = real;
    console.log("PASS: breaker aim restored after a delayed placement batch");
}

// Two enemy traps hold us (trap 449 log: estimate jumped 160.75 -> 452.8 -> 160.75 as the two-trap arc test
// flipped). Reported health is always our trap's; a second trap out of the shared arc is planned after it.
{
    const f = fixture({ weapons: [W.POLEARM, W.GH] });
    const GameObject = f.imports.GameObject.default;
    const p = f.player.real_position;
    // Opposite side: the midpoint is not inside both gather arcs.
    const other = new GameObject(p.x - 10, p.y, 0, f.items.list[f.LIST_ID_MAP.PIT_TRAP].scale, 1, f.LIST_ID_MAP.PIT_TRAP, 2);
    other.sid = 301;
    other.health = 452.8;
    f.objects.push(other);
    f.trap.health = 160.75;
    f.tick();
    const info = f.mod.brainState.breakerInternal;
    assert.equal(info.targetHp, 160.75, "reported health: the trap that holds us");
    assert.equal(f.imports.BreakPlanner.default.input.hp2, 452.8, "second trap planned after the first");
    console.log("PASS: two traps: own trap health reported, second trap planned sequentially");
}

// Walk breaker (not trapped, enemy trap 60 px away) with a Bull tick due on every update: under a Tank risk the
// hit goes out with Soldier, not Bull (HatSystem keeps the breaker's Soldier in "object breaking" mode before its
// Bull tick); without the risk, Tank Gear. The control run (trap out of reach) shows the Bull tick is live.
{
    const walk = (tankExtra, trapDist) => {
        const f = fixture({ weapons: [W.POLEARM, W.GH], enemy: ENEMY(), threat: 25, tankExtra });
        f.trap.x = f.player.real_position.x + trapDist;
        f.trap.y = f.player.real_position.y;
        f.player.shameCount = 1;
        const out = { hitHats: [], hats: [] };
        for (let i = 0; i < 6; i++) {
            f.player.bullTick = f.mod.serverTick + 1; // HatSystem.canTick: (serverTick - bullTick) % 9 === 0
            const t = f.tick();
            assert.ok(!t.trapped, "walk breaker case: not trapped");
            out.hats.push(t.hat);
            if (t.activity.includes("objectBreaker") && t.hit?.includes(f.trap)) out.hitHats.push(t.hat);
        }
        return { ...out, H: f.STORE_HAT_MAP };
    };
    const risky = walk(79.65, 60), safe = walk(0, 60), control = walk(0, 1000);
    const H = risky.H;
    assert.ok(control.hats.includes(H.BULL_HELMET), `control: Bull tick is live (hats ${control.hats})`);
    assert.ok(risky.hitHats.length >= 2 && risky.hitHats.every(h => h === H.SOLDIER_HELMET), `Tank risk: walk breaker hits in Soldier (${risky.hitHats})`);
    assert.ok(safe.hitHats.length >= 2 && safe.hitHats.every(h => h === H.TANK_GEAR), `no risk: walk breaker hits in Tank Gear (${safe.hitHats})`);
    console.log(`PASS: walk breaker: Soldier under Tank risk even on a Bull tick (${risky.hitHats}), Tank Gear without it (${safe.hitHats})`);
}

// Daggers out of reach of the target (65 range vs the Hammer's 75): no chip, the Hammer plans alone.
{
    const f = fixture({ weapons: [W.DAGGERS, W.GH] });
    const ab = f.autoBreaker, target = ab.targetObject, p = f.player.real_position;
    ab.useKatana = false;
    target.scale = 50;
    target.y = p.y;
    target.x = p.x + target.scale + 60;
    assert.equal(ab.chipWeapon(f.player, W.GH), W.DAGGERS, "Daggers in reach: chip");
    target.x = p.x + target.scale + 69;
    assert.equal(ab.chipWeapon(f.player, W.GH), -1, "Daggers out of reach: no chip");
    assert.ok(f.breakerUtils.getObjectAttackDistance(f.player, target, f.items.weapons[W.GH].range - 1), "the Hammer still reaches");
    console.log("PASS: Daggers out of reach never chip; the Hammer still breaks");
}
// Anti pre-hit with a spike next to us: at most one held tick before each hit.
{
    const r = results["one-shot enemy near, defense lets Tank, adjacent spike"];
    const held = r.log.filter(t => t.activity.includes("antiPreHit")).length;
    assert.ok(held <= r.swings, `antiPreHit held ${held} ticks for ${r.swings} hits`);
    console.log(`PASS: anti pre-hit holds ${held} ticks for ${r.swings} hits`);
}

// Packets: weapon (z) and hat (c) reach the server before the aim (D) and the hit toggle (K) of the same tick.
for (const [name, r] of Object.entries(results)) {
    for (const t of r.log) {
        const order = t.packets.replace(/[^zcDK]/g, "");
        assert.match(order, /^z*c*D*K?$/, `${name}: packet order ${t.packets}`);
    }
}
console.log("PASS: z and c before D and K on every tick");

// Katana only, trapped: escape first, except a hit the sim says kills (a dead enemy cannot push us into a spike).
{
    const r = results["AutoAttacker active, Katana only, sure kill"];
    assert.ok(r.log[0].ready && r.log[0].swung && !r.log[0].hit?.length, "sure kill: AutoAttacker swings at the enemy, not the trap");
    console.log("PASS: Katana only in a trap: AutoAttacker keeps a sure kill, other hits go to the breaker");
}
for (const [name, r] of Object.entries(results)) {
    if (name.endsWith(", sure kill")) continue;
    assert.ok(r.brokeAt >= 0, "trap timed out: " + name);
}
assert.equal(results["AutoAttacker active, Polearm only"].brokeAt, 32);
assert.equal(results["Break Trap First on, Polearm only"].brokeAt, 24);
assert.equal(results["Dagger attacker"].brokeAt, 16);
assert.equal(results["Hammer + Dagger"].brokeAt, 6);
const disabled = play({ ...attackerCases["AutoAttacker active, Polearm only"], options: {...AUTO_ATTACKER.options, autoBreak:false} }, 12);
assert.ok(disabled.log.every(t=>!t.activity.includes("autoBreak")), "autoBreak disabled");
console.log("PASS: breaker harness");

// Simulate equipment failure, watchdog and reset without a network connection.
{
    const f = fixture({weapons:[W.KATANA,W.GH]});
    const {mod,combat,client,imports,hats}=f;
    const {default:arb, ArbiterSlot:slot}=imports.TickArbiter;
    const sent=[];
    client.socket.sendMsg=(...args)=>sent.push(args);
    let moved=0;
    imports.MovementManager.default.main=()=>{moved++;};
    const equip=hats.main;
    const oldError=console.error;
    try {
        console.error=()=>{};
        hats.main=()=>{throw new Error("expected equipment failure")};
        mod.main();
    } finally {console.error=oldError;hats.main=equip;}
    assert.equal(mod.stepErrorCounts["HatSystem.main"],1);
    assert.equal(moved,1);
    assert.equal(combat.attackState.status,false);
    assert.ok(!sent.some(p=>p[0]==="K"));
    mod.tick++;
    mod.main();
    assert.equal(combat.attackState.status,true,"next tick recovers");
    sent.length=0;
    mod.tick++;
    mod.main(true);
    assert.equal(combat.attackState.status,false,"watchdog stops an existing attack");
    assert.equal(sent.filter(p=>p[0]==="K").length,1);
    assert.equal(arb.value(slot.HELD_ITEM),undefined);
    assert.equal(arb.value(slot.ATTACK),0);
    client.alive=false;
    sent.length=0;
    mod.main();
    assert.equal(sent.length,0);
    for(const s of Object.values(slot)) assert.equal(arb.value(s),undefined);
    console.log("PASS: equipment fault isolation, recovery, synthetic and dead ticks");
}

{
    const f=fixture({weapons:[W.KATANA,W.GH]});
    const {mod,combat,imports,client}=f;
    const {default:arb,ArbiterSlot:slot}=imports.TickArbiter;
    const order=[];
    imports.PlacementSystem.default.flushWeaponReselect=()=>order.push("flush");
    client.socket.sendMsg=type=>order.push(type);
    combat.attackState.status=true;
    combat.attackState.confirm=true;
    const prepare=mod.preTick, log=console.error;
    try {
        console.error=()=>{};
        mod.preTick=()=>{throw Error("expected preparation failure")};
        mod.main();
    } finally {mod.preTick=prepare;console.error=log;}
    assert.equal(mod.stepErrorCounts.preTick,1);
    assert.deepEqual(order,["flush","K"]);
    assert.equal(combat.attackState.status,false);
    assert.equal(combat.attackState.confirm,false);
    assert.equal(arb.value(slot.ATTACK),0);
    imports.PlacementSystem.default.reset=noop;
    imports.AutoPusher.default.reset=noop;
    imports.MovementManager.default.reset=noop;
    f.attacks.shameGrinder.reset=noop;
    mod.onDeath();
    for(const s of Object.values(slot)) assert.equal(arb.value(s),undefined);
    mod.tick++;
    mod.main();
    assert.equal(combat.attackState.status,true);
    assert.equal(arb.value(slot.ATTACK),1);
    console.log("PASS: failed preparation, weapon restore before stop, death reset and next life");
}

