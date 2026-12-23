import React,{useRef,useState,useEffect} from 'react';
import type {Viewer} from 'cesium';
import {FiX,FiPlus,FiGlobe,FiImage,FiArrowUp,FiChevronsUp,FiChevronsDown,FiSquare,FiMapPin,FiMaximize,FiChevronRight,FiSliders,FiNavigation,FiMaximize2,FiMinimize2} from 'react-icons/fi';
import {mapMcp,type MapTool,type Providers} from '../map-mcp';
import {askVeaix,type DialogTurn,type WebMode} from '@veaix/app-kit/client';
import {observe,type Layers,type Observation,type Target} from './map-observation';
import {AssistantAnswer,type Exchange} from './assistant-answer';
import {useMapModels,endpoint,ModelPanel,ModelSelection} from './assistant-models';
import {useReplyPosition} from './reply-position';
import {MapPicker} from './assistant-picker';

function timestamp(text?:string){
  const t=Date.parse(text||'');
  return Number.isFinite(t)?new Date(t).toISOString().slice(0,16).replace('T',' ')+' UTC':undefined;
}
export default function MapAssistant({viewer,state,open,onClose,onExpired}:{viewer:React.RefObject<Viewer>;state:Layers;open:boolean;onClose:()=>void;onExpired:()=>void}){
  const current=useRef(state);current.current=state;
  const [picker,setPicker]=useState<'point'|'box'>(),[pinned,pin]=useState<Observation>(),[note,setNote]=useState('');
  const [map,setMap]=useState(true),[image,allowImage]=useState(true),[web,setWeb]=useState<WebMode>('auto'),[options,showOptions]=useState(false);
  const [reading,setReading]=useState(false);
  const drawer=useRef<HTMLElement>(null);
  const [draft,setDraft]=useState(''),[turns,setTurns]=useState<Exchange[]>([]),[busy,setBusy]=useState(false),[saving,setSaving]=useState(false);
  const models=useMapModels(open,onExpired),canImage=models.vision&&image;
  const readingPosition=useReplyPosition(open&&!models.panel,turns.length);
  const input=useRef<HTMLTextAreaElement>(null);
  const controller=useRef<AbortController>(),alive=useRef(true),close=useRef(onClose);close.current=onClose;
  useEffect(()=>{
    alive.current=true;
    return ()=>{alive.current=false;controller.current?.abort();};
  },[]);
  useEffect(()=>{
    if(!open){setReading(false);setPicker(undefined);showOptions(false);controller.current?.abort();return;}
    function escape(e:KeyboardEvent){
      if(e.key!=='Escape'||e.isComposing||e.defaultPrevented)return;
      if(e.target instanceof Element&&e.target.closest('.cesium-credit-lightbox'))return;
      e.preventDefault();e.stopImmediatePropagation();
      if(models.panel)models.show(false);
      else if(picker){controller.current?.abort();setPicker(undefined);}
      else if(options)showOptions(false);
      else if(reading)setReading(false);
      else close.current();
    }
    window.addEventListener('keydown',escape,true);
    if(!models.panel&&!picker&&!reading&&window.matchMedia('(pointer:fine)').matches)input.current?.focus({preventScroll:true});
    return ()=>window.removeEventListener('keydown',escape,true);
  },[open,picker,options,models.panel,reading]);
  // Reading overlays the current map, preserving the sampled camera and the
  // original selection. Return pointer and keyboard access during a pick.
  useEffect(()=>{
    const mapPane=drawer.current?.closest('.explorer')?.querySelector<HTMLElement>('.explorer-map');
    if(!mapPane||!open||picker)return;
    const mobile=window.matchMedia('(max-width:900px)'),short=window.matchMedia('(max-height:540px)');
    const prior=mapPane.inert;
    const apply=()=>{
      mapPane.inert=prior||(mobile.matches&&(reading||short.matches));
      if(!mobile.matches&&reading)setReading(false);
    };
    apply();
    mobile.addEventListener('change',apply);short.addEventListener('change',apply);
    return ()=>{mobile.removeEventListener('change',apply);short.removeEventListener('change',apply);mapPane.inert=prior;};
  },[open,picker,reading,models.panel]);
  async function choose(target:Target){
    if(!viewer.current||saving||busy)return;
    const abort=new AbortController();controller.current=abort;setSaving(true);
    try{
      const snap=await observe(viewer.current,current.current,target,canImage,abort.signal);
      if(!alive.current||abort.signal.aborted)return;
      pin(snap);setNote(canImage&&!snap.image?'本次截取失败，仍可使用坐标和网格。':'');setPicker(undefined);
    }catch(e){if(alive.current&&!abort.signal.aborted){setPicker(undefined);setNote((e as Error).message);}}
    finally{if(alive.current)setSaving(false);if(controller.current===abort)controller.current=undefined;}
  }
  const reset=()=>{pin(undefined);setNote('');};
  const send=async(raw:string)=>{
    const question=raw.trim();
    if(!question||busy||saving||controller.current)return;
    if(/\b(?:sk-(?:sp-|ant-)?[a-z0-9._-]{15,}|Bearer\s+\S{15,})/i.test(question)){
      setNote('疑似包含密钥，本次未发送。请在 BYOK 中连接个人模型。');return;
    }
    let choice:ReturnType<typeof models.choice>;
    try{choice=models.choice();}catch(e){setNote((e as Error).message);return;}
    const abort=new AbortController(),signal=abort.signal;
    controller.current=abort;
    const timer=setTimeout(()=>abort.abort('timeout'),150000);
    const history:DialogTurn[]=turns.slice(models.historyStart).filter(t=>t.text&&t.done&&!t.error).slice(-4).flatMap(t=>[
      {role:'user' as const,content:t.question},{role:'assistant' as const,content:t.text}]);
    setNote('');setDraft('');setBusy(true);showOptions(false);readingPosition.begin();
    const model=models.session?.model||(models.active==='workers-qwen'?'@cf/qwen/qwen3.8-27b':'claude-opus-5-5');
    let turn:Exchange={question,model,text:'',used:[],status:'正在准备',sources:[]};
    if(turns.length>=30)models.setHistoryStart(n=>Math.max(0,n-1));
    setTurns(ts=>[...ts.slice(-29),turn]);
    let id=0;
    const flush=()=>{id=0;if(alive.current){const next=turn;setTurns(ts=>[...ts.slice(0,-1),next]);}};
    function update(change:Partial<Exchange>){turn={...turn,...change};if(!id)id=requestAnimationFrame(flush);}
    const providers:Providers={};
    let captured:Observation|undefined;
    let weather:Awaited<ReturnType<Observation['readWeather']>>;
    function frame(){if(!captured)throw Error('请稍后重试');return captured;}
    if(map){
      providers.map_view=()=>frame().getView();
      providers.nearby_places=()=>frame().getPlaces();
      if(pinned?pinned.hasGrid:current.current.grid.length||current.current.windFrame||current.current.wind)
        providers.weather_grid=async()=>weather=await frame().readWeather(question,signal,onExpired);
      if(pinned?.kind==='point')providers.point_detail=()=>frame().getPoint(signal);
      if(canImage&&(!pinned||pinned.image))providers.map_image=()=>frame().image?.split(',')[1];
    }
    const mcp=mapMcp(providers);
    try{
      const available=await mcp.connect();
      await askVeaix({endpoint,choice,question,history,web,signal,expired:onExpired,
        capabilities:{available,map,image:map&&canImage,target:pinned?.kind||'view'},
        runTools:async calls=>{
          if(!map||!viewer.current)throw Error('已关闭地图访问。');
          signal.throwIfAborted();
          const shouldCapture=!!providers.map_image&&Array.isArray(calls)&&calls.some(c=>c.id==='map_image');
          captured=pinned||await observe(viewer.current,current.current,{kind:'view'},shouldCapture,signal);
          const used:MapTool[]=[];
          update({location:captured.caption,layer:captured.description,time:timestamp(captured.time)});
          const results=await mcp.call(calls,t=>{used.push(t);update({status:'正在读取地图',used:[...used]});});
          const completed=results.filter(x=>x&&'result' in x&&'content' in x.result&&!('isError' in x.result)).map(x=>x!.id as MapTool);
          const grid=completed.includes('weather_grid')?weather:undefined;
          const stats=grid?.stats,center=grid?.centerSample;
          const range=stats?.pressureRangeHpa;
          const statistics=stats?[
            center?(captured.kind==='point'?'选点':'中心')+' · '+center.windSpeedMps+' m/s · '+
              (center.windFromDeg==null?'静风':'来向 '+center.windFromZh+' '+center.windFromDeg+'°'):'',
            center?.flowToDeg!=null?'流线吹向 '+center.flowToZh+' '+center.flowToDeg+'°':'',
            stats.windModel?'10 米风 · '+stats.windModel:'',
            (stats.resolution.length?'GFS '+stats.resolution.join('° / ')+'° · ':'')+stats.samples+' 个采样点',
            range?'海平面气压 '+(range[0]===range[1]?range[0]:range.join('–'))+' hPa':'',
            stats.peakSampleMps!=null&&(!center||stats.samples>1)?(stats.samples===1?'10 m 风速 ':'采样最高风速 ')+stats.peakSampleMps+' m/s':''].filter(Boolean).join('\n'):undefined;
          update({used:completed,statistics});
          if(used.includes('map_image')&&!completed.includes('map_image'))setNote('没有取得画面，已明确告知助手。');
          return results;
        },
        callbacks:{onStatus:status=>update({status}),onStart:(search,model)=>update({search,model,status:'正在生成回答'}),
          onSources:sources=>update({sources}),onDelta:part=>update({text:turn.text+part,status:''})}});
    }catch(e){
      update({error:signal.aborted?(signal.reason==='timeout'?'本次分析超时，请重试。':'已停止。'):
        (e as Error).name==='TypeError'?'连接中断，请检查网络并重试。':(e as Error).message});
    }finally{
      mcp.close();clearTimeout(timer);
      cancelAnimationFrame(id);turn={...turn,done:true,status:''};flush();
      if(alive.current)setBusy(false);
      if(controller.current===abort)controller.current=undefined;
    }
  };
  const disabled=busy||saving;
  const ideas=map?(state.wind?['这是什么天气系统？请联网核实','风向和气压分布说明了什么？','附近哪些地方可能受影响？']:
    ['这里有什么地理特征？','这片区域现在的天气怎么样？','图中有哪些值得关注的细节？']):['为什么台风眼里风反而小？','怎样读懂一张等压线图？'];
  if(!open)return null;
  const drawerClass='ai-drawer'+(reading?' ai-reading':'');
  if(models.panel)return <aside ref={drawer} className={drawerClass} aria-label="AI 地图助手"><ModelPanel models={models} count={turns.length} expired={onExpired}/></aside>;
  return <>{picker&&viewer.current&&<MapPicker kind={picker} viewer={viewer.current} choose={t=>void choose(t)} cancel={()=>{controller.current?.abort();setPicker(undefined);}}/>}
    <aside ref={drawer} className={drawerClass+(picker?' ai-is-picking':'')} aria-label="AI 地图助手" aria-hidden={!!picker}>
      <header className="ai-head">
        <div className="ai-rose" aria-hidden="true"><FiNavigation/></div>
        <div><h2>地图助手</h2><small role="status">{busy?'切换模型对下一问生效':models.state==='retrying'?'正在重连云端模型…':models.state==='loading'&&!models.vault.length?'正在读取云端模型…':
          'VEAIX　/　'+(models.session?models.session.version?'个人云端':'仅本页':'站点模型')}</small></div>
        <button className="ai-icon ai-expand" type="button" aria-expanded={reading} aria-controls="assistant-log"
          aria-label={reading?'返回分屏':'展开阅读'} title={reading?'返回分屏':'展开阅读'}
          onClick={()=>setReading(value=>!value)}>{reading?<FiMinimize2/>:<FiMaximize2/>}</button>
        <button className="ai-icon" title="新对话" aria-label="新对话" disabled={disabled} onClick={()=>{models.setHistoryStart(0);setTurns([]);setDraft('');reset();input.current?.focus();}}><FiPlus/></button>
        <button className="ai-icon" title="收起助手" aria-label="收起 AI 助手" onClick={onClose}><FiX/></button>
      </header>
      <ModelSelection models={models} count={turns.length} disabled={saving} busy={busy}/>
      <div className="ai-target">
        {map&&<div className="ai-scope">
          <button disabled={disabled} aria-pressed={!pinned} onClick={reset}><FiGlobe/>当前视图</button>
          <button disabled={disabled} aria-pressed={pinned?.kind==='point'} onClick={()=>{setPicker('point');showOptions(false);}}><FiMapPin/>点选</button>
          <button disabled={disabled} aria-pressed={pinned?.kind==='box'} onClick={()=>{setPicker('box');showOptions(false);}}><FiMaximize/>框选</button>
        </div>}
        {pinned&&map&&<div className="ai-preview">
          {canImage&&pinned.image?<button type="button" className="ai-download" title="保存该选区的裁剪图" onClick={()=>{
            const link=document.createElement('a');link.href=pinned.image!;link.download='ionize-map.jpg';link.click();
          }}><img src={pinned.image} alt="已固定的地图选区"/></button>:<FiMapPin/>}
          <div><strong>{pinned.caption}</strong><span>已固定 · {pinned.description}</span><small>{timestamp(pinned.time||pinned.capturedUTC)}</small></div>
          <button className="ai-icon" aria-label="清除选区" disabled={disabled} onClick={reset}><FiX/></button>
        </div>}
        {!pinned&&<div className="ai-live">{map?<><i/>跟随地图　{state.description}</>:<>本次只使用文字对话</>}</div>}
        {map&&!models.vision&&<small className="ai-text-only">此模型仅读取地名、坐标和图层数据。</small>}
        {note&&<div className="ai-warning" role="status">{note}</div>}
      </div>
      <div id="assistant-log" className="ai-scroll" aria-label="地图对话" role="region" tabIndex={0} ref={readingPosition.content}>
        {!turns.length?<div className="ai-intro">
          <h3>{pinned?'想了解这个选区的什么？':map?'从地图上的一个问题开始':'有什么想问的？'}</h3>
          <p>{pinned?'可以继续追问这张选区。点击“当前视图”后，助手会跟随地图。':map?'直接问眼前的地图，或框出想辨认的现象。需要时才会读取地图与图层数据。':'已关闭地图访问。随时可以在权限中开启。'}</p>
          {ideas.map(q=><button disabled={disabled} key={q} onClick={()=>{setDraft(q);input.current?.focus();}}>{q}<FiChevronRight/></button>)}
        </div>:turns.map((turn,i)=><AssistantAnswer key={i} turn={turn} retry={i===turns.length-1&&!busy?()=>void send(turn.question):undefined}/>)}
      </div>
      <form className="ai-compose" onSubmit={e=>{e.preventDefault();void send(draft);}}>
        {options&&<div className="ai-settings">
          <label><input type="checkbox" checked={map} disabled={disabled} onChange={e=>{setMap(e.target.checked);reset();}}/> 按需读取选区和图层数据</label>
          <label><input type="checkbox" checked={canImage&&map} disabled={!map||!models.vision||disabled} onChange={e=>{allowImage(e.target.checked);}}/> 允许读取地图裁剪图</label>
          <p>提问后由 VEAIX 按需调用。读图仅限地图画布，不含浏览器、对话或详情侧栏。联网时仅向搜索服务提交关键词和大致区域。新对话清空本页上下文。</p><p><strong>多源核验</strong> 可对照不同网站和官方公报，每次最多提供 12 条去重来源。实际数量取决于可核实的资料。</p>
        </div>}
        <div className="ai-input">
          <textarea ref={input} aria-label="询问地图助手" value={draft} maxLength={2400} rows={2} placeholder={pinned?'询问这个选区…':'输入问题…'} onChange={e=>setDraft(e.target.value)}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&window.matchMedia('(pointer:fine)').matches){e.preventDefault();void send(draft);}}}/>
          <div className="ai-actions">
            <label title="自动联网按需补搜，多源核验最多提供 12 条来源"><FiGlobe/><select aria-label="联网搜索" disabled={disabled} value={web} onChange={e=>setWeb(e.target.value as WebMode)}>
              <option value="auto">自动联网</option><option value="on">始终联网</option><option value="wide">多源核验</option><option value="off">不联网</option>
            </select></label>
            <button type="button" className="ai-perms" disabled={disabled} onClick={()=>showOptions(!options)} aria-expanded={options} aria-label="地图访问权限"><FiSliders/>{map&&canImage?<><FiImage/>按需</>:map?'数据':'纯文字'}</button>
            {readingPosition.label&&<button className="ai-icon ai-jump" type="button" aria-controls="assistant-log"
              aria-label={readingPosition.label} title={readingPosition.label} onClick={readingPosition.navigate}>
              {readingPosition.up?<FiChevronsUp/>:<FiChevronsDown/>}
            </button>}
            {busy?<button type="button" className="ai-send" title="停止回答" aria-label="停止回答" onClick={()=>controller.current?.abort()}><FiSquare/></button>:
             <button type="submit" className="ai-send" disabled={!draft.trim()||saving||!!models.stale} aria-label="发送问题"><FiArrowUp/></button>}
          </div>
        </div>
        <small className="ai-foot">AI 解读仅供参考，预警请以当地气象部门为准</small>
      </form>
    </aside></>;
}
