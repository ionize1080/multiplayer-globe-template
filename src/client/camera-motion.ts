import type {Viewer} from 'cesium';

function signal(){
  const listeners=new Set<()=>void>();
  return {
    addEventListener(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn);};},
    fire(){for(const fn of listeners)fn();}
  };
}

function pose(v:Viewer){
  const c=v.camera,p=c.positionWC,d=c.directionWC,u=c.upWC,m=c.frustum.projectionMatrix;
  return [p.x,p.y,p.z,d.x,d.y,d.z,u.x,u.y,u.z,m[0],m[5],m[8],m[9],v.scene.mode];
}

// Compare with the last accepted view, so slow intentional gestures accumulate.
// Ignore numerical drift after a flight that would re-trigger tile and label work.
export function poseChanged(a:number[],b:number[],height:number){
  for(let i=0;i<a.length;i++){
    const tolerance=i<3?Math.max(1,height)*1e-5:i===9||i===10?Math.abs(a[i])*1e-5:1e-5;
    if(Math.abs(b[i]-a[i])>tolerance)return true;
  }
  return false;
}

function observe(v:Viewer){
  const start=signal(),end=signal();
  let previous=pose(v),moving=false,changed=false;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const finish=()=>{
    timer=undefined;
    if(!moving||v.isDestroyed())return;
    moving=false;changed=false;end.fire();
  };
  const remove=v.scene.preRender.addEventListener(()=>{
    const current=pose(v);
    changed=poseChanged(previous,current,v.camera.positionCartographic.height);
    if(!changed)return;
    previous=current;
    if(!moving){moving=true;start.fire();}
    clearTimeout(timer);timer=setTimeout(finish,120);
  });
  return {start,end,hasFrame:()=>changed,dispose(){
    clearTimeout(timer);remove();observers.delete(v);
  }};
}
const observers=new WeakMap<Viewer,ReturnType<typeof observe>>();
export function cameraMotion(v:Viewer){
  let result=observers.get(v);
  if(!result){result=observe(v);observers.set(v,result);}
  return result;
}
