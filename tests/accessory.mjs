import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { transformSync } from "esbuild";

// Run the production methods with a controlled clock, player, packet history and socket.
const M = 11, S = 19, B = 18, CX = 21, NONE = 0, IGNORE = -1;
const BULL = 7, SOLDIER = 6, KATANA = 4, POLEARM = 5, DAGGERS = 7;
const Client = { socket: { sendMsg: (...packet) => sent.push(packet) } };
const ModManager = { enemyData: {}, activityList: [], brainState: {} };
const AttackManager = {};
const CombatController = { attackState: {} };
const sent = [];
let settings, lag;
const context = vm.createContext({
    Client, ModManager, AttackManager, CombatController,
    STORE_ACCESSORY_MAP: { MONKEY_TAIL: M, SHADOW_WINGS: S, BLOOD_WINGS: B, CORRUPT_X_WINGS: CX, NO_ACCESSORY: NONE, IGNORE },
    STORE_HAT_MAP: { BULL_HELMET: BULL, IGNORE },
    WEAPON_ID_MAP: { DAGGERS, POLEARM, KATANA },
    WEAPON_VARIANT_MAP: { DIAMOND: 2 },
    items: { weapons: { [DAGGERS]: { range: 65 } } },
    CombatUtils: {
        isAttackPrimary: id => id === KATANA || id === POLEARM,
        isAntiBullablePrimary: id => id === KATANA || id === POLEARM
    },
    getDistSq: (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2,
    Menu: { getValue: key => settings[key] },
    PacketMap: { CLIENT_TO_SERVER: { STORE: "store" } },
    ScriptConfig: { SERVER_UPDATE_SPEED: 111 },
    PingTracker: { getSmoothedPing: () => lag * 111, getAveragePing: () => lag * 111 },
    performance: { now: () => 1000 + ModManager.tick * 111 }
});

function load(file, name) {
    const source = fs.readFileSync(new URL("../mod-source/src/core/" + file + ".ts", import.meta.url), "utf8");
    const code = source.replace(/^import .*;$/gm, "").replace(/export (default )?/g, "");
    return vm.runInContext(transformSync(code, { loader: "ts" }).code + "\n" + name, context, { filename: file });
}
const tracker = load("utils/PacketTracker", "PacketTracker");
const hats = load("mod/defense/defense-modules/HatSystem", "HatSystem");

function setup({ owned = [M, S, B, CX], distance = 250, tick = 1, speed = true, anti = false,
    shame = 0, blood = true, trap = false, mode = "none", hit = false, action, tail = M,
    hat = IGNORE, pingTicks = 1, full = false, primary = KATANA, enemy = KATANA, variant = 0 } = {}) {
    lag = pingTicks;
    sent.length = ModManager.activityList.length = 0;
    settings = { antiBull: anti, bloodWingsOptimizations: blood, speedNearEnemy: speed,
        packetBudgetLimit: "80", packetBudgetStrictness: "2" };
    ModManager.tick = tick;
    ModManager.enemyData.nearest = distance === Infinity ? null :
        { real_position: { x: distance, y: 0 }, weaponData: { primary: enemy } };
    Client.player = {
        visible: true, trap, shameCount: shame, real_position: { x: 0, y: 0 }, weapons: [primary],
        weaponData: { primary, primaryVariant: variant }, tailIndex: tail, skinIndex: SOLDIER,
        tails: Object.fromEntries(owned.map(id => [id, true])), skins: { [SOLDIER]: true, [BULL]: true }
    };
    CombatController.currentMode = mode;
    CombatController.attackState.confirm = hit;
    AttackManager.currentAttackAction = action ?? (hit ? { skinData: [SOLDIER, false] } : undefined);
    hats.reset();
    hats.sentHatPacket = false;
    hats.fetchBestHat = () => hat;
    tracker.init();
    if (full) for (let i = 0; i < 80; i++) tracker.add();
}

function check(name, options, expected) {
    setup(options);
    assert.equal(hats.fetchBestAccessory(), expected, name);
}

const anti = { anti: true, distance: 200 };
const bull = { hit: true, action: { skinData: [BULL, false] } };
const prepare = { noAttack: true, tickMode: "to", skinData: [SOLDIER, false] };
check("Anti Bull beats breaking", { ...anti, trap: true }, CX);
check("Anti Bull beats ordinary hit", { ...anti, hit: true, shame: 4 }, CX);
check("Bull yields to Anti Bull", { ...anti, ...bull }, CX);
check("tick mode yields to Anti Bull", { ...anti, action: prepare }, CX);
check("explicit wing yields to Anti Bull", { ...anti, action: { noAttack: true, skinData: [B, true] } }, CX);
check("Anti Bull range", { ...anti, distance: 201 }, S);
check("Anti Bull requires ownership", { ...anti, owned: [M, S] }, S);
check("diamond polearm vs daggers", { ...anti, primary: POLEARM, enemy: DAGGERS, variant: 2 }, CX);
check("trapped", { trap: true, shame: 4 }, S);
for (const mode of ["autobreak", "autobreakspike", "object breaking", "pit object breaking", "tankspam"]) {
    check(mode, { mode, shame: 4 }, S);
    check(mode + " Blood fallback", { mode, owned: [M, B] }, B);
    check(mode + " Monkey fallback", { mode, owned: [M] }, M);
    check(mode + " unequip", { mode, owned: [] }, NONE);
}
check("ordinary hit", { hit: true }, S);
check("Blood at shame threshold", { hit: true, shame: 4, distance: 350 }, B);
check("Blood disabled", { hit: true, shame: 4, blood: false }, S);
check("Blood out of range", { hit: true, shame: 4, distance: 351 }, S);
check("Blood on Bull hit", { ...bull, shame: 4 }, B);
check("no combat wings on hit", { hit: true, owned: [M], trap: true }, NONE);
check("noAttack", { action: { noAttack: true, skinData: [SOLDIER, false] }, tick: 2 }, M);
check("bullspam reload", { mode: "bullspam", tick: 2 }, M);
check("near odd", {}, S);
check("near even", { tick: 2 }, M);
check("far", { distance: 351 }, M);
check("no enemy", { distance: Infinity }, M);
check("off near", { speed: false }, S);
check("off far", { speed: false, distance: 351 }, M);
check("Monkey only", { owned: [M] }, M);
check("Shadow only", { owned: [S] }, S);
check("neither", { owned: [B] }, IGNORE);
check("Anti Bull beats breaker and Blood together", { ...anti, trap: true, hit: true, shame: 5 }, CX);
check("below diamond vs daggers", { ...anti, primary: POLEARM, enemy: DAGGERS, variant: 1, tick: 2 }, M);
check("outside fighter class", { primary: DAGGERS, distance: 100, anti: true }, M);
check("Blood uses range independently of fighter class", { primary: DAGGERS, hit: true, shame: 4 }, B);
check("below Blood threshold", { hit: true, shame: 3 }, S);
check("tick mode preparation", { action: prepare, tick: 2 }, S);
check("explicit preparation", { action: { noAttack: true, skinData: [B, true] } }, B);
check("missing requested wing", { action: { noAttack: true, skinData: [B, true] }, owned: [M, S], tick: 2 }, M);
check("autogrind reload", { mode: "autogrind", tick: 2 }, M);
check("on range boundary", { distance: 350 }, S);
check("off wins over budget", { speed: false, full: true }, S);

// All four ownership bits, independent of unrelated wings and of the previous snapshot.
for (let mask = 0; mask < 16; mask++) {
    const owned = [M, S, B, CX].filter((_, i) => mask & (1 << i));
    const monkey = owned.includes(M), shadow = owned.includes(S), blood = owned.includes(B);
    const fast = monkey ? M : shadow ? S : IGNORE;
    const close = shadow ? S : fast;
    const wing = shadow ? S : blood ? B : NONE;
    check("even " + mask, { owned, tick: 2 }, fast);
    check("odd " + mask, { owned }, close);
    check("budget " + mask, { owned, full: true }, fast);
    check("off " + mask, { owned, tick: 2, speed: false }, close);
    check("far " + mask, { owned, distance: Infinity }, fast);
    check("attack " + mask, { owned, hit: true }, wing);
    check("heal " + mask, { owned, hit: true, shame: 4 }, blood ? B : wing);
    check("break " + mask, { owned, trap: true }, wing || (monkey ? M : NONE));
    check("counter " + mask, { owned, ...anti, hit: true }, owned.includes(CX) ? CX : wing);
}

// Count accessory settings separately from PacketTracker's internal capacity reads.
const read = context.Menu.getValue;
const request = tracker.request;
const reads = new Set();
let scans;
context.Menu.getValue = key => {
    if (["speedNearEnemy", "antiBull", "bloodWingsOptimizations"].includes(key)) {
        assert.ok(!reads.has(key), "duplicate menu read: " + key);
        reads.add(key);
    }
    return read(key);
};
tracker.request = (...args) => {
    scans++;
    return request.call(tracker, ...args);
};
for (const [options, expectedScans] of [
    [{}, 1], [{ full: true }, 1], [{ tick: 2 }, 0], [{ hit: true, shame: 4 }, 0],
    [{ trap: true }, 0], [anti, 0], [{ speed: false }, 0], [{ owned: [M] }, 0]
]) {
    reads.clear();
    scans = 0;
    setup(options);
    hats.fetchBestAccessory();
    assert.equal(scans, expectedScans);
}
context.Menu.getValue = read;
tracker.request = request;

const snapshot = hats.accessoryState;
setup({ tick: 1 });
assert.equal(hats.fetchBestAccessory(), S);
const odd = Object.freeze({ ...snapshot });
ModManager.tick++;
assert.equal(hats.fetchBestAccessory(), M);
assert.equal(hats.accessoryState, snapshot);
assert.equal(hats.selectAccessory(odd), S, "pure decision ignores the current tick and accepts a frozen snapshot");
assert.deepEqual(sent, []);
assert.deepEqual(ModManager.activityList, []);

for (const full of [true, false]) {
    for (const [options, expected] of [
        [{ ...bull }, [S, true]],
        [{ hit: true, shame: 4, tail: S }, [B, true]],
        [{ ...anti, tail: S }, [CX, true]],
        [{ trap: true, tail: M }, [S, true]],
        [{ hit: true, tail: M, owned: [M] }, [NONE, true]],
        [{ hit: true, tail: S }, [BULL, false]],
        [{ tick: 1, tail: M }, [BULL, false]],
        [{ tick: 2, tail: S }, [BULL, false]]
    ]) {
        setup({ ...options, hat: BULL, full });
        hats.main();
        hats.storeEquip(CX, true);
        assert.deepEqual(sent, [["store", false, ...expected]], JSON.stringify(options));
    }
}
setup({ full: true, tail: S });
hats.main();
assert.deepEqual(sent, [["store", false, M, true]], "reserved slot returns to Monkey");
setup({ full: true, tail: M });
hats.main();
assert.deepEqual(sent, [], "budget exhausted, hold Monkey");

// A late echo can equal a newer request (Monkey -> Shadow -> Monkey).
// Read wornTail again after each equip, as MovementManager does in the same tick.
for (const pingTicks of [1, 2, 3, 4]) {
    setup({ pingTicks });
    const echoes = new Map();
    let last = M;
    for (let t = 1; t <= 16; t++) {
        ModManager.tick = t;
        if (echoes.has(t)) Client.player.tailIndex = echoes.get(t);
        hats.sentHatPacket = false;
        sent.length = 0;
        CombatController.attackState.confirm = t === 4 || t === 5;
        const desired = t === 4 || t % 2 ? S : M;
        hats.main();
        assert.deepEqual(sent, last === desired ? [] : [["store", false, desired, true]], "echo " + pingTicks + " tick " + t);
        assert.equal(hats.wornTail(), desired);
        if (sent.length) echoes.set(t + pingTicks, desired);
        last = desired;
    }
}

// A rejected request eventually retries. A respawn always forgets the previous pending tail.
setup({ pingTicks: 2, speed: false });
hats.main();
ModManager.tick += 4;
hats.sentHatPacket = false;
hats.main();
assert.equal(sent.length, 2);
hats.reset();
assert.equal(hats.wornTail(), M);

const menu = fs.readFileSync(new URL("../mod-source/src/core/menu/menuContent.ts", import.meta.url), "utf8");
assert.match(menu, /id: "speedNearEnemy",[^}]*status: true/);
console.log("PASS: HatSystem accessory rules, ownership, equip priority and 1–4 tick echoes");
