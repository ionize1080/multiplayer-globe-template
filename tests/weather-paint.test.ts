import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blockGeometry,regionalKeys,type ForecastBlock} from '../src/forecast-block';
import {forecastFootprint,forecastIdentity,layerBlend,globe} from '../src/client/weather-footprint';

function block(key:string):ForecastBlock{
  return {key,...blockGeometry(key)!,source:'NOAA',time:'2026-12-20T01:00:00Z',fetchedAt:'2026-12-20T00:47:30Z',run:'2026121918',values:[]};
}
test('fixed camera or refetch of identical model output cannot invalidate the texture',()=>{
  const sample=block('5-5');
  const key=forecastIdentity([sample]);
  assert.equal(forecastIdentity([{...sample,fetchedAt:'2026-12-20T01:12:00Z'}]),key);
  assert.notEqual(forecastIdentity([{...sample,time:'2026-12-20T02:00:00Z'}]),key);
  assert.notEqual(forecastIdentity([{...sample,run:'2026122000'}]),key);
  assert.notEqual(forecastIdentity([{...sample,step:1}]),key);
  assert.notEqual(forecastIdentity([],sample.time),forecastIdentity([],sample.fetchedAt));
});
test('Shanghai can pan across block edges without rerasterizing the same tile set',()=>{
  const a={west:119,east:122,south:30.5,north:33},b={...a,west:118.995,north:33.004};
  const tiles=regionalKeys(a).map(block);
  assert.equal(tiles.length,2);
  assert.deepEqual(forecastFootprint(a,tiles,false,false),{west:100,east:140,south:30,north:50});
  assert.deepEqual(forecastFootprint(a,tiles,false,false),forecastFootprint(b,tiles,false,false));
  assert.deepEqual(forecastFootprint(a,tiles,true,false),a);
  assert.deepEqual(forecastFootprint(a,[block('world')],false,false),globe);
  assert.deepEqual(forecastFootprint(b,[tiles[0],block('world')],false,true),b);
});
test('cross-meridian textures retain the correct west edge',()=>{
  for(const [west,east,w,e] of [[-3,4,-20,20],[178,-179,160,-160]]){
    const b={west,east,north:6,south:-4};
    const tiles=regionalKeys(b).map(block);
    assert.deepEqual(forecastFootprint(b,tiles,false,false),{west:w,east:e,north:10,south:-10});
  }
});
test('weather opacity stays constant while the next texture becomes visible',()=>{
  for(const alpha of [.1,.3,.56,.9,1])for(let n=0;n<=100;n++){
    const {old,next}=layerBlend(alpha,n/100);
    assert.ok(Math.abs(next+old*(1-next)-alpha)<1e-10);
    assert.ok(old>=0&&old<=1&&next>=0&&next<=1);
  }
});
