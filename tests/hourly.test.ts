import {displayHomeWind} from '../src/home-stations';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {testWorker} from './test-worker';
import {hourWindow,hourCell,hourPoint,curve,windBearingText,type HourRow} from '../src/hourly';
import {hourResponse,parseHours} from '../src/server/hourly';
import {hourMs,roundedHour} from '../src/weather-time';

function series(now:number){
  const units={time:'unixtime',temperature_2m:'°C',wind_speed_10m:'m/s',wind_direction_10m:'°',
    wind_gusts_10m:'m/s',precipitation:'mm',precipitation_probability:'%',relative_humidity_2m:'%',weather_code:'wmo code',pressure_msl:'hPa'};
  const hourly:Record<string,(number|null)[]>={};
  Object.keys(units).forEach((field,i)=>hourly[field]=new Array(78).fill([0,31,3.2,178,6.4,0,12,92,0,1004][i]));
  hourly.time=Array.from({length:78},(_,i)=>Math.floor(now/hourMs)*3600+(i-1)*3600);
  return {latitude:1.31,longitude:103.85,hourly,hourly_units:units};
}
test('Only canonical forecast cells can reach the provider',()=>{
  for(const key of ['','1234','1.2,3','-0,12','017,100','-9040,12012','159,18456','123,300#test','99999,4'])assert.equal(hourPoint(key),undefined);
  for(const lat of [-90,-1.014,1.306,90])for(const lon of [-180,0,103.8534,180]){
    const pt=hourPoint(hourCell(lat,lon))!;
    assert(Math.abs(pt.lat-lat)<=.0051&&Math.abs(pt.lon-lon)<=.0051);
  }
});
test('Rolling 72 hours stay aligned after midnight, reject invalid location, units and truncated windows',()=>{
  const now=Date.parse('2026-12-31T23:55Z'),cell=hourCell(1.31,103.85);
  const payload=series(now),data=parseHours(payload,cell,now);
  const first=hourWindow(data,now)!;
  assert.equal(first.start,roundedHour(now));assert.equal(first.rows.length,73);
  assert.deepEqual(first.rows[1],[31,3.2,178,6.4,0,12,92,0,1004]);
  assert.equal(hourWindow(data,now+2*hourMs)!.rows.length,73);
  assert.equal(hourWindow(data,now+4*hourMs),undefined);
  assert.throws(()=>parseHours(payload,'1000,10999',now));
  const wrongUnit=series(now);wrongUnit.hourly_units.wind_speed_10m='km/h';
  assert.throws(()=>parseHours(wrongUnit,cell,now));
  const missing=series(now);missing.hourly.time[32]=missing.hourly.time[33];
  assert.throws(()=>parseHours(missing,cell,now));
  const truncated=series(now);truncated.hourly.precipitation.pop();
  assert.throws(()=>parseHours(truncated,cell,now));
  const invalid=series(now);invalid.hourly.precipitation_probability[3]=120;
  assert.throws(()=>parseHours(invalid,cell,now));
});
test('The map anchor and the exact freshness clock stay independent on both sides of the half hour',()=>{
  const base=Date.parse('2026-12-23T08:00Z');
  for(const minute of [1,6,13,28,29,30,31,46,59]){
    const wall=base+minute*60000;
    const data=parseHours(series(wall),'131,10385',wall);
    for(const mapClock of [roundedHour(wall),roundedHour(wall-30000)]){
      const visible=hourWindow(data,wall,mapClock)!;
      assert.equal(visible.start,mapClock);
      assert.equal(visible.rows.length,73);
      assert.equal(visible.rows[72],data.rows[(mapClock-data.start)/hourMs+72]);
    }
    assert.equal(hourWindow({...data,updated:wall+6*60000},wall,base),undefined);
  }
});
test('Hourly chart keeps zero rainfall and splits gaps without inventing calm winds',()=>{
  const row:HourRow=[-2,3.4,225,7.4,0,0,0,0,1007];
  const data=Array.from({length:25},()=>[...row] as HourRow);
  data[7][1]=null;
  const line=curve(data,1)!;
  assert.equal(line.path.match(/M/g)?.length,2);
  assert.equal(line.points[7],null);assert.equal(line.points[24]?.[0],264);
  assert.equal(curve(data,4)?.max,0);
  assert(!/NaN/.test(curve(data,0)!.path));
  assert.equal(windBearingText(359),'北风');
  assert.equal(windBearingText(225),'西南风');
  assert.equal(windBearingText(null),'—');
});
test('A visitor and map reuse one hourly download and budgets do not consume city labels',async()=>{
  const mf=await testWorker({modules:true,script:'export default {fetch(){return new Response("ok")}}',compatibilityDate:'2025-04-01',d1Databases:['DB']});
  const original=globalThis.fetch;
  try{
    const db=await mf.getD1Database('DB');
    for(const sql of readFileSync('migrations/0001_weather_cache.sql','utf8').split(';').filter(s=>s.trim()))await db.prepare(sql).run();
    let requests=0;
    globalThis.fetch=async input=>{
      const u=new URL(String(input));requests++;
      assert.equal(u.hostname,'api.open-meteo.com');
      assert.equal(u.searchParams.get('hourly')?.split(',').length,9);
      assert.equal(u.searchParams.get('latitude'),'1.31');
      assert.equal(u.searchParams.get('wind_speed_unit'),'ms');
      return Response.json(series(Date.now()));
    };
    const get=(cell:string,visitor=true)=>hourResponse(new Request('https://ionize.club/api/observatory/hourly?cell='+cell),db as any,'sample',visitor);
    assert.equal((await get('99999,2')).status,400);
    const [one,two]=await Promise.all([get('131,10385'),get('131,10385')]);
    const three=await get('131,10385',false);
    assert.equal(one.status,200);assert.equal(two.status,200);assert.equal(three.status,200);
    assert.deepEqual(await one.json(),await three.json());
    assert.equal(requests,1);
    const total=await db.prepare("SELECT used FROM globe_weather_usage WHERE bucket LIKE 'global-day:%'").first<{used:number}>();
    assert.equal(total?.used,1);
    assert.equal(await db.prepare("SELECT used FROM globe_weather_usage WHERE bucket LIKE 'user-day:native-point:%'").first(),null);
    await db.prepare("UPDATE globe_weather_usage SET used=450 WHERE bucket LIKE 'hourly-guest-day:%'").run();
    assert.equal((await get('130,10385')).status,429);
    assert.equal((await get('131,10385')).status,200);
    assert.equal(requests,1);
  }finally{globalThis.fetch=original;await mf.dispose();}
});


