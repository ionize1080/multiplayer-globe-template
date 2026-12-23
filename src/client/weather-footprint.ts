import type {ForecastBlock} from '../forecast-block';
import {wrapLongitude,type Bounds} from '../weather-tiles';

export const globe:Bounds={west:-180,east:180,south:-90,north:90};

/** Disjoint keys are in west to east order from regionalKeys. Keep an entire
 * rectangular set warm, including 0°/180° seams. A few pixels of camera drift
 * should not invalidate 1 million weather pixels. */
export function forecastFootprint(bounds:Bounds,blocks:ForecastBlock[],arrows:boolean,incomplete:boolean){
  if(!blocks.length||blocks.length===1&&blocks[0].key==='world')return globe;
  if(arrows||incomplete)return bounds;
  const west=wrapLongitude(blocks[0].west);
  const width=new Set(blocks.map(b=>b.west)).size*20;
  const east=west+width;
  const north=Math.max(...blocks.map(b=>b.north)),south=Math.min(...blocks.map(b=>b.north))-20;
  return {west,east:east>180?east-360:east,north,south};
}

/** File freshness belongs on the legend, not in the image identity. */
export function forecastIdentity(blocks:ForecastBlock[],fallbackTime?:string){
  return JSON.stringify(blocks.length?blocks.map(b=>[b.key,b.source,b.run,b.time,b.step]):['fallback',fallbackTime]);
}

/** Cesium composites the incoming layer over the outgoing one. Preserve the
 * basemap's share throughout, avoiding a bright/dark pulse at the midpoint. */
export function layerBlend(alpha:number,progress:number){
  const next=alpha*Math.min(1,Math.max(0,progress));
  return {next,old:next>=1?0:(alpha-next)/(1-next)};
}
