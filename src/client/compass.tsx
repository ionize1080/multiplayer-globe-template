import React,{memo,useEffect,useRef,type RefObject} from 'react';
import type {Viewer} from 'cesium';
import {shortArc,bearingLabel} from './bearing';

const marks=Array.from({length:72},(_,i)=>(
  <path key={i} transform={'rotate('+5*i+' 50 50)'} d={'M50 5v'+(i%9===0?7:i%3===0?4.2:2.1)}
    stroke={i%18===0?'#f3e3bd':i%3===0?'#adcfda':'#628697'} strokeWidth={i%9===0?1.6:.9}/>
));

export const Compass=memo(function Compass({viewer,flat}:{viewer:RefObject<Viewer>;flat:boolean}){
  const button=useRef<HTMLButtonElement>(null),dial=useRef<SVGGElement>(null),readout=useRef<HTMLSpanElement>(null);
  useEffect(()=>{
    const v=viewer.current,el=button.current;
    if(!v||!el)return;
    let stopped=false,clean:(()=>void)|undefined;
    void import('cesium').then(C=>{
      if(stopped||v.isDestroyed())return;
      const camera=v.camera,scene=v.scene,pixel=new C.Cartesian2(),anchor=new C.Cartesian3();
      let last=NaN,turnFrame=0,pointer=-1,dragged=false,previous=0,originX=0,originY=0;
      let transform:InstanceType<typeof C.Matrix4>|undefined;
      function heading(){return scene.mode===C.SceneMode.SCENE3D?camera.heading:0;}
      const paint=()=>{
        if(scene.mode===C.SceneMode.MORPHING)return;
        const h=heading();
        if(!Number.isFinite(h)||Math.abs(shortArc(last-h))<.0004)return;
        last=h;
        const text=bearingLabel(h);
        dial.current?.setAttribute('transform','rotate('+(-h*180/Math.PI)+' 50 50)');
        if(readout.current&&readout.current.textContent!==text)readout.current.textContent=text;
      };
      const stop=()=>{cancelAnimationFrame(turnFrame);turnFrame=0;};
      function begin(){
        stop();
        if(flat||scene.mode!==C.SceneMode.SCENE3D)return false;
        camera.cancelFlight();
        pixel.x=scene.canvas.clientWidth/2;pixel.y=scene.canvas.clientHeight/2;
        const p=camera.pickEllipsoid(pixel,scene.globe.ellipsoid,anchor)||camera.positionWC;
        transform=C.Transforms.eastNorthUpToFixedFrame(p);
        return true;
      }
      function rotate(delta:number){
        if(!transform||v!.isDestroyed()||scene.mode!==C.SceneMode.SCENE3D)return;
        // Spin about the local vertical through the centre point, preserving distance and tilt.
        const old=C.Matrix4.clone(camera.transform);
        camera.lookAtTransform(transform);
        try{camera.rotate(C.Cartesian3.UNIT_Z,delta);}finally{camera.lookAtTransform(old);}
        scene.requestRender();
      }
      function ease(delta:number){
        if(!begin())return;
        if(matchMedia('(prefers-reduced-motion: reduce)').matches){rotate(delta);return;}
        const started=performance.now();
        let done=0;
        const step=(t:number)=>{
          const progress=Math.max(0,Math.min(1,(t-started)/330));
          const amount=delta*progress*progress*(3-2*progress);
          rotate(amount-done);done=amount;
          if(progress<1)turnFrame=requestAnimationFrame(step);
        };
        turnFrame=requestAnimationFrame(step);
      }
      function reset(e:MouseEvent){
        if(e.detail!==0&&dragged){dragged=false;return;}
        ease(shortArc(-heading()));
      }
      function down(e:PointerEvent){
        if(e.button!==0||pointer!==-1||!begin())return;
        const b=el!.getBoundingClientRect();
        originX=b.left+b.width/2;originY=b.top+b.height/2;
        pointer=e.pointerId;dragged=false;
        previous=Math.hypot(e.clientX-originX,e.clientY-originY)<8?NaN:Math.atan2(e.clientY-originY,e.clientX-originX);
        el!.setPointerCapture(pointer);
      }
      function move(e:PointerEvent){
        if(pointer!==e.pointerId)return;
        if(Math.hypot(e.clientX-originX,e.clientY-originY)<8){previous=NaN;return;}
        const angle=Math.atan2(e.clientY-originY,e.clientX-originX);
        if(!Number.isFinite(previous)){previous=angle;return;}
        const delta=shortArc(previous-angle);
        if(!dragged&&Math.abs(delta)<.085)return;
        dragged=true;rotate(delta);previous=angle;
      }
      function up(e:PointerEvent){
        if(pointer===e.pointerId)pointer=-1;
      }
      function key(e:KeyboardEvent){
        if(e.key==='Home'||e.key==='ArrowRight'||e.key==='ArrowLeft'){
          e.preventDefault();e.stopPropagation();
          ease(e.key==='Home'?shortArc(-heading()):(e.key==='ArrowRight'?1:-1)*Math.PI/(e.shiftKey?4:12));
        }
      }
      const remove=scene.preRender.addEventListener(paint);
      paint();
      el.addEventListener('pointerdown',down);el.addEventListener('pointermove',move);
      el.addEventListener('lostpointercapture',up);el.addEventListener('click',reset);
      el.addEventListener('keydown',key);
      scene.canvas.addEventListener('pointerdown',stop);
      scene.canvas.addEventListener('wheel',stop);
      clean=()=>{
        stop();remove();
        el.removeEventListener('pointerdown',down);el.removeEventListener('pointermove',move);
        el.removeEventListener('lostpointercapture',up);el.removeEventListener('click',reset);
        el.removeEventListener('keydown',key);scene.canvas.removeEventListener('pointerdown',stop);
        scene.canvas.removeEventListener('wheel',stop);
      };
    });
    return()=>{stopped=true;clean?.();};
  },[viewer,flat]);
  return <div className="map-compass" role="group" aria-label="方向罗盘">
    <button ref={button} type="button" disabled={flat} aria-label={flat?'二维地图正北朝上':'指向正北'} aria-keyshortcuts="ArrowLeft ArrowRight Home"
      title={flat?'二维地图保持正北朝上':'点击回北 · 拖动外圈或按左右键旋转'}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="48" stroke="#beeee7" strokeOpacity=".62" fill="none"/>
        <circle cx="50" cy="50" r="37.5" fill="none" stroke="#a8c9d6" strokeOpacity=".22" strokeDasharray="1 2.28"/>
        <g ref={dial}>{marks}
          <g className="compass-cardinals" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="#c9e2e7">
            <text x="50" y="21" fill="#ff9a7d">N</text><text x="50" y="85">S</text>
            <text x="18" y="53">W</text><text x="82" y="53">E</text>
          </g>
          <g fill="#7e9aa9" opacity=".62"><path d="M26 50L50 45L74 50L50 55Z"/>
            <path d="M32 32L50 46L68 32L54 50L68 68L50 54L32 68L46 50Z" opacity=".53"/>
          </g>
          <path d="M50 23L42 53L50 50Z" fill="#ffab89"/><path d="M50 23L58 53L50 50Z" fill="#ed584a"/>
          <path d="M50 77L42 53L50 50Z" fill="#79aeb8"/><path d="M50 77L58 53L50 50Z" fill="#dbf5ef"/>
          <circle cx="50" cy="50" r="4.4" fill="#071e2d" stroke="#fbf4dd" strokeWidth="1.25"/>
          <circle cx="50" cy="50" r="1.5" fill="#b2f6e9"/>
        </g>
        <path d="M46 1H54L50 7Z" fill="#a3f9e8"/>
      </svg>
    </button>
    <span ref={readout}>北 000°</span>
  </div>;
});
