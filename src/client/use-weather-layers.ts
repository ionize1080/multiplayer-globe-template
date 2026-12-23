import {workerUrl} from './worker-url';
import {mapReadings,type MapReadings} from './city-readings';
import type {ForecastClock} from './weather-timeline';
import {readGrid,gridSchema} from '../forecast-transport';
import {ForecastSequence} from './weather-sequence';
import type {WindowResult} from './wind-store';
import {WindStore,getMode,windFootprint,type WindMode} from './wind-store';
import {windLabel,windSampler,type WindFrame} from '../wind-grid';
import {cameraMotion} from './camera-motion';
import {visibleRectangle} from './visible-rectangle';
import type {WeatherField} from './weather-palettes';
import {useEffect,useRef,useState,type RefObject,type MutableRefObject} from 'react';
import type {Viewer,ImageryLayer} from 'cesium';
import type {WeatherGrid} from '../weather-tiles';
import {globe,forecastFootprint,forecastIdentity} from './weather-footprint';
import {replaceWeatherLayer} from './weather-transition';
import {forecastSampler,regionalKeys,type ForecastBlock} from '../forecast-block';
import {weatherSampler,encodeWeather,type WeatherJob,type WeatherImages} from './weather-render';

const hour=3600000;
const usable=(b:ForecastBlock)=>Date.now()-Date.parse(b.fetchedAt)<6*hour;
const fresh=(b:ForecastBlock)=>!b.stale&&Date.now()-Date.parse(b.fetchedAt)<hour&&(b.source!=='NOAA'||Date.now()<Date.parse(b.time)+hour/2);

