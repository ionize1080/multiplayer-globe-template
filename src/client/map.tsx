import type {LaunchSession} from './launch';
import './styles.css';
import './map-controls.css';
import './assistant.css';
import './places.css';
import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Exploration} from './exploration';
type HomeEntry=()=>Promise<{mountHome:(initial:Promise<LaunchSession>)=>void}>;
type Back=(session:LaunchSession)=>void;

function MapApp({session,back}:{session:LaunchSession;back?:Back}){
 const [user,setUser]=useState(session.user);
 const [error,setError]=useState(session.failed?'暂时无法检查登录状态，请重试':'');
 const [checked,setChecked]=useState(true);
 const [retry,setRetry]=useState(0);
 const [leaving,leave]=useState(false);
 useEffect(()=>{
  if(!back){
    document.title='IONIZE MAP · 探索地球';
    document.documentElement.lang='zh-CN';
    document.querySelector('meta[name="description"]')?.setAttribute('content','全球天气、自然彩色卫星影像、地形等高线与地点搜索。');
  }
  let active=true,busy=false;
  const controller=new AbortController();
  const check=async()=>{
    if(busy)return;
    busy=true;
    try{
      const r=await fetch('/api/globe/me',{cache:'no-store',
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])});
      if(!r.ok)throw Error();
      const d=await r.json() as LaunchSession;
      if(!active)return;
      if(!d.user&&back){leave(true);back({user:null});return;}
      setUser(d.user);setChecked(true);setError('');
    }catch{
      if(active){setError('暂时无法检查登录状态，请重试');setChecked(true);}
    }finally{busy=false;}
  };
  if(retry)void check();
  const timer=setInterval(check,60000);
  window.addEventListener('focus',check);
  return()=>{active=false;controller.abort();clearInterval(timer);window.removeEventListener('focus',check);};
 },[retry,back]);
 const logout=async()=>{
   try{
     const r=await fetch('/api/globe/logout',{method:'POST'});
     if(!r.ok)throw Error();
     setUser(null);setError('');
   }catch{setError('退出登录失败，请稍后重试');}
 };
 const expired=()=>{
   if(back){leave(true);back({user:null});return;}
   setUser(null);setError('登录已过期，请重新登录');
 };
 const exit=()=>{
   if(!back){location.assign('https://ionize.club/');return;}
   leave(true);back({user});
 };
 if(user)return <div className={back?'page page--explore':'page--explore map-standalone'}>
   <Exploration key={user.email} onExit={exit} onExpired={expired} onLogout={back?undefined:()=>void logout()}/>
   {(leaving||error)&&<div className="map-session-note" role="status">{leaving?'正在返回地球…':error}</div>}
 </div>;
 return <main className="map-welcome"><div className="map-welcome-orbit" aria-hidden="true"/><section><a className="map-brand" href="https://ionize.club/">IONIZE <span>MAP</span></a><p className="map-eyebrow">EXPLORE OUR PLANET</p><h1>地球的每一处，<br/>都值得探索。</h1><p className="map-intro">从实时天气到动植物的观察记录，<br/>重访卫星影像，认识物种，探索身边与远方。</p><div className="map-features"><span>全球地点搜索</span><span>天气与雷达</span><span>地形等高线</span><span>动植物图谱</span><span>物种统计</span><span>卫星时间动画</span></div>{!checked?<p role="status">正在检查登录状态…</p>:<><a className="map-login" href="/auth/login">使用 IONACS 邮箱登录 <span>↗</span></a>{error&&<p className="map-login-error" role="status">{error} <button onClick={()=>{setChecked(false);setRetry(n=>n+1);}}>重试</button></p>}<p className="map-login-note">使用现有账户，登录后直接进入探索地图。</p></>}<a className="map-back" href="https://ionize.club/">← 返回 ionize.club</a></section></main>;
}

export function mountMap(session:LaunchSession,loadHome?:HomeEntry){
 const root=createRoot(document.getElementById('root')!);
 let leaving=false;
 const back:Back|undefined=loadHome?next=>{
   if(leaving)return;
   leaving=true;
   try{sessionStorage.setItem('ionize-interaction','rotate');}catch{/* optional */}
   void loadHome().then(home=>{
     root.unmount();
     home.mountHome(Promise.resolve(next));
   }).catch(()=>location.replace('/'));
 }:undefined;
 root.render(<MapApp session={session} back={back}/>);
}
