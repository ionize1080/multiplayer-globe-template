import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {GlobeQuality} from '../src/client/globe-quality';
import {interval,orbitBatch,paintOrbits,sampler} from '../src/client/orbit-batch';
import {sampleEvenly,type StarCatalog} from '../src/starlink';

test('the background orbit batch tracks SGP4, packs valid entries and skips stale times',()=>{
 const data=JSON.parse(readFileSync('public/data/starlink-preview.json','utf8')) as StarCatalog;
 const rows=sampleEvenly(data.tles,64);
 const exact=sampler(rows),start=Date.parse(data.fetchedAt);
 const values=orbitBatch(rows.length,exact,start);
 assert.equal(values.length,64*12);
 const frame={generation:3,start,values},out=new Float32Array(64*3);
 for(const dt of [0,3811,8863,interval]){
  assert.equal(paintOrbits(frame,start+dt,out),64);
  for(let i=0;i<64;i++){
   const v=exact(i,start+dt)!;
   const error=Math.hypot(...v.position.map((p,k)=>p-out[i*3+k]))*6371000;
   assert.ok(error<1,'SGP4 interpolation error '+error);
  }
 }
 assert.equal(paintOrbits(frame,start-1000,out),0);
 assert.equal(paintOrbits(frame,start+interval+1,out),0);
 assert.equal(orbitBatch(1,()=>null,start).length,0);
});
test('adaptive resolution ignores tab suspension and a single slow interval',()=>{
 const q=new GlobeQuality();let now=2;
 const initial=q.scale(660,2);q.sample(now);
 for(let i=0;i<50;i++)q.sample(now+=33);
 assert.equal(q.scale(660,2),initial);
 q.sample(now+=60000);
 assert.equal(q.fps,0);
 for(let i=0;i<100;i++)q.sample(now+=33);
 assert.ok(q.scale(660,2)<initial);
 q.mode='fine';assert.equal(q.scale(660,2),2);
 q.mode='fast';assert.ok(q.scale(660,2)<1.1);
});
