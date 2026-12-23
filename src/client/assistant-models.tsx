import React,{useEffect,useRef,useState} from 'react';
import {FiArrowLeft,FiCloud,FiCheck,FiFileText,FiImage,FiKey,FiRefreshCw,FiShield,FiX} from 'react-icons/fi';
import {deleteCloudModels,listCloudModels,updateCloudModels,type CloudModel,discoverVeaix,type PersonalProvider} from '@veaix/app-kit/client';

import {CloudDirectoryReader,isCurrent,submittedModel,type DirectoryState,type Session,type SiteRoute} from './assistant-directory';

export const providers={
  'qwen-plan':['千问 · Token Plan','token-plan.maas.qianwenaiapi.com'],
  'qwen-cn':['千问 · 北京按量','cn-beijing.maas.qianwenaiapi.com'],
  'qwen-sg':['千问 · 新加坡按量','dashscope-intl.aliyuncs.com'],
  'deepseek':['DeepSeek','api.deepseek.com'],
  'openai':['OpenAI','api.openai.com'],
  'anthropic':['Anthropic','api.anthropic.com']
} satisfies Record<PersonalProvider,[string,string]>;
export const endpoint='/api/globe/assistant';
export const labelModel=(id:string)=>id==='@cf/qwen/qwen3.8-27b'?'Qwen 3.8 · CF':id==='claude-opus-5-5'?'Opus 5.5':id;
export function useMapModels(open:boolean,expired:()=>void){
  const [panel,show]=useState(false),[site,setSite]=useState<SiteRoute>('site');
  const [session,setSession]=useState<Session>(),[historyStart,setHistoryStart]=useState(0);
  const secret=useRef(''),expiry=useRef(expired);expiry.current=expired;
  const [vault,setVault]=useState<CloudModel[]>([]),[state,setState]=useState<DirectoryState>('idle');
  const [reader]=useState(()=>new CloudDirectoryReader());
  const [revision,reload]=useState(0);
  function clear(){secret.current='';setSession(undefined);}
  useEffect(()=>{
    const leave=()=>{reader.cancel();clear();show(false);setVault([]);setState('idle');};
    const restore=(e:PageTransitionEvent)=>{if(e.persisted)reload(v=>v+1);};
    window.addEventListener('pagehide',leave);
    window.addEventListener('pageshow',restore);
    return ()=>{reader.cancel();secret.current='';window.removeEventListener('pagehide',leave);window.removeEventListener('pageshow',restore);};
  },[reader]);
  useEffect(()=>{
    if(!open){show(false);return;}
    void reader.load(signal=>listCloudModels({endpoint,signal,expired:()=>expiry.current()}),(status,rows)=>{
      if(rows)setVault(rows);
      setState(status);
    });
    return ()=>reader.cancel();
  },[open,revision,reader]);
  useEffect(()=>{
    if(!open||state!=='unavailable')return;
    const recover=()=>{if(!document.hidden&&navigator.onLine)reload(v=>v+1);};
    window.addEventListener('online',recover);
    document.addEventListener('visibilitychange',recover);
    return ()=>{window.removeEventListener('online',recover);document.removeEventListener('visibilitychange',recover);};
  },[open,state]);
  const connect=(s:Session,key:string,start:number)=>{
    secret.current=s.version?'':key;setSession(s);setHistoryStart(start);
  };
  const select=(value:string,count:number)=>{
    if(value==='connect'){show(true);return;}
    if(value==='site'||value==='workers-qwen'){
      if(session||site!==value){clear();setHistoryStart(count);}
      setSite(value);
      return;
    }
    if(value.startsWith('page:')&&session&&!session.version){
      const model=value.slice(5);
      if(session.directory.models.some(m=>m.id===model))setSession({...session,model});
      return;
    }
    for(const record of vault){
      const row=record.directory.models.find(m=>'cloud:'+record.provider+':'+m.id===value);
      if(row){connect({...record,model:row.id},'',session?.version===record.version?historyStart:count);return;}
    }
  };
  const choice=()=>submittedModel(site,session,vault,secret.current);
  const vision=!session||session.directory.models.some(m=>m.id===session.model&&m.vision);
  const active=session?(session.version?'cloud:'+session.provider+':':'page:')+session.model:site;
  const stale=!isCurrent(session,vault);
  return {panel,show,connect,select,choice,vision,session,active,stale,historyStart,setHistoryStart,vault,state,
    retry:()=>reload(n=>n+1),
    save:(entry:CloudModel)=>{
      reader.cancel();setState('ready');
      setVault(old=>[entry,...old.filter(r=>r.provider!==entry.provider)]);
    },
    forget:(item:CloudModel,count:number)=>{
      reader.cancel();setState('ready');
      if(session?.version===item.version){clear();setHistoryStart(count);}
      setVault(old=>old.filter(r=>r.version!==item.version));
    },
    getKey:()=>secret.current,disconnect:(count:number)=>{clear();setHistoryStart(count);}};
}
type Models=ReturnType<typeof useMapModels>;
export function ModelSelection({models:m,disabled,count,busy}:{models:Models;disabled:boolean;count:number;busy:boolean}){
  const group=(r:Pick<Session,'directory'|'version'|'provider'>)=><optgroup key={r.version||'local'}
    label={providers[r.provider][0]+(r.version?' · 我的云端':' · 仅本页')}>{r.directory.models.map(row=>
    <option key={row.id} value={(r.version?'cloud:'+r.provider+':':'page:')+row.id}>{row.id}{row.vision?'　图文':'　文字'}</option>)}</optgroup>;
  return <><div className="ai-model-row">
    <select aria-label="助手模型" value={m.stale?'stale':m.active} disabled={disabled} onChange={e=>m.select(e.target.value,count)}
      title={m.session?providers[m.session.provider][0]+' · '+m.session.model:'站点模型'}>
      {m.stale&&<option disabled value="stale">连接有变，请重新选择</option>}
      <optgroup label="站点模型">
        <option value="site">Opus 5.5</option><option value="workers-qwen">Qwen 3.8 · CF</option>
      </optgroup>
      {m.session&&!m.session.version&&group(m.session)}
      {m.vault.map(group)}
      {m.state==='loading'&&<option value="loading" disabled>正在读取云端模型…</option>}
      {m.state==='retrying'&&<option value="retrying" disabled>正在重连…</option>}
      <option value="connect" disabled={busy}>{m.session||m.vault.length?'管理个人密钥…':'连接个人密钥…'}</option>
    </select>
    <button type="button" className="ai-byok" disabled={disabled||busy} aria-label="管理个人密钥" aria-pressed={!!m.session}
      onClick={()=>m.show(true)} title={m.session?'个人密钥已连接':'连接自己的 API Key'}><FiKey/>BYOK{m.vault.length>0&&<FiCloud/>}</button>
  </div>
  {m.state==='unavailable'?<div role="status" className="ai-directory-info">
    <span>{m.vault.length?'暂时无法更新云端模型':'云端列表加载失败，可用站点模型'}</span>
    <button type="button" onClick={m.retry} aria-label="重新读取云端模型"><FiRefreshCw/>重试</button>
  </div>:m.stale?<div className="ai-directory-info" role="status">个人连接已更新，请重新选择模型。</div>:null}
  </>;
}
export function ModelPanel({models:m,count,expired}:{models:Models;count:number;expired:()=>void}){
  const [provider,setProvider]=useState<PersonalProvider>(m.session?.provider??m.vault[0]?.provider??'qwen-plan');
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[notice,setNotice]=useState('');
  const [imported,setImported]=useState(false),[consent,setConsent]=useState(false),[persist,setPersist]=useState(false);
  const [replace,setReplace]=useState(false),[remove,setRemove]=useState(false);
  const field=useRef<HTMLInputElement>(null),file=useRef<HTMLInputElement>(null),controller=useRef<AbortController>();
  const local=useRef(''),generation=useRef(0),body=useRef<HTMLDivElement>(null);
  const cloud=m.vault.find(s=>s.provider===provider),connected=m.session?.provider===provider?m.session:undefined;
  const page=connected&&!connected.version?connected:undefined;
  const close=()=>{controller.current?.abort();if(field.current)field.current.value='';local.current='';m.show(false);};
  useEffect(()=>{
    const input=field.current;
    return ()=>{controller.current?.abort();local.current='';generation.current++;if(input)input.value='';};
  },[]);
  function resetField(){
    if(field.current)field.current.value='';
    generation.current++;local.current='';setImported(false);setPersist(false);setConsent(false);setReplace(false);setRemove(false);
  }
  const update=(p:PersonalProvider)=>{resetField();setProvider(p);setMessage('');setNotice('');};
  async function loadFile(files:File[]){
    if(!files.length||!field.current)return;
    const stamp=++generation.current;
    const input=field.current;input.value='';local.current='';setImported(false);setMessage('');setNotice('');
    try{
      if(files.length>2||files.some(f=>!f.size||f.size>12000))throw Error();
      const text=(await Promise.all(files.map(f=>f.text()))).join('\n').trim();
      if(!input.isConnected||generation.current!==stamp)return;
      const urls=text.match(/https?:\/\/\S+/ig)||[];
      if(urls.length>1||urls.length===1&&new URL(urls[0]).origin!=='https://'+providers[provider][1]){
        setMessage('地址与所选服务商不匹配，请核对后重新导入。');return;
      }
      const keys=text.split(/\s+/).filter(s=>/^[\x21-\x7e]{12,4096}$/.test(s)&&!s.startsWith('http')&&
        (provider!=='qwen-plan'||s.startsWith('sk-sp-')));
      if(keys.length!==1)throw Error();
      // Do not mirror imported credentials in the DOM, React state or file input.
      local.current=keys[0];setImported(true);
    }catch{if(generation.current===stamp)setMessage('请选择只含一条 API Key 的小型文本文件。仅地址文件无法连接。');}
  }
  async function act(action:'connect'|'refresh'|'delete'){
    if(busy)return;
    const supplied=local.current||field.current?.value.trim()||'';
    const key=supplied||page&&m.getKey();
    const saving=persist&&action==='connect';
    if(action==='connect'){
      if(!key||!/^[\x21-\x7e]{12,4096}$/.test(key)){setMessage('请输入有效的 API Key，不要包含空格或换行。');return;}
      if(key.startsWith('sk-sp-')!==(provider==='qwen-plan')){setMessage('千问 Token Plan 需要套餐专属密钥，请核对服务商。');return;}
      if(saving&&cloud&&!replace){setMessage('此服务商已存在连接，请先选择更换。');return;}
    }
    const abort=new AbortController();controller.current=abort;setMessage('');setNotice('');setBusy(true);
    const auth={endpoint,signal:AbortSignal.any([abort.signal,AbortSignal.timeout(32000)]),expired};
    try{
      if(action==='delete'&&cloud&&remove){
        await deleteCloudModels(auth,cloud);
        if(!abort.signal.aborted){m.forget(cloud,count);setNotice('已从此账户移除该密钥。');resetField();}
        return;
      }
      const saved=action==='refresh'&&cloud?
        await updateCloudModels(auth,{phase:'refresh',provider,saved:cloud.version}):
        saving?await updateCloudModels(auth,{phase:'save',provider,saved:cloud?.version,key:key!}):undefined;
      if(abort.signal.aborted)return;
      const directory=saved?.directory??await discoverVeaix({...auth,provider,key:key!});
      if(abort.signal.aborted)return;
      if(!directory.models.length){setMessage('已读取目录，未找到支持文字问答的模型。');return;}
      if(saved)m.save(saved);
      const model=directory.models.find(r=>r.id===connected?.model)?.id||directory.models[0].id;
      if(action!=='refresh'||cloud&&connected?.version===cloud.version)
        m.connect({provider,directory,model,version:saved?.version},saved?'':key!,
          !supplied&&connected?m.historyStart:consent?0:count);
      resetField();
      setNotice(saving?'已验证并加密保存到我的账户。':saved?'云端模型目录已更新。':'已连接，仅在本页使用。');
      if(body.current)body.current.scrollTop=0;
    }catch(e){if(!abort.signal.aborted)setMessage(e instanceof Error&&e.name==='Error'?e.message:'连接失败或超时，请检查网络后重试。');}
    finally{if(!abort.signal.aborted)setBusy(false);controller.current=undefined;}
  }
  const list=(record:CloudModel|Session)=><div className="ai-personal-list" key={record.version||'page'}>
    <strong><FiCheck/> {record.directory.models.length} 个对话模型 · {record.directory.models.filter(m=>m.vision).length} 个支持图片</strong>
    <p>目录共 {record.directory.total} 项，已过滤非对话模型。{record.directory.more?'仅列出前 300 个。':''}选择一个模型开始对话。</p>
    {record.directory.models.map(row=><button type="button" key={row.id} className="ai-model-item" disabled={busy}
      aria-pressed={connected?.version===record.version&&row.id===connected?.model}
      onClick={()=>{m.select((record.version?'cloud:'+record.provider+':':'page:')+row.id,count);close();}}>
      <span>{row.id}</span><small>{row.vision?<><FiImage/> 图文</>:'文字'}</small>
    </button>)}
  </div>;
  return <section className="ai-model-panel" aria-label="个人模型连接">
    <header><button className="ai-icon" onClick={close} aria-label="返回对话"><FiArrowLeft/></button>
      <h2>个人模型</h2><small>BYOK</small><button className="ai-icon" onClick={close} aria-label="关闭个人模型"><FiX/></button>
    </header>
    <div className="ai-model-body" ref={body}>
      <label>服务商<select value={provider} aria-label="密钥服务商" disabled={busy}
        onChange={e=>update(e.target.value as PersonalProvider)}>
        {Object.entries(providers).map(([id,[name]])=><option value={id} key={id}>{name}{m.vault.some(c=>c.provider===id)?' · 已保存':''}</option>)}
      </select></label>
      <div className="ai-model-host">{providers[provider][1]}</div>
      {(m.state==='loading'||m.state==='retrying')&&<small role="status">正在读取账户中的连接…</small>}
      {m.state==='unavailable'&&<div role="alert" className="ai-warning">云端连接暂不可用，可仅在本页使用。 <button onClick={m.retry}>重试</button></div>}
      {notice&&<div role="status" className="ai-success"><FiCheck/>{notice}</div>}
      {cloud&&<section className="ai-cloud">
        <strong><FiCloud/>已加密保存到我的账户</strong>
        <p>模型目录更新于 {new Date(cloud.updated).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'})}</p>
        <div className="ai-key-actions">
          <button type="button" disabled={busy} onClick={()=>void act('refresh')}><FiRefreshCw/>刷新模型列表</button>
          <button type="button" disabled={busy} onClick={()=>{resetField();setReplace(!replace);setPersist(!replace);setMessage('');setNotice('');}}>{replace?'取消更换':'更换密钥'}</button>
          <button className="ai-delete" type="button" disabled={busy} onClick={()=>{setRemove(!remove);setMessage('');setNotice('');}}>{remove?'取消删除':'删除云端密钥'}</button>
        </div>
        {remove&&<div className="ai-delete-note">
          <p>将从此账户移除 {providers[provider][0]} 的密钥，所有设备将无法再用此连接。原密钥在服务商处仍有效。</p>
          <button className="ai-delete" disabled={busy} onClick={()=>void act('delete')}>确认删除云端密钥</button>
        </div>}
      </section>}
      {(!cloud||replace)&&<form onSubmit={e=>{e.preventDefault();void act('connect');}} autoComplete="off">
        <div className="ai-key-field">
          <label htmlFor="personal-model-key">{cloud?'新的 API Key':'API Key'}</label>
          <button type="button" disabled={busy} onClick={()=>file.current?.click()}><FiFileText/>从文件导入</button>
        </div>
        <input type="file" accept=".txt,text/plain" ref={file} hidden multiple onChange={e=>{void loadFile(Array.from(e.target.files||[]));e.target.value='';}}/>
        <input type="password" id="personal-model-key" ref={field} spellCheck={false} autoCapitalize="none"
          autoComplete="off" maxLength={4096} disabled={busy} onChange={()=>{generation.current++;local.current='';setNotice('');setMessage('');setImported(false);}}
          placeholder={imported?'已读取本地密钥':page?'已连接 · 留空沿用本页密钥':'粘贴个人密钥'}/>
        {imported&&<small role="status">已在本页读取密钥，提交后验证。</small>}
        <label className="ai-allow-continuity"><input type="checkbox" checked={persist} disabled={busy||m.state!=='ready'} onChange={e=>setPersist(e.target.checked)}/>加密保存到我的账户</label>
        <p><FiShield/> {persist?'由 VEAIX 验证并加密保存。下次登录可直接选择模型，可随时删除。':'仅本页使用，刷新或切换连接后清除。'}提问时由 VEAIX 转发给所选服务商，按个人额度计费。请使用已获授权的密钥。</p>
        {count>0&&<label className="ai-allow-continuity"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>带上最近四轮文字对话</label>}
        <button className="ai-connect" type="submit" disabled={busy||persist&&m.state!=='ready'}><FiRefreshCw/>{busy?'正在验证…':persist?cloud?'验证并替换云端密钥':'验证并保存到云端':page?'刷新本页模型列表':'连接并读取模型'}</button>
      </form>}
      {message&&<div role="alert" className="ai-warning">{message} <button disabled={busy} onClick={()=>{setMessage('');m.retry();}}>重新读取账户</button></div>}
      {page&&<><button className="ai-disconnect" disabled={busy} onClick={()=>{m.disconnect(count);resetField();setNotice('已清除本页密钥。');}}>断开并清除本页密钥</button>{list(page)}</>}
      {cloud&&list(cloud)}
    </div>
  </section>;
}
