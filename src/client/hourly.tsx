import React,{useEffect,useId,useMemo,useState} from 'react';
import {FiArrowUp,FiChevronDown,FiCloudRain,FiClock,FiMapPin,FiThermometer,FiWind} from 'react-icons/fi';
import {chartSummary,chartTicks,referenceWindow,type HourReference,curve,hourCell,hourWindow,windBearingText,type HourMetric,type HourRow,type HourSeries} from '../hourly';
import {isCalmWind,windMotion} from '../wind-bearing';
import {hourMs,roundedHour,zoneLabel} from '../weather-time';
import type {ForecastClock} from './weather-timeline';
import {conditionLabel} from '../weather-code';

type Props={initial?:HourMetric;reference?:HourReference;lat:number;lon:number;zone?:string;visitor?:boolean;wind?:boolean;clock?:ForecastClock;resize?:(open:boolean)=>void};
const shelf=new Map<string,HourSeries>();
const measure={0:'气温',1:'风速',4:'降水量',6:'相对湿度',8:'海平面气压'};
const fmt=(value:number|null,unit:string,digits=1)=>value==null?'—':value.toFixed(digits)+unit;

function Grid({rows,index,field,select,unit,label}:{rows:HourRow[];index:number;field:HourMetric;select:(index:number)=>void;unit:string;label:string}){
  const key='curve'+useId().replaceAll(':','');
  const count=rows.length-1;
  const data=useMemo(()=>{
    if(field!==4)return curve(rows,field);
    // The first marker ends the previous hour, outside the displayed period.
    const first:HourRow=[...rows[0]];
    first[4]=null;
    return curve([first,...rows.slice(1)],field);
  },[rows,field]);
  const p=data?.points[index];
  const summary=useMemo(()=>chartSummary(rows,field),[rows,field]);
  const digits=field===6?0:1;
  const limits=!summary?'该时段暂无'+measure[field]+'数据':
    (summary.complete?'':'部分缺测 · ')+(field===4?
      (summary.sum!=null?count+' h 累计 '+fmt(summary.sum,unit)+' · ':'')+'最大小时量 '+fmt(summary.max,unit):
      '最低 '+fmt(summary.min,unit,digits)+' · 最高 '+fmt(summary.max,unit,digits));
  const width=Math.min(8,190/count);
  return <><div className="hour-limits">{limits}</div>
  <div className="hour-chart">
    {data?<svg viewBox="0 0 272 78" width="100%" role="img" aria-label={measure[field]+' · '+limits}>
      <defs><linearGradient id={key} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="currentColor" stopOpacity=".26"/><stop offset="1" stopColor="currentColor" stopOpacity=".01"/>
      </linearGradient></defs>
      <g transform="translate(4 3)">
        {[10,37,64].map(y=><path key={y} d={'M0 '+y+'H264'} stroke="#c1e2e92b" strokeDasharray="3 3"/>)}
        {field!==4?<>{data.points.every(Boolean)&&<path d={data.path+' V64 H0Z'} fill={'url(#'+key+')'}/>}
          <path d={data.path} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round"/>
        </>:data.points.map((v,i)=>v&&v[1]<64&&<rect x={v[0]-width/2} y={v[1]} width={width} height={Math.max(1,64-v[1])} opacity={index===i?1:.62} fill="currentColor" rx="2" key={i}/>)}
        <path d={'M'+(index*264/count)+' 1V67'} stroke="#effbff9c" strokeWidth="1"/>
        {p&&<circle cx={p[0]} cy={p[1]} r="3.2" fill="#0c2734" stroke="currentColor" strokeWidth="2"/>}
      </g>
    </svg>:<div className="hour-empty"/>}
    <input type="range" aria-label="选择逐小时预报时刻" min={0} max={count} step={1} value={index}
      aria-valuetext={label+' '+measure[field]+' '+fmt(rows[index][field],unit)} onChange={e=>select(+e.target.value)}/>
  </div></>;
}

