import {readFeed,saveFeed} from './feed-cache';
import {parseOrbitCsv,parseTles,sampleEvenly,type StarCatalog} from '../starlink';

const interval=7200;
export const seededAt=Date.parse('2026-12-23T05:36:34.041Z');
const pending=new Map<string,Promise<StarCatalog>>();
const maxOrbits=8000;
const sourceUrl='https://celestrak.org/NORAD/elements/supplemental/sup-gp.php?FILE=starlink&FORMAT=csv';
export function orbitAge(catalog:StarCatalog,now=Date.now()){
  const age=now-Date.parse(catalog.fetchedAt);
  if(!Number.isFinite(age)||age< -60000||age>86400000)return 'expired';
  return age>=interval*1000?'stale':'fresh';
}
async function preview(assets:Fetcher){
  const res=await assets.fetch('https://ionize.club/data/starlink-preview.json');
  if(!res.ok)return;
  const data=await res.json<StarCatalog>();
  if(data.source!=='CelesTrak SupGP'||!data.tles?.length||orbitAge(data)==='expired')return;
  return data;
}

async function fetchOrbits():Promise<StarCatalog>{
  const r=await fetch(sourceUrl,{
    redirect:'manual',
    headers:{'User-Agent':'ionize.club-globe/2.0 (educational; contact via ionize.club)'},
    signal:AbortSignal.timeout(20000),
  });
  if(!r.ok)throw Error('Starlink upstream unavailable');
  const rows=parseOrbitCsv(await r.text());
  if(rows.length<1000)throw Error('Incomplete orbit catalog');
  return {source:'CelesTrak SupGP',fetchedAt:new Date().toISOString(),
    count:rows.length,tles:sampleEvenly(rows,maxOrbits)};
}

async function sample(assets:Fetcher):Promise<StarCatalog>{
  const r=await assets.fetch('https://ionize.club/starlink-sample.tle');
  const tles=r.ok?parseTles(await r.text()):[];
  if(tles.length<50)throw Error('Sample unavailable');
  return {source:'sample',fetchedAt:'',count:tles.length,tles,stale:true};
}

export async function catalog(db:D1Database,ctx:Pick<ExecutionContext,'waitUntil'>,assets?:Fetcher){
  // One CSV acquisition per two-hour window across all Cloudflare locations,
  // including when upstream fails. The lease also prevents simultaneous cold fetches.
  const key='orbit:starlink:v3:supgp';
  const now=Math.floor(Date.now()/1000);
  const row=await db.prepare('SELECT payload,expires_at,lease_until FROM globe_weather_cache WHERE cache_key=?')
    .bind(key).first<{payload:string|null;expires_at:number;lease_until:number}>();
  const previous=row?.payload?JSON.parse(row.payload) as StarCatalog:
    assets?await preview(assets).catch(()=>undefined):undefined;
  // A freshly published bootstrap is already a real acquisition. Its epoch
  // counts towards the same two-hour minimum as any subsequent Worker fetch.
  if(previous&&orbitAge(previous)==='fresh'&&(!row?.payload||row.expires_at>now))return previous;
  const stale=previous&&orbitAge(previous)!=='expired'?{...previous,stale:true}:undefined;
  if(assets&&!row?.payload&&Date.now()<seededAt+interval*1000)throw Error('Orbit asset pending');
  let running=pending.get(key);
  if(!running&&(!row||row.lease_until<=now)){
    running=(async()=>{
      const claim=await db.prepare('INSERT INTO globe_weather_cache(cache_key,lease_until) VALUES(?,?) ON CONFLICT(cache_key) DO UPDATE SET lease_until=excluded.lease_until WHERE globe_weather_cache.lease_until<=? AND globe_weather_cache.expires_at<=? RETURNING cache_key')
        .bind(key,now+interval,now,now).first();
      if(!claim){
        const hit=await db.prepare('SELECT payload FROM globe_weather_cache WHERE cache_key=? AND expires_at>?').bind(key,now).first<{payload:string}>();
        if(hit?.payload)return JSON.parse(hit.payload) as StarCatalog;
        throw Error('Catalog is refreshing');
      }
      const data=await fetchOrbits();
      await db.prepare('UPDATE globe_weather_cache SET payload=?,expires_at=? WHERE cache_key=? AND lease_until=?')
        .bind(JSON.stringify(data),Math.floor(Date.now()/1000)+interval,key,now+interval).run();
      return data;
    })().finally(()=>pending.delete(key));
    pending.set(key,running);
  }
  if(stale){if(running)ctx.waitUntil(running.catch(()=>{}));return stale;}
  if(running)return running;
  throw Error('Awaiting orbit refresh');
}

export async function starlinkResponse(request:Request,db:D1Database,ctx:ExecutionContext,assets:Fetcher){
  const url=new URL(request.url),omm=url.searchParams.get('format')==='omm';
  const selected=Number(url.searchParams.get('max')||2200);
  const limit=Number.isFinite(selected)?Math.max(200,Math.min(maxOrbits,Math.floor(selected))):2200;
  const include=url.searchParams.get('tles')!=='0';
  // Cache just the presets used by the UI. Other sizes read the same shared catalog.
  const key=omm&&include&&[2200,8000].includes(limit)?new Request(url.origin+'/.cache/starlink/v2/'+limit):null;
  try{
    if(key){
      const hit=await readFeed(key);
      if(hit)return hit;
    }
    // Legacy TLE cannot represent six-digit NORAD numbers. Never request
    // another format from upstream to satisfy an old client.
    const data=omm?await catalog(db,ctx,assets):await sample(assets);
    const tracks=include?sampleEvenly(data.tles,limit):[];
    const result=Response.json({ok:true,...data,tles:tracks,drawn:tracks.length,
      catalogUrl:data.source==='sample'?'/starlink-sample.tle':sourceUrl,
      note:data.source==='sample'?'Historical orbit sample':data.stale?'Cached orbit elements':'SGP4 orbit elements'},
      {headers:{'Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff'}});
    const ttl=data.source==='sample'?30:data.stale?120:Math.max(1,Math.min(600,interval-Math.floor((Date.now()-Date.parse(data.fetchedAt))/1000)));
    return saveFeed(data.source==='sample'?null:key,result,ttl,ctx);
  }catch{
    return Response.json({ok:false,error:'轨道资料暂不可用'},{status:503,headers:{'Cache-Control':'no-store','Retry-After':'600'}});
  }
}
