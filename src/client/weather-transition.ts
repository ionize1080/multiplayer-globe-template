import type {ImageryLayer,Viewer} from 'cesium';
import {layerBlend} from './weather-footprint';

/** Wait for the canvas request and subsequent rendered frames. The map uses
 * requestRenderMode, so request only the frames needed by the handoff. */
export function replaceWeatherLayer(v:Viewer,prior:ImageryLayer,next:ImageryLayer,requested:()=>boolean,opacity:()=>number,duration=135){
  let count=0,begin=0,finished=false;
  const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finish=()=>{
    if(finished)return;
    finished=true;
    clearTimeout(deadline);
    if(v.isDestroyed())return;
    remove();
    if(v.imageryLayers.contains(next))next.alpha=opacity();
    if(v.imageryLayers.contains(prior))v.imageryLayers.remove(prior);
    v.scene.requestRender();
  };
  next.alpha=.0001;
  const remove=v.scene.postRender.addEventListener(()=>{
    if(finished||v.isDestroyed())return;
    if(!requested()||++count<3){v.scene.requestRender();return;}
    if(reduce){finish();return;}
    const now=performance.now();
    if(!begin)begin=now;
    const t=Math.min(1,(now-begin)/duration);
    if(t>=1){finish();return;}
    const blend=layerBlend(opacity(),t*t*(3-2*t));
    prior.alpha=blend.old;
    next.alpha=blend.next;
    v.scene.requestRender();
  });
  // The viewport can move entirely out of the incoming rectangle.
  const deadline=setTimeout(finish,950);
  v.scene.requestRender();
  return finish;
}
