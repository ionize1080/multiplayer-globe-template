import {coversWind,unpackWind,validWind,windPlans,type WindFrame,type WindPolicy,type WindWindow} from '../wind-grid';
import {wrapLongitude,type Bounds} from '../weather-tiles';

export type WindMode=WindPolicy;
export function getMode():WindPolicy{
  try{const value=localStorage.getItem('ionize-wind-grid');if(value==='global'||value==='gfs')return value;}catch{}
  return 'auto';
}

export async function requestWind(w:WindWindow){
  const start=performance.now();
  const r=await fetch('/api/globe/wind?window='+w.key,{signal:AbortSignal.timeout(16200),priority:'high'});
  if(!r.ok)return {code:r.status};
  if(r.headers.get('X-Wind-Model')!==w.model)throw Error('Unexpected model');
  const frame=unpackWind(w,Number(r.headers.get('X-Wind-Run')),Number(r.headers.get('X-Wind-Valid')),await r.arrayBuffer());
  return {frame,cache:r.headers.get('X-Wind-Cache'),elapsed:Math.round(performance.now()-start)};
}
export type WindowResult=Awaited<ReturnType<typeof requestWind>>;
type Ready=WindowResult & {frame:WindFrame};
const hour=3600000;

/** One request at a time across camera moves. A late result can populate
 * the tiny LRU but can never select a location or replace the current layer. */
export class WindStore {
  private frames:Ready[]=[];
  private failures=new Map<string,number>();
  private avoidUntil=0;
  private pending?:Promise<void>;
  constructor(private readonly load:typeof requestWind=requestWind){}
  find(b:Bounds,mode:WindPolicy,now=Date.now()){
    const candidates=windPlans(b,mode);
    const preferred=candidates[0];
    let toLoad:WindWindow|undefined,available:Ready|undefined;
    const current=Math.round(now/hour)*hour;
    for(const plan of candidates){
      const possible=this.frames.filter(f=>f.frame.model===plan.model&&validWind(f.frame.valid,now)&&coversWind(f.frame,b,1));
      const hit=possible.find(f=>f.frame.valid===current);
      if(hit){
        if(!available)available=hit;
        break;
      }
      available??=possible[0];
      if(!toLoad&&now>=this.avoidUntil&&now>=(this.failures.get(plan.model)??0))toLoad=plan;
    }
    if(available)this.frames=[available,...this.frames.filter(f=>f!==available)];
    return {preferred,toLoad,available};
  }
  async update(next:WindWindow,expired:()=>void){
    if(this.pending)await this.pending;
    else{
      this.pending=this.readWindow(next,expired);
      try{await this.pending;}finally{this.pending=undefined;}
    }
    return true;
  }
  private async readWindow(next:WindWindow,expired:()=>void){
    try{
      const result=await this.load(next);
      if(result.frame){
        this.failures.delete(next.model);
        this.frames=[result as Ready,...this.frames.filter(item=>item.frame.key!==next.key)].slice(0,7);
      }else if(result.code===401){this.avoidUntil=Date.now()+60000;expired();}
      else if(result.code===429)this.avoidUntil=Date.now()+120000;
      else this.failures.set(next.model,Date.now()+75000);
    }catch{this.failures.set(next.model,Date.now()+60000);}
  }
}

/** Draw a padded rectangle so that the next few pans don't reveal empty
 * borders. At low zoom keep the full GFS surface for the ready-to-pan view. */
export function windFootprint(b:Bounds,frame:WindFrame){
  const extent=(b.east<=b.west?b.east+360:b.east)-b.west;
  const step=extent>12?1:extent>5?.5:.25;
  for(const pad of [0.25,0.1,0]){
    const dx=extent*pad,dy=(b.north-b.south)*pad;
    const proposed={west:wrapLongitude(Math.floor((b.west-dx)/step)*step),
      east:wrapLongitude(Math.ceil((b.west+extent+dx)/step)*step),
      north:Math.ceil((b.north+dy)/step)*step,south:Math.floor((b.south-dy)/step)*step};
    if(coversWind(frame,proposed))return proposed;
  }
  return b;
}
