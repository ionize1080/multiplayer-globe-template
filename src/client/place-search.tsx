import {divisionTerm,lookupCities,cityKey,primeCities,readyCities,type SearchHit,type Branch} from './city-index';
import {FiSearch,FiArrowRight,FiGrid,FiCornerDownRight,FiX,FiArrowUpRight} from 'react-icons/fi';
import React,{useEffect,useRef,useState} from 'react';
import {normalizeQuery,parseCoordinates,naturalPlace,type PlaceResult} from '../place-search';

const DivisionTree=React.lazy(()=>import('./division-tree'));
export type PlaceSearchState={query:string;tree:Branch|null;active:number;results:SearchHit[]};
type SearchProps={onPick:(p:PlaceResult)=>void} & ({visitor?:false;onExpired:()=>void;resume?:never;remember?:never}|{visitor:true;onExpired?:never;resume?:PlaceSearchState;remember?:(state:PlaceSearchState)=>void});
export function PlaceSearch({onPick,onExpired,visitor,resume,remember}:SearchProps){
  const [query,setQuery]=useState(resume?.query||''),[results,setResults]=useState<SearchHit[]>(resume?.results||[]);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[open,setOpen]=useState(!!resume?.results.length&&!resume.tree),[active,setActive]=useState(resume?.active??-1);
  const [localOnly,setLocalOnly]=useState(true),[suggesting,setSuggesting]=useState(false),[tree,setTree]=useState<Branch|null>(resume?.tree||null);
  const cache=useRef(new Map<string,{time:number;results:SearchHit[]}>());
  const controller=useRef<AbortController|null>(null),seq=useRef(0),input=useRef<HTMLInputElement>(null),root=useRef<HTMLDivElement>(null);
  const hintTimer=useRef<ReturnType<typeof setTimeout>>(),composing=useRef(false);
  const runningQuery=useRef('');
  const cancel=()=>{seq.current++;clearTimeout(hintTimer.current);controller.current?.abort();setBusy(false);};
  const close=()=>{cancel();setOpen(false);setActive(-1);setTree(null);setError('');};
  const browse=(b:Branch)=>{cancel();setTree(b);setOpen(false);setActive(-1);};
  const select=(p:SearchHit)=>{
    if('directory' in p){browse(p.directory);return;}
    if(visitor)remember?.({query,tree,active:results.indexOf(p),results});
    close();setQuery(p.name);
    // A selection replaces the typed query (which can be an alias, division
    // code or coordinates). Reopening must never offer the previous query's
    // unrelated hits or geocode again without an explicit search.
    const matches=normalizeQuery(query)===normalizeQuery(p.name)&&!tree;
    setResults([p,...(matches?results.filter(r=>r.id!==p.id):[])]);
    setSuggesting(false);
    input.current?.blur();onPick(p);
  };
  useEffect(()=>{
    // This component is only mounted when the map or guest finder is open.
    if((navigator as Navigator&{connection?:{saveData?:boolean}}).connection?.saveData)return;
    if(typeof requestIdleCallback==='function'){
      const idle=requestIdleCallback(()=>void primeCities(),{timeout:2200});
      return ()=>cancelIdleCallback(idle);
    }
    const timer=setTimeout(()=>void primeCities(),450);
    return ()=>clearTimeout(timer);
  },[]);
  useEffect(()=>()=>{seq.current++;controller.current?.abort();clearTimeout(hintTimer.current);},[]);
  useEffect(()=>{
    const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))close();};
    document.addEventListener('pointerdown',outside);
    return ()=>document.removeEventListener('pointerdown',outside);
  },[]);
  useEffect(()=>{if(open&&active>=0)document.getElementById('place-result-'+active)?.scrollIntoView({block:'nearest'});},[active,open]);

  function reopen(index?:number){
    if(open||tree||busy||composing.current||!query||!results.length)return;
    setActive(index??(suggesting?-1:0));setOpen(true);
  }
  function suggest(text:string){
    close();setResults([]);setQuery(text);setSuggesting(true);setLocalOnly(true);
    const q=normalizeQuery(text),key=cityKey(q);
    if(!key||composing.current||q.length>64)return;
    const code=divisionTerm(q);
    if(!code&&(/^[\d\s.,+\-°′″'"NSEW]+$/i.test(q)||parseCoordinates(q)))return;
    const short=/^[\u3400-\u9fff]/u.test(key)?key.length<=3:key.length<=4;
    if(!code&&key.length<2&&!/^[\u3400-\u9fff]/u.test(key))return;
    const ready=!code?readyCities(q,short):undefined;
    if(ready){
      if(ready.length){setResults(ready.slice(0,7));setOpen(true);}
      return;
    }
    const id=seq.current;
    hintTimer.current=setTimeout(async()=>{
      try{
        const rows=await lookupCities(q,!code&&short);
        if(id!==seq.current||!rows.length)return;
        setResults(rows.slice(0,7));setOpen(true);
      }catch{/* Typing never sends input to an external service. */}
    },short?95:240);
  }
  async function run(){
    const q=normalizeQuery(query);
    if(composing.current||busy&&runningQuery.current===q)return;
    runningQuery.current=q;close();const id=seq.current;
    setSuggesting(false);setOpen(true);setResults([]);setLocalOnly(true);
    const natural=naturalPlace(q);if(natural){setResults([natural]);setActive(0);return;}
    const code=divisionTerm(q),coords=code?null:parseCoordinates(q);
    if(coords){select({...coords,id:'coordinates',name:coords.lat.toFixed(5)+', '+coords.lon.toFixed(5),detail:'WGS84',kind:'coordinate'});return;}
    if(q.length<2&&!/^[\u3400-\u9fff]$/.test(q)){setError('请输入至少两个字符，或输入纬度、经度');return;}
    if(!code&&/\d/.test(q)&&/^[\d\s.,+\-°′″'"NSEW]+$/i.test(q)){
      setError('请检查区划代码或坐标。坐标示例 25.04, 102.71');return;
    }
    setBusy(true);
    let direct:SearchHit[]=[];
    try{direct=await lookupCities(q);}catch{
      if((code||visitor)&&id===seq.current){setError(code?'区划目录暂不可用，请重试':'地名库暂不可用，请重试');setBusy(false);return;}
    }
    if(id!==seq.current)return;
    if(direct.length){
      setResults(direct);setActive(0);
      if(visitor||!/^(washington|华盛顿|華盛頓)$/i.test(q)){setBusy(false);return;}
    }
    if(code){setError('此版本未收录该代码，可从区划目录逐级查找');setBusy(false);return;}
    if(visitor){
      setBusy(false);setError('未找到该地点，试试完整地名、英文名或经纬度');return;
    }
    setLocalOnly(false);
    const saved=cache.current.get(q);
    if(saved&&Date.now()-saved.time<3600000){
      setResults(saved.results);setActive(saved.results.length?0:-1);setBusy(false);return;
    }
    const abort=new AbortController();controller.current=abort;
    try{
      const response=await fetch('/api/globe/search?q='+encodeURIComponent(q),{signal:abort.signal});
      if(response.status===401){onExpired();return;}
      const d=await response.json();
      if(!response.ok)throw Error(response.status===429?'搜索稍快，请稍后再试':d.error||'地点搜索暂不可用');
      if(id!==seq.current)return;
      const rows=[...direct,...(d.results as PlaceResult[]).filter(p=>!direct.some(a=>!('directory' in a)&&p.kind==='city'&&Math.abs(p.lat-a.lat)<.08&&Math.abs(p.lon-a.lon)<.08))];
      cache.current.delete(q);cache.current.set(q,{time:Date.now(),results:rows});
      while(cache.current.size>50)cache.current.delete(cache.current.keys().next().value!);
      setResults(rows);setActive(rows.length?0:-1);
    }catch(e){
      if(!direct.length&&!abort.signal.aborted&&id===seq.current)setError(e instanceof Error?e.message:'搜索失败，请重试');
    }finally{if(id===seq.current)setBusy(false);}
  }
  return <div className="explorer-search" ref={root} onKeyDown={e=>{
    if(e.nativeEvent.isComposing||composing.current)return;
    if(e.key==='Escape'&&(open||tree||query)){e.stopPropagation();e.preventDefault();if(!tree&&!open){setQuery('');setResults([]);}close();input.current?.focus();return;}
    if(!open&&!tree&&query&&results.length&&(e.key==='ArrowDown'||e.key==='ArrowUp')){
      e.preventDefault();reopen(e.key==='ArrowDown'?0:results.length-1);return;
    }
    if(!open||!results.length)return;
    if(e.key==='ArrowDown'){e.preventDefault();setActive(i=>(i+1)%results.length);}
    if(e.key==='ArrowUp'){e.preventDefault();setActive(i=>i<=0?results.length-1:i-1);}
  }}>
    <FiSearch aria-hidden/>
    <form onSubmit={e=>{e.preventDefault();if(composing.current)return;if(open&&active>=0&&results[active])select(results[active]);else void run();}}>
      <input ref={input} autoFocus={visitor} aria-label="搜索全球地点或经纬度" role="combobox" autoComplete="off" spellCheck={false}
        aria-autocomplete="list" aria-expanded={open} aria-controls={open?'place-results':undefined}
        aria-activedescendant={open&&active>=0?'place-result-'+active:undefined}
        placeholder="地名、区划代码或经纬度" maxLength={160} value={query}
        onFocus={e=>{if(!root.current?.contains(e.relatedTarget as Node|null))reopen();}}
        onClick={()=>reopen()}
        onCompositionStart={()=>{composing.current=true;}}
        onCompositionEnd={e=>{composing.current=false;suggest(e.currentTarget.value);}}
        onChange={e=>suggest(e.target.value)}/>
      {query&&<button type="button" aria-label="清空搜索" className="places-clear" onClick={()=>{suggest('');input.current?.focus();}}><FiX/></button>}
      <button type="button" className="places-directory" title="按省、市、县、乡镇浏览" aria-label="浏览中国区划" aria-expanded={!!tree}
        onClick={()=>tree?close():browse({source:'nbs',code:''})}><FiGrid/></button>
      <button type="submit" aria-label="搜索地点"><FiArrowRight aria-hidden/></button>
    </form>
    {tree&&<React.Suspense fallback={<div className="division-panel">正在打开目录…</div>}>
      <DivisionTree branch={tree} go={browse} pick={select} close={close}/>
    </React.Suspense>}
    {open&&<div className="city-search-results">
      <div id="place-results" role="listbox" aria-label="地点搜索结果">{results.map((p,i)=>
        <button id={'place-result-'+i} role="option" aria-selected={active===i} key={p.id} type="button" onClick={()=>select(p)}>
          <span>{p.name}<small>{p.detail}</small></span>
          {'directory' in p?<small>查目录 <FiCornerDownRight/></small>:<FiArrowUpRight aria-hidden/>}
        </button>)}
      </div>
      <p role="status">{busy?'正在搜索全球地点…':error||(!results.length?'没有匹配结果，试试上级地名、英文名或经纬度':suggesting?'↑↓ 选择 · 回车搜索完整名称':'↑↓ 选择 · Enter 确认')}
        <br/>{localOnly?<span>IONIZE 地名库</span>:<><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a> · <a href="https://photon.komoot.io/" target="_blank" rel="noreferrer">Photon</a></>}
      </p>
    </div>}
  </div>;
}
