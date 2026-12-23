import React,{useEffect,useState} from 'react';
import {FiArrowLeft,FiChevronRight,FiCrosshair,FiX} from 'react-icons/fi';
import type {PlaceResult} from '../place-search';
import {readPlaces,branchesFor,areaResult,tableName,type Branch,type Directory,type Divisions,type Namespace} from './city-index';

export default function DivisionTree({branch,go,pick,close}:{branch:Branch;go:(p:Branch)=>void;pick:(p:PlaceResult)=>void;close:()=>void}){
  const {code,source}=branch;
  const [index,setIndex]=useState<Directory>(),[data,setData]=useState<Divisions>(),[error,setError]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const province=code.slice(0,2);
  useEffect(()=>{
    let active=true;
    setError(false);setData(undefined);
    void Promise.all([readPlaces<Directory>('divisions/index'),province?readPlaces<Divisions>('divisions/'+province):undefined])
      .then(([i,d])=>{if(active){setIndex(i);setData(d);}}).catch(()=>{if(active)setError(true);});
    return ()=>{active=false;};
  },[province,attempt]);
  const rows=data?.[source];
  const selected=rows?.[code];
  const target=index&&data&&selected?areaResult(data,source,code,index.versions):null;
  const parents=selected?branchesFor(code,rows!):[];
  const keys=code?(selected?Object.keys(rows!).filter(k=>k.startsWith(code)&&k!==code&&branchesFor(k,rows!).at(-1)===code):[])
     :Object.keys(index?.provinces||{}).filter(k=>source==='mca'||!['81','82'].includes(k));
  const label=(k:string)=>rows?.[k]?.[0]||index?.provinces[k]||'';
  const change=(s:Namespace)=>{
    if(s===source)return;
    // A shared code can have different meanings. Switch via the verified crosswalk only.
    const next=selected?.[1]||parents.reverse().map(k=>rows?.[k][1]).find(Boolean)||'';
    go({code:next,source:s});
  };
  const navigate=(code:string)=>go({source,code});
  const areaType=(k:string)=>k.length===2?'省级':k.length===4?'地级':k.length===6?'县级':'乡级';
  return <div className="division-panel" role="region" aria-label="中国区划目录">
    <header>
      <button onClick={()=>code?navigate(parents.at(-1)||''):close()} aria-label={code?'返回上一级':'退出区划目录'}><FiArrowLeft/></button>
      <strong>中国区划目录</strong>
      <button aria-label="关闭区划目录" onClick={close}><FiX/></button>
    </header>
    {index&&<div className="division-editions">{(['nbs','mca'] as const).map(s=><button key={s} aria-pressed={s===source} onClick={()=>change(s)}>{tableName(s,index.versions)}</button>)}</div>}
    {error?<p role="alert">目录暂时无法载入 <button onClick={()=>setAttempt(a=>a+1)}>重试</button></p>:!index||(!!code&&!selected)?<p role="status">正在读取区划…</p>:<>
      {selected&&<div className="division-heading">
        <nav aria-label="区划路径"><button onClick={()=>navigate('')}>全国</button>{parents.map(k=><React.Fragment key={k}><FiChevronRight/><button onClick={()=>navigate(k)}>{label(k)}</button></React.Fragment>)}</nav>
        <section>
          <div><strong>{selected[0]}</strong><small>{areaType(code)} · {code}</small></div>
          {target&&!('directory' in target)&&<button className="division-go" onClick={()=>pick(target)}><FiCrosshair/>定位</button>}
        </section>
        {selected[1]&&<button className="division-pair" onClick={()=>change(source==='nbs'?'mca':'nbs')}>{source==='nbs'?'对应民政代码':'对应统计代码'}　{selected[1]} <FiChevronRight/></button>}
        {target&&'directory' in target&&<small>{keys.length?'可继续查看下级区划':'暂未核实坐标，保留目录记录'}</small>}
      </div>}
      {keys.length>0&&<div className={code?'division-list':'division-list province-list'} key={code+source}>
        {keys.map(k=><button key={k} onClick={()=>navigate(k)}><span>{label(k)}{code&&<small>{k}</small>}</span><FiChevronRight/></button>)}
      </div>}
      <p>{source==='nbs'?'国家统计局公开版 · 含统计汇总项':'民政区划资料 · 仅显示已核对的对应位置'}</p>
    </>}
  </div>;
}