import {chartSummary,chartTicks,referenceWindow} from '../src/hourly';
import {sharedCityRequest} from '../src/client/city-index';
test('hour references select only a real grid interval and ignore expired or untrusted values',()=>{
  const now=Date.parse('2026-12-23T09:50Z'),floor=Math.floor(now/hourMs)*hourMs;
  const data=parseHours(series(now),'131,10385',now);
  const link='?guest=1&place=1880252&forecast=wind&at='+floor/hourMs+'&span=0';
  const request=sharedCityRequest(link)!;
  assert.equal(request.metric,1);
  const single=referenceWindow(data,request.reference,now)!;
  assert.equal(single.start,floor);
  assert.equal(single.rows[0],data.rows[1]);
  assert.equal(single.rows.length,25);
  for(const suffix of ['100','72.4','-1','000','&span=1','7&at=402000'])
    assert.equal(sharedCityRequest(link.slice(0,-1)+suffix)?.reference,undefined);
  assert.equal(referenceWindow(data,{start:floor+hourMs,span:0},now),undefined);
  assert.equal(referenceWindow(data,{start:floor-2*hourMs,span:1},now),undefined);
  assert.equal(referenceWindow(data,{start:floor+2*hourMs,span:72},now),undefined);
  assert.equal(referenceWindow(data,{start:floor,span:24},now+4*hourMs),undefined);
  for(const span of [1,2,3,6,7,12,23,24,25,48,72]){
    const range=referenceWindow(data,{start:floor+hourMs,span},now)!;
    assert.equal(range.rows.length,span+1);
    const ticks=chartTicks(span);
    assert.equal(ticks[0],0);assert.equal(ticks.at(-1),span);
    assert.deepEqual(ticks,[...new Set(ticks)]);
    assert.equal(chartSummary(range.rows,4)?.hours,span);
  }
  for(const [field,id] of [['humidity',6],['pressure',8]] as const)
    assert.equal(sharedCityRequest(link.replace('wind',field))?.metric,id);
});
test('instant readings use the first hour, accumulation uses the next hour and partial data stays qualified',()=>{
  const rows:HourRow[]=[[4,1,80,5,38,60,47,0,1000],[5,3,90,5,.1,60,48,0,1001],[36,49,80,5,.2,60,99,0,1040]];
  assert.equal(chartSummary(rows,4)?.sum,.3);
  assert.deepEqual(chartSummary(rows,1),{min:1,max:3,complete:true,sum:null,hours:2});
  assert.equal(chartSummary(rows,6)?.max,48);
  assert.equal(chartSummary(rows,8)?.min,1000);
  assert.ok((curve(rows,8)?.points[0]?.[1]??0)>50);
  rows[1][4]=null;rows[1][6]=null;
  assert.equal(chartSummary(rows,4)?.sum,null);
  assert.equal(chartSummary(rows,6)?.complete,false);
});

test('shared weather headers match map units even when a link opens rainfall first',()=>{
  assert.equal(displayHomeWind(3.6,true),'1.0 m/s');
  assert.equal(displayHomeWind(10.1,true),'2.8 m/s');
  assert.equal(displayHomeWind(0,true),'0.0 m/s');
  assert.equal(displayHomeWind(10.1,false),'10.1 km/h');
});
