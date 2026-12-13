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
    "@core/mod/utils/PingTracker": { getAveragePing: () => ping },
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
        const left = 110-count(now+111*j-ping*(j+1)/2)-14*(j+1);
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
assert.equal(tracker.request("PLACE",30),22);
tracker.queue();tracker.queue();tracker.queue();
assert.equal(tracker.request("PLACE",30),21);
tracker.dequeue();tracker.dequeue();tracker.dequeue();
assert.equal(tracker.request("PLACE",30),22);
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
const PM=load("core/utils/PacketManager");
const pm=new PM();
assert(pm.manage("D",[0]),"first aim east should be transmitted");
assert(!pm.manage("D",[0]));
assert(pm.manage("9",[1]));
assert(!pm.manage("9",[1]));
assert(pm.manage("e",[]));
assert(pm.manage("9",[1]),"manual move after stop");
pm.reset();
assert(pm.manage("9",[1]),"respawn starts a fresh movement history");
console.log("PASS: first aim, repeated inputs, reset and respawn");

const profiler = load("core/utils/TickProfiler");
profiler.toggle();
for(let i=1;i<=2048;i++) profiler.record("test",i);
const row=profiler.toggle()[1];
assert.match(row,/1536.000 \/ 1997.000 \/ 2038.000/);
console.log("PASS: profiler percentiles use the latest 1,024 samples");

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
