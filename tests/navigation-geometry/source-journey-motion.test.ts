import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readerRouteMotionPose } from '../../entry/src/main/ets/app/navigation/ReaderRouteMotionModel.ts';

test('source groups, group detail and import describe one native actor for push and pop', () => {
  const source = readFileSync(new URL('../../entry/src/main/ets/features/source/ui/SourceJourneySurface.ets', import.meta.url), 'utf8');
  for (const pane of ['groups', 'group-detail', 'import']) assert.ok(source.includes(pane));
  assert.match(source, /nodes: \[`reader-source-v9-\$\{actor\}-motion`\]/);
  assert.match(source, /\.id\(`reader-source-v9-\$\{this\.pane\}-motion`\)/);
  assert.match(source, /popping \? 'app.navigation.pop' : 'app.navigation.push'/);
  assert.match(source, /this\.pane === 'group-detail' \? 'groups' : 'catalog'/);
  assert.equal(readerRouteMotionPose('push', 'child', 320, 0), 320);
  assert.equal(readerRouteMotionPose('push', 'child', 320, 1), 0);
  assert.equal(readerRouteMotionPose('pop', 'child', 320, 0), 0);
  assert.equal(readerRouteMotionPose('pop', 'child', 320, 1), 320);
});
