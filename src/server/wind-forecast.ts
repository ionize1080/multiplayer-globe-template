import {targetTime} from '../weather-time';
import {windWindow,windInfo,type WindModel,type WindWindow} from '../wind-grid';
import {NoWindHour,type Metadata,chooseSpatialFile,dataRoot,decodeWindow,rangeBackend,type RangeRead,type SpatialFile} from './wind-source';
import {weatherBudget} from './weather-access';

const hour=3600000,cacheOrigin='https://ionize.club/.cache/wind/v1/';
const budgets={prefix:'wind-native',minute:128,hour:1100,day:6400};
type Context=Pick<ExecutionContext,'waitUntil'>;
const activeRun=new Map<WindModel,{meta:Metadata;until:number}>();
const metaTasks=new Map<WindModel,Promise<Metadata>>();
const windows=new Map<string,Promise<Snapshot>>();
const outages=new Map<WindModel,number>();
type Snapshot={file:SpatialFile;data:Int16Array};
function write(ctx:Context,key:Request,response:Response){
  ctx.waitUntil(caches.default.put(key,response).catch(()=>{}));
}
const policy=(ttl:number)=>'public, max-age='+ttl;

async function getModel(model:WindModel,now:number,ctx:Context,at?:number):Promise<SpatialFile>{
  const existing=activeRun.get(model);
  if(existing&&existing.until>now)return chooseSpatialFile(existing.meta,model,now,at);
  const pending=metaTasks.get(model);
  if(pending)return chooseSpatialFile(await pending,model,now,at);
  const task=(async()=>{
    const key=new Request(cacheOrigin+model+'/latest');
    const entry=await caches.default.match(key).catch(()=>undefined);
    let raw=entry?await entry.text().catch(()=>''):'';
    if(!raw){
      const res=await fetch(dataRoot(model)+'latest.json',{redirect:'manual',signal:AbortSignal.timeout(4500)});
      if(res.status!==200||Number(res.headers.get('content-length'))>100000)throw Error('Wind catalogue unavailable');
      raw=await res.text();
      if(raw.length>100000)throw Error('Unexpected wind catalogue length');
    }
    const meta=JSON.parse(raw) as Metadata;
    // Validate the publication before caching the list of available hours.
    chooseSpatialFile(meta,model,now);
    if(!entry)write(ctx,key,new Response(raw,{headers:{'Cache-Control':policy(300)}}));
    activeRun.set(model,{meta,until:now+120000});
    return meta;
  })();
  metaTasks.set(model,task);
  try{return chooseSpatialFile(await task,model,now,at);}finally{metaTasks.delete(model);}
}

