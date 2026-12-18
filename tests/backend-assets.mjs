import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {transformSync} from "esbuild";
import assert from "node:assert/strict";

import {resolve} from "node:path";

// Load the app without starting the development listener.
const src=readFileSync("backend/index.ts","utf8");
const entry=src.indexOf("app.listen(");
assert.ok(entry>0);
const code=transformSync(src.slice(0,entry)+"module.exports = app;",{loader:"ts",format:"cjs"}).code;
const mod={exports:{}};
let jobs=0;
const load=createRequire(import.meta.url);
function instrument(name) {
    const api=load(name);
    if(name!=="zlib") return api;
    return {...api,gzip(...args){ jobs++; return api.gzip(...args); }};
}
new Function("module","exports","require","__dirname",code)(mod,mod.exports,instrument,resolve("backend"));
import {IncomingMessage,ServerResponse} from "node:http";
import {Socket} from "node:net";
import {gunzipSync} from "node:zlib";

// Run Express in memory. No external requests and no listening socket.
async function request(headers={}){
    const req=new IncomingMessage(new Socket());
    req.method="GET";
    req.url="/deployments/dev/bundle.js";
    req.headers=headers;
    const res=new ServerResponse(req);
    const done=new Promise((accept,reject)=>{
        res.end=body=>{accept({status:res.statusCode,headers:res.getHeaders(),body});return res;};
        mod.exports(req,res,err=>reject(err??Error("missing route")));
    });
    return done;
}
const raw=await request({authorization:"Bearer test"});
assert.equal(raw.headers["cache-control"],"private, no-store");
assert.equal(raw.status,200);
assert.equal((await request({"accept-encoding":"gzip","if-none-match":raw.headers.etag})).status,304);
assert.equal(jobs,0);
const batch=await Promise.all(Array.from({length:8},()=>request({"accept-encoding":"gzip"})));
assert.equal(jobs,1);
const tag=batch[0].headers.etag;
assert.ok(tag);
const bundle=readFileSync("mod-source/dist/bundle.js");
for(const r of batch){
    assert.equal(r.status,200);
    assert.equal(r.headers.etag,tag);
    assert.equal(r.headers["content-encoding"],"gzip");
    assert.ok(gunzipSync(r.body).equals(bundle));
}
const conditional=async headers=>(await request({"if-none-match":'"older", '+tag,...headers})).status;
assert.equal(await conditional({}),304);
assert.equal(await conditional({"accept-encoding":"identity;q=0,gzip;q=0,*;q=0"}),406);
assert.equal(await conditional({"cache-control":"no-cache"}),200);
console.log("PASS backend concurrent gzip, ETag list, no-cache and 406");

