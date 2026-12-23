import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lambert,gaussianRow,rowCount,rowOffset,windWindow,windPlans,sampleWind,unpackWind,coversWind,type WindFrame,type WindWindow} from '../src/wind-grid';
import {packVector,rangeBackend,chooseSpatialFile,spatialRanges} from '../src/server/wind-source';
import {WindStore,windFootprint} from '../src/client/wind-store';
import {gridReadings} from '../src/client/map-observation';

const hour=3600000;
const now=Date.parse('2026-12-23T07:04:00Z'),valid=Math.round(now/hour)*hour;
const box=(x:number,y:number,d=.7)=>({west:x-d,east:x+d,south:y-d,north:y+d});
function frame(w:WindWindow):WindFrame{
  const uv=new Int16Array(2*w.width*w.height);
  for(let i=0;i<uv.length;i+=2){uv[i]=60;uv[i+1]=80;}
  return {...w,run:valid-7*hour,valid,uv};
}

test('Model choice covers the whole view, including seams, before upgrading GFS',()=>{
  for(const [lon,lat,expected] of [[102,25,'ifs'],[103.8,1.33,'ifs'],[104.07,30.57,'ifs'],[121.47,31.23,'msm'],[139.75,35.68,'msm'],[-118.24,34.05,'hrrr'],[-74,40.7,'hrrr']] as const){
    const b=box(lon,lat),w=windPlans(b)[0];
    assert.equal(w.model,expected);assert.deepEqual(w,windWindow(w.key));
    assert(coversWind(w,windFootprint(b,frame(w))));
    assert.equal(windPlans(b,'global')[0].model,'ifs');
    assert.equal(windPlans(b,'gfs').length,0);
  }
  assert.equal(windPlans(box(120.5,31.23))[0].model,'ifs');
  assert.equal(windPlans(box(0,0,60)).length,0);
  assert.equal(windPlans(box(0,89,.3)).length,0);
  for(const key of ['msm-5-0-0','ifs-1-999-400','msm-1--2-12','hrrr-1-1600-640','ifs-0-20-0','msm-0-1-2','ifs-1-1-0//x'])
    assert.equal(windWindow(key),undefined);
});

test('O1280 row offsets, roots, packed Greenwich crossing and antimeridian',()=>{
  assert.equal(rowOffset(2560),6599680);
  for(let y=0;y<2560;y++)assert.equal(rowOffset(y+1)-rowOffset(y),rowCount(y));
  for(const [y,lat] of [[400,61.827766],[854,29.9121259],[1279,.0351493842],[1780,-35.1845335]])
    assert(Math.abs(gaussianRow(lat)-y)<.00001);
  for(const west of [-1,179]){
    const b={west,east:west===179?-179:1,south:-2,north:3};
    const w=windPlans(b)[0],range=spatialRanges(w)[1],n=range.end-range.start;
    const uv=packVector(w,new Float32Array(n).fill(3),new Float32Array(n).fill(4));
    for(const lon of [west,b.east,west+1]){
      const sample=sampleWind({...frame(w),uv},1,lon);
      assert.deepEqual(sample,{u:3,v:4,wind:5});
    }
  }
});
test('HRRR grid angles and coordinates agree with independent PROJ calculations',()=>{
  for(const [lat,lon,x,y,theta] of [[34,-118.24,265.329598,433.855366,-12.910954],[40.7128,-74.006,1552.625644,694.996865,14.625359]]){
    const p=lambert(lat,lon),f=frame(windPlans(box(lon,lat))[0]);
    assert(Math.abs(p.x-x)<1e-5&&Math.abs(p.y-y)<1e-5&&Math.abs(p.angle*180/Math.PI-theta)<1e-5);
    const sample=sampleWind(f,lat,lon)!;
    assert(Math.abs(sample.wind-5)<1e-7);
    assert(Math.abs(Math.atan2(sample.u,sample.v)-Math.atan2(3,4)-theta*Math.PI/180)<1e-7);
  }
});
test('Window response rejects mismatched dimensions and timestamps. MCP cites the exact wind model.',()=>{
  const w=windPlans(box(140,35))[0],f=frame(w);
  const raw=f.uv.buffer as ArrayBuffer;
  assert.throws(()=>unpackWind(w,f.run,f.valid,raw.slice(4),now));
  assert.throws(()=>unpackWind(w,f.run,f.valid+2*hour,raw,now));
  const data=gridReadings([],[{lat:35,lon:140,row:1,col:1}],unpackWind(w,f.run,f.valid,raw,now))!;
  assert.equal(data.windGrid?.model,'JMA MSM · 约 5 km');
  assert.equal(data.rows[0][6],5);
  assert.equal(data.validUTC,new Date(valid).toISOString());
  assert.equal(sampleWind(f,0,0),undefined);
});
test('Model directory validates fields, run and valid times, grid and file identity',async()=>{
  const meta={completed:true,reference_time:'2026-12-23T00:00:00Z',valid_times:['2026-12-23T07:00Z'],
    crs_wkt:'Reduced Gaussian Grid O1280',variables:['wind_u_component_10m','wind_v_component_10m']};
  const file=chooseSpatialFile(meta,'ifs',now);
  assert(file.url.endsWith('ecmwf_ifs/2026/12/23/0000Z/2026-12-23T0700.om'));
  for(const change of [{completed:false},{variables:[]},{valid_times:[]},{crs_wkt:'wrong'},{reference_time:'bad'}])
    assert.throws(()=>chooseSpatialFile({...meta,...change},'ifs',now));
  let calls=0;
  const backend=await rangeBackend(async(s,n)=>({data:new Uint8Array(n),size:1500000,etag:'rev'+calls++}));
  assert.equal((await backend.getBytes(1499990,10)).length,10);
  assert.equal(calls,1);
  await assert.rejects(()=>backend.getBytes(-1,50));
  await assert.rejects(()=>backend.getBytes(0,30),/Changed/);
});
test('A late response only warms its own area, and failed regional wind can use IFS',async ctx=>{
  ctx.mock.method(Date,'now',()=>now);
  const tokyo=box(139.5,35.75),sg=box(103.8,1.24);
  const store=new WindStore(async w=>w.model==='msm'?{code:503}:{frame:frame(w),elapsed:42,cache:'edge'});
  const first=store.find(tokyo,'auto',now).toLoad!;
  assert.equal(first.model,'msm');
  await store.update(first,()=>{});
  const next=store.find(tokyo,'auto',now).toLoad!;
  assert.equal(next.model,'ifs');
  await store.update(next,()=>{});
  assert.equal(store.find(tokyo,'auto',now).available?.frame.model,'ifs');
  assert.equal(store.find(sg,'auto',now).available,undefined);
  assert.equal(store.find(tokyo,'gfs',now).available,undefined);
});

