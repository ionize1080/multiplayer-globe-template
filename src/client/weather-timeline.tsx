import React,{useEffect,useState} from 'react';
import {FiChevronDown,FiChevronLeft,FiChevronRight,FiClock,FiPause,FiPlay,FiRotateCcw} from 'react-icons/fi';
import {forecastDate,forecastHours,historyHours,hourMs,roundedHour,stepLead,zoneLabel} from '../weather-time';

export function useWeatherClock(enabled:boolean){
  const [base,setBase]=useState(roundedHour);
  const [selected,setSelected]=useState(0);
  const [applied,mark]=useState(0);
  const [playing,play]=useState(false),[step,setStep]=useState(3);
  const [failure,setFailure]=useState(''),[revision,setRevision]=useState(0);
  const painted=enabled?applied:0;
  const target=enabled?selected:0;
  const lead=target?Math.round((target-base)/hourMs):0;
  const seek=(hours:number)=>{
    setFailure('');
    const offset=Math.min(forecastHours,Math.max(-historyHours,hours));
    setSelected(offset?base+offset*hourMs:0);
  };
  const move=(hours:number)=>{play(false);seek(hours);};
  const retry=()=>{setFailure('');setRevision(v=>v+1);};
  const toggle=()=>{
    if(failure)retry();
    if(!playing&&target===painted)seek(stepLead(lead,step));
    play(!playing);
  };
  useEffect(()=>{
    if(!enabled){play(false);mark(0);setSelected(0);setFailure('');return;}
    const check=()=>{
      if(document.hidden){play(false);return;}
      const time=roundedHour();
      setBase(time);
      setSelected(value=>value===time||value<time-historyHours*hourMs||value>time+forecastHours*hourMs?0:value);
    };
    check();
    const timer=setInterval(check,30000);
    document.addEventListener('visibilitychange',check);
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',check);};
  },[enabled]);
  useEffect(()=>{
    if(!playing||target!==painted||failure||!enabled)return;
    if(lead>=forecastHours){play(false);return;}
    const timer=setTimeout(()=>seek(stepLead(lead,step)),1650);
    return()=>clearTimeout(timer);
  },[playing,target,painted,lead,step,base,failure,enabled]);
  const ahead:number[]=[];
  if(enabled&&playing){
    let n=lead;
    for(let i=0;i<2&&n<forecastHours;i++){
      n=stepLead(n,step);
      if(n)ahead.push(base+n*hourMs);
    }
  }
  return {base,target,painted,mark:(at:number)=>{mark(at);setFailure('');},fail:(error:string)=>{setFailure(error);play(false);},
    lead,playing,toggle,move,step,setStep,ahead,revision,retry,failure};
}
export type ForecastClock=ReturnType<typeof useWeatherClock>;

const ticks=[-6,0,12,24,36,48,60,72];
const pos=(hour:number)=>(hour+historyHours)*100/(forecastHours+historyHours)+'%';
const offsetText=(hour:number)=>hour===0?'现在':(hour>0?'+':'−')+Math.abs(hour)+'h';
export const timeKind=(time:number,base:number)=>!time?'当前天气':time<base?'模式回放':'未来预报';

export function WeatherTimeline({clock,wind}:{clock:ForecastClock;wind:boolean}){
  const {playing,toggle,painted,base,target,step,setStep,lead,move,failure,retry}=clock;
  const [show,setShow]=useState<boolean>();
  const [narrow,setNarrow]=useState(()=>matchMedia('(max-width:640px)').matches);
  useEffect(()=>{
    const mobile=matchMedia('(max-width:640px)');
    const changed=()=>setNarrow(mobile.matches);
    mobile.addEventListener('change',changed);
    return()=>mobile.removeEventListener('change',changed);
  },[]);
  const expanded=show??((wind&&!narrow)||!!target||playing);
  const waiting=painted!==target;
  const title=timeKind(painted,base);
  const text=painted?forecastDate(painted):'现在';
  const unit=zoneLabel(painted||base);
  const sub=waiting?'读取'+(target?' '+forecastDate(target):'当前天气')+'…':title+' · '+unit;
  const label=painted?offsetText(Math.round((painted-base)/hourMs)):'现在';
  const prev=()=>move(lead-step),next=()=>move(lead+step);
  const play=<button title={playing?'暂停时间变化':'播放天气演变'} className="time-play" aria-label={playing?'暂停时间动画':'播放时间动画'} onClick={toggle}>{playing?<FiPause/>:<FiPlay/>}</button>;
  if(!expanded)return <section className="weather-timeline time-compact" aria-label="天气时间轴">
    {play}<button className="time-reveal" aria-label="展开天气预报时间轴" aria-expanded="false" onClick={()=>setShow(true)}>
      <FiClock/>{failure?'预报暂不可用':waiting?'读取中 · 地图 '+text:painted?title+' · '+text:'天气预报 · 72 小时'}
    </button>
    {!!(target||painted)&&<button aria-label="回到现在" onClick={()=>move(0)}><FiRotateCcw/></button>}
  </section>;
  return <section className={'weather-timeline time-expanded'+(waiting?' time-loading':'')} aria-label="天气时间轴">
    <div className="time-head">
      {play}
      <button aria-label="上一个时次" disabled={lead<=-historyHours} onClick={prev}><FiChevronLeft/></button>
      <div className="time-readout">
        <strong>{painted?text:'当前天气'}{painted!==0&&<b>{label}</b>}</strong>
        {failure?<button className="time-retry" title={failure} onClick={retry}>读取失败 · 重试</button>:
          <small>{waiting?sub:painted?sub:'未来 72 小时 · '+unit}</small>}
      </div>
      <button aria-label="下一个时次" disabled={lead===forecastHours} onClick={next}><FiChevronRight/></button>
      <select value={step} aria-label="预报时间步长" title="每帧时间间隔" onChange={e=>setStep(+e.target.value)}>
        {[1,3,6].map(n=><option value={n} key={n}>{n} 小时</option>)}
      </select>
      <button className="time-now" aria-label="回到现在" disabled={!target&&!painted} onClick={()=>move(0)}><FiRotateCcw/><span>现在</span></button>
      <button aria-label="收起天气预报时间轴" aria-expanded="true" onClick={()=>setShow(false)}><FiChevronDown/></button>
    </div>
    <div className="time-track" style={{'--progress':pos(lead)} as React.CSSProperties}>
      <div aria-hidden="true" className="time-line"/>
      <input type="range" min={-historyHours} max={forecastHours} step={1} value={lead} aria-label="预报时间"
        aria-valuetext={target?forecastDate(target)+' '+zoneLabel(target)+' '+offsetText(lead):'现在'} onChange={e=>move(+e.target.value)}/>
      <div className="time-ticks">
        {ticks.map(n=><button key={n} style={{left:pos(n)}} aria-label={n>0?'未来 '+n+' 小时':n<0?'过去 '+(-n)+' 小时':'定位到现在'}
          className={n===lead?'is-time':''} onClick={()=>move(n)}>{offsetText(n)}</button>)}
      </div>
    </div>
  </section>;
}
