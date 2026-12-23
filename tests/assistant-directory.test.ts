import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CloudDirectoryReader,isCurrent,submittedModel,type DirectoryState} from '../src/client/assistant-directory';
import type {CloudModel} from '@veaix/app-kit/client';

const record:CloudModel={provider:'qwen-plan',version:'a1',updated:12,
  directory:{total:2,more:false,models:[{id:'model-a',vision:true},{id:'model-b',vision:false}]}};

test('The model reader retries a temporary network failure without replaying chat',async()=>{
  const reader=new CloudDirectoryReader(),states:DirectoryState[]=[];
  let attempts=0;
  await reader.load(async()=>{
    if(!attempts++)throw new TypeError('offline');
    return [record];
  },(s,rows)=>{states.push(s);if(s==='ready')assert.deepEqual(rows,[record]);});
  assert.equal(attempts,2);
  assert.deepEqual(states,['loading','retrying','ready']);
});
test('Refreshing the list stops after one retry and can be restarted manually',async()=>{
  const reader=new CloudDirectoryReader(),states:DirectoryState[]=[];
  await reader.load(async()=>{throw new DOMException('timeout','TimeoutError');},s=>states.push(s));
  assert.deepEqual(states,['loading','retrying','unavailable']);
  await reader.load(async()=>[],s=>states.push(s));
  assert.deepEqual(states.slice(-2),['loading','ready']);
});
test('An authentication error does not trigger another catalogue request',async()=>{
  const states:string[]=[];
  await new CloudDirectoryReader().load(async()=>{throw Error('expired');},s=>states.push(s));
  assert.deepEqual(states,['loading','unavailable']);
});
test('A late list response cannot undo a cloud change or replace a newer list',async()=>{
  const reader=new CloudDirectoryReader();
  let resolve!:(v:CloudModel[])=>void;
  const wait=new Promise<CloudModel[]>(r=>{resolve=r;});
  const states:DirectoryState[]=[];
  const first=reader.load(()=>wait,s=>states.push(s));
  await reader.load(async()=>[],(s,rows)=>{if(s==='ready')assert.deepEqual(rows,[]);});
  resolve([record]);
  await first;
  assert.deepEqual(states,['loading']);
  const third=reader.load(async()=>[record],s=>states.push(s));
  reader.cancel();
  await third;
  assert.deepEqual(states,['loading','loading']);
});
test('The submitted route stays fixed, with no fallback across versions or providers',()=>{
  const session={...record,model:'model-a'};
  const first=submittedModel('site',session,[record],'');
  session.model='model-b';
  assert.deepEqual(first,{routeId:'personal',connection:{provider:'qwen-plan',saved:'a1',model:'model-a'}});
  assert.deepEqual(submittedModel('workers-qwen',undefined,[record],''),{routeId:'workers-qwen'});
  assert(!isCurrent(session,[{...record,provider:'openai'}]));
  assert.throws(()=>submittedModel('site',session,[{...record,version:'b'}],''),/重新选择/);
  assert.throws(()=>submittedModel('site',{...session,version:undefined},[],''),/重新连接/);
});
