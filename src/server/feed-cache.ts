// Cloudflare can replace max-age on Cache API hits with the zone's browser
// TTL. Keep the absolute upstream deadline inside the edge entry, never in
// visitor responses. Both paths return the same short, private browser TTL.
const untilHeader='X-Ionize-Fresh-Until';
function visitorResponse(data:Response,until:number){
  const result=new Response(data.body,{status:data.status,headers:data.headers});
  const seconds=Math.max(0,Math.floor((until-Date.now())/1000));
  result.headers.delete(untilHeader);
  result.headers.delete('Expires');
  result.headers.set('Cache-Control','private, max-age='+seconds+', must-revalidate');
  return result;
}
type FeedCache=Pick<Cache,'match'|'put'>;
export async function readFeed(key:Request,cache:FeedCache=caches.default){
  const hit=await cache.match(key).catch(()=>undefined);
  if(!hit)return;
  const until=Number(hit.headers.get(untilHeader));
  if(!Number.isFinite(until)||until<=Date.now()||!hit.ok){
    void hit.body?.cancel().catch(()=>{});
    return;
  }
  return visitorResponse(hit,until);
}
export function saveFeed(key:Request|null,response:Response,ttl:number,ctx:Pick<ExecutionContext,'waitUntil'>,cache?:FeedCache){
  const seconds=Math.max(0,Math.floor(ttl)),until=Date.now()+seconds*1000;
  if(key&&seconds>0&&response.ok){
    const edge=response.clone();
    edge.headers.set(untilHeader,String(until));
    edge.headers.set('Cache-Control','public, max-age='+seconds);
    ctx.waitUntil((cache??caches.default).put(key,edge).catch(()=>{}));
  }
  return visitorResponse(response,until);
}
