import assert from "node:assert/strict";
import path from "node:path";
import vm from "node:vm";
import { buildSync } from "esbuild";

// Exercise the shipped decision and scheduling code, including PacketTracker, PingTracker,
// CombatUtils and the actual store. Replace only the rest of the game and the socket.
const root = path.resolve(import.meta.dirname, "../mod-source");
function compile(adaptive) {
    const result = buildSync({
        absWorkingDir: root,
        stdin: {
            resolveDir: root,
            contents: `
                export { default as arbiter } from "@core/utils/TickArbiter";
                export { default as hats } from "@core/mod/defense/defense-modules/HatSystem";
                export { default as packets } from "@core/utils/PacketTracker";
                export { default as ping } from "@core/mod/utils/PingTracker";
                export { default as simulation } from "@core/mod/simulation/MovementPhysicsSimulator";
                export { default as config } from "@utils/config/ScriptConfig";
                export { STORE_ACCESSORY_MAP as tails, STORE_HAT_MAP as skins } from "@constants/store";
                export { WEAPON_ID_MAP as weapons } from "@constants/items";
                export { default as packetMap } from "@root/utils/socket/PacketMap";
            `
        },
        tsconfig: "tsconfig.json", platform: "node", format: "cjs", bundle: true, write: false,
        define: { __FALCON_ADAPTIVE_ACCESSORIES__: String(adaptive) },
        external: ["@core/Client", "@core/ModManager", "@menu/Menu", "@constants/Player",
            "@core/logic/ObjectManager", "@core/logic/players/*", "@core/mod/combat/core/*", "@core/mod/defense/DefenseSystem",
            "@core/mod/defense/defense-modules/MovementManager",
            "@core/mod/defense/modules/AutoBreaker", "@core/mod/defense/utils/BreakerUtils"]
    });
    return new vm.Script(result.outputFiles[0].text);
}

const classic = compile(false);
const experiment = compile(true);
function scenario(script = experiment) {
    const sent = [];
    const options = {
        speedNearEnemy: true, defensiveHatSwitching: true, bloodWingsOptimizations: true,
        packetBudgetLimit: "80", packetBudgetStrictness: "2"
    };
    const player = {
        visible: true, tails: {}, skins: {}, tailIndex: 0, skinIndex: 0, shameCount: 0,
        real_position: { x: 0, y: 5000 }
    };
    const enemy = { real_position: { x: 220, y: 5000 } };
    const mod = { tick: 0, activityList: [], brainState: {}, enemyData: { nearest: enemy, nearby: [enemy] } };
    const attack = { antiBuller: {}, oneTicker: { getMoveHat: () => -1 } };
    const combat = { currentMode: "none", skinIndex: -1, attackState: { confirm: false } };
    const defense = { skinIndex: -1, state: { spikeThreats: 0, totalDamage: 0, sources: [] } };
    const client = { player, lastMoveDir: 0, socket: { sendMsg: (...args) => { sent.push(args); packets.add(); } } };
    const mocks = {
        Client: client,
        Menu: { getValue: id => options[id] }, ModManager: mod, AttackManager: attack,
        CombatController: combat, DefenseSystem: defense, AutoBreaker: { allSpikesBuffer: [], yieldsToBreaker: () => false, reservePrimaryForEscape: () => false, katanaEscape: () => false, isTankSafeNow: () => defense.isTankSafe() },
        MovementManager: { getMoveDir: () => client.lastMoveDir },
        ObjectManager: { pool: { simObjects: [] } }, Player: class { static copyState(p) { return { ...p }; } },
        PlayerStateManager: { placementMap: new Map() }, PlayerManager: {}, BreakerUtils: {}
    };
    const module = { exports: {} };
    script.runInNewContext({
        module, require: id => mocks[path.basename(id)],
        performance: { now: () => 1000 + mod.tick * module.exports.config.SERVER_UPDATE_SPEED }
    });
    const { hats, packets, ping, tails, skins, weapons, packetMap } = module.exports;
    const { MONKEY_TAIL: monkey, SHADOW_WINGS: shadow, BLOOD_WINGS: blood, CORRUPT_X_WINGS: cx } = tails;
    player.weapons = [weapons.KATANA];
    player.weaponData = { primary: weapons.KATANA };
    enemy.weaponData = { primary: weapons.POLEARM };
    player.tails = { [monkey]: true, [shadow]: true };
    packets.init();
    function tick(index) {
        mod.tick = index;
        sent.length = 0;
        packets.allocate();
        mod.serverTick = index;
        module.exports.arbiter.resetTick();
        hats.beginTick();
        hats.main();
        for (const [type, buy] of sent) {
            assert.equal(type, packetMap.CLIENT_TO_SERVER.STORE);
            assert.equal(buy, false);
        }
        return sent.filter(packet => packet[3]).map(packet => packet[2]);
    }
    return { tick, sent, client, player, enemy, options, attack, combat, defense, hats, skins, ping,
        simulation: module.exports.simulation, weapons, monkey, shadow, blood, cx };
}

