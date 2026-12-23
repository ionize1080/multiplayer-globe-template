import {workerUrl} from './worker-url';
import {buildWindPaths,type WindGrid} from './wind-paths';
type Paths=ReturnType<typeof buildWindPaths>;
type Next={id:number;grid:WindGrid;dense:boolean;done:(paths:Paths)=>void};

// Only the latest projected field is relevant. Keep one small grid in the UI
// for fallback if a worker is unavailable or the browser loses the module.
export class PathBuilder{
  private current?:Next;
  private serial=0;
  private timer?:ReturnType<typeof setTimeout>;
  private worker?:Worker;
  private closed=false;
  constructor(create=()=>new Worker(workerUrl('wind'),{type:'module'})){
    try{
      const worker=this.worker=create();
      worker.onmessage=({data}:{data:{id:number;paths:Paths}})=>{
        if(data.id===this.current?.id)this.finish(data.paths);
      };
      worker.onerror=()=>this.fallback();
      worker.onmessageerror=()=>this.fallback();
    }catch{this.worker=undefined;}
  }
  submit(grid:WindGrid,dense:boolean,done:Next['done']){
    if(this.closed)return;
    this.cancel();
    const id=++this.serial;
    this.current={id,grid,dense,done};
    if(!this.worker){this.fallback();return;}
    this.timer=setTimeout(()=>this.fallback(),2800);
    try{this.worker.postMessage({grid,dense,id});}
    catch{this.fallback();}
  }
  cancel(){
    clearTimeout(this.timer);
    this.current=undefined;
  }
  close(){
    this.cancel();this.closed=true;
    this.worker?.terminate();this.worker=undefined;
  }
  private finish(paths:Paths){
    const job=this.current;
    this.cancel();
    job?.done(paths);
  }
  private fallback(){
    this.worker?.terminate();this.worker=undefined;
    const job=this.current;
    if(job)this.finish(buildWindPaths(job.grid,job.dense));
  }
}
