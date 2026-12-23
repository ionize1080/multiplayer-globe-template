import {orbitBatch,sampler,type OrbitInput,type OrbitBatch} from './orbit-batch';
let propagate:ReturnType<typeof sampler>,count=0;
self.onmessage=({data}:{data:OrbitInput})=>{
 if(data.rows){count=data.rows.length;propagate=sampler(data.rows);}
 const {start,generation}=data;
 const values=orbitBatch(count,propagate,start);
 const batch:OrbitBatch={start,generation,values};
 self.postMessage(batch,{transfer:[values.buffer]});
};
