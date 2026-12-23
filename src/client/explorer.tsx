import {Hourly} from './hourly';
import {WeatherTimeline,useWeatherClock,timeKind} from './weather-timeline';
import {describeWind,fieldName,labelField,type ReadingMode} from './city-readings';
import {forecastDate,zoneLabel} from '../weather-time';
import {ForecastReading} from './forecast-reading';
import {useCityBrief} from './use-city-brief';
import {searchHeight} from './city-index';
import {FiBookOpen,FiArrowDown,FiMaximize2,FiMinimize2} from 'react-icons/fi';
import {forecastPoint} from '../forecast-point';
import {Compass} from './compass';
import {WindFlow,useWindMode} from './wind-flow';
import {windGradient} from './weather-render';
import {FiPause,FiPlay} from 'react-icons/fi';
import {cameraMotion} from './camera-motion';
import {FiThermometer,FiWind,FiRadio,FiCloud,FiDroplet,FiActivity,FiLayers,FiChevronUp,FiArrowLeft} from 'react-icons/fi';
import {pointExpiry} from '../weather-point';
import {AtlasStatistics} from './atlas-statistics';
import {useAtlas} from './use-atlas';
import {AtlasPanel,AtlasPoint,AtlasMarkers} from './atlas-panel';
import type {AtlasLayer,AtlasRecord} from '../atlas';
import type {PointWeather} from '../weather-point';
import {conditionLabel} from '../weather-code';
import {useSatellite} from './use-satellite';
import {SatellitePanel} from './satellite-panel';
import {PointLocation} from './point-location';
import {cityDetail,type PlaceDensity} from '../city-visibility';
import {CityWeather} from './city-weather';
import {useRadar} from './use-radar';
import {weatherFields,fieldGradient,tickPercent,type WeatherField} from './weather-palettes';
import {PlaceSearch} from './place-search';
import {useReferenceLayers} from './use-reference-layers';
import {replaceWeatherLayer} from './weather-transition';
import {cloudUpdateNote} from '../cloud-time';
import {useWeatherLayers} from './use-weather-layers';
import {useTerrainLayers} from './use-terrain-layers';
import React,{useEffect,useRef,useState,useMemo} from 'react';
import type {Viewer,ImageryLayer} from 'cesium';
import {flightSeconds,renderScale} from './camera-policy';

