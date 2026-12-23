import {useState,useRef,useEffect} from 'react';
import type {StarCatalog} from '../starlink';
import type {createGlobeThree} from './globe-three';

type Globe=ReturnType<typeof createGlobeThree>;
export function useStarlink(globe:{current:Globe|null},enabled:boolean,density:number){
  const saved=useRef<{limit:number;data:StarCatalog;updated:number}>();
  const [stats,setStats]=useState<Omit<StarCatalog,'tles'>>();
  const [status,setStatus]=useState('');
  const [drawn,setDrawn]=useState(0);
  const target=density<=2200?2200:8000;
  useEffect(()=>{
    if(!enabled)return;
    const ac=new AbortController();
    let timer=0,busy=false,previewPending=!saved.current;
    // An independent, labelled preview keeps the layer interactive on a cold
    // start. It can never overwrite newer elements from the Worker.
    async function preview(){
      if(saved.current)return;
      try{
        const response=await fetch('/data/starlink-preview.json',{credentials:'omit',signal:ac.signal});
        if(!response.ok)return;
        const data=await response.json() as StarCatalog;
        if(!data?.tles?.length||ac.signal.aborted||saved.current)return;
        const age=Date.now()-Date.parse(data.fetchedAt);
        data.stale=age>=7200000;
        if(!Number.isFinite(age)||age>86400000)data.source='sample';
        globe.current?.setStarlinkCatalog(data.tles);
        saved.current={data,limit:0,updated:0};
        setStats({source:data.source,stale:data.stale,count:data.count,fetchedAt:data.fetchedAt});setStatus('');
      }catch{/* The live catalog may still succeed. */}
      finally{
        previewPending=false;
        if(!ac.signal.aborted&&!saved.current&&!busy)setStatus('轨道资料暂不可用，稍后自动重试');
      }
    }
    async function load(){
      if(document.hidden||ac.signal.aborted||busy)return;
      const current=saved.current;
      const interval=current?.data.source==='sample'?60000:current?.data.stale?180000:1800000;
      const remaining=current&&current.limit>=target?interval-(Date.now()-current.updated):0;
      clearTimeout(timer);
      if(remaining>0){timer=window.setTimeout(load,remaining);return;}
      busy=true;
      if(!current)setStatus('正在加载轨道…');
      let next=60000;
      try{
        const res=await fetch('/api/starlink?format=omm&v=2&max='+target,{credentials:'omit',
          signal:AbortSignal.any([ac.signal,AbortSignal.timeout(25000)])});
        if(!res.ok){
          next=Math.max(60000,Math.min(7200000,Number(res.headers.get('Retry-After')||60)*1000));
          throw Error();
        }
        const data=await res.json() as StarCatalog;
        if(!data.tles?.length)throw Error();
        if(ac.signal.aborted)return;
        if(current&&current.data.source!=='sample'&&data.source==='sample')throw Error();
        if(data.source!==current?.data.source||data.fetchedAt!==current?.data.fetchedAt||current?.data.tles.length!==data.tles.length){
          globe.current?.setStarlinkCatalog(data.tles);
        }
        saved.current={data,limit:target,updated:Date.now()};
        setStats({source:data.source,count:data.count,fetchedAt:data.fetchedAt,stale:data.stale});
        setStatus('');
        next=data.source==='sample'?60000:data.stale?180000:1800000;
      }catch{
        if(!previewPending&&!ac.signal.aborted)setStatus(saved.current?.data.source==='sample'?'':current?'轨道更新延迟 · 沿用缓存':'轨道资料暂不可用，稍后自动重试');
      }
      finally{
        busy=false;
        if(!ac.signal.aborted)timer=window.setTimeout(load,next);
      }
    }
    const backup=window.setTimeout(()=>void preview(),1400);
    void load();
    document.addEventListener('visibilitychange',load);
    const count=window.setInterval(()=>{if(!document.hidden)setDrawn(globe.current?.getStarlinkDrawn()||0);},400);
    return ()=>{clearTimeout(backup);clearTimeout(timer);clearInterval(count);ac.abort();document.removeEventListener('visibilitychange',load);};
  },[globe,enabled,target]);
  const expected=Math.min(density,saved.current?.data.tles.length||density);
  const source=stats?.source==='sample'?'历史示例':stats?.stale?'缓存轨道':'轨道推算';
  return {
    title:stats?.fetchedAt?'星链目录 '+stats.count.toLocaleString()+' 颗 · 显示密度 '+density.toLocaleString()+' 颗 · '+stats.source+' · 获取于 '+new Date(stats.fetchedAt).toLocaleString():undefined,
    label:status||(!drawn?'正在推算轨道…':drawn<expected?'正在绘制 · '+drawn.toLocaleString()+' / '+expected.toLocaleString():source+' · '+drawn.toLocaleString()+' 颗 · 共 '+(stats?.count.toLocaleString()||'…')+' 颗')
  };
}
