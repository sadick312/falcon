import { transformSync } from "esbuild";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

const base = "a5ffc69";
let now = 0, ping = 50;
const clock = { now: () => now };
const imports = {
    "@menu/Menu": { getValue: k => k === "packetBudgetLimit" ? "110" : "2" },
    "@core/mod/utils/PingTracker": { getAveragePing: () => ping, getSmoothedPing: () => ping },
    "@utils/config/ScriptConfig": { SERVER_UPDATE_SPEED: 111 }
};
function load(file, old = false, env = {}) {
    const path = "mod-source/src/" + file + ".ts";
    const src = old ? execFileSync("git", ["show", base + ":" + path], {encoding:"utf8"}) : readFileSync(path, "utf8");
    const js = transformSync(src, {loader:"ts", format:"cjs"}).code;
    const mod = {exports:{}};
    new Function("module","require","performance",...Object.keys(env),js)(mod, k => imports[k], clock, ...Object.values(env));
    return mod.exports.default;
}

const tracker = load("core/utils/PacketTracker");
tracker.init();
let times = [];
for(let i=0;i<6000;i++) {
    now += 5 + i % 23;
    ping = [0,80,220,400][i%4];
    tracker.add();
    times.push(now);
    const count = t => times.filter(x=>t-x<=1000).length;
    assert.equal(tracker.getCurrent(),count(now));
    let allowed = Math.min(6, Math.floor((110-count(now)-14)/3));
    for(let j=1;j<=2;j++) {
        const left = 110-count(now+111*j-ping*(j+1)/2)-14-5*j; // future ticks reserve all but FOOD (5)
        allowed = left < 5 ? 0 : Math.min(allowed,Math.floor(left/3));
    }
    assert.equal(tracker.request("PLACE",6,2),Math.max(0,allowed));
    if(times.length>500) times.shift();
}
console.log("PASS: packet budget, 6,000 checks, 0–400ms ping, ring wrap and expiry");

if(process.argv.includes("--bench")) {
    for(const old of [true,false]) {
        const T=load("core/utils/PacketTracker",old);
        now=10000; ping=90;
        T.init();
        for(let i=0;i<75;i++){T.add();now+=14;}
        const samples=[];
        let sum=0;
        for(let i=-500;i<3000;i++) {
            const t=performance.now();
            for(let j=0;j<100;j++) sum+=T.request("PLACE",4);
            if(i>=0) samples.push((performance.now()-t)*10);
        }
        samples.sort((a,b)=>a-b);
        console.log(old?base:"working","µs/request, batches of 100", ...[.5,.95,.99,1].map(q=>samples[Math.ceil(samples.length*q)-1].toFixed(4)),sum);
    }
}

let polls=[],sleep,posts=0;
const S=load("services/event-timer/TaskScheduler",false,{
    MessageChannel:class {port1={};port2={postMessage:v=>{posts++;polls.push(()=>this.port1.onmessage?.({data:v}));}}},
    setTimeout:fn=>{sleep=fn;return 1;},clearTimeout:()=>{sleep=null;}
});
now=1;
S.init();
const result=[];
S.setTimeout(()=>result.push("late"),50);
S.setTimeout(()=>result.push("first"),20);
S.setTimeout(()=>result.push("second"),20);
const abandoned = () => result.push("stale");
let releases = 0;
S.setTimeout(abandoned, 12, () => releases++);
S.cancel(abandoned);
S.cancel(abandoned);
assert.equal(releases,1);
now=55;
polls.shift()();
assert.deepEqual(result,["first","second","late"]);
S.setTimeout(()=>result.push("old session"),200);
polls.shift()();
assert(sleep);
S.stop();
assert(!sleep);
S.init();
S.setTimeout(()=>{result.push("new");S.setTimeout(()=>result.push("nested"),4);},2);
now+=3;
polls.shift()();
now+=5;
polls.shift()();
assert.deepEqual(result,["first","second","late","new","nested"]);
assert(polls.length===0 && posts>0);
console.log("PASS: ordered overdue tasks, stable ties, nested timers and session cleanup");


