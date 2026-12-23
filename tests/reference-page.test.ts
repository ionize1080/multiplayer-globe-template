import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {loadCityPages,referenceLoader} from '../src/client/reference-page';

test('concurrent overlays share one parse, separate revisions stay independent, and failures can retry',async()=>{
  let calls=0;
  const read=referenceLoader(async path=>{
    calls++;
    if(calls===1)return new Response(null,{status:503});
    return Response.json({path});
  });
  const a='/data/reference/index.json?v=a',b='/data/reference/index.json?v=b';
  const initial=read(a,'high');
  assert.equal(initial,read(a));
  await assert.rejects(initial);
  const [first,again,next]=await Promise.all([read(a),read(a),read(b)]);
  assert.equal(calls,3);
  assert.equal(first,again);
  assert.deepEqual(next,{path:b});
  assert.notEqual(await read(a),first);
  assert.equal(calls,4);
});

test('slow detail runs in parallel while regional cities can render first',async()=>{
  let publish!:()=>void;
  const early=new Promise<void>(resolve=>publish=resolve);
  const gate=Promise.withResolvers<void>();
  const started:string[]=[];
  let seen=0;
  const result=loadCityPages(['2-1','towns/d4-5','towns/d3-4'],async key=>{
    started.push(key);
    if(key.startsWith('towns/'))await gate.promise;
    if(key.endsWith('3-4'))throw Error('unavailable');
  },()=>{seen++;publish();});
  assert.equal(started.length,3);
  await early;
  gate.resolve();
  assert.equal(await result,true);
  assert.equal(seen,1);
});

test('already ready pages render once, failed region does not erase available local pages',async()=>{
  for(const keys of [['2-1','towns/d4-5'],['2-1'],['towns/d4-5'],[]]){
    assert.equal(await loadCityPages(keys,async()=>[],()=>assert.fail('duplicate paint')),false);
  }
  assert.equal(await loadCityPages(['2-1','towns/d4-5'],async k=>{
    if(k==='2-1')throw Error('missing');
    return [];
  },()=>assert.fail('empty region')),true);
  const rules=readFileSync('public/_headers','utf8');
  assert.match(rules,/\/data\/reference\/\*\s+Cache-Control: public, max-age=3600/);
  assert.doesNotMatch(rules,/\/api\//);
});
