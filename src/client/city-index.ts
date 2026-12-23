import type {SharedHours} from '../hourly';
import {hourMs} from '../weather-time';
import {cityVersion} from './city-version';
import {cityDetail,cityRoles} from '../city-visibility';
import type {PlaceResult} from '../place-search';

import {createCatalogue,placeKey as cityKey,bucket256 as cityBucket} from '@veaix/search-kit/catalogue';
import {cityOverview} from './city-overview';
export {cityKey,cityBucket};
export type Namespace='nbs'|'mca';
export type Branch={source:Namespace;code:string};
export type CatalogueHit={directory:Branch;id:string;name:string;detail:string};
export type SearchHit=PlaceResult|CatalogueHit;
type Row=[string,string,string,number|null,number|null,number,number,string,string,number];
type Index=Record<string,Row[]>;
type Area=[name:string,parallelCode:string,id?:number,lat?:number,lon?:number,rank?:number];
export type Divisions=Record<Namespace,Record<string,Area>>;
export type Directory={provinces:Record<string,string>;versions:Record<Namespace,number>};

const places=createCatalogue({
  revision:cityVersion,
  async load(page,priority,version){
    const response=await fetch('/data/reference/'+page+'.json'+version,{signal:AbortSignal.timeout(6500),priority});
    if(!response.ok)throw Error('地名资料暂不可用');
    return response.json();
  },
});
export function readPlaces<T>(page:string,priority:RequestPriority='high'):Promise<T>{
  return places.read(page,priority) as Promise<T>;
}

type Priority={regions:Record<number,string>;size:number;revision:string;keys:Record<string,number[]>;extra:Row[]};
// Seed only if the ID offsets and the client bundle belong to the same release.
// An older edge can serve a stale priority page during a rollout.
export function priorityResolver(data:Priority){
  if(!data||data.size!==cityOverview.length||cityVersion!=='?v='+data.revision||
     !Array.isArray(data.extra)||!data.keys||typeof data.keys!=='object')return;
  return (key:string,hint=false):Row[]|undefined=>{
    if(!Object.hasOwn(data.keys,key))return;
    const offsets=data.keys[key];
    if(!Array.isArray(offsets)||!Number.isInteger(offsets[0])||offsets[0]<1||offsets[0]>16)return;
    const count=hint?Math.min(offsets.length-1,7):offsets[0];
    const result:Row[]=[];
    for(let n=1;n<=count;n++){
      const offset=offsets[n];
      if(!Number.isSafeInteger(offset)||offset<0)return;
      if(offset>=data.size){
        const row=data.extra[offset-data.size];
        if(!Array.isArray(row)||row.length!==10)return;
        result.push(row);
      }else{
        const p=cityOverview[offset];
        result.push([p.name,p.local,p.country,p.lat,p.lon,p.rank,p.id,p.parent||data.regions?.[offset]||'',p.role||'city',p.population||0]);
      }
    }
    return result;
  };
}
let priming:Promise<void>|undefined;
export function primeCities(){
  return priming??=readPlaces<Priority>('priority','low').then(data=>{
    places.seed(priorityResolver(data));
  }).catch(()=>{priming=undefined;});
}

export function divisionTerm(text:string){
  const m=text.normalize('NFKC').trim().match(/^(?:(统计|民政|nbs|mca)\s*)?(\d{2}|\d{4}|\d{6}|\d{9}|\d{9}000)$/i);
  if(!m)return null;
  const source:Namespace|undefined=m[1]?(/统计|nbs/i.test(m[1])?'nbs':'mca'):undefined;
  return {source,code:m[2].slice(0,9)};
}
export function divisionKeys(code:string){
  const keys=[code];
  for(const len of [6,4,2])if(code.length>len&&!/[^0]/.test(code.slice(len)))keys.push(code.slice(0,len));
  return keys;
}
export const tableName=(source:Namespace,versions:Directory['versions'])=>(source==='nbs'?'统计':'民政')+' '+versions[source];
export function branchesFor(code:string,rows:Record<string,Area>){
  return [2,4,6,9].filter(i=>i<code.length&&rows[code.slice(0,i)]).map(i=>code.slice(0,i));
}
export function areaResult(data:Divisions,source:Namespace,code:string,versions:Directory['versions']):SearchHit{
  const row=data[source][code],name=row[0];
  const anchor=source==='mca'?data.nbs[row[1]]:row;
  const line=branchesFor(code,data[source]).map(k=>data[source][k][0]);
  const detail=[...new Set(line.filter(n=>n!==name&&!/^(?:市辖区|县|.*直辖县级行政区划)$/.test(n))),tableName(source,versions)+' · '+code].join(' · ');
  const id=source+'-'+code;
  if(!anchor?.[2]||anchor[3]==null||anchor[4]==null)return {id,name,detail,directory:{source,code}};
  const role=code.length===2?'province':code.length===4?'prefecture':code.length===6?'county':'town';
  return {id,name,detail,placeId:anchor[2],lat:anchor[3],lon:anchor[4],kind:code.length===2?'state':'city',rank:anchor[5],role};
}
export function lookupCode(code:string,data:Divisions,versions:Directory['versions'],source?:Namespace){
  const out:SearchHit[]=[];
  for(const s of source?[source]:['nbs','mca'] as const){
    const key=divisionKeys(code).find(k=>!!data[s][k]);
    if(key)out.push(areaResult(data,s,key,versions));
  }
  return out;
}

