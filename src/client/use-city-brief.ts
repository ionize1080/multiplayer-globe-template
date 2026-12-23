import {useSyncExternalStore} from 'react';

const key='ionize-city-brief';
const event='ionize-city-brief-changed';
let transient:boolean|undefined;
function read(){
  try{return localStorage.getItem(key)==='1';}catch{return transient??false;}
}
function subscribe(fn:()=>void){
  const changed=(e:StorageEvent)=>{if(!e.key||e.key===key)fn();};
  window.addEventListener('storage',changed);
  window.addEventListener(event,fn);
  return ()=>{window.removeEventListener('storage',changed);window.removeEventListener(event,fn);};
}
function save(value:boolean){
  try{localStorage.setItem(key,value?'1':'0');transient=undefined;}catch{transient=value;}
  window.dispatchEvent(new Event(event));
}
export function useCityBrief(){
  return [useSyncExternalStore(subscribe,()=>transient??read(),()=>false),save] as const;
}
