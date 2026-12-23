import {boundsGeometry,type AtlasBounds,type AtlasStats,type SpeciesRow} from '../atlas-stats';
import {splitBounds} from '../atlas';
import {occurrenceRecord} from './atlas';
import {bioGroup,groupNames,normalizeTaxonomy,type BioGroup} from '../taxonomy';
import {chineseName,textValue} from '../species';

const PAGE=20;
type Page=Record<number,[string,string,BioGroup,'a'|'p']>;
type Assets=Pick<Fetcher,'fetch'>;
type Update=(snapshot:AtlasStats)=>void;
// Plain JSON only. Do not retain request-scoped fetch promises across invocations.
const hotPages=new Map<number,Page>();
async function lookup(assets:Assets,key:number,signal:AbortSignal){
 const hot=hotPages.get(key);
 if(hot){hotPages.delete(key);hotPages.set(key,hot);return hot;}
 const r=await assets.fetch(new Request('https://ionize.club/data/taxonomy/'+key+'.json',{signal}));
 if(!r.ok||!r.headers.get('content-type')?.includes('json')){await r.body?.cancel();return;}
 const page=await r.json<Page>();
 hotPages.set(key,page);
 if(hotPages.size>5)hotPages.delete(hotPages.keys().next().value!);
 return page;
}
async function json(url:URL|string,signal:AbortSignal,ttl=600){
 const r=await fetch(url,{signal,cf:{cacheEverything:true,cacheTtlByStatus:{'200-299':ttl,'400-599':0}}});
 if(!r.ok){await r.body?.cancel();throw Error('GBIF unavailable');}
 return await r.json() as any;
}
async function pool<T>(items:T[],signal:AbortSignal,work:(item:T)=>Promise<void>){
 let cursor=0;
 await Promise.all(Array.from({length:Math.min(4,items.length)},async()=>{
  while(cursor<items.length&&!signal.aborted)await work(items[cursor++]);
 }));
}
async function enrich(data:AtlasStats,layer:string,signal:AbortSignal,assets?:Assets,update?:Update){
 const groups=new Map<number,SpeciesRow[]>(),resolved=new Set<number>();
 for(const row of data.rows){
  const key=Math.floor(row.key/50000);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key)!.push(row);
 }
 if(assets)await pool([...groups],signal,async([key,rows])=>{
  try{
   const page=await lookup(assets,key,signal);
   for(const row of rows){
    const item=page?.[row.key];
    if(!item||item[3]!==layer[0]||!Object.hasOwn(groupNames,item[2])||!item[0])continue;
    [row.name,row.chineseName,row.group]=item;
    resolved.add(row.key);
   }
  }catch{/* Stale or unavailable metadata uses the live GBIF lookup. */}
 });
 const pending=data.rows.filter(row=>!resolved.has(row.key));
 if(pending.length&&resolved.size)update?.(data);
 await pool(pending,signal,async row=>{
  try{
   const t=normalizeTaxonomy(await json('https://api.gbif.org/v1/species/'+row.key,signal,86400));
   const common=chineseName(t.vernacularName),scientific=textValue(t.canonicalName||t.scientificName);
   if(!scientific||t.key!=null&&Number(t.key)!==row.key)return;
   row.name=scientific;row.chineseName=common;row.group=bioGroup(t,layer);
   resolved.add(row.key);
   if(resolved.size%4===0&&resolved.size<data.rows.length)update?.(data);
  }catch{/* Partial names must not block the occurrence counts. */}
 });
 data.partial=resolved.size<data.rows.length;
}

export async function atlasStats(request:Request,assets?:Assets){
 const p=new URL(request.url).searchParams,layer=p.get('layer'),offset=Number(p.get('offset')||0),values=['west','south','east','north'].map(k=>p.get(k));
 const [w,s,e,n]=values.map(Number),b:AtlasBounds={west:w,south:s,east:e,north:n};
 const species=p.has('species')?Number(p.get('species')):null;
 if(layer!=='plants'&&layer!=='animals'||values.some(v=>!v?.trim())||!splitBounds(w,s,e,n).length||!Number.isInteger(offset)||offset<0||offset>10000||species!==null&&(!Number.isSafeInteger(species)||species<=0))return Response.json({error:'统计范围或筛选无效'},{status:400});
 const u=new URL('https://api.gbif.org/v1/occurrence/search');
 u.search=new URLSearchParams({geometry:boundsGeometry(b),kingdomKey:layer==='plants'?'6':'1',hasCoordinate:'true',hasGeospatialIssue:'false',occurrenceStatus:'PRESENT',limit:species?'20':'0'}).toString();
 if(species){u.searchParams.set('speciesKey',String(species));u.searchParams.set('offset',String(offset));}
 else {u.searchParams.set('facet','speciesKey');u.searchParams.set('facetLimit',String(PAGE+1));u.searchParams.set('facetOffset',String(offset));}
 try{
  const result=await json(u,AbortSignal.any([request.signal,AbortSignal.timeout(12000)]));
  if(species)return Response.json({records:(result.results||[]).map((r:any)=>occurrenceRecord(r,layer)).filter(Boolean),total:result.count,hasMore:!result.endOfRecords},{headers:{'Cache-Control':'private, max-age=600'}});
  const facets=result.facets?.find((f:any)=>f.field==='SPECIES_KEY')?.counts||[];
  const rows:SpeciesRow[]=facets.slice(0,PAGE).filter((f:any)=>Number.isSafeInteger(Number(f.name))&&Number(f.name)>0).map((f:any)=>({key:Number(f.name),name:'物种 '+f.name,chineseName:'',count:f.count,group:layer==='plants'?'plant':'unknown'}));
  const data:AtlasStats={rows,totalRecords:result.count,offset,hasMore:facets.length>PAGE,fetchedAt:new Date().toISOString(),partial:false};
  const cancel=new AbortController(),signal=AbortSignal.any([request.signal,AbortSignal.timeout(6500),cancel.signal]);
  if(p.get('stream')==='1'){
   const encoder=new TextEncoder();
   return new Response(new ReadableStream<Uint8Array>({
    async start(controller){
     const publish=(value:AtlasStats,pending=false)=>{
      if(!cancel.signal.aborted)controller.enqueue(encoder.encode(JSON.stringify({...value,pending})+'\n'));
     };
     if(rows.length)publish(data,true);
     await enrich(data,layer,signal,assets,d=>publish(d,true));
     if(cancel.signal.aborted)return;
     publish(data);controller.close();
    },
    cancel(){cancel.abort();}
   }),{headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'private, no-store'}});
  }
  await enrich(data,layer,signal,assets);
  return Response.json(data,{headers:{'Cache-Control':data.partial?'private, max-age=30':'private, max-age=600'}});
 }catch{return Response.json({error:'统计来源暂不可用，请重试'},{status:502});}
}
