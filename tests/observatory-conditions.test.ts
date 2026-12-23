import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blockGeometry,forecastSampler,type ForecastBlock} from '../src/forecast-block';
import {cellKey,cropConditions,sampleConditions} from '../src/observatory-conditions';
import {conditionsResponse} from '../src/server/observatory-conditions';

function synthetic(key='world',step=1):ForecastBlock{
  const geo=key==='world'?{width:360/step,height:180/step+1,west:0,north:90,step}:blockGeometry(key)!;
  const values=Array.from({length:geo.width*geo.height*6},(_,i)=>{
    const k=Math.floor(i/6);
    return [k%425-120,k%900,0,0,k%200-110,k%300-170][i%6];
  });
  return {...geo,values,key,time:'2026-12-23T03:00:00Z',fetchedAt:'2026-12-23T03:02:00Z'};
}
test('visitor readings agree with the full map at the poles, cities, meridians and regional boundaries',()=>{
  for(const step of [1,2,.25]){
    const world=step===.25?null:synthetic('world',step);
    for(const [lat,lon] of [[1.288,103.83],[23.6,102.83],[0,-.01],[0,0],[ -4.5,180],[5,-180],[90,0],[-90,179.9],[30,120],[34.0522,-118.24]]){
      const location={lat,lon},key=cellKey(location);
      const block=world||synthetic(key);
      const tile=cropConditions(block,key);
      const point=sampleConditions(tile,location)!;
      const at=forecastSampler([block],'temperature')(lat,lon);
      assert.equal(tile.values.length,4*(20/step+1)**2);
      assert.equal(point.temperature,Math.round(at.temperature!*10)/10);
      assert.equal(point.windSpeed,Math.round(36*at.wind!)/10);
      assert.equal(point.humidity,Math.round(forecastSampler([block],'humidity')(lat,lon).temperature!));
      assert.equal(point.step,step);
      assert.equal(point.weatherCode,null);
    }
  }
});
test('guests cannot request custom points or a global forecast through the tile route',async()=>{
  for(const key of ['','world','18-3','7-9','1-1;2-2','3.1,-15','-1-2','01-0']){
    const request=new Request('https://ionize.club/api/observatory/conditions?cell='+encodeURIComponent(key));
    const r=await conditionsResponse(request,null!,null!);
    assert.equal(r.status,400,key);
  }
  const sparse=synthetic('5-4');
  sparse.values.fill(null);
  const tile=cropConditions(sparse,'5-4');
  assert.equal(sampleConditions(tile,{lat:1,lon:103}),undefined);
  assert.equal(sampleConditions(tile,{lat:1,lon:120}),undefined);
});
