import assert from "node:assert/strict";
import {readFileSync, writeFileSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {encode} from "@msgpack/msgpack";
import {transformSync} from "esbuild";
import {analyze,shadow} from "./plog-breaker.mjs";

const compile = source => transformSync(source, {loader:"ts", format:"cjs"}).code;
const src = readFileSync("mod-source/src/rendering/utils/core/drawCachedLabel.ts","utf8");
const resize = {scale:1, tx:0, ty:0, resetTransform(){}};
let made = 0, invalidate;
const ctx = {lineWidth:2, globalAlpha:1, resetTransform(){}, drawImage(){},
    measureText:()=>({actualBoundingBoxLeft:8,actualBoundingBoxRight:8,actualBoundingBoxAscent:6,actualBoundingBoxDescent:6})};
const doc = {fonts:{addEventListener(_,cb){invalidate=cb}},createElement(){
    made++;
    return {getContext:()=>({setTransform(){},fillText(){},strokeText(){}})};
}};
const mod = {exports:{}};
new Function("module","exports","require","document",compile(src))(mod,mod.exports,()=>resize,doc);
const draw = text=>mod.exports.default(ctx,text,0,0,"12px Arial","white","black");
for(let i=0;i<512;i++) draw(String(i));
draw("0"); draw("512"); draw("0");
assert.equal(made,513);
draw("1"); assert.equal(made,514);
invalidate(); draw("0"); resize.scale=2; draw("0"); assert.equal(made,516);
console.log("PASS label eviction, font and scale changes");

const launcher = readFileSync("falcon-launcher/src/background.ts","utf8");
const helper = launcher.slice(launcher.indexOf("const pendingPublic"),launcher.indexOf("chrome.webNavigation"));
let calls=0;
const fetchText = new Function("fetch","baseURL",compile(helper)+";return fetchText")(async ()=>{
    calls++;
    return {ok:calls!==4,status:503,text:async()=>"data"};
},"http://localhost");
await Promise.all([fetchText("x",""),fetchText("x",""),fetchText("x","a"),fetchText("x","b")]);
assert.equal(calls,3);
await assert.rejects(fetchText("x",""),/503/);
assert.equal(await fetchText("x",""),"data");
assert.equal(calls,5);
console.log("PASS public request sharing, token isolation and retry");

function packet(type,data,brain){
    const body=encode([type,data]), state=brain?encode(brain):Buffer.alloc(0);
    const header=Buffer.alloc(12), length=Buffer.alloc(4);
    header.writeInt32LE(body.length,8); length.writeInt32LE(state.length);
    return Buffer.concat([header,body,length,state]);
}
const dir=mkdtempSync(join(tmpdir(),"falcon-log-"));
try {
    const file=join(dir,"trace.fpl");
    const frame=brain=>packet("a",[[],[]],brain);
    const start=[packet("C",[7]),packet("H",[[33,20,20,0,30,0,15,8]]),
        packet("K",[7,false,4]),frame({tick:10,isTrapped:true,trapData:{x:20,y:20},activityList:["autoBreak"]}),
        frame(),frame(),packet("K",[7,true,4]),frame({tick:13,isTrapped:true})];
    const run=(...rest)=>{
        writeFileSync(file,Buffer.concat([...start,...rest]));
        return analyze(file).encounters[0];
    };
    const e=run(packet("p",[33,400]),frame({tick:14,isTrapped:false}));
    assert.deepEqual(e.rows.map(r=>r.tick),[10,11,12,13,14]);
    assert.deepEqual([e.firstBreakDecisionTick,e.firstAttackTick,e.firstHitTick,e.swingCount,e.hits.length,e.hits[0].trapHpAfter,e.escapeTicks],[10,10,13,2,1,400,4]);
    const trace=analyze(file);
    trace.myWeapons.set(10,0);
    trace.myWeapons.set(4,0);
    const estimate=shadow(trace).encounters[0];
    assert.ok(estimate.timing > 0 && estimate.full > 0);
    assert.equal(run().outcome,"incomplete");
    assert.equal(run(packet("P",[])).outcome,"death");
    assert.equal(analyze(file).died.inferredTick,true);
    assert.equal(analyze(file).ticks,4);
    run(packet("O",[7,0]));
    assert.equal(shadow(analyze(file)).death.hp,100);
    const dead=run(packet("P",[]),frame());
    assert.deepEqual([dead.outcome,dead.escapeTicks,dead.breakTick],["death",null,null]);
    console.log("PASS missing states, swing vs hit, trap HP, death and incomplete FPL");
} finally { rmSync(dir,{recursive:true,force:true}); }
