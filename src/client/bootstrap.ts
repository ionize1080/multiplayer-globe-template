import {launchMode,launchSession,type LaunchSession} from './launch';

function savedMode(){
  try{return sessionStorage.getItem('ionize-interaction');}catch{return null;}
}
const mode=launchMode(location.hostname,location.search,savedMode());
const status=document.getElementById('boot-status');

function loadHome(){
  const link=document.createElement('link');
  link.rel='preload';link.as='image';link.crossOrigin='anonymous';link.fetchPriority='high';
  link.href='/data/earth/day-228deba2.jpg';document.head.append(link);
  return import('./index');
}
function warmExplorer(session:LaunchSession){
  if(!session.user)return session;
  // Fetch both module graphs together. Never start a viewer or allocate
  // another WebGL canvas before the authenticated map has mounted.
  void import('./explorer').catch(()=>{});
  void import('cesium').catch(()=>{});
  return session;
}
export async function start(){
  const login=launchSession(mode);
  if(mode==='home'||mode==='guest'){
    const home=await loadHome();
    return home.mountHome(login);
  }
  if(status)status.textContent='正在打开探索地图…';
  const [entry,session]=await Promise.all([import('./map'),login.then(warmExplorer)]);
  if(mode==='direct'&&!session.user){
    const home=await loadHome();
    return home.mountHome(login);
  }
  if(mode==='direct'){
    try{sessionStorage.setItem('ionize-interaction','drag');}catch{/* optional */}
    const url=new URL(location.href);
    url.searchParams.delete('explore');
    history.replaceState(history.state,'',url);
  }
  entry.mountMap(session,mode==='direct'?loadHome:undefined);
}
