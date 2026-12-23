import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {Viewer} from 'cesium';
import {selectionRect,type Rect} from '../map-mcp';
import {pointTarget,type Target} from './map-observation';

type Point={x:number;y:number};
export function MapPicker({kind,viewer,choose,cancel}:{kind:'point'|'box';viewer:Viewer;choose:(target:Target)=>void;cancel:()=>void}){
  const start=useRef<Point&{id:number}>(),root=useRef<HTMLDivElement>(null);
  const [rect,setRect]=useState<Rect>(),[hover,setHover]=useState<Point>(),[note,setNote]=useState('');
  const box=kind==='box',host=viewer.container.parentElement;
  useEffect(()=>{
    viewer.camera.cancelFlight();
    root.current?.focus({preventScroll:true});
    return ()=>{start.current=undefined;};
  },[viewer]);
  if(!host)return null;
  function xy(e:React.PointerEvent<HTMLDivElement>){
    const r=e.currentTarget.getBoundingClientRect();
    return {x:Math.min(r.width,Math.max(0,e.clientX-r.left)),y:Math.min(r.height,Math.max(0,e.clientY-r.top))};
  }
  const center=()=>{
    const {clientWidth:w,clientHeight:h}=root.current!;
    choose(box?{kind:'box',rect:{x:w*.28,y:h*.25,width:w*.44,height:h*.5}}:pointTarget({x:w/2,y:h/2},w,h));
  };
  return createPortal(<div className="ai-picker-wrap">
    <div className="ai-picker" ref={root} tabIndex={0} role="application" aria-label={box?'框选地图区域':'在地图上点选'} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();center();}}}
      onPointerDown={e=>{if(!e.isPrimary||e.button!==0)return;
        e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);const p=xy(e);
        start.current={...p,id:e.pointerId};setNote('');setHover(p);setRect(undefined);
      }}
      onPointerMove={e=>{
        if(!e.isPrimary)return;
        const p=xy(e),a=start.current;setHover(p);
        if(a&&box)setRect(selectionRect(a,p,e.currentTarget.clientWidth,e.currentTarget.clientHeight));
      }}
      onPointerCancel={()=>{start.current=undefined;setRect(undefined);setHover(undefined);}}
      onPointerUp={e=>{
        const a=start.current;if(!a||a.id!==e.pointerId)return;
        start.current=undefined;
        const p=xy(e),w=e.currentTarget.clientWidth,h=e.currentTarget.clientHeight;
        if(!box){choose(pointTarget(p,w,h));return;}
        const r=selectionRect(a,p,w,h);
        if(r.width<24||r.height<24){setRect(undefined);setNote('请拖出更大的矩形');return;}
        choose({kind:'box',rect:r});
      }}>
      {rect&&<div className="ai-rect" style={{top:rect.y,left:rect.x,width:rect.width,height:rect.height}}><i/><i/><i/><i/></div>}
      {hover&&!rect&&<div className="ai-cross" style={{left:hover.x,top:hover.y}}/>}
    </div>
    <div className="ai-picker-hint" role="status"><span>{note||(box?'拖动框选地图区域':'点选地图上的位置')}</span><button type="button" onClick={center}>选中心</button><button type="button" onClick={cancel}>取消</button></div>
  </div>,host);
}
