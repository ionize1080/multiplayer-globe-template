import {makeWindGrid} from './wind-paths';
type Axis={x:number;y:number;z:number};
type Frustum={up:Axis;right:Axis;dir:Axis;focal:number};
type Point={latitude:number;longitude:number};
type Sample=(lat:number,lon:number)=>{u:number|null;v:number|null};

/** At a fixed camera pose the geodetic position and the local projection of
 * east and north are constant. Cache their basis and only sample the new wind
 * when the forecast hour changes. A failed pick is a genuine hole in the grid. */
export function projection(width:number,height:number,pick:(x:number,y:number)=>Point|undefined,lens?:Frustum){
  const grid=makeWindGrid(width,height),{cols,rows,stride,vectors}=grid;
  const m=new Float64Array(cols*rows*6).fill(NaN);
  const built=new Uint8Array(rows);
  function project(j:number){
    for(let i=0;i<cols;i++){
      const x=i*stride,y=j*stride;
      const point=pick(x,y);
      if(!point)continue;
      const {latitude:lat,longitude:lon}=point;
      const k=(j*cols+i)*6,cos=Math.cos(lat);
      m[k]=lat*180/Math.PI;m[k+1]=lon*180/Math.PI;
      if(!lens){
        m[k+2]=1/Math.max(.015,cos);m[k+3]=0;m[k+4]=0;m[k+5]=-1;
        continue;
      }
      const {dir,right,up,focal}=lens;
      const sin=Math.sin(lat),a=Math.cos(lon),b=Math.sin(lon);
      const eastDepth=(-b*dir.x+a*dir.y)/focal;
      const northDepth=(-sin*a*dir.x-sin*b*dir.y+cos*dir.z)/focal;
      m[k+2]=-b*right.x+a*right.y-(x-width/2)*eastDepth;
      m[k+3]=-sin*a*right.x-sin*b*right.y+cos*right.z-(x-width/2)*northDepth;
      m[k+4]=b*up.x-a*up.y-(y-height/2)*eastDepth;
      m[k+5]=sin*a*up.x+sin*b*up.y-cos*up.z-(y-height/2)*northDepth;
    }
    built[j]=1;
  }
  function row(j:number,sample:Sample){
    if(!built[j])project(j);
    for(let i=0;i<cols;i++){
      const p=2*(j*cols+i),k=p*3;
      if(!Number.isFinite(m[k]))continue;
      const {u,v}=sample(m[k],m[k+1]);
      if(u==null||v==null||!Number.isFinite(u+v)){
        vectors[p]=vectors[p+1]=NaN;
        continue;
      }
      const dx=m[k+2]*u+m[k+3]*v,dy=m[k+4]*u+m[k+5]*v;
      const scale=Math.hypot(u,v)/Math.max(.0001,Math.hypot(dx,dy));
      vectors[p]=dx*scale;vectors[p+1]=dy*scale;
    }
  }
  return {row,grid};
}
