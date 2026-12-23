import * as satellite from 'satellite.js';
import {unpackElements,type Track} from '../starlink';
import {sampleOrbit} from './orbit-sampler';

export const interval=15000;
export type OrbitInput={generation:number;start:number;rows?:Track[]};
export type OrbitBatch={generation:number;start:number;values:Float64Array};

export function sampler(rows:Track[]){
 const records:(satellite.SatRec|null|undefined)[]=Array(rows.length);
 return (i:number,time:number)=>{
  if(records[i]===undefined){
   const row=rows[i];
   try{records[i]=row.length===2?satellite.twoline2satrec(...row):satellite.json2satrec(unpackElements(row));}
   catch{records[i]=null;}
  }
  const sat=records[i];
  return sat?sampleOrbit(sat,time):null;
 };
}

// Each transfer contains complete Hermite segments in Earth-fixed coordinates.
// Precompute the initial and final tangents once, not 8,000 times per frame.
export function orbitBatch(count:number,sample:ReturnType<typeof sampler>,start:number){
 const values=new Float64Array(count*12);
 let j=0;
 for(let i=0;i<count;i++){
  const a=sample(i,start),b=a&&sample(i,start+interval);
  if(!a||!b)continue;
  for(let k=0;k<3;k++){
   const first=a.position[k],delta=b.position[k]-first;
   const u=a.velocity[k]*interval*.001,v=b.velocity[k]*interval*.001;
   values[j++]=first;values[j++]=u;values[j++]=3*delta-2*u-v;values[j++]=u+v-2*delta;
  }
 }
 return values.subarray(0,j);
}

export function paintOrbits(frame:OrbitBatch,now:number,out:Float32Array){
 const t=(now-frame.start)/interval;
 if(t<0||t>1)return 0;
 const x=frame.values;
 for(let i=0,j=0;i<x.length;i+=4)out[j++]=((x[i+3]*t+x[i+2])*t+x[i+1])*t+x[i];
 return x.length/12;
}
