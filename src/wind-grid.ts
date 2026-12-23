/** Native 10 m vector windows. Do not interpolate angles or claim screen pixels
 * are independent observations. Bounds use the same antimeridian rule as GFS. */
import {wrapLongitude,type Bounds} from './weather-tiles';

export type WindModel='ifs'|'msm'|'hrrr';
export type WindPolicy='auto'|'global'|'gfs';
export type WindWindow={key:string;model:WindModel;x:number;y:number;width:number;height:number};
export type WindFrame=WindWindow&{run:number;valid:number;uv:Int16Array};
export const windInfo={
  ifs:{name:'ECMWF IFS',km:9,source:'ecmwf_ifs'},
  msm:{name:'JMA MSM',km:5,source:'jma_msm'},
  hrrr:{name:'NOAA HRRR',km:3,source:'ncep_hrrr_conus'}
} as const;
export const windLabel=(model:WindModel)=>windInfo[model].name+' · 约 '+windInfo[model].km+' km';
const rad=Math.PI/180;
// IFS O1280. Row 0 is northernmost. Longitudes start at Greenwich, and
// every latitude has its own step. O1280 has exactly 6,599,680 cells.
const scale=2560.5;
export function gaussianRow(lat:number){
  // First correction to the large-order Legendre roots. We never request
  // polar rows. Checked against 2560-point Gauss-Legendre quadrature.
  return 1279.5-(lat*rad+Math.tan(lat*rad)/(8*scale*scale))*scale/Math.PI;
}
export function rowCount(y:number){return 20+4*Math.min(y,2559-y);}
export function rowOffset(y:number){
  const n=Math.min(y,2560-y),offset=2*n*n+18*n;
  return y<1280?offset:6599680-offset;
}
// The HRRR archive uses grid-relative vectors on a spherical Lambert grid.
// Its published corners constrain the projection as well as its increments.
const parallel=38.5*rad,cone=Math.sin(parallel);
const rho0=6371229*Math.cos(parallel)*Math.tan(Math.PI/4+parallel/2)**cone/cone;
function project(lat:number,lon:number){
  const angle=(lon+97.5)*rad*cone;
  const rho=rho0/Math.tan(Math.PI/4+lat*rad/2)**cone;
  return {x:rho*Math.sin(angle),y:-rho*Math.cos(angle),angle};
}
const sw=project(21.138,-122.72),ne=project(47.8424,-60.918);
export function lambert(lat:number,lon:number){
  const p=project(lat,lon);
  return {x:(p.x-sw.x)*1798/(ne.x-sw.x),y:(p.y-sw.y)*1058/(ne.y-sw.y),angle:p.angle};
}
function regional(model:'msm'|'hrrr',lat:number,lon:number){
  return model==='hrrr'?lambert(lat,lon):{x:(lon-120)*16,y:(lat-22.4)*20,angle:0};
}
const sizes=[[208,144],[384,256]] as const;
const dims={msm:[481,505],hrrr:[1799,1059],ifs:[360,2560]} as const;
export function windWindow(key:string):WindWindow|undefined{
  const m=/^(ifs|msm|hrrr)-(0|1)-(0|[1-9]\d{0,3})-(0|[1-9]\d{0,3})$/.exec(key);
  if(!m)return;
  const model=m[1] as WindModel,x=Number(m[3]),y=Number(m[4]);
  const [width,height]=sizes[Number(m[2])],[nx,ny]=dims[model];
  if(y+height>ny||y%16&&y+height!==ny)return;
  if(model==='ifs'){
    // x is the central meridian, y is the first row. No latitude strip
    // should wrap back onto itself when the number of points decreases.
    if(x>=360||Math.min(rowCount(y),rowCount(y+height-1))<=width)return;
  }else if(x+width>nx||x%16&&x+width!==nx)return;
  return {model,key,x,y,width,height};
}
export function firstColumn(w:WindWindow,y:number){
  return Math.round(w.x*rowCount(y)/360)-w.width/2;
}
function localX(w:WindWindow,y:number,lon:number){
  return ((w.x+wrapLongitude(lon-w.x))*rowCount(y)/360)-firstColumn(w,y);
}
function inWindow(w:WindWindow,lat:number,lon:number,pad:number){
  if(w.model==='ifs'){
    const y=gaussianRow(lat);
    const a=Math.floor(y);
    return y>=w.y+pad&&y<=w.y+w.height-1-pad&&
      [localX(w,a,lon),localX(w,a+1,lon)].every(x=>x>=pad&&x<=w.width-1-pad);
  }
  const {x,y}=regional(w.model,lat,lon);
  return x>=w.x+pad&&x<=w.x+w.width-1-pad&&y>=w.y+pad&&y<=w.y+w.height-1-pad;
}
export function coversWind(w:WindWindow,b:Bounds,pad=1){
  const east=b.east<=b.west?b.east+360:b.east;
  if(east-b.west>36||b.north-b.south>19||b.north<=b.south||b.north>=89||b.south<=-89)return false;
  // Include extrema within a projected edge, at the equator and the
  // central meridian of the Lambert cone, not only the four corners.
  const latitudes=[b.south,b.north],longitudes=[b.west,east];
  if(b.south<0&&b.north>0)latitudes.push(0);
  if(b.west< -97.5&&east> -97.5)longitudes.push(-97.5);
  return latitudes.every(lat=>longitudes.every(lon=>inWindow(w,lat,lon,pad)));
}
function offset(center:number,size:number,limit:number){
  return Math.max(0,Math.min(limit-size,Math.round((center-size/2)/16)*16));
}
export function windPlans(b:Bounds,policy:WindPolicy='auto'){
  const list:WindWindow[]=[];
  if(policy==='gfs'||![b.west,b.east,b.south,b.north].every(Number.isFinite))return list;
  const east=b.east<=b.west?b.east+360:b.east;
  const lat=(b.north+b.south)/2,lon=wrapLongitude((b.west+east)/2);
  if(east-b.west>36||b.north-b.south>19||Math.abs(lat)>85)return list;
  const models:WindModel[]=[];
  if(policy==='auto'){
    if(lon>=120&&lon<=150&&lat>=22.4&&lat<=47.6)models.push('msm');
    if(lon>=-138&&lon<=-56&&lat>=20&&lat<=55)models.push('hrrr');
  }
  models.push('ifs');
  for(const model of models){
    const [nx,ny]=dims[model];
    for(const [index,[width,height]] of sizes.entries()){
      const point=model==='ifs'?{x:((Math.round(lon)%360)+360)%360,y:gaussianRow(lat)}:regional(model,lat,lon);
      const x=model==='ifs'?point.x:offset(point.x,width,nx);
      const y=offset(point.y,height,ny);
      const w=windWindow([model,index,x,y].join('-'));
      if(w&&coversWind(w,b,3)){list.push(w);break;}
    }
  }
  return list;
}

