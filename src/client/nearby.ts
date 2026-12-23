import {useEffect,useMemo,useState} from 'react';
import {cityReferenceKeys,type CityPlace} from '../city-visibility';
import {distanceKm} from '../map-mcp';
import {readPlaces} from './city-index';
import {cityOverview} from './city-overview';

export type Location={lat:number;lon:number;id?:number;name?:string};
export type Neighbour=CityPlace & {id:number;country:string};
export type NearRow=[number,string,string,number,number,number,string,number,string,string];
export const unpackNear=([id,name,country,lat,lon,rank,role,population,local,parent]:NearRow):Neighbour=>
  ({id,name,country,lat,lon,rank,role,population,local,parent});

export function nearbyKeys({lat,lon}:Location){
  const width=Math.min(40,7/Math.max(.1,Math.cos(lat*Math.PI/180)));
  return cityReferenceKeys({north:lat+7,south:lat-7,west:lon-width,east:lon+width});
}
const major:Neighbour[]=cityOverview.filter(p=>p.role!=='region'&&p.role!=='district'&&p.role!=='zone');
export function closestPlaces(target:Location,regional:Neighbour[]){
  const rows=[];
  for(const p of major.concat(regional)){
    if(p.id===target.id||p.name===target.name)continue;
    const km=distanceKm(target,p);
    if(target.id&&(km<=4||km>700))continue;
    // On a city card prefer a larger neighbour when travel distances are
    // similar. A pin dropped on the globe always returns raw distance order.
    const score=target.id?km*(1+Math.max(0,p.rank-3)*.13):km;
    rows.push({p,km,score});
  }
  rows.sort((a,b)=>a.score-b.score||a.p.rank-b.p.rank||a.p.id-b.p.id);
  const selected:typeof rows=[];
  for(const r of rows){
    if(selected.some(t=>t.p.id===r.p.id||t.p.name===r.p.name&&distanceKm(t.p,r.p)<40))continue;
    selected.push(r);
    if(selected.length===(target.id?3:4))break;
  }
  return selected.sort((a,b)=>a.km-b.km);
}

const pages=new Map<string,Promise<Neighbour[]>>();
function localCandidates(key:string){
  const prior=pages.get(key);
  if(prior)return prior;
  const request=readPlaces<{near?:string[]}>('index','low').then(async info=>{
    const names=key.split('|').filter(k=>info.near?.includes(k));
    const results=await Promise.allSettled(names.map(k=>readPlaces<NearRow[]>('near/'+k,'low')));
    if(results.some(r=>r.status==='rejected'))pages.delete(key);
    return results.flatMap(r=>r.status==='fulfilled'?r.value.map(unpackNear):[]);
  }).catch(()=>{pages.delete(key);return [];});
  pages.set(key,request);
  if(pages.size>8)pages.delete(pages.keys().next().value!);
  return request;
}
export function useNearby({lat,lon,id,name}:Location){
  const key=nearbyKeys({lat,lon}).join('|');
  const [data,setData]=useState<{key:string;rows:Neighbour[]}>();
  useEffect(()=>{
    let active=true;
    const finish=(rows:Neighbour[])=>{if(active){setData({key,rows});active=false;}};
    // Stop late pages from moving a button under the visitor's pointer.
    const timeout=setTimeout(()=>finish([]),1250);
    void localCandidates(key).then(finish);
    return ()=>{active=false;clearTimeout(timeout);};
  },[key]);
  return useMemo(()=>data?.key===key?closestPlaces({id,lat,lon,name},data.rows):null,[data,key,id,lat,lon,name]);
}
