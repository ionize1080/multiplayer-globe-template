import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {orderCityLabels,compareVisibleCities,readingLimit,cityDisplayPolicy,cityLevel,mergeCityPlaces,cityReferenceKeys,type CityPlace} from '../src/city-visibility';
import {cityBucket,cityKey} from '../src/client/city-index';
import {cityOverview} from '../src/client/city-overview';
import {orderedLocations,CityCache,createCityQueue} from '../src/client/use-city-temperatures';
import {POINT_WEATHER_TTL,type NativeWeatherPoint} from '../src/weather-point';

test('catalogue shards are disjoint, with stable IDs, coordinates and corrected translations',()=>{
  const data=(file:string)=>JSON.parse(readFileSync('public/data/reference/'+file+'.json','utf8'));
  const index=data('index'),ids=new Map<number,string>();
  function add(id:number,name:string,lon:number,lat:number,rank:number){
    assert.ok(id&&!ids.has(id)&&name.trim()&&Math.abs(lon)<=180&&Math.abs(lat)<=90&&rank>=0&&rank<=11,name);
    ids.set(id,name);
  }
  for(const tile of index.tiles)for(const p of data(tile+'.places'))if(p.kind!=='province')add(p.id,p.name,p.lon,p.lat,p.rank);
  for(const tile of index.towns)for(const [name,lon,lat,,rank,id] of data('towns/'+tile))add(id,name,lon,lat,rank);
  assert.equal(ids.size,data('geonames-source').cities);
  for(const city of cityOverview)assert.equal(ids.get(city.id),city.name);
  for(const [id,[,name]] of Object.entries(JSON.parse(readFileSync('scripts/city-names-zh.json','utf8')) as Record<string,string[]>))assert.equal(ids.get(Number(id)),name);
  assert.equal(ids.get(1785623),'昆山');
  for(const [id,label] of Object.entries({2111741:'那珂市',2111749:'Naka',6822096:'常陆那珂市',2112624:'Inada',
    1853021:'寒川町',1856229:'长泉町',2111568:'大网',11612455:'大网白里市',2112297:'鸭川市',11612454:'南房总市',
    6822180:'夷隅市',1862992:'叶山町',1850693:'田无町',2111173:'佐原',1852347:'下馆',1858286:'久里滨',6822104:'行方市',13118912:'岚山町'})){
    assert.equal(ids.get(Number(id)),label);
  }
  for(const id of [2111749,2112624,1852347,2111173,2111568,10642464,1907242]){
    const profile=data('profiles/'+id%512)[id];
    assert.equal(profile[6],0,'Old settlement must not inherit municipal population');
    assert.ok(profile[5]>=9&&profile[3]&&!profile[9],profile[0]);
  }
  const naka=data('city-search').filter((p:CityPlace)=>p.name==='那珂市');
  assert.equal(naka.length,1);assert.equal(naka[0].lat,36.457424);assert.equal(naka[0].lon,140.486726);
  assert.equal(data('profiles/'+1853021%512)[1853021][9],'高座郡');
  assert.equal(ids.get(6295587),'巴淡市');
  assert.equal(ids.get(13118271),'森德花园');
  assert.equal(ids.get(13118272),'至达城');
  assert.equal(ids.get(1734860),'利民济');
  assert.equal(ids.get(1628094),'瑟古邦');
  assert.equal(ids.get(1815251),'江阴');
  assert.equal(ids.get(2036662),'葫芦岛');
  assert.equal(ids.get(1816917),'宝山区');
  assert.equal(ids.get(1281673),'保山');
  assert.equal(ids.get(1241622),'康提市');
  assert.equal(ids.get(1734883),'弄边');
  assert.equal(ids.get(2112312),'胜田');
  for(const [oldId,anchor,name] of [[12358513,1533103105,'风平镇'],[8307082,1310104103,'华泾镇'],[1801969,1310113101,'罗店镇']] as const){
    assert.equal(ids.has(oldId),false,name);
    assert.equal(ids.get(anchor),name);
  }
  for(const [id,[,name]] of Object.entries(JSON.parse(readFileSync('scripts/city-seats-cn.json','utf8')) as Record<string,string[]>))assert.equal(ids.get(Number(id)),name);
  const places=data('city-search') as Array<CityPlace>;
  for(const p of places)assert.equal(ids.get(p.id!),p.name);
  for(const name of ['彭州','都江堰','弥勒','长桥街道','文礼','后港','友诺士','江户川区','调布市','韩国城','回声公园']){
    assert.ok(places.some(p=>p.name===name),name);
  }
  const proposed=JSON.parse(readFileSync('scripts/city-names-provisional.json','utf8')) as Record<string,string[]>;
  for(const [id,[local,zh]] of Object.entries(proposed)){
    assert.equal(ids.get(+id),local);assert.notEqual(ids.get(+id),zh);
    const place=places.find(p=>p.id===+id);
    assert.equal(place?.local,local);
    assert.equal(place?.name,local);
  }
  for(const name of ['巴当后','陈厝港新村','江加埔来','马威','Felda Gugusan Adela','瑟猛卒垦殖区','Bandar Seri Bentan']){
    assert.ok(places.some(p=>p.name===name&&p.local),name);
  }
  assert.ok(readingLimit('detailed',40000)<cityDisplayPolicy('detailed',40000).limit);
  assert.ok(readingLimit('standard',80000)<readingLimit('standard',160000));
});
test('population priority survives deduplication, visibility selection and coordinate normalization',()=>{
  const rows:CityPlace[]=[1000,7000000,2500000,300000,50000].map((population,i)=>({name:String(i),lat:i,lon:-i,rank:[10,1,2,5,7][i],population,id:i+1}));
  const result=mergeCityPlaces([rows[1]],rows);
  assert.deepEqual(result.map(cityLevel),['metro','large','regional','local','town']);
  assert.deepEqual(orderedLocations([...result,result[0]]).map(p=>p.lat),[1,2,3,4,0]);
  assert.ok(cityDisplayPolicy('standard',21000000).maxRank<cityDisplayPolicy('standard',120000).maxRank);
  assert.deepEqual(cityReferenceKeys({west:179,east:-179,south:1,north:2},10),['35-9','0-9']);
});
test('fresh detail data cannot be downgraded or returned past expiry',()=>{
 const cache=new CityCache();
 const p={lat:12,lon:34,weather:{fetchedAt:new Date().toISOString(),current:{temperature_2m:0}}} as NativeWeatherPoint;
 const stale={...p,weather:{...p.weather,fetchedAt:new Date(Date.now()-POINT_WEATHER_TTL-1).toISOString()}};
 cache.put(stale);assert.equal(cache.get(p),undefined);
 cache.put(p);cache.put(stale);assert.equal(cache.get(p)?.current.temperature_2m,0);
});
test('moving to an overlapping view retains pending temperatures and skips obsolete cities',async()=>{
 const previous=globalThis.fetch;
 Object.defineProperty(globalThis,'document',{configurable:true,value:new EventTarget()});
 const cache=new CityCache(),calls:string[][]=[];
 let release!:()=>void,started!:()=>void,done!:()=>void;
 const first=new Promise<void>(resolve=>started=resolve),gate=new Promise<void>(resolve=>release=resolve),complete=new Promise<void>(resolve=>done=resolve);
 globalThis.fetch=async(input)=>{
   const points=new URL(String(input),'https://example.org').searchParams.get('points')!.split(';');
   calls.push(points);
   if(calls.length===1){started();await gate;}
   return Response.json({points:points.map(text=>{const [lat,lon]=text.split(',').map(Number);return {lat,lon,weather:{fetchedAt:new Date().toISOString()}};})});
 };
 const queue=createCityQueue(cache,()=>{if(cache.get({lat:45,lon:0}))done();},()=>assert.fail('unexpected logout'));
 const deadline=setTimeout(()=>done(),3000);
 try{
   queue.show(Array.from({length:30},(_,lat)=>({lat,lon:0})));
   await Promise.race([first,complete]);queue.show([{lat:1,lon:0},{lat:45,lon:0}]);release();
   await complete;
   assert.equal(calls[0].length,12);assert.deepEqual(calls.slice(1),[['45,0']]);
   assert.ok(cache.get({lat:1,lon:0}));
 }finally{clearTimeout(deadline);queue.stop();globalThis.fetch=previous;Reflect.deleteProperty(globalThis,'document');}
});

