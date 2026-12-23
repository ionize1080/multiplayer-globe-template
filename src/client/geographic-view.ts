import type {Viewer} from 'cesium';
type Span={left:number;right:number;top:number;bottom:number};
const deg=Math.PI/180,wrap=(x:number)=>x-360*Math.floor((x+180)/360);

// In Cesium's north-up 2D view the east/north coordinates are linear metres.
// Project the view once per frame. No per-city frustum change at the date line.
export function geographicView(x:number,y:number,radius:number,f:Span){
 const unit=radius*deg;
 if(![x,y,radius,f.left,f.right,f.top,f.bottom].every(Number.isFinite)||
      unit<=0||f.left>=f.right||f.bottom>=f.top)return;
 const left=(x+f.left)/unit,top=(y+f.top)/unit;
 const dx=(f.right-f.left)/unit,dy=(f.top-f.bottom)/unit,center=left+.5*dx;
 return {
  west:dx>=360?-180:wrap(left),east:dx>=360?180:wrap(left+dx),
  north:Math.min(90,top),south:Math.max(-90,top-dy),
  project<T extends {x:number;y:number}>(lon:number,lat:number,width:number,height:number,out:T){
   out.x=(.5+wrap(lon-center)/dx)*width;
   out.y=(top-lat)/dy*height;
   return out;
  }
 };
}
export function flatView(v:Viewer,C:typeof import('cesium')){
 const s=v.scene;
 if(s.mode!==C.SceneMode.SCENE2D||!(s.mapProjection instanceof C.GeographicProjection))return;
 const camera=v.camera,f=camera.frustum;
 if(!(f instanceof C.OrthographicOffCenterFrustum)||camera.rightWC.y<.99999999||camera.upWC.z<.99999999)return;
 const p=camera.positionWC,{left,right,bottom,top}=f;
 if(left==null||right==null||top==null||bottom==null)return;
 return geographicView(p.y,p.z,s.mapProjection.ellipsoid.maximumRadius,{left,right,bottom,top});
}
