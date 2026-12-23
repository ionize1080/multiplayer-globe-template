import {poseChanged} from '../src/client/camera-motion';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {flightSeconds,renderScale} from '../src/client/camera-policy';

test('fixed map extent has a single canvas size at high DPI with and without sidebar',()=>{
  for(const width of [1100,1440]){
    const ratio=renderScale(width,709,2);
    assert.ok(ratio>0&&ratio<=1);
    assert.ok(width*709*(ratio*2)**2<=1750001);
    assert.equal(ratio,renderScale(width,709,2));
  }
  assert.equal(renderScale(1100,709,1),1);
});
test('nearby places pan quickly, repeated selection does not animate, long flights stay smooth',()=>{
  assert.equal(flightSeconds(0,160000,1.2,true),0);
  assert.ok(flightSeconds(22000,160000,1.2,true)<.4);
  assert.equal(flightSeconds(950000,160000,1.2,true),1.2);
  assert.equal(flightSeconds(0,160000,1.2,false),1.2);
});


test('camera noise leaves the settled view alone, small real pans and 2D scale changes still count',()=>{
  const p=[5140212,614528,3400000,0,0,-1,0,1,0,1,1,0,0,3];
  const next=[...p];
  next[0]+=.0001;next[7]+=1e-13;
  assert.equal(poseChanged(p,next,160000),false);
  next[0]+=3;
  assert.equal(poseChanged(p,next,160000),true);
  next[0]=p[0];next[9]=1.001;
  assert.equal(poseChanged(p,next,160000),true);
});