test('city search selects county seats and keeps raw foreign spellings without invented Chinese',()=>{
 const lookup=(name:string)=>{
   const key=cityKey(name);
   return JSON.parse(readFileSync('public/data/reference/search/'+cityBucket(key)+'.json','utf8'))[key]||[];
 };
 for(const term of ['建水','建水县','Jian Shui','Jianshui County','云南建水']){
   const rows=lookup(term);
   assert.equal(rows[0][6],1806146,term);
   assert.equal(rows[0][0],'建水县');
   assert.match(rows[0][7],/云南省.*红河/);
   assert.ok(rows[0][3]<24&&rows[0][4]>102);
   assert.ok(!rows.some((r:any[])=>r[6]===9931406));
 }
 assert.ok(lookup('临安镇').some((r:any[])=>r[0]==='临安镇'&&r[7].includes('建水县')));
 assert.ok(!lookup('临安镇').some((r:any[])=>r[6]===1806146));
 assert.deepEqual(lookup('碱水'),[]);
 for(const key of ['杨家地市','金刀营市','马陆市','圣灯市','南坝市'])assert.deepEqual(lookup(key),[],key);
 const yang=lookup('杨家地').find((row:any[])=>row[6]===10156315);
 assert.match(yang[7],/西山区.*福海街道/);
 assert.equal(yang[8],'local');
 assert.equal(lookup('马陆')[0][0],'马陆镇');
 assert.equal(lookup('马陆镇')[0][6],1310114106);
 for(const query of ['马陆','马陆镇','官渡','杨家地','建水','成都','会泽县','上海','上海市','东京','新加坡','LA','Malu','巴黎','金刀营']){
   const key=cityKey(query),full=lookup(query);
   assert.ok(full.length,query);
   const hints=JSON.parse(readFileSync('public/data/reference/hints/'+cityBucket(key)+'.json','utf8'))[key];
   assert.deepEqual(hints.slice(0,7).map((r:any[])=>r[6]).slice(0,full.length),
     full.slice(0,7).map((r:any[])=>r[6]),query);
   assert.equal(new Set(hints.map((r:any[])=>r[6])).size,hints.length);
   assert.ok(hints.length<=7);
 }
 for(const [q,n] of [['Longling County','龙陵县'],['腾冲','腾冲'],['Jietou','界头镇'],['Anlong','安龙县'],['Weining','威宁县'],['LA','洛杉矶'],['Belakang Padang','巴当后'],['Adela','Felda Gugusan Adela'],['Johor Bahru','新山'],['Tokyo','东京'],['相模原','相模原市'],['Tampines','淡滨尼'],['Bedok','勿洛'],['山口市','山口市']]){
   assert.equal(lookup(q)[0]?.[0],n,q);
 }
});
test('global gazetteer rank is present on all 12 levels and localities do not outrank regional seats',()=>{
 const levels=JSON.parse(readFileSync('public/data/reference/geonames-source.json','utf8'));
 assert.equal(Object.keys(levels.ranks).length,12);
 assert.equal(Object.values<number>(levels.ranks).reduce((a,b)=>a+b,0),levels.cities);
 const rows=readFileSync('scripts/gazetteer/world.tsv','utf8').trimEnd().split('\n').slice(1).map(s=>s.split('\t'));
 const byId=new Map(rows.map(r=>[r[0],r]));
 for(const id of ['9931406','13118084'])assert.equal(byId.get(id)?.[4],'');
 for(const [major,minor] of [['1804651','1806146'],['1806146','9931406'],['1279891','1280951'],['1732752','1732724'],['1850147','11071717'],['5368361','5363748'],['11611609','1865689'],['1884382','1880159'],['1882115','1880216']]){
   assert.ok(Number(byId.get(major)![12])<Number(byId.get(minor)![12]),major);
 }
});

