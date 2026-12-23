import {wrapLongitude,type Bounds} from './weather-tiles';

export const missingGridValue=-32768;
export interface ForecastBlock {
  key:string;
  west:number;
  north:number;
  width:number;
  height:number;
  step:number;
  time:string;
  fetchedAt:string;
  stale?:boolean;
  source?:'NOAA'|'Unidata';
  run?:string;
  // North to south, west to east. Tenths of °C, %, hPa, %, m/s east and north.
  values:(number|null)[]|Int16Array;
}

export function blockGeometry(key:string){
  if(key==='world')return {west:0,north:90,width:180,height:91,step:2};
  const match=/^(\d|1[0-7])-(\d)$/.exec(key);
  if(!match||Number(match[2])>8)return null;
  return {west:Number(match[1])*20,north:Number(match[2])*20-70,width:81,height:81,step:.25};
}

export function regionalKeys(b:Bounds){
  const east=b.east<=b.west?b.east+360:b.east;
  if(![east,b.west,b.south,b.north].every(Number.isFinite)||east-b.west>30||b.north-b.south>25||b.north<=b.south)return [];
  const keys:string[]=[];
  for(let y=Math.max(0,Math.floor((b.south+90)/20));y<Math.min(9,Math.ceil((b.north+90)/20));y++)
    for(let x=Math.floor(b.west/20);x<Math.ceil(east/20);x++)keys.push(((x%18+18)%18)+'-'+y);
  return keys.length<=4?keys:[];
}

// Regional keys include the south and west edges, and exclude north
// and east (except the north pole). All readers must agree on seams.
export function containsGridPoint(b:ForecastBlock,lat:number,east:number){
  return b.key!=='world'&&east>=b.west&&east<b.west+20&&lat>=b.north-20&&(lat<b.north||lat===90&&b.north===90);
}
export function forecastSampler(blocks:ForecastBlock[],field:'temperature'|'humidity'|'pressure'|'cloud'){
  const world=blocks.find(b=>b.key==='world');
  const regions=new Map(blocks.filter(b=>b.key!=='world').map(b=>[b.west/20+18*((b.north+70)/20),b]));
  const channel={temperature:0,humidity:1,pressure:2,cloud:3}[field];
  return (latitude:number,longitude:number)=>{
    const lon=longitude>=0&&longitude<360?longitude:(wrapLongitude(longitude)+360)%360;
    const lat=Math.min(90,Math.max(-90,latitude));
    const block=regions.get(Math.floor(lon/20)+18*Math.min(8,Math.floor((lat+90)/20)))||world;
    if(!block)return {temperature:null,wind:null,u:null,v:null};
    const {west,north,step,width,height,values}=block;
    const x=(lon-west)/step,y=(north-lat)/step;
    const col=Math.floor(x),row=Math.min(height-2,Math.floor(y)),fx=x-col,fy=y-row;
    const left=(row*width+col)*6,right=(row*width+(col+1)%width)*6,stride=width*6;
    const read=(offset:number)=>{
      const a=values[left+offset],b=values[right+offset],c=values[left+stride+offset],d=values[right+stride+offset];
      if(a==null||b==null||c==null||d==null||a===missingGridValue||b===missingGridValue||c===missingGridValue||d===missingGridValue)return null;
      return ((a+(b-a)*fx)*(1-fy)+(c+(d-c)*fx)*fy)/10;
    };
    const u=read(4),v=read(5);
    return {temperature:read(channel),wind:u===null||v===null?null:Math.hypot(u,v),u,v};
  };
}
