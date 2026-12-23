import {hourPoint,hourWindow,type HourRow,type HourSeries} from '../hourly';
import {hourMs} from '../weather-time';
import {weatherBudget,weatherData,WeatherLimit} from './weather-access';

const fields=['temperature_2m','wind_speed_10m','wind_direction_10m','wind_gusts_10m','precipitation','precipitation_probability','relative_humidity_2m','weather_code','pressure_msl'];
const units=['°C','m/s','°','m/s','mm','%','%','wmo code','hPa'];
const lower=[-110,0,0,0,0,0,0,0,700],upper=[70,190,360,250,800,100,100,99,1200];
const ttl=7200;
type Feed={latitude:number;longitude:number;hourly:Record<string,(number|null)[]>;hourly_units:Record<string,string>};

export function parseHours(source:Feed,cell:string,now:number):HourSeries{
  const {latitude:lat,longitude:lon,hourly:h,hourly_units:u}=source;
  const point=hourPoint(cell);
  if(!point||![lat,lon].every(Number.isFinite)||Math.abs(lat)>90||Math.abs(lon)>180||
     Math.abs(lat-point.lat)>.6||Math.abs((lon-point.lon+540)%360-180)*Math.cos(lat*Math.PI/180)>.6)
    throw Error('Unexpected forecast location');
  if(u?.time!=='unixtime'||!Array.isArray(h?.time)||h.time.length<74||h.time.length>80||!h.time[0]||
     !fields.every((k,i)=>u[k]===units[i]&&Array.isArray(h[k])&&h[k].length===h.time.length))
    throw Error('Incomplete forecast');
  const start=h.time[0]*1000;
  if(start%hourMs||Math.abs(now-start)>3*hourMs)throw Error('Unexpected time');
  const rows=h.time.map((t,i)=>{
    if(t==null||t*1000!==start+i*hourMs)throw Error('Unexpected forecast steps');
    return fields.map((key,j)=>{
      const value=h[key][i];
      if(value===null)return null;
      if(!Number.isFinite(value)||value<lower[j]||value>upper[j])throw Error('Unexpected forecast value');
      return value;
    }) as HourRow;
  });
  const result={start,rows,updated:now,lat,lon,cell};
  if(!hourWindow(result,now)||!rows.some(r=>r[0]!=null&&r[1]!=null))throw Error('Forecast window missing');
  return result;
}

async function readSeries(db:D1Database,cell:string,scope:string,publicView:boolean){
  const point=hourPoint(cell)!;
  // A shared row is returned before charging either the series budget or
  // the existing global upstream limit. Visitors have an independent cap.
  return await weatherData(db,'hourly-1:'+cell,1,ttl,async()=>{
    await weatherBudget(db,1);
    const url=new URL('https://api.open-meteo.com/v1/forecast');
    url.search=new URLSearchParams({latitude:String(point.lat),longitude:String(point.lon),
      hourly:fields.join(','),wind_speed_unit:'ms',timezone:'UTC',timeformat:'unixtime',
      forecast_hours:'77',past_hours:'1',elevation:'nan',cell_selection:'nearest',models:'best_match'}).toString();
    const response=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(10000)});
    if(!response.ok||Number(response.headers.get('Content-Length'))>100000)throw Error('Forecast unavailable');
    return parseHours(await response.json<Feed>(),cell,Date.now());
  },(publicView?'guest-hours:':'hours:')+scope, publicView?{minute:6,day:80}:{minute:18,day:240},
  publicView?{prefix:'hourly-guest',minute:24,hour:90,day:450}:{prefix:'hourly-map',minute:65,hour:320,day:1200}) as HourSeries;
}

const pending=new Map<string,Promise<HourSeries>>();
export async function hourResponse(request:Request,db:D1Database,scope:string,publicView=false){
  const cell=new URL(request.url).searchParams.get('cell')||'';
  const noStore={'Cache-Control':'no-store'};
  if(!hourPoint(cell))return new Response(null,{status:400,headers:noStore});
  try{
    let job=pending.get(cell);
    if(!job){
      if(pending.size>=20)throw new WeatherLimit();
      job=readSeries(db,cell,scope,publicView).finally(()=>pending.delete(cell));
      pending.set(cell,job);
    }
    const data=await job;
    if(data.cell!==cell||!hourWindow(data))throw Error('Old forecast window');
    return Response.json(data,{headers:{'Cache-Control':'private, max-age=240','X-Content-Type-Options':'nosniff'}});
  }catch(e){
    const updating=e instanceof WeatherLimit&&e.message.includes('正在更新');
    return new Response(null,{status:updating?202:e instanceof WeatherLimit?429:503,
      headers:{...noStore,'Retry-After':updating?'2':'60'}});
  }
}
