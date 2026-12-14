import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readerRouteMotionPose } from '../../entry/src/main/ets/app/navigation/ReaderRouteMotionModel.ts';

test('readerRouteMotionPose interpolates child push and pop endpoints cleanly', () => {
  assert.equal(readerRouteMotionPose('push', 'child', 320, 0), 320);
  assert.equal(readerRouteMotionPose('push', 'child', 320, 1), 0);
  assert.equal(readerRouteMotionPose('pop', 'child', 320, 0), 0);
  assert.equal(readerRouteMotionPose('pop', 'child', 320, 1), 320);
});