export async function lookupCities(q:string,hint=false):Promise<SearchHit[]>{
  const term=divisionTerm(q);
  if(term){
    const dir=await readPlaces<Directory>('divisions/index');
    if(!dir.provinces[term.code.slice(0,2)])return [];
    const data=await readPlaces<Divisions>('divisions/'+term.code.slice(0,2));
    return lookupCode(term.code,data,dir.versions,term.source);
  }
  return asResults(await places.lookup(q,{hint}) as Row[]);
}
export function readyCities(q:string,hint:boolean):SearchHit[]|undefined{
  const rows=places.peek(q,hint) as Row[]|undefined;
  return rows&&asResults(rows);
}
function asResults(rows:Row[]):SearchHit[]{
  return rows.slice(0,16).map(([name,local,country,lat,lon,rank,id,parent,role])=>{
    if(lat===null||lon===null){
      const code=String(id-1_000_000_000);
      return {id:'directory-'+code,name,detail:parent+' · '+(cityRoles[role]||'区划'),directory:{source:'nbs',code}};
    }
    const detail=cityDetail({name,local,country,parent,role,rank});
    return {id:'place-'+id,name,lat,lon,kind:role==='province'?'state':'city',detail,rank,placeId:id,role};
  });
}

export function searchHeight(p:PlaceResult){
  if(p.kind==='country'||p.kind==='ocean')return 6000000;
  if(p.kind==='state')return 1600000;
  if(p.kind==='coordinate')return 30000;
  if(p.kind!=='city')return 6000;
  return p.role==='region'?470000:p.rank===undefined?160000:p.rank>=10?16000:p.rank===9?30000:p.rank===8?52000:p.rank>=6?85000:160000;
}

// A shared forecast only names a catalogue entry. Coordinates, labels and
// timezone are resolved from our current publication, never from the URL.
export function sharedCityRequest(search:string):SharedHours|undefined{
  const q=new URLSearchParams(search),id=q.get('place')||'';
  if(q.get('guest')!=='1'||!/^[1-9]\d{0,9}$/.test(id)||Number(id)>2_000_000_000)return;
  const field=q.get('forecast');
  const metric=field==='rain'?4:field==='wind'?1:field==='temperature'?0:
    field==='humidity'?6:field==='pressure'?8:undefined;
  const at=q.get('at')||'',span=q.get('span')||'';
  if(metric!==undefined&&/^\d{6}$/.test(at)&&/^(?:0|[1-9]\d?)$/.test(span)&&+span<=72&&
     q.getAll('at').length===1&&q.getAll('span').length===1)
    return {id:Number(id),metric,reference:{start:+at*hourMs,span:+span}};
  return {id:Number(id),metric};
}
export async function sharedCity(id:number,read:typeof readPlaces=readPlaces){
  if(!Number.isSafeInteger(id)||id<=0||id>2_000_000_000)return;
  const p=await read<Record<number,[string,string]>>('profiles/'+id%512);
  const label=p[id]?.[0];
  if(!label)return;
  const key=cityKey(label);
  const bucket=await read<Index>('search/'+cityBucket(key));
  const row=Object.hasOwn(bucket,key)?bucket[key].find(r=>r[6]===id):undefined;
  if(!row||row[3]==null||row[4]==null||!Number.isFinite(row[3])||!Number.isFinite(row[4]))return;
  return {id,name:label,lat:row[3],lon:row[4]};
}
