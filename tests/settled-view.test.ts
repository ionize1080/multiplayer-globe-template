import assert from 'node:assert/strict';
import {test} from 'node:test';
import {settledView,type ViewAttempt} from '../src/client/settled-view';

function scope(load:(view:ViewAttempt)=>Promise<boolean|void>){
  let visible=true,resume:(()=>void)|undefined;
  const tasks=new Map<()=>void,number>();
  const view=settledView(100,load,{
    visible:()=>visible,
    reconnect(fn){resume=fn;return ()=>{resume=undefined;};},
    after(ms,fn){tasks.set(fn,ms);return ()=>tasks.delete(fn);}
  });
  return {
    view,tasks,
    resume:()=>resume?.(),
    visible(value:boolean){visible=value;resume?.();},
    async run(){
      assert.equal(tasks.size,1);
      const [[fn,ms]]=[...tasks];tasks.delete(fn);fn();
      await new Promise<void>(resolve=>setImmediate(resolve));
      return ms;
    }
  };
}

test('a stationary map recovers a lost page, then remains idle',async()=>{
  let count=0;
  const h=scope(async()=>++count>=2);
  h.view.schedule();
  assert.equal(await h.run(),100);
  assert.equal(await h.run(),600);
  h.resume();
  assert.equal(h.tasks.size,0);
  assert.equal(count,2);
});

test('a failed overlay has bounded retries, resumes on reconnect and stops on disposal',async()=>{
  const last:boolean[]=[];
  const h=scope(async attempt=>{last.push(attempt.last);throw Error('offline');});
  h.view.schedule(0);
  for(const ms of [0,600,2000,6000])assert.equal(await h.run(),ms);
  assert.equal(h.tasks.size,0);
  assert.deepEqual(last,[false,false,false,true]);
  h.visible(false);assert.equal(h.tasks.size,0);
  h.visible(true);assert.equal(await h.run(),0);
  h.view.dispose();
  h.resume();
  assert.equal(h.tasks.size,0);
});

test('a late detail response cannot redraw a prior city or schedule retries during a flight',async()=>{
  const gate=Promise.withResolvers<boolean>();
  let painted=0;
  const h=scope(async v=>{const ok=await gate.promise;if(v.active())painted++;return ok;});
  h.view.schedule();
  await h.run();
  h.view.start();
  h.view.schedule();
  gate.resolve(false);
  await new Promise<void>(resolve=>setImmediate(resolve));
  h.resume();
  assert.equal(painted,0);
  assert.equal(h.tasks.size,0);
  h.view.end();
  h.view.schedule(15);
  assert.equal(await h.run(),15);
  assert.equal(painted,1);
  h.view.start();
  assert.equal(h.tasks.size,0);
});

test('a hidden or offline map defers its initial request until it is visible and connected',async()=>{
  let count=0;
  const h=scope(async()=>{count++;});
  h.visible(false);
  h.view.schedule();
  assert.equal(h.tasks.size,0);
  h.visible(true);
  await h.run();
  h.resume();
  assert.equal(count,1);
  assert.equal(h.tasks.size,0);
});
