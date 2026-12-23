// A generation owns one settled camera view. Payloads may be cached after
// departure, but only the current view can create layers or publish labels.
export type ViewAttempt={active:()=>boolean;last:boolean};
type Hooks={
  visible:()=>boolean;
  reconnect:(resume:()=>void)=>()=>void;
  after:(delay:number,work:()=>void)=>()=>void;
};
const browser:Hooks={
  visible:()=>!document.hidden&&navigator.onLine!==false,
  reconnect(resume){
    document.addEventListener('visibilitychange',resume);
    window.addEventListener('online',resume);
    return ()=>{document.removeEventListener('visibilitychange',resume);window.removeEventListener('online',resume);};
  },
  after(delay,work){
    const timer=setTimeout(work,delay);
    return ()=>clearTimeout(timer);
  }
};

export function settledView(
  delay:number,
  update:(view:ViewAttempt)=>Promise<boolean|void>,
  hooks:Hooks=browser
){
  const backoff=[600,2000,6000];
  let sequence=0,closed=false,moving=false,waiting=false;
  let cancel:(()=>void)|undefined;
  const active=(id:number)=>!closed&&!moving&&sequence===id;
  function queue(id:number,ms:number,attempt:number){
    cancel?.();
    waiting=true;
    if(!hooks.visible())return;
    cancel=hooks.after(ms,()=>{
      if(!active(id)||!hooks.visible())return;
      cancel=undefined;
      waiting=false;
      const last=attempt===backoff.length;
      const done=(ok:boolean|void)=>{
        if(!active(id)||ok!==false)return;
        // A restored connection can re-arm even an exhausted retry budget.
        waiting=true;
        if(!last)queue(id,backoff[attempt],attempt+1);
      };
      void update({active:()=>active(id),last}).then(done,()=>done(false));
    });
  }
  function schedule(ms=delay){
    if(!closed&&!moving)queue(++sequence,ms,0);
  }
  const detach=hooks.reconnect(()=>{if(waiting&&hooks.visible())schedule(0);});
  return {
    schedule,
    start(){moving=true;sequence++;waiting=false;cancel?.();},
    end(){moving=false;schedule();},
    dispose(){closed=true;sequence++;cancel?.();detach();}
  };
}
