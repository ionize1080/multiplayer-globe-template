import {useEffect,useState} from 'react';
import {cellKey,sampleConditions,type ConditionsTile} from '../observatory-conditions';
import {stations,type StationFeed,type StationWeather} from '../home-stations';
import type {Location} from './nearby';
import type {Profile} from './city-brief';

const shelf=new Map<string,{at:number;tile:ConditionsTile}>();
const ttl=300000;
export type CurrentConditions={weather?:StationWeather;failed:boolean;zone?:string};

// One weather request is shared by the globe card and its open city panel.
// A single tile also serves nearby cities. Never reuse readings across cells.
export function useHomeConditions(place?:Location,feed?:StationFeed):CurrentConditions{
 const id=place?.id,station=id?feed?.cities[id]:undefined;
 const featured=stations.find(s=>s.id===id);
 const key=place&&!station?cellKey(place):'';
 const [last,setLast]=useState<ConditionsTile>(),[unavailable,fail]=useState('');
 const [timezone,setZone]=useState<{id:number;zone:string}>();
 useEffect(()=>{
  if(!id||featured)return;
  let mounted=true;
  void import('./city-index').then(({readPlaces})=>readPlaces<Record<number,Profile>>('profiles/'+id%512))
   .then(rows=>{if(mounted&&rows[id]?.[7])setZone({id,zone:rows[id][7]});}).catch(()=>{});
  return ()=>{mounted=false;};
 },[id,featured]);
 useEffect(()=>{
  if(!key)return;
  const abort=new AbortController();
  let timer=0,busy=false;
  fail('');
  async function load(){
   if(busy||document.hidden||abort.signal.aborted)return;
   clearTimeout(timer);
   const cached=shelf.get(key);
   const due=cached?cached.at+ttl-Date.now():0;
   if(cached&&due>0){
    setLast(cached.tile);timer=window.setTimeout(load,due);
    return;
   }
   busy=true;
   try{
    const response=await fetch('/api/observatory/conditions?v=2&cell='+key,{
      credentials:'omit',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(12000)])});
    if(!response.ok)throw Error();
    const tile=await response.json() as ConditionsTile;
    if(tile.key!==key||!Array.isArray(tile.values))throw Error();
    if(abort.signal.aborted)return;
    shelf.delete(key);shelf.set(key,{at:Date.now(),tile});
    while(shelf.size>8)shelf.delete(shelf.keys().next().value!);
    fail('');setLast(tile);
   }catch{if(!abort.signal.aborted)fail(key);}
   finally{
    busy=false;
    if(!abort.signal.aborted)timer=window.setTimeout(load,shelf.get(key)!==cached?ttl:30000);
   }
  }
  document.addEventListener('visibilitychange',load);
  void load();
  return ()=>{abort.abort();clearTimeout(timer);document.removeEventListener('visibilitychange',load);};
 },[key]);
 const tile=shelf.get(key)?.tile??(last?.key===key?last:undefined);
 const weather=station||(tile&&place?sampleConditions(tile,place):undefined);
 const failed=!!key&&(unavailable===key||!!tile&&!weather);
 return {weather:weather&&failed?{...weather,stale:true}:weather,failed,
  zone:featured?.zone||(id&&timezone?.id===id?timezone.zone:undefined)};
}
