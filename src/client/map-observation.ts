import type {Viewer} from 'cesium';
import {windFromDegrees,windBearingText,windMotion} from '../wind-bearing';
import {windLabel,sampleWind,type WindFrame} from '../wind-grid';
import {gridsForHour} from './weather-sequence';
import {containsGridPoint,forecastSampler,type ForecastBlock} from '../forecast-block';
import {distanceKm,footprint,selectionRect,shortCoords,type Position,type Rect,type Selection} from '../map-mcp';
import {cityOverview} from './city-overview';
import type {PointWeather} from '../weather-point';

export type Layers={forecast?:boolean;layers:string[];description:string;grid:ForecastBlock[];windFrame?:WindFrame;time?:string;wind:boolean;
  point?:Position & {name?:string;weather?:PointWeather;elevation?:number|null;detail?:string}};
type XY={x:number;y:number};
export type Target={kind:Selection;rect?:Rect;point?:XY};
type Location=Position & {row:number;col:number};
const round=(n:number|null,precision=1)=>n===null||!Number.isFinite(n)?null:+n.toFixed(precision);

export function gridReadings(blocks:ForecastBlock[],grid:Location[],windFrame?:WindFrame){
  if(!blocks.length&&!windFrame)return;
  const temp=forecastSampler(blocks,'temperature'),pressure=forecastSampler(blocks,'pressure'),
    humidity=forecastSampler(blocks,'humidity'),cloud=forecastSampler(blocks,'cloud');
  let fine=0;
  let centerSample:{lat:number;lon:number;validUTC:string;model:string;windSpeedMps:number;
    windFromDeg:number|null;windFromZh:string;flowToDeg:number|null;flowToZh:string|null}|undefined;
  const windFromDeg:(number|null)[]=[];
  const rows=grid.map(p=>{
    const {lat,lon}=p,t=temp(lat,lon);
    const high=windFrame&&sampleWind(windFrame,lat,lon),velocity=high||t;
    if(high)fine++;
    if(velocity.u===null&&velocity.v===null&&t.temperature===null)return null;
    const from=windFromDegrees(velocity.u,velocity.v);
    const degrees=from==null?null:Math.round(from)%360;
    windFromDeg.push(degrees);
    if(p.row===3&&p.col===3&&velocity.wind!=null){
      const local=blocks.find(b=>containsGridPoint(b,lat,(lon+360)%360))
        ??blocks.find(b=>b.key==='world');
      if(high&&windFrame||local)centerSample={
        lat,lon,validUTC:high&&windFrame?new Date(windFrame.valid).toISOString():local!.time,
        model:high&&windFrame?windLabel(windFrame.model):'GFS '+local!.step+'°',
        windSpeedMps:round(velocity.wind)!,windFromDeg:degrees,windFromZh:from==null?'静风':windBearingText(from),...windMotion(from)
      };
    }
    return [p.row,p.col,lat,lon,round(velocity.u),round(velocity.v),round(velocity.wind),round(pressure(lat,lon).temperature),
      round(t.temperature),round(humidity(lat,lon).temperature,0),round(cloud(lat,lon).temperature,0)];
  }).filter((r):r is NonNullable<typeof r>=>!!r);
  if(!rows.length)return;
  const pressureCells=rows.filter(r=>r[7]!=null).sort((a,b)=>a[7]!-b[7]!);
  const windCells=rows.filter(r=>r[6]!=null).sort((a,b)=>b[6]!-a[6]!);
  const cold=pressureCells[0],hot=pressureCells.at(-1);
  const stats={samples:rows.length,windModel:windFrame&&fine?windLabel(windFrame.model):undefined,
    pressureRangeHpa:cold&&hot?[cold[7],hot[7]]:undefined,
    lowestPressureSample:cold?{lat:cold[2],lon:cold[3],hPa:cold[7]}:undefined,
    peakSampleMps:windCells[0]?.[6],resolution:[...new Set(blocks.map(b=>b.step))]};

  const times=Array.from(new Set(blocks.map(b=>b.time))).sort();
  const detail=windFrame&&fine?{model:windLabel(windFrame.model),via:'Open-Meteo',count:fine,
    runUTC:new Date(windFrame.run).toISOString(),validUTC:new Date(windFrame.valid).toISOString()}:undefined;
  return {centerSample,windFromDeg,
    windConvention:'windFromDeg parallels rows. Wind origin in degrees clockwise from true north. Report centre wind as centerSample.windFromZh (windFromDeg), moving towards flowToZh (flowToDeg), as shown by arrows. Use centerSample.model for the numerical weather model and centerSample.validUTC as forecast time. Calm at or below 0.2 m/s has no direction.',
    source:detail&&!blocks.length?'10 m model wind only. Other fields unavailable for this selected valid time.':detail?'Wind uses the native model in windGrid, bilinear components at 10 m. Other fields and any missing wind samples use NOAA GFS. Forecast, not observations.':
      'NOAA GFS, spatial interpolation. Indicative, not station readings.',windGrid:detail,validUTC:detail?.validUTC||times[0],stats,
    blocks:blocks.map(b=>({stepDegrees:b.step,west:b.west,north:b.north,validUTC:b.time,downloaded:b.fetchedAt,stale:!!b.stale||Date.now()-Date.parse(b.fetchedAt)>3600000})),
    columns:'row from top, column from left, lat, lon, eastward u10 m/s, northward v10 m/s, wind10 m/s, MSLP hPa, T2m C, RH2m %, total cloud %',rows};
}
export function needsPressureOrScalars(query:string){
  return /气压|气温|温度|湿度|云量|气旋|台风|风暴|低压|涡旋|旋涡|漩涡|天气系统|这是什么|pressure|temperature|humidity|cloud cover|cyclone|typhoon|storm|what is this/i.test(query);
}

