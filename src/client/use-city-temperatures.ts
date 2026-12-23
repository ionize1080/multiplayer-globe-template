import {useEffect, useRef, useState} from 'react';
import {weatherLocation, pointExpiry, type PointWeather, type NativeWeatherPoint} from '../weather-point';

type Location = NonNullable<ReturnType<typeof weatherLocation>>;
type Coordinates = Pick<Location,'lat'|'lon'>;

export function orderedLocations(places:Coordinates[]) {
  const unique = new Map<string,Location>();
  for (const p of places) {
    const location = weatherLocation(p.lat,p.lon);
    if (location) unique.set(location.key,location);
  }
  return [...unique.values()];
}

export class CityCache {
  private entries = new Map<string,PointWeather>();
  put(p:NativeWeatherPoint) {
    const key = weatherLocation(p.lat,p.lon)?.key;
    if (!key || !Number.isFinite(Date.parse(p.weather.fetchedAt))) return;
    const old = this.entries.get(key);
    if(old&&pointExpiry(old)>=pointExpiry(p.weather)&&Date.parse(old.fetchedAt)>=Date.parse(p.weather.fetchedAt))return;
    this.entries.delete(key);
    this.entries.set(key,p.weather);
    if (this.entries.size > 512) this.entries.delete(this.entries.keys().next().value!);
  }
  get(p:Coordinates) {
    const entry = this.entries.get(weatherLocation(p.lat,p.lon)?.key || '');
    return entry && Date.now()<pointExpiry(entry) ? entry : undefined;
  }
}

