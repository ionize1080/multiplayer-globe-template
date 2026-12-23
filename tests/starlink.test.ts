import {test} from 'node:test';
import assert from 'node:assert/strict';
import {testWorker} from './test-worker';
import {readFileSync} from 'node:fs';
import {json2satrec} from 'satellite.js';
import {parseOrbitCsv,parseTles,packElements,sampleEvenly,unpackElements} from '../src/starlink';
import {catalog,orbitAge,seededAt} from '../src/server/starlink';
import {orbitPosition} from '../src/client/orbit-sampler';

const orbit={OBJECT_NAME:'TEST',OBJECT_ID:'2026-001A',ELEMENT_SET_NO:999,NORAD_CAT_ID:100321,
  EPOCH:'2026-12-22T15:15:26.123456',MEAN_MOTION:15.14,ECCENTRICITY:.00022,INCLINATION:53.1444,
  RA_OF_ASC_NODE:143.1347,ARG_OF_PERICENTER:157.231,MEAN_ANOMALY:202.88,BSTAR:.0002,
  MEAN_MOTION_DOT:.00032407,MEAN_MOTION_DDOT:0};
test('compact OMM preserves six digit identity and propagated position',()=>{
  const packed=packElements(orbit)!;
  assert.equal(packed[0],100321);
  const time=Date.parse('2026-12-23T00:00:00Z');
  assert.ok(orbitPosition(json2satrec(orbit),time));
  assert.deepEqual(orbitPosition(json2satrec(unpackElements(packed)),time),orbitPosition(json2satrec(orbit),time));
  assert.equal(packElements({...orbit,EPOCH:'invalid'}),undefined);
  assert.equal(packElements({...orbit,MEAN_MOTION:0}),undefined);
  assert.ok(parseTles(readFileSync('public/starlink-sample.tle','utf8')).length>=50);
  const items=sampleEvenly(sampleEvenly(Array.from({length:10532},(_,i)=>i),8000),2200);
  assert.equal(new Set(items).size,2200);
  assert.ok(items[0]<6&&items.at(-1)!>10525);
});
test('orbit requests share one cross-region lease and retain the last good catalog on failure',async()=>{
  const mf=await testWorker({modules:true,script:'export default {fetch(){return new Response("ok")}}',compatibilityDate:'2025-04-01',d1Databases:['DB']});
  const original=globalThis.fetch;
  try{
    const db=await mf.getD1Database('DB');
    for(const sql of readFileSync('migrations/0001_weather_cache.sql','utf8').split(';').filter(s=>s.trim()))await db.prepare(sql).run();
    let hits=0;
    const tasks:Promise<unknown>[]=[];
    const ctx={waitUntil:(task:Promise<unknown>)=>{tasks.push(task);}};
    globalThis.fetch=async input=>{
      assert.match(String(input),/sup-gp\.php\?FILE=starlink&FORMAT=csv/);hits++;
      if(hits>1)return new Response(null,{status:503});
      return new Response(Object.keys(orbit).join(',')+'\n'+Array.from({length:10532},(_,i)=>Object.values({...orbit,OBJECT_NAME:'STARLINK-'+i,NORAD_CAT_ID:99871+i}).join(',')).join('\n'));
    };
    const both=await Promise.all([catalog(db,ctx),catalog(db,ctx)]);
    assert.ok(both.every(c=>c.count===10532&&c.tles.length===8000));assert.equal(hits,1);
    assert.equal((await catalog(db,ctx)).source,'CelesTrak SupGP');
    assert.equal(hits,1);
    await db.prepare("UPDATE globe_weather_cache SET expires_at=0,lease_until=0").run();
    assert.equal((await catalog(db,ctx)).stale,true);
    await Promise.all(tasks);assert.equal(hits,2);
    assert.equal((await catalog(db,ctx)).count,10532);assert.equal(hits,2);
  }finally{globalThis.fetch=original;await mf.dispose();}
});

test('public orbit snapshot is the dated acquisition, sampled without duplicate catalog numbers',()=>{
  const preview=JSON.parse(readFileSync('public/data/starlink-preview.json','utf8'));
  assert.equal(preview.source,'CelesTrak SupGP');assert.equal(Date.parse(preview.fetchedAt),seededAt);
  assert.ok(preview.count>=8000);
  assert.equal(preview.tles.length,8000);
  assert.equal(new Set(preview.tles.map((row:number[])=>row[0])).size,8000);
  assert.equal(orbitAge(preview,seededAt+7199999),'fresh');
  assert.equal(orbitAge(preview,seededAt+7200000),'stale');
  assert.equal(orbitAge(preview,seededAt+86400001),'expired');
});
test('Starlink CSV picks newer epochs and rejects unrelated or malformed elements',()=>{
  const row={...orbit,OBJECT_NAME:'STARLINK-321'};
  const line=(p:typeof row)=>Object.values(p).join(',');
  const actual=parseOrbitCsv([Object.keys(row).join(','),line(row),line({...row,EPOCH:'2026-12-22T14:51:00.100'}),line({...row,OBJECT_NAME:'ISS',NORAD_CAT_ID:1}),line({...row,NORAD_CAT_ID:4,MEAN_MOTION:0}),line({...row,NORAD_CAT_ID:88}).replace('15.14','')].join('\r\n'));
  assert.equal(actual.length,1);
  assert.deepEqual(actual[0],packElements(row));
});
