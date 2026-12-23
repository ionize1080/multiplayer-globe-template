import {test} from 'node:test';
import assert from 'node:assert/strict';
import {targetTime,timeCode,hourMs,roundedHour,stepLead,zoneLabel} from '../src/weather-time';
import {ForecastSequence,type Conditions} from '../src/client/weather-sequence';
import {forecastRun} from '../src/server/gfs-grib';
import {chooseSpatialFile,NoWindHour} from '../src/server/wind-source';
import {windPlans,unpackWind} from '../src/wind-grid';
import {blockGeometry} from '../src/forecast-block';

const hour=hourMs,base=roundedHour(),now=Date.now(),future=base+72*hour;
const tokyo:Conditions={bounds:{south:35,north:36,west:139,east:139.9},wind:true,scalar:false,mode:'auto'};
const url=(s:string)=>new URL(s,'https://ionize.club/');
function tile(path:string,delta=0){
  const key=url(path).searchParams.get('block')!;
  const target=Number(url(path).searchParams.get('at'))*hour;
  const g=blockGeometry(key)!;
  const data={...g,key,time:new Date(target+delta).toISOString(),fetchedAt:new Date().toISOString(),values:Array(g.width*g.height*6).fill(32)};
  return Response.json(data);
}
test('UTC hour identifiers handle year boundaries, bad keys and whole-hour playback bounds',()=>{
  const anchor=Date.parse('2026-12-31T23:45Z'),start=Date.parse('2027-01-01T00:00Z');
  assert.equal(targetTime(null,anchor),start);
  for(let i=-7;i<=73;i++){
    const at=start+i*hour;
    assert.equal(targetTime(timeCode(at),anchor),i< -6||i>72?undefined:at);
  }
  for(const invalid of ['',String(anchor),'345.14',' 45121','52412a','010200'])assert.equal(targetTime(invalid,anchor),undefined);
  assert.match(zoneLabel(start),/^UTC/);
  assert.equal(stepLead(71,3),72);
  assert.equal(stepLead(72,3),0);
  assert.equal(stepLead(-6,3),-3);
});
test('Both GFS cycles point at the requested hour including past playback',()=>{
  for(const n of [-6,-2,1,12,60,72]){
    const a=forecastRun(now,false,base+n*hour),b=forecastRun(now,true,base+n*hour);
    assert.equal(a.valid,base+n*hour);
    assert.equal(b.valid,a.valid);
    assert.equal(b.lead,a.lead+6);
    assert(a.lead>=4&&a.lead<100);
    assert(a.path.endsWith('.f'+String(a.lead).padStart(3,'0')));
  }
});
test('Model catalogue and wind decoder never substitute current weather for an unavailable hour',()=>{
  const meta={completed:true,reference_time:new Date(base-7*hour).toISOString(),valid_times:[base,future].map(t=>new Date(t).toISOString()),
    crs_wkt:'Reduced Gaussian Grid O1280',variables:['wind_u_component_10m','wind_v_component_10m']};
  assert.equal(chooseSpatialFile(meta,'ifs',now,future).valid,future);
  assert.throws(()=>chooseSpatialFile(meta,'ifs',now,future-hour),NoWindHour);
  const w=windPlans(tokyo.bounds)[1],bin=new Int16Array(w.width*w.height*2).buffer;
  assert.throws(()=>unpackWind(w,base-7*hour,base,bin,now,future));
  assert.equal(unpackWind(w,base-7*hour,future,bin,now,future).valid,future);
});
test('Temporal horizon selects IFS without downloading scalar fields or charging repeated requests',async()=>{
  const requests:string[]=[];
  const [msm,ifs]=windPlans(tokyo.bounds);
  const cache=new ForecastSequence(async path=>{
    requests.push(path);
    const u=url(path).searchParams,at=Number(u.get('at'))*hour;
    if(u.get('window')===msm.key)return new Response(null,{status:422,headers:{'X-Wind-From':String(base),'X-Wind-Through':String(base+30*hour)}});
    assert.equal(u.get('window'),ifs.key);
    return new Response(new Int16Array(2*ifs.width*ifs.height),{headers:{'X-Wind-Run':String(base-6*hour),'X-Wind-Valid':String(at),'X-Wind-Model':'ifs'}});
  });
  const read=()=>cache.get(tokyo,future,()=>{});
  const [a,b]=await Promise.all([read(),read()]);
  assert.equal(a.detail?.frame?.model,'ifs');
  assert.equal(a.detail?.frame?.valid,future);
  assert.deepEqual(a.blocks,[]);
  assert.equal(b,a);assert.equal(await read(),a);
  await cache.get(tokyo,future-hour,()=>{});
  assert.equal(requests.length,3);
  cache.clear();
});
test('Playback refuses mismatched GFS tiles, falls back from missing models and handles a lost session',async()=>{
  const v={...tokyo,mode:'gfs' as const};
  const outdated=new ForecastSequence(async path=>tile(path,-hour));
  await assert.rejects(()=>outdated.get(v,future,()=>{}),/不完整/);
  const missing=new ForecastSequence(async path=>path.includes('/wind?')?new Response(null,{status:503}):tile(path));
  const data=await missing.get(tokyo,future,()=>{});
  assert.equal(data.detail,undefined);assert.equal(Date.parse(data.blocks[0].time),future);
  let expired=0;
  const unauth=new ForecastSequence(async()=>new Response(null,{status:401}));
  await assert.rejects(()=>unauth.get(tokyo,future,()=>{expired++;}));
  assert.equal(expired,1);
});
test('Buffer warms only two next times, drops obsolete loads and clears outstanding resources',async()=>{
  let calls=0;
  const b=new ForecastSequence((_,init)=>new Promise((resolve,reject)=>{
    calls++;init?.signal?.addEventListener('abort',()=>reject(Error('Cancelled')));
  }));
  const v={...tokyo,wind:false,scalar:true};
  b.warm(v,[future-2*hour,future-hour,future],()=>{});
  assert.equal(calls,2);
  const active=b.get(v,future,()=>{});
  assert.equal(calls,3);
  b.clear();
  await assert.rejects(()=>active,/Cancelled/);
});

test('Scrubbing or pausing cancels speculative loads and retains the selected frame',async()=>{
  const calls:{signal:AbortSignal;priority?:string;reply:()=>void}[]=[];
  const v={...tokyo,wind:false,scalar:true};
  const cache=new ForecastSequence((path,init)=>new Promise((resolve,reject)=>{
    const signal=init!.signal!;
    calls.push({signal,priority:init?.priority,reply:()=>resolve(tile(path))});
    signal.addEventListener('abort',()=>reject(Error('Cancelled')));
  }));
  const active=cache.get(v,future-3*hour,()=>{});
  cache.warm(v,[future-2*hour,future-hour],()=>{});
  assert.deepEqual(calls.map(c=>c.priority),['high','low','low']);
  const prior=assert.rejects(()=>active,/Cancelled/);
  cache.retain(v,future-2*hour);
  assert.deepEqual(calls.map(c=>c.signal.aborted),[true,false,true]);
  const next=cache.get(v,future-2*hour,()=>{});
  assert.equal(calls.length,3);
  calls[1].reply();
  await prior;
  assert.equal((await next).valid,future-2*hour);
  cache.retain();
  assert.equal(await cache.get(v,future-2*hour,()=>{}),await next);
  assert.equal(calls.length,3);
  cache.clear();
});
