import React,{useEffect,useRef,useState,type RefObject} from 'react';
import type {Viewer} from 'cesium';
import {cameraMotion} from './camera-motion';
import {windPeriod,windVertexSize} from './wind-paths';
import {PathBuilder} from './wind-path-builder';
import {projection} from './wind-projection';

type Vector=(lat:number,lon:number)=>{u:number|null;v:number|null};
type Props={viewer:RefObject<Viewer>;sample:Vector;dense:boolean;paused:boolean;overlay:boolean;onUnavailable:()=>void;report:RefObject<HTMLSpanElement>};
const vert=`#version 300 es
layout(location=0) in vec4 geometry;
layout(location=1) in vec4 velocity;
uniform vec2 size;
out vec4 flow;
void main(){
  vec2 xy=(geometry.xy+geometry.zw*2.15)/size;
  gl_Position=vec4(xy.x*2.-1.,1.-xy.y*2.,0.,1.);
  flow=velocity;
}`;
const frag=`#version 300 es
precision highp float;
in vec4 flow;
out vec4 pixel;
uniform float time;
uniform float visibility;
uniform bool overlay;
const float cycle=${windPeriod.toFixed(3)};
void main(){
  float age=mod(time+flow.z-flow.y,cycle);
  if(age>.92)discard;
  float wake=1.-smoothstep(.012,.92,age);
  float end=smoothstep(0.,.19,flow.y)*smoothstep(0.,.19,cycle-flow.y);
  float d=abs(flow.x);
  float tip=1.-smoothstep(.01,.095,age);
  float core=1.-smoothstep(.04+.14*tip,.38+.13*tip,d);
  float halo=1.-smoothstep(.08,1.,d);
  float opacity=end*wake*mix(.40,1.,wake)*smoothstep(.13,1.,flow.w);
  vec3 tint=overlay?mix(vec3(.68,.96,1.),vec3(1.,.93,.58),smoothstep(1.,20.,flow.w)):vec3(.92,1.,1.);
  vec3 color=mix(vec3(.015,.095,.19),tint,core);
  float alpha=visibility*opacity*(.27*halo+.77*core);
  pixel=vec4(color*alpha,alpha);
}`;

function renderer(canvas:HTMLCanvasElement,overlay:boolean){
  const gl=canvas.getContext('webgl2',{alpha:true,depth:false,stencil:false,antialias:false,premultipliedAlpha:true,preserveDrawingBuffer:false});
  if(!gl)throw Error('WebGL 2 unavailable');
  const program=gl.createProgram()!;
  for(const [type,text] of [[gl.VERTEX_SHADER,vert],[gl.FRAGMENT_SHADER,frag]] as const){
    const shader=gl.createShader(type)!;
    gl.shaderSource(shader,text);gl.compileShader(shader);
    gl.attachShader(program,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
    gl.deleteProgram(program);throw Error('Wind rendering unavailable');
  }
  gl.useProgram(program);
  const time=gl.getUniformLocation(program,'time'),size=gl.getUniformLocation(program,'size');
  gl.uniform1i(gl.getUniformLocation(program,'overlay'),overlay?1:0);
  const visibility=gl.getUniformLocation(program,'visibility');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  // Both streams keep their phase while adjacent real model frames dissolve.
  // VAOs avoid setting up attributes or re-uploading the old field per draw.
  const createStream=()=>{
    const buffer=gl.createBuffer(),vao=gl.createVertexArray();
    if(!buffer||!vao)throw Error('Wind buffers unavailable');
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    for(let k=0;k<2;k++){
      gl.enableVertexAttribArray(k);
      gl.vertexAttribPointer(k,4,gl.FLOAT,false,4*windVertexSize,k*16);
    }
    return {buffer,vao,vertices:0};
  };
  type Stream=ReturnType<typeof createStream>;
  let next=createStream(),prior:Stream|undefined;
  let start=0;
  gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  const draw=(stream:Stream,alpha:number)=>{
    gl.bindVertexArray(stream.vao);
    gl.uniform1f(visibility,alpha);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,stream.vertices);
  };
  const free=(stream:Stream)=>{gl.deleteVertexArray(stream.vao);gl.deleteBuffer(stream.buffer);};
  return {
    replace(data:Float32Array,w:number,h:number,smooth:boolean){
      const scale=Math.min(devicePixelRatio||1,1.6,Math.sqrt(2600000/(w*h)));
      const width=Math.round(w*scale),height=Math.round(h*scale);
      if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
      gl.viewport(0,0,width,height);gl.uniform2f(size,w,h);
      start=0;
      if(smooth&&!reduced.matches&&next.vertices){
        const spare=prior??createStream();
        prior=next;next=spare;
        start=performance.now();
      }
      next.vertices=data.length/windVertexSize;
      gl.bindBuffer(gl.ARRAY_BUFFER,next.buffer);
      gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
    },
    frame(t:number,now=performance.now(),exact=false){
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(time,t%windPeriod);
      let f=1;
      if(prior&&start&&!exact){
        const p=Math.max(0,Math.min(1,(now-start)/380));
        if(p<1){
          f=p*p*(3-2*p);
          draw(prior,1-f);
        }else start=0;
      }
      draw(next,f);
    },
    destroy(){free(next);if(prior)free(prior);gl.deleteProgram(program);}
  };
}

