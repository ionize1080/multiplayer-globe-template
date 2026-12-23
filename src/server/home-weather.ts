import {readFeed,saveFeed} from './feed-cache';
import {stations,stationSlot,type StationFeed,type StationWeather} from '../home-stations';
import {forecastPoint} from '../forecast-point';
import type {ForecastBlock} from '../forecast-block';
import {weatherLocation,type NativeWeatherPoint} from '../weather-point';
import {nativeWeatherPoints,weatherData} from './weather-access';
import {forecastBlock} from './forecast';

const bucket='home-stations:v3';
const stationWindow=()=>900-Math.floor(Date.now()/1000)%900;
const minute=60000;
const number=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)?n:null;
const oneDecimal=(v:number)=>Math.round(v*10)/10;
export function stationFeed(points:NativeWeatherPoint[],fallback?:ForecastBlock):StationFeed{
  const live=new Map(points.map(p=>[weatherLocation(p.lat,p.lon)?.key,p.weather]));
  const cities:Record<number,StationWeather>={};
  for(const station of stations){
    const actual=live.get(weatherLocation(station.lat,station.lon)!.key);
    const p=actual||fallback&&forecastPoint([fallback],station.lat,station.lon);
    if(!p||!Number.isFinite(Date.parse(p.time)))continue;
    const temperature=number(p.current.temperature_2m),wind=number(p.current.wind_speed_10m),humidity=number(p.current.relative_humidity_2m);
    if(temperature===null)continue;
    cities[station.id]={temperature:oneDecimal(temperature),humidity:humidity===null?null:Math.round(humidity),
      windSpeed:wind===null?null:oneDecimal(3.6*wind),weatherCode:number(p.current.weather_code),
      time:p.time,...(!actual&&fallback?{step:fallback.step}:{}),source:actual?'Open-Meteo':'GFS',stale:!actual&&'stale' in p&&!!p.stale};
  }
  return {updated:new Date(Date.now()).toISOString(),cities};
}
async function refresh(db:D1Database){
  // No caller-controlled coordinates. Coalesce with map/details and count each
  // missing point against the existing provider cap in every region.
  const {points}=await nativeWeatherPoints(db,stations,'home:fixed').catch(()=>({points:[]}));
  let block:ForecastBlock|undefined;
  if(points.length<stations.length){
    const result=await forecastBlock(new Request('https://ionize.club/api/globe/forecast?block=world'),db).catch(()=>null);
    if(result?.ok)block=await result.json<ForecastBlock>();
  }
  const feed=stationFeed(points,block);
  if(!Object.keys(feed.cities).length)throw Error('No station data');
  return feed;
}
const pending=new WeakMap<D1Database,Promise<StationFeed>>();
export async function homeWeather(db:D1Database):Promise<StationFeed>{
  const hit=pending.get(db);
  if(hit)return hit;
  const task=(async()=>{
    try{
      const start=stationSlot();
      const read=()=>weatherData(db,bucket,1,stationWindow(),()=>refresh(db),undefined,undefined,
        {prefix:'home-refresh',minute:3,hour:12,day:132}) as Promise<StationFeed>;
      const feed=await read();
      // A request straddling a quarter-hour can finish after its D1 lease has
      // expired. Re-read the shared local windows before caching at the edge.
      return start===stationSlot()?feed:await read();
    }
    catch{
      // Do not manufacture observations when a refresh lease or upstream fails.
      const row=await db.prepare('SELECT payload FROM globe_weather_cache WHERE cache_key=?').bind(bucket).first<{payload:string}>();
      if(row?.payload){
        const cached=JSON.parse(row.payload) as StationFeed;
        if(Date.now()-Date.parse(cached.updated)<120*minute){
          for(const item of Object.values(cached.cities))item.stale=true;
          return cached;
        }
      }
      throw Error('Weather feed pending');
    }
  })().finally(()=>pending.delete(db));
  pending.set(db,task);return task;
}
export async function stationResponse(request:Request,db:D1Database,ctx:ExecutionContext){
  const key=()=>new Request(new URL('/.cache/stations/v5/'+stationSlot(),request.url));
  const slot=stationSlot(),cached=await readFeed(key());
  if(cached&&slot===stationSlot())return cached;
  try{
    const feed=await homeWeather(db);
    const ttl=Math.min(Object.values(feed.cities).some(w=>w.stale)?45:300,stationWindow());
    const response=Response.json(feed,{headers:{'X-Content-Type-Options':'nosniff'}});
    return saveFeed(key(),response,ttl,ctx);
  }catch{return Response.json({error:'城市天气暂未更新'},{status:503,headers:{'Cache-Control':'no-store','Retry-After':'15'}});}
}
