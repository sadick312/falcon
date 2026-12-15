// node tests/sim-sync-bench.mjs  (world sync cost per tick: full copy vs incremental patch)
import path from "node:path"; import { performance } from "node:perf_hooks"; import { build } from "esbuild";
const root = path.resolve(import.meta.dirname, ".."); const src = path.join(root, "mod-source/src");
const { outputFiles } = await build({ absWorkingDir: root, tsconfig: "mod-source/tsconfig.json",
  stdin: { contents: `export { default as world } from "@core/logic/ObjectManager"; export { default as client } from "@core/Client"; export { default as items } from "@constants/items"; export { getFalconWasm, syncSimWorldToWasm, simSyncConfig } from "./wasm/falconWasmCore";`, resolveDir: src },
  bundle: true, write: false, platform: "node", format: "cjs",
  external: ["@ui/*","@services/*","@menu/*","@core/socket/*","@core/utils/*","@core/ModManager","@core/mod/combat/*","@core/mod/defense/*","@constants/Player","@core/logic/PotentialObjectManager","@core/logic/players/core/*","@utils/dom/*","@core/menu/Menu","@placing/AngleGrader"] });
const module = {}; const mocks = {"@utils/dom/getElem":()=>({}),"@core/logic/PotentialObjectManager":{update(){}},"@core/mod/combat/core/AutoPusher":{currentPath:[]},"@core/logic/players/core/PlayerStateManager":{placementMap:new Map()},"@core/ModManager":{enemyData:{nearby:[]}},"@menu/Menu":{getValue:()=>false},"@core/menu/Menu":{getValue:()=>"7"},"@constants/Player":class{static copyState(p){return{...p}}}};
new Function("module","require",outputFiles[0].text)(module,id=>mocks[id]??{});
const { world, client, items, getFalconWasm, syncSimWorldToWasm, simSyncConfig } = module.exports;
for (let i=0;i<200&&!getFalconWasm();i++) await new Promise(r=>setTimeout(r,10));
client.mySID=1; client.player={real_position:{x:5000,y:5000}};
for (const count of [64,512,1024]) {
  world.removeAll(); let s=5;const r=()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/2**32};
  for (let i=0;i<count;i++){const id=[3,6,9,15,16][i%5]; world.add(i,5000+(r()-.5)*2600,5000+(r()-.5)*2600,0,items.list[id].scale,-1,id,true,2);}
  world.pool.populate();
  const pool=world.pool; const N=3000;
  simSyncConfig.minObjects=0;
  const run=(inc)=>{ simSyncConfig.incremental=inc; const t=[]; for (let k=0;k<N+500;k++){ pool.populate(); const t0=performance.now(); syncSimWorldToWasm(pool.simObjects,pool.simVersion); if(k>=500)t.push((performance.now()-t0)*1000);} t.sort((a,b)=>a-b); return `p50=${t[N/2|0].toFixed(2)} p95=${t[N*.95|0].toFixed(2)} p99=${t[N*.99|0].toFixed(2)}`; };
  const full=run(false), inc=run(true);
  console.log(`world sync per tick, ${pool.simObjects.length} objects (µs): full copy ${full} | incremental ${inc}`);
  const tp=[]; for(let k=0;k<N;k++){const t0=performance.now(); pool.populate(); tp.push((performance.now()-t0)*1000);} tp.sort((a,b)=>a-b); console.log(`   (populate itself p50=${tp[N/2|0].toFixed(2)}µs)`);
}
