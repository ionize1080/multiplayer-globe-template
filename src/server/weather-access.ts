import {pointFields,currentReading,storageRecord,expiresAt,type MeteoResponse} from './weather-window';
import {weatherLocation,type PointWeather,type NativeWeatherPoint} from '../weather-point';
export class WeatherLimit extends Error {}
/** Shared D1 cache/quota applies across visitors and Cloudflare regions. */
export async function weatherData(db:D1Database,key:string,cost:number,ttl:number,load:()=>Promise<unknown>,userKey?:string,userBudget={minute:10,day:400},quota={prefix:'global',minute:550,hour:4400,day:8000}):Promise<unknown> {
  const now=Math.floor(Date.now()/1000);
  const cached=await db.prepare('SELECT payload FROM globe_weather_cache WHERE cache_key=? AND expires_at>?').bind(key,now).first<{payload:string}>();
  if(cached?.payload)return JSON.parse(cached.payload);
  const claim=await db.prepare('INSERT INTO globe_weather_cache(cache_key,lease_until) VALUES(?,?) ON CONFLICT(cache_key) DO UPDATE SET lease_until=excluded.lease_until WHERE globe_weather_cache.lease_until<? AND globe_weather_cache.expires_at<=? RETURNING cache_key').bind(key,now+35,now,now).first();
  if(!claim){
    const completed=await db.prepare('SELECT payload FROM globe_weather_cache WHERE cache_key=? AND expires_at>?').bind(key,now).first<{payload:string}>();
    if(completed?.payload)return JSON.parse(completed.payload);
    throw new WeatherLimit('该区域正在更新，请稍后重试');
  }
  try {
    // A zero-cost derived tile uses a separately budgeted upstream snapshot.
    if(cost!==0)await weatherBudget(db,cost,userKey,userBudget,quota);
    const data=await load();
    await db.batch([
      db.prepare('UPDATE globe_weather_cache SET payload=?,expires_at=?,lease_until=0 WHERE cache_key=?').bind(JSON.stringify(data),now+ttl,key),
      db.prepare('DELETE FROM globe_weather_usage WHERE expires_at<?').bind(now),
      db.prepare('DELETE FROM globe_weather_cache WHERE expires_at<? AND lease_until<?').bind(now-86400,now)
    ]);
    return data;
  }catch(error){await db.prepare('UPDATE globe_weather_cache SET lease_until=0 WHERE cache_key=?').bind(key).run();throw error;}
}

export async function weatherBudget(db:D1Database,cost:number,userKey?:string,userBudget={minute:10,day:400},quota={prefix:'global',minute:550,hour:4400,day:8000}){
 const now=Math.floor(Date.now()/1000);
    const limits:[string,number,number][]=[[quota.prefix+'-minute:'+Math.floor(now/60),quota.minute,now+120],[quota.prefix+'-hour:'+Math.floor(now/3600),quota.hour,now+7200],[quota.prefix+'-day:'+Math.floor(now/86400),quota.day,now+86400]];
    if(userKey)limits.push(['user-minute:'+userKey+':'+Math.floor(now/60),userBudget.minute,now+120],['user-day:'+userKey+':'+Math.floor(now/86400),userBudget.day,now+86400]);
    // Check and charge all buckets in one SQLite statement. A rejected request
    // must not spend the other users' daily allowance.
    const charge=await db.prepare(`WITH limits(bucket,cap,expiry) AS (VALUES ${limits.map(()=>'(?,?,?)').join(',')}),
      cost(n) AS (VALUES (?))
      INSERT INTO globe_weather_usage(bucket,used,expires_at)
      SELECT bucket,n,expiry FROM limits,cost
      WHERE NOT EXISTS (SELECT 1 FROM limits l LEFT JOIN globe_weather_usage u ON u.bucket=l.bucket
                        WHERE COALESCE(u.used,0)+n>l.cap)
      ON CONFLICT(bucket) DO UPDATE SET used=used+excluded.used RETURNING used`)
      .bind(...limits.flat(),cost).all();
    if(charge.results.length!==limits.length)throw new WeatherLimit('已达到天气查询额度，请稍后再试');
}


// Daily automatic lookups keep their existing base. When the global pool is
// quiet, a smaller batch of top-ranked cities may use spare capacity. Leave
// room for explicit details even if the automatic workload surges.
const autoDay=1600, spareDay=2400, quietGlobal=3200, automaticGlobal=7200;
export function cityPointPolicy(used:number,global:number) {
  const quiet=used>=autoDay;
  const day=quiet?spareDay:autoDay;
  const globalDay=quiet?quietGlobal:automaticGlobal;
  return {day,globalDay,priorityLimit:quiet?3:10,remaining:Math.max(0,Math.min(day-used,globalDay-global))};
}