tracker.init();
now+=2000;
assert.equal(tracker.request("PLACE",30),28);
tracker.queue();tracker.queue();tracker.queue();
assert.equal(tracker.request("PLACE",30),27);
tracker.dequeue();tracker.dequeue();tracker.dequeue();
assert.equal(tracker.request("PLACE",30),28);
const P=load("core/mod/utils/PingTracker");
P.update(300);P.reset();
assert.equal(P.getSmoothedPing(),50);
const element = {style:{}};
const Socket = class {
    readyState=2; onclose=()=>{}; onopen=()=>{}; onmessage=()=>{};
    close(){this.closed=true;}
};
let unhooked=0;
Object.assign(imports,{
    "@core/socket/Socket":Socket, "@core/socket/FakeSocket":class {},
    "@core/socket/SocketListener":{unhook(){unhooked++},resetWorld(){},hookEvents(){}},
    "@utils/dom/getElem":()=>element,
    "@ui/Hook":{resetScreenSize(){}},
    "@ui/Loader":{mainMenu:element,respawnPage:element,loadingCirclePage:element},
    "@ui/ServerBrowser":{serverBrowserPage:element}
});
const Client=load("core/Client",false,{WebSocket:{OPEN:1,CONNECTING:0}});
const old=Client.socket=new Socket();
Client.player={sid:10}; Client.alive=true; Client.mode="replay";
await Client.connect();
assert.equal(old.onclose,null,"a closing socket must not disconnect the new session");
assert.equal(old.onopen,null);
assert.equal(old.onmessage,null);
assert.equal(unhooked,1);
assert.equal(Client.player,undefined);
assert.equal(Client.alive,false);
console.log("PASS: queued packet reservations, ping reset and reconnect while closing");

imports["@root/utils/socket/PacketMap"] = load("utils/socket/PacketMap");
imports["@core/events/upgradeChoices"] = { claimUpgrade: () => true };
const PM=load("core/utils/PacketManager");
const pm=new PM();
assert(pm.manage("D",[0]),"first aim east should be transmitted");
assert(!pm.manage("D",[0]));
assert(!pm.manage("D",[0.01]),"sub-deadband aim jitter should be dropped");
assert(!pm.manage("D",[Math.PI * 2 - 0.01]),"wrap-around aim jitter should be dropped");
assert(pm.manage("D",[0.05]),"real aim change should be transmitted");
assert(pm.manage("9",[1]));
assert(!pm.manage("9",[1]));
assert(!pm.manage("9",[1.015]),"sub-deadband move jitter should be dropped");
assert(pm.manage("9",[1.1]),"real move change should be transmitted");
assert(pm.manage("9",[null]),"stopping movement should always be transmitted");
assert(pm.manage("9",[1.1]),"resuming movement after stop should be transmitted");
assert(pm.manage("e",[]));
assert(pm.manage("9",[1]),"manual move after stop");
assert(pm.manage("z",[5,true]),"first weapon select should be transmitted");
assert(!pm.manage("z",[5,true]),"duplicate weapon select should be dropped");
assert(pm.manage("z",[22,false]),"item select should be transmitted");
assert(pm.manage("z",[5,true]),"weapon re-select after holding item should be transmitted");
assert(!pm.manage("z",[5,true]),"duplicate weapon select after re-select should be dropped");
assert(pm.manage("H",[10]),"upgrade should invalidate cached weapon select");
assert(pm.manage("z",[5,true]),"weapon select after upgrade should be transmitted");
pm.reset();
assert(pm.manage("9",[1]),"respawn starts a fresh movement history");
assert(pm.manage("z",[5,true]),"respawn clears cached weapon select");
console.log("PASS: first aim, deadband filtering, weapon deduplication, reset and respawn");

const arbiterMod = (() => {
    const src = readFileSync("mod-source/src/core/utils/TickArbiter.ts", "utf8");
    const js = transformSync(src, {loader:"ts", format:"cjs"}).code;
    const mod = {exports:{}};
    new Function("module","exports","require",js)(mod, mod.exports, k => imports[k]);
    return mod.exports;
})();
const arbiter = arbiterMod.default;
imports["@core/utils/TickArbiter"] = arbiterMod;

arbiter.resetStats();
arbiter.enabled = true;
assert.equal(arbiter.observe(arbiterMod.ArbiterSlot.HELD_ITEM, arbiterMod.ArbiterPriority.TRAP, "place"), true);
assert.equal(arbiter.observe(arbiterMod.ArbiterSlot.HELD_ITEM, arbiterMod.ArbiterPriority.TRAP, "place"), true);
assert.equal(arbiter.getSlotConflicts(arbiterMod.ArbiterSlot.HELD_ITEM), 0);
assert.equal(arbiter.observe(arbiterMod.ArbiterSlot.HELD_ITEM, arbiterMod.ArbiterPriority.SURVIVE, "heal"), true);
assert.equal(arbiter.getSlotConflicts(arbiterMod.ArbiterSlot.HELD_ITEM), 1);
assert.equal(arbiter.getSlotInversions(arbiterMod.ArbiterSlot.HELD_ITEM), 1);
assert.equal(arbiter.observe(arbiterMod.ArbiterSlot.HELD_ITEM, arbiterMod.ArbiterPriority.PRESSURE, "weapon"), false);
assert.equal(arbiter.getSlotConflicts(arbiterMod.ArbiterSlot.HELD_ITEM), 2);
assert.equal(arbiter.getCurrentOwner(arbiterMod.ArbiterSlot.HELD_ITEM), "heal");
arbiter.resetTick();
assert.equal(arbiter.getCurrentOwner(arbiterMod.ArbiterSlot.HELD_ITEM), "");
assert.ok(arbiter.formatReport().some(line => line.includes("HELD_ITEM: 2 conflicts (1 inversions)")));

