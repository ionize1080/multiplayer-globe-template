/** Featured cities. Coordinates are the same as map and gazetteer point queries. */
export type CityStation={id:number;name:string;zone:string;lat:number;lon:number;country:string};
export const stations:CityStation[]=[
  {id:1880252,name:'新加坡',zone:'Asia/Singapore',lat:1.28967,lon:103.85007,country:'新加坡'},
  {id:1796236,name:'上海',zone:'Asia/Shanghai',lat:31.22222,lon:121.45806,country:'中国'},
  {id:1850147,name:'东京',zone:'Asia/Tokyo',lat:35.6895,lon:139.69171,country:'日本'},
  {id:5368361,name:'洛杉矶',zone:'America/Los_Angeles',lat:34.05223,lon:-118.24368,country:'美国'},
  {id:1804651,name:'昆明',zone:'Asia/Shanghai',lat:25.03889,lon:102.71833,country:'中国'},
  {id:1815286,name:'成都',zone:'Asia/Shanghai',lat:30.66667,lon:104.06667,country:'中国'},
  {id:1732752,name:'新山',zone:'Asia/Kuala_Lumpur',lat:1.4655,lon:103.7578,country:'马来西亚'},
  {id:6295587,name:'巴淡市',zone:'Asia/Jakarta',lat:1.14937,lon:104.02491,country:'印度尼西亚'},
  {id:1816670,name:'北京',zone:'Asia/Shanghai',lat:39.90750,lon:116.39723,country:'中国'},
  {id:2147714,name:'悉尼',zone:'Australia/Sydney',lat:-33.86785,lon:151.20732,country:'澳大利亚'},
  {id:2643743,name:'伦敦',zone:'Europe/London',lat:51.50853,lon:-0.12574,country:'英国'},
  {id:5128581,name:'纽约',zone:'America/New_York',lat:40.71427,lon:-74.00597,country:'美国'},
  {id:3451190,name:'里约热内卢',zone:'America/Sao_Paulo',lat:-22.90642,lon:-43.18223,country:'巴西'},
  {id:184745,name:'内罗毕',zone:'Africa/Nairobi',lat:-1.28333,lon:36.81667,country:'肯尼亚'},
  {id:3369157,name:'开普敦',zone:'Africa/Johannesburg',lat:-33.92584,lon:18.42322,country:'南非'}
];
export type StationWeather={
  time:string;temperature:number;humidity:number|null;windSpeed:number|null;
  weatherCode:number|null;step?:number;source:'Open-Meteo'|'GFS';stale?:boolean;
};
export type StationFeed={updated:string;cities:Record<number,StationWeather>};
export const stationSlot=(now=Date.now())=>Math.floor(now/900000);
export function stationRefreshDelay(feed:StationFeed,now=Date.now()){
  // Revalidate just after the quarter-hour. No need to ask repeatedly
  // for the same D1 feed while all station windows remain fresh.
  const remaining=(stationSlot(now)+1)*900000-now+350;
  if(stationSlot(Date.parse(feed.updated))!==stationSlot(now)||Object.values(feed.cities).some(w=>w.stale))
    return Math.min(60000,remaining);
  return remaining;
}
export function degreeText(city:{lat:number;lon:number}){
  return Math.abs(city.lat).toFixed(2)+'°'+(city.lat<0?'S':'N')+'  '+Math.abs(city.lon).toFixed(2)+'°'+(city.lon<0?'W':'E');
}

// The guest feed is stored in km/h. Shared map/assistant links use m/s
// throughout the dialog, including when another metric opens first.
export function displayHomeWind(kmh:number,shared:boolean){
  return shared?(kmh/3.6).toFixed(1)+' m/s':kmh+' km/h';
}