test('screen centre breaks ties only after city tier and population',()=>{
 const at=(rank:number,population:number,band:number)=>({city:{name:'test',lat:0,lon:0,rank,population},band});
 const centre=at(7,0,0),edge=at(7,0,10),larger=at(7,5000,10),regional=at(5,0,12);
 assert.deepEqual([edge,centre,larger,regional].sort(compareVisibleCities),[regional,larger,centre,edge]);
});

test('an explicitly selected district stays visible without changing rank order for other cities',()=>{
  const rows=[{id:5,rank:10},{id:2,rank:3},{id:1,rank:1}].map(p=>({city:{...p,lat:1,lon:103,name:'Same'},band:1}));
  const ordered=(selected?:number)=>orderCityLabels([...rows],selected).map(r=>r.city.id);
  assert.deepEqual(ordered(),[1,2,5]);
  assert.deepEqual(ordered(5),[5,1,2]);
  assert.deepEqual(ordered(99),[1,2,5]);
});

test('after a saturated point budget all remaining cities can still reuse shared D1 hits',async()=>{
 const previous=globalThis.fetch;
 Object.defineProperty(globalThis,'document',{configurable:true,value:new EventTarget()});
 const cache=new CityCache(),calls:number[]=[];
 let finish!:()=>void;
 const done=new Promise<void>(resolve=>finish=resolve);
 globalThis.fetch=async input=>{
   const params=new URL(String(input),'https://example.org').searchParams;
   const batch=params.get('points')!.split(';');
   calls.push(batch.length);
   if(calls.length===1){
     assert.equal(params.has('cache'),false);
     return Response.json({points:[],pending:true,retryAfter:3600});
   }
   assert.equal(params.get('cache'),'only');
   return Response.json({points:batch.map(p=>{
     const [lat,lon]=p.split(',').map(Number);
     return {lat,lon,weather:{fetchedAt:new Date().toISOString(),current:{temperature_2m:lat}}};
   })});
 };
 const queue=createCityQueue(cache,()=>{if(cache.get({lat:35,lon:0}))finish();},()=>assert.fail('unexpected logout'),10);
 const timeout=setTimeout(()=>finish(),2600);
 try{
   queue.show(Array.from({length:36},(_,lat)=>({lat,lon:0})));
   await done;
   assert.deepEqual(calls,[10,24,2]);
   assert.equal(cache.get({lat:35,lon:0})?.current.temperature_2m,35);
 }finally{clearTimeout(timeout);queue.stop();globalThis.fetch=previous;Reflect.deleteProperty(globalThis,'document');}
});

