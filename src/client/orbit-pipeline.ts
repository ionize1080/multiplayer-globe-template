import {workerUrl} from './worker-url';
import type {Track} from '../starlink';
import {OrbitInterpolator} from './orbit-interpolation';
import {sampler,interval,paintOrbits,type OrbitBatch,type OrbitInput} from './orbit-batch';

export class OrbitPipeline {
 private worker?:Worker;
 private fallback?:OrbitInterpolator;
 private generation=0;
 private rows:Track[]=[];
 private pending=new Set<number>();
 private batches:OrbitBatch[]=[];
 private failed=false;
 private useFallback(){
  this.failed=true;this.worker?.terminate();this.worker=undefined;
  this.fallback=new OrbitInterpolator(this.rows.length,sampler(this.rows));
 }
 private prepare(start:number,initial=false){
  if(!this.worker||this.pending.has(start)||this.batches.some(f=>f.start===start&&f.generation===this.generation))return;
  this.pending.add(start);
  const message:OrbitInput={start,generation:this.generation,rows:initial?this.rows:undefined};
  try{this.worker.postMessage(message);}catch{this.useFallback();}
 }
 set(rows:Track[],now=Date.now()){
  this.rows=rows;this.generation++;this.pending.clear();
  if(this.failed){this.useFallback();return;}
  if(!this.worker){
   try{
    this.worker=new Worker(workerUrl('orbit'),{type:'module'});
    this.worker.onmessage=({data}:MessageEvent<OrbitBatch>)=>{
     if(data.generation!==this.generation)return;
     this.pending.delete(data.start);
     // Hold the previous density until a complete current frame is available.
     this.batches=this.batches.filter(b=>b.generation===data.generation);
     this.batches.push(data);
     if(this.batches.length>2)this.batches.shift();
    };
    this.worker.onerror=(event)=>{event.preventDefault();this.useFallback();};
   }catch{this.useFallback();return;}
  }
  this.prepare(Math.floor(now/interval)*interval,true);
 }
 render(now:number,output:Float32Array){
  if(this.fallback){
   this.fallback.update(now,64);
   return this.fallback.render(now,output);
  }
  const start=Math.floor(now/interval)*interval;
  const ready=this.batches.find(b=>b.start===start);
  this.prepare(start);
  if(now>=start+interval*.5)this.prepare(start+interval);
  return ready?paintOrbits(ready,now,output):0;
 }
 destroy(){
  this.generation++;this.worker?.terminate();this.worker=undefined;this.rows=[];
  this.batches=[];this.pending.clear();this.fallback=undefined;
 }
}
