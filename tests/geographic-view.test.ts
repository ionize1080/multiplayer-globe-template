import {test} from 'node:test';
import assert from 'node:assert/strict';
import {geographicView} from '../src/client/geographic-view';
const m=6378137*Math.PI/180;
const rect=(dx:number,dy:number)=>({left:-dx*m/2,right:dx*m/2,top:dy*m/2,bottom:-dy*m/2});
test('2D view uses map extent even above 3000 km and wraps the date line',()=>{
 const c=geographicView(172*m,35*m,6378137,rect(64,32))!;
 assert.equal(Math.round(c.west),140);assert.equal(Math.round(c.east),-156);
 assert.equal(Math.round(c.south),19);assert.equal(Math.round(c.north),51);
 const out={x:0,y:0};
 assert.equal(c.project(-172,43,1024,512,out),out);
 assert.equal(Math.round(out.x),768);assert.equal(Math.round(out.y),128);
 c.project(172,35,1024,512,out);
 assert.equal(Math.round(out.x),512);assert.equal(Math.round(out.y),256);
});
test('2D view respects narrow spans, high latitudes and non-centred viewports',()=>{
 const f=rect(.005,.002),c=geographicView(-118*m,34*m,6378137,f)!;
 const p=c.project(-118.00125,33.9995,1000,400,{x:0,y:0});
 assert.ok(Math.abs(p.x-250)<.0001&&Math.abs(p.y-300)<.0001);
 const g=geographicView(90*m,80*m,6378137,rect(405,180))!;
 assert.deepEqual([g.west,g.east,g.north],[-180,180,90]);
 assert.equal(geographicView(1,1,6378137,rect(0,2)),undefined);
 const offset=geographicView(10*m,0,6378137,{...rect(20,10),left:0})!;
 assert.equal(Math.round(offset.project(10,0,1000,500,p).x),0);
});