{
    const s = scenario(classic);
    assert.deepEqual(s.tick(1), [s.monkey], "default build keeps constant speed");
    assert.deepEqual(s.tick(2), []);
    s.options.speedNearEnemy = false;
    assert.deepEqual(s.tick(3), [s.shadow]);
}
{
    // Speed Near Enemy: bullspam keeps Monkey Tail while reloading near an enemy, Shadow only on the swing tick
    const s = scenario(classic);
    s.player.tailIndex = s.monkey;
    s.combat.currentMode = "bullspam";
    assert.deepEqual(s.tick(1), [], "bullspam reload near enemy keeps Monkey Tail");
    s.attack.currentAttackAction = { skinData: [s.skins.BULL_HELMET, false] };
    assert.deepEqual(s.tick(2), [s.shadow], "bull swing tick leaves Monkey for Shadow");
    s.attack.currentAttackAction = undefined;
    s.player.tailIndex = s.shadow; // echo of the swing equip
    assert.deepEqual(s.tick(3), [s.monkey], "back to Monkey Tail while reloading");
}
for (const [name, setup] of [
    ["far enemy", s => { s.enemy.real_position.x = 351; }],
    ["toggle off", s => { s.options.speedNearEnemy = false; }],
    ["daggers", s => { s.player.weapons = [s.weapons.DAGGERS]; }]
]) {
    // Old rule kept: bullspam reload wears the combat wing
    const s = scenario(classic);
    s.player.tailIndex = s.monkey;
    s.combat.currentMode = "bullspam";
    setup(s);
    assert.deepEqual(s.tick(1), [s.shadow], `bullspam reload, ${name}: Shadow Wings`);
}
{
    const s = scenario();
    assert.deepEqual(s.tick(1), [s.shadow], "odd tick");
    assert.deepEqual(s.tick(3), [], "phase follows the tick even if a tick is skipped");
    assert.deepEqual(s.tick(4), [s.monkey]);
    s.enemy.real_position.x = 351;
    assert.deepEqual(s.tick(5), [], "far enemy while moving stays on Monkey");
    s.player.tailIndex = s.monkey;
    s.client.lastMoveDir = null;
    assert.deepEqual(s.tick(7), [], "standing still stays on Monkey (no wasted packets)");
    s.client.lastMoveDir = 0;
    s.enemy.real_position.x = 350;
    s.options.speedNearEnemy = false;
    assert.deepEqual(s.tick(6), [s.shadow], "classic toggle off");
}
for (const key of ["monkey", "shadow", undefined]) {
    const s = scenario();
    s.player.tails = key ? { [s[key]]: true } : {};
    assert.deepEqual(s.tick(0), key ? [s[key]] : []);
    assert.deepEqual(s.tick(1), []);
    s.hats.storeEquip(s.cx, true, true);
    assert.equal(s.sent.length, 0, "never send unowned equipment");
}
{
    const s = scenario();
    s.player.tailIndex = s.monkey;
    s.options.packetBudgetLimit = "22"; // below the forecast including required actions (14 now + 2x5 ahead)
    assert.deepEqual(s.tick(1), [], "no optional switch without capacity");
    s.player.skins[s.skins.SOLDIER_HELMET] = true;
    s.defense.skinIndex = s.skins.SOLDIER_HELMET;
    assert.deepEqual(s.tick(3), []);
    assert.deepEqual(s.sent.map(p => p.slice(2)), [[s.skins.SOLDIER_HELMET, false]]);
    s.attack.currentAttackAction = { skinData: [s.skins.BULL_HELMET, false] };
    assert.deepEqual(s.tick(4), [s.shadow], "required departure from Monkey uses reserved slot");
    s.hats.storeEquip(s.monkey, true, true);
    assert.equal(s.sent.length, 1);
}
{
    const s = scenario();
    s.player.tailIndex = s.monkey;
    s.player.skins[s.skins.SOLDIER_HELMET] = true;
    s.defense.skinIndex = s.skins.SOLDIER_HELMET;
    s.tick(1);
    assert.deepEqual(s.sent.map(p => p.slice(2)), [[s.skins.SOLDIER_HELMET, false], [s.shadow, true]],
        "optional exit from Monkey must follow the required hat");
    s.combat.currentMode = "bullspam";
    assert.deepEqual(s.tick(2), [s.monkey], "reload is not a hit");
    s.attack.currentAttackAction = { skinData: [s.skins.BULL_HELMET, false] };
    assert.deepEqual(s.tick(4), [s.shadow], "hit wins over even phase");
}
{
    const s = scenario();
    s.player.tails[s.blood] = s.player.tails[s.cx] = true;
    s.player.trap = {};
    assert.deepEqual(s.tick(0), [s.shadow], "trapped stays on combat wing (no wasted alternation)");
    assert.deepEqual(s.tick(1), [], "trapped next tick stays on Shadow");
    s.player.trap = null;
    s.combat.currentMode = "tankspam";
    s.client.lastMoveDir = null;
    assert.deepEqual(s.tick(2), [s.monkey], "tankspam standing uses Monkey Tail");
    s.client.lastMoveDir = 0;
    assert.deepEqual(s.tick(3), [], "tankspam walking keeps Monkey Tail");
    s.combat.currentMode = "none";
    s.player.shameCount = 4;
    s.attack.currentAttackAction = { skinData: [s.skins.BULL_HELMET, false] };
    assert.deepEqual(s.tick(4), [s.blood], "Blood Wings triggers at shame >= 4");
    s.options.antiBull = true;
    s.enemy.real_position.x = 200;
    s.player.skins[s.skins.SOLDIER_HELMET] = true;
    s.defense.skinIndex = s.skins.SOLDIER_HELMET;
    assert.deepEqual(s.tick(5), [s.cx], "Anti Bull precedes the hit");
    assert.deepEqual(s.sent.map(p => p.slice(2)), [[s.skins.SOLDIER_HELMET, false], [s.cx, true]]);
}
for (const script of [classic, experiment]) {
    const s = scenario(script);
    s.ping.update(300);
    s.player.tailIndex = s.shadow;
    assert.deepEqual(s.tick(0), [s.monkey]);
    s.attack.currentAttackAction = { skinData: [s.skins.BULL_HELMET, false] };
    assert.deepEqual(s.tick(1), [s.shadow]);
    assert.equal(s.hats.wornTail(), s.shadow); // still the old server value
    s.player.tailIndex = s.monkey; // first equip arrives late
    if (script === experiment) s.attack.currentAttackAction = undefined;
    s.combat.attackState.confirm = true;
    assert.deepEqual(s.tick(2), [], "late echo must not duplicate the second request");
    assert.deepEqual(s.tick(6), [s.shadow], "retry after the echo deadline");
    s.hats.storeEquip(s.monkey, true, true);
    assert.equal(s.sent.length, 1, "one accessory per tick even with spare capacity");
    s.hats.reset();
    assert.equal(s.hats.wornTail(), s.monkey, "death drops pending state");
    s.player.visible = false;
    assert.deepEqual(s.tick(7), []);
}
{
    // Trapped & breaking upgrades:
    // 1. Trapped while holding movement key keeps Soldier Helmet (never Booster Hat)
    const s = scenario();
    s.player.skins[s.skins.SOLDIER_HELMET] = true;
    s.player.skins[s.skins.BOOSTER_HAT] = true;
    s.player.trap = { willBreak: false };
    s.enemy.real_position.x = 500; // far enemy so shouldUseDefensiveGear is false
    s.player.real_position.y = 5000;
    s.tick(1);
    assert.ok(s.sent.some(p => !p[3] && p[2] === s.skins.SOLDIER_HELMET), "trapped equips Soldier instead of Booster");

    // 2. Trap escape tick (willBreak) pre-equips Monkey Tail for instant escape speed
    s.player.trap = { willBreak: true };
    assert.deepEqual(s.tick(2), [s.monkey], "trap willBreak switches to Monkey Tail for escape");

    // 3. Trapped with close enemy & antiBull equips Corrupt X Wings even with Tool Hammer
    s.player.weapons = [0];
    s.player.weaponData = { primary: 0 };
    s.player.tails[s.cx] = true;
    s.options.antiBull = true;
    s.enemy.real_position.x = 180;
    s.player.trap = { willBreak: false };
    assert.deepEqual(s.tick(3), [s.cx], "trapped with close enemy uses Corrupt X Wings");

    // 4. Low HP prevents self-lethal bullTick; unowned combat hat falls through to Soldier; Spike Gear + CX sync same tick
    const s2 = scenario();
    s2.player.health = 50;
    s2.player.shameCount = 3;
    s2.player.bullTick = 0;
    s2.player.skins[s2.skins.BULL_HELMET] = true;
    s2.player.skins[s2.skins.SOLDIER_HELMET] = true;
    s2.defense.state.totalDamage = 48; // 48 + 5 >= 50 HP -> must not bullTick
    assert.equal(s2.hats.canTick(false), false, "no bullTick when totalDamage + 5 >= current HP");
    s2.defense.state.totalDamage = 0;
    s2.player.health = 100;
    s2.combat.skinIndex = s2.skins.TANK_GEAR; // not owned -> must fall through to Soldier, not drop hat
    s2.enemy.real_position.x = 180;
    s2.enemy.getReload = () => 1;
    s2.enemy.getReloadSpeed = () => 700;
    s2.tick(1);
    assert.ok(s2.sent.some(p => !p[3] && p[2] === s2.skins.SOLDIER_HELMET), "unowned Tank Gear falls through to Soldier");

    const late = scenario();
    late.player.health = 90;
    late.player.skins[late.skins.SOLDIER_HELMET] = true;
    late.player.skins[late.skins.TANK_GEAR] = true;
    late.combat.currentMode = "autobreak";
    late.combat.skinIndex = late.skins.TANK_GEAR;
    late.defense.isTankSafe = () => false;
    late.tick(1);
    assert.ok(late.sent.some(p => !p[3] && p[2] === late.skins.SOLDIER_HELMET), "late threat vetoes Tank");
    assert.ok(!late.sent.some(p => !p[3] && p[2] === late.skins.TANK_GEAR));

    // Defense can change after a break request. Disabling forced hats must
    // not re-enable a dangerous automatic Tank request.
    for (const mode of ["autobreak", "autobreakspike", "object breaking", "pit object breaking", "tankspam"]) {
        for (const forced of ["off", "missing", "SOLDIER_HELMET", "EMP_HELMET", "safe"]) {
            const c = scenario();
            const H = c.skins;
            c.options.defensiveHatSwitching = forced !== "off";
            c.player.skins[H.TANK_GEAR] = true;
            c.player.skins[H.SOLDIER_HELMET] = forced !== "missing";
            c.player.skins[H.EMP_HELMET] = true;
            c.combat.currentMode = mode;
            c.combat.skinIndex = H.TANK_GEAR;
            c.defense.skinIndex = H[forced] ?? -1;
            c.defense.isTankSafe = () => forced === "safe";
            c.tick(1);
            const hats = c.sent.filter(p => !p[3]).map(p => p[2]);
            const expected = forced === "safe" ? [H.TANK_GEAR] : forced in H ? [H[forced]] : [];
            assert.deepEqual(hats, expected, mode + " / " + forced);
        }
    }

    // 5. No bullTick while trapped, and dropping Corrupt X Wings to Monkey Tail does not leave Spike Gear on
    s2.player.trap = { willBreak: false };
    assert.equal(s2.hats.canTick(false), false, "no bullTick while trapped");
    s2.player.trap = null;
    s2.combat.skinIndex = -1;
    s2.player.skins[s2.skins.SPIKE_GEAR] = true;
    s2.player.skins[s2.skins.BOOSTER_HAT] = true;
    s2.player.skinIndex = s2.skins.SPIKE_GEAR;
    s2.player.tailIndex = s2.cx;
    s2.attack.antiBuller.consider = true;
    s2.enemy.real_position.x = 260; // out of antiBull range (<=200) -> plannedAccId = Monkey Tail
    s2.tick(2);
    assert.ok(s2.sent.some(p => !p[3] && p[2] === s2.skins.BOOSTER_HAT), "leaving Corrupt X Wings drops Spike Gear");

    // 6. ObjectBreaker Soldier decision is not overridden by optional bullTick
    s2.player.shameCount = 3;
    s2.player.bullTick = 3;
    s2.player.health = 100;
    s2.player.skinIndex = 0;
    s2.combat.currentMode = "object breaking";
    s2.combat.skinIndex = s2.skins.SOLDIER_HELMET;
    s2.tick(3);
    assert.ok(s2.sent.some(p => !p[3] && p[2] === s2.skins.SOLDIER_HELMET), "ObjectBreaker Soldier is not overridden by bullTick");
    assert.ok(!s2.sent.some(p => !p[3] && p[2] === s2.skins.BULL_HELMET), "bullTick must not override ObjectBreaker Soldier");
}
console.log("PASS: actual HatSystem priorities, parity, ownership, budget, delayed echoes and death");