import {windFromDegrees,windBearingText,windMotion,isCalmWind} from '../src/wind-bearing';
import {forecastFields,needsPressureOrScalars} from '../src/client/map-observation';
import {blockGeometry} from '../src/forecast-block';
test('Tool and wind card report the meteorological origin, including the exact centre, never the downwind arrow',()=>{
  for(const [u,v,from] of [[0,-5,0],[-5,0,90],[0,5,180],[5,0,270],[0,0,null],[NaN,1,null],[null,2,null]] as const){
    assert.equal(windFromDegrees(u,v),from);
  }
  const f=frame(windPlans(box(140,35))[0]);
  for(let i=0;i<f.uv.length;i+=2){f.uv[i]=13;f.uv[i+1]=-51;}
  const place={lat:35,lon:140,row:3,col:3};
  const result=gridReadings([],[{...place,lat:-20,row:0},place],f)!;
  assert.equal(result.rows.length,1);
  assert.deepEqual(result.windFromDeg,[346]);
  assert.deepEqual(result.centerSample,{lat:35,lon:140,model:'JMA MSM · 约 5 km',windSpeedMps:2.6,
    windFromDeg:346,windFromZh:windBearingText(346),flowToDeg:166,flowToZh:'南东南',validUTC:new Date(f.valid).toISOString()});
  assert.equal(gridReadings([],[{...place,col:1}],f)?.centerSample,undefined);
  f.uv.fill(0);
  const calm=gridReadings([],[place],f)!;
  assert.equal(calm.centerSample?.flowToDeg,null);
  assert.equal(calm.centerSample?.windFromDeg,null);assert.equal(calm.centerSample?.windFromZh,'静风');
});
test('The weather tool can retrieve missing pressure only for the exact displayed hour and bounded selection',async()=>{
  assert.equal(needsPressureOrScalars('地图中心风速、风向和模式？'),false);
  assert.equal(needsPressureOrScalars('这片气旋的气压分布？'),true);
  const ctl=new AbortController(),calls:string[]=[];
  const get=(points:Array<{lat:number;lon:number}>,shift=0)=>forecastFields(points,valid,ctl.signal,()=>{},async input=>{
    const url=new URL(String(input),'https://ionize.club/');
    const key=url.searchParams.get('block')!;
    assert.equal(Number(url.searchParams.get('at'))*hour,valid);
    calls.push(key);
    const geo=key==='world'?{...blockGeometry(key)!,width:360,height:181,step:1}:blockGeometry(key)!;
    return Response.json({...geo,key,time:new Date(valid+shift).toISOString(),fetchedAt:new Date(now).toISOString(),
      values:Array(geo.width*geo.height*6).fill(27)});
  });
  const near=[{lat:35,lon:140},{lat:35.01,lon:140.1},{lat:35,lon:139}];
  await get(near);assert.deepEqual(calls,['7-6','6-6']);
  await get(near.map((p,i)=>({...p,lon:[-178,177,-179][i]})));assert.deepEqual(calls.slice(2),['9-6','8-6']);
  await get([0,30,60,90,120].map(lon=>({lat:0,lon})));assert.equal(calls.at(-1),'world');
  await assert.rejects(()=>get(near,hour),/不完整/);
  ctl.abort();await assert.rejects(()=>get(near),{name:'AbortError'});
});

