import {blockGeometry,type ForecastBlock} from '../forecast-block';
import {fetchGrib,forecastRun,type PackedGfs} from './gfs-grib';
import {weatherBudget} from './weather-access';

const hour=3600000;
const quota={prefix:'gfs',minute:16,hour:100,day:1000};
const charge=(db:D1Database)=>weatherBudget(db,1,undefined,undefined,quota);

export function regionFromGfs(grid:PackedGfs,key:string,now:number,target=now):ForecastBlock{
  const geo=key==='world'?{west:0,north:90,width:360,height:181,step:1}:blockGeometry(key);
  if(!geo||grid.packed.length!==1440*721*6||Math.abs(grid.valid-target)>hour)throw Error('Invalid GFS snapshot');
  const {step,width,height,west,north}=geo;
  const values:(number|null)[]=new Array(width*height*6);
  let i=0;
  for(let y=0;y<height;y++){
    const row=(90-north+y*step)*4;
    for(let x=0;x<width;x++){
      // The easternmost tile ends on the prime meridian.
      const pos=(row*1440+((west+x*step)*4)%1440)*6;
      for(let c=0;c<6;c++){
        const value=grid.packed[pos+c];
        values[i++]=value===-32768?null:value;
      }
    }
  }
  return {key,...geo,values,time:new Date(grid.valid).toISOString(),run:grid.stamp,source:'NOAA',fetchedAt:new Date(now).toISOString()};
}

let memory:PackedGfs|undefined;
let inflight:{time:number;promise:Promise<PackedGfs>}|undefined;
let retryAt=0;

async function loadSnapshot(now:number,db:D1Database,ctx?:Pick<ExecutionContext,'waitUntil'>){
  const {valid}=forecastRun(now);
  if(memory?.valid===valid)return memory;
  if(inflight?.time===valid)return inflight.promise;
  if(retryAt>now)throw Error('GFS backoff');
  memory=undefined;
  const task=(async()=>{
    const cache=typeof caches!=='undefined'?caches.default:undefined;
    const key=new Request('https://ionize.club/.cache/forecast/v1/'+valid);
    const hit=await cache?.match(key).catch(()=>undefined);
    const stamp=hit?.headers.get('X-GFS-Run');
    if(hit&&stamp&&/^\d{10}$/.test(stamp)){
      const raw=await hit.arrayBuffer().catch(()=>null);
      if(raw?.byteLength===1440*721*12)return {valid,stamp,packed:new Int16Array(raw)};
    }
    await charge(db);
    const grid=await fetchGrib(now);
    if(cache&&ctx){
      const entry=new Response(grid.packed.buffer as ArrayBuffer,{headers:{
        'Content-Type':'application/octet-stream','Cache-Control':'public, max-age=3900','X-GFS-Run':grid.stamp
      }});
      ctx.waitUntil(cache.put(key,entry).catch(()=>{}));
    }
    return grid;
  })();
  inflight={time:valid,promise:task};
  try{
    const grid=await task;
    if(inflight?.promise===task)memory=grid;
    return grid;
  }catch(error){
    retryAt=Date.now()+90000;
    const message=error instanceof Error?error.message:'';
    const reason=/^(?:Unexpected GFS|GFS range) [a-zA-Z0-9 ]{1,64}$/.test(message)?message:
      error instanceof Error?error.name:'unavailable';
    console.warn('GFS upstream '+reason);
    throw error;
  }
  finally{if(inflight?.promise===task)inflight=undefined;}
}

export async function loadForecast(key:string,db:D1Database,netcdf:()=>Promise<ForecastBlock>,ctx?:Pick<ExecutionContext,'waitUntil'>){
  const now=Date.now();
  try{
    return regionFromGfs(await loadSnapshot(now,db,ctx),key,now);
  }catch{
    // Preserve the original Unidata provider as an independent route.
    await charge(db);
    return netcdf();
  }
}