// Local hypothesis check only. The opponent moves in parallel, the course has no
// collisions, each equip succeeds and the next update echoes it. No server or RTT model.
function straightRun(script) {
    const s = scenario(script);
    const start = 2000;
    let state = {
        sid: 1, x: start, y: 5000, team: null, velX: 0, velY: 0, scale: 35, health: 100, maxHealth: 100,
        skinIndex: 0, tailIndex: 0, lockMove: false, weaponIndex: s.player.weapons[0],
        buildIndex: -1, slowMult: 1, spikeDamages: 0
    };
    let switches = 0;
    for (let tick = 0; tick < 90; ++tick) {
        s.player.real_position.x = state.x;
        s.enemy.real_position.x = state.x + 220;
        const equips = s.tick(tick);
        switches += equips.length;
        state.tailIndex = equips[0] ?? state.tailIndex;
        state = s.simulation.simTick(state, 0);
        s.player.tailIndex = state.tailIndex;
    }
    return { distance: state.x - start, switches };
}
const regular = straightRun(classic);
const alternating = straightRun(experiment);
assert.equal(regular.switches, 1);
assert.equal(alternating.switches, 90);
assert.ok(regular.distance > 0 && alternating.distance > 0);
console.log("Local 90-tick movement simulation (not live)", { regular, alternating });
