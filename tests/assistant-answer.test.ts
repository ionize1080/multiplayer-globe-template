import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {AssistantAnswer,type Exchange} from '../src/client/assistant-answer';

function answer(row:Partial<Exchange>){
  const turn:Exchange={question:'风向如何',text:'北风',used:['map_view'],sources:[],done:true,...row};
  return renderToStaticMarkup(createElement(AssistantAnswer,{turn}));
}

test('the first lines of the answer precede optional map samples and source details',()=>{
  const html=answer({statistics:'风向 342°\n49 个采样点',used:['weather_grid'],
    sources:[{title:'观测',url:'https://example.org/weather'}],text:'北西北风 [1]'});
  assert.ok(html.indexOf('北西北风')>0);
  assert.ok(html.indexOf('地图采样数据')>html.indexOf('北西北风'));
  assert.ok(html.indexOf('49 个采样点')<html.indexOf('class="ai-sources"'));
  assert.match(html,/<details class="ai-measurements"><summary>/);
  assert.match(html,/aria-label="来源 1 · 观测"/);
  assert.doesNotMatch(answer({}),/ai-measurements/);
});

test('tool values stay plain text and retrieval limits stay in front of the answer',()=>{
  const html=answer({statistics:'<button>示例</button>',search:'limit',text:'读取已有图层'});
  assert.match(html,/&lt;button&gt;/);
  assert.ok(html.indexOf('搜索额度已用完')>0);
  assert.ok(html.indexOf('搜索额度已用完')<html.indexOf('读取已有图层'));
});
