// Keep the standalone map independent of the dashboard and its polling.
// A failed ES module import remains failed in the current document's module map.
const retryKey='ionize-entry-retry';
// Start the globe texture while the dashboard module downloads. Standalone
// exploration uses Cesium and should never pay for the observatory texture.
if(location.hostname!=='map.ionize.club'&&!location.search.includes('explore=1')){
  const link=document.createElement('link');
  link.rel='preload';link.as='image';link.crossOrigin='anonymous';link.fetchPriority='high';
  link.href='/data/earth/day-228deba2.jpg';document.head.append(link);
}
const entry=location.hostname==='map.ionize.club'?import('./map'):import('./index');
void entry.then(()=>{
  try{sessionStorage.removeItem(retryKey);}catch{/* storage is optional */}
},error=>{
  console.error('IONIZE entry unavailable',error);
  const status=document.getElementById('boot-status');
  try{
    const last=Number(sessionStorage.getItem(retryKey));
    if(navigator.onLine&&Date.now()-last>60000){
      sessionStorage.setItem(retryKey,String(Date.now()));
      if(status)status.textContent='连接中断，正在重试…';
      window.setTimeout(()=>location.reload(),1200);
      return;
    }
  }catch{/* Keep the manual link available with storage disabled. */}
  if(status)status.textContent='地图加载失败，请检查网络后重试';
  document.getElementById('boot-reload')?.classList.add('available');
});
