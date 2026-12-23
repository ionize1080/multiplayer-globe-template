import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeWindGrid,windAt,buildWindPaths,windVertexSize,windPeriod} from '../src/client/wind-paths';
import {weatherColor} from '../src/client/weather-render';

function constant(u:number,v:number){
 const grid=makeWindGrid(480,300);
 for(let i=0;i<grid.vectors.length;i+=2){grid.vectors[i]=u;grid.vectors[i+1]=v;}
 return grid;
}
test('ribbons have stable geometry and time increases downwind',()=>{
 const g=constant(3,-4),a=buildWindPaths(g),b=buildWindPaths(g);
 assert.deepEqual(a,b);
 assert.ok(a.count>100&&buildWindPaths(g,true).count>a.count);
 const d=a.data,s=windVertexSize;
 let segments=0;
 for(let i=0;i<d.length;i+=s){
   assert.ok(d[i]>=0&&d[i]<=g.width&&d[i+1]>=0&&d[i+1]<=g.height);
   assert.ok(d[i+5]>=0&&d[i+5]<=windPeriod+.0001&&d[i+7]===5);
   if(i>0&&d[i+6]===d[i-s+6]&&d[i+5]>d[i-s+5]){
     assert.ok(d[i]>d[i-s]&&d[i+1]<d[i-s+1]);segments++;
   }
 }
 assert.ok(segments>a.count*3);
});
test('no trails bridge calm zones or missing forecast cells',()=>{
 const g=constant(0,0),v=new Float64Array(3);
 assert.equal(buildWindPaths(g).count,0);
 g.vectors[0]=4;
 assert.equal(windAt(g,1,1,v),true);
 g.vectors[2]=NaN;
 assert.equal(windAt(g,1,1,v),false);
 assert.equal(windAt(g,-.1,0,v),false);
 assert.equal(windAt(g,1,g.height+1,v),false);
 const a=constant(4,0);
 a.vectors[2]=-4;
 assert.equal(windAt(a,a.stride/2,0,v),false);
});
test('wind speed is monotonic and the wind-only scale agrees with its legend',()=>{
 const v=new Float64Array(3);
 assert.equal(windAt(constant(2,0),20,40,v),true);
 const slow=v[0];
 assert.ok(windAt(constant(12,0),20,40,v)&&v[0]>slow);
 assert.deepEqual(weatherColor(10,false),[87,193,137]);
 assert.deepEqual(weatherColor(50,false),weatherColor(30,false));
});

import {projection} from '../src/client/wind-projection';
import {PathBuilder} from '../src/client/wind-path-builder';
test('A steady camera reuses all ellipsoid picks and invalidates wind samples between model frames',()=>{
 let picks=0;
 const face=projection(320,200,(x,y)=>{
  picks++;return x<13?undefined:{longitude:x*.001,latitude:y*.001};
 });
 const fill=(u:number|null,v:number|null)=>{
   for(let j=0;j<face.grid.rows;j++)face.row(j,()=>({u,v}));
 };
 fill(3,4);
 assert.equal(picks,face.grid.rows*face.grid.cols);
 assert(Number.isNaN(face.grid.vectors[0]));
 assert.deepEqual(Array.from(face.grid.vectors.slice(2,4)),[3,-4]);
 fill(null,null);assert.ok(face.grid.vectors.every(Number.isNaN));
 fill(-3,4);
 assert.equal(picks,face.grid.rows*face.grid.cols);
 assert.deepEqual(Array.from(face.grid.vectors.slice(2,4)),[-3,-4]);
});
test('Cached 3D screen directions agree with the perspective derivative including horizon tilt',()=>{
 const q=Math.SQRT1_2;
 const lens={dir:{x:-q,y:0,z:-q},right:{x:0,y:1,z:0},up:{x:-q,y:0,z:q},focal:730};
 const w=980,h=607;
 const {row,grid}=projection(w,h,(x,y)=>({longitude:(x-w*.5)/w,latitude:(h-y)/h}),lens);
 let p=0;
 for(const [u,v] of [[12.5,4],[0,7],[-7.2,3.3],[4,-3]]){
   p=0;
   for(let j=0;j<grid.rows;j++){
     row(j,()=>({u,v}));
     for(let i=0;i<grid.cols;i++){
       const x=i*grid.stride,y=j*grid.stride,lat=(h-y)/h,lon=(x-w*.5)/w;
       const vx=-u*Math.sin(lon)-v*Math.sin(lat)*Math.cos(lon);
       const vy=u*Math.cos(lon)-v*Math.sin(lat)*Math.sin(lon),vz=v*Math.cos(lat);
       const depth=-(vx+vz)*q/lens.focal;
       const dx=vy-(x-w/2)*depth,dy=(vx-vz)*q-(y-h/2)*depth;
       const r=Math.hypot(u,v)/Math.max(.0001,Math.hypot(dx,dy));
       assert.ok(Math.abs(grid.vectors[p++]-dx*r)<1e-5);
       assert.ok(Math.abs(grid.vectors[p++]-dy*r)<1e-5);
     }
   }
 }
});
test('Obsolete geometry never replaces a more recent wind frame or a closed map',()=>{
 const sent:any[]=[],done:number[]=[];
 const worker:any={postMessage:(job:any)=>sent.push(job),terminate:()=>{}};
 const builder=new PathBuilder(()=>worker);
 const grid=constant(3,4),issue=()=>builder.submit(grid,false,paths=>done.push(paths.count));
 const read=(index:number)=>worker.onmessage({data:{id:sent[index].id,paths:{count:index}}});
 issue();issue();read(0);read(1);read(1);
 issue();builder.cancel();read(2);
 issue();builder.close();read(3);issue();
 assert.deepEqual(done,[1]);assert.equal(sent.length,4);
});
test('A failed module falls back to the identical path calculation without duplicate callbacks',()=>{
 const worker:any={postMessage:()=>{},terminate:()=>{}};
 const builder=new PathBuilder(()=>worker),grid=constant(3,4);
 const expected=buildWindPaths(grid,true);
 let calls=0;
 builder.submit(grid,true,paths=>{assert.deepEqual(paths,expected);calls++;});
 worker.onerror();worker.onmessageerror();
 assert.equal(calls,1);builder.close();
});
