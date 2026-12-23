import {Hourly} from './hourly';
import React,{useRef,useState,useEffect} from 'react';
import {FiArrowLeft,FiArrowUpRight,FiDroplet,FiMapPin,FiSearch,FiWind,FiX} from 'react-icons/fi';
import {relativeBearing} from '../daylight';
import CityBrief from './city-brief';
import {degreeText,stations,displayHomeWind,type StationFeed,type StationWeather} from '../home-stations';
import {useNearby,type Location} from './nearby';
import type {CurrentConditions} from './use-home-conditions';
import {conditionLabel} from '../weather-code';
import {PlaceSearch,type PlaceSearchState} from './place-search';

const countries=new Intl.DisplayNames('zh-CN',{type:'region'});
type Page=Location|'search';
type Props={shared?:import('../hourly').SharedHours;conditions:CurrentConditions;target:Page;close:()=>void;visit:(p:Location)=>void;feed?:StationFeed};
function NearPin({place,choose}:{place:Location;choose:(p:Location)=>void}){
  const near=useNearby(place);
  return <div className="home-near">
    <p>按直线距离排列，选择城市查看当地时间、日照和城市简介。</p>
    {!near&&<p role="status">正在查找附近城市…</p>}
    {near?.map(({p,km})=><button key={p.id} onClick={()=>choose(p)}>
      <span>{p.name}{p.name!==countries.of(p.country)&&<small>{countries.of(p.country)}</small>}</span>
      <span>{km<.05?'所选位置':relativeBearing(place,p)+' · '+(Math.round(km*10)/10).toLocaleString('zh-CN')+' km'} <FiArrowUpRight/></span>
    </button>)}
  </div>;
}
function LocalWeather({weather,failed,zone,shared}:CurrentConditions&{shared:boolean}){
  if(!weather)return <div className="pin-weather pending" role="status">{failed?'该区域暂无可用预报':'正在读取天气…'}</div>;
  return <Summary weather={weather} zone={zone} shared={shared}/>;
}
function Summary({weather,zone,shared}:{weather:StationWeather;zone?:string;shared:boolean}){
  const time=new Date(weather.time);
  const valid=zone?time.toLocaleTimeString('zh-CN',{timeZone:zone,hourCycle:'h23',hour:'2-digit',minute:'2-digit'})+' 当地':time.toISOString().slice(11,16)+' UTC';
  const label=conditionLabel(weather.weatherCode);
  const stale=weather.stale||Math.abs(Date.now()-time.getTime())>3600000;
  return <section className="pin-weather" aria-label="天气概况">
    <div><strong>{weather.source==='GFS'?'≈':''}{weather.temperature.toFixed(1)}°C</strong>
      {label&&<span className="condition-summary">{label}</span>}
      {weather.humidity!=null&&<span aria-label="湿度"><FiDroplet/>{weather.humidity}%</span>}
      {weather.windSpeed!=null&&<span aria-label="风速"><FiWind/>{displayHomeWind(weather.windSpeed,shared)}</span>}
    </div>
    <small><a href="/data/weather-attribution.html" target="_blank" rel="noreferrer">{weather.source==='GFS'?'GFS '+(weather.step?weather.step+'° ':'')+'区域估算':weather.source} ↗</a> · {shared?'当前 ':''}{valid}{stale?' · 较早数据':''}</small>
    {weather.source==='GFS'&&<small>显示近地面气温。沿海、山地的局地天气可能不同。</small>}
  </section>;
}
function Finder({choose,feed,memory}:{choose:(p:Location)=>void;feed?:StationFeed;memory:React.MutableRefObject<PlaceSearchState|undefined>}){
  return <div className="home-finder">
    <PlaceSearch visitor resume={memory.current} remember={s=>{memory.current=s;}} onPick={p=>choose({id:p.placeId,lat:p.lat,lon:p.lon,name:p.kind==='coordinate'?undefined:p.name})}/>
    <div className="home-suggestions">
      <p>正在观测 <span>城市天气</span></p>
      <div>{stations.slice(0,8).map(p=>{
        const w=feed?.cities[p.id];
        return <button key={p.id} onClick={()=>choose(p)}><span>{p.name}</span>
          {w?<small>{w.source==='GFS'?'≈':''}{w.temperature.toFixed(1)}°</small>:<FiArrowUpRight/>}
        </button>;
      })}</div>
      <p>输入地名或拼音，也可以从区划目录逐级查找。</p>
    </div>
  </div>;
}

export default function HomePlace({target,close,visit,feed,conditions,shared}:Props){
  const memory=useRef<PlaceSearchState>();
  const dialog=useRef<HTMLDialogElement>(null);
  const title=useRef<HTMLHeadingElement>(null);
  const [pages,setPages]=useState<Page[]>([target]);
  const place=pages[pages.length-1];
  const finding=place==='search';
  const citation=!finding&&shared?.id===place.id?shared:undefined;
  useEffect(()=>{
    const box=dialog.current;
    if(!box)return;
    if(!box.open)box.showModal();
    box.scrollTop=0;
    if(finding)box.querySelector('input')?.focus({preventScroll:true});
    else title.current?.focus({preventScroll:true});
  },[place]);
  function choose(p:Location){
    setPages(prev=>[...prev.slice(-24),p]);visit(p);
  }
  function back(){
    const previous=pages[pages.length-2];
    setPages(p=>p.slice(0,-1));
    if(previous!=='search')visit(previous);
  }
  return <dialog className={'home-place'+(finding?' finding':'')} aria-labelledby="pin-title" ref={dialog} onClose={close}
    onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close();}}>
    <section>
      <header>
        {pages.length>1&&<button aria-label="返回上一页" onClick={back}><FiArrowLeft/></button>}
        <div>{!finding&&<small><FiMapPin/>{degreeText(place)}</small>}
          <h2 id="pin-title" tabIndex={-1} ref={title}>{finding?'查找城市':place.name||'附近主要城市'}</h2></div>
        {!finding&&<button aria-label="搜索其他地点" title="搜索其他地点" onClick={()=>{memory.current=undefined;setPages(p=>[...p.slice(-24),'search']);}}><FiSearch/></button>}
        <button aria-label="关闭地点资料" onClick={()=>dialog.current?.close()}><FiX/></button>
      </header>
      {!finding&&<><LocalWeather {...conditions} shared={citation?.metric!==undefined}/><Hourly visitor key={place.id??(place.lat+","+place.lon)} initial={citation?.metric}
        reference={citation?.reference} lat={place.lat} lon={place.lon} zone={conditions.zone||'UTC'}/></>}
      {finding?<Finder choose={choose} feed={feed} memory={memory}/>:place.id?
        <CityBrief key={place.id} id={place.id} lat={place.lat} lon={place.lon} onPick={choose} standalone/>:
        <NearPin place={place} choose={choose}/>}
    </section>
  </dialog>;
}
