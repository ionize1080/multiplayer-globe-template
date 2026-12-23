import {gridResponse} from '../forecast-transport';
import {roundedHour} from '../weather-time';
import {NetCDFReader} from 'netcdfjs';
import {blockGeometry,type ForecastBlock} from '../forecast-block';
import {loadForecast} from './forecast-source';
import {weatherData} from './weather-access';

const fields=["Temperature_height_above_ground","Relative_humidity_height_above_ground","u-component_of_wind_height_above_ground","v-component_of_wind_height_above_ground","Pressure_reduced_to_MSL_msl","Total_cloud_cover_entire_atmosphere"];
const source='https://thredds.ucar.edu/thredds/ncss/grid/grib/NCEP/GFS/Global_0p25deg/Best';
const hour=3600000;
type Attribute={name:string;value:string|number};

// NCSS can return additional vertical levels and change axis identifiers between runs.
// Locate the requested physical heights instead of assuming a fixed array offset.
export function decodeForecast(key:string,buffer:ArrayBuffer,now=Date.now()):ForecastBlock{
  const geo=blockGeometry(key);
  if(!geo||buffer.byteLength>3000000)throw Error('Unexpected forecast block');
  const file=new NetCDFReader(buffer);
  const variable=(name:string)=>{
    const v=file.variables.find(v=>v.name===name);
    if(!v)throw Error('Missing '+name);
    return v;
  };
  const axes=(name:string)=>variable(name).dimensions.map(i=>file.dimensions[i].name);
  const units=(name:string)=>String((variable(name).attributes as Attribute[]).find(a=>a.name==='units')?.value);
  const numbers=(name:string)=>file.getDataVariable(name) as number[];
  const {width,height,west,north,step}=geo;
  const xs=numbers('longitude'),ys=numbers('latitude');
  if(xs.length!==width||ys.length!==height||xs.some((n,i)=>n!==west+i*step)||ys.some((n,i)=>n!==north-i*step))throw Error('Unexpected GFS grid');
  const timeAxis=axes(fields[0])[0],epoch=/^hours? since (.+)$/i.exec(units(timeAxis));
  const valid=Date.parse(epoch?.[1]||'')+numbers(timeAxis)[0]*hour;
  if(!Number.isFinite(valid)||Math.abs(now-valid)>3*hour)throw Error('Unexpected forecast time');
  function plane(index:number,unit:string,level?:number){
    const name=fields[index],v=variable(name),dims=axes(name);
    if(dims[0]!==timeAxis||dims.slice(-2).join()!=='latitude,longitude'||units(name)!==unit||v.type!=='float'||v.record)throw Error('Invalid GFS variable');
    const position=level===undefined?0:numbers(dims[1]).indexOf(level);
    const count=width*height;
    if(dims.length!==(level===undefined?3:4)||position<0||v.size<(position+1)*count*4)throw Error('Invalid forecast level');
    return new DataView(buffer,v.offset+position*count*4,count*4);
  }
  const planes=[plane(0,'K',2),plane(1,'%',2),plane(4,'Pa'),plane(5,'%'),plane(2,'m/s',10),plane(3,'m/s',10)];
  const values:(number|null)[]=[];
  for(let i=0;i<width*height;i++){
    for(let c=0;c<6;c++){
      const raw=planes[c].getFloat32(i*4,false);
      const n=c===0?raw-273.15:c===2?raw/100:raw;
      const ok=c===2?n>=800&&n<=1150:c===1||c===3?n>=0&&n<=100.1:Math.abs(n)<200;
      values.push(ok?Math.round(n*10):null);
    }
  }
  if(values.every(n=>n===null))throw Error('Empty GFS forecast');
  return {key,...geo,source:'Unidata',values,time:new Date(valid).toISOString(),fetchedAt:new Date(now).toISOString()};
}

async function load(key:string){
  const {west,north,step,height}=blockGeometry(key)!;
  const url=new URL(source);
  for(const field of fields)url.searchParams.append('var',field);
  for(const [name,value] of Object.entries({north,south:north-step*(height-1),west,east:key==='world'?359.75:west+20,horizStride:step*4,time:'present',accept:'netcdf3'}))url.searchParams.set(name,String(value));
  const response=await fetch(url,{signal:AbortSignal.timeout(6300),headers:{'User-Agent':'Ionize geographic explorer (https://ionize.club)'}});
  if(!response.ok||Number(response.headers.get('content-length'))>3000000)throw Error('NCSS '+response.status);
  return decodeForecast(key,await response.arrayBuffer());
}

const pending=new Map<string,Promise<unknown>>();
export async function forecastBlock(request:Request,db:D1Database,ctx?:ExecutionContext){
  const params=new URL(request.url).searchParams;
  const compact=params.get('schema')==='4';
  const key=params.get('block')||'';
  if(!blockGeometry(key))return new Response(null,{status:400});
  const id='gfs-v1:'+key;
  const base=roundedHour();
  const edge=compact&&ctx&&typeof caches!=='undefined'?new Request('https://ionize.club/.cache/live/grid4/'+base+'/'+key):undefined;
  const maxAge=()=>Math.max(0,Math.min(600,Math.floor((base+hour/2-Date.now())/1000)));
  if(edge){
    const hit=await caches.default.match(edge).catch(()=>undefined);
    if(hit){
      const result=new Response(hit.body,{headers:hit.headers});
      result.headers.set('Cache-Control','private, max-age='+maxAge());
      return result;
    }
  }
  try{
    // Identical for all logged-in users. Share in-flight work here, leases and
    // cached forecasts across Cloudflare locations via D1. Only actual source
    // loads consume the upstream allowance, regardless of the number of regions.
    let task=pending.get(id);
    if(!task){
      const ttl=Math.max(60,3600-(Math.floor(Date.now()/1000)+1800)%3600);
      task=weatherData(db,id,0,ttl,()=>loadForecast(key,db,()=>load(key),ctx)).finally(()=>pending.delete(id));
      pending.set(id,task);
    }
    const block=await task as ForecastBlock;
    const ttl=block.source==='NOAA'?Math.max(0,Math.min(600,Math.floor((Date.parse(block.time)+hour/2-Date.now())/1000))):300;
    if(edge&&ctx&&ttl>0&&!block.stale&&block.source==='NOAA'&&Date.parse(block.time)===base){
      const response=gridResponse(block,true,'public, max-age='+ttl);
      ctx.waitUntil(caches.default.put(edge,response.clone()).catch(()=>{}));
      response.headers.set('Cache-Control','private, max-age='+ttl);
      return response;
    }
    return gridResponse(block,compact,'private, max-age='+ttl);
  }catch(error){
    if(error instanceof Error&&error.name!=='WeatherLimit'){
      const reason=/^(?:NCSS |Invalid GFS |Unexpected |Missing )[a-zA-Z0-9 _-]{1,68}$/.test(error.message)?error.message:
        error.message.startsWith('D1_')?'D1 storage':error.name;
      console.warn('GFS upstream auxiliary '+reason);
    }
    const old=await db.prepare('SELECT payload FROM globe_weather_cache WHERE cache_key=? AND expires_at>?').bind(id,Math.floor(Date.now()/1000)-5*3600).first<{payload:string}>();
    if(old?.payload)return gridResponse({...JSON.parse(old.payload),stale:true},compact,'private, max-age=60');
    return new Response(null,{status:503,headers:{'Cache-Control':'no-store','Retry-After':'15'}});
  }
}
