import assert from "node:assert/strict";
import path from "node:path";
import vm from "node:vm";
import { buildSync } from "esbuild";

// Exercise the native UI handlers and outgoing filter together. Only game services
// and DOM nodes are stubs. Inventory changes always come from simulated V packets.
const root = path.resolve(import.meta.dirname, "../mod-source");
const script = new vm.Script(buildSync({
    absWorkingDir: root, tsconfig: "tsconfig.json", bundle: true, write: false,
    platform: "node", format: "cjs",
    stdin: { resolveDir: root, contents: `
        export { default as U, refreshLateUpgrades } from "@core/events/updateUpgrades";
        export { default as V } from "@core/events/updateItems";
        export { default as PacketManager } from "@core/utils/PacketManager";
    ` },
    external: ["@core/Client", "@menu/Menu", "@core/socket/SocketListener", "@core/utils/TickProfiler", "@core/utils/ComboTelemetry", "@core/mod/combat/core/PlacementSystem"]
}).outputFiles[0].text);

function game(weapons, items, autoUpgrade = true, allLateWeapons = false) {
    const node = () => ({ style: {} });
    const holder = {
        style: {}, children: [],
        appendChild(child) { this.children.push(child); },
        replaceChildren() { this.children.length = 0; },
        set innerHTML(value) { assert.equal(value, ""); this.replaceChildren(); }
    };
    const counter = node();
    const document = {
        createElement: node,
        getElementById(id) {
            if (id === "upgrade-holder") return holder;
            if (id === "upgrade-counter") return counter;
            if (id.startsWith("action-bar-item-")) return node();
            return holder.children.find(item => item.id === id);
        }
    };
    const sent = [];
    const client = {
        alive: true, mode: "normal", weaponIndex: weapons[0], upgradesObtained: new Set(),
        player: { weapons, items, upgradePoints: 0, upgrAge: 2 },
        socket: { sendMsg(type, ...args) { if (manager.manage(type, args)) sent.push([type, ...args]); } }
    };
    const options = { autoUpgrade, allLateWeapons, "7thSlot": "38" };
    const mocks = { "@core/Client": client, "@menu/Menu": { getValue: id => options[id] } };
    const module = {};
    script.runInNewContext({ module, document, require: id => mocks[id] ?? {} });
    const { U, V, PacketManager } = module.exports;
    const manager = new PacketManager();
    const choices = () => holder.style.display === "none" ? [] :
        holder.children.map(elem => Number(elem.id.slice("upgrade-item-".length)));
    const icon = id => document.getElementById(`upgrade-item-${id}`);
    const pick = id => icon(id).onclick;
    return { setLate(value) { options.allLateWeapons = value; module.exports.refreshLateUpgrades(); }, U, V, client, choices, pick, icon, sent, manager };
}

for (const auto of [true, false]) {
    // Expected values are independent fixtures from the v1.8.2 client. Item IDs
    // on the wire are offset by 16, unlike IDs in the V inventory.
    for (const [age, weapons, items, expected] of [
        [8, [1, 9], [11], [2, 12, 28]],
        [8, [3, 9], [7], [4, 12]],
        [8, [3, 10], [7], [4]],
        [8, [5, 10], [11], [28]],
        [8, [5, 10], [7], []],
        [9, [3, 12], [7], [13, 15, 24, 25, 36]],
        [9, [4, 9], [7], [24, 25, 36]],
        [9, [2, 10], [11], [36]]
    ]) {
        const g = game(weapons, items, auto);
        g.U(2, age);
        assert.deepEqual(g.choices(), expected, `age ${age} from ${weapons} + ${items}`);
        assert.deepEqual(g.sent, [], "even a single late choice stays manual");
        if (expected.length) {
            const first = g.pick(expected[0]);
            const last = g.pick(expected.at(-1));
            first();
            last();
            g.U(2, age);
            assert.deepEqual(g.sent, [["H", expected[0]]]);
            assert.deepEqual(g.choices(), [], "duplicate U cannot reopen a submitted age");
        }
    }
}
console.log("PASS: Age 8/9 prerequisites, item offsets, both toggle states, one choice per age");

