import {test} from 'node:test';
import assert from 'node:assert/strict';
import {conditionLabel,weatherGlyph} from '../src/weather-code';
test('the city card and comparison list use reported sky conditions at any time of day',()=>{
 for(const night of [true,false]){
  assert.equal(weatherGlyph(95,night),'storm');
  assert.equal(weatherGlyph(63,night),'rain');
  assert.equal(weatherGlyph(48,night),'fog');
  assert.equal(weatherGlyph(85,night),'snow');
  assert.equal(weatherGlyph(0,night),night?'moon':'sun');
  assert.equal(weatherGlyph(null,night),'unknown');
 }
 assert.equal(conditionLabel(null),'');assert.equal(conditionLabel(66),'冻雨');
 assert.equal(conditionLabel(99),'雷暴伴冰雹');
});
