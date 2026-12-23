import type {Evidence} from '@veaix/app-kit/client';

const jma=/^https:\/\/www\.jma\.go\.jp\/bosai\/amedas\/data\/point\/44132\/\d{8}_\d{2}\.json$/;
const lax='https://www.weather.gov/wrh/timeseries?site=KLAX';
const marina='https://api-open.data.gov.sg/v2/real-time/api/wind-';
type Ref={href:string;title:string;index:number};
type StationCard={city:string;time:string;site:string;speed:string;direction:string;links:Ref[]};

// Render only the exact first-party observation feeds supported by VEAIX.
// Separate Singapore readings are joined only at the identical local minute.
export function stationCards(sources:Evidence[]):StationCard[]{
  return sources.flatMap(({url,preview:p,title},i)=>{
    if(!p||!/^(\d{1,3}\.\d) m\/s$/.test(p.primary))return [];
    const site=jma.test(url)?'东京观测站':url===lax?'洛杉矶国际机场':url===marina+'speed'?'Marina Barrage':null;
    if(!site||!p.caption.endsWith(' · '+site))return [];
    const time=p.caption.slice(0,11);
    if(!/^\d\d\/\d\d \d\d:\d\d$/.test(time))return [];
    const links=[{href:url,title,index:i+1}];
    let direction=p.detail;
    if(url===marina+'speed'&&direction!=='静风'){
      const j=sources.findIndex(s=>s.url===marina+'direction'&&s.preview?.caption===p.caption&&
        s.preview?.heading===p.heading&&/^\d{1,3}(?:\.\d+)?°$/.test(s.preview.primary));
      const d=sources[j]?.preview;
      if(d){
        direction=d.detail+' '+d.primary;
        links.push({href:sources[j].url,title:sources[j].title,index:j+1});
      }
    }
    return [{city:p.heading,time,site,speed:p.primary,direction,links}];
  });
}