function Series({data,now,zone,visitor,wind,clock,resize,initial,reference}:Props&{data:HourSeries;now:number}){
  const lead=clock?.lead;
  const [hour,pick]=useState(lead&&lead>0?lead:6);
  const [day,setDay]=useState(Math.max(0,Math.min(2,Math.floor((hour-1)/24))));
  useEffect(()=>{
    if(lead&&lead>0){
      pick(lead);setDay(Math.max(0,Math.min(2,Math.floor((lead-1)/24))));
    }
  },[lead]);
  const [field,setField]=useState<HourMetric>(initial??(wind?1:0));
  const base=clock?.base??(visitor?Math.ceil(now/hourMs)*hourMs:undefined);
  const d=useMemo(()=>hourWindow(data,now,base),[data,base,now]);
  const cited=useMemo(()=>referenceWindow(data,reference,now),[data,reference,now]);
  const [inspect,setInspect]=useState(!!reference);
  const [cursor,setCursor]=useState(reference?.span?1:0);
  const anchored=inspect&&!!cited;
  const kmh=visitor&&initial===undefined;
  const factor=kmh?3.6:1,windUnit=kmh?' km/h':' m/s';
  const unit=field===0?'°C':field===4?' mm':field===6?'%':field===8?' hPa':windUnit;
  const stamp=useMemo(()=>new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:zone}),[zone]);
  const short=useMemo(()=>new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:zone}),[zone]);
  const part=anchored?0:day*24;
  const windowData=anchored?cited:d;
  const count=anchored?cited.rows.length-1:24;
  const offset=anchored?Math.min(cursor,count):hour;
  const rows=useMemo(()=>windowData?.rows.slice(part,part+count+1).map(r=>{
    if(!kmh)return r;
    const result:HourRow=[...r];if(result[1]!=null)result[1]*=factor;return result;
  }),[windowData,part,count,kmh,factor]);
  if(!windowData||!rows)return <p role="status">时段已更新，请重新展开预报。</p>;
  const first=windowData.start+part*hourMs;
  const at=windowData.start+offset*hourMs;
  const row=windowData.rows[offset];
  const choose=(i:number)=>anchored?setCursor(i):pick(i+part);
  const [temp,speed,bearing,gust,rain,chance,humidity,code,pressure]=row;
  const flow=windMotion(bearing);
  const value=(v:number|null)=>v===null?null:v*factor;
  const options=[0,1,4] as const;
  const target=Math.round((at-(clock?.base??roundedHour()))/hourMs);
  const selected=target===lead;
  const failed=selected&&!!clock?.failure;
  const located=selected&&clock?.target===clock?.painted;
  const when=zone?zone==='UTC'?'UTC':'当地':zoneLabel(at);
  const move=(n:number)=>{setInspect(false);pick(n*24+hour-day*24);setDay(n);};
  const title=conditionLabel(code);
  return <div className="hour-panel" data-kind={field}>
    {reference&&(cited?<button type="button" className="hour-reference" aria-pressed={anchored&&!!(reference.span||!cursor)}
      onClick={()=>{setInspect(true);setCursor(reference.span?1:0);}}>
      <FiClock aria-hidden/><span><b>{reference.span?'引用时段 · '+reference.span+' h':'引用时刻 · 城市网格'}</b>
        <small>{stamp.format(cited.start)}{reference.span?' – '+stamp.format(cited.start+reference.span*hourMs):''} · {when}</small></span>
      <span>{anchored&&!!(reference.span||!cursor)?'查看中':'回到引用'}</span></button>:
      <p className="hour-expired">引用时段已不在预报范围内，以下显示最新时段。</p>)}
    <div className="hour-days" aria-label="预报范围">{[0,1,2].map(n=>
      <button type="button" key={n} aria-pressed={!anchored&&n===day} onClick={()=>move(n)}>{n===0?'未来 24 h':(n*24)+'–'+((n+1)*24)+' h'}</button>)}
    </div>
    <div className="hour-date"><time dateTime={new Date(at).toISOString()}>{stamp.format(at)} <small>{when}</small></time><span>{title}</span></div>
    <div className="hour-values">{options.map((n,i)=><button type="button" key={n} aria-pressed={n===field} onClick={()=>setField(n)}>
      <span>{React.createElement([FiThermometer,FiWind,FiCloudRain][i],{'aria-hidden':true})}{measure[n]}</span>
      <strong>{fmt(n===1?value(speed):row[n],'')}<small>{n===0?'°':n===1?windUnit:' mm'}</small></strong>
    </button>)}</div>
    <div className="hour-secondary">{([6,8] as const).map(n=>
      <button type="button" key={n} aria-pressed={field===n} onClick={()=>setField(n)}>
        {n===6?'湿度 '+fmt(humidity,'%',0):'海平面气压 '+fmt(pressure,' hPa')}
      </button>)}</div>
    <Grid rows={rows} field={field} unit={unit} index={offset-part} select={choose} label={stamp.format(at)+' '+when}/>
    <div className="hour-scale">{chartTicks(count).map(i=>
      <button type="button" key={i} aria-label={stamp.format(first+i*hourMs)+(anchored?' · 引用起点后 '+i+' 小时':' · +'+(part+i)+' 小时')}
        aria-pressed={part+i===offset} onClick={()=>choose(i)}>{short.format(first+i*hourMs)}</button>)}</div>
    <div className="hour-details">
      <span>{isCalmWind(speed)?'静风':speed&&bearing!=null&&flow.flowToDeg!=null?<>{windBearingText(bearing)} {Math.round(bearing)%360}° <FiArrowUp aria-hidden style={{transform:'rotate('+flow.flowToDeg+'deg)'}}/>吹向{flow.flowToZh}</>:'风向 —'}</span>
      <span>阵风 {fmt(value(gust),windUnit)}</span><span>降水概率 {fmt(chance,'%',0)}</span>
    </div>
    {clock&&target>=0&&target<=72&&<button className="hour-locate" type="button" disabled={selected&&!failed} onClick={()=>{resize?.(false);if(failed)clock.retry();else clock.move(target);}}>
      <FiMapPin/> {failed?'地图读取失败 · 重试':located?'地图已定位到此时次':selected?'正在读取地图…':target===0?'回到当前地图':'在地图查看 +'+target+' h'}
    </button>}
    {field===4&&<p className="rain-interval">{stamp.format(first)} 至 {stamp.format(first+count*hourMs)} · {when}</p>}
    <p>逐时预报 · <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo ↗</a> · 降水量为此前一小时累计。最高、最低按时段内整点统计。{visitor?'':'点位采用自动选模，与地图网格可能不同。'}</p>
  </div>;
}