const CityBrief=React.lazy(()=>import('./city-brief'));
const Assistant=React.lazy(()=>import('./map-assistant'));
function centerPoint(v:Viewer,C:typeof import('cesium'),lat:number,lon:number,height:number,seconds:number){
  const destination=C.Cartesian3.fromDegrees(lon,lat,height);
  const camera=v.camera;
  camera.cancelFlight();
  const duration=flightSeconds(C.Cartesian3.distance(camera.positionWC,destination),height,seconds,v.scene.mode===C.SceneMode.SCENE3D);
  camera.flyTo({destination,duration,...(duration<seconds?{easingFunction:C.EasingFunction.SINUSOIDAL_IN_OUT}:{})});
  v.scene.requestRender();
}
export default function Explorer({onExpired,onExit,onLogout}:{onExpired:()=>void,onExit:()=>void,onLogout?:()=>void}) {
  const [assistant,setAssistant]=useState(false),[hasAssistant,mountAssistant]=useState(false);
  const assistantLaunch=useRef<HTMLButtonElement>(null);
  const assistantOpen=useRef(false);assistantOpen.current=assistant;
  const dismissAssistant=()=>{setAssistant(false);assistantLaunch.current?.focus({preventScroll:true});};
  const [infoOpen,setInfoOpen]=useState(false);
  const [progress,setProgress]=useState(''),[motion,setMotion]=useState('');
  const [statsOpen,setStatsOpen]=useState(false);
  const [mode,setMode]=useState<'weather'|'atlas'>('weather'),[atlasLayer,setAtlasLayer]=useState<AtlasLayer>('climate'),[atlasTaxon,setAtlasTaxon]=useState(1),[mineralFilter,setMineralFilter]=useState('all'),[atlasOpacity,setAtlasOpacity]=useState(.8),[atlasRecord,setAtlasRecord]=useState<AtlasRecord|null>(null);
  const container=useRef<HTMLDivElement>(null), viewer=useRef<Viewer|null>(null);
  const [ready,setReady]=useState(false),[error,setError]=useState(''),[clouds,setClouds]=useState(false),[cloudStrength,setCloudStrength]=useState(.6),[temperature,setTemperature]=useState(true),[wind,setWind]=useState(false),[boundaries,setBoundaries]=useState(true),[labels,setLabels]=useState(false),[opacity,setOpacity]=useState(.54),[cloudNote,setCloudNote]=useState(''),[height,setHeight]=useState(''),[selected,setSelected]=useState('');
  const [field,setField]=useState<WeatherField>('temperature'),[radarEnabled,setRadarEnabled]=useState(false),[citiesEnabled,setCitiesEnabled]=useState(true),[flat,setFlat]=useState(false),[baseMap,setBaseMap]=useState<'satellite'|'map'|'recent'>('satellite'),[baseNote,setBaseNote]=useState('');
  const [showBrief,setShowBrief]=useCityBrief();
  const [readingMode,setReadingMode]=useState<ReadingMode>(()=>{
    try{const mode=localStorage.getItem('ionize-city-values');if(mode==='temperature'||mode==='names')return mode;}catch{}
    return 'auto';
  });
  const [placeDensity,setPlaceDensity]=useState<PlaceDensity>(()=>{try{const value=localStorage.getItem('ionize-place-density');if(value==='major'||value==='standard'||value==='detailed')return value;}catch{}return 'standard';});
  useEffect(()=>{try{localStorage.setItem('ionize-place-density',placeDensity);}catch{}},[placeDensity]);
  const baseLayer=useRef<ImageryLayer|null>(null),baseCache=useRef<Partial<Record<'satellite'|'map',ImageryLayer>>>({});
  const weatherMode=mode==='weather'&&baseMap!=='recent';
  const timeline=weatherMode&&(wind||temperature)&&!clouds&&!radarEnabled;
  const clock=useWeatherClock(timeline);
  const timed=!!clock.painted;
  useEffect(()=>{if(assistant&&clock.playing)clock.toggle();},[assistant]);
  const radar=useRadar(viewer,ready,radarEnabled&&weatherMode);
  const previousMap=useRef<'map'|'satellite'>('satellite');
  const enterSatellite=()=>{
    if(baseMap==='recent')return;
    previousMap.current=baseMap;
    setStatsOpen(false);setBaseMap('recent');setMode('weather');
  };
  const choose=(value:WeatherField|'wind'|'radar'|'satellite')=>{setMode('weather');setTemperature(value!=='wind'&&value!=='radar'&&value!=='satellite');setWind(value==='wind');setRadarEnabled(value==='radar');setClouds(value==='satellite');if(value!=='wind'&&value!=='radar'&&value!=='satellite')setField(value);};
  const pickCity=(p:{id?:string|number;lat:number;lon:number;name?:string;local?:string;country?:string;parent?:string;role?:string;rank?:number},reading?:PointWeather)=>{setSelected('');setPicked({lat:p.lat,lon:p.lon,name:p.name,detail:cityDetail({...p,name:p.name||''}),rank:p.rank,placeId:p.role&&typeof p.id==='number'?p.id:undefined,reading});void import('cesium').then(C=>{const v=viewer.current;if(!v)return;v.entities.removeById('weather-point');v.entities.add({id:'weather-point',position:C.Cartesian3.fromDegrees(p.lon,p.lat),point:{pixelSize:10,color:C.Color.fromCssColorString('#7dd3fc'),outlineColor:C.Color.WHITE,outlineWidth:2}});centerPoint(v,C,p.lat,p.lon,Math.min(160000,v.camera.positionCartographic.height),1);});};
  const windLayer=useRef<ImageryLayer|null>(null),weatherLayer=useRef<ImageryLayer|null>(null),cloudLayer=useRef<ImageryLayer|null>(null);
  const [largePoint,setLargePoint]=useState(false);
  const [picked,setPicked]=useState<{lat:number,lon:number,name?:string,detail?:string,rank?:number,placeId?:number,reading?:PointWeather}|null>(null),[weatherResponse,setPointWeather]=useState<(PointWeather&{queryLat:number;queryLon:number})|null>(null),[pointError,setPointError]=useState(''),[pointLoading,setPointLoading]=useState(false);
  const [elevation,setElevation]=useState(false),[hillshade,setHillshade]=useState(false),[contours,setContours]=useState(false),[terrainOpacity,setTerrainOpacity]=useState(.75),[pointElevation,setPointElevation]=useState<number|null>(null),[elevationError,setElevationError]=useState('');
  const weatherEnabled=weatherMode&&(clouds||temperature||wind||radarEnabled||citiesEnabled),inspectEnabled=mode==='atlas'||weatherEnabled||elevation||hillshade||contours||baseMap==='recent',weatherEnabledRef=useRef(inspectEnabled),pointSequence=useRef(0);
  weatherEnabledRef.current=inspectEnabled;
  useEffect(()=>{if(!picked)setLargePoint(false);},[picked]);
  useEffect(()=>{if(!inspectEnabled){setPicked(null);viewer.current?.entities.removeById('weather-point');}},[inspectEnabled]);
  useEffect(()=>{
    if(!picked||!weatherEnabled||timed){setPointWeather(null);setPointError('');setPointLoading(false);return;}const abort=new AbortController(),sequence=++pointSequence.current;
    const cached=picked.reading && Date.now()<pointExpiry(picked.reading) ? picked.reading : null;
    setPointLoading(!cached);setPointError('');setPointWeather(cached?{...cached,queryLat:picked.lat,queryLon:picked.lon}:null);
    let validUntil=cached?pointExpiry(cached):0;
    let retry:ReturnType<typeof setTimeout>|undefined,busy=false;
    const update=async(attempt=0)=>{if(busy||abort.signal.aborted||Date.now()<validUntil)return;retry=undefined;busy=true;try{
      const response=await fetch(`/api/globe/point?v=3&lat=${picked.lat}&lon=${picked.lon}`,{signal:abort.signal,cache:'no-store'});
      if(response.status===401){onExpired();return;}const data=await response.json().catch(()=>({error:'天气服务暂不可用，请稍后重试'}));
      if(!response.ok){if(data.code==='POINT_UPDATING'&&attempt<3){retry=setTimeout(()=>void update(attempt+1),1000*(attempt+1));return;}throw Error(data.error||'天气数据暂不可用');}
      if(sequence===pointSequence.current){validUntil=pointExpiry(data);setPointWeather({...data,queryLat:picked.lat,queryLon:picked.lon});setPointError('');}
    }catch(error){if(!abort.signal.aborted&&sequence===pointSequence.current)setPointError(error instanceof Error?error.message:'天气数据暂不可用');}finally{busy=false;if(!retry&&!abort.signal.aborted&&sequence===pointSequence.current)setPointLoading(false);}};
    // Coalesce clicks, then refresh from the same cache used by city labels.
    const timer=setTimeout(()=>void update(),cached?Math.max(0,validUntil-Date.now()):120),interval=setInterval(()=>void update(),60000);
    return()=>{abort.abort();clearTimeout(timer);clearTimeout(retry);clearInterval(interval);};
  },[picked,weatherEnabled,timed]);
  useEffect(()=>{
    setPointElevation(null);setElevationError('');if(!picked)return;let cancelled=false;
    const timer=setTimeout(()=>{const data=terrain.data.current;if(!data)return;void data.point(picked.lat,picked.lon).then(value=>{if(!cancelled)setPointElevation(value);}).catch(error=>{if(!cancelled)setElevationError(error instanceof Error?error.message:'海拔数据暂不可用');});},200);
    return()=>{cancelled=true;clearTimeout(timer);};
  },[picked]);
  useEffect(()=>{const frame=requestAnimationFrame(()=>{viewer.current?.resize();viewer.current?.scene.requestRender();});return()=>cancelAnimationFrame(frame);},[picked,assistant]);
  const opacityRef=useRef(opacity),cloudStrengthRef=useRef(cloudStrength);opacityRef.current=opacity;cloudStrengthRef.current=cloudStrength;
  const restack=()=>{const v=viewer.current;if(!v)return;for(const item of [weatherLayer,cloudLayer,windLayer,terrain.layer,atlas.imagery])if(item.current&&v.imageryLayers.contains(item.current))v.imageryLayers.raiseToTop(item.current);v.scene.requestRender();};
  const exitButton=useRef<HTMLButtonElement>(null),exitCallback=useRef(onExit);
  exitCallback.current=()=>{
    const menu=container.current?.parentElement?.querySelector('details[open]') as HTMLDetailsElement|null;
    if(menu){menu.open=false;return;}
    if(assistant){dismissAssistant();return;}
    if(infoOpen){setInfoOpen(false);return;}
    if(statsOpen){setStatsOpen(false);return;}
    if(picked&&largePoint&&matchMedia('(max-width:800px)').matches){setLargePoint(false);return;}
    if(picked){closePoint();return;}
    onExit();
  };
  useEffect(()=>{
    const previous=document.activeElement;
    exitButton.current?.focus({preventScroll:true});
    const exit=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!event.defaultPrevented&&!event.isComposing){event.preventDefault();exitCallback.current();}};
    window.addEventListener('keydown',exit);
    return()=>{window.removeEventListener('keydown',exit);if(previous instanceof HTMLElement && previous.isConnected)previous.focus({preventScroll:true});};
  },[]);
  useEffect(()=>{
    let cancelled=false;let cleanup: (()=>void)|undefined;
    const css=document.createElement('link');css.rel='stylesheet';css.href='/dist/cesium/Widgets/widgets.css';document.head.append(css);
    void (async()=>{
      const C=await import('cesium');if(cancelled||!container.current)return;
      C.Ion.defaultAccessToken='';
      const fallback=new C.ImageryLayer(new C.UrlTemplateImageryProvider({
        url:'/dist/cesium/Assets/Textures/NaturalEarthII/{z}/{x}/{reverseY}.jpg',
        tilingScheme:new C.GeographicTilingScheme(),maximumLevel:2,enablePickFeatures:false,
      }));
      const v=new C.Viewer(container.current,{baseLayer:fallback,msaaSamples:1,contextOptions:{webgl:{powerPreference:'high-performance'}},baseLayerPicker:false,geocoder:false,homeButton:false,sceneModePicker:false,navigationHelpButton:false,animation:false,timeline:false,fullscreenButton:false,infoBox:false,selectionIndicator:false,requestRenderMode:true,maximumRenderTimeChange:Infinity});viewer.current=v;
      v.useBrowserRecommendedResolution=false;
      // Keep Cesium's built-in attribution dialog and all provider links.
      const creditLink=v.container.querySelector<HTMLElement>('.cesium-credit-expand-link');
      if(creditLink){
        creditLink.textContent='数据署名';
        creditLink.title='地图来源与署名 · Data attribution';
      }
      const credits=v.container.querySelector<HTMLElement>('.cesium-credit-lightbox');
      if(credits){
        credits.setAttribute('aria-label','地图数据来源');
        const title=credits.querySelector('.cesium-credit-lightbox-title');
        if(title)title.textContent='地图数据来源';
        credits.querySelector('.cesium-credit-lightbox-close')?.setAttribute('aria-label','关闭数据署名');
        // Cesium handles Escape and restores focus. Keep Tab in its modal,
        // including when the visible provider list changes during tile loads.
        credits.addEventListener('keydown',event=>{
          if(event.key!=='Tab')return;
          const links=credits.querySelectorAll<HTMLElement>('a[href], [tabindex="0"]');
          if(!links.length)return;
          const first=links[0],last=links[links.length-1];
          if(document.activeElement===(event.shiftKey?first:last)){
            event.preventDefault();
            (event.shiftKey?last:first).focus();
          }
        });
      }
      // Record consecutive camera frames only. A stationary tile upload after
      // the last movement is not part of the animation.
      const frameTimes:number[]=[];
      const motionEvents=cameraMotion(v);
      let animating=false,background=false;
      const resolution=()=>{
        const dpr=window.devicePixelRatio||1;
        const next=renderScale(v.container.clientWidth,v.container.clientHeight,dpr);
        if(v.resolutionScale!==next)v.resolutionScale=next;
      };
      const startMove=cameraMotion(v).start.addEventListener(()=>{
        frameTimes.length=0;animating=true;background=document.hidden;
        // Reduce transient tile refinement while flying. Restore full detail when settled.
        v.scene.globe.maximumScreenSpaceError=5;
      });
      const recordFrame=v.scene.postRender.addEventListener(()=>{
        if(!animating)return;
        if(document.hidden)background=true;
        if(!motionEvents.hasFrame())return;
        frameTimes.push(performance.now());
      });
      const endMove=cameraMotion(v).end.addEventListener(()=>{
        v.scene.globe.maximumScreenSpaceError=2;
        v.scene.requestRender();
        animating=false;
        const frames=frameTimes.length,elapsed=frameTimes[frames-1]-frameTimes[0];
        if(!background&&frames>2&&elapsed>=150){
          const deltas=frameTimes.slice(1).map((t,i)=>t-frameTimes[i]).sort((a,b)=>a-b);
          const p95=Math.round(deltas[Math.ceil(.95*deltas.length)-1]);
          setMotion('上次移动 · '+Math.round(1000*(frames-1)/elapsed)+' FPS · '+frames+' 帧 · P95 '+p95+' ms');
        }else if(background)setMotion('');
      });
      resolution();
      const viewport=new ResizeObserver(()=>{if(!v.isDestroyed()){resolution();v.resize();v.scene.requestRender();}});
      viewport.observe(v.container);
      if(v.scene.skyBox)v.scene.skyBox.show=false;
      v.scene.backgroundColor=C.Color.fromCssColorString('#050e1a');
      // Keep the previous imagery ready for reverse zoom and short pans.
      v.scene.globe.tileCacheSize=220;
      v.scene.globe.preloadSiblings=false;
      v.scene.globe.baseColor=C.Color.fromCssColorString('#183950');
      v.scene.screenSpaceCameraController.minimumZoomDistance=100;
      v.scene.screenSpaceCameraController.maximumZoomDistance=50000000;
      v.scene.globe.maximumScreenSpaceError=2;
      v.camera.setView({destination:C.Cartesian3.fromDegrees(103.82,1.35,21000000)});
      try{const saved=JSON.parse(sessionStorage.getItem('ionize-explore-camera')||'null');if(saved&&[saved.lon,saved.lat,saved.height].every(Number.isFinite))v.camera.setView({destination:C.Cartesian3.fromDegrees(saved.lon,saved.lat,Math.max(100,Math.min(50000000,saved.height)))});}catch{}
      const move=()=>{const p=v.camera.positionCartographic;setHeight(p.height>1000?`${(p.height/1000).toLocaleString('zh-CN',{maximumFractionDigits:p.height<10000?1:0})} km`:`${p.height.toFixed(0)} m`);try{sessionStorage.setItem('ionize-explore-camera',JSON.stringify({lon:C.Math.toDegrees(p.longitude),lat:C.Math.toDegrees(p.latitude),height:p.height}));}catch{}};
      const remove=cameraMotion(v).end.addEventListener(move);move();
      const click=new C.ScreenSpaceEventHandler(v.scene.canvas);
      click.setInputAction((e:{position:import('cesium').Cartesian2})=>{const point=v.camera.pickEllipsoid(e.position,v.scene.globe.ellipsoid);if(!point)return;const cart=C.Cartographic.fromCartesian(point),lat=C.Math.toDegrees(cart.latitude),lon=C.Math.toDegrees(cart.longitude);setSelected(`${lat.toFixed(3)}°, ${lon.toFixed(3)}°`);
        if(weatherEnabledRef.current&&!assistantOpen.current){setSelected('');setPicked({lat,lon});const height=v.camera.positionCartographic.height;requestAnimationFrame(()=>{if(!v.isDestroyed()){v.resize();v.camera.flyTo({destination:C.Cartesian3.fromDegrees(lon,lat,height),duration:.5});}});v.entities.removeById('weather-point');v.entities.add({id:'weather-point',position:point,point:{pixelSize:10,color:C.Color.fromCssColorString('#7dd3fc'),outlineColor:C.Color.WHITE,outlineWidth:2,disableDepthTestDistance:Number.POSITIVE_INFINITY}});v.scene.requestRender();}},C.ScreenSpaceEventType.LEFT_CLICK);
      cleanup=()=>{viewport.disconnect();remove();startMove();recordFrame();endMove();click.destroy();motionEvents.dispose();v.destroy();viewer.current=null;};
      setReady(true);
      try {
        const imagery=await C.ArcGisMapServerImageryProvider.fromUrl('https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer',{enablePickFeatures:false,maximumLevel:19});
        if(cancelled)return;const satellite=v.imageryLayers.addImageryProvider(imagery,1);
        baseCache.current.satellite=satellite;
        satellite.show=!baseCache.current.map?.show;
        if(satellite.show)baseLayer.current=satellite;
        v.scene.requestRender();
      }catch{if(!cancelled)setError('卫星底图暂不可用，可切换简洁地图');}
    })().catch(reason=>{
      if(cancelled)return;
      const network=!navigator.onLine||/module|import|fetch|network/i.test(String(reason?.message||''));
      setError(network?'地图组件下载失败，请检查网络后重试。':'地图未能启动，请检查浏览器的 WebGL 支持。');
    });
    return()=>{cancelled=true;cleanup?.();css.remove();};
  },[]);
  useEffect(()=>{
    const v=viewer.current;if(!ready||!v)return;let stopped=false;setBaseNote('');
    void (async()=>{const baseKind=baseMap==='recent'?'satellite':baseMap;let layer=baseCache.current[baseKind];if(!layer&&baseKind==='satellite'){if(baseCache.current.map)baseCache.current.map.show=false;return;}if(!layer){const C=await import('cesium');if(stopped||v.isDestroyed())return;const provider=new C.UrlTemplateImageryProvider({url:'https://tile.openstreetmap.org/{z}/{x}/{y}.png',maximumLevel:19,enablePickFeatures:false,credit:new C.Credit('<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>',true)});provider.errorEvent.addEventListener(()=>{if(!stopped)setBaseNote('部分地图瓦片暂不可用，可切换卫星影像');});layer=v.imageryLayers.addImageryProvider(provider,1);baseCache.current.map=layer;}if(stopped)return;for(const [key,item] of Object.entries(baseCache.current))if(item){item.show=key===baseKind;item.saturation=baseMap==='recent'?.15:1;item.brightness=baseMap==='recent'?.6:1;}baseLayer.current=layer;v.scene.requestRender();})().catch(()=>{if(!stopped)setBaseNote('底图切换失败，请稍后重试');});return()=>{stopped=true;};
  },[ready,baseMap]);
  useEffect(()=>{
    const v=viewer.current;
    if(!ready||!clouds||!weatherMode||!v)return;
    const abort=new AbortController();
    let revision='',busy=false,finish:(()=>void)|undefined;
    setCloudNote('');
    async function update(){
      if(busy||document.hidden||abort.signal.aborted||!v)return;
      busy=true;
      try{
        const res=await fetch('/api/globe/clouds',{signal:AbortSignal.any([abort.signal,AbortSignal.timeout(24000)])});
        if(res.status===401){onExpired();return;}
        if(!res.ok)throw Error('Cloud service unavailable');
        const meta=await res.json();
        if(!meta?.revision||abort.signal.aborted)return;
        if(revision!==meta.revision){
          const C=await import('cesium');
          const image=await C.SingleTileImageryProvider.fromUrl(meta.texturePath,{
            rectangle:C.Rectangle.MAX_VALUE,credit:'Contains modified EUMETSAT data · Live Cloud Maps'
          });
          if(abort.signal.aborted||v.isDestroyed())return;
          finish?.();
          const prior=cloudLayer.current;
          cloudLayer.current=v.imageryLayers.addImageryProvider(image);
          if(prior)finish=replaceWeatherLayer(v,prior,cloudLayer.current,()=>true,()=>cloudStrengthRef.current);
          else cloudLayer.current.alpha=cloudStrengthRef.current;
          revision=meta.revision;restack();
        }
        setCloudNote('EUMETSAT · 约 3 小时更新 · '+cloudUpdateNote(meta));
      }catch{
        if(!abort.signal.aborted)setCloudNote(revision?'云图更新延迟 · 保留上个版本':'卫星云图暂不可用，稍后重试');
      }finally{busy=false;}
    }
    const visible=()=>{if(!document.hidden)void update();};
    void update();
    const timer=setInterval(()=>void update(),15*60000);
    document.addEventListener('visibilitychange',visible);
    return ()=>{
      abort.abort();clearInterval(timer);finish?.();
      document.removeEventListener('visibilitychange',visible);
      if(!v.isDestroyed()&&cloudLayer.current){v.imageryLayers.remove(cloudLayer.current);v.scene.requestRender();}
      cloudLayer.current=null;
    };
  },[ready,clouds,weatherMode]);
  const windStyle=useWindMode(),windStats=useRef<HTMLSpanElement>(null);
  const dynamicWind=wind&&weatherMode&&windStyle.mode!=='static';
  const cityField=labelField(readingMode,wind,temperature,field);
  const showValues=citiesEnabled&&weatherMode&&readingMode!=='names';
  const {note,estimate,vectors,activeGrid,cityLayer,windMode,selectWindMode,windFrame,windStatus,windTiming}=useWeatherLayers(viewer,ready,temperature&&weatherMode,wind&&weatherMode,opacityRef,weatherLayer,windLayer,restack,onExpired,clock,field,dynamicWind,weatherEnabled,
    showValues&&wind&&readingMode==='temperature');
  const visibleLayer=cityLayer?.target===clock.painted&&cityLayer.field===labelField('auto',wind,temperature,field)?cityLayer:undefined;
  const layerHere=!timed&&weatherMode&&picked?visibleLayer?.at(picked.lat,picked.lon):undefined;
  const compactNote=
    note.includes('正在加载')?'天气色层加载中…':note;
  useEffect(()=>{if(weatherLayer.current)weatherLayer.current.alpha=opacity;viewer.current?.scene.requestRender();},[opacity]);
  useEffect(()=>{if(cloudLayer.current)cloudLayer.current.alpha=cloudStrength;viewer.current?.scene.requestRender();},[cloudStrength]);
  const referenceNote=useReferenceLayers(viewer,ready,boundaries,labels);
  const terrain=useTerrainLayers(viewer,ready,{elevation,hillshade,contours},terrainOpacity,onExpired,restack);
  const recent=useSatellite(viewer,ready,baseMap==='recent',onExpired,restack);
  const atlas=useAtlas(viewer,ready,mode==='atlas',atlasLayer,atlasTaxon,mineralFilter,atlasOpacity,picked,onExpired);
  const zoom=async(factor:number)=>{const C=await import('cesium'),v=viewer.current;if(!v)return;const p=v.camera.positionCartographic;v.camera.cancelFlight();v.camera.flyTo({destination:C.Cartesian3.fromRadians(p.longitude,p.latitude,Math.max(100,Math.min(50000000,p.height*factor))),orientation:{heading:v.camera.heading,pitch:v.camera.pitch,roll:v.camera.roll},duration:.38});};
  // React runs the network effect after painting. A new place must never
  // inherit the last point's readings for that first frame.
  const pointWeather=!timed&&weatherEnabled&&picked&&weatherResponse?.queryLat===picked.lat&&weatherResponse.queryLon===picked.lon?weatherResponse:null;
  const showCity=showBrief&&picked?.placeId!==undefined;
  const estimatePoint=useMemo(()=>!timed&&picked&&weatherEnabled&&!pointWeather?forecastPoint(activeGrid.current,picked.lat,picked.lon):null,[timed,picked,pointWeather,weatherEnabled,note,estimate]);
  const metric=(key:string,digits=1)=>{const value=(pointWeather||estimatePoint)?.current[key];return typeof value==='number'&&Number.isFinite(value)?value.toFixed(digits):'—';};
  const closePoint=()=>{setPicked(null);viewer.current?.entities.removeById('weather-point');viewer.current?.scene.requestRender();};
  const condition=()=>conditionLabel(pointWeather?.current.weather_code)||'暂无天气状况';
  const selectedWeather=useMemo(()=>picked&&pointWeather&&pointWeather.queryLat===picked.lat&&pointWeather.queryLon===picked.lon?{...picked,weather:pointWeather}:null,[picked,pointWeather]);
  const fields=[['体感温度','apparent_temperature','°C',1],['相对湿度','relative_humidity_2m','%',0],['风速 · 10 m','wind_speed_10m','m/s',1],['风向 · 来向','wind_direction_10m','°',0],['阵风 · 10 m','wind_gusts_10m','m/s',1],['海平面气压','pressure_msl','hPa',1],['降水 · 统计时段','precipitation','mm',1],['总云量','cloud_cover','%',0]] as const;
  const primary=baseMap==='recent'?'卫星时光':mode==='atlas'?'自然图谱':wind?'风场':radarEnabled?'天气雷达':temperature?weatherFields[field].label:clouds?'卫星云图':baseMap==='map'?'地图':'卫星影像';
  const radarTime=weatherMode&&radarEnabled?radar.frames[radar.index]?.time:undefined;
  return <div className={'explorer'+(assistant?' explorer--assistant':picked?' explorer--details':'')+(mode==='atlas'?' explorer--atlas':'')+(baseMap==='recent'?' explorer--satellite':'')}><div className="explorer-map">
    <div ref={container} className="explorer-canvas"/>
    {dynamicWind&&vectors&&<WindFlow viewer={viewer} sample={vectors} dense={windStyle.mode==='dense'} paused={windStyle.paused} overlay={temperature} onUnavailable={windStyle.unavailable} report={windStats}/>}
    {ready&&<Compass viewer={viewer} flat={flat}/>}
    <CityWeather estimate={weatherEnabled?estimate:undefined} density={placeDensity} selectedWeather={selectedWeather} viewer={viewer} ready={ready} enabled={(baseMap!=='recent'&&citiesEnabled)||labels} forecast={timed} field={cityField} layer={visibleLayer} focus={picked} showValues={showValues} onProgress={setProgress} onPick={pickCity} onExpired={onExpired}/>
    <PlaceSearch onExpired={onExpired} onPick={p=>{setPicked(p);setSelected('');void import('cesium').then(C=>{const v=viewer.current;if(!v)return;v.entities.removeById('weather-point');v.entities.add({id:'weather-point',position:C.Cartesian3.fromDegrees(p.lon,p.lat),point:{pixelSize:12,color:C.Color.fromCssColorString('#7dd3fc'),outlineColor:C.Color.WHITE,outlineWidth:2}});const height=searchHeight(p);centerPoint(v,C,p.lat,p.lon,height,1.2);});}}/>
    <div className="atlas-mode-switch" role="group" aria-label="探索模式"><button aria-pressed={mode==='weather'&&baseMap!=='recent'} onClick={()=>{setStatsOpen(false);setMode('weather');if(baseMap==='recent'){setBaseMap(previousMap.current);}}}>天气探索</button><button aria-pressed={mode==='atlas'&&!statsOpen} onClick={()=>{setStatsOpen(false);setMode('atlas');if(baseMap==='recent')setBaseMap(previousMap.current);}}>自然图谱</button><button aria-pressed={baseMap==='recent'} onClick={enterSatellite}>卫星时光</button><button aria-pressed={statsOpen} onClick={()=>{setMode('atlas');if(baseMap==='recent')setBaseMap(previousMap.current);setStatsOpen(true);closePoint();}}>物种名录</button></div>
    {mode==='atlas'&&<>{!statsOpen&&<AtlasPanel layer={atlasLayer} onLayer={k=>{setAtlasLayer(k);setAtlasRecord(null);}} taxon={atlasTaxon} onTaxon={v=>{setAtlasTaxon(v);setAtlasRecord(null);}} filter={mineralFilter} onFilter={v=>{setMineralFilter(v);setAtlasRecord(null);}} opacity={atlasOpacity} onOpacity={setAtlasOpacity} note={atlas.note} records={atlas.records} recordNote={atlas.recordNote} onRefresh={atlas.refresh} onStats={()=>{setStatsOpen(true);closePoint();}}/>}{atlas.records&&<AtlasMarkers viewer={viewer} records={atlas.records.records} onPick={r=>{setAtlasRecord(r);pickCity(r);}}/>}</>}
    {weatherMode&&<nav className="weather-dock" aria-label="天气图层快速切换">{(['temperature','wind','radar','satellite','humidity','pressure','cloud'] as const).map((value,i)=><button key={value} aria-pressed={value==='wind'?wind:value==='radar'?radarEnabled:value==='satellite'?clouds:temperature&&field===value} onClick={()=>choose(value)}><span>{React.createElement([FiThermometer,FiWind,FiRadio,FiCloud,FiDroplet,FiActivity,FiLayers][i],{'aria-hidden':true})}</span>{value==='wind'?'风场':value==='radar'?'雷达':value==='satellite'?'卫星云图':weatherFields[value].label}</button>)}</nav>}
    {timeline&&ready&&<WeatherTimeline clock={clock} wind={wind}/>}
    {weatherMode&&radarEnabled&&<section className="radar-timeline" aria-label="雷达历史回放"><div><button disabled={radar.frames.length<2} onClick={()=>radar.setPlaying(!radar.playing)} aria-label={radar.playing?'暂停雷达回放':'播放雷达历史'}>{radar.playing?'Ⅱ':'▶'}</button><strong>降水雷达</strong><time>{radar.frames[radar.index]?new Date(radar.frames[radar.index].time*1000).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}):'加载中…'}</time><span>过去 2 小时</span></div><input aria-label="雷达历史时间" type="range" min="0" max={Math.max(0,radar.frames.length-1)} value={radar.index} disabled={!radar.frames.length} onChange={e=>{radar.setPlaying(false);radar.setIndex(+e.target.value);}}/><p>{radar.error||'帧生成时间 · 每 10 分钟一帧 · 回放每秒前进一帧'}<br/>覆盖因地区而异，空白不代表无降水 · <a href="https://www.rainviewer.com/" target="_blank" rel="noreferrer">RainViewer ↗</a></p></section>}
    <button type="button" ref={assistantLaunch} className="ai-launch" aria-label="AI 助手" aria-expanded={assistant} disabled={!ready} onClick={()=>{
      if(assistant){dismissAssistant();return;}
      mountAssistant(true);setAssistant(true);setInfoOpen(false);setStatsOpen(false);
      const menu=container.current?.parentElement?.querySelector('details[open]') as HTMLDetailsElement|null;if(menu)menu.open=false;
    }}><svg viewBox="0 0 24 24" aria-hidden="true" width="20" height="20"><path fill="currentColor" d="M10 2Q11 11 20 12Q11 13 10 22Q9 13 0 12Q9 11 10 2ZM19 0Q19.5 4.5 24 5Q19.5 5.5 19 10Q18.5 5.5 14 5Q18.5 4.5 19 0Z"/></svg>AI<span> 助手</span></button>
    <button ref={exitButton} className="explorer-exit" type="button" onClick={onExit} title="返回地球（Esc）"><FiArrowLeft aria-hidden/> 返回地球 <kbd>Esc</kbd></button>
    {onLogout&&<button className="explorer-logout" type="button" onClick={onLogout}>退出登录</button>}
    <div className="explorer-tools" role="group" aria-label="叠加图层">
      <details className="explorer-layer-menu"><summary>图层 <span>{[...(weatherMode?[clouds,temperature,wind,radarEnabled,citiesEnabled]:[]),boundaries,labels,elevation,hillshade,contours].filter(Boolean).length || ''}</span></summary><div className="explorer-layer-options">
      {weatherMode&&<><div className="layer-section-title">天气显示</div><label><input type="checkbox" checked={citiesEnabled} onChange={e=>setCitiesEnabled(e.target.checked)}/>主要城市天气</label>
      {citiesEnabled&&<label>城市读数<select aria-label="城市读数" value={readingMode} onChange={e=>{
        const value=e.target.value as ReadingMode;setReadingMode(value);
        try{localStorage.setItem('ionize-city-values',value);}catch{}
      }}><option value="auto">跟随图层</option><option value="temperature">固定气温</option><option value="names">仅地名</option></select></label>}
      <label><input type="checkbox" checked={clouds} onChange={e=>setClouds(e.target.checked)}/>近实时云图</label>
      <label><input type="checkbox" checked={temperature} onChange={e=>{setTemperature(e.target.checked);setRadarEnabled(false);}}/>{weatherFields[field].label}</label>
      <label><input type="checkbox" checked={wind} onChange={e=>setWind(e.target.checked)}/>风速 / 风向</label>
      {wind&&<label>风场网格<select aria-label="风场网格" value={windMode} onChange={e=>selectWindMode(e.target.value as typeof windMode)}>
        <option value="auto">自动精细</option><option value="global">全球 IFS</option><option value="gfs">GFS 省流</option></select></label>}
      {wind&&<label>风场样式<select aria-label="风场样式" value={windStyle.mode} onChange={e=>windStyle.select(e.target.value as 'dense'|'normal'|'static')}><option value="normal">流线</option><option value="dense">细密流线</option><option value="static">静态箭头</option></select></label>}
      {clouds&&<label title="只改变显示强弱，不代表云的物理厚度">云层叠加强度<input aria-label="云层叠加强度" type="range" min="0" max="1" step="0.05" value={cloudStrength} onChange={e=>setCloudStrength(+e.target.value)}/><span>{Math.round(cloudStrength*100)}%</span></label>}
      {(temperature||wind)&&<label>天气透明度<input type="range" min="0.1" max="0.9" step="0.05" value={opacity} onChange={e=>setOpacity(+e.target.value)}/></label>}
      </>}<div className="layer-section-title">地形与参考</div>
      <label><input type="checkbox" checked={elevation} onChange={e=>setElevation(e.target.checked)}/>海拔着色</label>
      <label><input type="checkbox" checked={hillshade} onChange={e=>setHillshade(e.target.checked)}/>地形阴影</label>
      <label><input type="checkbox" checked={contours} onChange={e=>setContours(e.target.checked)}/>等高线</label>
      {(elevation||hillshade||contours)&&<label>地形叠加强度<input aria-label="地形叠加强度" type="range" min="0.1" max="1" step="0.05" value={terrainOpacity} onChange={e=>setTerrainOpacity(+e.target.value)}/><span>{Math.round(terrainOpacity*100)}%</span></label>}
      <label><input type="checkbox" checked={boundaries} onChange={e=>setBoundaries(e.target.checked)}/>地理界线</label>
      <label><input type="checkbox" checked={labels} onChange={e=>setLabels(e.target.checked)}/>地名</label>
      <label className="brief-layer-pref"><input type="checkbox" aria-label="城市简介" checked={showBrief} onChange={e=>setShowBrief(e.target.checked)}/>城市简介</label>
      <label>地名密度<select aria-label="地名密度" value={placeDensity} onChange={e=>{setPlaceDensity(e.target.value as PlaceDensity);if(!citiesEnabled)setLabels(true);}}><option value="major">主要城市</option><option value="standard">标准</option><option value="detailed">详细</option></select></label>
      <p className="layer-hint">优先显示大城市和行政中心，放大后显示区县和乡镇。</p>
      <p className="layer-hint">各层可同时开启 · 再点“图层”收起</p>
      </div></details>
      <select aria-label="地图底图" value={baseMap} onChange={e=>{const value=e.target.value as 'satellite'|'map'|'recent';if(value==='recent')enterSatellite();else setBaseMap(value);}}><option value="satellite">卫星影像</option><option value="map">简洁地图</option><option value="recent">卫星时光台 · CDSE</option></select>
      <button aria-pressed={flat} onClick={()=>{void import('cesium').then(C=>{const v=viewer.current;if(!v)return;const p=v.camera.positionCartographic;const destination=C.Cartesian3.fromRadians(p.longitude,p.latitude,p.height);const remove=v.scene.morphComplete.addEventListener(()=>{remove();if(!v.isDestroyed()){v.camera.setView({destination});v.scene.requestRender();}});if(flat)v.scene.morphTo3D(.8);else v.scene.morphTo2D(.8);setFlat(!flat);});}}>{flat?'3D 地球':'2D 地图'}</button>
      <button onClick={()=>void zoom(.5)} aria-label="放大">＋</button><button onClick={()=>void zoom(2)} aria-label="缩小">－</button>
      <button onClick={()=>{void import('cesium').then(C=>viewer.current?.camera.flyTo({destination:C.Cartesian3.fromDegrees(103.82,1.35,21000000),duration:1.5}));}}>全球</button>
    </div>
    {baseMap==='recent'&&<SatellitePanel sat={recent}/>}
    {statsOpen&&ready&&<AtlasStatistics viewer={viewer} initialLayer={atlasLayer==='plants'?'plants':'animals'} onExpired={onExpired} onClose={()=>setStatsOpen(false)} onPick={r=>{setStatsOpen(false);setMode('atlas');setAtlasLayer(r.layer);setAtlasRecord(r);pickCity(r);}}/>}
    <div className={weatherMode&&radarEnabled?"explorer-info explorer-info--radar":"explorer-info"} >
      <button className="map-info-toggle" aria-expanded={infoOpen} onClick={()=>setInfoOpen(!infoOpen)}>{ready?height:'正在加载地图…'}{progress&&showValues&&<small className="reading-progress">{progress}</small>}{wind&&weatherMode&&windStatus&&<small className="pocket-grid">{windStatus}</small>}<span>图层信息 <FiChevronUp/></span></button>
      {infoOpen&&<div className="map-info-more">{!ready?'加载卫星底图…':'滚轮或双指缩放 · 点击地名查看详情'}
      </div>}
      {error&&<div role="alert">{error}{!ready&&<button type="button" onClick={()=>location.reload()}>重新加载</button>}</div>}{baseNote&&<div>{baseNote}</div>}
      {weatherMode&&clouds&&<div>{cloudNote||'加载云图…'}</div>}
      {weatherMode&&(temperature||wind)&&<>{(infoOpen||/不可用|失败|旧缓存|加载|绘制|备用数据/.test(note))&&<div role="status">{infoOpen?note:compactNote}</div>}{temperature&&<div className="weather-legend"><strong>{weatherFields[field].label} <small>{weatherFields[field].unit}</small></strong><div className="weather-scale" style={{background:fieldGradient(field)}}/><div className="weather-ticks scalar-ticks" data-unit={weatherFields[field].unit}>{weatherFields[field].ticks.map((t,i)=>
        <span key={t} style={{left:tickPercent(field,i)+'%'}}>{t}{i===0&&<i> {weatherFields[field].unit}</i>}</span>)}</div></div>}{wind&&<div className="weather-legend legend-wind"><div className="wind-control"><strong>风速 <small>m/s · {dynamicWind?'流线随风向移动':'箭头指向下风向'}</small></strong>{dynamicWind&&<button type="button" disabled={!vectors} aria-label={windStyle.paused?'播放风场动画':'暂停风场动画'} title={windStyle.paused?'继续流线移动':'暂停流线移动'} onClick={()=>windStyle.setPaused(!windStyle.paused)}>{windStyle.paused?<FiPlay/>:<FiPause/>}{windStyle.paused?'播放流线':'暂停流线'}</button>}</div>
        {(!temperature||!dynamicWind)&&<><div className="weather-scale" style={{background:windGradient}}/><div className="weather-ticks scalar-ticks"><span style={{left:0}}>0<i> m/s</i></span><span style={{left:'33.333%'}}>10</span><span style={{left:'66.666%'}}>20</span><span style={{left:'100%'}}>30+</span></div></>}
        {windStatus&&<div className={'wind-source'+(windFrame?' fine':'')}><span aria-hidden="true"/>{windStatus}</div>}
        {windStyle.failed&&<div>此设备当前使用静态箭头</div>}</div>}</>}
      {infoOpen&&<div className="map-info-more">
      {motion&&<div>{motion}</div>}
      {wind&&windTiming&&<div className="wind-readout">{windTiming}</div>}
      {dynamicWind&&<div className="wind-meta"><span ref={windStats}/><div>10 米高度风场 · 轨迹为预报矢量插值，移动速度仅示意风力大小。</div></div>}
      <a className="weather-data-link" href={mode==='atlas'?'/data/atlas-attribution.html':'/data/weather-attribution.html'} target="_blank" rel="noreferrer">数据来源、精度与更新频率 ↗</a>
      {weatherMode&&citiesEnabled&&<div>{!showValues?'仅显示地名。':cityField!=='temperature'?'城市标注取自地图'+fieldName(cityField)+'网格。点位资料采用独立预报模式。':timed?'≈ 为所选时刻的 GFS 网格估算。':'城市点位 · Open-Meteo，≈ 为当前 GFS 网格估算，局地温差可能较大。'}<br/>地名 · IONIZE 地名库 / GeoNames</div>}
      {(boundaries||labels)&&<div>{referenceNote||'界线：Natural Earth · 地名：Natural Earth / GeoNames'}</div>}
      {(elevation||hillshade||contours)&&<><div>{terrain.error||'Mapzen 地形 · 多源 DEM，精度因区域而异'}</div>{elevation&&<><div className="terrain-scale"/><div>海底　0　500　1,500　3,000　5,000+ m</div></>}{contours&&<div>放大显示等高线 · 等高距 20–500 m · 粗线为 5 倍等高距</div>}{hillshade&&<div>地形阴影为固定光照示意</div>}</>}
      </div>}
      {infoOpen&&inspectEnabled&&!picked&&<div>{mode==='atlas'?'点击地图查看分类；点击图标查看记录':<>点击地图，查看海拔{weatherEnabled?'与天气':''}详情</>}</div>}{selected&&!picked&&<div>{selected} · WGS84</div>}
    </div></div>
    {hasAssistant&&<React.Suspense fallback={<aside className="ai-drawer ai-wait">正在打开地图助手…</aside>}>
      <Assistant viewer={viewer} open={assistant} onClose={dismissAssistant} onExpired={onExpired}
        state={{forecast:timed,wind:dynamicWind,windFrame:weatherMode&&wind?windFrame:undefined,grid:weatherMode&&(temperature||wind)?activeGrid.current:[],description:primary,
          point:picked?{lat:picked.lat,lon:picked.lon,name:picked.name,detail:picked.detail,elevation:pointElevation,weather:selectedWeather?.weather}:undefined,
          time:timed?new Date(clock.painted).toISOString():baseMap==='recent'?recent.state.scene?.acquiredAt:radarTime?new Date(radarTime*1000).toISOString():undefined,
          layers:[baseMap==='satellite'?'Static land imagery basemap (not live clouds)':baseMap==='recent'?'Dated satellite acquisition':'Cartographic basemap',primary,mode==='atlas'?atlasLayer:'',weatherMode&&temperature?weatherFields[field].label:'',
            timed?timeKind(clock.painted,clock.base)+' · Model valid '+new Date(clock.painted).toISOString():'',weatherMode&&wind?'10m wind '+windStyle.mode:'',weatherMode&&(temperature||wind)?note:'',weatherMode&&clouds?'Satellite cloud overlay: '+cloudNote:'Cloud imagery off',
            weatherMode&&radarEnabled?'RainViewer '+radar.error:'',elevation?'DEM':'',hillshade?'hillshade':'',contours?'contours':''].filter(Boolean)}}/>
    </React.Suspense>}
    {picked&&!assistant&&<aside className={'weather-details'+(largePoint?' weather-details-large':'')} key={picked.placeId??picked.lat+'/'+picked.lon} aria-label="点位详情">
      <header className="weather-details-heading"><div><span className="weather-eyebrow">{picked.detail&&picked.detail!=='WGS84'?picked.detail:'点位观测'}</span><h2>{picked.name||'点位详情'}</h2></div>
        <button type="button" className="point-size" aria-label={largePoint?'缩小点位详情':'展开点位详情'} aria-expanded={largePoint}
          onClick={()=>setLargePoint(v=>!v)}>{largePoint?<FiMinimize2/>:<FiMaximize2/>}</button>
        <button type="button" onClick={closePoint} aria-label="关闭点位详情">×</button>
      </header>
      {showCity&&<button type="button" className="brief-jump" onClick={()=>{
        const target=document.getElementById('city-brief');
        target?.focus({preventScroll:true});
        target?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
      }}><FiBookOpen/>城市简介<FiArrowDown/></button>}
      <p className="weather-coordinates">{Math.abs(picked.lat).toFixed(4)}° {picked.lat>=0?'N':'S'}　{Math.abs(picked.lon).toFixed(4)}° {picked.lon>=0?'E':'W'}</p>
      {mode==='atlas'&&<AtlasPoint onExpired={onExpired} layer={atlasLayer} value={atlas.pointClass} note={atlas.pointNote} record={atlasRecord&&atlasRecord.layer===atlasLayer&&atlasRecord.lat===picked.lat&&atlasRecord.lon===picked.lon?atlasRecord:null}/>}
      {layerHere&&<section className="map-reading-strip" aria-label="当前位置的图层读数">
        <div><span>地图 · {fieldName(layerHere.field)}</span><strong>{layerHere.value.toFixed(layerHere.digits)} <small>{layerHere.unit}</small></strong></div>
        {layerHere.field==='wind'&&<p>{describeWind(layerHere)}</p>}
        <small>{layerHere.model} · {forecastDate(layerHere.at)} {zoneLabel(layerHere.at)}{layerHere.stale?' · 旧缓存':''}</small>
      </section>}
      {weatherEnabled&&<Hourly lat={picked.lat} lon={picked.lon} wind={wind} clock={timeline?clock:undefined}
        resize={open=>{if(matchMedia('(max-width:800px)').matches)setLargePoint(open);}}/>}
      {timed?<ForecastReading field={field} at={clock.painted} base={clock.base} blocks={activeGrid.current} frame={wind?windFrame:undefined} wind={wind} lat={picked.lat} lon={picked.lon}/>:
        <div className="weather-point-status" role="status" aria-live="polite">{pointLoading?'正在获取该点天气…':pointError||(pointWeather?(layerHere?'点位天气 · ':'')+new Date(pointWeather.time).toLocaleString()+' · 模型有效时间':'')}</div>}
      {estimatePoint&&<section className="weather-estimate" aria-label="网格天气估算">
        <div className="weather-temperature"><span>≈ {metric('temperature_2m')}</span><span>°C</span><p>GFS {estimatePoint.step}° · 地表上方 2 m 气温估算</p></div>
        <dl className="weather-metrics">{fields.filter(([,key])=>estimatePoint.current[key]!=null).map(([label,key,unit,digits])=><div key={key}><dt>{label}</dt><dd>{metric(key,digits)}<small>{unit}</small></dd></div>)}</dl>
        <div className="weather-detail-note">模型有效时间 {new Date(estimatePoint.time).toLocaleString()}<br/>网格插值，不能反映局地地形与微气候。{estimatePoint.stale?'当前图层使用旧缓存。':''}</div>
        <a className="weather-source" href="/data/weather-attribution.html" target="_blank" rel="noreferrer">NOAA GFS · 数据说明 ↗</a>
      </section>}
      {pointWeather&&<><div className="weather-temperature"><span>{metric('temperature_2m')}</span><span>°C</span><p>空气温度 · 地表上方 2 m，非水温</p></div>
        <dl className="weather-metrics">{fields.map(([label,key,unit,digits])=><div key={key}><dt>{label}</dt><dd>{metric(key,digits)}<small>{unit}</small></dd></div>)}</dl>
        <div className="weather-detail-note">天气状况：{condition()}（{metric('weather_code',0)}）<br/>降水统计时段：{typeof pointWeather.current.interval==='number'?pointWeather.current.interval/60:'—'} 分钟<br/>模型取样：{pointWeather.sampleLatitude.toFixed(4)}°, {pointWeather.sampleLongitude.toFixed(4)}°<br/>原生模型气温，未按地形海拔二次修正。非水温，非测站实测。</div>
        <a className="weather-source" href="https://open-meteo.com/" target="_blank" rel="noreferrer">Weather data by Open-Meteo ↗</a></>}
      {showCity&&picked.placeId!=null&&<React.Suspense fallback={<div id="city-brief" role="status">正在载入城市简介…</div>}>
        <CityBrief id={picked.placeId} lat={picked.lat} lon={picked.lon} onPick={pickCity} key={picked.placeId}/>
      </React.Suspense>}
      <PointLocation key={picked.lat+','+picked.lon} lat={picked.lat} lon={picked.lon} known={picked.name&&picked.detail!=='WGS84'?picked.name:undefined} onExpired={onExpired}/>
      <section className="point-elevation" aria-label="海拔详情"><span>地形海拔</span><strong>{pointElevation===null?'—':Math.round(pointElevation).toLocaleString()}<small>m</small></strong><p role="status">{elevationError||(pointElevation===null?'正在读取海拔…':pointElevation<0?'低于海平面；海域为海底地形，非水面高度。':'DEM 高程估计；水域不表示水深或实时水位。')}</p><a href="/data/terrain-attribution.html" target="_blank" rel="noreferrer">Mapzen · 数据来源与精度 ↗</a></section>
    </aside>}
  </div>;
}
