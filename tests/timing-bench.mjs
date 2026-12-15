// Offline Node benchmark. Count MessageChannel polls and measure deadline error.
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
function load(path, key, value) {
    const src = readFileSync("mod-source/src/"+path+".ts","utf8");
    const module = {exports:{}};
    const mocks = { PacketMap:{SERVER_TO_CLIENT:{UPDATE_PLAYERS:"a"}}, Client:{}, ScriptConfig:{SERVER_UPDATE_SPEED:111} };
    new Function("module","exports","require",transformSync(src,{loader:"ts",format:"cjs"}).code)(
        module,module.exports,id=>mocks[id.split("/").pop()] ?? {});
    const subject = module.exports.default;
    subject[key] = value;
    return subject;
}
const stats = values => {
    values.sort((a,b)=>a-b);
    return [.5,.99].map(q=>+values[Math.floor(q*values.length)].toFixed(4));
};
for (const threshold of [4,2,1]) {
    const s = load("services/event-timer/TaskScheduler","SPIN_THRESHOLD_MS",threshold);
    let count = 0;
    const poll = s.poll;
    s.poll = function(){count++;poll.call(s);};
    const late = [], polls = [];
    for (let i=0;i<420;i++) {
        const delay = 6 + i%7*.31;
        count = 0;
        const due = performance.now()+delay;
        const actual = await new Promise(resolve=>s.setTimeout(()=>resolve(performance.now()),delay));
        if(i>=20){late.push(actual-due);polls.push(count);}
    }
    s.stop();
    s.channel.port1.close();
    console.log("Scheduler",threshold,"ms p50/p99 late ms",stats(late),"polls",stats(polls));
}
for (const cap of [1,.5,.25]) {
    const b = load("core/utils/PacketBatcher","MAX_BATCH_AGE_MS",cap);
    const latency = [], polls = [];
    let count, resolve, start;
    const poll = b.poll;
    // A continuous burst: add another packet before each poll until the cap flushes the batch.
    b.poll = function() {
        count++;
        b.add("x",[]);
        poll.call(b);
    };
    b.init({processPacket() {
        if (!resolve) return;
        const done = resolve;
        resolve = null;
        done(performance.now()-start);
    }});
    for(let i=0;i<420;i++){
        count=0;
        const elapsed=await new Promise(done=>{resolve=done;start=performance.now();b.add("x",[]);});
        if(i>=20){latency.push(elapsed);polls.push(count);}
    }
    b.stop();
    b.channel.port1.close();
    console.log("Batch",cap,"ms p50/p99 age ms",stats(latency),"polls",stats(polls));
}
