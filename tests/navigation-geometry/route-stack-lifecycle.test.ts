import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function readEts(relative: string): string {
  return readFileSync(new URL(`../../entry/src/main/ets/${relative}`, import.meta.url), 'utf8');
}

function readPrivateMethod(source: string, name: string): string {
  const signature = `private ${name}(`;
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `missing method ${name}`);
  const bodyStart = source.indexOf('{', start);
  let depth = 0;
  for (let i = bodyStart; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`unterminated method ${name}`);
}

test('bookshelf root title bar stays active until a pushed child covers the outgoing root', () => {
  const index = readEts('pages/Index.ets');
  const routeStack = readEts('app/navigation/ReaderRouteStackSurface.ets');

  const rootTitleBarRoute = readPrivateMethod(index, 'rootTitleBarRoute');
  assert.match(rootTitleBarRoute, /const lane = this\.appRouteLane\(\);/);
  assert.match(rootTitleBarRoute, /lane !== this\.rootFooterRoute && !this\.rootDestinationCovered &&/);
  assert.match(rootTitleBarRoute, /this\.visibleRouteMotion === 'push' && this\.searchAppForeground/);
  assert.match(rootTitleBarRoute, /return this\.rootFooterRoute as ReaderRoute;/);

  const rootPushUncovered = readPrivateMethod(routeStack, 'rootPushUncovered');
  assert.match(rootPushUncovered, /detail\.phase !== 'covered' && detail\.phase !== 'retired'/);
  assert.match(rootPushUncovered, /if \(this\.pendingPushLane !== undefined\) return true;/);
  assert.match(rootPushUncovered, /if \(this\.paint !== undefined\) return this\.paint\.motion === 'push' && this\.paint\.from === ROOT_LANE;/);
  assert.match(rootPushUncovered, /return !this\.hasDestination && this\.route !== this\.rootRoute && this\.routeMotion === 'push';/);

  const syncRootFooterState = readPrivateMethod(routeStack, 'syncRootFooterState');
  assert.match(syncRootFooterState, /const destinationCovered = this\.mounted && this\.hasDestination && !this\.rootPushUncovered\(\);/);
  assert.match(syncRootFooterState, /this\.onRootFooterStateChange\(\{ route, active, destinationCovered \}\);/);
  assert.match(routeStack, /@State @Watch\('syncRootFooterState'\) private paint:/);
  assert.match(routeStack, /@State @Watch\('syncRootFooterState'\) private pendingPushLane:/);
});

test('animated pop back to settings root restores destination presence at pop initiation rather than waiting for onTransitionEnd', () => {
  const routeStack = readEts('app/navigation/ReaderRouteStackSurface.ets');
  const clearRoot = readPrivateMethod(routeStack, 'clearRootDestinations');
  assert.match(clearRoot, /this\.pathStack\.clear\(animate\);/);
  assert.match(clearRoot, /else if \(!switchesTab && this\.pathStack\.size\(\) === 0\) \{\s*(?:\/\/[^\n]*\n\s*)?this\.onDestinationPresenceChange\(false\);/);

  const resolvePreview = readPrivateMethod(routeStack, 'resolvePreview');
  assert.match(resolvePreview, /if \(result === 'commit' && this\.pathStack\.size\(\) === 0\) \{\s*this\.onDestinationPresenceChange\(false\);/);
});
