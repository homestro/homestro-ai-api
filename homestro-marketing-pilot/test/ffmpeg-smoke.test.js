import test from 'node:test';
import assert from 'node:assert/strict';
import {runPilotFfmpegSmokeTest} from '../modules/media.js';

test('pilot renderer can normalize a 15-second local video to verified H.264 reel',async()=>{
  const result=await runPilotFfmpegSmokeTest();
  assert.equal(result.status,'success');
  assert.ok(Math.abs(result.durationSeconds-15)<=0.15);
  assert.ok(result.bytes>10000);
});
