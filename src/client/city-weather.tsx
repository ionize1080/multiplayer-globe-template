import {flatView} from './geographic-view';
import {settledView,type ViewAttempt} from './settled-view';
import {cityVersion} from './city-version';
import {loadCityPages,referencePage} from './reference-page';
import {cameraMotion} from './camera-motion';
import {flushSync} from 'react-dom';
import {useCityTemperatures} from './use-city-temperatures';
import type {NativeWeatherPoint} from '../weather-point';
import {visibleRectangle} from './visible-rectangle';
import React,{useEffect,useState,useRef,useMemo,type RefObject} from 'react';
import type {Viewer} from 'cesium';
import {allowReading,orderCityLabels,cityDetail,visibleCityTiles,type CityTiles,mergeCityPlaces,cityLevel,cityDisplayPolicy,readingLimit,type PlaceDensity,type CityPlace} from '../city-visibility';
import {cityOverview} from './city-overview';
import {describeWind,fieldName,readoutColor,type ReadingField,type MapReadings} from './city-readings';
import {forecastDate,zoneLabel} from '../weather-time';
type City=CityPlace;
type Placed=City&{reading:boolean;x:number;y:number;half:number;radius:number;offset:number;level:ReturnType<typeof cityLevel>};
const panels='.ai-launch,.map-compass,.explorer-search,.city-search-results,.division-panel,.explorer-tools,.explorer-info,.weather-dock,.weather-timeline,.radar-timeline,.explorer-exit,.explorer-layer-menu[open] .explorer-layer-options,.satellite-studio,.atlas-mode-switch,.atlas-panel,.atlas-statistics,.explorer-logout';

