import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {closestPlaces,nearbyKeys,unpackNear,type Location,type NearRow} from '../src/client/nearby';
import {cityBucket,cityKey} from '../src/client/city-index';
const data=(p:string)=>JSON.parse(readFileSync('public/data/reference/'+p+'.json','utf8'));
const manifest=data('index');
function nearby(target:Location){
  const rows=nearbyKeys(target).filter(k=>manifest.near.includes(k))
    .flatMap(k=>(data('near/'+k) as NearRow[]).map(unpackNear));
  return closestPlaces(target,rows);
}
const profile=(id:number)=>data('profiles/'+id%512)[id];
function ids(query:string){
  const key=cityKey(query);
  return data('search/'+cityBucket(key))[key].map((p:any[])=>p[6]);
}
test('a globe pin returns the closest city, while city cards weigh nearby regional centres',()=>{
  const singapore={lat:1.28967,lon:103.85007};
  const raw=nearby(singapore);
  assert.equal(raw[0].km,0);
  assert.equal(raw[0].p.name,'新加坡');
  assert.ok(raw.every((v,i)=>!i||v.km>=raw[i-1].km));
  const large=nearby({...singapore,id:1880252,name:'新加坡'});
  assert.ok(large.some(p=>p.p.name==='新山'));
  assert.ok(large.some(p=>p.p.name==='巴淡市'));
  const jianshui=nearby({id:1806146,name:'建水县',lat:23.6,lon:102.82});
  assert.deepEqual(jianshui.map(r=>r.p.name),['个旧','开远','蒙自']);
  assert.equal(new Set(jianshui.map(r=>r.p.id)).size,3);
});
test('nearby data is paged at the dateline and clamps to the poles',()=>{
  const keys=nearbyKeys({lat:0,lon:179.9});
  assert.ok(keys.includes('0-4')&&keys.includes('17-4'));
  for(const lat of [-90,0,90])for(const lon of [-180,180]){
    assert.equal(nearbyKeys({lat,lon}).length>0,true);
    assert.ok(nearbyKeys({lat,lon}).every(s=>/^\d+-[0-8]$/.test(s)));
    assert.equal(nearby({lat,lon}).length,4);
  }
});
test('county guide and verified exceptions stay attached to the correct GeoNames identities',()=>{
  const rows=readFileSync('scripts/gazetteer/data/name-reviews.tsv','utf8').trimEnd().split(/\r?\n/).slice(1).map(line=>line.split('\t'));
  const la=rows.filter(r=>r[1]==='US'&&r[7]==='city'&&profile(+r[0])[9]==='洛杉矶县');
  assert.equal(la.length,88);
  assert.equal(new Set(la.map(r=>r[2])).size,88);
  for(const [gid,country,original,,,label,,role,rank,,attested,url] of rows){
    const p=profile(+gid);
    assert.equal(p[1],original);assert.equal(p[2],country);
    assert.equal(p[4],role);assert.equal(p[5],+rank);
    if(attested){assert.deepEqual(p[16],[attested,url]);assert.equal(p[0],label);}
  }
  for(const [name,label] of [['Lancaster','兰开斯特'],['Rosemead','柔似蜜市'],['Temple City','天普市'],['Vernon','弗农'],['Industry','工业城']]){
    const row=la.find(r=>r[2]===name);
    assert.equal(row?.[5],label);
    assert.ok(ids(label).includes(+row![0]));
  }
  assert.equal(profile(5379513)[9],'橙县');
  assert.equal(profile(1862755)[3],'东京都 · 新宿区');
  assert.equal(profile(11072148)[0],'浦西');
  assert.equal(profile(11072148)[4],'district');
  assert.equal(profile(11072148)[6],0);
  assert.equal(profile(184745)[8],'内罗毕郡');
  assert.deepEqual(ids('Fujimino'),[11611220]);
  assert.equal(profile(6822159),undefined);
  assert.deepEqual(profile(11611220).slice(4,10),['prefecture',5,114441,'Asia/Tokyo','埼玉县','']);
  assert.deepEqual(profile(1856544).slice(4,10),['county',7,31390,'Asia/Tokyo','埼玉县','入间郡']);
  assert.equal(profile(1856560)[0],'Morohongō');
  assert.equal(profile(1856560)[6],0);
  assert.equal(profile(1857379)[9],'下都贺郡');
  assert.equal(profile(1850746)[9],'佐波郡');
});
test('reviewed townships, districts and former towns retain their own names and search aliases',()=>{
  for(const [alias,label,id] of [
    ['Jiuhe','九河白族乡',1530721213],['Fazhanhe','发展河哈尼族乡',1530828201],
    ['Shaochang Zhen','邵厂',1895856],['Shuyuan Zhen','书院镇',1794310],
    ['One Tree Hill','独木山',1882712],['富士见野','富士见野市',11611220],
  ] as const){
    assert.equal(profile(id)[0],label);
    assert.ok(ids(alias).includes(id),alias);
  }
  for(const id of [7525002,7525003,12358572,12358503])assert.equal(profile(id),undefined);
  assert.equal(profile(6975018)[3],'四川省 · 成都市 · 崇州市 · 观胜镇');
  assert.equal(profile(6997559)[3],'四川省 · 乐山市 · 夹江县 · 木城镇');
  assert.equal(profile(1807529)[3],'上海市 · 嘉定区 · 安亭镇');
});
test('Singapore and Johor estates stay distinct from Indonesian regency seats',()=>{
  for(const [id,label] of [[13118125,'因士迪申山'],[13118126,'利安尼山'],[1880274,'信立村']] as const){
    const p=profile(id);
    assert.equal(p[0],label);
    assert.equal(p[4],'district');
    assert.ok(ids(label).includes(id));
  }
  assert.equal(profile(1880243)[0],'Somapah');
  assert.ok(ids('苏马巴村').includes(1880243));
  assert.equal(profile(13118084)[0],'Felda Gugusan Adela');
  assert.ok(ids('古固山阿迪拉垦殖区').includes(13118084));
  assert.equal(profile(13118391)[0],'达益安达垦殖区');
  assert.equal(profile(13118391)[9],'古来县');
  assert.equal(profile(7620592)[0],'乌鲁地不佬垦殖区');
  assert.equal(profile(7620592)[9],'新山县');
  assert.equal(profile(13118084)[3],'马来西亚 · 柔佛州 · 哥打丁宜县');
  const bintan=profile(11010247);
  assert.equal(bintan[0],'Bandar Seri Bentan');
  assert.equal(bintan[9],'民丹县');
  assert.ok(bintan[5]<profile(1880274)[5]);
});


