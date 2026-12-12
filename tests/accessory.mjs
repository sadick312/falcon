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
check("Bull used to beat Anti Bull", { ...anti, ...bull }, S);
check("tick mode used to beat Anti Bull", { ...anti, action: prepare }, S);
check("explicit wing used to beat Anti Bull", { ...anti, action: { noAttack: true, skinData: [B, true] } }, B);
check("Anti Bull range", { ...anti, distance: 201 }, M);
check("Anti Bull requires ownership", { ...anti, owned: [M, S] }, M);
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
check("Bull used to bypass Blood", { ...bull, shame: 4 }, S);
check("no combat wings on hit", { hit: true, owned: [M], trap: true }, NONE);
check("noAttack", { action: { noAttack: true, skinData: [SOLDIER, false] } }, M);
check("bullspam reload used to count as hit", { mode: "bullspam" }, S);
check("near odd", {}, M);
check("near even", { tick: 2 }, M);
check("far", { distance: 351 }, M);
check("no enemy", { distance: Infinity }, M);
check("off near", { speed: false }, S);
check("off far", { speed: false, distance: 351 }, M);
check("Monkey only", { owned: [M] }, M);
check("Shadow only", { owned: [S] }, S);
check("neither", { owned: [B] }, IGNORE);
setup({ ...bull, hat: BULL });
hats.main();
assert.deepEqual(sent, [["store", false, S, true], ["store", false, BULL, false]]);
setup({ ...bull, hat: BULL, full: true });
hats.main();
assert.deepEqual(sent, [["store", false, S, true]]);
console.log("PASS: HatSystem accessory rules, ownership and equip order");
