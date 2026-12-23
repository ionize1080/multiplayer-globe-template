import {containsGridPoint,forecastSampler,type ForecastBlock} from '../forecast-block';
import {wrapLongitude} from '../weather-tiles';
import {sampleWind,windLabel,type WindFrame} from '../wind-grid';
import {windFromDegrees,windBearingText,windMotion} from '../wind-bearing';
import {weatherColor} from './weather-render';
import {fieldColor,weatherFields,type WeatherField} from './weather-palettes';

export type ReadingMode='auto'|'temperature'|'names';
export type ReadingField=WeatherField|'wind';
export type LayerReading={
  field:ReadingField;value:number;unit:string;digits:number;model:string;at:number;
  from?:number|null;flow?:ReturnType<typeof windMotion>;stale?:boolean;
};
export const fieldName=(f:ReadingField)=>f==='wind'?'风速':weatherFields[f].label;
export function labelField(mode:ReadingMode,wind:boolean,scalar:boolean,field:WeatherField):ReadingField{
  if(mode==='temperature')return 'temperature';
  return wind?'wind':scalar?field:'temperature';
}
export function readoutColor(f:ReadingField,value:number){
  const rgb=f==='wind'?weatherColor(value,false):fieldColor(value,f);
  // Keep the legend hue while lifting dark blue & violet on dark labels.
  const light=.21*rgb[0]+.72*rgb[1]+.07*rgb[2];
  const mix=Math.max(.23,Math.min(.75,(183-light)/Math.max(1,255-light)));
  return 'rgb('+rgb.map(v=>Math.round(v*(1-mix)+255*mix)).join(',')+')';
}
export function describeWind(r:LayerReading){
  if(r.from==null)return '静风';
  return windBearingText(r.from)+' '+Math.round(r.from)%360+'° · 吹向'+r.flow?.flowToZh+' '+r.flow?.flowToDeg+'°';
}
function measuredWind(value:number,from:number|null,model:string,at:number,stale=false):LayerReading{
  return {field:'wind',value,from,flow:windMotion(from),model,at,stale,digits:1,unit:'m/s'};
}

// One sampler for all badges in a painted frame. The source, timestamp and
// number travel together, including at regional edges and the dateline.
// An out-of-order frame must never leak its value into another forecast hour.
export function mapReadings(blocks:ForecastBlock[],detail:WindFrame|undefined,
    field:ReadingField,target:number,now=Date.now()){
  const rows=blocks.filter(b=>(!target||Date.parse(b.time)===target)&&now<Date.parse(b.fetchedAt)+21600000)
    .map(b=>({b,time:Date.parse(b.time),expiry:Date.parse(b.fetchedAt)+21600000,
      sample:forecastSampler([b],field==='wind'?'temperature':field)}));
  const world=rows.find(r=>r.b.key==='world');
  const local=rows.filter(r=>r.b.key!=='world');
  const native=field==='wind'&&detail&&(!target||detail.valid===target)?detail:undefined;
  return {target,field,at:(lat:number,lon:number,wall=Date.now()):LayerReading|undefined=>{
    if(native){
      const speed=sampleWind(native,lat,lon);
      if(speed&&Number.isFinite(speed.wind))return measuredWind(speed.wind,windFromDegrees(speed.u,speed.v),windLabel(native.model),native.valid);
    }
    const x=(wrapLongitude(lon)+360)%360;
    const region=local.find(({b})=>containsGridPoint(b,lat,x))||world;
    if(!region||wall>=region.expiry||!Number.isFinite(region.time))return;
    const {b,time,sample}=region;
    const p=sample(lat,lon),model='GFS · '+b.step+'°';
    const stale=!!b.stale||wall>=region.expiry-18000000;
    if(field==='wind')return p.wind==null?undefined:measuredWind(p.wind,windFromDegrees(p.u,p.v),model,time,stale);
    if(p.temperature==null||!Number.isFinite(p.temperature))return;
    return {field,value:p.temperature,digits:field==='temperature'||field==='pressure'?1:0,unit:weatherFields[field].unit,model,at:time,stale};
  }};
}
export type MapReadings=ReturnType<typeof mapReadings>;