function LoadHours(props:Props&{cell:string}){
  const {cell,visitor}=props;
  const [now,setNow]=useState(Date.now);
  const [data,setData]=useState<HourSeries>();
  const [error,report]=useState(''),[attempt,retry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    let timer=0,loading=false;
    const start=async(count=0)=>{
      if(document.hidden||loading||controller.signal.aborted)return;
      clearTimeout(timer);
      const cached=shelf.get(cell);
      const now=Date.now();
      setNow(now);
      if(cached&&now-cached.updated<2*hourMs&&hourWindow(cached,now)){
        setData(cached);report('');
        timer=window.setTimeout(()=>void start(),60000);
        return;
      }
      setData(undefined);report('');loading=true;
      try{
        const result=await fetch('/api/'+(visitor?'observatory':'globe')+'/hourly?cell='+cell,{
          priority:'high',credentials:visitor?'omit':'same-origin',cache:'no-store',
          signal:AbortSignal.any([controller.signal,AbortSignal.timeout(13000)])});
        // An older edge may briefly serve the previous version after a rollout.
        if(result.status===404&&count===0){timer=window.setTimeout(()=>void start(1),1100);return;}
        if(result.status===202&&count<3){timer=window.setTimeout(()=>void start(count+1),2000);return;}
        if(result.status!==200){
          report(result.status===429?'预报请求较多，请稍后再试':result.status===401?'登录已失效，请重新登录':'暂时无法获取逐时预报');
          return;
        }
        const series=await result.json() as HourSeries;
        if(series.cell!==cell||!hourWindow(series))throw Error();
        if(controller.signal.aborted)return;
        shelf.delete(cell);shelf.set(cell,series);
        while(shelf.size>24)shelf.delete(shelf.keys().next().value!);
        setNow(Date.now());setData(series);
        timer=window.setTimeout(()=>void start(),60000);
      }catch{if(!controller.signal.aborted)report('逐时预报暂不可用');}
      finally{loading=false;}
    };
    const check=()=>void start();
    check();
    document.addEventListener('visibilitychange',check);
    return()=>{controller.abort();clearTimeout(timer);document.removeEventListener('visibilitychange',check);};
  },[cell,visitor,attempt]);
  return data?<Series {...props} data={data} now={now}/>:<div className="hour-status" role="status">
    {error||'正在读取未来 72 小时的预报…'}
    {error&&<button onClick={()=>retry(n=>n+1)}>重试</button>}
  </div>;
}

export function Hourly(props:Props){
  const [open,setOpen]=useState(props.initial!==undefined);
  const cell=hourCell(props.lat,props.lon);
  return <section className="hourly" aria-label="逐小时天气预报">
    <button className="hour-toggle" type="button" aria-expanded={open} onClick={()=>{setOpen(!open);props.resize?.(!open);}}>
      <FiClock/>逐小时预报 <small>未来 72 小时</small><FiChevronDown/>
    </button>
    {open&&<LoadHours {...props} cell={cell} key={cell}/>}
  </section>;
}
