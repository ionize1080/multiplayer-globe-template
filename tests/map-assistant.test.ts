import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mapMcp,selectionRect,footprint,distanceKm,validMapCalls} from '../src/map-mcp';
import {gridReadings,searchRegion} from '../src/client/map-observation';
import {readAnswer,evidenceList} from '@veaix/app-kit/client';
import {assistantSubject,mapAssistant} from '../src/server/map-assistant';
import {shortArc,bearingLabel} from '../src/client/bearing';

function tool(name:string,args:object={}){return {jsonrpc:'2.0',method:'tools/call',id:name,params:{name,arguments:args}};}
test('Map MCP negotiates per turn and only reads requested providers',async()=>{
  let captures=0;
  const mcp=mapMcp({map_view:()=>({lat:4,lon:-11}),map_image:()=>{captures++;return '/9j/';}});
  assert.ok('error' in (await mcp.dispatch(tool('map_view')))!);
  assert.deepEqual(await mcp.connect(),['map_view','map_image']);
  const [result]=await mcp.call([tool('map_view')],()=>{});
  assert.equal(JSON.parse(result.result.content[0].text).lon,-11);
  assert.equal(captures,0);
  await assert.rejects(mcp.call([tool('map_view'),tool('weather_grid')],()=>{}));
  assert.equal(validMapCalls([tool('map_image',{url:'https://other'})],['map_image']),false);
  assert.equal(validMapCalls([tool('map_image'),tool('map_image')],['map_image']),false);
  assert.equal(validMapCalls([{...tool('map_image'),id:'map_view'}],['map_image','map_view']),false);
  const [image]=await mcp.call([tool('map_image')],()=>{});
  assert.equal(image.result.content[0].mimeType,'image/jpeg');assert.equal(captures,1);
  mcp.close();
  assert.ok('error' in (await mcp.dispatch(tool('map_image')))!);assert.equal(captures,1);
});
test('right-to-left dragging, edge clipping, date line, bearing and locality',()=>{
  assert.deepEqual(selectionRect({x:240,y:303},{x:-8,y:20},720,520),{x:0,y:20,width:240,height:283});
  assert.deepEqual(selectionRect({x:1,y:2},{x:1,y:2},720,520,true),{x:0,y:0,width:153,height:154});
  assert.deepEqual(footprint([{lat:35,lon:176},{lat:26,lon:-179},{lat:20,lon:178}]),{north:35,south:20,west:176,east:-179,dateLine:true});
  assert.equal(footprint([]),null);
  assert.ok(distanceKm({lat:0,lon:179.9},{lat:0,lon:-179.9})<23);
  assert.match(searchRegion({lat:49,lon:151},undefined),/Okhotsk/);
  assert.ok(Math.abs(shortArc(2*Math.PI+.04)-.04)<1e-9);
  assert.match(bearingLabel(0),/北/);
});
test('forecast samples retain U and V, MSLP and grid valid time and do not borrow cells from another region',()=>{
  const source={key:'0-4',west:0,north:10,width:81,height:81,step:.25,time:'2026-01-01T00:00:00Z',fetchedAt:new Date().toISOString(),values:Array.from({length:81*81},()=>[250,750,9860,400,30,-40]).flat()};
  const data=gridReadings([source],[{lat:0,lon:10,row:2,col:3},{lat:49,lon:151,row:0,col:2}]);
  assert.equal(data?.validUTC,source.time);
  assert.deepEqual(data?.stats.pressureRangeHpa,[986,986]);assert.equal(data?.stats.peakSampleMps,5);
  assert.deepEqual(data?.rows,[[2,3,0,10,3,-4,5,986,25,75,40]]);
  assert.equal(gridReadings([source],[{lat:49,lon:151,row:2,col:3}]),undefined);
});
test('SSE supports split UTF-8, safe sources, interruption and abort',async()=>{
  const text='data: {"response":"气旋"}\r\n\r\ndata: {"response":"？"}\n\ndata: [DONE]\n\n';
  const bytes=new TextEncoder().encode(text);
  let result='';
  const cb={onDelta:(s:string)=>result+=s,onStart:()=>{},onStatus:()=>{},onSources:()=>{}};
  await readAnswer(new Response(new ReadableStream({start(c){for(const n of bytes)c.enqueue(new Uint8Array([n]));c.close();}})),cb);
  assert.equal(result,'气旋？');
  assert.deepEqual(evidenceList([{title:'Bad',url:'javascript:alert(2)'},{url:'file:///test'},{title:'NOAA',url:'https://noaa.gov/'}]).map(s=>s.title),['NOAA']);
  const references=evidenceList(Array.from({length:15},(_,n)=>({title:String(n+1),url:'https://example.com/source/'+(n+1)})));
  assert.equal(references.length,12);
  assert.equal(references[11].url,'https://example.com/source/12');
  await assert.rejects(readAnswer(new Response('data: {"error":"interrupted"}\n'),cb),/中断/);
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(readAnswer(new Response(new ReadableStream({start(c){c.error(controller.signal.reason);}})),cb),/abort/i);
});
test('assistant endpoint requires same origin POST and strips login headers before service binding',async()=>{
  const url='https://ionize.club/api/globe/assistant';
  let called=0;
  const env={MAIL_DB:{prepare(){return {bind:()=>({first:async()=>({id:1234}),all:async()=>({results:[1,2,3,4,5]})})};}},
    VEAIX:{fetch:async(t:string,r:RequestInit)=>{called++;assert.equal(t,'https://llm.veaix.com/map/v1');
      const h=new Headers(r.headers);
      assert.deepEqual([...h.keys()],called===1?['content-type','x-veaix-region','x-veaix-subject']:['content-type','x-veaix-purpose','x-veaix-region','x-veaix-subject']);
      assert.equal(h.get('x-veaix-region'),'other');
      assert.equal(h.get('x-veaix-subject'),await assistantSubject(env.MAIL_DB as unknown as D1Database,'user'));
      assert.notEqual(h.get('x-veaix-subject'),'b'.repeat(64));
      return new Response('ok');}}};
  const req=(origin:string,contentType='application/json')=>new Request(url,{method:'POST',headers:{origin,'Content-Type':contentType,cookie:'fake','X-Ionize-Region':'CN','X-Veaix-Purpose':'keys','X-Veaix-Subject':'b'.repeat(64)},body:'{}'});
  assert.equal((await mapAssistant(new Request(url),env,'user')).status,405);
  assert.equal((await mapAssistant(req('https://test.example'),env,'user')).status,403);
  assert.equal((await mapAssistant(req('https://ionize.club','text/plain'),env,'user')).status,403);
  assert.equal((await mapAssistant(req('https://ionize.club'),env,'user')).status,200);
  assert.equal(called,1);
  assert.equal((await mapAssistant(req('https://ionize.club'),env,'user',true)).status,200);
  assert.equal(called,2);
});

test('source previews preserve structured data and reject invalid values',()=>{
  const url='https://ionize.club/?guest=1&place=1850147&forecast=rain';
  const card={heading:'东京',primary:'12.3 mm',detail:'24 h · 累计降水',caption:'12/23 19:00 – 12/24 19:00'};
  assert.deepEqual(evidenceList([{url,title:'东京',preview:card}])[0].preview,card);
  assert.equal(evidenceList([{url,title:'东京',preview:{...card,primary:123}}])[0].preview,undefined);
});
