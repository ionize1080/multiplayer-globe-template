import {useLayoutEffect,useRef,useState} from 'react';

type Mode='answer'|'end'|'manual';
type Jump='up'|'down'|'latest'|undefined;

const jumpFor=(top:number,start:number,end:number):Jump=>
  top<start-24?'latest':end-top>24?'down':top>start+24?'up':undefined;

export function readingPosition(top:number,height:number,total:number,answer:number){
  const end=Math.max(0,total-height);
  const start=Math.max(0,Math.min(end,answer-8));
  const jump=jumpFor(top,start,end);
  return {start,end,jump};
}

// Follow a new reply only until its header reaches the top. Additional tokens,
// weather cards and citations then grow below the fold. A reader's own scroll
// takes priority until the next question or an explicit navigation action.
export function useReplyPosition(active:boolean,count:number){
  const content=useRef<HTMLDivElement>(null);
  const state=useRef<{mode:Mode;top:number;turn:number}>({mode:'answer',top:0,turn:0});
  const [jump,setJump]=useState<Jump>();
  const turn=state.current.turn;
  const measure=useRef<()=>void>();
  useLayoutEffect(()=>{
    const el=content.current;
    const last=el?.lastElementChild;
    if(!active||!el||!last||!count){setJump(undefined);return;}
    const pos=state.current;
    let start=0,end=0;
    function update(){
      if(!el||!last||!el.clientHeight)return;
      const header=last.querySelector('.ai-attribution')||last;
      const at=el.scrollTop+header.getBoundingClientRect().top-el.getBoundingClientRect().top;
      const view=readingPosition(el.scrollTop,el.clientHeight,el.scrollHeight,at);
      start=view.start;end=view.end;
      const target=pos.mode==='answer'?start:pos.mode==='end'?end:Math.min(pos.top,end);
      if(Math.abs(target-el.scrollTop)>.5)el.scrollTop=target;
      pos.top=el.scrollTop;
      setJump(jumpFor(pos.top,start,end));
    }
    function scroll(){
      if(!el||Math.abs(pos.top-el.scrollTop)<1)return;
      pos.mode='manual';
      pos.top=el.scrollTop;
      setJump(jumpFor(pos.top,start,end));
    }
    const changes=new ResizeObserver(update);
    changes.observe(el);
    changes.observe(last);
    el.addEventListener('scroll',scroll,{passive:true});
    measure.current=update;
    update();
    return ()=>{
      changes.disconnect();
      el.removeEventListener('scroll',scroll);
      measure.current=undefined;
    };
  },[active,count,turn]);
  const begin=()=>{state.current={mode:'answer',turn:state.current.turn+1,top:0};};
  const navigate=()=>{
    state.current.mode=jump==='down'?'end':'answer';
    measure.current?.();
  };
  const label=jump==='down'?'查看回答末尾':jump==='up'?'返回回答开头':jump==='latest'?'前往最新回答':undefined;
  return {content,begin,navigate,label,up:jump==='up'};
}
