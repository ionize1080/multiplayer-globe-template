import './ensure-places.mjs';
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {cp,mkdir,readFile,writeFile} from 'node:fs/promises';
await mkdir('public/dist/cesium',{recursive:true});
for(const name of ['Assets','Workers','ThirdParty','Widgets'])await cp('node_modules/cesium/Build/Cesium/'+name,'public/dist/cesium/'+name,{recursive:true});
// LERC also supports Node; its guarded node:module import is never executed in a browser.
await build({entryPoints:['src/client/bootstrap.ts','src/client/index.tsx','src/client/map.tsx','src/client/terrain-worker.ts','src/client/atlas-worker.ts','src/client/weather-worker.ts','src/client/wind-worker.ts','src/client/orbit-worker.ts'],bundle:true,outdir:'public/dist',format:'esm',splitting:true,minify:true,target:'es2022',external:['module'],define:{CESIUM_BASE_URL:JSON.stringify('/dist/cesium/')}});

await cp('node_modules/lerc/lerc-wasm.wasm','public/dist/lerc-wasm.wasm');

// esbuild hashes shared chunks but leaves entry points at stable URLs.
// Version the HTML -> bootstrap -> entry chain on every content change.
const revision=async name=>createHash('sha256').update(await readFile('public/dist/'+name)).digest('hex').slice(0,16);
const bootPath='public/dist/bootstrap.js';
let entry=await readFile(bootPath,'utf8');
for(const name of ['index.js','map.js']){
  const path='./'+name;
  if(!entry.includes(path))throw Error('Missing entry '+path);
  entry=entry.replaceAll(path,path+'?v='+await revision(name));
}
await writeFile(bootPath,entry);
const htmlPath='public/index.html';
let html=await readFile(htmlPath,'utf8');
for(const name of ['bootstrap.js','index.css']){
  const path='/dist/'+name;
  if(!html.includes(path))throw Error('Missing entry '+path);
  html=html.replace(new RegExp(path.replace('.','\\.')+'(?:\\?v=[\\w-]+)?'),path+'?v='+await revision(name));
}
await writeFile(htmlPath,html);
