import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveReaderRouteChromePolicy } from '../../entry/src/main/ets/app/navigation/ReaderRouteChromePolicy.ts';
import type { ReaderNavigationPreferences } from '../../entry/src/main/ets/app/HarmonyCapabilityPolicy.ts';
import { APP_HEADER_BAR_HEIGHT } from '../../entry/src/main/ets/ui/foundation/ReaderHeaderMetrics.ts';

function prefs(chromeStyle: 'native' | 'classic'): ReaderNavigationPreferences {
  return { override: chromeStyle === 'native' ? 'systemNative' : 'unset', renderMode: 'performance' };
}

test('resolveReaderRouteChromePolicy assigns single safe-top owner on primary & secondary nativeEdge routes', () => {
  const safeTop = 38;
  for (const route of [
    'bookshelf',
    'downloads',
    'bookshelfSettings',
    'bookshelfManagement',
    'source',
    'sourceTools',
    'rulesManagement',
    'sync',
    'discover',
    'rss',
  ] as const) {
    const decision = resolveReaderRouteChromePolicy({
      route,
      navigationAppearance: prefs('native'),
      statusBarTopInset: safeTop,
      expandedLayout: false,
      embeddedWide: false,
      bookPresent: false,
      mangaOwnsEdges: false,
      readerSessionActive: false,
      directoryReturnTarget: 'detail',
    });
    assert.equal(decision.ownsEdgeTop, true, `${route} nativeEdge owns edge top`);
    assert.equal(decision.indexTopSafeInset, 0, `${route} Index must not apply duplicate top padding`);
    assert.equal(decision.headerMode, 'nativeEdge');
    assert.equal(decision.headerTopSafeInset, safeTop);
    assert.equal(decision.nestedStackExtendsEdges, true);
    assert.equal(decision.messageSafeTop, APP_HEADER_BAR_HEIGHT);
  }
});

test('resolveReaderRouteChromePolicy avoids duplicate inset for embedded wide settings pane', () => {
  const safeTop = 36;
  const embedded = resolveReaderRouteChromePolicy({
    route: 'source',
    navigationAppearance: prefs('native'),
    statusBarTopInset: safeTop,
    expandedLayout: true,
    embeddedWide: true,
    bookPresent: false,
    mangaOwnsEdges: false,
    readerSessionActive: false,
    directoryReturnTarget: 'detail',
  });
  assert.equal(embedded.ownsEdgeTop, false);
  assert.equal(embedded.indexTopSafeInset, 0);
  assert.equal(embedded.nestedStackExtendsEdges, false);
  assert.equal(embedded.headerMode, 'floatingPill');
  assert.equal(embedded.headerTopSafeInset, 0);

  const classicWideSettingsHome = resolveReaderRouteChromePolicy({
    route: 'settings',
    navigationAppearance: prefs('native'),
    statusBarTopInset: safeTop,
    expandedLayout: true,
    embeddedWide: false,
    bookPresent: false,
    mangaOwnsEdges: false,
    readerSessionActive: false,
    directoryReturnTarget: 'detail',
  });
  assert.equal(classicWideSettingsHome.ownsEdgeTop, false);
  assert.equal(classicWideSettingsHome.indexTopSafeInset, safeTop);
  assert.equal(classicWideSettingsHome.headerMode, 'floatingPill');
  assert.equal(classicWideSettingsHome.headerTopSafeInset, 0);
});

test('resolveReaderRouteChromePolicy switches headerMode cleanly under classic override and fullscreen readers', () => {
  const safeTop = 40;
  const classicSecondary = resolveReaderRouteChromePolicy({
    route: 'downloads',
    navigationAppearance: prefs('classic'),
    statusBarTopInset: safeTop,
    expandedLayout: false,
    embeddedWide: false,
    bookPresent: false,
    mangaOwnsEdges: false,
    readerSessionActive: false,
    directoryReturnTarget: 'detail',
  });
  assert.equal(classicSecondary.ownsEdgeTop, false);
  assert.equal(classicSecondary.indexTopSafeInset, safeTop);
  assert.equal(classicSecondary.headerMode, 'floatingPill');
  assert.equal(classicSecondary.headerTopSafeInset, 0);

  const activeReading = resolveReaderRouteChromePolicy({
    route: 'reading',
    navigationAppearance: prefs('native'),
    statusBarTopInset: safeTop,
    expandedLayout: false,
    embeddedWide: false,
    bookPresent: true,
    mangaOwnsEdges: false,
    readerSessionActive: true,
    directoryReturnTarget: 'readerControl',
  });
  assert.equal(activeReading.ownsEdgeTop, true);
  assert.equal(activeReading.indexTopSafeInset, 0);
  assert.equal(activeReading.headerMode, 'immersive');
  assert.equal(activeReading.headerTopSafeInset, 0);
  assert.equal(activeReading.overlaySafeTop, 0);
});
