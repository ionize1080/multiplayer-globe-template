export const turn=Math.PI*2;
export const wrapBearing=(a:number)=>((a%turn)+turn)%turn;
export const shortArc=(a:number)=>wrapBearing(a+Math.PI)-Math.PI;
export function bearingLabel(angle:number){
  const degrees=Math.round(wrapBearing(angle)*180/Math.PI)%360;
  const direction=['北','东北','东','东南','南','西南','西','西北'][Math.round(degrees/45)%8];
  return direction+' '+String(degrees).padStart(3,'0')+'°';
}