const unit=20;
export function sampleWind(w:WindFrame,lat:number,lon:number){
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>=89)return;
  let y:number,x0:number,x1:number,angle=0;
  if(w.model==='ifs'){
    y=gaussianRow(lat)-w.y;
    const a=w.y+Math.floor(y);
    x0=localX(w,a,lon);x1=localX(w,a+1,lon);
  }else{
    const p=regional(w.model,lat,lon);
    y=p.y-w.y;x0=x1=p.x-w.x;angle=p.angle;
  }
  if(y<0||y>=w.height-1||x0<0||x1<0||x0>=w.width-1||x1>=w.width-1)return;
  const r=Math.floor(y),a=Math.floor(x0),b=Math.floor(x1);
  const i=(r*w.width+a)*2,j=((r+1)*w.width+b)*2,d=w.uv;
  const read=(channel:number)=>{
    const s=d[i+channel],t=d[i+channel+2],p=d[j+channel],q=d[j+channel+2];
    if(s===-32768||t===-32768||p===-32768||q===-32768)return NaN;
    return ((s+(t-s)*(x0-a))*(1-(y-r))+(p+(q-p)*(x1-b))*(y-r))/unit;
  };
  const a0=read(0),a1=read(1);
  if(!Number.isFinite(a0)||!Number.isFinite(a1))return;
  const u=angle?a0*Math.cos(angle)+a1*Math.sin(angle):a0;
  const v=angle?a1*Math.cos(angle)-a0*Math.sin(angle):a1;
  return {u,v,wind:Math.hypot(u,v)};
}

type WeatherPair={temperature:number|null;u:number|null;v:number|null;wind:number|null};
export function windSampler(base:(lat:number,lon:number)=>WeatherPair,frame?:WindFrame,includeScalar=false){
  if(!frame)return base;
  return (lat:number,lon:number):WeatherPair=>{
    const point=sampleWind(frame,lat,lon);
    if(!point)return base(lat,lon);
    return {temperature:includeScalar?base(lat,lon).temperature:null,...point};
  };
}
export function validWind(t:number,now=Date.now()){
  return Number.isFinite(t)&&Math.abs(now-t)<=45*60000;
}
export function unpackWind(window:WindWindow,run:number,valid:number,raw:ArrayBuffer,now=Date.now(),requested?:number):WindFrame{
  if((requested===undefined?!validWind(valid,now):valid!==requested)||!Number.isFinite(run)||run>valid||
     run>now||now-run>18*3600000||valid-run>94*3600000||
     raw.byteLength!==window.width*window.height*4)throw Error('Invalid wind window');
  return {...window,run,valid,uv:new Int16Array(raw)};
}
