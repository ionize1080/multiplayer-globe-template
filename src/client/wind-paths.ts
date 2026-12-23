/** Project the model onto a sparse screen grid once per settled camera pose.
 * Linear interpolation is applied to vector components, never direction angles. */
export type WindGrid={
  width:number;height:number;stride:number;cols:number;rows:number;
  // Each pair points downwind in screen coordinates. Units carry the speed in m/s.
  vectors:Float32Array;
};
export function makeWindGrid(width:number,height:number):WindGrid{
  const stride=Math.max(13,Math.ceil(Math.sqrt(width*height/5400)));
  const cols=Math.ceil(width/stride)+1,rows=Math.ceil(height/stride)+1;
  return {width,height,stride,cols,rows,vectors:new Float32Array(cols*rows*2).fill(NaN)};
}
export function windAt(g:WindGrid,x:number,y:number,out:Float64Array){
  if(x<0||y<0||x>g.width||y>g.height)return false;
  const gx=x/g.stride,gy=y/g.stride;
  const left=Math.min(g.cols-2,Math.floor(gx)),top=Math.min(g.rows-2,Math.floor(gy));
  const fx=gx-left,fy=gy-top,i=2*(top*g.cols+left),j=i+2*g.cols,a=g.vectors;
  for(let c=0;c<2;c++){
    out[c]=(a[i+c]*(1-fx)+a[i+c+2]*fx)*(1-fy)+(a[j+c]*(1-fx)+a[j+c+2]*fx)*fy;
  }
  // A missing corner, including the far side of the globe, must never be bridged.
  const speed=Math.hypot(out[0],out[1]);
  if(!Number.isFinite(speed)||speed<.16)return false;
  const scale=Math.min(88,16*Math.sqrt(speed))/speed;
  out[0]*=scale;out[1]*=scale;out[2]=speed;
  return true;
}

const ticks=14;
export const windStep=.13;
export const windPeriod=2*ticks*windStep;
export const windVertexSize=8;
export function buildWindPaths(g:WindGrid,dense=false) {
  // Re-seed deterministically so identical views produce identical trajectories.
  let seed=0x2134a987;
  function rand(){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  }
  const step=Math.max(dense?17:24,Math.sqrt(g.width*g.height/(dense?4100:2450)));
  const cols=Math.ceil(g.width/step),rows=Math.ceil(g.height/step);
  const a=new Float32Array(cols*rows*((2*ticks+1)*2+2)*windVertexSize);
  const v=new Float64Array(3),path=new Float32Array((2*ticks+1)*5);
  let offset=0,count=0;
  for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
    const sx=(col+rand())*g.width/cols,sy=(row+rand())*g.height/rows;
    const phase=rand()*windPeriod;
    let lo=ticks,hi=ticks;
    // Second-order midpoint integration follows curved flow near troughs and eddies.
    for(let sign=-1;sign<=1;sign+=2){
      let x=sx,y=sy;
      const dt=windStep*sign;
      for(let n=0;n<=ticks;n++){
        if(!windAt(g,x,y,v))break;
        const t=ticks+sign*n,i=5*t,len=Math.hypot(v[0],v[1]);
        path[i]=x;path[i+1]=y;path[i+2]=-v[1]/len;path[i+3]=v[0]/len;path[i+4]=v[2];
        if(sign===1)hi=t;else lo=t;
        if(n===ticks||!windAt(g,x+dt*.5*v[0],y+dt*.5*v[1],v))break;
        x+=dt*v[0];y+=dt*v[1];
      }
    }
    if(hi-lo<3)continue;
    count++;
    // Degenerate triangles join separate paths in a single triangle strip.
    for(let t=lo;t<=hi;t++)for(let side=-1;side<=1;side+=2){
      const i=t*5,repeat=t===lo&&side===-1||t===hi&&side===1?2:1;
      for(let r=0;r<repeat;r++){
        a[offset++]=path[i];a[offset++]=path[i+1];
        a[offset++]=path[i+2]*side;a[offset++]=path[i+3]*side;
        a[offset++]=side;a[offset++]=t*windStep;a[offset++]=phase;a[offset++]=path[i+4];
      }
    }
  }
  return {data:a.subarray(0,offset),count};
}
