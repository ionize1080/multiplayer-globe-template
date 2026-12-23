import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {decodeGrib,forecastRun,ranges,gribFields} from '../src/server/gfs-grib';
import {regionFromGfs} from '../src/server/forecast-source';
import {forecastSampler} from '../src/forecast-block';

const valid=Date.UTC(2026,11,23,6);
test('NCEP GRIB2 template 5.3 matches independent GDAL 2 m temperature samples',()=>{
  // NOAA GFS 2026-12-23T00Z f006. Byte range 34901303-34974855 from the public
  // global-forecast-system/gfs.20261223/00/atmos/gfs.t00z.pgrb2.1p00.f006.
  const buffer=new Uint8Array(readFileSync('tests/fixtures/gfs-20261223-00-f006-t2m-1deg.grb2')).buffer;
  const data=decodeGrib(buffer,0,1,valid);
  assert.equal(data.length,65160);
  for(const [y,x,c] of [[0,0,-29.5849],[65,103,16.2151],[180,359,-21.6249],[90,180,28.6251],[42,230,10.1451]])
    assert.ok(Math.abs(data[y*360+x]-273.15-c)<.001);
  assert.throws(()=>decodeGrib(buffer,1,1,valid),/product/);
  assert.throws(()=>decodeGrib(buffer,0,.25,valid),/grid/);
  assert.throws(()=>decodeGrib(buffer,0,1,valid+3600000),/time/);
  assert.throws(()=>decodeGrib(buffer.slice(0,-4),0,1,valid));
});
test('GFS selection handles midnight and excludes the time-averaged cloud message',()=>{
  const {stamp,lead,path}=forecastRun(Date.UTC(2026,11,23,1,54));
  assert.equal(stamp,'2026122218');assert.equal(lead,8);assert.match(path,/f008$/);
  const idx=gribFields.map(([name,level],i)=>[i+1,i*400,'d='+stamp,name,level,'8 hour fcst',''].join(':'));
  idx.push('7:2464:d='+stamp+':TCDC:entire atmosphere:0-8 hour ave fcst:');
  const fields=ranges(idx.join('\n'),stamp,lead);
  assert.deepEqual(fields[3],{start:1200,end:1599});assert.equal(fields[5].end,2463);
  assert.throws(()=>ranges(idx.slice(0,3).join('\n'),stamp,lead));
});
test('one hourly grid serves overview and adjacent regions including 360° seam',()=>{
  const packed=new Int16Array(1440*721*6);
  packed[(360*1440)*6]=310;
  packed[(360*1440+1439)*6]=290;
  packed[(360*1440+720)*6]=247;
  const snap={valid,stamp:'2026122300',packed};
  const view=regionFromGfs(snap,'world',valid);
  const tiles=['17-4','0-4','9-4','8-4'].map(key=>regionFromGfs(snap,key,valid));
  assert.equal(forecastSampler([view],'temperature')(0,0).temperature,31);
  const at=forecastSampler(tiles,'temperature');
  assert.equal(at(0,-.125).temperature,30);
  assert.equal(at(0,180).temperature,24.7);
  assert.equal(at(0,-180).temperature,24.7);
  assert.throws(()=>regionFromGfs(snap,'world',valid+7200000));
});

import {testWorker} from './test-worker';
import {build} from 'esbuild';

test('the actual Workers runtime accepts HTTP settings and refuses ambiguous redirects or whole files',async()=>{
  const code=await build({stdin:{resolveDir:process.cwd(),contents:`
    import {fetchGrib} from './src/server/gfs-grib';
    export default {async fetch(){
      try{await fetchGrib(1798005600000);return new Response('unexpected');}
      catch(e){return new Response(e.message);}
    }}`},format:'esm',bundle:true,write:false});
  const idx=gribFields.map(([name,level],i)=>[i+1,i*400,'d=2026122300',name,level,'6 hour fcst',''].join(':')).join('\n')+'\n7:2400:';
  let redirect=true;
  const mf=await testWorker({compatibilityDate:'2025-04-01',modules:true,script:code.outputFiles[0].text,outboundService:async req=>{
    if(redirect)return Response.redirect('https://example.org/untrusted');
    if(req.url.endsWith('.idx'))return new Response(idx);
    return new Response('whole resource');
  }});
  try{
    const attempt=async()=>await (await mf.dispatchFetch('https://localhost/')).text();
    assert.match(await attempt(),/index response 302/);redirect=false;
    assert.match(await attempt(),/GFS range 200/);
  }finally{await mf.dispose();}
});
