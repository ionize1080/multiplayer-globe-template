// NOAA fractional-year equations. Times refer to a level astronomical horizon,
// not mountain shadows, and are suitable only for a geographic overview.
const minute=60000,day=1440*minute,radian=Math.PI/180;
export function solarDay(lat:number,lon:number,year:number,month:number,date:number){
  const midnight=Date.UTC(year,month-1,date);
  const n=(midnight-Date.UTC(year,0,1))/day;
  const days=(Date.UTC(year+1,0,1)-Date.UTC(year,0,1))/day;
  const g=Math.PI*2/days*n;
  const equation=229.18*(.000075+.001868*Math.cos(g)-.032077*Math.sin(g)-.014615*Math.cos(2*g)-.040849*Math.sin(2*g));
  const declination=.006918-.399912*Math.cos(g)+.070257*Math.sin(g)-.006758*Math.cos(2*g)+
    .000907*Math.sin(2*g)-.002697*Math.cos(3*g)+.00148*Math.sin(3*g);
  const cos=(Math.cos(90.833*radian)-Math.sin(lat*radian)*Math.sin(declination))/(Math.cos(lat*radian)*Math.cos(declination));
  const angle=Math.acos(Math.min(1,Math.max(-1,cos)))/radian;
  const noon=midnight+(720-4*lon-equation)*minute;
  const minutes=Math.round(8*angle);
  return {noon,minutes,rise:noon-4*angle*minute,set:noon+4*angle*minute,polar:cos>=1?'night':cos<=-1?'day':null};
}
export function localDay(now:number,zone:string,lat:number,lon:number){
  const date=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'numeric',day:'numeric'});
  const parts=Object.fromEntries(date.formatToParts(now).map(p=>[p.type,Number(p.value)]));
  const solar=solarDay(lat,lon,parts.year,parts.month,parts.day);
  // West of 180° but east of the date line (e.g. Samoa), a civil day and
  // longitude-based day can differ by a day. Align local noon, not the UTC offset.
  const delta=(date.format(solar.noon)===date.format(now)?0:date.format(solar.noon-day)===date.format(now)?-day:day);
  const time=new Intl.DateTimeFormat('zh-CN',{timeZone:zone,hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
  const rise=solar.rise+delta,set=solar.set+delta;
  const fraction=solar.polar?null:Math.max(0,Math.min(1,(now-rise)/(set-rise)));
  return {minutes:solar.minutes,polar:solar.polar,daylight:solar.polar==='day'||(now>=rise&&now<set),
    time:time.format(now),date:parts.month+'月'+parts.day+'日',fraction,
    sunrise:time.format(rise+minute/2),sunset:time.format(set+minute/2)};
}

export function relativeBearing(a:{lat:number;lon:number},b:{lat:number;lon:number}){
  const d=(b.lon-a.lon)*radian,p=a.lat*radian,q=b.lat*radian;
  const degrees=Math.atan2(Math.sin(d)*Math.cos(q),Math.cos(p)*Math.sin(q)-Math.sin(p)*Math.cos(q)*Math.cos(d))/radian;
  return ['北','东北','东','东南','南','西南','西','西北'][(Math.round(degrees/45)+8)%8];
}
