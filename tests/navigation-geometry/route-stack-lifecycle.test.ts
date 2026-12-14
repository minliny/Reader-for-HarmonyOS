import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveReaderRootTitleBarActionOwnership } from '../../entry/src/main/ets/app/navigation/ReaderRootTitleBarActionPolicy.ts';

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