export function rangeRead(file:SpatialFile,ctx:Context,signal:AbortSignal):RangeRead{
  const id=[file.model,file.run,file.valid].join('/');
  return async(offset,length,revision)=>{
    signal.throwIfAborted();
    // Cache complete local records. Never put upstream 206 responses into
    // the Cache API. All keys describe public model bytes, never a user.
    const key=new Request(cacheOrigin+id+'/'+[offset??'tail',length].join('-'));
    const cache=caches.default;
    const hit=await cache.match(key).catch(()=>undefined);
    if(hit){
      const etag=hit.headers.get('X-Revision')||'';
      const size=Number(hit.headers.get('X-Size'));
      if(etag&&(!revision||revision===etag)&&Number.isSafeInteger(size)&&size>=length){
        const data=new Uint8Array(await hit.arrayBuffer());
        if(data.length===length)return {size,data,etag};
      }
    }
    const headers:Record<string,string>={'Range':'bytes='+(offset===undefined?'-'+length:offset+'-'+(offset+length-1))};
    if(revision)headers['If-Match']=revision;
    const response=await fetch(file.url,{headers,signal,redirect:'manual'});
    const match=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('Content-Range')||'');
    const size=Number(match?.[3]);
    const etag=response.headers.get('ETag')||'';
    if(response.status!==206||!match||!Number.isSafeInteger(size)||size<length||!etag||
       revision&&revision!==etag||Number(match[1])!==(offset??size-length)||
       Number(match[2])-Number(match[1])+1!==length||Number(response.headers.get('Content-Length'))!==length){
      await response.body?.cancel().catch(()=>{});
      throw Error('Rejected wind range '+response.status);
    }
    const data=new Uint8Array(await response.arrayBuffer());
    if(data.length!==length)throw Error('Partial wind field');
    write(ctx,key,new Response(data,{headers:{'Content-Type':'application/octet-stream',
      'Cache-Control':policy(3900),'X-Revision':etag,'X-Size':String(size)}}));
    return {size,data,etag};
  };
}
async function load(w:WindWindow,now:number,valid:number,db:D1Database,account:string,ctx:Context):Promise<Snapshot>{
  // Independent accounting. Never multiply one spatial request by the number of grid cells.
  await weatherBudget(db,1,'wind:'+account,{minute:60,day:640},budgets);
  try{
    const file=await getModel(w.model,now,ctx,valid);
    const backend=await rangeBackend(rangeRead(file,ctx,AbortSignal.timeout(10500)));
    const data=await decodeWindow(w,backend);
    outages.delete(w.model);
    return {file,data};
  }catch(e){
    if(e instanceof NoWindHour)throw e;
    outages.set(w.model,Date.now()+45000);
    const reason=e instanceof Error&&/^(Rejected wind range \d+|[A-Za-z ]{1,64})$/.test(e.message)?e.message:'Unavailable';
    console.warn('Wind window '+w.model+' '+reason);
    throw e;
  }
}
function client(response:Response,until:number,status:string){
  const result=new Response(response.body,{headers:response.headers});
  result.headers.set('Cache-Control','private, max-age='+Math.max(0,Math.min(360,Math.floor((until-Date.now())/1000))));
  result.headers.set('X-Wind-Cache',status);
  return result;
}

export async function detailedWind(request:Request,db:D1Database,account:string,ctx:Context){
  try{return await serve(request,db,account,ctx);}
  catch(e){
    if(e instanceof NoWindHour)return new Response(null,{status:422,headers:{
      'X-Wind-From':String(e.first),'X-Wind-Through':String(e.last),'Cache-Control':'no-store'
    }});
    throw e;
  }
}
async function serve(request:Request,db:D1Database,account:string,ctx:Context){
  const key=new URL(request.url).searchParams.get('window')||'';
  const w=windWindow(key);
  if(!w)return Response.json({error:'风场范围无效'},{status:400});
  const now=Date.now(),valid=targetTime(new URL(request.url).searchParams.get('at'),now);
  if(!valid)return new Response(null,{status:400});
  const until=Math.min(now+900000,Math.round(now/hour)*hour+hour/2);
  const cacheKey=new Request(cacheOrigin+valid+'/'+key);
  const hit=await caches.default.match(cacheKey).catch(()=>undefined);
  if(hit)return client(hit,until,'edge');
  if((outages.get(w.model)||0)>now)return new Response(null,{status:503,headers:{'Retry-After':'45'}});
  const shared=windows.get(cacheKey.url);
  if(shared){
    const {file,data}=await shared;
    return client(encode(file,data,until),until,'shared');
  }
  const task=load(w,now,valid,db,account,ctx);
  windows.set(cacheKey.url,task);
  try{
    const {file,data}=await task;
    const result=encode(file,data,until);
    write(ctx,cacheKey,result.clone());
    return client(result,until,'origin');
  }finally{windows.delete(cacheKey.url);}
}
function encode(file:SpatialFile,data:Int16Array,until:number){
  const ttl=Math.max(1,Math.min(900,Math.floor((until-Date.now())/1000)));
  return new Response(data.buffer as ArrayBuffer,{headers:{
    'Content-Type':'application/octet-stream','Cache-Control':policy(ttl),
    'X-Wind-Model':file.model,'X-Wind-Run':String(file.run),'X-Wind-Valid':String(file.valid),
    'X-Wind-Km':String(windInfo[file.model].km)
  }});
}
