import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {testWorker} from './test-worker';
import {blockGeometry,forecastSampler,regionalKeys,type ForecastBlock} from '../src/forecast-block';
import {decodeForecast,forecastBlock} from '../src/server/forecast';

test('Singapore and Johor share the same GFS block through zooms; boundaries wrap',()=>{
  for(const span of [.03,.5,2,3])assert.deepEqual(regionalKeys({west:103.8-span,east:103.8+span,south:1.3-span,north:1.3+span}),['5-4']);
  assert.deepEqual(regionalKeys({west:179,east:-179,north:1,south:-1}),['8-4','9-4']);
  assert.deepEqual(regionalKeys({west:-1,east:1,north:90,south:89}),['17-8','0-8']);
  assert.deepEqual(regionalKeys({west:-180,east:180,north:90,south:-90}),[]);
  for(const key of ['18-2','1-9','1-20','world1','01-0','-1-2'])assert.equal(blockGeometry(key),null);
  assert.throws(()=>decodeForecast('world',new ArrayBuffer(24)));
});

function fixture(key:string):ForecastBlock{
  const geo=blockGeometry(key)!;
  const values=Array.from({length:geo.width*geo.height},()=>[300,800,10100,250,30,-40]).flat();
  const date=new Date().toISOString();
  return {key,...geo,time:date,fetchedAt:date,values};
}

test('forecast sampler keeps channels, component wind and longitude correct',()=>{
  const b=fixture('5-4'),world=fixture('world');
  b.values[0]=200;world.values[0]=-300;
  assert.deepEqual(forecastSampler([b],'temperature')(9.875,100.125),{temperature:27.5,wind:5,u:3,v:-4});
  assert.equal(forecastSampler([b],'pressure')(1,103).temperature,1010);
  assert.equal(forecastSampler([b],'humidity')(1,103).temperature,80);
  assert.equal(forecastSampler([b],'cloud')(1,103).temperature,25);
  assert.equal(forecastSampler([world],'temperature')(90,-1).temperature,0);
  assert.equal(forecastSampler([b],'temperature')(0,0).temperature,null);
  b.values[0]=null;
  assert.equal(forecastSampler([b],'temperature')(9.9,100.05).temperature,null);
});

test('cached GFS blocks remain available after the old viewport budget is exhausted',async()=>{
  const mf=await testWorker({modules:true,script:'export default {fetch(){return new Response("ok")}}',compatibilityDate:'2025-04-01',d1Databases:['DB']});
  const previous=globalThis.fetch;
  try{
    const db=await mf.getD1Database('DB');
    for(const sql of readFileSync('migrations/0001_weather_cache.sql','utf8').split(';').filter(s=>s.trim()))await db.prepare(sql).run();
    const now=Math.floor(Date.now()/1000);
    await db.prepare("INSERT INTO globe_weather_usage VALUES(?,1600,?)").bind('user-day:viewport:test:'+Math.floor(now/86400),now+86400).run();
    const seed=fixture('5-4');
    await db.prepare("INSERT INTO globe_weather_cache(cache_key,payload,expires_at) VALUES('gfs-v1:5-4',?,?)").bind(JSON.stringify(seed),now+300).run();
    let calls=0;globalThis.fetch=async()=>{calls++;throw Error('offline');};
    const request=new Request('https://ionize.club/api/globe/forecast?block=5-4');
    const data=await (await forecastBlock(request,db)).json();
    assert.equal(data.values[0],300);assert.equal(calls,0);
    assert.equal((await forecastBlock(new Request('https://ionize.club/?block=bad'),db)).status,400);
    await db.prepare("UPDATE globe_weather_cache SET expires_at=?").bind(now-300).run();
    assert.equal((await (await forecastBlock(request,db)).json()).stale,true);
    assert.equal(calls,2,'the independent NOAA export and Unidata NCSS are each tried once');
    await db.prepare("UPDATE globe_weather_cache SET expires_at=?").bind(now-6*3600).run();
    assert.equal((await forecastBlock(request,db)).status,503);
    assert.equal((await db.prepare("SELECT SUM(used) AS n FROM globe_weather_usage WHERE bucket LIKE 'user-day:viewport:%'").first<{n:number}>())?.n,1600);
  }finally{globalThis.fetch=previous;await mf.dispose();}
});
