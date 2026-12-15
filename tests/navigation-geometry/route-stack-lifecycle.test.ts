import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  resolveReaderRootTitleBarActionOwnership,
  resolveRootDestinationPopInitiationPresence,
  resolveRootDestinationPreviewPresence,
} from '../../entry/src/main/ets/app/navigation/ReaderRootTitleBarActionPolicy.ts';

test('child-to-child push (root -> child1 -> child2) keeps root title bar ownership disabled', () => {
  // Once child1 covers the root, pushing child2 (detail -> directory / source -> sourceTools)
  // keeps destinationCovered=true, so rootTitleBarOwnership stays disabled.
  const nativePreferences = { override: 'systemNative' as const, renderMode: 'quality' as const };
  for (const [rootRoute, child1, child2] of [
    ['bookshelf', 'detail', 'directory'],
    ['settings', 'source', 'sourceTools'],
  ] as const) {
    assert.deepEqual(
      resolveReaderRootTitleBarActionOwnership({
        route: rootRoute,
        bookshelfSearchMode: 'idle',
        preferences: nativePreferences,
        appScheme: 'day',
        systemScheme: 'day',
        immersiveMaterialAvailable: true,
        foreground: true,
        covered: false,
        modalPresented: false,
      }),
      { action: rootRoute === 'bookshelf' ? 'bookshelf' : 'none', host: rootRoute === 'bookshelf' ? 'nativeTitleBar' : 'none' },
    );
    for (const child of [child1, child2]) {
      assert.deepEqual(
        resolveReaderRootTitleBarActionOwnership({
          route: child,
          bookshelfSearchMode: 'idle',
          preferences: nativePreferences,
          appScheme: 'day',
          systemScheme: 'day',
          immersiveMaterialAvailable: true,
          foreground: true,
          covered: false,
          modalPresented: false,
        }),
        { action: 'none', host: 'none' },
      );
    }
  }
});

test('native bookshelf return synchronizes hasDestination and presence on pop initiation and preview commit, rolling back on cancel', () => {
  const nativePreferences = { override: 'systemNative' as const, renderMode: 'quality' as const };
  const ownership = resolveReaderRootTitleBarActionOwnership({
    route: 'bookshelf',
    bookshelfSearchMode: 'idle',
    preferences: nativePreferences,
    appScheme: 'day',
    systemScheme: 'day',
    immersiveMaterialAvailable: true,
    foreground: true,
    covered: false,
    modalPresented: false,
  });
  assert.deepEqual(ownership, { action: 'bookshelf', host: 'nativeTitleBar' });
  const rootTitleBarActions = ownership.host === 'nativeTitleBar';

  // Covered by bookshelfManagement / bookshelfSettings / downloads / detail: title bar is inactive.
  let hasDestination = true;
  assert.equal(rootTitleBarActions && !hasDestination, false);

  // Returning to root via animated pop clears both hasDestination and parent presence immediately.
  const popPresence = resolveRootDestinationPopInitiationPresence(false, 0);
  assert.equal(popPresence, false);
  hasDestination = popPresence ?? hasDestination;
  assert.equal(rootTitleBarActions && !hasDestination, true);

  // Tab switch from covered destination keeps destination covering until transition settles.
  assert.equal(resolveRootDestinationPopInitiationPresence(true, 0), undefined);
  // Popping a nested destination (stackSize > 0) keeps root covered.
  assert.equal(resolveRootDestinationPopInitiationPresence(false, 1), undefined);

  // Interactive edge-swipe back: cancel rolls back (keeps hasDestination=true), commit clears immediately.
  const cancelPresence = resolveRootDestinationPreviewPresence('cancel', 0);
  assert.equal(cancelPresence, undefined);
  assert.equal(rootTitleBarActions && !(cancelPresence ?? true), false);

  const commitPresence = resolveRootDestinationPreviewPresence('commit', 0);
  assert.equal(commitPresence, false);
  assert.equal(rootTitleBarActions && !(commitPresence ?? true), true);

  // Swipe commit from a 2nd-level destination (stackSize=1) keeps root covered.
  assert.equal(resolveRootDestinationPreviewPresence('commit', 1), undefined);
});