// Only a weather tool call on a high-resolution wind-only forecast can enter
// here. Request just the selected-hour GFS blocks that contain sampled points.
export async function forecastFields(points:Position[],valid:number,abort:AbortSignal,expired:()=>void,read:typeof fetch=fetch){
  if(!points.length||!Number.isFinite(valid))return [];
  const keys=new Set<string>();
  for(const {lat,lon} of points){
    keys.add(Math.floor(((lon%360)+360)%360/20)+'-'+Math.min(8,Math.floor((lat+90)/20)));
  }
  const signal=AbortSignal.any([abort,AbortSignal.timeout(16000)]);
  signal.throwIfAborted();
  return gridsForHour(keys.size<=4?[...keys]:[],valid,async url=>{
    const response=await read(url,{signal,priority:'low'});
    if(response.status===401)expired();
    return response;
  });
}
function nearCities(center:Position){
  return cityOverview.map(p=>({name:p.name,local:p.local,country:p.country,rank:p.rank,distanceKm:round(distanceKm(p,center))!}))
    .sort((a,b)=>a.distanceKm-b.distanceKm).slice(0,4);
}
// These are broad terms for discovering regional bulletins only, never reverse geocoding.
export function searchRegion(p:Position,nearest:{local:string;country:string;distanceKm:number}|undefined){
  const {lat,lon}=p;
  if(nearest&&nearest.distanceKm<90)return nearest.local+' '+nearest.country;
  if(lat>=44&&lat<=62&&lon>=140&&lon<164)return 'Sea of Okhotsk Kuril Islands North Pacific';
  if(lat>22&&lat<57&&lon>=139&&lon<180)return 'Northwest Pacific Japan';
  if(lat>30&&lat<52&&lon>126&&lon<142)return 'Japan Korea';
  if(lat>0&&lat<25&&lon>106&&lon<121)return 'South China Sea';
  if(lat>0&&lat<=25&&lon>=121&&lon<180)return 'Western North Pacific';
  if(lat<0&&lat>=-40&&lon>90&&lon<180)return 'Australia South Pacific';
  if(nearest&&nearest.distanceKm<400)return nearest.local+' '+nearest.country;
  if(lon<-121||lon>155)return lat>0?'North Pacific':'South Pacific';
  if(lon>-70&&lon<-15)return lat>0?'North Atlantic':'South Atlantic';
  if(lon>40&&lon<110&&lat<20)return 'Indian Ocean';
  return '';
}

