import {readFeed,saveFeed} from './feed-cache';
import {cropConditions,type ConditionsTile} from '../observatory-conditions';
import {blockGeometry,type ForecastBlock} from '../forecast-block';
import {forecastBlock} from './forecast';

const pending=new Map<string,Promise<ConditionsTile>>();
let globalGrid:{block:ForecastBlock;until:number}|undefined;
async function globe(db:D1Database,ctx:ExecutionContext){
  if(globalGrid&&Date.now()<globalGrid.until)return globalGrid.block;
  const result=await forecastBlock(new Request('https://ionize.club/api/globe/forecast?block=world'),db,ctx);
  if(!result.ok)throw Error('No weather overview');
  const block=await result.json<ForecastBlock>();
  globalGrid={block,until:Date.now()+(block.stale?30000:120000)};
  return block;
}
async function conditions(key:string,db:D1Database,ctx:ExecutionContext){
  // A public visit can reuse a completed regional forecast. It cannot request
  // upstream lookups for new regions, locations or private users.
  const row=await db.prepare('SELECT payload FROM globe_weather_cache WHERE cache_key=? AND expires_at>?')
    .bind('gfs-v1:'+key,Math.floor(Date.now()/1000)).first<{payload:string}>();
  if(row?.payload){
    const local=JSON.parse(row.payload) as ForecastBlock;
    if(local.key===key&&Math.abs(Date.now()-Date.parse(local.time))<3600000&&!local.stale)return cropConditions(local,key);
  }
  return cropConditions(await globe(db,ctx),key);
}
export async function conditionsResponse(request:Request,db:D1Database,ctx:ExecutionContext){
  const key=new URL(request.url).searchParams.get('cell')||'';
  if(key==='world'||!blockGeometry(key))return new Response(null,{status:400});
  const url=new Request(new URL('/.cache/conditions/v2/'+key,request.url));
  const hit=await readFeed(url);
  if(hit)return hit;
  try{
    let promise=pending.get(key);
    if(!promise){
      promise=conditions(key,db,ctx).finally(()=>pending.delete(key));
      pending.set(key,promise);
    }
    const tile=await promise;
    const age=Date.now()-Date.parse(tile.time);
    if(!Number.isFinite(age)||age>6*3600000||age< -3600000)throw Error('Invalid conditions time');
    const ttl=tile.stale?60:Math.max(30,Math.min(tile.step===.25?600:300,Math.floor((1800000-age)/1000)));
    const response=Response.json(tile,{headers:{'X-Content-Type-Options':'nosniff'}});
    return saveFeed(url,response,ttl,ctx);
  }catch{return Response.json({error:'预报暂不可用'},{status:503,headers:{'Cache-Control':'no-store','Retry-After':'30'}});}
}
