import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stationCards} from '../src/client/station-cards';

const source='https://api-open.data.gov.sg/v2/real-time/api/wind-';
const caption='12/23 18:23 · Marina Barrage';
const speed={url:source+'speed',title:'Marina Barrage · 风速',preview:{heading:'新加坡',primary:'2.6 m/s',detail:'风向缺测',caption}};
const direction={url:source+'direction',title:'Marina Barrage · 风向',preview:{heading:'新加坡',primary:'25°',detail:'北东北风',caption}};
test('NEA readings share a card without losing either independent citation',()=>{
  const [card]=stationCards([{url:'https://example.org',title:'Grid'},direction,speed]);
  assert.equal(card.time,'12/23 18:23');
  assert.equal(card.speed,'2.6 m/s');
  assert.equal(card.direction,'北东北风 25°');
  assert.deepEqual(card.links.map(link=>link.index),[3,2]);
  const [only]=stationCards([speed,{...direction,preview:{...direction.preview,caption:caption.replace('18:23','18:24')}}]);
  assert.equal(only.direction,'风向缺测');
  assert.equal(only.links.length,1);
  assert.deepEqual(stationCards([direction]),[]);
});
test('station presentation requires a recognized feed, units and named station',()=>{
  const tokyo={url:'https://www.jma.go.jp/bosai/amedas/data/point/44132/20261223_18.json',title:'JMA',
    preview:{heading:'东京',primary:'1.2 m/s',detail:'西北风 315°',caption:'12/23 19:10 · 东京观测站'}};
  const la={url:'https://www.weather.gov/wrh/timeseries?site=KLAX',title:'NWS',
    preview:{heading:'洛杉矶',primary:'0.1 m/s',detail:'静风',caption:'12/23 02:53 · 洛杉矶国际机场'}};
  const cards=stationCards([tokyo,la]);
  assert.equal(cards.length,2);
  assert.equal(cards[1].direction,'静风');
  assert.deepEqual(stationCards([{...tokyo,url:tokyo.url+'?site=other'},{...la,preview:tokyo.preview},
    {...la,preview:{...la.preview,primary:'1.2 km/h'}},{...speed,url:source.replace('.gov.sg','.gov.sg.example')+'speed'}]),[]);
});
