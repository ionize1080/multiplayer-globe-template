import {weatherBudget} from './weather-access';
import {fetchGrib,forecastRun,type PackedGfs} from './gfs-grib';
import {regionFromGfs} from './forecast-source';
import {gridResponse} from '../forecast-transport';
import {hourMs,targetTime} from '../weather-time';
import {blockGeometry} from '../forecast-block';

const pending=new Map<string,Promise<PackedGfs>>();
let tail:Promise<void>=Promise.resolve();
const quota={prefix:'gfs-timeline',minute:72,hour:280,day:1800};

// Share one packed 0.25° source across regions and map layers. Serialising
// cold GRIB decodes bounds peak memory when several hours are prefetched.
async function snapshot(db:D1Database,account:string,ctx:ExecutionContext,valid:number,now:number){
  const {stamp}=forecastRun(now,false,valid);
  const id=stamp+'/'+valid;
  const existing=pending.get(id);
  if(existing)return existing;
  if(pending.size>=5)throw Error('Too many simultaneous model hours');
  const task=tail.then(async()=>{
    const key=new Request('https://ionize.club/.cache/time/gfs1/'+id);
    const cache=caches.default;
    const response=await cache.match(key).catch(()=>undefined);
    const run=response?.headers.get('X-Run');
    if(response&&run&&/^\d{10}$/.test(run)){
      const raw=await response.arrayBuffer();
      if(raw.byteLength===1440*721*12)return {stamp:run,valid,packed:new Int16Array(raw)};
    }
    await weatherBudget(db,1,'gfs-time:'+account,{minute:52,day:540},quota);
    const field=await fetchGrib(now,valid);
    const data=new Response(field.packed.buffer as ArrayBuffer,{headers:{
      'Content-Type':'application/octet-stream','Cache-Control':'public, max-age=1800','X-Run':field.stamp
    }});
    ctx.waitUntil(cache.put(key,data).catch(()=>{}));
    return field;
  });
  pending.set(id,task);
  tail=task.then(()=>{},()=>{});
  try{return await task;}finally{pending.delete(id);}
}

export async function timedForecast(request:Request,db:D1Database,account:string,ctx:ExecutionContext){
  const params=new URL(request.url).searchParams;
  const now=Date.now(),valid=targetTime(params.get('at'),now),key=params.get('block')||'';
  if(!valid||!blockGeometry(key)||!params.has('at'))return new Response(null,{status:400});
  const stamp=forecastRun(now,false,valid).stamp;
  const compact=params.get('schema')==='4';
  const cacheKey=new Request('https://ionize.club/.cache/time/'+(compact?'tile4/':'tile1/')+stamp+'/'+valid+'/'+key);
  const hit=await caches.default.match(cacheKey).catch(()=>undefined);
  if(hit){
    const response=new Response(hit.body,{headers:hit.headers});
    response.headers.set('Cache-Control','private, max-age=300');
    return response;
  }
  const model=await snapshot(db,account,ctx,valid,now);
  const cut=regionFromGfs(model,key,now,valid);
  if(Date.parse(cut.time)!==valid||valid%hourMs!==0)throw Error('Incorrect GFS time');
  const response=gridResponse(cut,compact,'public, max-age=1800');
  ctx.waitUntil(caches.default.put(cacheKey,response.clone()).catch(()=>{}));
  response.headers.set('Cache-Control','private, max-age=300');
  return response;
}
