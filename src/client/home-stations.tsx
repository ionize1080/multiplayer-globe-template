import React,{useEffect,useMemo,useState} from 'react';
import {FiArrowUpRight,FiBookOpen,FiChevronDown,FiChevronLeft,FiChevronRight,FiCloud,FiCloudLightning,FiCloudRain,FiCloudSnow,FiDroplet,FiMapPin,FiMoon,FiSun,FiSunrise,FiSunset,FiWind} from 'react-icons/fi';
import {weatherGlyph,conditionLabel} from '../weather-code';
import {FiHelpCircle,FiAlignLeft,FiThermometer} from 'react-icons/fi';
import type {CurrentConditions} from './use-home-conditions';
import type {Location} from './nearby';
import {degreeText,stations,stationSlot,stationRefreshDelay,type StationFeed,type StationWeather,type CityStation} from '../home-stations';
import {localDay} from '../daylight';

export function useStationFeed(enabled:boolean){
  const [feed,setFeed]=useState<StationFeed>();
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    if(!enabled)return;
    const abort=new AbortController();
    let timer=0,due=0,failures=0,busy=false;
    async function load(){
      if(document.hidden||busy||abort.signal.aborted)return;
      busy=true;
      try{
        const r=await fetch('/api/observatory/weather?v=4&slot='+stationSlot(),{credentials:'omit',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(14000)])});
        if(!r.ok)throw Error();
        const next=await r.json() as StationFeed;
        if(abort.signal.aborted||!next?.cities)return;
        due=Date.now()+stationRefreshDelay(next);failures=0;setFailed(false);setFeed(next);
      }catch{
        if(!abort.signal.aborted){failures++;due=Date.now()+Math.min(300000,4000*2**Math.min(failures,6));setFailed(true);}
      }finally{
        busy=false;
        if(!abort.signal.aborted){
          clearTimeout(timer);
          timer=window.setTimeout(load,Math.max(500,due-Date.now()));
        }
      }
    }
    function visible(){if(!document.hidden&&Date.now()>=due)void load();}
    void load();document.addEventListener('visibilitychange',visible);
    return ()=>{abort.abort();clearTimeout(timer);document.removeEventListener('visibilitychange',visible);};
  },[enabled]);
  return {feed,failed};
}

const icons={storm:FiCloudLightning,snow:FiCloudSnow,rain:FiCloudRain,fog:FiAlignLeft,cloud:FiCloud,moon:FiMoon,sun:FiSun,unknown:FiThermometer};
function WeatherSymbol({reading,night,small}:{reading?:StationWeather;night:boolean;small?:boolean}){
  const kind=weatherGlyph(reading?.weatherCode,night),Icon=reading?icons[kind]:FiHelpCircle;
  const label=conditionLabel(reading?.weatherCode)||(reading?.source==='GFS'?'区域估算':reading?'天气待更新':'暂无读数');
  return small?<Icon className={'sky-'+kind} aria-hidden/>:
    <div className="weather-desc"><Icon className={'sky-'+kind} aria-hidden/>{label}</div>;
}
type WeatherProps={feed?:StationFeed;now:Date;station:CityStation;visit:(city:CityStation)=>void};
export function StationCard({feed,now,station:featured,visit,failed,read,custom,conditions}:{conditions:CurrentConditions;custom?:Location;failed:boolean;read:()=>void}&WeatherProps){
  const station=useMemo(()=>custom?{...custom,id:custom.id||0,name:custom.name||degreeText(custom),zone:conditions.zone||'UTC',country:''}:featured,[featured,custom,conditions.zone]);
  const minute=Math.floor(now.getTime()/60000);
  const solar=useMemo(()=>localDay(minute*60000,station.zone,station.lat,station.lon),[minute,station]);
  const record=custom?conditions.weather:feed?.cities[station.id];
  const prev=stations.indexOf(featured);
  const stamp=record?.time?new Date(record.time):null;
  const valid=stamp&&Number.isFinite(stamp.getTime())?stamp.toLocaleTimeString('zh-CN',{timeZone:station.zone,hourCycle:'h23',hour:'2-digit',minute:'2-digit'}):'';
  const stale=(custom?conditions.failed:failed)||record?.stale||!!(stamp&&Math.abs(+now-+stamp)>60*60000);
  return <section className={'card weather-card station-card'+(solar.daylight?'':' night')} aria-label="城市天气">
    <div className="card-head">
      <label className="station-select"><FiMapPin/>
        <span title={station.name}>{station.name}</span><FiChevronDown/>
        <select aria-label="观测城市" value={station.id} onChange={e=>{const choice=stations.find(item=>item.id===+e.target.value);if(choice)visit(choice);}}>
          {custom&&<option value={station.id}>{station.name}</option>}
          {stations.map(p=><option key={p.id} value={p.id}>{p.name}{p.name!==p.country?'　'+p.country:''}</option>)}
        </select>
      </label>
      <button className="station-about" onClick={read}><FiBookOpen/>{custom&&!custom.id?"附近城市":"城市简介"}</button>
    </div>
    <div className="weather-main" aria-live="polite">
      <div className="weather-temp">{record?(record.source==='GFS'?'≈':'')+record.temperature.toFixed(1):'—'}<span>°C</span></div>
      {record?<WeatherSymbol reading={record} night={!solar.daylight}/>:<span className="station-empty">{(custom?conditions.failed:failed||feed)?'天气待更新':'读取天气…'}</span>}
    </div>
    <div className="stat-grid">
      <div><span className="muted"><FiDroplet/> 湿度</span><strong>{record?.humidity!=null?record.humidity+'%':'—'}</strong></div>
      <div><span className="muted"><FiWind/> 风速</span><strong>{record?.windSpeed!=null?Math.round(record.windSpeed)+' km/h':'—'}</strong></div>
    </div>
    <div className="station-day" title={(station.zone==='UTC'?'UTC':'当地')+'日出与日落，按平坦地平线估算'}>
      <span><FiSunrise/>{solar.sunrise}</span><div><i style={{left:(solar.fraction||0)*100+'%'}} hidden={!solar.daylight}/></div><span>{solar.sunset}<FiSunset/></span>
    </div>
    <div className="station-meta">
      <small>{record?(stale?'缓存 · ':'')+record.source+' · '+valid:(station.zone!=='UTC'?'当地时间 ':'')+solar.time}{station.zone==='UTC'?' UTC':''}</small>
      <div><button aria-label="上一座城市" onClick={()=>visit(stations[(prev+stations.length-1)%stations.length])}><FiChevronLeft/></button>
        <button aria-label="下一座城市" onClick={()=>visit(stations[(prev+1)%stations.length])}><FiChevronRight/></button></div>
    </div>
  </section>;
}

