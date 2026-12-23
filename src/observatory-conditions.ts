import {blockGeometry,type ForecastBlock} from './forecast-block';
import type {StationWeather} from './home-stations';

export type ConditionsTile={key:string;step:number;time:string;stale?:boolean;values:(number|null)[]};
export function cellKey({lat,lon}:{lat:number;lon:number}){
  return Math.floor(((lon+360)%360)/20)+'-'+Math.max(0,Math.min(8,Math.floor((lat+90)/20)));
}
export function cropConditions(block:ForecastBlock,key:string):ConditionsTile{
  const geo=blockGeometry(key),{step}=block;
  if(!geo||key==='world'||(block.key!=='world'&&block.key!==key)||![.25,1,2].includes(step)||
    block.values.length!==6*block.width*block.height)throw Error('Invalid conditions tile');
  const values:(number|null)[]=[];
  const y0=(block.north-geo.north)/step,x0=(geo.west-block.west)/step;
  for(let row=0;row<=20/step;row++)for(let col=0;col<=20/step;col++){
    const i=((y0+row)*block.width+(x0+col)%block.width)*6;
    values.push(block.values[i],block.values[i+1],block.values[i+4],block.values[i+5]);
  }
  return {key,step,time:block.time,stale:block.stale,values};
}
export function sampleConditions(tile:ConditionsTile,place:{lat:number;lon:number}):StationWeather|undefined{
  const {step,key,time,values}=tile,geo=blockGeometry(key),n=20/step;
  if(cellKey(place)!==key||!geo||![.25,1,2].includes(step)||values.length!==4*(n+1)**2||!Number.isFinite(Date.parse(time)))return;
  const x=((place.lon+360)%360-geo.west)/step,y=(geo.north-place.lat)/step;
  const left=Math.max(0,Math.min(n-1,Math.floor(x))),top=Math.max(0,Math.min(n-1,Math.floor(y)));
  const stride=4*(n+1),start=top*stride+left*4;
  function value(k:number){
    const i=start+k;
    const a=values[i],b=values[i+4],c=values[i+stride],d=values[i+stride+4];
    if(a==null||b==null||c==null||d==null)return null;
    const u=x-left,v=y-top;
    return ((1-v)*(a+(b-a)*u)+v*(c+(d-c)*u))/10;
  }
  const t=value(0),rh=value(1),u=value(2),v=value(3);
  if(t==null||!Number.isFinite(t))return;
  return {temperature:Math.round(t*10)/10,humidity:rh==null?null:Math.round(rh),time,
    windSpeed:u==null||v==null?null:Math.round(36*Math.hypot(u,v))/10,source:'GFS',weatherCode:null,step,stale:tile.stale};
}