test('all sixteen wind origins and flow destinations stay opposite, with calm and north handled separately',()=>{
  assert.equal(windFromDegrees(0,.2),null);assert.equal(windFromDegrees(0,.21),180);
  assert.equal(isCalmWind(null),false);assert.equal(isCalmWind(-2),false);
  assert.equal(isCalmWind(.1999999),true);
  assert.deepEqual(windMotion(undefined),{flowToDeg:null,flowToZh:null});
  assert.deepEqual(windMotion(0),{flowToDeg:180,flowToZh:'南'});
  assert.deepEqual(windMotion(179.91),{flowToDeg:0,flowToZh:'北'});
  assert.deepEqual(windMotion(346),{flowToDeg:166,flowToZh:'南东南'});
  for(let angle=0;angle<360;angle+=.25){
    const flow=windMotion(angle);
    assert.equal(flow.flowToDeg,(Math.round(angle)+180)%360);
    assert.equal(flow.flowToZh+'风',windBearingText(angle+180));
  }
});

import {labelField,mapReadings,readoutColor,describeWind} from '../src/client/city-readings';
import {forecastPoint} from '../src/forecast-point';
import type {ForecastBlock} from '../src/forecast-block';
test('city readouts, tool and detail all use the same wind hour, grid and direction',()=>{
  const f=frame(windPlans(box(140,35))[0]),point={row:3,col:3,lat:35,lon:140};
  for(let i=0;i<f.uv.length;i+=2){f.uv[i]=13;f.uv[i+1]=-51;}
  const layer=mapReadings([],f,'wind',f.valid,now);
  const result=layer.at(point.lat,point.lon,now)!;
  const tool=gridReadings([],[point],f)!.centerSample!;
  assert.equal(+result.value.toFixed(1),tool.windSpeedMps);
  assert.equal(result.flow?.flowToDeg,166);
  assert.match(describeWind(result),/北西北风 346° · 吹向南东南 166°/);
  assert.equal(result.model,tool.model);
  assert.equal(result.at,Date.parse(tool.validUTC));
  assert.equal(layer.at(31,41,now),undefined);
  assert.equal(mapReadings([],f,'wind',valid+hour,now).at(35,140,now),undefined);
  assert.equal(mapReadings([],f,'pressure',valid,now).at(35,140,now),undefined);
  assert.equal(labelField('auto',true,false,'cloud'),'wind');
  assert.equal(labelField('temperature',true,false,'cloud'),'temperature');
  assert.equal(labelField('auto',false,true,'cloud'),'cloud');
  assert.equal(labelField('auto',false,false,'cloud'),'temperature');
  f.uv.fill(0);assert.equal(describeWind(layer.at(35,140,now)!),'静风');
});
test('layer values agree at 20-degree tile seams, antimeridian, north and south poles',()=>{
  const stamp=Date.now();
  const tile=(key:string,shift:number):ForecastBlock=>{
    const size=blockGeometry(key)!;
    const values=new Int16Array(size.height*size.width*6);
    for(let i=0;i<values.length;i+=6)values.set([220+shift,680+shift,10133+shift,360+shift,30,40],i);
    return {...size,key,time:new Date(valid).toISOString(),values,fetchedAt:new Date(stamp).toISOString()};
  };
  const blocks=[tile('6-5',10),tile('6-6',20),tile('7-6',30),tile('9-6',40),tile('0-8',50),tile('0-0',60),tile('world',70)];
  const probes=[[30,120,20],[29.999,120,10],[30,140,30],[30,-180,40],[30,180,40],[90,0,50],[-90,0,60],[30,101,70]];
  for(const [lat,lon,shift] of probes){
    const point=forecastPoint(blocks,lat,lon)!;
    const ai=gridReadings(blocks,[{lat,lon,col:3,row:3}])!;
    assert.equal(point.step,shift===70?2:.25);
    assert.equal(point.current.temperature_2m,22+shift/10);
    assert.equal(ai.rows[0][8],point.current.temperature_2m);
    for(const [f,index] of [['humidity',9],['pressure',7],['cloud',10],['wind',6],['temperature',8]] as const){
      const layer=mapReadings(blocks,undefined,f,valid,stamp);
      const r=layer.at(lat,lon,stamp)!;
      assert.equal(r.value,ai.rows[0][index],f+' '+lat+' '+lon);
      assert.doesNotMatch(readoutColor(f,r.value),/NaN/);
      assert.equal(layer.at(lat,lon,stamp+6*hour),undefined);
    }
  }
  assert.equal(mapReadings(blocks,undefined,'humidity',valid+hour).at(30,120),undefined);
});
