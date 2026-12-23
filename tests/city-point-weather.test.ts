import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {testWorker} from './test-worker';
import {cityPointPolicy,nativeWeatherPoints,visibleCityWeather,weatherPoint,WeatherLimit} from '../src/server/weather-access';import {weatherLocation} from '../src/weather-point';
const setup=async()=>{const mf=await testWorker({modules:true,script:'export default {fetch(){return new Response("ok")}}',compatibilityDate:'2025-04-01',d1Databases:['DB']});const db=await mf.getD1Database('DB');for(const sql of readFileSync('migrations/0001_weather_cache.sql','utf8').split(';').filter(s=>s.trim()))await db.prepare(sql).run();return {mf,db};};
const cities=[{lat:25.214912,lon:55.286946},{lat:25.34,lon:55.41}];
test('Dubai-area city labels and point details reuse identical native coordinates, time and full weather cache',async()=>{
 const {mf,db}=await setup(),original=globalThis.fetch;let calls=0;
 try{globalThis.fetch=async(input)=>{calls++;const u=new URL(String(input)),lat=u.searchParams.get('latitude')!.split(',').map(Number),lon=u.searchParams.get('longitude')!.split(',').map(Number);assert.deepEqual(lat,[25.2149,25.34]);assert.deepEqual(lon,[55.2869,55.41]);assert.equal(u.searchParams.get('elevation'),'nan,nan');assert.equal(u.searchParams.get('models'),'best_match');assert.ok(u.searchParams.get('minutely_15')!.includes('apparent_temperature'));assert.equal(u.searchParams.get('forecast_minutely_15'),'12');return Response.json(lat.map((v,i)=>({latitude:v,longitude:lon[i],current:{time:'2026-11-03T15:30',temperature_2m:i?29.8:30.6,apparent_temperature:32},current_units:{temperature_2m:'°C'}})));};
 const batch=await nativeWeatherPoints(db,cities,'a');assert.equal(batch.pending,false);
 for(let i=0;i<cities.length;i++){const p=cities[i],r=await weatherPoint(new Request(`https://ionize.club/api/globe/point?lat=${p.lat}&lon=${p.lon}`),db,'b');assert.deepEqual(await r.json(),batch.points[i].weather);}
 await nativeWeatherPoints(db,[...cities].reverse(),'c');assert.equal(calls,1,'another user and different ordering must reuse individual points');const usage=await db.prepare("SELECT used FROM globe_weather_usage WHERE bucket LIKE 'global-day:%'").first<{used:number}>();assert.equal(usage?.used,2,'charge only native locations fetched');
 await db.prepare('UPDATE globe_weather_cache SET expires_at=0 WHERE cache_key=?').bind(weatherLocation(cities[1].lat,cities[1].lon)!.key).run();globalThis.fetch=async(input)=>{calls++;assert.equal(new URL(String(input)).searchParams.get('latitude'),'25.34');return Response.json({latitude:25.34,longitude:55.41,current:{time:'2026-11-03T15:45',temperature_2m:29.5},current_units:{temperature_2m:'°C'}});};const newer=await nativeWeatherPoints(db,cities,'a');assert.equal(newer.points[0].weather.current.temperature_2m,30.6);assert.equal(newer.points[1].weather.current.temperature_2m,29.5);assert.equal(calls,2);
 }finally{globalThis.fetch=original;await mf.dispose();}
});
test('overlapping city and detail requests coalesce and missing values stay missing',async()=>{
 const {mf,db}=await setup(),original=globalThis.fetch;let calls=0;let entered!:()=>void,release!:()=>void;const started=new Promise<void>(r=>entered=r),gate=new Promise<void>(r=>release=r);
 try{globalThis.fetch=async()=>{calls++;entered();await gate;return Response.json({latitude:25.2149,longitude:55.2869,current:{time:'2026-11-03T15:30',temperature_2m:null},current_units:{temperature_2m:'°C'}});};const first=nativeWeatherPoints(db,[cities[0]],'a');await started;const second=await nativeWeatherPoints(db,[cities[0]],'b');assert.equal(second.pending,true);assert.equal(second.points.length,0);assert.equal(calls,1);release();await first;const detail=await (await weatherPoint(new Request('https://ionize.club/api/globe/point?lat=25.214912&lon=55.286946'),db,'b')).json();assert.equal(detail.current.temperature_2m,null);assert.equal(calls,1);
 }finally{release?.();globalThis.fetch=original;await mf.dispose();}
});
test('native city batch rejects malformed or excessive requests and releases leases after provider failure',async()=>{
 const {mf,db}=await setup(),original=globalThis.fetch;let calls=0;
 try{globalThis.fetch=async()=>{calls++;throw Error('offline');};for(const points of ['', '91,0','NaN,2','1,','1,2,3',Array(25).fill('1,2').join(';')])assert.equal((await visibleCityWeather(new Request('https://ionize.club/api/globe/city-points?'+new URLSearchParams({points})),db,'a')).status,400);assert.equal(calls,0);
 await assert.rejects(()=>nativeWeatherPoints(db,[cities[0]],'a'),/offline/);const lease=await db.prepare('SELECT lease_until FROM globe_weather_cache WHERE cache_key=?').bind(weatherLocation(cities[0].lat,cities[0].lon)!.key).first<{lease_until:number}>();assert.equal(lease?.lease_until,0);
 await db.prepare("UPDATE globe_weather_usage SET used=8000 WHERE bucket LIKE 'global-day:%'").run();await assert.rejects(()=>nativeWeatherPoints(db,[cities[1]],'a'),WeatherLimit);assert.equal(calls,1);
 }finally{globalThis.fetch=original;await mf.dispose();}
});