// Decision offer/owns/commit arbitration API
assert.equal(arbiter.offer(arbiterMod.ArbiterSlot.HAT, arbiterMod.ArbiterPriority.KILL, "combat"), true);
assert.equal(arbiter.offer(arbiterMod.ArbiterSlot.HAT, arbiterMod.ArbiterPriority.KILL, "other"), false);
assert.equal(arbiter.offer(arbiterMod.ArbiterSlot.HAT, arbiterMod.ArbiterPriority.SURVIVE, "defense"), true);
assert.equal(arbiter.owns(arbiterMod.ArbiterSlot.HAT, "combat"), false);
assert.equal(arbiter.owns(arbiterMod.ArbiterSlot.HAT, "defense"), true);
assert.equal(arbiter.commit(arbiterMod.ArbiterSlot.HAT, "combat"), false);
assert.equal(arbiter.commit(arbiterMod.ArbiterSlot.HAT, "defense"), true);
assert.equal(arbiter.commit(arbiterMod.ArbiterSlot.HAT, "defense"), false);
assert.equal(arbiter.offer(arbiterMod.ArbiterSlot.HAT, arbiterMod.ArbiterPriority.SURVIVE, "late"), false);
arbiter.resetStats();
assert.equal(arbiter.offer(arbiterMod.ArbiterSlot.HAT, arbiterMod.ArbiterPriority.SURVIVE, "late"), false, "stats reset must preserve committed slots");
arbiter.resetTick();
assert.equal(arbiter.offer(arbiterMod.ArbiterSlot.HAT, arbiterMod.ArbiterPriority.UTILITY, "idle"), true);
for (const slot of Object.values(arbiterMod.ArbiterSlot)) {
    arbiter.resetTick();
    assert.ok(arbiter.propose(slot, 1, "idle", 0));
    assert.ok(!arbiter.propose(slot, 1, "later", 1));
    assert.ok(arbiter.propose(slot, 4, "combat", 5));
    assert.ok(!arbiter.propose(slot, 4, "combat", 7));
    assert.equal(arbiter.value(slot), 5);
    assert.ok(arbiter.propose(slot, 6, "defense", null));
    assert.equal(arbiter.value(slot), null);
    assert.ok(arbiter.finalize(slot));
    assert.ok(!arbiter.finalize(slot));
    arbiter.resetStats();
    assert.ok(!arbiter.take(slot, 6, "late", 4));
    arbiter.resetTick();
    assert.equal(arbiter.value(slot), undefined);
    assert.ok(arbiter.take(slot, 1, "next", 0));
}
arbiter.resetTick();
console.log("PASS: all five decision slots, ties, priority, null stop, commit, expiry");
console.log("PASS: TickArbiter priority slots, inversions, repeat-owner dedup, decision commit and tick reset");

const profiler = load("core/utils/TickProfiler");
profiler.toggle();
for(let i=1;i<=2048;i++) profiler.record("test",i);
arbiter.observe(arbiterMod.ArbiterSlot.HAT, arbiterMod.ArbiterPriority.PRESSURE, "hat");
arbiter.observe(arbiterMod.ArbiterSlot.HAT, arbiterMod.ArbiterPriority.SURVIVE, "def_hat");
const profReport = profiler.toggle();
assert.match(profReport[1],/1536.000 \/ 1997.000 \/ 2038.000/);
assert.ok(profReport.some(line => line.includes("arbiter HAT: 1 conflicts (1 inversions)")));
console.log("PASS: profiler percentiles use the latest 1,024 samples and include TickArbiter conflicts");

