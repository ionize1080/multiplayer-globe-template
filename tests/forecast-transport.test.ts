import {test} from 'node:test';
import assert from 'node:assert/strict';
import {forecastSampler,missingGridValue,blockGeometry,type ForecastBlock} from '../src/forecast-block';
import {gridBytes,gridValues,readGrid,gridResponse} from '../src/forecast-transport';
import {forecastPoint} from '../src/forecast-point';
import {ForecastSequence} from '../src/client/weather-sequence';
import {roundedHour,hourMs} from '../src/weather-time';

function fixture(key:string,world=1,at=roundedHour()):ForecastBlock{
  const geo=key==='world'&&world===1?{west:0,north:90,width:360,height:181,step:1}:blockGeometry(key)!;
  const values=Array.from({length:geo.width*geo.height*6},(_,i)=>[274,724,10043,850,-126,48][i%6]+(i%51));
  return {key,...geo,time:new Date(at).toISOString(),fetchedAt:new Date().toISOString(),source:world===2?'Unidata':'NOAA',values};
}

test('Grid transport preserves every quantized value, missing cells and both global resolutions',async()=>{
  for(const [key,res] of [['world',1],['world',2],['0-8',.25],['17-2',.25]] as const){
    const block=fixture(key,res);
    const data=block.values as (number|null)[];
    data.splice(5,9,null,32767,null,-32767,null,0,-1,1,0);
    data[data.length-1]=null;
    const bytes=gridBytes(block);
    const expected=Int16Array.from(data,x=>x??missingGridValue);
    const decoded=gridValues(bytes,block,key);
    assert.deepEqual(decoded,expected);
    for(const compact of [true,false]){
      const packet=gridResponse({...block,stale:true},compact,'private, max-age=0');
      const copy=await readGrid(packet,key);
      assert.deepEqual(copy,{...block,values:expected,stale:true});
      assert.equal(copy.step,res);
      for(const field of ['temperature','humidity','pressure','cloud'] as const){
        const direct=forecastSampler([block],field),packed=forecastSampler([copy],field);
        for(const [y,x] of [[0,0],[0,1],[.4,.9],[3.27,1.26],[.5,5.2],[block.height-1.8,block.width-1.5]]){
          const lat=block.north-y*res,lon=block.west+x*res;
          assert.deepEqual(direct(lat,lon),packed(lat,lon));
        }
      }
    }
  }
});
test('A missing packed vector never becomes a storm and missing temperatures are not interpolated',async()=>{
  const block=fixture('5-5');
  const data=block.values as (number|null)[];
  data[5]=null;
  const get=()=>readGrid(gridResponse(block,true,'private'),'5-5');
  const wind=forecastPoint([await get()],29.96,100.01);
  assert.equal(wind?.current.wind_speed_10m,null);
  assert.equal(wind?.current.wind_direction_10m,null);
  data[6]=null;
  assert.equal(forecastPoint([await get()],29.96,100.01),null);
});
test('Grid reader refuses mismatched keys, invalid shape and overlong or truncated frames',async()=>{
  const block=fixture('5-5');
  const b=gridBytes(block);
  assert.throws(()=>gridBytes({...block,values:[]}));
  assert.throws(()=>gridValues(b.slice(1),block,'5-5'));
  assert.throws(()=>gridValues(b,{...block,width:90},'5-5'));
  await assert.rejects(()=>readGrid(gridResponse(block,true,'private'),'5-3'));
  for(const n of [1,b.length-2,b.length+2]){
    const headers=gridResponse(block,true,'private').headers;
    const body=new Response(new Uint8Array(n)).body!.pipeThrough(new CompressionStream('gzip'));
    await assert.rejects(()=>readGrid(new Response(body,{headers}),'5-5'),/Incomplete|Oversized/);
  }
  const packet=gridResponse(block,true,'private');
  const raw=await packet.arrayBuffer();
  await assert.rejects(()=>readGrid(new Response(raw.slice(0,-4),{headers:packet.headers}),'5-5'));
});
test('Timeline accepts compact frames and the legacy edge fallback at the same hour',async()=>{
  const when=roundedHour()+hourMs;
  for(const compact of [true,false]){
    const cache=new ForecastSequence(async path=>{
      const params=new URL(path,'https://example.org').searchParams;
      assert.equal(params.get('schema'),'4');
      return gridResponse(fixture(params.get('block')!,1,when),compact,'private');
    });
    const frame=await cache.get({bounds:{west:100,east:110,south:18,north:24},mode:'gfs',wind:false,scalar:true},when,()=>{});
    assert.ok(frame.blocks[0].values instanceof Int16Array);
    assert.equal(frame.valid,when);
    cache.clear();
  }
});
