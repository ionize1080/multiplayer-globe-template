import type {AtlasStats} from '../atlas-stats';

// Counts arrive from the GBIF facet query before the name index, and remain
// useful even if the client loses its connection halfway through a page.
export async function readAtlasPage(response:Response,update:(page:AtlasStats)=>void):Promise<AtlasStats>{
 if(!response.body||!response.headers.get('content-type')?.includes('application/x-ndjson'))return response.json();
 const reader=response.body.getReader(),decoder=new TextDecoder();
 let pending='',last:AtlasStats|undefined;
 try{
  while(true){
   const {done,value}=await reader.read();
   pending+=decoder.decode(value,{stream:!done});
   const lines=pending.split('\n');pending=done?'':lines.pop()!;
   for(const line of lines){
    if(!line.trim())continue;
    const snapshot=JSON.parse(line) as AtlasStats;
    if(!Array.isArray(snapshot.rows))throw Error('无法读取物种名录');
    last=snapshot;
    if(snapshot.pending)update(snapshot);
   }
   if(done)break;
  }
 }catch(e){if(!last)throw e;}
 finally{reader.releaseLock();}
 if(!last)throw Error('物种名录未返回数据，请重试');
 return last.pending?{...last,pending:false,partial:true}:last;
}