import {allowReading} from '../src/city-visibility';
test('city weather supports hierarchies without repeating the same local estimate on adjacent blocks',()=>{
  const capital={x:20,y:40,lon:103.85,lat:1.29,reading:true};
  const street={name:'test',rank:9,role:'district',lon:103.87,lat:1.307};
  assert.equal(allowReading(street,400,450,[capital],18000,'standard'),false);
  assert.equal(allowReading({...street,rank:1,role:'capital'},400,450,[capital],18000,'standard'),true);
  assert.equal(allowReading({...street,lon:104.15},440,290,[capital],75000,'standard'),true);
  assert.equal(allowReading({...street,role:'zone'},440,290,[],65000,'detailed'),false);
  assert.equal(allowReading({...street,lon:-179.99},440,290,[{...capital,lon:179.99}],65000,'detailed'),false);
});

test('government seats, separate municipalities and nested populations are resolvable from the public index',()=>{
  const data=(file:string)=>JSON.parse(readFileSync('public/data/reference/'+file+'.json','utf8'));
  const profile=(id:number)=>data('profiles/'+id%512)[id];
  const lookup=(s:string)=>{const q=cityKey(s);return data('search/'+cityBucket(q))[q]||[];};
  for(const [id,en,label] of [[6697380,'Putrajaya','布城'],[2394819,'Cotonou','科托努'],[3911925,'La Paz','拉巴斯'],[7266440,'Brades','布莱兹'],[935048,'Lobamba','洛班巴'],[2747373,'Den Haag','海牙']] as const){
    const p=profile(id);
    assert.equal(p[4],'government',en);
    assert.equal(p[0],label);
    assert.ok(lookup(en).some((r:any[])=>r[6]===id),en);
    assert.ok(lookup(label).some((r:any[])=>r[6]===id),label);
  }
  for(const term of ['布特拉再也','布城联邦直辖区','Putra Jaya'])assert.equal(lookup(term)[0][0],'布城');
  assert.equal(profile(6930887)[0],'赛城');
  assert.equal(profile(6930887)[9],'雪邦县');
  assert.deepEqual(profile(13118225).slice(3,7),['雪兰莪州 · 八打灵县 · 双溪毛糯','district',9,0]);
  assert.equal(profile(13118225)[0],'Bukit Rahman Putra');
  for(const id of [1880437,1882402,13512378,13405691,13631342])assert.equal(profile(id),undefined);
  for(const [id,label] of [[1855696,'滑川町'],[13132800,'八千代町'],[6822182,'八千代市'],[11611661,'深谷市'],[9192643,'山田'],[1848243,'寄居町'],[10979195,'松伏町']] as const)
    assert.equal(profile(id)[0],label);
  assert.ok(lookup('Yachiyo').some((r:any[])=>r[0]==='八千代町'&&r[7]==='茨城县'));
  assert.ok(lookup('Yachiyo').some((r:any[])=>r[0]==='八千代市'&&r[7]==='千叶县'));
  assert.ok(profile(1855696)[5]<profile(9192643)[5]);
  assert.equal(profile(1855696)[6],19727);
  assert.equal(profile(9192643)[6],549);
  assert.equal(profile(9192643)[17][2],profile(1855696)[17][2]);
  assert.ok(profile(6697380)[17][2].startsWith('https://open.dosm.gov.my/'));
});

