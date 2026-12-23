import './ensure-places.mjs';
import {build} from 'esbuild';
import {cp,mkdir,readFile,writeFile} from 'node:fs/promises';

await mkdir('public/dist/cesium',{recursive:true});
for(const name of ['Assets','Workers','ThirdParty','Widgets']){
  await cp('node_modules/cesium/Build/Cesium/'+name,'public/dist/cesium/'+name,{recursive:true});
}
await cp('node_modules/lerc/lerc-wasm.wasm','public/dist/lerc-wasm.wasm');

// Only content-addressed outputs go under /dist/v/. Build the worker entries
// first so a protocol change also invalidates every importer of their URLs.
const common={
  bundle:true,metafile:true,minify:true,format:'esm',target:'es2022',
  entryNames:'[name]-[hash]',chunkNames:'[name]-[hash]',
  outdir:'public/dist/v',publicPath:'/dist/v',
  // LERC guards its Node entry behind a check which never runs in browsers.
  external:['module'],define:{CESIUM_BASE_URL:JSON.stringify('/dist/cesium/')}
};
function entry(result,source){
  const row=Object.entries(result.metafile.outputs).find(([file,meta])=>file.endsWith('.js')&&meta.entryPoint===source);
  if(!row)throw Error('Missing build output for '+source);
  return row;
}
const names=['terrain','atlas','weather','wind','orbit'];
const scripts=names.map(n=>'src/client/'+n+'-worker.ts');
const workers=await build({...common,entryPoints:scripts});
const paths=Object.fromEntries(names.map((name,i)=>[name,entry(workers,scripts[i])[0].slice('public'.length)]));
const ui=await build({...common,entryPoints:['src/client/bootstrap.ts','src/client/index.tsx','src/client/map.tsx'],
  splitting:true,define:{...common.define,__IONIZE_WORKERS__:JSON.stringify(paths)}});
const [boot]=entry(ui,'src/client/bootstrap.ts');
const [home,meta]=entry(ui,'src/client/index.tsx');
const styles=meta.cssBundle;
if(!styles)throw Error('Missing UI styles');
// Preserve the stable URL used by the existing diagnostic build marker.
await cp(home,'public/dist/index.js');
const htmlPath='public/index.html';
let html=await readFile(htmlPath,'utf8');
for(const [name,file] of [['bootstrap.js',boot],['index.css',styles]]){
  const [stem,ext]=name.split('.');
  const url=file.slice('public'.length);
  const pattern=new RegExp('/dist/(?:v/)?'+stem+'(?:-[A-Z0-9]+)?\\.'+ext+'(?:\\?v=[\\w-]+)?','g');
  if(!(html.match(pattern)?.length))throw Error('Missing HTML entry '+name);
  html=html.replace(pattern,url);
}
// Modulepreload only the bootstrap and code used by BOTH entry points.
// Guest pages must not fetch Cesium or the exploration graph speculatively.
function staticFiles(file,visited=new Set()){
  if(visited.has(file))return visited;
  visited.add(file);
  for(const dep of ui.metafile.outputs[file].imports){
    if(!dep.external&&dep.kind==='import-statement')staticFiles(dep.path,visited);
  }
  return visited;
}
const [map]=entry(ui,'src/client/map.tsx');
const mapFiles=staticFiles(map);
const shared=Array.from(staticFiles(home)).filter(file=>mapFiles.has(file));
const preload=Array.from(new Set([...staticFiles(boot),...shared]));
if(preload.some(f=>/(Cesium|explorer|index|map)-/.test(f)))throw Error('Route-specific JS in shared preload');
const links=preload.map(file=>'    <link rel="modulepreload" href="'+file.slice('public'.length)+'" />');
const block=/    <!-- shared modules -->[\s\S]*?    <!-- end shared modules -->/;
if(!block.test(html))throw Error('Missing shared modules marker');
html=html.replace(block,['    <!-- shared modules -->',...links,'    <!-- end shared modules -->'].join('\n'));
await writeFile(htmlPath,html);