import {sharedCity,sharedCityRequest} from '../src/client/city-index';
import {hourCell} from '../src/hourly';
test('a public forecast link resolves the gazetteer id, never a caller-supplied city or location',async()=>{
  for(const s of ['?place=1850147','?guest=1&place=../1850147','?guest=1&place=0','?guest=1&place=5.1','?guest=1&place=3555555555'])
    assert.equal(sharedCityRequest(s),undefined);
  assert.deepEqual(sharedCityRequest('?guest=1&place=1850147&name=上海&forecast=rain&cell=0,0'),{id:1850147,metric:4});
  assert.deepEqual(sharedCityRequest('?guest=1&place=5368361&forecast=wind'),{id:5368361,metric:1});
  for(const [id,name,cell] of [[1850147,'东京','3569,13969'],[1806146,'建水县','2360,10283'],[1880252,'新加坡','129,10385'],[5368361,'洛杉矶','3405,-11824']] as const){
    const p=await sharedCity(id,async page=>data(page));
    assert.equal(p?.name,name);
    assert.equal(hourCell(p!.lat,p!.lon),cell);
  }
  assert.equal(await sharedCity(999999998,async page=>data(page)),undefined);
});

test('Tioman has a reviewed Pahang parent and Johor namesakes retain their own districts',()=>{
  const tioman=profile(13100287);
  assert.equal(tioman[0],'Mukim Tioman');
  assert.equal(tioman[3],'马来西亚 · 彭亨州 · 云冰县');
  assert.ok(!tioman[8]&&!tioman[9]);
  assert.equal(tioman[7],'Asia/Kuala_Lumpur');
  assert.ok(tioman[15][2].startsWith('https://ebrochures.malaysia.travel/'));
  for(const name of ['刁曼岛','Pulau Tioman','Tioman'])assert.ok(ids(name).includes(13100287));
  assert.equal(profile(1732826)[9],'丰盛港县');
  assert.equal(profile(1732785)[9],'哥打丁宜县');
  assert.equal(profile(12750655)[0],'Penyabong');
  assert.equal(profile(12750655)[4],'local');
  assert.equal(profile(12750655)[3],'马来西亚 · 柔佛州 · 哥打丁宜县');
  assert.equal(profile(1734914)[0],'Kuala Rompin');
  assert.deepEqual(ids('瓜拉云冰'),[1734914]);
  assert.equal(profile(1734883)[0],'弄边');
});

test('California city and neighborhood search keeps English names and separates other states',()=>{
  for(const [id,name,parent] of [[5341256,'Cypress','橙县'],[5333180,'Camarillo','文图拉县'],[5403767,'Tujunga','洛杉矶县 · 洛杉矶']] as const){
    assert.equal(profile(id)[0],name);
    assert.equal(profile(id)[3],'美国 · 加利福尼亚州 · '+parent);
    assert.ok(ids(name).includes(id));
  }
  assert.ok(ids('Cypress').includes(4684724));
  assert.notEqual(profile(4684724)[3],profile(5341256)[3]);
});