test('denied city requests do not drain shared quotas or hide cached cities',async()=>{
 const {mf,db}=await setup(),original=globalThis.fetch;
 try{
  globalThis.fetch=async()=>Response.json({latitude:25.21,longitude:55.28,current:{time:'2026-11-03T15:30',temperature_2m:27},current_units:{}});
  await nativeWeatherPoints(db,[cities[0]],'limited');
  await db.prepare("UPDATE globe_weather_usage SET used=2400 WHERE bucket LIKE 'user-day:native-point:limited:%'").run();
  const partial=await nativeWeatherPoints(db,cities,'limited');
  assert.equal(partial.points.length,1);
  assert.equal(partial.points[0].weather.current.temperature_2m,27);
  assert.equal('retryAfter' in partial&&partial.retryAfter,60);
  const cache=await nativeWeatherPoints(db,cities,'other',true);
  assert.equal(cache.points.length,1);
  const usage=await db.prepare("SELECT SUM(used) AS n FROM globe_weather_usage WHERE bucket LIKE 'global-day:%'").first<{n:number}>();
  assert.equal(usage?.n,1);
 }finally{globalThis.fetch=original;await mf.dispose();}
});

test('a full label budget still permits a user-requested detail, which populates the shared cache',async()=>{
 const {mf,db}=await setup(),original=globalThis.fetch;
 try{
  globalThis.fetch=async()=>Response.json({latitude:25,longitude:55,current:{time:'2026-11-03T15:30',temperature_2m:27},current_units:{}});
  await nativeWeatherPoints(db,[cities[0]],'limited');
  await db.prepare("UPDATE globe_weather_usage SET used=2400 WHERE bucket LIKE 'user-day:native-point:limited:%'").run();
  const batch=new Request('https://ionize.club/api/globe/city-points?points=25.34,55.41');
  const denied=await (await visibleCityWeather(batch,db,'limited')).json();
  assert.ok(denied.retryAfter>=60);assert.equal(denied.points.length,0);
  const manual=await weatherPoint(new Request('https://ionize.club/api/globe/point?lat=25.34&lon=55.41'),db,'limited');
  assert.equal((await manual.json()).current.temperature_2m,27);
  assert.equal((await (await visibleCityWeather(batch,db,'limited')).json()).points.length,1);
  assert.equal((await db.prepare("SELECT SUM(used) AS n FROM globe_weather_usage WHERE bucket LIKE 'global-day:%'").first())?.n,2);
 }finally{globalThis.fetch=original;await mf.dispose();}
});

