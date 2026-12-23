import type {Bounds} from './weather-tiles';
export type CityPlace={name:string;lat:number;lon:number;rank:number;population?:number;kind?:string;id?:number;local?:string;country?:string;parent?:string;role?:string};
export const cityRoles:Record<string,string>={province:'省级行政区',region:'地级行政区',zone:'统计区域',capital:'首都或首府',government:'政府或议会驻地',regional:'一级行政中心',prefecture:'区域中心',city:'城市',county:'县级中心',district:'城区',town:'城镇或街道',local:'居民点'};
const countryNames=typeof Intl.DisplayNames==='function'?new Intl.DisplayNames('zh-CN',{type:'region'}):undefined;
export function cityDetail(p:Pick<CityPlace,'name'|'local'|'country'|'parent'|'role'> & {rank?:number}){
  // GeoNames often indexes the county seat (e.g. Lin'an) under the county id.
  // Keep its romanisation searchable, but avoid presenting it as the county name.
  const name=p.local!==p.name&&!(p.country==='CN'&&/[㐀-鿿]/.test(p.name))?p.local:'';
  const region=p.parent||(p.country&&/^[A-Z]{2}$/.test(p.country)?countryNames?.of(p.country)||p.country:p.country);
  const role=p.role&&Object.hasOwn(cityRoles,p.role)?cityRoles[p.role]:'';
  const level=p.rank===undefined?'':'地图 '+(p.rank+1)+' 级';
  return [region===p.name?'':region,name,role,level].filter(Boolean).join(' · ');
}
export type PlaceDensity='major'|'standard'|'detailed';

export function cityReferenceKeys(bounds:Bounds,size:2.5|10|20=20){
  const east=bounds.east<bounds.west?bounds.east+360:bounds.east;
  if(east-bounds.west>(size<=10?20:90)||bounds.north-bounds.south>(size<=10?20:65))return [];
  const keys=new Set<string>(),columns=360/size;
  for(let y=Math.max(0,Math.floor((bounds.south+90)/size));y<=Math.min(180/size-1,Math.floor((bounds.north+90)/size));y++)
    for(let x=Math.floor((bounds.west+180)/size);x<=Math.floor((east+180)/size);x++)
      keys.add(((x%columns+columns)%columns)+'-'+y);
  return [...keys];
}

export type CityTiles={tiles:string[];towns:string[];dense?:Record<string,string[]>};
export function visibleCityTiles(bounds:Bounds,maxRank:number,manifest:CityTiles){
  const keys=cityReferenceKeys(bounds).filter(k=>manifest.tiles.includes(k));
  if(!keys.length||maxRank<9)return keys;
  const needed=cityReferenceKeys(bounds,10);
  let fine:Set<string>|undefined;
  for(const k of needed){
    const pages=manifest.dense?.[k];
    if(pages){
      fine??=new Set(cityReferenceKeys(bounds,2.5).map(key=>'d'+key));
      for(const key of pages)if(fine.has(key))keys.push('towns/'+key);
    }else if(manifest.towns.includes(k))keys.push('towns/'+k);
  }
  return keys;
}

export function mergeCityPlaces(major:CityPlace[],regional:CityPlace[]){
  const seen=new Set<string|number>();
  return [...major,...regional].filter(p=>{
    if((p.kind&&p.kind!=='city')||p.role==='province'||p.role==='region')return false;
    const key=p.id??[p.name,p.lat.toFixed(1),p.lon.toFixed(1)].join('/');
    if(seen.has(key))return false;
    seen.add(key);
    return true;
  }).sort((a,b)=>a.rank-b.rank||(b.population||0)-(a.population||0)||(a.id??0)-(b.id??0)||a.lon-b.lon||a.lat-b.lat);
}

// On a settled view only, give equally ranked and populated places near the
// centre first access to space and weather. Array.sort keeps stable ID order on ties.
export function compareVisibleCities(a:{city:CityPlace;band:number},b:{city:CityPlace;band:number}){
  return a.city.rank-b.city.rank||(b.city.population||0)-(a.city.population||0)||a.band-b.band;
}

export function cityLevel(city:CityPlace){
  if(city.rank>=10&&city.role==='local')return 'locality';
  if(city.rank>=9)return 'town';
  if(city.rank===8&&city.role==='district')return 'district';
  if(city.rank<=1)return 'metro';
  if(city.rank<=3)return 'large';
  return city.rank<=6?'regional':'local';
}

// A deliberate selection gets one slot before normal collision detection.
// All other pins keep their administrative/population ordering.
export function orderCityLabels<T extends {city:CityPlace;band:number}>(visible:T[],selected?:number){
  visible.sort(compareVisibleCities);
  if(selected!==undefined){
    const index=visible.findIndex(p=>p.city.id===selected);
    if(index>0)visible.unshift(visible.splice(index,1)[0]);
  }
  return visible;
}

export function cityDisplayPolicy(density:PlaceDensity,height:number){
  if(density==='major')return {maxRank:3,gapX:25,gapY:22,limit:36};
  if(density==='detailed')return {maxRank:height>5000000?4:height>1400000?7:height>600000?8:height>190000?9:height>100000?10:11,gapX:6,gapY:6,limit:height<400000?44:62};
  return {maxRank:height>6500000?3:height>2000000?4:height>600000?6:height>220000?8:height>80000?9:11,gapX:12,gapY:10,limit:height<400000?30:44};
}

// Keep detailed street names useful without spending a point lookup on every block.
export function readingLimit(density:PlaceDensity,height:number) {
  if(height>=600000)return density==='detailed'?36:30;
  return height<=85000 ? (density==='detailed'?16:12) : (density==='detailed'?22:18);
}

type ReadingPosition={x:number;y:number;lon:number;lat:number;reading:boolean};
/** Choose weather anchors before any observations arrive. Stations and grid
 * estimates can then replace each other without moving a single map label. */
export function allowReading(city:CityPlace,x:number,y:number,placed:ReadingPosition[],height:number,density:PlaceDensity){
  if(city.role==='zone')return false;
  if(city.rank<=4||height>320000)return true;
  const detail=density==='detailed',minor=city.rank>=8||city.role==='district'||city.role==='local';
  // Below a regional zoom, a single forecast cell can cover many street
  // labels. Keep a spatial sample of values while retaining street names.
  const spacing=(detail ? .76:1)*(height<=85000?1:height<=175000 ? .82:.68);
  const minX=(minor?170:126)*spacing,minY=(minor?100:73)*spacing;
  const kilometres=(minor?10:5)*spacing;
  const stretch=111.195*Math.cos(city.lat*Math.PI/180);
  for(const p of placed){
    if(!p.reading)continue;
    const dx=(x-p.x)/minX,dy=(y-p.y)/minY;
    if(dx*dx+dy*dy<1)return false;
    const lx=Math.abs(city.lon-p.lon),xKm=Math.min(lx,360-lx)*stretch,yKm=(city.lat-p.lat)*111.195;
    if(xKm*xKm+yKm*yKm<kilometres*kilometres)return false;
  }
  return true;
}
