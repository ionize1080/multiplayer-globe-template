import {windFromDegrees} from './wind-bearing';
import {containsGridPoint,forecastSampler,type ForecastBlock} from './forecast-block';
import {wrapLongitude} from './weather-tiles';
export function forecastPoint(blocks:ForecastBlock[],lat:number,lon:number){
  const x=(wrapLongitude(lon)+360)%360;
  const block=blocks.find(b=>containsGridPoint(b,lat,x))||blocks.find(b=>b.key==='world');
  if(!block||Date.now()-Date.parse(block.fetchedAt)>6*3600000)return null;
  const t=forecastSampler([block],'temperature')(lat,lon);
  if(t.temperature==null)return null;
  const current:Record<string,number|null>={
    temperature_2m:t.temperature,wind_speed_10m:t.wind,
    wind_direction_10m:windFromDegrees(t.u,t.v),
    relative_humidity_2m:forecastSampler([block],'humidity')(lat,lon).temperature,
    pressure_msl:forecastSampler([block],'pressure')(lat,lon).temperature,
    cloud_cover:forecastSampler([block],'cloud')(lat,lon).temperature
  };
  return {current,step:block.step,time:block.time,stale:!!block.stale||Date.now()-Date.parse(block.fetchedAt)>3600000};
}