import {pointFields,storageRecord,currentReading,expiresAt,type MeteoResponse} from '../src/server/weather-window';
import {CityCache} from '../src/client/use-city-temperatures';
import {pointExpiry,POINT_WEATHER_TTL} from '../src/weather-point';

function weatherWindow(base:number):MeteoResponse{
 const time=Array.from({length:13},(_,i)=>new Date(base+i*POINT_WEATHER_TTL).toISOString().slice(0,16));
 const fields=Object.fromEntries(pointFields.map(k=>[k,time.map((_,i)=>k==='temperature_2m'?10+i:k==='weather_code'?null:20)]));
 return {latitude:25.21,longitude:55.28,minutely_15:{time,...fields} as MeteoResponse['minutely_15'],minutely_15_units:{temperature_2m:'°C',wind_speed_10m:'m/s'}};
}
test('one upstream request covers 12 current intervals, preserving issuance time across D1 hits',async()=>{
 const {mf,db}=await setup(),original=globalThis.fetch;let calls=0;
 const slot=POINT_WEATHER_TTL,now=Date.now(),base=Math.floor(now/slot)*slot-slot;
 try{
  globalThis.fetch=async(input)=>{
    calls++;
    const params=new URL(String(input)).searchParams;
    assert.equal(params.get('minutely_15')?.split(',').length,10);
    assert.equal(params.has('current'),false);
    return Response.json(weatherWindow(base));
  };
  const city=cities[0],key=weatherLocation(city.lat,city.lon)!.key;
  const a=(await nativeWeatherPoints(db,[city],'a')).points[0];
  assert.equal(a.weather.current.temperature_2m,11);
  assert.equal(a.weather.current.weather_code,null);
  assert.equal(a.weather.current.interval,900);
  assert.equal(pointExpiry(a.weather),base+slot*2);
  const dbRow=await db.prepare('SELECT payload,expires_at FROM globe_weather_cache WHERE cache_key=?').bind(key).first<{payload:string;expires_at:number}>();
  assert.equal(dbRow!.expires_at*1000,base+13*slot);
  const record=JSON.parse(dbRow!.payload);
  assert.equal(expiresAt(record),base+13*slot);
  for(let n=1;n<=12;n++){
    const b=currentReading(record,base+slot*n+100)!;
    assert.equal(b.current.temperature_2m,10+n);
    assert.equal(b.fetchedAt,a.weather.fetchedAt);
    assert.equal(pointExpiry(b),base+slot*(n+1));
    assert.equal('rows' in b,false);
    assert.equal(Date.parse(b.time),base+slot*n);
  }
  assert.equal(currentReading(record,base+slot*13),undefined);
  assert.equal(currentReading(record,base-1),undefined);
  const b=(await nativeWeatherPoints(db,[city],'another',true)).points[0];
  assert.deepEqual(b,a);
  assert.equal(calls,1);
  const cache=new CityCache();cache.put(a);
  const next={...a,weather:currentReading(record,base+slot*2)!};
  cache.put(next);cache.put(a);
  assert.equal(cache.get(city)?.current.temperature_2m,12);
 }finally{globalThis.fetch=original;await mf.dispose();}
});
test('do not publish incorrect time slots or partial weather responses',()=>{
 const now=Date.now(),base=Math.floor(now/POINT_WEATHER_TTL)*POINT_WEATHER_TTL;
 const data=weatherWindow(base);
 data.minutely_15!.time[2]=data.minutely_15!.time[1];
 assert.throws(()=>storageRecord(data,now),/Nonconsecutive/);
 const incomplete=weatherWindow(base);
 incomplete.minutely_15!.wind_speed_10m.pop();
 assert.throws(()=>storageRecord(incomplete,now),/Missing/);
 assert.throws(()=>storageRecord(weatherWindow(base+POINT_WEATHER_TTL),now),/period/);
 assert.throws(()=>storageRecord(weatherWindow(base),base+POINT_WEATHER_TTL*13),/period/);
});

