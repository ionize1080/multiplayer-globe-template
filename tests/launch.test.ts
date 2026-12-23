import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {launchMode,launchSession} from '../src/client/launch';

test('guest citations ignore saved map mode and never request an authenticated session',async()=>{
  const guest=launchMode('ionize.club','?guest=1&place=1880252&forecast=rain&explore=1','drag');
  assert.equal(guest,'guest');
  let calls=0;
  const login=await launchSession(guest,async()=>{calls++;throw Error();});
  assert.equal(calls,0);
  assert.deepEqual(login,{user:null});
  assert.equal(launchMode('ionize.club','?place=1880252','drag'),'home');
});
test('a direct link or restored map can enter without first constructing the home globe',()=>{
  assert.equal(launchMode('map.ionize.club','?guest=1'),'standalone');
  assert.equal(launchMode('ionize.club','?explore=1&other=2'),'direct');
  assert.equal(launchMode('ionize.club','','drag'),'direct');
  assert.equal(launchMode('ionize.club','?explore=10'),'home');
  assert.equal(launchMode('ionize.club','?q=explore=1','rotate'),'home');
});
test('only an uncached valid identity can warm the map route',async()=>{
  const result=await launchSession('direct',async(url,init)=>{
    assert.equal(url,'/api/globe/me');
    assert.equal(init?.cache,'no-store');
    return Response.json({user:{email:'visitor@example.invalid'}});
  });
  assert.equal(result.user?.email,'visitor@example.invalid');
  assert.deepEqual(await launchSession('direct',async()=>Response.json({user:{}})),{user:null});
  assert.deepEqual(await launchSession('standalone',async()=>new Response(null,{status:503})),{user:null,failed:true});
  assert.deepEqual(await launchSession('home',async()=>{throw Error();}),{user:null,failed:true});
});


// Exercise the HTML guard in isolation. The substituted module loader only
// resolves the promise supplied by each test. No browser or network required.
function guard({offline=false,blocked=false,recent=false}={}){
  const page=readFileSync('public/index.html','utf8');
  const source=page.match(/<script id="boot-import">([\s\S]*?)<\/script>/)?.[1];
  if(!source)throw Error('Missing boot guard');
  const loader=/import\('\/dist\/v\/bootstrap-[A-Z0-9]+\.js'\)/;
  assert.match(source,loader);
  const status={textContent:'',isConnected:true};
  let manual=false,reloads=0,started=0,id=0,last=recent?Date.now():0;
  const timers=new Map<number,{call:()=>void;ms:number}>();
  const run=(ms:number)=>{
    for(const [index,timer] of timers)if(timer.ms===ms){timers.delete(index);timer.call();}
  };
  let accept!:(v:{start:()=>void})=>void,fail!:()=>void;
  const module=new Promise<{start:()=>void}>((ok,no)=>{accept=ok;fail=no;});
  vm.runInNewContext(source.replace(loader,'module'),{
    document:{getElementById:(s:string)=>s==='boot-status'?status:{classList:{add(){manual=true;}}}},
    sessionStorage:{getItem(){if(blocked)throw Error();return last;},removeItem(){last=0;},setItem(_k:string,v:string){last=Number(v);}},
    module,navigator:{onLine:!offline},location:{reload(){reloads++;}},
    setTimeout(call:()=>void,ms:number){timers.set(++id,{call,ms});return id;},
    clearTimeout(k:number){timers.delete(k);}
  });
  const flush=()=>new Promise<void>(resolve=>setImmediate(resolve));
  return {run,fail,flush,status,get report(){return {manual,reloads,started};},ok(){accept({start(){started++;}});}};
}
test('a missing bootstrap can recover once, with manual fallback for repeated failure or private storage',async()=>{
  const retry=guard();
  retry.fail();await retry.flush();retry.run(900);retry.run(12000);
  assert.equal(retry.report.reloads,1);
  for(const options of [{offline:true},{recent:true},{blocked:true}]){
    const page=guard(options);
    page.fail();await page.flush();page.run(900);
    assert.deepEqual(page.report,{manual:true,reloads:0,started:0});
  }
});
test('a late but successful entry cancels pending recovery and avoids refreshing a live map',async()=>{
  const slow=guard();slow.run(12000);slow.ok();await slow.flush();slow.run(900);
  assert.deepEqual(slow.report,{manual:false,reloads:0,started:1});
  const working=guard();working.ok();await working.flush();working.run(12000);working.run(900);
  assert.deepEqual(working.report,{manual:false,reloads:0,started:1});
});
