import {blockGeometry,missingGridValue,type ForecastBlock} from './forecast-block';

/** A grid has six interleaved fields, already quantized by the upstream adapter.
 * Store the low and high bytes of each field separately so gzip can exploit
 * repeated values. Each delta wraps in 16 bits, including missing-data changes.
 * This is transport only. No precision or model resolution is discarded. */
const media='application/vnd.ionize.gfs+gzip';
const header='X-Grid-Meta';
type Meta=Omit<ForecastBlock,'values'>;

function dimensions(b:Meta,key:string){
  const g=key==='world'&&b.step===1?{west:0,north:90,step:1,width:360,height:181}:blockGeometry(key);
  if(!g||key!==b.key||b.step!==g.step||b.west!==g.west||b.north!==g.north||b.width!==g.width||b.height!==g.height||
    !Number.isFinite(Date.parse(b.time))||!Number.isFinite(Date.parse(b.fetchedAt)))throw Error('Invalid weather grid metadata');
  return g.width*g.height*6;
}

export function gridBytes(block:ForecastBlock){
  const n=dimensions(block,block.key);
  const src=block.values;
  if(n!==src.length)throw Error('Incomplete weather grid');
  const out=new Uint8Array(n*2);
  let dst=0;
  for(let c=0;c<6;c++){
    let last=0;
    for(let i=c;i<n;i+=6){
      const next=src[i]??missingGridValue;
      const d=((next-last)<<16)>>16;
      const z=(d<<1)^(d>>15);
      out[dst]=z;out[dst+n]=z>>8;
      last=next;dst++;
    }
  }
  return out;
}
export function gridValues(src:Uint8Array,meta:Meta,key:string):Int16Array{
  const n=dimensions(meta,key);
  if(src.length!==2*n)throw Error('Incomplete weather grid');
  const out=new Int16Array(n);
  let pos=0;
  for(let c=0;c<6;c++){
    let last=0;
    for(let i=c;i<n;i+=6){
      const z=src[pos]|(src[pos+n]<<8);
      const d=(z>>>1)^-(z&1);
      last=(last+d)<<16>>16;
      out[i]=last;pos++;
    }
  }
  return out;
}

// Internal compressed body, independent of HTTP transfer encoding. This also
// lets the edge cache return the exact same bytes to every supported browser.
export function gridResponse(block:ForecastBlock,compact:boolean,cache:string){
  if(!compact||typeof CompressionStream==='undefined')return Response.json(block,{headers:{'Cache-Control':cache}});
  const {values,...meta}=block;
  const stream=new Response(gridBytes(block)).body!.pipeThrough(new CompressionStream('gzip'));
  return new Response(stream,{headers:{'Content-Type':media,[header]:JSON.stringify(meta),
    'Cache-Control':cache,'X-Content-Type-Options':'nosniff'}});
}

export const gridSchema=(legacy:2|3)=>typeof DecompressionStream!=='undefined'?4:legacy;

export async function readGrid(response:Response,key:string):Promise<ForecastBlock>{
  if(response.headers.get('Content-Type')!==media){
    // Legacy browser, or an edge still serving the previous build.
    const block=await response.json() as ForecastBlock;
    const n=dimensions(block,key);
    if(!Array.isArray(block.values)||block.values.length!==n)throw Error('Incomplete weather grid');
    const values=new Int16Array(n);
    for(let i=0;i<n;i++)values[i]=block.values[i]??missingGridValue;
    return {...block,values};
  }
  const raw=response.headers.get(header);
  if(!raw||raw.length>512||!response.body)throw Error('Missing weather grid metadata');
  const meta=JSON.parse(raw) as Meta;
  const bytes=new Uint8Array(dimensions(meta,key)*2);
  const reader=response.body.pipeThrough(new DecompressionStream('gzip')).getReader();
  let offset=0;
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      if(value.length>bytes.length-offset)throw Error('Oversized weather grid');
      bytes.set(value,offset);offset+=value.length;
    }
  }catch(error){
    await reader.cancel().catch(()=>{});
    throw error;
  }finally{reader.releaseLock();}
  if(offset!==bytes.length)throw Error('Incomplete weather grid');
  return {...meta,values:gridValues(bytes,meta,key)};
}
