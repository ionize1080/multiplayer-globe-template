import React from 'react';
import {stationCards} from './station-cards';
import {labelModel} from './assistant-models';
import {FiArrowUpRight,FiGlobe,FiCheck,FiCopy,FiRadio,FiActivity,FiChevronDown} from 'react-icons/fi';
import type {Evidence,SearchStatus} from '@veaix/app-kit/client';
import type {MapTool} from '../map-mcp';
export const toolTitles:Record<MapTool,string>={map_view:'视图',nearby_places:'地名',weather_grid:'天气网格',map_image:'地图裁剪图',point_detail:'点位天气'};
export type Exchange={
  question:string;text:string;used:MapTool[];sources:Evidence[];search?:SearchStatus;model?:string;
  statistics?:string;status?:string;error?:string;location?:string;done?:boolean;time?:string;layer?:string;
};
function spans(text:string,sources:Evidence[]){
  // No HTML injection, embeds or model-provided navigation. Only identified evidence can be opened.
  const grammar=/(\[[^\]\n]{1,64}\]\(https?:\/\/[^)\s]{1,2048}\)|\[\d{1,2}\]|\*\*[^*\n]{1,250}\*\*|‘[^’\n]{1,96}’|\x60[^\x60\n]{1,160}\x60)/g;
  let previous=-1;
  return text.split(grammar).map((part,i)=>{
    if(!(i%2)){if(part.trim())previous=-1;return part;}
    if(!part.startsWith('['))previous=-1;
    if(part.startsWith('**'))return <strong key={i}>{part.slice(2,-2)}</strong>;
    if(part.startsWith('\x60'))return <code key={i}>{part.slice(1,-1)}</code>;
    if(part.startsWith('[')){
      const end=part.indexOf(']'),label=part.slice(1,end);
      let idx=Number(label)-1;
      if(part[end+1]==='('){
        try{const href=new URL(part.slice(end+2,-1)).href;idx=sources.findIndex(s=>s.url===href);}catch{idx=-1;}
      }
      const ref=sources[idx];
      if(ref&&previous===idx)return /^\d+$/.test(label)?null:label;
      previous=ref?idx:-1;
      if(ref)return <React.Fragment key={i}>{!/^\d+$/.test(label)&&label}<a aria-label={'来源 '+(idx+1)+' · '+ref.title} className="ai-cite" href={ref.url} target="_blank" rel="noopener noreferrer" title={ref.title}>{idx+1}</a></React.Fragment>;
      return /^\d+$/.test(label)?'':label;
    }
    return part;
  });
}
function paragraphs(text:string,sources:Evidence[]){
  return text.split('\n').map((line,i)=>{
    if(!line.trim())return null;
    const header=/^#{1,5} /.test(line),item=/^\s*[-*] /.test(line);
    return <div key={i} className={header?'ai-subtitle':item?'ai-bullet':undefined}>{spans(line.replace(/^#{1,5} |^\s*[-*] /,''),sources)}</div>;
  });
}
export function AssistantAnswer({turn,retry}:{turn:Exchange;retry?:()=>void}){
  const [copied,setCopied]=React.useState(false);
  const copy=async()=>{
    try{await navigator.clipboard.writeText([turn.text,...turn.sources.map((s,i)=>(i+1)+'. '+s.title+' '+s.url)].join('\n'));setCopied(true);setTimeout(()=>setCopied(false),1800);}catch{}
  };
  const reason=turn.search==='failed'?'检索暂不可用':turn.search==='limit'?'搜索额度已用完':turn.search==='empty'?'未检索到可核实的资料':'';
  const stations=stationCards(turn.sources);
  const forecasts=turn.sources.flatMap(({url,preview},i)=>{
    if(!preview||!/^https:\/\/ionize\.club\/\?guest=1&place=\d{1,10}&forecast=(?:rain|wind|temperature|humidity|pressure)(?:&at=\d{6}&span=(?:[0-9]|[1-6][0-9]|7[0-2]))?$/.test(url))return [];
    const {heading,primary,caption,detail}=preview;
    const [start,end]=caption.split(' – ');
    return [<a href={url} key={url} target="_blank" rel="noopener noreferrer" title="打开逐小时预报"
        aria-label={heading+' · '+detail+' '+primary+' · '+caption+' 当地时间 · 打开逐小时预报'}>
      <span className="ai-fc-name"><i>{i+1}</i>{heading}<FiArrowUpRight/></span>
      <strong>{primary}</strong>
      <span>{detail}</span>
      <small>{start}{end&&<><br/>至 {end}</>}</small>
    </a>];
  });
  const references=turn.sources.map((s,i)=><a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer">
    <b>{i+1}</b><span>{s.title}<small>{new URL(s.url).hostname}{s.publishedDate?' · '+s.publishedDate:''}</small></span><FiArrowUpRight/>
  </a>);
  return <article className="ai-turn">
    <div className="ai-question">{turn.question}</div>
    {turn.location&&<small className="ai-location">{turn.layer} · {turn.location}{turn.time&&<><br/>图层时间 {turn.time}</>}</small>}
    <div className="ai-attribution">{turn.model?labelModel(turn.model):"VEAIX"}
      {turn.used.map(t=><span key={t}>{toolTitles[t]}</span>)}
      {turn.search==='ok'&&!!turn.sources.length&&<span><FiGlobe/> 已联网 · {turn.sources.length} 条</span>}
      {turn.text&&turn.done&&<button type="button" className="ai-icon" aria-label={copied?'已复制':'复制回答'} title="复制回答和来源" onClick={()=>void copy()}>{copied?<FiCheck/>:<FiCopy/>}</button>}
    </div>
    {reason&&<small className="ai-warning">{reason}，请留意回答的时效性。</small>}
    {turn.status&&!turn.text&&<div className="ai-status" role="status"><i/>{turn.status}</div>}
    <div className="ai-text" aria-busy={!turn.done}>{paragraphs(turn.text,turn.sources)}</div>
    {stations.length>0&&<section className="ai-observed" aria-label="气象站实测">
      <h4><FiRadio aria-hidden/> 气象站实测 <small>当地时间</small></h4>
      {stations.map(s=><div className="ai-station" key={s.site}>
        <div><b>{s.city}</b><strong>{s.speed}</strong><span>{s.direction}</span></div>
        <div className="ai-station-source"><time>{s.time}</time><span>{s.site}</span>
          <div>{s.links.map(link=><a key={link.href} className="ai-cite" href={link.href} title={link.title}
            aria-label={'实测来源 '+link.index+' · '+link.title} target="_blank" rel="noopener noreferrer">{link.index}</a>)}</div>
        </div>
      </div>)}
    </section>}
    {forecasts.length>0&&<section className="ai-forecasts" aria-label="预报对照">
      <div>{forecasts}</div><p>网格预报 · Open-Meteo · 点开查看当地逐时趋势</p>
    </section>}
    {turn.error&&<div className="ai-warning" role="status">{turn.error} {retry&&<button type="button" onClick={retry}>重试</button>}</div>}
    {turn.statistics&&<details className="ai-measurements">
      <summary><FiActivity aria-hidden/>地图采样数据<FiChevronDown aria-hidden/></summary>
      <div className="ai-stats">{turn.statistics}</div>
    </details>}
    {references.length===1?<div className="ai-sources" aria-label="检索来源">{references}</div>:references.length>1&&
      <details className="ai-sources"><summary><FiGlobe/> 查看 {references.length} 条检索来源</summary>{references}</details>}
  </article>;
}
