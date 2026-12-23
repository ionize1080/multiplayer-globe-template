import {forecastHours,hourMs,roundedHour} from './weather-time';

export type HourValue=number|null;
// Temperature in °C, 10 m wind, direction from north, gust, previous-hour
// precipitation, chance of rain, humidity, WMO code and sea-level pressure.
export type HourRow=[HourValue,HourValue,HourValue,HourValue,HourValue,HourValue,HourValue,HourValue,HourValue];
export type HourSeries={cell:string;start:number;rows:HourRow[];updated:number;lat:number;lon:number};

export function hourCell(lat:number,lon:number){
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)throw Error('Invalid point');
  return Math.round(lat*100)+','+Math.round(lon*100);
}
export function hourPoint(cell:string){
  if(!/^-?\d{1,4},-?\d{1,5}$/.test(cell))return;
  const [lat,lon]=cell.split(',').map(x=>Number(x)/100);
  if(Math.abs(lat)<=90&&Math.abs(lon)<=180&&hourCell(lat,lon)===cell)return {lat,lon};
}
// Cache age uses wall time, even if the map is displaying the nearest hour.
export function hourWindow(series:HourSeries,now=Date.now(),start=roundedHour(now)){
  if(!series||!Array.isArray(series.rows)||!Number.isFinite(series.updated)||now-series.updated>3*hourMs||series.updated-now>5*60000)return;
  const index=(start-series.start)/hourMs;
  if(!Number.isInteger(index)||index<0||index+forecastHours>=series.rows.length)return;
  return {start,rows:series.rows.slice(index,index+forecastHours+1)};
}
export {windBearingText} from './wind-bearing';

export type HourMetric=0|1|4|6|8;
export type HourReference={start:number;span:number};
export type SharedHours={id:number;metric?:HourMetric;reference?:HourReference};

// Only point back into rows that were actually received for this city.
// A citation never supplies weather values or coordinates.
export function referenceWindow(data:HourSeries,reference:HourReference|undefined,now:number){
  if(!reference||!hourWindow(data,now))return;
  const {start,span}=reference;
  const first=(start-data.start)/hourMs;
  if(!Number.isInteger(span)||span<0||span>forecastHours||
     !Number.isInteger(first)||first<0||start>Math.ceil(now/hourMs)*hourMs+(forecastHours-span)*hourMs)return;
  if(!span&&start>Math.floor(now/hourMs)*hourMs)return;
  const count=span||24;
  if(first+count>=data.rows.length)return;
  return {start,rows:data.rows.slice(first,first+count+1)};
}
export function chartTicks(intervals:number){
  const steps=Math.min(4,intervals);
  if(!Number.isSafeInteger(intervals)||intervals<1||intervals>forecastHours)return [];
  return Array.from({length:steps+1},(_,i)=>Math.round(i*intervals/steps));
}
// Instantaneous fields describe [start,end). Rain at 19:00 is the
// accumulation from 18:00. A missing hour never contributes a fabricated 0.
export function chartSummary(rows:HourRow[],field:HourMetric){
  const samples=(field===4?rows.slice(1):rows.slice(0,-1)).map(r=>r[field]);
  const valid=samples.filter((v):v is number=>v!=null&&Number.isFinite(v));
  if(!valid.length)return;
  const complete=valid.length===samples.length;
  const sum=complete&&field===4?+valid.reduce((s,x)=>s+x,0).toFixed(2):null;
  return {min:Math.min(...valid),max:Math.max(...valid),sum,complete,hours:samples.length};
}
export function curve(rows:HourRow[],field:HourMetric){
  const valid=rows.map(r=>r[field]).filter((x):x is number=>x!=null&&Number.isFinite(x));
  if(!valid.length)return;
  const min=Math.min(...valid),max=Math.max(...valid);
  const continuous=field===0||field===6||field===8;
  const bottom=continuous?min-.8:0,span=Math.max(1,max-bottom+(continuous?.8:.25));
  const points=rows.map((row,i)=>{
    const n=row[field];
    return n==null||!Number.isFinite(n)?null:[i*264/Math.max(1,rows.length-1),+(64-54*(n-bottom)/span).toFixed(2)] as const;
  });
  const path=points.map((p,i)=>p?(points[i-1]?'L':'M')+p[0]+','+p[1]:'').join('');
  return {min,max,path,points};
}