const listeners = {};
const controls = new Map();
imports["@utils/dom/getElem"] = id => {
    if(!controls.has(id)) controls.set(id,{style:{},querySelector:()=>null,blur(){}});
    return controls.get(id);
};
let replayConnections=0;
const client=imports["@core/Client"]={mode:"normal",connect(){replayConnections++;}};
imports["@ui/Loader"]={packetReplayerOptionsPage:element};
imports["@msgpack/msgpack"]=await import("@msgpack/msgpack");
const R=load("core/PacketReplayer",false,{document:{addEventListener:(k,fn)=>listeners[k]=fn}});
const {encode}=await import("@msgpack/msgpack");
function frame(t,packet=["C",[7]]) {
    const data=encode(packet);
    const buf=Buffer.alloc(16+data.length);
    buf.writeDoubleLE(t); buf.writeInt32LE(data.length,8);buf.set(data,12);
    return buf;
}
for(const b of [Buffer.alloc(0),frame(NaN),frame(1,{}),frame(1,["C",{}]),frame(0).subarray(0,10)]) {
    R.start(Uint8Array.from(b).buffer);
    assert.equal(client.mode,"normal","invalid logs cannot change live mode");
}
R.start(Uint8Array.from(Buffer.concat([frame(20),frame(120),frame(140).subarray(0,7)])).buffer);
assert.equal(client.mode,"replay");
assert.equal(R.totalDuration,100);
assert.equal(replayConnections,1);
const slider=controls.get("duration-slider");
R.currentDelta=80;
slider.value="20";slider.onchange({isTrusted:true});
assert.equal(replayConnections,2);
assert.equal(R.slowTime,20);
assert.equal(R.currentIndex,0);
console.log("PASS: invalid replay rejection, intact prefix recovery and rewind");

const warnings=[];
const blocked = load("utils/utils/config/ClientStorage",false,{
    localStorage:{getItem(){throw Error("blocked")},setItem(){throw Error("quota")}},
    console:{warn:line=>warnings.push(line)}
});
assert.equal(blocked.getItem("falcon-settings"),null);
blocked.setItem("falcon-settings","{}");
assert.equal(blocked.getItem("falcon-settings"),"{}");
assert.equal(warnings.length,1);
console.log("PASS: session-only storage when browser storage is unavailable");

// Static game-data checks from sandbox.moomodding.io/assets/bundle.js?v=1796913616.
const db=load("utils/constants/items");
const shop=load("utils/constants/store");
for(const rows of [db.list,db.weapons,db.groups]) {
    for(const [i,row] of rows.entries()) assert.equal(row.id,i);
}
for(const rows of [shop.hats,shop.accessories]) assert.equal(rows.length,new Set(rows.map(r=>r.id)).size);
assert.deepEqual(db.list.slice(9,13).map(item=>item.turnSpeed),[.003,.0016,.0025,.005]);
assert.deepEqual([11,19].map(id=>shop.accessories.find(a=>a.id===id).spdMult),[1.35,1.1]);
console.log("PASS: v1.8.2 table indexing, store IDs and movement values");

// Regression: TaskScheduler onCancel cleanup on stop() + PacketTracker generation & live food allocation
{
    let ran = 0, canceled = 0;
    S.init();
    S.setTimeout(() => { ran++; }, 100, () => { canceled++; });
    S.stop();
    S.stop();
    assert.equal(ran, 0, "canceled task must not run");
    assert.equal(canceled, 1, "onCancel must fire exactly once on stop()");

    imports["@core/mod/defense/utils/HealerUtils"] = { getFoodValue: id => id === 1 ? 40 : 20 };
    const pt = load("core/utils/PacketTracker");
    const gen0 = pt.generation;
    pt.init();
    assert.equal(pt.generation, gen0 + 1, "PacketTracker.init increments generation");
    pt.adjustFoodAllocation(0); // 20 HP -> 5 food (15 packets)
    const capBefore = pt.request("PLACE", 100);
    pt.adjustFoodAllocation(1); // 40 HP -> 3 food (9 packets) -> +6 packets freed immediately
    const capAfter = pt.request("PLACE", 100);
    assert.ok(capAfter > capBefore, "live FOOD allocation adjusts immediately on food upgrade");
    // keepFood shrinks the FOOD reserve (3 food -> 1 frees 6 packets = 2 PLACE) and never grows it back
    pt.allocate();
    const full = pt.request("PLACE", 100);
    pt.keepFood(1);
    assert.equal(pt.request("PLACE", 100), full + 2, "keepFood(1) frees 2 of 3 heals");
    pt.keepFood(3);
    assert.equal(pt.request("PLACE", 100), full + 2, "keepFood never grows the reserve");
    pt.keepFood(0);
    assert.equal(pt.request("PLACE", 100), full + 3, "keepFood(0) frees the rest");
    console.log("PASS: TaskScheduler onCancel cleanup & PacketTracker generation/live food allocation");
}