// Changes to the view replace the queue, never cancel an overlapping batch.
// Keep leases and quota bounded even when the camera is flying between cities.
export function createCityQueue(cache:CityCache, changed:(note:string)=>void, expired:()=>void, nativeLimit=Infinity) {
  let visible:Location[]=[], active=0, blockedUntil=0, first=true, stopped=false;
  const pending=new Set<string>(), retryAt=new Map<string,number>();
  const abort=new AbortController();
  let timer:ReturnType<typeof setTimeout>, settledAt=0, offlineUntil=0;
  let lastPrimary=new Set<string>();
  let reducedUntil=0;
  const primaryLocations=()=>new Set(visible.slice(0,Date.now()<reducedUntil?Math.min(nativeLimit,3):nativeLimit).map(p=>p.key));
  const schedule=(ms:number)=>{
    clearTimeout(timer);
    if(!stopped) timer=setTimeout(pump,ms);
  };
  function pump(){
    if(stopped || active>=2 || !visible.length || document.hidden) return;
    const now=Date.now();
    if(Math.max(settledAt,offlineUntil)>now)return schedule(Math.max(settledAt,offlineUntil)-now);
    const needed=visible.filter(p=>!pending.has(p.key)&&!cache.get(p));
    if(!needed.length){if(!active)changed('');return;}
    const limited=blockedUntil>now;
    // The queue is already sorted by importance. Outside the priority group,
    // reuse D1 hits and the local GFS sampler instead of consuming a point per town.
    const primary=primaryLocations();
    const ready=needed.filter(p=>(retryAt.get(p.key)||0)<=now);
    const priority=ready.filter(p=>primary.has(p.key));
    const cacheOnly=limited||!priority.length;
    const group=(cacheOnly?ready:priority).slice(0,first?12:24);
    if(!group.length) {
      if(needed.length) schedule(Math.max(1,Math.min(...needed.map(p=>retryAt.get(p.key)!))-now));
      else if(!active) changed('');
      return;
    }
    group.forEach(p=>pending.add(p.key));
    active++;
    const delay=first?120:70;
    first=false;
    void load(group,cacheOnly);
    if(active<2 && needed.length>group.length) schedule(delay);
  }
  async function load(group:Location[],cacheOnly:boolean){
    const params=new URLSearchParams({points:group.map(p=>p.lat+','+p.lon).join(';')});
    if(cacheOnly)params.set('cache','only');
    try {
      const r=await fetch('/api/globe/city-points?'+params,{signal:AbortSignal.any([abort.signal,AbortSignal.timeout(18000)]),cache:'no-store',priority:'high'});
      if(stopped) return;
      if(r.status===401){stopped=true;expired();return;}
      if(!r.ok){
        const limited=r.status===429;
        if(limited&&!cacheOnly)blockedUntil=Date.now()+Math.min(86400,Math.max(60,Number(r.headers.get('Retry-After'))||60))*1000;
        else offlineUntil=Date.now()+(limited?60000:15000);
        changed(limited?'城市气温查询已限流，稍后重试':'部分城市气温暂不可用，稍后重试');
        return;
      }
      const data=await r.json() as {points:NativeWeatherPoint[];retryAfter?:number;priorityLimit?:number};
      if(stopped) return;
      for(const p of data.points) cache.put(p);
      const now=Date.now();
      if(data.priorityLimit===3){
        reducedUntil=now+86400000-now%86400000;
        lastPrimary=primaryLocations();
      }
      if(data.retryAfter)blockedUntil=Math.max(blockedUntil,now+data.retryAfter*1000);
      // A limited response still contains every matching D1 hit. Check the
      // remaining pages as well, without rechecking failed cities on each zoom.
      const retry=blockedUntil>now?Math.min(blockedUntil,now+300000):now+(cacheOnly?300000:1800);
      for(const p of group) {
        if(!cache.get(p)) retryAt.set(p.key,!cacheOnly&&now<reducedUntil&&!lastPrimary.has(p.key)?now+300000:retry);
        else retryAt.delete(p.key);
      }
      changed(blockedUntil>Date.now()&&visible.some(p=>!cache.get(p))?'部分气温待更新 · 已保留可用数据':'');
    } catch {
      if(!stopped){offlineUntil=Date.now()+15000;changed('天气连接中断，稍后重试');}
    } finally {
      active--;
      group.forEach(p=>pending.delete(p.key));
      if(!stopped) schedule(0);
    }
  }
  const refresh=()=>{if(!document.hidden) schedule(0);};
  document.addEventListener('visibilitychange',refresh);
  const interval=setInterval(refresh,60000);
  return {
    show(places:Coordinates[]){
      visible=orderedLocations(places);
      if(!visible.length){clearTimeout(timer);return;}
      const primary=primaryLocations();
      if(blockedUntil<=Date.now())for(const key of primary)if(!lastPrimary.has(key))retryAt.delete(key);
      lastPrimary=primary;
      for(const [key,time] of retryAt) if(time<=Date.now()) retryAt.delete(key);
      settledAt=Date.now()+(first?0:280);
      schedule(0);
    },
    stop(){stopped=true;clearTimeout(timer);clearInterval(interval);abort.abort();document.removeEventListener('visibilitychange',refresh);}
  };
}

export function useCityTemperatures(places:Coordinates[],enabled:boolean,onExpired:()=>void,selected?:NativeWeatherPoint|null){
  const [cache]=useState(()=>new CityCache());
  const expired=useRef(onExpired);
  expired.current=onExpired;
  const [,redraw]=useState(0),[note,setNote]=useState('');
  const queue=useRef<ReturnType<typeof createCityQueue>>();
  useEffect(()=>{if(selected){cache.put(selected);redraw(n=>n+1);}},[selected]);
  useEffect(()=>{
    setNote('');
    if(!enabled)return;
    const q=createCityQueue(cache,message=>{setNote(message);redraw(n=>n+1);},()=>expired.current(),10);
    queue.current=q;
    return ()=>{q.stop();queue.current=undefined;};
  },[enabled]);
  const keys=places.map(p=>p.lat+','+p.lon).join(';');
  useEffect(()=>{queue.current?.show(places);},[enabled,keys]);
  return {at:(p:Coordinates)=>cache.get(p),note};
}
