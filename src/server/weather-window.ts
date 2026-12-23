import {POINT_WEATHER_TTL as step,type PointWeather} from '../weather-point';

export const pointFields=['temperature_2m','apparent_temperature','relative_humidity_2m','precipitation',
  'weather_code','cloud_cover','pressure_msl','wind_speed_10m','wind_direction_10m','wind_gusts_10m'] as const;
type Field=typeof pointFields[number];
export type MeteoResponse={
  latitude:number;longitude:number;
  minutely_15?:{time:string[]}&Record<Field,(number|null)[]>;
  minutely_15_units?:Record<string,string>;
  current?:PointWeather['current'];current_units?:PointWeather['units'];
};
type Window={start:number;rows:(number|null)[][];units:PointWeather['units'];lat:number;lon:number;fetchedAt:string};
export type StoredPoint=Window|PointWeather;
const base={source:'Open-Meteo',temperatureKind:'air_2m',downscaling:'disabled'};

export function storageRecord(data:MeteoResponse,now:number):StoredPoint{
  const fetchedAt=new Date(now).toISOString(),lat=data.latitude,lon=data.longitude;
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)throw Error('Invalid sampling location');
  const series=data.minutely_15;
  if(series&&data.minutely_15_units){
    const times=series.time;
    if(!Array.isArray(times)||!times.length||times.length>13)throw Error('Invalid weather window');
    const start=Date.parse(times[0]+'Z');
    if(!Number.isFinite(start)||start%step||start>now||start+times.length*step<=now)throw Error('Invalid forecast period');
    if(!pointFields.every(k=>Array.isArray(series[k])&&series[k].length===times.length))throw Error('Missing weather fields');
    const rows=times.map((time,i)=>{
      if(Date.parse(time+'Z')!==start+i*step)throw Error('Nonconsecutive weather times');
      return pointFields.map(k=>{
        const v=series[k][i];
        if(v!==null&&!Number.isFinite(v))throw Error('Invalid forecast value');
        return v;
      });
    });
    return {start,rows,units:{...data.minutely_15_units,interval:'seconds'},lat,lon,fetchedAt};
  }
  // Keep compatibility with single-current providers and in-flight refreshes.
  if(typeof data.current?.time==='string'&&data.current_units){
    return {...base,time:data.current.time+'Z',sampleLatitude:lat,sampleLongitude:lon,
      current:data.current,units:data.current_units,fetchedAt};
  }
  throw Error('Invalid weather response');
}
export function expiresAt(point:StoredPoint){
  return 'rows' in point?point.start+point.rows.length*step:Date.parse(point.fetchedAt)+step;
}
export function currentReading(point:StoredPoint,now:number):PointWeather|undefined{
  if(!('rows' in point))return point;
  const slot=Math.floor((now-point.start)/step);
  if(slot<0||slot>=point.rows.length)return;
  const row=point.rows[slot],start=point.start+slot*step;
  const time=new Date(start).toISOString().slice(0,16);
  const current:PointWeather['current']={time,interval:step/1000};
  pointFields.forEach((name,i)=>{current[name]=row[i];});
  return {...base,current,units:point.units,time:time+'Z',sampleLatitude:point.lat,sampleLongitude:point.lon,
    fetchedAt:point.fetchedAt,validUntil:start+step};
}
