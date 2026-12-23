import type {CloudModel,ModelChoice,ModelDirectory,PersonalProvider} from '@veaix/app-kit/client';

export type SiteRoute='site'|'workers-qwen';
export type Session={version?:string;directory:ModelDirectory;provider:PersonalProvider;model:string};
export type DirectoryState='idle'|'loading'|'retrying'|'ready'|'unavailable';
export const isCurrent=(session:Session|undefined,rows:CloudModel[])=>!session?.version||rows.some(
  r=>r.provider===session.provider&&r.version===session.version&&r.directory.models.some(m=>m.id===session.model));

// Freeze routing at submit time. Choosing a model for the next question must
// never reroute the current request, its tools, or the ongoing stream.
export function submittedModel(site:SiteRoute,session:Session|undefined,rows:CloudModel[],key:string):ModelChoice {
  if(!session)return {routeId:site};
  const {provider,version,model}=session;
  if(version){
    if(!isCurrent(session,rows))throw Error('云端连接已变更，请重新选择模型。');
    return {routeId:'personal',connection:{provider,saved:version,model}};
  }
  if(!key)throw Error('请重新连接个人密钥。');
  return {routeId:'personal',connection:{provider,key,model}};
}

type Read=(signal:AbortSignal)=>Promise<CloudModel[]>;
// Only retry the read-only catalogue. Do not replay questions, changes or a
// failed authentication. A mutation always wins over an earlier list request.
export class CloudDirectoryReader {
  private current?:AbortController;
  cancel(){
    this.current?.abort();
    this.current=undefined;
  }
  async load(read:Read,change:(state:DirectoryState,rows?:CloudModel[])=>void) {
    this.cancel();
    const controller=new AbortController();
    this.current=controller;
    for(const [i,ms] of [7000,12000].entries()){
      if(controller.signal.aborted)return;
      change(i?'retrying':'loading');
      const timeout=AbortSignal.timeout(ms);
      const signal=AbortSignal.any([controller.signal,timeout]);
      try{
        const rows=await read(signal);
        if(controller.signal.aborted)return;
        change('ready',rows);
        break;
      }catch(e){
        if(controller.signal.aborted)return;
        if(!i&&(timeout.aborted||e instanceof TypeError||(e as Error)?.name==='TimeoutError'))continue;
        change('unavailable');
        break;
      }
    }
    if(this.current===controller)this.current=undefined;
  }
}
