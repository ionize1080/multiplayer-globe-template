import {OmDataType,OmFileReader,type OmFileReaderBackend} from '@openmeteo/file-reader';
import {rowOffset,rowCount,firstColumn,windInfo,type WindWindow,type WindModel} from '../wind-grid';

const hour=3600000;
const origin='https://openmeteo.s3.us-west-2.amazonaws.com/data_spatial/';
export const dataRoot=(model:WindModel)=>origin+windInfo[model].source+'/';
export type SpatialFile={url:string;run:number;valid:number;model:WindModel};

export class NoWindHour extends Error{
  constructor(readonly first:number,readonly last:number){super('Missing wind hour');}
}
export type Metadata={reference_time?:string;valid_times?:unknown[];variables?:unknown[];crs_wkt?:string;completed?:boolean};
const components=['wind_u_component_10m','wind_v_component_10m'];
const stamps=(t:number)=>new Date(t).toISOString();
export function chooseSpatialFile(meta:Metadata,model:WindModel,now:number,at?:number):SpatialFile{
  const run=Date.parse(meta.reference_time||'');
  const crs=meta.crs_wkt||'';
  if(!meta.completed||!Array.isArray(meta.valid_times)||!Array.isArray(meta.variables)||
      !components.every(name=>meta.variables!.includes(name))||
      !Number.isFinite(run)||run%hour||run>now||now-run>18*hour||
      !(model==='ifs'?crs.includes('O1280'):model==='msm'?crs.includes('BBOX[22.4,120.0,47.6,150.0]'):
        crs.includes('Lambert Conic Conformal')&&crs.includes('6371229')&&crs.includes('-97.5')&&crs.includes('38.5')))
    throw Error('Unexpected model metadata');
  const valid=at??Math.round(now/hour)*hour;
  const times=meta.valid_times.slice(0,520).filter((t):t is string=>typeof t==='string')
    .map(t=>Date.parse(t)).filter(t=>Number.isFinite(t)&&t>=run);
  if(!times.length)throw Error('Invalid model hours');
  if(!times.includes(valid))throw new NoWindHour(Math.min(...times),Math.max(...times));
  // Derive every path component here, never accept a URL from the client or catalogue.
  const prefix=stamps(run).slice(0,10).replaceAll('-','/')+'/'+stamps(run).slice(11,13)+'00Z/';
  const url=dataRoot(model)+prefix+stamps(valid).slice(0,16).replace(':','')+'.om';
  return {url,run,valid,model};
}

export type RangeRead=(offset:number|undefined,length:number,revision?:string)=>Promise<{data:Uint8Array;size:number;etag:string}>;

/** Read the small index suffix, then only the compressed chunks covering our
 * wind window. Version checks prevent joining two revisions of a partial run. */
export async function rangeBackend(read:RangeRead):Promise<OmFileReaderBackend>{
  const {data,size,etag}=await read(undefined,131072);
  if(data.length!==131072||size<data.length||size>2_000_000_000||!etag)throw Error('Invalid spatial suffix');
  const start=size-data.length;
  let remaining=12,budget=6_291_456;
  const bytes=async(offset:number,n:number)=>{
    if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(n)||n<1||offset<0||offset+n>size)
      throw Error('Invalid spatial range');
    if(offset>=start)return data.subarray(offset-start,offset-start+n);
    if(!remaining--||(budget-=n)<0||n>2_621_440)throw Error('Wind window too large');
    const block=await read(offset,n,etag);
    if(block.size!==size||block.etag!==etag||block.data.length!==n)throw Error('Changed spatial object');
    return block.data;
  };
  return {async count(){return size;},async close(){},getBytes:bytes};
}

export function spatialRanges(w:WindWindow){
  const {x,y,width,height,model}=w;
  return model==='ifs'?[{start:0,end:1},{start:rowOffset(y),end:rowOffset(y+height)}]:
    [{start:y,end:y+height},{start:x,end:x+width}];
}
export function packVector(w:WindWindow,u:Float32Array,v:Float32Array){
  const {y,width,height,model}=w;
  const expected=model==='ifs'?rowOffset(y+height)-rowOffset(y):width*height;
  if(u.length!==expected||v.length!==expected)throw Error('Incomplete wind data');
  const values=new Int16Array(width*height*2);
  let point=0,good=0;
  for(let r=0;r<height;r++){
    const n=model==='ifs'?rowCount(y+r):width;
    const row=model==='ifs'?rowOffset(y+r)-rowOffset(y):r*width;
    const begin=model==='ifs'?firstColumn(w,y+r):0;
    for(let col=0;col<width;col++){
      const i=row+(begin+col+n)%n;
      const a=u[i],b=v[i];
      if(Math.abs(a)<=160&&Math.abs(b)<=160){
        values[point++]=Math.round(a*20);values[point++]=Math.round(b*20);good++;
      }else{values[point++]=-32768;values[point++]=-32768;}
    }
  }
  if(good<width*height*.995)throw Error('Excessive gaps in wind data');
  return values;
}
export async function decodeWindow(w:WindWindow,backend:OmFileReaderBackend){
  const root=await OmFileReader.create(backend);
  try{
    const expected=w.model==='ifs'?[1,6599680]:w.model==='msm'?[505,481]:[1059,1799];
    if(root.numberOfChildren()>400)throw Error('Unexpected wind variables');
    const fields:OmFileReader[]=[];
    try{
      for(const name of components){
        const field=await root.getChildByName(name);
        if(!field)throw Error('Missing wind component');
        fields.push(field);
        const dims=field.getDimensions();
        if(field.dataType()!==OmDataType.FloatArray||dims.length!==2||dims.some((n,i)=>n!==expected[i]))
          throw Error('Unexpected wind dimensions');
      }
      const ranges=spatialRanges(w);
      // A single contiguous range per component is faster than one GET per latitude.
      const requests=await Promise.allSettled(fields.map(f=>f.read({type:OmDataType.FloatArray,ranges,
        prefetch:false,ioSizeMax:2097152n,ioSizeMerge:393216n})));
      const [u,v]=requests;
      if(u.status==='rejected')throw u.reason;
      if(v.status==='rejected')throw v.reason;
      return packVector(w,u.value,v.value);
    }finally{for(const field of fields)field.dispose();}
  }finally{root.dispose();await backend.close();}
}