const cityClocks=stations.map(p=>new Intl.DateTimeFormat('zh-CN',{timeZone:p.zone,hourCycle:'h23',hour:'2-digit',minute:'2-digit'}));
const extents=[-10,38];
export const stationPageSize=5;
export function StationList({feed,now,station,visit,start,setStart,unselected}:WeatherProps&{unselected?:boolean;start:number;setStart:(i:number)=>void}){
  const count=stationPageSize;
  const slice=stations.slice(start,start+count);
  const minute=Math.floor(+now/60000);
  const daylight=useMemo(()=>stations.map(s=>localDay(minute*60000,s.zone,s.lat,s.lon).daylight),[minute]);
  return <div className="station-list">
    <div className="station-keys"><span>城市 · 当地时间</span><span>2 米气温　°C</span></div>
    {slice.map((item,i)=>{
      const r=feed?.cities[item.id],lit=daylight[start+i];
      const pos=r?Math.max(0,Math.min(100,(r.temperature-extents[0])*100/(extents[1]-extents[0]))):0;
      const color=r?r.temperature>28?'#ffc184':r.temperature>17?'#b7e8bc':r.temperature>6?'#7ee0d3':'#91bdff':'';
      return <button key={item.id} onClick={()=>visit(item)} aria-pressed={!unselected&&station.id===item.id} title={[item.name,conditionLabel(r?.weatherCode),lit?"白天":"夜间",r?.source==="GFS"?"区域估算":null].filter(Boolean).join(" · ")}
        aria-label={'转到'+item.name+(conditionLabel(r?.weatherCode)?'，'+conditionLabel(r?.weatherCode):'')+(r?'，'+(r.source==='GFS'?'约':'')+r.temperature+' 度':'')}>
        <span className="station-name"><WeatherSymbol small reading={r} night={!lit}/>{item.name}<small>{cityClocks[start+i].format(now)}</small></span>
        <span className="station-track">{r&&<i style={{left:pos+'%',background:color}}/>}</span>
        <span className="station-value" style={{color}}>{r?(r.source==='GFS'?'≈':'')+r.temperature.toFixed(1)+'°':'—'}</span>
      </button>;
    })}
    <div className="station-more">
      <button aria-label="上页城市" onClick={()=>setStart(start?start-count:Math.floor((stations.length-1)/count)*count)}><FiChevronLeft/></button>
      <span>{Math.floor(start/count)+1}　/　{Math.ceil(stations.length/count)}</span>
      <button aria-label="下页城市" onClick={()=>setStart(start+count<stations.length?start+count:0)}><FiChevronRight/></button>
      <a href="/data/weather-attribution.html" rel="noreferrer" target="_blank">数据来源<FiArrowUpRight/></a>
    </div>
  </div>;
}
