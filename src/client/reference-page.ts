// Share only inflight requests. Settled arrays belong to the bounded caches of
// their consumers. A previous view must never cancel a request used by the next.
export function referenceLoader(request:typeof fetch){
  const pending=new Map<string,Promise<unknown>>();
  return function read<T>(path:string,priority:RequestPriority='auto'):Promise<T>{
    const active=pending.get(path);
    if(active)return active as Promise<T>;
    const work=(async()=>{
      const response=await request(path,{priority,signal:AbortSignal.timeout(8000)});
      if(!response.ok)throw Error('地名资料暂不可用');
      return await response.json() as T;
    })().finally(()=>pending.delete(path));
    pending.set(path,work);
    return work;
  };
}
export const referencePage=referenceLoader((...args)=>fetch(...args));

// Start detail pages in parallel. A slow neighborhood must not hold up an
// entire city. Publish at most one coarse pass, then the complete set.
export async function loadCityPages(keys:string[],load:(key:string)=>Promise<unknown>,showRegional:()=>void){
  const main:Promise<unknown>[]=[],detail:Promise<unknown>[]=[];
  for(const key of keys)(key.startsWith('towns/')?detail:main).push(load(key));
  let finished=false;
  const local=Promise.allSettled(detail).then(results=>{finished=true;return results;});
  const cities=await Promise.allSettled(main);
  if(!finished&&cities.some(r=>r.status==='fulfilled'))showRegional();
  const towns=await local;
  return cities.some(r=>r.status==='rejected')||towns.some(r=>r.status==='rejected');
}
