import {blockGeometry,regionalKeys,type ForecastBlock} from '../forecast-block';
import {unpackWind,windPlans,type WindPolicy,type WindWindow} from '../wind-grid';
import {readGrid,gridSchema} from '../forecast-transport';
import {timeCode,roundedHour,hourMs,historyHours,forecastHours} from '../weather-time';
import type {Bounds} from '../weather-tiles';
import type {WindowResult} from './wind-store';

export type Conditions={bounds:Bounds;wind:boolean;scalar:boolean;mode:WindPolicy};
export type TimeFrame={valid:number;blocks:ForecastBlock[];detail?:WindowResult};
type Stored={value:TimeFrame;expires:number};
type Read=(input:string,init?:RequestInit)=>Promise<Response>;
const cap=24;
function address(v:Conditions,at:number){
  const model=v.wind?windPlans(v.bounds,v.mode).map(w=>w.key):[];
  return [at,...regionalKeys(v.bounds),...model,v.wind,v.scalar,v.mode].join('/');
}
function isBlock(b:ForecastBlock,k:string,at:number){
  const g=blockGeometry(k);
  return !!g&&b?.key===k&&Date.parse(b.time)===at&&!b.stale&&g.west===b.west&&g.north===b.north&&
    (k==='world'?b.step===1&&b.width===360&&b.height===181:b.width===g.width&&b.height===g.height&&b.step===g.step)
    &&b.values?.length===b.width*b.height*6;
}
export async function gridsForHour(keys:string[],at:number,request:(url:string)=>Promise<Response>){
  return Promise.all((keys.length?keys:['world']).map(async key=>{
      const r=await request('/api/globe/forecast?schema='+gridSchema(3)+'&block='+key+'&at='+timeCode(at));
      if(!r.ok)throw Error(r.status===429?'预报请求较多，稍后可重试':'所选时刻暂时不可用');
      const b=await readGrid(r,key);
      if(!isBlock(b,key,at))throw Error('该时刻的预报网格不完整');
      return b;
    }));
}
class AccountChanged extends Error{}

/** Bounded playback buffer. Only ask for neighbouring hours while playing,
 * and keep their metadata separate from the current-weather point caches. */
export class ForecastSequence {
  private cache=new Map<string,Stored>();
  private pending=new Map<string,Promise<TimeFrame>>();
  private horizons=new Map<string,{until:number;first:number;last:number}>();
  private backoff=new Map<string,number>();
  private requests=new Map<string,AbortController>();
  constructor(private readonly read:Read=fetch.bind(globalThis)){}
  // Keep a prefetched frame if it just became the foreground request.
  // Replaced camera windows or a stopped timeline release their fetch slots.
  retain(v?:Conditions,target=0,ahead:number[]=[]){
    const wanted=new Set(v?[target,...ahead.slice(0,2)].filter(Boolean).map(at=>address(v,at)):[]);
    for(const [id,controller] of this.requests){
      if(!wanted.has(id)){
        controller.abort();this.requests.delete(id);this.pending.delete(id);
      }
    }
  }
  clear(){
    this.retain();this.cache.clear();this.horizons.clear();this.backoff.clear();
  }
  private async request(url:string,signal:AbortSignal,expired:()=>void,preload:boolean){
    const r=await this.read(url,{signal,priority:preload?'low':'high'});
    if(r.status===401){expired();throw new AccountChanged();}
    return r;
  }
  private async detail(w:WindWindow,at:number,signal:AbortSignal,expired:()=>void,preload:boolean):Promise<WindowResult|undefined>{
    const range=this.horizons.get(w.model),start=performance.now();
    if(range&&range.until>Date.now()&&(at<range.first||at>range.last))return;
    if((this.backoff.get(w.model)??0)>Date.now())return;
    try{
      const limit=AbortSignal.any([signal,AbortSignal.timeout(15000)]);
      const r=await this.request('/api/globe/wind?window='+w.key+'&at='+timeCode(at),limit,expired,preload);
      if(r.status===422){
        const first=Number(r.headers.get('X-Wind-From')),last=Number(r.headers.get('X-Wind-Through'));
        if(first>0&&last>first)this.horizons.set(w.model,{first,last,until:Date.now()+300000});
        return;
      }
      if(!r.ok||r.headers.get('X-Wind-Model')!==w.model)throw Error('Wind layer unavailable');
      const frame=unpackWind(w,Number(r.headers.get('X-Wind-Run')),Number(r.headers.get('X-Wind-Valid')),
        await r.arrayBuffer(),Date.now(),at);
      return {frame,cache:r.headers.get('X-Wind-Cache'),elapsed:Math.round(performance.now()-start)};
    }catch(e){
      if(signal.aborted||e instanceof AccountChanged)throw e;
      this.backoff.set(w.model,Date.now()+45000);
    }
  }
  private async load(v:Conditions,at:number,signal:AbortSignal,expired:()=>void,preload:boolean){
    const keys=regionalKeys(v.bounds);
    const grid=()=>gridsForHour(keys,at,url=>this.request(url,signal,expired,preload));
    const wind=async()=>{
      if(v.wind&&keys.length){
        for(const w of windPlans(v.bounds,v.mode)){
          const hit=await this.detail(w,at,signal,expired,preload);
          if(hit?.frame)return hit;
        }
      }
    };
    const [detail,fields]=await Promise.all([wind(),v.scalar?grid():undefined]);
    // No GFS request for a high-resolution wind-only frame.
    const blocks=fields??(detail?[]:await grid());
    signal.throwIfAborted();
    return {valid:at,detail,blocks};
  }
  get(v:Conditions,at:number,expired:()=>void,preload=false){
    const id=address(v,at);
    const cached=this.cache.get(id);
    if(cached&&cached.expires>Date.now()){
      this.cache.delete(id);this.cache.set(id,cached);
      return Promise.resolve(cached.value);
    }
    const pending=this.pending.get(id);
    if(pending)return pending;
    if(this.requests.size>=3){
      if(preload)return Promise.reject(Error('Buffer full'));
      const first=this.requests.keys().next().value;
      if(first){this.requests.get(first)?.abort();this.requests.delete(first);this.pending.delete(first);}
    }
    const controller=new AbortController();
    this.requests.set(id,controller);
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]);
    const task=this.load(v,at,signal,expired,preload).then(value=>{
      this.cache.set(id,{value,expires:Date.now()+12*60000});
      let budget=0;
      for(const [name,record] of Array.from(this.cache).reverse()){
        // A global GFS grid is larger than the regional vector windows.
        budget+=record.value.blocks.some(b=>b.key==='world')?4:Math.max(1,record.value.blocks.length);
        if(budget>cap)this.cache.delete(name);
      }
      return value;
    }).finally(()=>{
      if(this.requests.get(id)===controller){this.requests.delete(id);this.pending.delete(id);}
    });
    this.pending.set(id,task);
    return task;
  }
  warm(v:Conditions,targets:number[],expired:()=>void){
    const current=roundedHour();
    for(const at of targets.slice(0,2)){
      if(at&&at!==current&&at>=current-historyHours*hourMs&&at<=current+forecastHours*hourMs)void this.get(v,at,expired,true).catch(()=>{});
    }
  }
}