function crop(viewer:Viewer,rect:Rect,wind:boolean,signal?:AbortSignal){
  const source=viewer.scene.canvas,w=source.clientWidth,h=source.clientHeight;
  return new Promise<string|undefined>(resolve=>{
    if(signal?.aborted||!w||!h)return resolve(undefined);
    let off=()=>{};
    const finish=(image?:string)=>{off();clearTimeout(timeout);signal?.removeEventListener('abort',cancel);resolve(image);};
    const cancel=()=>finish(),timeout=setTimeout(cancel,1800);
    signal?.addEventListener('abort',cancel,{once:true});
    off=viewer.scene.postRender.addEventListener(()=>{
      off();
      if(signal?.aborted||viewer.isDestroyed()||w!==source.clientWidth||h!==source.clientHeight)return finish();
      const canvas=document.createElement('canvas');
      const ratio=Math.min(1080/Math.max(rect.width,rect.height),source.width/w,source.height/h);
      canvas.width=Math.max(1,Math.round(rect.width*ratio));canvas.height=Math.max(1,Math.round(rect.height*ratio));
      try{
        const ctx=canvas.getContext('2d',{alpha:false});
        if(!ctx)return finish();
        function copy(layer:HTMLCanvasElement){
          const rx=layer.width/w,ry=layer.height/h;
          ctx!.drawImage(layer,rect.x*rx,rect.y*ry,rect.width*rx,rect.height*ry,0,0,canvas.width,canvas.height);
        }
        // Only the two map canvases can enter the JPEG. No page or browser capture.
        copy(source);
        if(wind)viewer.container.parentElement?.querySelector('canvas.wind-flow')?.dispatchEvent(new CustomEvent('ionize:wind-crop',{detail:copy}));
        let url=canvas.toDataURL('image/jpeg',.88);
        if(url.length>675000)url=canvas.toDataURL('image/jpeg',.62);
        finish(url.length<675000&&url.startsWith('data:image/jpeg;base64,')?url:undefined);
      }catch{finish();}
    });
    viewer.scene.requestRender();
  });
}
export async function observe(viewer:Viewer,state:Layers,target:Target,wantCrop:boolean,signal?:AbortSignal){
  const C=await import('cesium');
  if(viewer.isDestroyed()||viewer.scene.mode===C.SceneMode.MORPHING)throw Error('请等地图切换完成再选取。');
  const {scene,camera}=viewer,canvas=scene.canvas,w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)throw Error('请先打开地图。');
  const rect=target.rect||{x:0,y:0,width:w,height:h};
  const focus=target.point||{x:rect.x+rect.width/2,y:rect.y+rect.height/2};
  const pixel=new C.Cartesian2();
  function pick(x:number,y:number):Position|undefined{
    pixel.x=x;pixel.y=y;
    const p=camera.pickEllipsoid(pixel,scene.globe.ellipsoid);
    if(!p)return;
    const cart=C.Cartographic.fromCartesian(p);
    return {lat:+C.Math.toDegrees(cart.latitude).toFixed(5),lon:+C.Math.toDegrees(cart.longitude).toFixed(5)};
  }
  const pinned=target.kind!=='view';
  const samples:Location[]=[];
  for(let row=0;row<=6;row++)for(let col=0;col<=6;col++){
    const p=pick(rect.x+rect.width*col/6,rect.y+rect.height*row/6);
    if(p)samples.push({...p,row,col});
  }
  const mid=pick(focus.x,focus.y);
  const alt=samples.slice().sort((a,b)=>(a.row-3)**2+(a.col-3)**2-(b.row-3)**2-(b.col-3)**2)[0];
  const center=mid||(target.kind!=='point'&&alt?{lat:alt.lat,lon:alt.lon}:undefined);
  if(!center)throw Error('选区没有覆盖地表，请在地球上重新选择。');
  const caption=shortCoords(center);
  const ref=state.point;
  const exact=ref&&distanceKm(ref,center)<.1?ref:undefined;
  const capturedUTC=new Date().toISOString();
  const heading=scene.mode===C.SceneMode.SCENE3D?C.Math.toDegrees(camera.heading):0;
  // Freeze the data reference from the frame the user selected. Never consult an old point panel.
  const valid=state.forecast?Date.parse(state.time||''):undefined;
  const blocks=valid===undefined?state.grid:state.grid.filter(b=>Date.parse(b.time)===valid);
  const windFrame=valid===undefined||state.windFrame?.valid===valid?state.windFrame:undefined;
  const weatherTime=windFrame?new Date(windFrame.valid).toISOString():blocks[0]?.time;
  const labels=Array.from(viewer.container.parentElement?.querySelectorAll<HTMLElement>('.city-weather-labels button[data-lat]')||[]);
  const places=labels.map(el=>{
    const p={lat:Number(el.dataset.lat),lon:Number(el.dataset.lon)};
    const px=C.SceneTransforms.worldToWindowCoordinates(scene,C.Cartesian3.fromDegrees(p.lon,p.lat));
    if(!px||px.x<rect.x||px.y<rect.y||px.x>rect.x+rect.width||px.y>rect.y+rect.height||el.style.visibility==='hidden')return;
    return {...p,name:el.querySelector('span')?.textContent?.slice(0,72),distanceKm:round(distanceKm(center,p))!,rank:Number(el.dataset.rank)};
  }).filter((p):p is NonNullable<typeof p>=>!!p).sort((a,b)=>a.distanceKm-b.distanceKm).slice(0,14);
  let nearest:ReturnType<typeof nearCities>|undefined;
  const cities=()=>nearest??=nearCities(center);
  const projection=scene.mode===C.SceneMode.SCENE3D?'3D':'2D';
  const heightM=Math.round(camera.positionCartographic.height);
  const positions=target.kind==='point'?[{...center,row:3,col:3}]:samples;
  let grid:ReturnType<typeof gridReadings>;
  const image=wantCrop?await crop(viewer,rect,state.wind,signal):undefined;
  signal?.throwIfAborted();
  return {
    kind:target.kind,caption,image,rect,hasGrid:!!blocks.length||!!windFrame,capturedUTC,center,time:state.time||weatherTime,description:state.description,
    getView:()=>({target:target.kind,center,centerSampled:!!mid,approximateFootprint:footprint(samples),
      imageFocusPercent:[Math.round((focus.x-rect.x)*100/rect.width),Math.round((focus.y-rect.y)*100/rect.height)],
      projection,headingDeg:round(heading),cameraHeightM:heightM,
      activeLayers:state.layers,capturedUTC,layerTime:state.time||weatherTime,searchRegion:searchRegion(center,cities()[0])}),
    getPlaces:()=>({visibleLabels:places,nearestReferenceCities: cities(),point:exact?.name,scope:pinned?'selection':'screen'}),
    async readWeather(query:string,abort:AbortSignal,expired:()=>void){
      if(valid!==undefined&&windFrame&&!blocks.length&&needsPressureOrScalars(query)){
        try{
          const extra=await forecastFields(positions,valid,abort,expired);
          const sampled=gridReadings(extra,positions,windFrame);
          if(sampled)return {...sampled,source:sampled.source+' GFS scalar fields were requested for this exact valid hour, independently of the visible wind layer.'};
        }catch{
          abort.throwIfAborted();
          // Unavailable scalars must not replace the actual wind with a different time.
        }
      }
      return grid??=gridReadings(blocks,positions,windFrame);
    },
    getPoint:async(abort:AbortSignal)=>{
      if(target.kind!=='point')return;
      const info={...center,name:exact?.name,place:exact?.detail,elevation:exact?.elevation};
      if(state.forecast)return {...info,validUTC:state.time,weather:gridReadings(blocks,[{...center,row:3,col:3}],windFrame)??'no data at selected model time'};
      if(exact?.weather)return {...info,weather:exact.weather};
      const response=await fetch('/api/globe/point?v=3&lat='+center.lat+'&lon='+center.lon,{cache:'no-store',signal:abort});
      if(!response.ok)return {...info,weather:'not available'};
      const value=await response.json();
      return {...info,weather:value};
    }
  };
}
export type Observation=Awaited<ReturnType<typeof observe>>;
export function pointTarget(point:XY,w:number,h:number):Target{
  return {kind:'point',rect:selectionRect(point,point,w,h,true),point};
}