export function useWeatherLayers(viewer:RefObject<Viewer>,ready:boolean,temperature:boolean,wind:boolean,opacity:MutableRefObject<number>,colorLayer:MutableRefObject<ImageryLayer|null>,windLayer:MutableRefObject<ImageryLayer|null>,restack:()=>void,onExpired:()=>void,clock:ForecastClock,field:WeatherField='temperature',flow=false,needSamples=false,cityTemperatures=false){
  // Read-only references for explicit assistant requests. No sampling or re-render per frame.
  const activeGrid=useRef<ForecastBlock[]>([]);
  const currentClock=useRef(clock);
  currentClock.current=clock;
  const request=useRef<()=>void>();
  const [buffer]=useState(()=>new ForecastSequence());
  useEffect(()=>()=>buffer.clear(),[buffer]);
  useEffect(()=>{request.current?.();},[clock.target,clock.revision,clock.step,clock.playing]);
  const [windStore]=useState(()=>new WindStore());
  const [windMode,chooseWind]=useState<WindMode>(getMode);
  const [windFrame,setWindFrame]=useState<WindFrame>();
  const [windStatus,setWindStatus]=useState('');
  const [windTiming,setWindTiming]=useState('');
  const selectWindMode=(mode:WindMode)=>{
    try{localStorage.setItem('ionize-wind-grid',mode);}catch{}
    chooseWind(mode);
  };
  const [cityLayer,setCityLayer]=useState<MapReadings>();
  const [vectors,setVectors]=useState<ReturnType<typeof weatherSampler>>();
  const [note,setNote]=useState('');
  const [estimate,setEstimate]=useState<((lat:number,lon:number)=>number|null)|undefined>();
  const cache=useRef(new Map<string,ForecastBlock>()),pending=useRef(new Map<string,Promise<ForecastBlock>>());
  const retry=useRef(new Map<string,number>());
  const fallback=useRef<WeatherGrid|null>(null);
  const paint=temperature||wind;
  const enabled=paint||needSamples;
  useEffect(()=>{
    const v=viewer.current;
    if(!v||!ready||!paint)return;
    return ()=>{
      if(!v.isDestroyed()){
        if(colorLayer.current)v.imageryLayers.remove(colorLayer.current);
        if(windLayer.current)v.imageryLayers.remove(windLayer.current);
        v.scene.requestRender();
      }
      colorLayer.current=null;windLayer.current=null;
    };
  },[ready,paint]);
  useEffect(()=>{
    const arrowsEnabled=wind&&!flow;
    if(!flow)setVectors(undefined);
    if(!wind){setWindFrame(undefined);setWindStatus('');setWindTiming('');}
    const v=viewer.current;
    if(!ready||!enabled||!v){
      activeGrid.current=[];setCityLayer(undefined);setEstimate(undefined);setNote('');return;
    }
    if(!arrowsEnabled&&windLayer.current){v.imageryLayers.remove(windLayer.current);windLayer.current=null;}
    let finishTransition:(()=>void)|undefined;
    let stopped=false,moving=false,sequence=0,last='',timer:ReturnType<typeof setTimeout>;
    let windTimer:ReturnType<typeof setTimeout>,lastFrame:WindFrame|undefined;
    let worker:Worker|undefined,settle:((value:WeatherImages|null)=>void)|undefined;
    if(paint&&typeof Worker!=='undefined'&&typeof OffscreenCanvas!=='undefined'){
      try{
        worker=new Worker(workerUrl('weather'),{type:'module'});
        worker.onmessage=e=>{settle?.(e.data);settle=undefined;};
        worker.onerror=()=>{worker?.terminate();worker=undefined;settle?.(null);settle=undefined;};
      }catch{}
    }
    const load=async(key:string)=>{
      const hit=cache.current.get(key);
      if(hit&&fresh(hit))return hit;
      if((retry.current.get(key)||0)>Date.now())return;
      let task=pending.current.get(key);
      if(!task){
        task=(async()=>{
          const r=await fetch('/api/globe/forecast?schema='+gridSchema(2)+'&block='+key,{signal:AbortSignal.timeout(20000),priority:'high'});
          if(r.status===401)onExpired();
          if(!r.ok)throw Error('Forecast unavailable');
          const block=await readGrid(r,key);
          if(block.key!==key||!usable(block))throw Error('Forecast expired');
          retry.current.delete(key);
          cache.current.delete(key);cache.current.set(key,block);
          if(!fresh(block))retry.current.set(key,Date.now()+60000);
          if(cache.current.size>18){
            const oldest=Array.from(cache.current.keys()).find(k=>k!=='world');
            if(oldest){cache.current.delete(oldest);retry.current.delete(oldest);}
          }
          return block;
        })().catch(e=>{retry.current.set(key,Date.now()+15000);throw e;}).finally(()=>pending.current.delete(key));
        pending.current.set(key,task);
      }
      return task;
    };
    const update=async(id:number)=>{
      const C=await import('cesium');
      const cancelled=()=>stopped||id!==sequence||v.isDestroyed();
      if(cancelled())return;
      const rect=visibleRectangle(v,C);
      const bounds=rect?{west:C.Math.toDegrees(rect.west),east:C.Math.toDegrees(rect.east),south:C.Math.toDegrees(rect.south),north:C.Math.toDegrees(rect.north)}:globe;
      const keys=regionalKeys(bounds);
      clearTimeout(windTimer);
      const {target,ahead,playing}=currentClock.current;
      let blocks:ForecastBlock[]=[],incomplete=false,coarse:WeatherGrid|null=null;
      let resultWind:{available?:WindowResult;preferred?:unknown;toLoad?:unknown}|undefined;
      const conditions={bounds,wind,scalar:temperature||cityTemperatures,mode:windMode};
      buffer.retain(conditions,target,playing?ahead:[]);
      if(target){
        const loading=buffer.get(conditions,target,onExpired);
        if(playing)buffer.warm(conditions,ahead,onExpired);
        const frame=await loading;
        if(cancelled())return;
        blocks=frame.blocks;
        resultWind={available:frame.detail};
      }else{
        if(playing)buffer.warm(conditions,ahead,onExpired);
        const lookup=wind&&keys.length?windStore.find(bounds,windMode):undefined;
        const nextWind=lookup?.toLoad;
        if(nextWind){
          // Let camera motion settle. The first GFS image stays usable even on
          // a slow connection. Re-evaluate the live viewport when the tile arrives.
          windTimer=setTimeout(()=>{
            if(cancelled()||moving||document.hidden)return;
            void windStore.update(nextWind,onExpired).then(loaded=>{if(loaded&&!stopped&&!currentClock.current.target)schedule();});
          },180);
        }
        const requested=keys.length?keys:['world'];
        const cached=(key:string)=>{const block=cache.current.get(key);return block&&usable(block)?block:undefined;};
        if(paint&&requested.some(key=>!cached(key)))setNote(keys.length?'正在加载区域预报…':'正在加载全球预报…');
        await Promise.allSettled(requested.map(load));
        if(cancelled())return;
        blocks=keys.map(cached).filter((b):b is ForecastBlock=>!!b);
        incomplete=blocks.length<keys.length;
        if(!keys.length||incomplete){
          if(incomplete&&(!cached('world')||!fresh(cached('world')!)))await load('world').catch(()=>null);
          const world=cached('world');
          if(world)blocks.push(world);
        }
        if(cancelled())return;
        // Keep a second provider available if the bulk feed is unavailable.
        if(!blocks.length&&(!fallback.current||Date.now()-Date.parse(fallback.current.fetchedAt)>2*hour)){
          const r=await fetch('/api/globe/weather?v=2',{signal:AbortSignal.timeout(10000)});
          if(r.status===401)onExpired();
          if(!r.ok)throw Error('No forecast');
          fallback.current=await r.json() as WeatherGrid;
        }
        if(cancelled())return;
        coarse=!blocks.length?fallback.current:null;
        resultWind=wind&&keys.length?windStore.find(bounds,windMode):undefined;
      }
      const model=coarse?'Open-Meteo · 15° 全球概览':'GFS · '+(!keys.length?blocks[0]?.step+'° 全球概览':incomplete?blocks.some(b=>b.key==='world')?'区域缺测 · '+blocks.at(-1)!.step+'° 全球补充':'区域网格暂不完整':'0.25° 区域预报');
      const times=coarse?coarse.points.map(p=>p.time).filter((t):t is string=>!!t):blocks.map(b=>b.time);
      times.sort();
      const timestamp=times.length?new Date(times[0]).toLocaleString()+(times.at(-1)!==times[0]?' – '+new Date(times.at(-1)!).toLocaleTimeString():''):'时间未知';
      const status='天气色层 · '+model+' · '+timestamp+(!target&&blocks.some(b=>!fresh(b))?' · 使用旧缓存':'')+(coarse?' · 备用数据':'');
      const detail=resultWind?.available?.frame,stats=resultWind?.available;
      const extra=wind&&resultWind?.toLoad?' · 加载中':wind&&resultWind?.preferred&&!detail?' · 精细数据暂不可用':'';
      const windText=wind?(detail?windLabel(detail.model):coarse?'Open-Meteo · 15°':'GFS · '+(keys.length&&!incomplete?'0.25°':(blocks.at(-1)?.step??1)+'°'))+extra:'';
      const details=detail?'10 米风 · '+windLabel(detail.model)+' · '+new Date(detail.valid).toLocaleString():'';
      const layerText=detail?(temperature?status+' · '+details:details):status;
      const windOnly=detail&&!temperature;
      const area=windOnly?(arrowsEnabled?bounds:windFootprint(bounds,detail)):forecastFootprint(bounds,blocks,arrowsEnabled,incomplete);
      const size=keys.length?960:1200;
      const width=arrowsEnabled?Math.min(1280,Math.max(512,v.scene.canvas.clientWidth)):size;
      const height=arrowsEnabled?Math.min(960,Math.max(384,v.scene.canvas.clientHeight)):keys.length?size:600;
      const signature=JSON.stringify([target,area,width,height,windOnly?'':forecastIdentity(blocks,coarse?.fetchedAt),
        detail&&(windOnly||arrowsEnabled)?[detail.key,detail.valid,detail.run]:null]);
      const unchanged=last===signature&&(!paint||colorLayer.current);
      const sameData=activeGrid.current.length===blocks.length&&blocks.every((b,i)=>activeGrid.current[i]===b);
      const sameWind=lastFrame===detail;
      const publish=()=>{
        activeGrid.current=blocks;
        if(flow&&(!sameWind||(!detail&&(!unchanged||!sameData))))
          setVectors(()=>windSampler(blocks.length?forecastSampler(blocks,'temperature'):weatherSampler(coarse,[]),detail));
        // A whole forecast block is already paid for. Reuse it for instant values,
        // including global zooms. Keep the approximation visible until the native
        // reading arrives. Never extend a stale block beyond its six-hour lifetime.
        const available=blocks.filter(usable);
        const sampler=forecastSampler(available,'temperature');
        const expires=Math.min(...available.map(b=>Date.parse(b.fetchedAt)+6*hour));
        if(!sameData||!unchanged)setEstimate(()=>available.length?(lat:number,lon:number)=>Date.now()<expires?sampler(lat,lon).temperature:null:undefined);
        // Publish labels with the matching raster, including the last good
        // hour while the next one is pending. Never start a city request here.
        const metric=wind?'wind':temperature?field:'temperature';
        setCityLayer(old=>!wind&&metric==='temperature'?undefined:
          old&&sameData&&sameWind&&old.field===metric&&old.target===target?old:
            mapReadings(available,detail,metric,target));
        currentClock.current.mark(target);
        lastFrame=detail;setWindFrame(detail);setWindStatus(windText);
        setWindTiming(stats?['网格读取',stats.elapsed+' ms',stats.cache==='edge'?'边缘缓存':stats.cache==='shared'?'合并请求':'边缘解码'].join(' · '):'');
        setNote(layerText);
      };
      if(unchanged&&sameData&&sameWind){
        if(windLayer.current&&!windLayer.current.show){windLayer.current.show=true;v.scene.requestRender();}
        publish();return;
      }
      if(unchanged||!paint){
        if(windLayer.current)windLayer.current.show=true;
        last=signature;publish();return;
      }
      if(!colorLayer.current)setNote('正在绘制天气色层…');
      const job:WeatherJob={bounds:area,blocks,fallback:coarse,temperature,wind:arrowsEnabled,width,height,field,detail};
      let result:WeatherImages|null=null;
      if(worker&&!settle){
        result=await new Promise<WeatherImages|null>(resolve=>{
          const timeout=setTimeout(()=>{worker?.terminate();worker=undefined;settle=undefined;resolve(null);},2000);
          settle=value=>{clearTimeout(timeout);resolve(value);};
          worker!.postMessage(job);
        });
      }
      if(cancelled()){
        if(result)for(const image of [result.color,result.arrows])if(image&&'close' in image)image.close();
        return;
      }
      if(!result)result=await encodeWeather(job,cancelled);
      if(!result||cancelled())return;
      const rectangle=C.Rectangle.fromDegrees(area.west,area.south,area.east,area.north);
      // Pass pixels directly. A canvas source lets Cesium handle WebGL's Y flip
      // consistently for transferred bitmaps and the main-thread fallback.
      let colorRequested=false;
      const imagery=(image:ImageBitmap|HTMLCanvasElement,credit?:InstanceType<typeof C.Credit>)=>{
        let canvas:HTMLCanvasElement;
        if(image instanceof HTMLCanvasElement)canvas=image;
        else{
          canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
          const transfer=canvas.getContext('bitmaprenderer');
          if(transfer)transfer.transferFromImageBitmap(image);
          else{canvas.getContext('2d')!.drawImage(image,0,0);image.close();}
        }
        const provider=new C.SingleTileImageryProvider({url:'about:blank',rectangle,credit,tileWidth:canvas.width,tileHeight:canvas.height});
        provider.requestImage=async()=>{if(credit)colorRequested=true;return canvas;};
        return provider;
      };
      const credit=new C.Credit(detail?'<a href="/data/weather-attribution.html">'+(temperature?'GFS · ':'')+windLabel(detail.model).split(' · ')[0]+' · Open-Meteo</a>':coarse?'<a href="https://open-meteo.com/">Weather: Open-Meteo</a>':'<a href="/data/weather-attribution.html">NOAA GFS'+(blocks.some(b=>b.source!=='NOAA')?' · NSF Unidata':'')+'</a>',true);
      const color=imagery(result.color,credit),arrows=result.arrows?imagery(result.arrows):null;
      finishTransition?.();
      const prior=colorLayer.current;
      const next=v.imageryLayers.addImageryProvider(color);
      colorLayer.current=next;
      if(prior)finishTransition=replaceWeatherLayer(v,prior,next,()=>colorRequested,()=>opacity.current,playing?340:150);
      else next.alpha=opacity.current;
      if(windLayer.current)v.imageryLayers.remove(windLayer.current);
      windLayer.current=arrows?v.imageryLayers.addImageryProvider(arrows):null;
      last=signature;publish();restack();
    };
    function schedule(){
      if(document.hidden){buffer.retain();return;}
      if(stopped||moving)return;
      clearTimeout(timer);const id=++sequence;
      timer=setTimeout(()=>void update(id).catch(e=>{
        if(stopped||id!==sequence)return;
        if(currentClock.current.target||currentClock.current.painted){
          currentClock.current.fail(e instanceof Error?e.message:'所选预报暂不可用');
        }else setNote('天气色层暂不可用，稍后自动重试');
      }),currentClock.current.playing?30:110);
    }
    request.current=schedule;
    const start=cameraMotion(v).start.addEventListener(()=>{moving=true;clearTimeout(windTimer);clearTimeout(timer);sequence++;if(windLayer.current)windLayer.current.show=false;});
    const end=cameraMotion(v).end.addEventListener(()=>{moving=false;schedule();});
    const resize=new ResizeObserver(schedule);resize.observe(v.container);
    document.addEventListener('visibilitychange',schedule);
    schedule();const interval=setInterval(schedule,60000);
    return()=>{
      buffer.retain();request.current=undefined;stopped=true;sequence++;clearTimeout(windTimer);clearTimeout(timer);clearInterval(interval);start();end();resize.disconnect();
      document.removeEventListener('visibilitychange',schedule);
      worker?.terminate();settle?.(null);
      finishTransition?.();
    };
  },[ready,temperature,wind,field,flow,enabled,windStore,windMode,cityTemperatures]);
  return {note,estimate,vectors,activeGrid,cityLayer,windMode,selectWindMode,windFrame,windStatus,windTiming};
}