/** The grid is sampled on the ellipsoid. Transform true east/north into
 * screen directions including the perspective term on a rotating 3D globe. */
function gridBuilder(v:Viewer,C:typeof import('cesium')){
  const scene=v.scene,camera=v.camera,width=scene.canvas.clientWidth,height=scene.canvas.clientHeight;
  const pixel=new C.Cartesian2(),pos=new C.Cartesian3(),geo=new C.Cartographic();
  const globe=scene.mode===C.SceneMode.SCENE3D;
  const lens=camera.frustum;
  const focal=globe&&'fovy' in lens&&lens.fovy?height/(2*Math.tan(lens.fovy/2)):Infinity;
  const ellipsoid=scene.globe.ellipsoid;
  return projection(width,height,(x,y)=>{
    pixel.x=x;pixel.y=y;
    if(!camera.pickEllipsoid(pixel,ellipsoid,pos))return;
    return ellipsoid.cartesianToCartographic(pos,geo);
  },globe?{dir:camera.directionWC,right:camera.rightWC,up:camera.upWC,focal}:undefined);
}

export function WindFlow({viewer,sample,dense,paused,overlay,onUnavailable,report}:Props){
  const canvas=useRef<HTMLCanvasElement>(null);
  const current=useRef({sample,dense}),redraw=useRef<()=>void>();
  const pausedRef=useRef(paused),failure=useRef(onUnavailable),restart=useRef<()=>void>();
  pausedRef.current=paused;failure.current=onUnavailable;
  useEffect(()=>{restart.current?.();},[paused]);
  useEffect(()=>{current.current={sample,dense};redraw.current?.();},[sample,dense]);
  useEffect(()=>{
    const v=viewer.current,el=canvas.current;
    if(!v||!el)return;
    let stopped=false,clear:(()=>void)|undefined;
    const fallback=()=>{if(!stopped)failure.current();};
    void import('cesium').then(C=>{
      if(stopped||v.isDestroyed())return;
      const painter=renderer(el,overlay),builder=new PathBuilder();
      let surface:ReturnType<typeof gridBuilder>|undefined;
      let pending=0,animation=0,last=0,clock=0,moving=false,hasData=false;
      let frames=0,epoch=0,lines=0,submit=0;
      function frame(t:number){
        animation=0;
        if(stopped||moving||document.hidden||!hasData)return;
        if(last&&!pausedRef.current)clock+=Math.min(.05,Math.max(0,t-last)/1000);
        last=t;
        const before=performance.now();
        painter.frame(clock,t,pausedRef.current);
        submit+=performance.now()-before;
        if(!epoch)epoch=t;
        if(t-epoch>=1500){
          if(report.current){
            const fps=Math.round(frames*1000/(t-epoch));
            const focus=document.hasFocus()?'':' · 窗口未聚焦';
            const duration=(submit/Math.max(1,frames)).toFixed(2);
            const cadence=Math.round((t-epoch)/Math.max(1,frames));
            report.current.textContent=lines.toLocaleString()+' 条流线 · '+fps+' FPS'+focus+
              (fps<15?' · 帧间隔 '+cadence+' ms · 提交 '+duration+' ms':'');
            report.current.title='帧间隔 '+cadence+' ms，CPU 提交绘制指令 '+duration+' ms（不含 GPU 时间）';
          }
          frames=submit=0;epoch=t;
        }
        frames++;
        if(!pausedRef.current)animation=requestAnimationFrame(frame);
      }
      restart.current=()=>{
        if(animation)cancelAnimationFrame(animation);
        epoch=last=frames=submit=0;
        if(report.current)report.current.textContent=pausedRef.current?'流线已暂停':'';
        animation=requestAnimationFrame(frame);
      };
      const cancel=()=>{
        builder.cancel();surface=undefined;clearTimeout(pending);cancelAnimationFrame(animation);pending=animation=0;
        el.style.opacity='0';hasData=false;last=frames=epoch=submit=0;
      };
      const prepare=(retain=false)=>{
        if(retain&&hasData){clearTimeout(pending);pending=0;builder.cancel();}
        else cancel();
        if(stopped||v.isDestroyed()||moving||document.hidden)return;
        const job=current.current;
        const invalid=()=>stopped||moving||v.isDestroyed()||document.hidden||job!==current.current;
        let j=0;
        const step=()=>{
          if(invalid())return;
          try{
            const camera=v.scene.canvas;
            const w=camera.clientWidth,h=camera.clientHeight;
            if(!w||!h)return;
            if(!surface||surface.grid.width!==w||surface.grid.height!==h){
              j=0;surface=gridBuilder(v,C);
            }
            const {row,grid}=surface;
            const start=performance.now();
            while(j<grid.rows){
              row(j++,job.sample);
              // Yield projection work independently of the display refresh rate.
              if(performance.now()-start>3){pending=window.setTimeout(step,0);return;}
            }
            builder.submit(grid,job.dense,paths=>{
              if(invalid())return;
              try{
                cancelAnimationFrame(animation);
                painter.replace(paths.data,grid.width,grid.height,retain&&hasData&&!pausedRef.current);
                lines=paths.count;hasData=true;el.style.opacity='1';
                frame(performance.now());
              }catch{fallback();}
            });
          }catch{fallback();}
        };
        pending=window.setTimeout(step,0);
      };
      // A finer patch must not blank a stationary view or re-create WebGL.
      const refresh=()=>prepare(false);
      redraw.current=()=>prepare(true);
      // Borrow the current frame synchronously for a map crop. The normal animation
      // keeps preserveDrawingBuffer off so idle maps pay no screenshot overhead.
      const capture=(event:Event)=>{
        if(stopped||moving||!hasData||document.hidden)return;
        painter.frame(clock,performance.now(),true);
        (event as CustomEvent<(source:HTMLCanvasElement)=>void>).detail(el);
      };
      el.addEventListener('ionize:wind-crop',capture);
      const motion=cameraMotion(v);
      const start=motion.start.addEventListener(()=>{moving=true;cancel();});
      const end=motion.end.addEventListener(()=>{moving=false;refresh();});
      const resize=new ResizeObserver(refresh);resize.observe(v.container);
      document.addEventListener('visibilitychange',refresh);
      el.addEventListener('webglcontextlost',fallback);
      clear=()=>{
        cancel();start();end();resize.disconnect();restart.current=undefined;redraw.current=undefined;
        document.removeEventListener('visibilitychange',refresh);el.removeEventListener('webglcontextlost',fallback);
        el.removeEventListener('ionize:wind-crop',capture);
        builder.close();painter.destroy();
        if(report.current)report.current.textContent='';
      };
      refresh();
    }).catch(fallback);
    return()=>{stopped=true;clear?.();};
  },[viewer,overlay,report]);
  return <canvas className="wind-flow" ref={canvas} aria-hidden="true"/>;
}
export function useWindMode(){
  type Mode='normal'|'dense'|'static';
  const [mode,setMode]=useState<Mode>(()=>{
    try{const v=localStorage.getItem('ionize-wind-mode');if(v==='dense'||v==='static'||v==='normal')return v;}catch{}
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches?'static':'normal';
  });
  const [paused,setPaused]=useState(false),[failed,setFailed]=useState(false);
  const select=(value:Mode)=>{
    setFailed(false);setMode(value);setPaused(false);
    try{localStorage.setItem('ionize-wind-mode',value);}catch{}
  };
  return {mode:failed?'static':mode,select,paused,setPaused,failed,unavailable:()=>setFailed(true)};
}
