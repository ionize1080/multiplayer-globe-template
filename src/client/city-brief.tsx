import React,{useEffect,useMemo,useState} from 'react';
import {FiArrowUp,FiArrowUpRight,FiBookOpen,FiMoon,FiSun} from 'react-icons/fi';
import {cityRoles,type CityPlace} from '../city-visibility';
import {localDay,relativeBearing} from '../daylight';
import {useNearby} from './nearby';
import {readPlaces} from './city-index';
import {cityEditions} from './city-version';

type Note=[text:string,credit:string,url:string];
export type Profile=[label:string,original:string,country:string,parent:string,role:string,rank:number,population:number,
  zone:string,region:string,county:string,code:string,full:string,mca:string,source:string,reference?:string,note?:Note|null,review?:[attested:string,url:string]|null,people?:[scope:string,credit:string,url:string]];
type Props={standalone?:boolean;id:number;lat:number;lon:number;onPick:(p:CityPlace)=>void};

function LocalSun({lat,lon,zone}:{lat:number;lon:number;zone:string}){
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    const update=()=>{if(!document.hidden)setNow(Date.now());};
    const timer=setInterval(update,30000);
    document.addEventListener('visibilitychange',update);
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',update);};
  },[]);
  const day=useMemo(()=>{try{return localDay(now,zone,lat,lon);}catch{return null;}},[now,lat,lon,zone]);
  if(!day)return null;
  const t=day.fraction??.5;
  const x=9+t*222,y=44-145*t*(1-t);
  return <div className={'brief-day'+(day.daylight?'':' night')}>
    <div className="brief-clock"><span>{day.daylight?<FiSun/>:<FiMoon/>} 当地时间　{day.date}</span><strong>{day.time}</strong></div>
    {!day.polar&&<svg viewBox="0 0 240 50" aria-hidden="true">
      <path d="M9 44 Q120 -28.5 231 44Z" fill="currentColor" opacity=".05"/>
      <path d="M9 44 Q120 -28.5 231 44" stroke="currentColor" strokeDasharray="2 4" strokeWidth="1.25" fill="none" opacity=".65"/>
      <path d="M3 44 H237" stroke="currentColor" opacity=".25"/>
      {[9,64.5,120,175.5,231].map(i=><path key={i} d={'M'+i+' 41v6'} stroke="currentColor" opacity=".5"/>)}
      {day.daylight&&<>
        <path d="M9 44 Q120 -28.5 231 44" stroke="currentColor" pathLength={100}
          strokeDasharray={100*t+' 100'} fill="none" strokeWidth="1.4"/>
        <circle cx={x} cy={y} r="9" fill="currentColor" opacity=".16"/><circle cx={x} cy={y} r="4.2" fill="currentColor"/>
      </>}
    </svg>}
    <div className="brief-sun-times">{day.polar?<span>{day.polar==='day'?'极昼':'极夜'}</span>:<>
      <span>日出 {day.sunrise}</span><span>白昼 {Math.floor(day.minutes/60)}h {day.minutes%60}m</span><span>日落 {day.sunset}</span></>}</div>
    <small>{zone} · 日照按平坦地平线估算</small>
  </div>;
}
function facts(profile:Profile){
  const [label,original,country,parent,role,,population,,region,county,code,full,mca,source,reference]=profile;
  const nation=new Intl.DisplayNames('zh-CN',{type:'region'}).of(country)||country;
  const where=[...new Set([nation,...parent.split(' · '),region,county].filter(Boolean))].join(' · ');
  const result=[['所在地',where],['类别',cityRoles[role]||'地名']];
  if(full&&full!==label)result.push(['区划全称',full]);
  if(country!=='CN'&&original&&original!==label)result.push(['原名',original]);
  if(population>0&&(profile[17]||!['town','zone','local','district','region','province'].includes(role))){
    result.push(['参考人口',population>=10000&&(!profile[17]||population%1000===0)?'约 '+(population/10000).toLocaleString('zh-CN',{maximumFractionDigits:1})+' 万人':population.toLocaleString('zh-CN')+' 人']);
  }
  if(code)result.push(['统计 '+cityEditions.nbs,code]);
  if(mca)result.push(['民政 '+cityEditions.mca,mca]);
  if(source==='area')result.push(['参考位置','区内聚合估算（'+reference+' 个样本）']);
  else if(source==='wd'||source.startsWith('seat-'))result.push(['参考位置',source==='wd'?'区域参考点':'驻地附近']);
  return result;
}

