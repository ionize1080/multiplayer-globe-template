import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cityBucket,priorityResolver} from '../src/client/city-index';
const json=(page:string)=>JSON.parse(readFileSync('public/data/reference/'+page+'.json','utf8'));

test('a quick lookup never confuses the positions of two different releases',()=>{
 const fast=json('priority');
 assert.equal(priorityResolver({...fast,revision:'old'}),undefined);
 assert.equal(priorityResolver({...fast,size:fast.size+1}),undefined);
 const find=priorityResolver(fast)!;
 assert.equal(find('__proto__'),undefined);
 assert.equal(find('马陆',true)?.[0][6],1310114106);
 for(const key of ['上海','东京','新加坡','建水县','巴淡','马陆镇','la','洛杉矶','杨家地'])assert.ok(find(key),key);
});

test('all priority results preserve exact and autocomplete identity, details and ranking',()=>{
 const fast=json('priority'),find=priorityResolver(fast)!;
 const terms=Array.from({length:256},()=>[] as string[]);
 for(const key of Object.keys(fast.keys))terms[cityBucket(key)].push(key);
 for(let i=0;i<terms.length;i++){
   if(!terms[i].length)continue;
   const full=json('search/'+i),hints=json('hints/'+i);
   for(const key of terms[i]){
     assert.deepEqual(find(key),full[key].slice(0,16),key);
     if(hints[key])assert.deepEqual(find(key,true),hints[key],key);
   }
 }
});
