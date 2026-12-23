import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {atlasStats} from '../src/server/atlas-stats';
import {readAtlasPage} from '../src/client/read-atlas-page';

const base='https://ionize.club/api/globe/atlas/stats?layer=animals&west=101&east=103&south=23&north=24&stream=1';
test('real local pages resolve animal names without one API call per species and counts arrive first',async()=>{
 const original=globalThis.fetch;
 let apiCalls=0,pages=0;
 globalThis.fetch=async input=>{
  apiCalls++;
  assert.ok(String(input).includes('/occurrence/search'));
  return Response.json({count:8401,facets:[{field:'SPECIES_KEY',counts:[{name:'9687165',count:413},{name:'5231190',count:34},{name:'5231198',count:21}]}]});
 };
 try{
  const assets={async fetch(request:Request){
   pages++;const path=new URL(request.url).pathname;
   assert.match(path,/^\/data\/taxonomy\/(104|193)\.json$/);
   return new Response(readFileSync('public'+path),{headers:{'content-type':'application/json'}});
  }};
  const response=await atlasStats(new Request(base),assets as never);
  const frames:any[]=[];
  const page=await readAtlasPage(response,q=>frames.push(q));
  assert.equal(page.partial,false);assert.equal(page.pending,false);assert.equal(page.rows[0].chineseName,'白鹡鸰');
  assert.equal(page.rows[0].name,'Motacilla alba');assert.equal(page.rows[0].group,'bird');
  assert.equal(page.rows[1].name,'Passer domesticus');
  assert.equal(pages,2);assert.equal(apiCalls,1);
  assert.equal(frames[0].totalRecords,8401);assert.equal(frames[0].rows[0].count,413);assert.equal(frames[0].pending,true);
  assert.equal(frames[0].rows[0].chineseName,'');
 }finally{globalThis.fetch=original;}
});
test('cross-kingdom or missing entries cannot attach an incorrect name to an occurrence',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async input=>{
  if(String(input).includes('/occurrence/search'))return Response.json({count:3,facets:[{field:'SPECIES_KEY',counts:[{name:'2687885',count:3}]}]});
  return Response.json({key:2,canonicalName:'Wrong ID'});
 };
 try{
  const assets={fetch:async()=>Response.json({2687885:['Ginkgo biloba','银杏','conifer','p']})};
  const response=await atlasStats(new Request(base),assets as never);
  const page=await readAtlasPage(response,()=>{});
  assert.equal(page.partial,true);assert.equal(page.rows[0].name,'物种 2687885');assert.equal(page.rows[0].chineseName,'');
 }finally{globalThis.fetch=original;}
});
test('the streamed page tolerates UTF-8 split across bytes, partial responses and legacy JSON',async()=>{
 const header={'content-type':'application/x-ndjson'};
 const data={totalRecords:7,rows:[{chineseName:'白鹡鸰'}],pending:true};
 const bytes=new TextEncoder().encode(JSON.stringify(data)+'\n');
 const r=new Response(new ReadableStream({start(c){for(const b of bytes)c.enqueue(Uint8Array.of(b));c.close();}}),{headers:header});
 const partial=await readAtlasPage(r,()=>{});
 assert.equal(partial.rows[0].chineseName,'白鹡鸰');assert.equal(partial.partial,true);
 assert.deepEqual(await readAtlasPage(Response.json(data),()=>{}),data);
});