/** Labels and details share identical coordinates, fields, model selection and cache rows. */
export async function nativeWeatherPoints(db:D1Database,locations:{lat:number;lon:number}[],userKey:string,cacheOnly=false,detail=false,viewport=false){
 const points=[...new Map(locations.map(p=>{const v=weatherLocation(p.lat,p.lon);if(!v)throw Error('Invalid weather coordinate');return [v.key,v] as const;})).values()];
 if(!points.length||points.length>24)throw Error('Invalid weather batch');
 const now=Math.floor(Date.now()/1000),lease=now+35,result=new Map<string,NativeWeatherPoint>();
 const day=Math.floor(now/86400);
 const automatic=viewport&&!detail&&!cacheOnly;
 const buckets=automatic?['user-day:native-point:'+userKey+':'+day,'global-day:'+day]:[];
 // The budget snapshot shares the cache lookup. The atomic reservation
 // below still validates every cap against current D1 state under contention.
 const usage=automatic?' UNION ALL SELECT bucket,CAST(used AS TEXT) FROM globe_weather_usage WHERE bucket IN (?,?)':'';
 const rows=await db.prepare(`SELECT cache_key,payload FROM globe_weather_cache WHERE expires_at>? AND cache_key IN (${points.map(()=>'?').join(',')})`+usage)
   .bind(now,...points.map(p=>p.key),...buckets).all<{cache_key:string;payload:string}>();
 const cached=new Map(rows.results.map(r=>[r.cache_key,r.payload]));
 const missing=points.filter(p=>{
   const value=cached.get(p.key);
   if(!value)return true;
   const weather=currentReading(JSON.parse(value),now*1000);
   if(!weather)return true;
   result.set(p.key,{lat:p.lat,lon:p.lon,weather});
   return false;
 });
 const policy=automatic?cityPointPolicy(Number(cached.get(buckets[0])||0),Number(cached.get(buckets[1])||0)):undefined;
 const snapshot=()=>({points:points.flatMap(p=>result.has(p.key)?[result.get(p.key)!]:[]),pending:result.size<points.length,
   ...(policy&&policy.priorityLimit<10?{priorityLimit:policy.priorityLimit}:{})});
 if(cacheOnly||!missing.length)return snapshot();
 if(policy&&!policy.remaining)return {...snapshot(),retryAfter:Math.max(1,86400-now%86400)};
 const requested=policy?missing.slice(0,Math.min(policy.priorityLimit,policy.remaining)):missing;
 const claims=requested.length?await db.batch(requested.map(p=>db.prepare('INSERT INTO globe_weather_cache(cache_key,lease_until) VALUES(?,?) ON CONFLICT(cache_key) DO UPDATE SET lease_until=excluded.lease_until WHERE globe_weather_cache.lease_until<? AND globe_weather_cache.expires_at<=? RETURNING cache_key').bind(p.key,lease,now,now))):[];
 const claimed=requested.filter((_,i)=>claims[i].results.length>0);
 if(claimed.length)try{
  // Auto-fill cannot exhaust the allowance reserved for a deliberate point query.
  // Both still charge the same global upstream budget and use the same cache row.
  await weatherBudget(db,claimed.length,(detail?'detail-point:':'native-point:')+userKey,
    detail?{minute:15,day:240}:{minute:180,day:policy?.day??autoDay},
    policy?{prefix:'global',minute:550,hour:4400,day:policy.globalDay}:undefined);
  const upstream=new URL('https://api.open-meteo.com/v1/forecast');
  upstream.search=new URLSearchParams({latitude:claimed.map(p=>p.lat).join(','),longitude:claimed.map(p=>p.lon).join(','),minutely_15:pointFields.join(','),wind_speed_unit:'ms',timezone:'UTC',forecast_minutely_15:'12',past_minutely_15:'1',elevation:claimed.map(()=>'nan').join(','),cell_selection:'nearest',models:'best_match'}).toString();
  const response=await fetch(upstream,{signal:AbortSignal.timeout(20000)});if(!response.ok)throw Error('Weather unavailable');
  const payload=await response.json() as MeteoResponse|MeteoResponse[],data=Array.isArray(payload)?payload:[payload];
  if(data.length!==claimed.length)throw Error('Invalid weather response');
  const received=Date.now();
  // Request exactly ten variables once for each location and retain the
  // next 12 quarter-hour slots. Only the current interval leaves the Worker.
  const fresh=claimed.map((p,i)=>({...p,record:storageRecord(data[i],received)}));
  await db.batch([
    ...fresh.map(p=>db.prepare('UPDATE globe_weather_cache SET payload=?,expires_at=?,lease_until=0 WHERE cache_key=? AND lease_until=?')
      .bind(JSON.stringify(p.record),Math.floor(expiresAt(p.record)/1000),p.key,lease)),
    db.prepare('DELETE FROM globe_weather_usage WHERE expires_at<?').bind(now),
    db.prepare('DELETE FROM globe_weather_cache WHERE expires_at<? AND lease_until<?').bind(now-86400,now)
  ]);
  for(const p of fresh){
    const weather=currentReading(p.record,received);
    if(weather)result.set(p.key,{lat:p.lat,lon:p.lon,weather});
  }
 }catch(error){await db.batch(claimed.map(p=>db.prepare('UPDATE globe_weather_cache SET lease_until=0 WHERE cache_key=? AND lease_until=?').bind(p.key,lease)));
    if(result.size)return {...snapshot(),retryAfter:error instanceof WeatherLimit?60:15};
    throw error;
 }
 // A concurrent point/detail request may have completed while this batch was fetching.
 const remaining=requested.filter(p=>!result.has(p.key));
 if(remaining.length){const completed=await db.batch(remaining.map(p=>db.prepare('SELECT payload FROM globe_weather_cache WHERE cache_key=? AND expires_at>?').bind(p.key,Math.floor(Date.now()/1000))));for(let i=0;i<remaining.length;i++){const row=completed[i].results[0] as {payload?:string}|undefined;if(row?.payload){const p=remaining[i],weather=currentReading(JSON.parse(row.payload),Date.now());if(weather)result.set(p.key,{lat:p.lat,lon:p.lon,weather});}}}
 return snapshot();
}
export async function weatherPoint(request:Request,db:D1Database,userKey:string):Promise<Response> {
 const url=new URL(request.url),latText=url.searchParams.get('lat'),lonText=url.searchParams.get('lon');
 if(!latText?.trim()||!lonText?.trim()||!weatherLocation(Number(latText),Number(lonText)))return Response.json({error:'无效的经纬度'},{status:400,headers:{'Cache-Control':'no-store'}});
 const data=await nativeWeatherPoints(db,[{lat:Number(latText),lon:Number(lonText)}],userKey,false,true);
 if(!data.points.length)return Response.json({error:'该点位正在更新，请稍后重试',code:'POINT_UPDATING'},{status:429,headers:{'Cache-Control':'no-store','Retry-After':'1'}});
 return Response.json(data.points[0].weather,{headers:{'Cache-Control':'private, no-store'}});
}
export async function visibleCityWeather(request:Request,db:D1Database,userKey:string){
 const raw=new URL(request.url).searchParams.get('points')||'',parts=raw.split(';');
 const locations=parts.map(p=>{const a=p.split(',');return a.length===2&&a.every(s=>s.trim())?weatherLocation(Number(a[0]),Number(a[1])):null;});
 if(parts.length>24||locations.some(p=>!p))return Response.json({error:'无效的城市坐标，单批最多 24 个地点'},{status:400,headers:{'Cache-Control':'no-store'}});
 const cacheOnly=new URL(request.url).searchParams.get('cache')==='only';
 let data;
 try{data=await nativeWeatherPoints(db,locations as {lat:number;lon:number}[],userKey,cacheOnly,false,true);}
 catch(err){
   if(!(err instanceof WeatherLimit))throw err;
   // Preserve D1 hits and stop retries through the end of a saturated period.
   data={points:[],pending:true,retryAfter:60};
 }
 if('retryAfter' in data&&data.retryAfter===60){
   const now=Math.floor(Date.now()/1000),day=Math.floor(now/86400);
   const usage=await db.prepare('SELECT bucket,used FROM globe_weather_usage WHERE bucket IN (?,?,?)')
     .bind('user-day:native-point:'+userKey+':'+day,'global-day:'+day,'global-hour:'+Math.floor(now/3600)).all<{bucket:string;used:number}>();
   const counts=new Map(usage.results.map(r=>[r.bucket,r.used]));
   const policy=cityPointPolicy(counts.get('user-day:native-point:'+userKey+':'+day)||0,counts.get('global-day:'+day)||0);
   if(!policy.remaining)data.retryAfter=86400-now%86400;
   else if((counts.get('global-hour:'+Math.floor(now/3600))||0)>=4400)data.retryAfter=3600-now%3600;
 }
 return Response.json(data,{headers:{'Cache-Control':'private, no-store'}});
}
