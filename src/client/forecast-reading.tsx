import React from 'react';
import type {WeatherField} from './weather-palettes';
import {FiArrowUp} from 'react-icons/fi';
import {forecastDate,zoneLabel} from '../weather-time';
import {timeKind} from './weather-timeline';
import {sampleWind,windLabel,type WindFrame} from '../wind-grid';
import {forecastPoint} from '../forecast-point';
import type {ForecastBlock} from '../forecast-block';

import {windBearingText,windFromDegrees,isCalmWind,windMotion} from '../wind-bearing';

type Props={at:number;base:number;blocks:ForecastBlock[];frame?:WindFrame;wind:boolean;field:WeatherField;lat:number;lon:number};
export function ForecastReading({at,base,blocks,frame,wind,field,lat,lon}:Props){
  const fine=frame&&frame.valid===at?sampleWind(frame,lat,lon):undefined;
  const model=forecastPoint(blocks.filter(b=>Date.parse(b.time)===at),lat,lon);
  const values=model?.current;
  const speed=fine?fine.wind:values?.wind_speed_10m;
  const bearing=!speed||isCalmWind(speed)?undefined:fine?windFromDegrees(fine.u,fine.v):values?.wind_direction_10m;
  const flow=windMotion(bearing);
  const direction=isCalmWind(speed)?'静风':windBearingText(bearing??null);
  const windName=fine&&frame?windLabel(frame.model):model?'GFS · '+model.step+'°':'';
  const rows=[
    ['气温 · 2 m',values?.temperature_2m,'°C',1],
    ['风速 · 10 m',speed,'m/s',1],
    ['相对湿度',values?.relative_humidity_2m,'%',0],
    ['海平面气压',values?.pressure_msl,'hPa',1],
    ['总云量',values?.cloud_cover,'%',0]
  ] as const;
  const index=wind?1:({temperature:0,humidity:2,pressure:3,cloud:4} as const)[field];
  const [label,reading,unit,digits]=rows[index];
  const metricTitle=wind?'10 米风速':field==='temperature'?'2 米气温':label;
  return <section className="time-point" data-field={wind?'wind':field} aria-label="所选时刻的天气">
    <div className="weather-point-status">{timeKind(at,base)} · <time dateTime={new Date(at).toISOString()}>{forecastDate(at)} {zoneLabel(at)}</time></div>
    {model||fine&&wind?<><div className="weather-temperature">
      <span>{reading?.toFixed(digits)??'—'}</span><span>{unit}</span>
      <p>{metricTitle} · {wind?windName:'GFS '+model?.step+'°'}</p>
    </div>
    <dl className="weather-metrics">
      <div><dt>风向 · 来向</dt><dd>{direction}<small>{bearing==null?'':Math.round(bearing)%360+'°'}</small></dd></div>
      {wind&&<div><dt>流线 · 吹向</dt><dd>{flow.flowToDeg!=null?<><FiArrowUp aria-hidden="true" style={{transform:'rotate('+flow.flowToDeg+'deg)'}}/>{flow.flowToZh}<small>{flow.flowToDeg}°</small></>:'—'}</dd></div>}
      {rows.map(([label,n,unit,digits],i)=>i!==index&&n!=null&&<div key={label}><dt>{label}</dt><dd>{n.toFixed(digits)}<small>{unit}</small></dd></div>)}
    </dl>
    <div className="weather-detail-note">{fine&&frame&&<>风场起报时间 {forecastDate(frame.run)} {zoneLabel(frame.run)}<br/></>}
      {model&&fine&&<>其余要素来自 GFS {model.step}° 网格。<br/></>}
      数值模式网格插值，局地风力与气温可能有偏差。{at<base?'回放为历史模式场，不代表实况。':''}</div>
    <a className="weather-source" href="/data/weather-attribution.html" target="_blank" rel="noreferrer">数据来源与预报精度 ↗</a></>:
      <p className="weather-detail-note">所选时刻的网格尚未覆盖这里。</p>}
  </section>;
}
