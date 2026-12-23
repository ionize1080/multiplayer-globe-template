import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stationSlot,stationRefreshDelay,type StationFeed} from '../src/home-stations';
import {readFeed,saveFeed} from '../src/server/feed-cache';

test('an edge HIT with a 4-hour browser TTL cannot prolong short lived observatory data',async()=>{
  const key=new Request('https://ionize.club/.cache/stations/v5/1');
  let stored:Response|undefined,puts=0;
  const cache={match:async()=>stored?.clone(),put:async (_:Request,r:Response)=>{stored=r;puts++;}} as unknown as Cache;
  const ctx={waitUntil:(p:Promise<unknown>)=>{void p;}};
  const real=Date.now;let now=Date.parse('2026-12-23T05:29:30.000Z');Date.now=()=>now;
  try{
    const miss=saveFeed(key,Response.json({value:7}),30,ctx,cache);
    assert.equal(miss.headers.get('Cache-Control'),'private, max-age=30, must-revalidate');
    assert.equal(miss.headers.get('X-Ionize-Fresh-Until'),null);
    assert.equal(stored!.headers.get('Cache-Control'),'public, max-age=30');
    stored!.headers.set('Cache-Control','public, max-age=14400');
    now+=19000;
    const hit=await readFeed(key,cache);
    assert.equal(hit!.headers.get('Cache-Control'),'private, max-age=11, must-revalidate');
    assert.equal(hit!.headers.get('X-Ionize-Fresh-Until'),null);
    assert.deepEqual(await hit!.json(),await miss.json());
    now+=11000;
    assert.equal(await readFeed(key,cache),undefined);
    stored!.headers.delete('X-Ionize-Fresh-Until');
    assert.equal(await readFeed(key,cache),undefined);
    saveFeed(null,Response.json({}),30,ctx,cache);assert.equal(puts,1);
  }finally{Date.now=real;}
});
test('visitor feed refresh follows the actual slot and retries stale data sooner',()=>{
  const feed:StationFeed={updated:'2026-12-23T05:17:00.000Z',cities:{}};
  const now=Date.parse('2026-12-23T05:25:00Z');
  assert.equal(stationRefreshDelay(feed,now),300350);
  assert.equal(stationRefreshDelay(feed,now+299990),360);
  assert.equal(stationSlot(now+300000),stationSlot(now)+1);
  assert.equal(stationRefreshDelay(feed,now+300000),60000);
  feed.cities[0]={time:'05:15',humidity:null,temperature:8,windSpeed:null,weatherCode:null,stale:true,source:'GFS'};
  assert.equal(stationRefreshDelay(feed,now),60000);
});
