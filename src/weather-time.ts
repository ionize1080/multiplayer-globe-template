export const hourMs=3600000;
export const historyHours=6,forecastHours=72;
export const roundedHour=(now=Date.now())=>Math.round(now/hourMs)*hourMs;
export const timeCode=(valid:number)=>Math.round(valid/hourMs).toString();
export function targetTime(code:string|null,now=Date.now()){
  if(code===null)return roundedHour(now);
  if(!/^\d{6}$/.test(code))return;
  const delta=Number(code)-Math.round(now/hourMs);
  if(delta< -historyHours||delta>forecastHours)return;
  return Number(code)*hourMs;
}
export const forecastDate=(ms:number)=>new Date(ms).toLocaleString('zh-CN',{
  month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
});
export const zoneLabel=(ms:number)=>{
  const offset=-new Date(ms).getTimezoneOffset();
  if(!offset)return 'UTC';
  return 'UTC'+(offset>0?'+':'−')+Math.floor(Math.abs(offset)/60)+(offset%60?':'+String(Math.abs(offset)%60).padStart(2,'0'):'');
};
export function stepLead(current:number,step:number){
  return current>=forecastHours?0:Math.min(forecastHours,current+step);
}
