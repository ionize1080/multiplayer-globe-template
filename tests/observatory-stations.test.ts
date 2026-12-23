import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {testWorker} from './test-worker';
import {homeWeather,stationFeed} from '../src/server/home-weather';
import {stations} from '../src/home-stations';
import {nativeWeatherPoints} from '../src/server/weather-access';
import {cityOverview} from '../src/client/city-overview';
import {divisionTerm,lookupCode,branchesFor,divisionKeys,type Divisions,type Directory} from '../src/client/city-index';
import {solarDay,localDay,relativeBearing} from '../src/daylight';
const load=(key:string)=>JSON.parse(readFileSync('public/data/reference/'+key+'.json','utf8'));

test('featured weather, city names and detail coordinates belong to the same gazetteer record',()=>{
  assert.equal(new Set(stations.map(p=>p.id)).size,stations.length);
  for(const item of stations){
    const p=cityOverview.find(row=>row.id===item.id);
    const profile=load('profiles/'+item.id%512)[item.id];
    assert.equal(profile[0],item.name);
    assert.equal(profile[7],item.zone,item.name);
    if(p){
      assert.equal(p.name,item.name);
      assert.ok(Math.abs(p.lat-item.lat)<.0001&&Math.abs(p.lon-item.lon)<.0001);
    }
  }
});
test('public observatory shares in-flight stations and cached native weather with authenticated map details',async()=>{
  const mf=await testWorker({modules:true,script:'export default {fetch(){return new Response("ok")}}',compatibilityDate:'2025-04-01',d1Databases:['DB']});
  const db=await mf.getD1Database('DB'),original=globalThis.fetch,clock=Date.now;
  let wall=Date.parse('2026-12-23T05:29:59.990Z');
  Date.now=()=>wall;
  try{
    for(const sql of readFileSync('migrations/0001_weather_cache.sql','utf8').split(';').filter(s=>s.trim()))await db.prepare(sql).run();
    let requests=0;
    globalThis.fetch=async input=>{
      const u=new URL(String(input));requests++;
      // Reproduce an upstream response finishing in the next station slot.
      wall=Date.parse('2026-12-23T05:30:00.125Z');
      assert.equal(u.hostname,'api.open-meteo.com');
      const lats=u.searchParams.get('latitude')!.split(',').map(Number);
      const lons=u.searchParams.get('longitude')!.split(',').map(Number);
      assert.equal(lats.length,stations.length);
      return Response.json(lats.map((latitude,i)=>({latitude,longitude:lons[i],current:{
        time:'2026-12-23T05:30',temperature_2m:30-i,weather_code:i%3,wind_speed_10m:2.5,relative_humidity_2m:70-i
      },current_units:{temperature_2m:'°C'}})));
    };
    const [feed,other]=await Promise.all([homeWeather(db),homeWeather(db)]);
    const cache=await homeWeather(db);
    assert.deepEqual(cache,other);
    assert.deepEqual(feed,other);
    assert.equal((await db.prepare("SELECT expires_at FROM globe_weather_cache WHERE cache_key='home-stations:v3'").first<{expires_at:number}>())?.expires_at,Date.parse('2026-12-23T05:45Z')/1000);
    assert.equal(Object.keys(feed.cities).length,stations.length);
    assert.equal(feed.cities[stations[0].id].windSpeed,9);
    const downstream=await nativeWeatherPoints(db,[...stations].reverse(),'authenticated');
    assert.deepEqual(stationFeed(downstream.points).cities,feed.cities);
    assert.equal(requests,1);
    assert.equal((await db.prepare("SELECT used FROM globe_weather_usage WHERE bucket LIKE 'global-day:%'").first<{used:number}>())?.used,stations.length);
  }finally{Date.now=clock;globalThis.fetch=original;await mf.dispose();}
});
test('statistics and civil affairs keep their own codes, even when same digits name two towns',()=>{
  const yn:Divisions=load('divisions/53'),dir:Directory=load('divisions/index');
  assert.deepEqual(divisionTerm('民政 ５３２５２４１０００００'),{source:'mca',code:'532524100'});
  assert.deepEqual(divisionTerm('统计 532524101'),{source:'nbs',code:'532524101'});
  assert.deepEqual(divisionTerm('23.602,102.830'),null);
  assert.deepEqual(divisionKeys('530000000'),['530000000','530000','5300','53']);
  const county=lookupCode('532524',yn,dir.versions,'nbs')[0];
  assert.equal(county.name,'建水县');
  assert.ok('placeId' in county&&county.placeId===1806146);
  assert.deepEqual(branchesFor('532524101',yn.nbs),['53','5325','532524']);
  const [a,b]=lookupCode('532524101',yn,dir.versions);
  assert.equal(a.name,'临安镇');assert.equal(b.name,'官厅镇');
  assert.ok('placeId' in a&&'placeId' in b&&a.placeId!==b.placeId);
  const other=lookupCode('532524100',yn,dir.versions,'mca')[0];
  assert.equal(other.name,a.name);
  assert.ok('placeId' in a&&'placeId' in other&&other.placeId===a.placeId);
  assert.notEqual(a.placeId,county.placeId);
  const profile=load('profiles/'+a.placeId%512)[a.placeId];
  assert.equal(profile[10],'532524101');assert.equal(profile[12],'532524100');
});
test('local time and sun path handle polar day/night, date-line civil dates and direction',()=>{
  assert.equal(solarDay(78,16,2026,6,21).polar,'day');
  assert.equal(solarDay(78,16,2026,12,21).polar,'night');
  const sg=localDay(Date.UTC(2026,11,22,4),'Asia/Singapore',1.29,103.85);
  assert.equal(sg.daylight,true);assert.equal(sg.time,'12:00');
  assert.ok(sg.minutes>714&&sg.minutes<736);
  const samoa=localDay(Date.UTC(2026,0,1,23,30),'Pacific/Apia',-13.83,-171.75);
  assert.equal(samoa.date,'1月2日');assert.equal(samoa.daylight,true);
  assert.equal(relativeBearing({lat:0,lon:179.8},{lat:0,lon:-179.8}),'东');
});