test('a quiet day can serve the three most important uncached locations and protects global reserves',async()=>{
  assert.equal(cityPointPolicy(1599,2000).remaining,1);
  assert.equal(cityPointPolicy(2400,2000).remaining,0);
  assert.equal(cityPointPolicy(1600,3200).remaining,0);
  assert.equal(cityPointPolicy(100,7200).remaining,0);
  const {mf,db}=await setup(),original=globalThis.fetch;
  const seen:number[][]=[];
  const day=Math.floor(Date.now()/86400000);
  const ask=async (ids:number[],user='heavy')=>{
    const resp=await visibleCityWeather(new Request('https://ionize.club/api/globe/city-points?points='+ids.map(lat=>lat+',11').join(';')),db,user);
    return resp.json();
  };
  const usage=async(key:string)=>(await db.prepare('SELECT used FROM globe_weather_usage WHERE bucket=?').bind(key+day).first<{used:number}>())?.used;
  const seed=async(key:string,value:number)=>db.prepare('INSERT OR REPLACE INTO globe_weather_usage(bucket,used,expires_at) VALUES(?,?,?)').bind(key+day,value,(day+2)*86400).run();
  try{
    globalThis.fetch=async input=>{
      const lat=new URL(String(input)).searchParams.get('latitude')!.split(',').map(Number);
      seen.push(lat);
      return Response.json(lat.map(latitude=>({latitude,longitude:11,current:{time:'2026-11-03T15:30',temperature_2m:latitude},current_units:{}})));
    };
    await seed('user-day:native-point:heavy:',1600);
    await seed('global-day:',1800);
    const first=await ask([4,1,2,3,5,6]);
    assert.deepEqual(seen,[[4,1,2]]);
    assert.equal(first.priorityLimit,3);
    assert.equal(first.points.length,3);
    assert.equal(await usage('user-day:native-point:heavy:'),1603);
    assert.equal(await usage('global-day:'),1803);
    await seed('global-day:',3199);
    const last=await ask([7,6,1,4]);
    assert.deepEqual(last.points.map((p:{lat:number})=>p.lat),[7,1,4]);
    assert.deepEqual(seen,[[4,1,2],[7]]);
    assert.equal(await usage('global-day:'),3200);
    const limited=await ask([6,1,4]);
    assert.ok(limited.retryAfter>0);
    assert.equal(limited.points.length,2);
    assert.equal((await ask([6,1,4],'new')).points.length,3);
    assert.equal(await usage('global-day:'),3201);
    await seed('global-day:',7200);
    assert.ok((await ask([11],'new')).retryAfter>0);
    assert.equal(seen.length,3);
    await weatherPoint(new Request('https://ionize.club/api/globe/point?lat=11&lon=11'),db,'heavy');
    assert.equal(await usage('global-day:'),7201);
    assert.equal((await ask([11])).points.length,1);
  }finally{globalThis.fetch=original;await mf.dispose();}
});

test('racing spare reservations cannot overspend the shared ceiling',async()=>{
  const {mf,db}=await setup(),original=globalThis.fetch;
  const day=Math.floor(Date.now()/86400000);
  let count=0;
  try{
    for(const [key,value] of [['global-day:',3199],['user-day:native-point:heavy:',1600]] as const)
      await db.prepare('INSERT INTO globe_weather_usage(bucket,used,expires_at) VALUES(?,?,?)').bind(key+day,value,(day+2)*86400).run();
    globalThis.fetch=async()=>{
      count++;
      return Response.json({latitude:10,longitude:11,current:{time:'2026-11-03T15:30',temperature_2m:21},current_units:{}});
    };
    await Promise.all([10,11,12,13].map(lat=>visibleCityWeather(new Request('https://ionize.club/api/globe/city-points?points='+lat+',11'),db,'heavy')));
    assert.equal(count,1);
    assert.equal((await db.prepare("SELECT used FROM globe_weather_usage WHERE bucket LIKE 'global-day:%'").first())?.used,3200);
    assert.equal((await db.prepare("SELECT used FROM globe_weather_usage WHERE bucket LIKE 'user-day:native-point:heavy:%'").first())?.used,1601);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM globe_weather_cache WHERE lease_until>0').first())?.n,0);
  }finally{globalThis.fetch=original;await mf.dispose();}
});
