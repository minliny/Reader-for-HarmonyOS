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

test('source journey keeps catalogViewport in a single outer Stack branch and manages group/subscription dialogs directly in consumeBack', () => {
  const source = readFileSync(new URL('../../entry/src/main/ets/features/source/ui/SourceJourneySurface.ets', import.meta.url), 'utf8');
  assert.match(source, /if \(this\.pane === 'catalog' \|\| this\.underPane === 'catalog'\)\s*\{\s*Column\(\)\s*\{\s*this\.catalogViewport\(\);/);
  assert.doesNotMatch(source, /if \(this\.underPane === 'catalog' \|\| this\.underPane === 'group-detail'\)/);
  assert.doesNotMatch(source, /groupsBackHandler|subsBackHandler|onRegisterBack|onDismissGroupEditor|onDismissSubscriptionEditor/);
  assert.match(source, /if \(this\.editingGroup !== undefined\) \{\s*if \(!this\.busy\) this\.closeGroupEditor\(\);\s*return true;\s*\}/);
  assert.match(source, /if \(this\.subscriptionDialogOpen\) \{\s*if \(!this\.busy\) this\.closeSubscriptionEditor\(\);\s*return true;\s*\}/);
  assert.match(source, /transitionSubject: 'source-group-edit',\s*dismissible: !this\.busy,/);
  assert.match(source, /transitionSubject: 'source-subscription-edit',\s*dismissible: !this\.busy,/);
});
