// Angles are measured clockwise from geographic north. Meteorological
// bearings name the origin. A particle or arrow travels downwind.
const sectors=['北','北东北','东北','东东北','东','东东南','东南','南东南','南','南西南','西南','西西南','西','西西北','西北','北西北'];
// GB/T 37302-2019 Annex A. A calm reading has no reportable direction.
export function isCalmWind(speed:number|null|undefined){
  return speed!=null&&speed>=0&&speed<=0.2;
}
export function windFromDegrees(u:number|null,v:number|null){
  if(u==null||v==null||!Number.isFinite(u)||!Number.isFinite(v)||isCalmWind(Math.hypot(u,v)))return null;
  return (Math.atan2(-u,-v)*180/Math.PI+360)%360;
}
function compass(angle:number){
  return sectors[((Math.round(angle/22.5)%16)+16)%16];
}
export function windBearingText(angle:number|null){
  if(angle==null||!Number.isFinite(angle))return '—';
  return compass(angle)+'风';
}
export function windMotion(from:number|null|undefined){
  if(from==null||!Number.isFinite(from))return {flowToDeg:null,flowToZh:null};
  const to=((from+180)%360+360)%360;
  return {flowToDeg:Math.round(to)%360,flowToZh:compass(to)};
}