test('reduced city mode keeps the first three primary and promotes a newly centered town',async()=>{
 const previous=globalThis.fetch;
 Object.defineProperty(globalThis,'document',{configurable:true,value:new EventTarget()});
 const cache=new CityCache(),requests:string[][]=[];
 const first=Promise.withResolvers<void>(),next=Promise.withResolvers<void>();
 globalThis.fetch=async input=>{
   const params=new URL(String(input),'https://example.org').searchParams;
   const points=params.get('points')!.split(';');
   if(!params.has('cache'))requests.push(points);
   const rows=params.has('cache')?[]:points.slice(0,3).map(p=>{
     const [lat,lon]=p.split(',').map(Number);
     return {lat,lon,weather:{fetchedAt:new Date().toISOString(),current:{temperature_2m:lat}}};
   });
   return Response.json({points:rows,priorityLimit:3});
 };
 const queue=createCityQueue(cache,()=>{
   if(cache.get({lat:2,lon:0}))first.resolve();
   if(cache.get({lat:5,lon:0}))next.resolve();
 },()=>assert.fail('unexpected logout'),10);
 const timer=setTimeout(()=>{first.resolve();next.resolve();},4000);
 try{
   queue.show(Array.from({length:10},(_,lat)=>({lat,lon:0})));
   await first.promise;
   queue.show([5,6,7,8,9].map(lat=>({lat,lon:0})));
   await next.promise;
   assert.equal(requests[0].length,10);
   assert.deepEqual(requests[1],['5,0','6,0','7,0']);
   assert.ok(!cache.get({lat:9,lon:0}));
 }finally{queue.stop();clearTimeout(timer);globalThis.fetch=previous;Reflect.deleteProperty(globalThis,'document');}
});