export function CityWeather({estimate,onProgress,viewer,ready,enabled,onPick,onExpired,selectedWeather,focus,field,layer,forecast=false,showValues=true,density='standard'}:{field:ReadingField;layer?:MapReadings;focus?:{lat:number;lon:number;placeId?:number}|null;estimate?:(lat:number,lon:number)=>number|null;onProgress:(progress:string)=>void;density?:PlaceDensity;forecast?:boolean;showValues?:boolean;selectedWeather?:NativeWeatherPoint|null;viewer:RefObject<Viewer>;ready:boolean;enabled:boolean;onPick:(p:City,reading?:NativeWeatherPoint["weather"])=>void;onExpired:()=>void}){
 const [regional,setRegional]=useState<CityPlace[]>([]);const cache=useRef(new Map<string,CityPlace[]>());const pending=useRef(new Map<string,Promise<CityPlace[]>>());const manifest=useRef<CityTiles|null>(null);
 const geometry=useRef(new WeakMap<City,{city:City;world:import('cesium').Cartesian3;width:number}>());
 const committed=useRef<Placed[]>([]),labelLayer=useRef<HTMLDivElement>(null);
 const [placed,setPlaced]=useState<Placed[]>([]),[note,setNote]=useState('');
 React.useLayoutEffect(()=>{committed.current=placed;},[placed]);
 useEffect(()=>{const v=viewer.current;if(!ready||!enabled||!v)return;
 const load=async(key:string)=>{
   const hit=cache.current.get(key);
   if(hit){cache.current.delete(key);cache.current.set(key,hit);return hit;}
   const running=pending.current.get(key);if(running)return running;
   const local=key.startsWith('towns/');
   const task=referencePage('/data/reference/'+key+(local?'.json':'.places.json')+cityVersion,local?'auto':'high').then(payload=>{
     if(!local)return payload as City[];
     const rows=payload as [string,number,number,number,number,number,Pick<City,'country'|'local'|'parent'|'role'>?][];
     return rows.map(([name,lon,lat,population,rank,id,meta])=>({name,lon,lat,population,rank,id,...meta}));
   }).then(rows=>{
     cache.current.set(key,rows);
     while(cache.current.size>34)cache.current.delete(cache.current.keys().next().value!);
     return rows;
   }).finally(()=>pending.current.delete(key));
   pending.current.set(key,task);
   return task;
 };
 const update=async({active,last}:ViewAttempt)=>{
   try{
     const C=await import('cesium');
     if(!active())return;
     const rect=visibleRectangle(v,C);
     const {maxRank}=cityDisplayPolicy(density,v.camera.positionCartographic.height);
     if(!rect||maxRank<=4){setRegional(old=>old.length?[]:old);setNote('');return;}
     const bounds={west:C.Math.toDegrees(rect.west),east:C.Math.toDegrees(rect.east),south:C.Math.toDegrees(rect.south),north:C.Math.toDegrees(rect.north)};
     if(!manifest.current){
       manifest.current=await referencePage<CityTiles>('/data/reference/index.json'+cityVersion,'high');
     }
     if(!active())return;
     const needed=visibleCityTiles(bounds,maxRank,manifest.current);
     if(!needed.length){setRegional(old=>old.length?[]:old);setNote('');return;}
     // Keep a small margin for panning. Skip off-screen rows before projection.
     const apply=()=>{
       if(!active())return;
       const east=bounds.east<bounds.west?bounds.east+360:bounds.east;
       const dx=Math.max(.2,(east-bounds.west)*.3),dy=Math.max(.2,(bounds.north-bounds.south)*.3);
       const next=needed.flatMap(k=>(cache.current.get(k)||[]).filter(p=>{
         if(p.rank>maxRank||p.lat<bounds.south-dy||p.lat>bounds.north+dy)return false;
         const x=p.lon<bounds.west-dx?p.lon+360:p.lon>east+dx?p.lon-360:p.lon;
         return x>=bounds.west-dx&&x<=east+dx;
       }));
       setRegional(old=>old.length===next.length&&next.every((p,i)=>old[i]===p)?old:next);
       v.scene.requestRender();
     };
     const missing=needed.filter(k=>!cache.current.has(k));
     if(missing.length&&missing.length<needed.length&&missing.some(k=>!k.startsWith('towns/')))apply();
     const partial=await loadCityPages(needed,load,apply);
     if(active()){
       setNote(partial?(last?'部分地名暂不可用，已保留现有地名':'正在补载其余地名…'):'');
       apply();
     }
     return !partial;
   }catch{
     if(active())setNote(last?'部分地名暂不可用，已保留现有地名':'正在重新连接地名库…');
     return false;
   }
 };

 const updates=settledView(10,update);
 const takeoff=cameraMotion(v).start.addEventListener(updates.start);
 const remove=cameraMotion(v).end.addEventListener(updates.end);
 const resize=new ResizeObserver(()=>updates.schedule());
 resize.observe(v.container);
 updates.schedule();
 return()=>{updates.dispose();takeoff();remove();resize.disconnect();};
 },[ready,enabled,density]);
 const allCities=useMemo(()=>mergeCityPlaces(cityOverview,regional),[regional]);
 const [moving,setMoving]=useState(false),movingRef=useRef(false);
 useEffect(()=>{
   const v=viewer.current;
   if(!ready||!enabled||!v)return;
   movingRef.current=false;setMoving(false);
   const start=cameraMotion(v).start.addEventListener(()=>{movingRef.current=true;setMoving(true);});
   const end=cameraMotion(v).end.addEventListener(()=>{movingRef.current=false;setMoving(false);});
   return ()=>{start();end();};
 },[ready,enabled]);
 const temperatures=field==='temperature';
 const targets=showValues?placed.filter(p=>p.reading):[];
 const nativeEnabled=temperatures&&!forecast;
 const name=fieldName(field);
 const sampled=new Map(targets.map(p=>[p,temperatures?undefined:layer?.at(p.lat,p.lon)]));
 const biggerUnit=field==='wind'||field==='pressure';
 const native=useCityTemperatures(moving||!nativeEnabled?[]:targets,ready&&enabled&&showValues&&nativeEnabled,onExpired,selectedWeather);
 const complete=!nativeEnabled?0:targets.filter(p=>Number.isFinite(native.at(p)?.current.temperature_2m)).length;
 const modelCount=!temperatures?targets.filter(p=>sampled.get(p)).length:targets.filter(p=>(forecast||!Number.isFinite(native.at(p)?.current.temperature_2m))&&Number.isFinite(estimate?.(p.lat,p.lon))).length;
 const progress=enabled&&showValues&&targets.length?(temperatures?(forecast?'预报 ':'气温 '):(field==='pressure'?'气压':name)+' ')+(complete+modelCount)+' / '+targets.length+(temperatures&&modelCount?' · ≈ '+modelCount:''):'';
 useEffect(()=>{if(!moving||!enabled)onProgress(progress);},[moving,enabled,progress,onProgress]);
 useEffect(()=>{
   const v=viewer.current;
   if(!ready||!enabled||!v)return;
   let stopped=false,cleanup:(()=>void)|undefined;
   void import('cesium').then(C=>{
     if(stopped)return;
     const canvas=v.scene.canvas, map=v.container.closest('.explorer-map')!;
     const candidates=allCities.map(city=>{
       const hit=geometry.current.get(city);
       if(hit)return hit;
       const item={city,world:C.Cartesian3.fromDegrees(city.lon,city.lat),
         width:Math.min(140,Array.from(city.name).reduce((n,c)=>n+(c.charCodeAt(0)<128?8:city.rank<=1?15:13),0))};
       geometry.current.set(city,item);
       return item;
     });
     const lastView=new C.Matrix4(),lastProjection=new C.Matrix4();
     let dirty=true;
     let flying=movingRef.current;
     let follow:{el:HTMLElement;p:Placed;world:InstanceType<typeof C.Cartesian3>}[]=[];
     const reset=()=>{
       for(const {el} of follow){el.style.translate='';el.style.visibility='';}
       follow=[];
       labelLayer.current?.classList.remove('in-flight');
     };
     const begin=()=>{
       flying=true;
       const layer=labelLayer.current;
       if(!layer)return;
       layer.classList.add('in-flight');
       follow=committed.current.map((p,i)=>({p,el:layer.children[i] as HTMLElement,world:C.Cartesian3.fromDegrees(p.lon,p.lat)})).filter(q=>q.el);
     };
     const takeoff=cameraMotion(v).start.addEventListener(begin);
     if(flying)begin();
     let origin=canvas.getBoundingClientRect(),reserved:DOMRect[]=[];
     const occluder=new C.EllipsoidalOccluder(v.scene.globe.ellipsoid,v.camera.positionWC);
     const layout=()=>{
       if(stopped||v.isDestroyed())return;
       const view=v.camera.viewMatrix, projection=v.camera.frustum.projectionMatrix;
       if(!dirty&&(!flying||(C.Matrix4.equals(lastView,view)&&C.Matrix4.equals(lastProjection,projection))))return;
       C.Matrix4.clone(view,lastView);C.Matrix4.clone(projection,lastProjection);
       if(dirty){
         dirty=false;
         origin=canvas.getBoundingClientRect();
         reserved=Array.from(map.querySelectorAll(panels),e=>e.getBoundingClientRect()).filter(r=>r.width&&r.height);
       }
       const globe=v.scene.mode===C.SceneMode.SCENE3D;
       const flat=globe?undefined:flatView(v,C);
       occluder.cameraPosition=v.camera.positionWC;
       // Only reposition already mounted buttons during motion. Scanning and
       // reconciling thousands of candidates is deferred to the settled frame.
       if(flying){
         const occupied:{x:number;y:number;half:number;radius:number}[]=[];
         const scratch=new C.Cartesian2();
         for(const {p,el,world} of follow){
           const xy=flat?flat.project(p.lon,p.lat,origin.width,origin.height,scratch):(!globe||occluder.isPointVisible(world))&&C.SceneTransforms.worldToWindowCoordinates(v.scene,world,scratch);
           if(!xy){el.style.visibility='hidden';continue;}
           const x=xy.x,y=xy.y+p.offset;
           if(x<p.half||x>origin.width-p.half||y<p.radius||y>origin.height-p.radius||
             reserved.some(r=>x+origin.left+p.half>r.left&&x+origin.left-p.half<r.right&&y+origin.top+p.radius>r.top&&y+origin.top-p.radius<r.bottom)||
             occupied.some(q=>Math.abs(q.x-x)<q.half+p.half+2&&Math.abs(q.y-y)<q.radius+p.radius+2)){
             el.style.visibility='hidden';continue;
           }
           el.style.visibility='';
           el.style.translate=(x-p.x).toFixed(1)+'px '+(y-p.y).toFixed(1)+'px';
           occupied.push({x,y,half:p.half,radius:p.radius});
         }
         return;
       }
       const planes=globe?v.camera.frustum.computeCullingVolume(v.camera.positionWC,v.camera.directionWC,v.camera.upWC).planes:null;
       const height=v.camera.positionCartographic.height, policy=cityDisplayPolicy(density,height);
       const result:Placed[]=[], scratch=new C.Cartesian2();
       const budget=readingLimit(density,height);
       let readings=0;
       const limit=policy.limit;
       const visible:{city:City;band:number;x:number;anchor:number;width:number}[]=[];
       const cx=origin.width/2,cy=origin.height/2;
       if(cx<=0||cy<=0)return;
       cities:for(const {city:p,world,width} of candidates){
         if(p.rank>policy.maxRank)break;
         if(planes)for(const plane of planes){
           if(world.x*plane.x+world.y*plane.y+world.z*plane.z+plane.w<0)continue cities;
         }
         if(height>8000000&&p.rank>(density==='detailed'?4:3))continue;
         if(globe&&!occluder.isPointVisible(world))continue;
         const xy=flat?flat.project(p.lon,p.lat,origin.width,origin.height,scratch):C.SceneTransforms.worldToWindowCoordinates(v.scene,world,scratch);
         if(!xy)continue;
         const x=Math.round(xy.x),anchor=Math.round(xy.y);
         if(x<0||anchor<0||x>origin.width||anchor>origin.height)continue;
         const band=Math.floor(8*(((x-cx)/cx)**2+((anchor-cy)/cy)**2));
         visible.push({city:p,x,anchor,width,band});
       }
       for(const {city:p,x,anchor,width} of orderCityLabels(visible,focus?.placeId)){
         const level=cityLevel(p);
         const primary=level==="metro";
         const reading=showValues&&readings<budget&&allowReading(p,x,anchor,result,height,density);
         const radius=reading?(primary?25:level==="large"?23:level==="regional"?21:level==="local"||level==="district"?19:17):14;
         const fieldWidth=biggerUnit?(field==='wind'?68:76):50;
         const half=reading?Math.max(width+16,fieldWidth,primary?64:level==="large"?58:level==="regional"?54:50)/2:(width+(primary?30:22))/2;
         if(x<half+4||anchor<6||x>origin.width-half-4||anchor>origin.height-24)continue;
         // Give a crowded metropolis a second position with a stem at its real coordinates.
         const options=primary&&showValues&&height>2000000&&density!=='major'?[0,-30,30]:[0];
         for(const offset of options){
           const y=anchor+offset;
           const top=Math.min(anchor-3,y-radius),bottom=Math.max(anchor+3,y+radius);
           if(top<3||bottom>origin.height-22)continue;
           if(reserved.some(r=>x+origin.left+half+4>r.left&&x+origin.left-half-4<r.right&&bottom+origin.top>r.top&&top+origin.top<r.bottom))continue;
           const compact=primary&&density!=='major';
           const gap=compact?4:policy.gapX,vertical=compact?3:policy.gapY;
           if(result.some(q=>Math.abs(q.x-x)<q.half+half+gap&&
             top<Math.max(q.y+q.radius,q.y-q.offset+3)+vertical&&bottom>Math.min(q.y-q.radius,q.y-q.offset-3)-vertical))continue;
           if(reading)readings++;
           result.push({...p,x,y,reading,level,half,radius,offset});
           break;
         }
         if(result.length>=limit)break;
       }
       setPlaced(old=>old.length===result.length&&result.every((p,i)=>{
         const q=old[i];return q.reading===p.reading&&q.x===p.x&&q.y===p.y&&q.offset===p.offset&&q.lat===p.lat&&q.lon===p.lon&&q.level===p.level&&q.name===p.name&&q.id===p.id;
       })?old:result);
     };
     const invalidate=()=>{dirty=true;v.scene.requestRender();};
     const resize=new ResizeObserver(invalidate);
     const observe=()=>{resize.disconnect();resize.observe(canvas);map.querySelectorAll(panels).forEach(e=>resize.observe(e));invalidate();};
     const panelsChanged=new MutationObserver(records=>{
       if(records.some(r=>r.target===map||r.target instanceof Element&&r.target.matches('.explorer-search,.explorer-layer-menu')))observe();
     });
     panelsChanged.observe(map,{childList:true,subtree:true,attributeFilter:['open']});
     observe();
     const remove=v.scene.postRender.addEventListener(layout),end=cameraMotion(v).end.addEventListener(()=>{
       // Commit final anchor positions before removing the per-frame deltas.
       // Otherwise the browser can briefly paint the pre-flight coordinates.
       flying=false;dirty=true;
       flushSync(layout);
       reset();
     });
     layout();
     cleanup=()=>{reset();takeoff();remove();end();panelsChanged.disconnect();resize.disconnect();};
   });
   return()=>{stopped=true;cleanup?.();};
 },[ready,enabled,allCities,density,showValues,field,biggerUnit,focus?.placeId]);
 if(!enabled)return null;
 return <>
   <div ref={labelLayer} className={showValues?"city-weather-labels city-readings":"city-weather-labels"} data-field={showValues?field:undefined} aria-label={showValues?"主要城市"+name:"地名"}>
     {placed.map(p=>{
       const reading=p.reading&&showValues;
       const data=nativeEnabled&&reading?native.at(p):undefined,value=data?.current.temperature_2m;
       const sample=sampled.get(p);
       const approx=temperatures&&reading&&!Number.isFinite(value)?estimate?.(p.lat,p.lon):null;
       const temperature=typeof value==='number'&&Number.isFinite(value)?value:approx??null;
       const number=temperatures?temperature:sample?.value;
       const color=number==null?undefined:readoutColor(field,number);
       const hint=sample?[name+' '+sample.value.toFixed(sample.digits)+' '+sample.unit,forecastDate(sample.at)+' '+zoneLabel(sample.at),sample.model,
         field==='wind'?describeWind(sample):'',sample.stale?'旧缓存':'','网格插值'].filter(Boolean).join(' · '):
         temperatures?(approx!=null?'GFS 预报网格插值，非站点实测':data&&Number.isFinite(value)?new Date(data.time).toLocaleString()+' · 模型气温':'气温待更新'):
         name+'暂无网格读数';
       return <button data-role={p.role} data-place-id={p.id} data-lat={p.lat} data-lon={p.lon} data-rank={p.rank} key={p.id??(p.name+'/'+p.lat+'/'+p.lon)} className={'city-'+p.level+(reading?'':' city-name-only')} aria-current={(focus?.placeId!==undefined?focus.placeId===p.id:focus&&focus.lat===p.lat&&focus.lon===p.lon)?'location':undefined} data-stem={p.offset<0?'bottom':p.offset>0?'top':undefined}
         style={{transform:"translate3d("+p.x+"px,"+p.y+"px,0) translate(-50%,-50%)"}} onClick={()=>onPick(p,data)}
         title={[p.name,cityDetail(p)].filter(Boolean).join(' · ')+' · '+(reading?hint:'点击查看详情')}>
         <span>{p.name}</span>
         {reading&&<strong style={{color}}>{sample?
           <>{sample.value.toFixed(field==='pressure'?0:sample.digits)}<small>{sample.unit}</small></>:
           temperature===null?(data||forecast||!temperatures||native.note?'—':'···'):approx!=null?'≈'+Math.round(temperature)+'°':temperature.toFixed(1)+'°'}</strong>}
       </button>;
     })}
   </div>
   {(note||(nativeEnabled&&showValues&&native.note&&complete+modelCount<targets.length))&&<div className="city-weather-note" role="status">{note||native.note}</div>}
 </>;
}
