import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readingPosition} from '../src/client/reply-position';

test('a streamed reply cannot scroll its first line out of view when sources arrive',()=>{
  assert.deepEqual(readingPosition(0,338,212,102),{start:0,end:0,jump:undefined});
  assert.deepEqual(readingPosition(0,338,650,102),{start:94,end:312,jump:'latest'});
  assert.equal(readingPosition(94,338,650,102).jump,'down');
  assert.equal(readingPosition(312,338,650,102).jump,'up');
  assert.equal(readingPosition(94,184,1230,102).start,94);
  assert.equal(readingPosition(94,611,650,102).start,39);
});
test('a long conversation can navigate to the beginning and end of its newest answer',()=>{
  assert.equal(readingPosition(770,400,2170,1340).jump,'latest');
  assert.equal(readingPosition(1332,400,2170,1340).jump,'down');
  assert.equal(readingPosition(1770,400,2170,1340).jump,'up');
  assert.equal(readingPosition(1040,400,1440,1340).jump,undefined);
});
