type CloudTime={observedAt:string|null;publishedAt?:string|null;checkedAt:string};
function utc(raw?:string|null){
  if(!raw||!Number.isFinite(Date.parse(raw)))return '';
  const iso=new Date(raw).toISOString();
  return iso.slice(5,10)+' '+iso.slice(11,16)+' UTC';
}
/** A HEAD response has a cache check time and sometimes a file modification
 * date. Neither one is a measurement timestamp. */
export function cloudUpdateNote(meta:CloudTime){
  const published=utc(meta.publishedAt),observed=utc(meta.observedAt),checked=utc(meta.checkedAt);
  if(observed)return '观测于 '+observed;
  const hint=published?'图像更新 '+published:checked?'最近检查 '+checked:'';
  return (hint?hint+' · ':'')+'观测时刻未公布';
}