{
    const g = game([3, 9], [7]);
    g.client.weaponIndex = 9;
    g.U(2, 8);
    assert.equal(g.manager.manage("H", [2]), false, "unowned prerequisite");
    assert.equal(g.manager.manage("H", [15]), false, "wrong age");
    assert.equal(g.manager.manage("H", [28]), false, "missing faster windmill");
    const stale = g.pick(4);
    g.pick(12)();
    assert.equal(g.client.weaponIndex, 9, "sending does not equip a weapon");
    g.U(1, 9);
    assert.deepEqual(g.choices(), [24, 25, 36]);
    g.V([3, 12], true);
    assert.deepEqual(g.choices(), [13, 15, 24, 25, 36], "late inventory unlocks both weapons");
    assert.equal(g.client.weaponIndex, 12);
    g.U(2, 8);
    stale();
    g.pick(15)();
    g.V([3, 15], true);
    g.U(0, 10);
    assert.deepEqual(g.choices(), []);
    assert.deepEqual(g.sent, [["H", 12], ["H", 15]]);
    assert.equal(g.client.weaponIndex, 15);
}
{
    const g = game([3, 9], [7]);
    g.U(2, 8);
    const stale = g.pick(4);
    g.V([1, 9], true);
    stale();
    assert.deepEqual(g.sent, []);
    g.client.alive = false;
    g.pick(12)();
    assert.deepEqual(g.sent, []);
    g.client.alive = true;
    g.client.mode = "replay";
    g.U(1, 9);
    assert.deepEqual(g.choices(), []);
    assert.deepEqual(g.sent, []);
}
{
    const g = game([1, 9], [7]);
    g.U(1, 8);
    const old = g.pick(2);
    old();
    g.client.weaponIndex = 9;
    g.V([2, 9], true);
    assert.equal(g.client.weaponIndex, 9, "player selected secondary while waiting for V");
    g.V(null, false);
    assert.equal(g.client.weaponIndex, 9, "redrawing the bar must preserve the selected slot");
    g.client.upgradesObtained.clear();
    Object.assign(g.client.player, { weapons: [0], upgradePoints: 0, upgrAge: 2 });
    g.V(null, false);
    assert.equal(g.client.weaponIndex, 0, "new life uses the spawn weapon");
    g.V([1, 9], true);
    g.U(1, 8);
    old();
    g.pick(2)();
    assert.deepEqual(g.sent, [["H", 2], ["H", 2]], "a stale element cannot spend a new point");
}
{
    const g = game([5], [7]);
    g.U(1, 6);
    assert.match(g.icon(10).title, /no Age 8 upgrade/);
    assert.doesNotMatch(g.icon(9).title, /no Age 8 upgrade/);
    g.V([11], false);
    assert.doesNotMatch(g.icon(10).title, /no Age 8 upgrade/);
    g.V([5, 10], true);
    g.U(1, 8);
    assert.deepEqual(g.choices(), [28]);
    g.U(0, 8);
    assert.deepEqual(g.choices(), []);
    assert.equal(g.manager.manage("H", [28]), false);
}
console.log("PASS: server confirmation, reordered inventory, stale clicks, death and replay");

{
    const g = game([3], [0, 3, 6, 10]);
    for (const age of [3, 4, 5, 7]) g.U(1, age);
    assert.deepEqual(g.sent, [["H", 17], ["H", 31], ["H", 23], ["H", 38]]);
    const manual = game([3], [0, 3, 6, 10], false);
    manual.U(1, 3);
    assert.deepEqual(manual.choices(), [17, 20]);
    assert.deepEqual(manual.sent, []);
}
console.log("PASS: classic Auto Upgrade and 7th Slot preferences");

{
    // allLateWeapons toggle on: Age 8 shows Great Axe (2), Katana (4), Crossbow (12), Power Mill (28);
    // Age 9 shows Repeater (13), Musket (15), Poison Spikes (24), Spinning Spikes (25), Spawn Pad (36)
    const g8 = game([5, 10], [0], true, true);
    g8.U(2, 8);
    assert.deepEqual(g8.choices(), [2, 4, 12, 28], "all Age 8 weapons and items shown regardless of prerequisites");
    assert.deepEqual(g8.sent, [], "Age 8 stays manual");
    const first8 = g8.pick(28);
    const second8 = g8.pick(4);
    first8();
    second8();
    assert.deepEqual(g8.sent, [["H", 28]], "one choice per age");
    assert.deepEqual(g8.choices(), []);

    const g9 = game([5, 10], [0], true, true);
    g9.U(1, 9);
    assert.deepEqual(g9.choices(), [13, 15, 24, 25, 36], "all Age 9 weapons and items shown regardless of prerequisites");
    const first9 = g9.pick(25);
    const second9 = g9.pick(15);
    first9();
    second9();
    assert.deepEqual(g9.sent, [["H", 25]], "one choice per age at Age 9");
}
console.log("PASS: allLateWeapons toggle shows all Age 8/9 weapons and items with one choice per age");

for (const [age, all, classic] of [[8,[2,4,12,28],[]],[9,[13,15,24,25,36],[36]]]) {
    for (const id of all) {
        const g = game([5,10], [0], true, false);
        g.U(2,age);
        assert.deepEqual(g.choices(), classic);
        g.setLate(true);
        assert.deepEqual(g.choices(), all);
        const old = g.pick(id);
        g.setLate(false);
        old();
        assert.deepEqual(g.choices(), classic);
        assert.deepEqual(g.sent, []);
        g.setLate(true);
        g.pick(id)();
        g.setLate(false);
        g.setLate(true);
        g.U(2,age);
        assert.deepEqual(g.sent, [["H",id]]);
        assert.deepEqual(g.choices(), []);
        assert.deepEqual(g.client.player.weapons,[5,10]);
        assert.deepEqual(g.client.player.items,[0]);
    }
}
console.log("PASS: live toggle, all nine late choices, no optimistic inventory or repeat");