function ProfileView({profile,id,lat,lon,onPick}:{profile:Profile}&Props){
  const [name,,country,,,,,zone,,,,,,source,ref,note,review,people]=profile;
  const near=useNearby({id,name,lat,lon});
  const rows=facts(profile);
  const gn=id<1e9?String(id):source.endsWith('gn')?ref:null;
  return <>
    {note&&<div className="brief-note"><p>{note[0]}</p><a href={note[2]} target="_blank" rel="noreferrer">{note[1]} <FiArrowUpRight/></a></div>}
    <dl className="brief-facts">{rows.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{key==='所在地'?value.split(' · ').map((v,i)=><React.Fragment key={i}>{i>0&&' · '}<span>{v}</span></React.Fragment>):value}</dd></div>)}</dl>
    {zone&&<LocalSun lat={lat} lon={lon} zone={zone}/>}
    {near===null?<p className="brief-wait" role="status">正在查找附近城市…</p>:near.length>0&&<div className="brief-near"><h4>附近主要城市 <span>直线距离</span></h4>
      {near.map(({p:place,km})=><button key={place.id} onClick={()=>onPick(place)} title={'前往'+place.name}>
        <span>{place.name}{place.country!==country&&new Intl.DisplayNames('zh-CN',{type:'region'}).of(place.country)!==place.name&&<small> · {new Intl.DisplayNames('zh-CN',{type:'region'}).of(place.country)}</small>}</span>
        <span>{relativeBearing({lat,lon},place)} · {Math.round(km)} km <FiArrowUpRight/></span>
      </button>)}
    </div>}
    <div className="brief-sources">
      {people?<a href={people[2]} target="_blank" rel="noreferrer">人口 · {people[0]} · {people[1]} ↗</a>:
        rows.some(([k])=>k==='参考人口')&&<small>人口为 GeoNames 收录值，各地年份和统计范围不同。</small>}
      {review&&review[1]!==note?.[2]&&<a href={review[1]} target="_blank" rel="noreferrer">{review[0]===name?'中文地名依据':'别名 · '+review[0]} ↗</a>}
      {gn&&<a href={'https://www.geonames.org/'+gn+'/'} target="_blank" rel="noreferrer">GeoNames ↗</a>}
      {ref&&/^Q\d+$/.test(ref)&&<a href={'https://www.wikidata.org/wiki/'+ref} target="_blank" rel="noreferrer">Wikidata ↗</a>}
      <a href="/data/places.html" target="_blank" rel="noreferrer">地名库与来源 ↗</a>
    </div>
  </>;
}

export default function CityBrief(props:Props){
  const [profile,setProfile]=useState<Profile>();
  const [failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let active=true;setFailed(false);setProfile(undefined);
    void readPlaces<Record<number,Profile>>('profiles/'+props.id%512).then(data=>{
      if(!active)return;
      const p=data[props.id];
      if(!p){setFailed(true);return;}
      setProfile(p);
    }).catch(()=>{if(active)setFailed(true);});
    return ()=>{active=false;};
  },[props.id,attempt]);
  return <section className="city-brief" id="city-brief" aria-label="城市简介" tabIndex={-1}>
    <header><h3><FiBookOpen/>城市简介</h3>{!props.standalone&&<button onClick={e=>e.currentTarget.closest('.weather-details')?.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})} aria-label="回到天气详情">天气 <FiArrowUp/></button>}</header>
    {profile?<ProfileView {...props} profile={profile}/>:failed?<p role="status">暂时无法读取简介 <button onClick={()=>setAttempt(a=>a+1)}>重试</button></p>:<p role="status">正在读取地名资料…</p>}
  </section>;
}
