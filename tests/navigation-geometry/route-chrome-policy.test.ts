import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveReaderRouteChromePolicy } from '../../entry/src/main/ets/app/navigation/ReaderRouteChromePolicy.ts';
import type { ReaderRoute } from '../../entry/src/main/ets/app/navigation/ReaderNavigation.ts';
import type { ReaderNavigationPreferences } from '../../entry/src/main/ets/common/HarmonyCapabilityPolicy.ts';
import { APP_HEADER_BAR_HEIGHT } from '../../entry/src/main/ets/ui/foundation/ReaderHeaderMetrics.ts';

const NAVIGATION_TS_PATH = fileURLToPath(
  new URL('../../entry/src/main/ets/app/navigation/ReaderNavigation.ts', import.meta.url),
);

const ALL_ROUTES: readonly ReaderRoute[] = [
  'bookshelf',
  'discover',
  'detail',
  'reading',
  'directory',
  'search',
  'bookshelfManagement',
  'bookshelfMultiSelect',
  'bookshelfSettings',
  'settings',
  'rulesManagement',
  'source',
  'sourceTools',
  'sync',
  'downloads',
];

function prefs(chromeStyle: 'native' | 'classic'): ReaderNavigationPreferences {
  return { override: chromeStyle === 'native' ? 'systemNative' : 'unset', renderMode: 'performance' };
}

test('resolveReaderRouteChromePolicy assigns single safe-top owner on primary and secondary routes under nativeEdge', () => {
  const safeTop = 38;
  for (const route of [
    'bookshelf',
    'downloads',
    'bookshelfSettings',
    'bookshelfManagement',
    'bookshelfMultiSelect',
    'source',
    'sourceTools',
    'rulesManagement',
    'sync',
    'discover',
  ] as const) {
    const decision = resolveReaderRouteChromePolicy({
      route,
      navigationAppearance: prefs('native'),
      statusBarTopInset: safeTop,
      expandedLayout: false,
      embeddedWide: false,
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

test('exhaustive ReaderRoute matrix never double-consumes top safe inset across any navigation state', () => {
  const navSource = fs.readFileSync(NAVIGATION_TS_PATH, 'utf8');
  const routeMatch = /export type ReaderRoute\s*=\s*([\s\S]*?);/.exec(navSource);
  assert.ok(routeMatch !== null, 'must find export type ReaderRoute in ReaderNavigation.ts');
  const parsedRoutes = Array.from(routeMatch[1].matchAll(/'([^']+)'/g)).map((m) => m[1]).sort();
  assert.deepEqual([...ALL_ROUTES].sort(), parsedRoutes, 'ALL_ROUTES must stay in sync with ReaderRoute union');

  const safeTop = 38;
  for (const route of ALL_ROUTES) {
    for (const override of ['native', 'classic'] as const) {
      for (const expandedLayout of [false, true]) {
        for (const embeddedWide of [false, true]) {
          for (const bookPresent of [false, true]) {
            for (const mangaOwnsEdges of [false, true]) {
              for (const readerSessionActive of [false, true]) {
                for (const directoryReturnTarget of ['detail', 'readerControl'] as const) {
                  const input = {
                    route,
                    navigationAppearance: prefs(override),
                    statusBarTopInset: safeTop,
                    expandedLayout,
                    embeddedWide,
                    bookPresent,
                    mangaOwnsEdges,
                    readerSessionActive,
                    directoryReturnTarget,
                  };
                  const decision = resolveReaderRouteChromePolicy(input);
                  assert.equal(
                    decision.indexTopSafeInset > 0 && decision.headerTopSafeInset > 0,
                    false,
                    `Double top safe-area consumption detected for ${route} (override=${override}, expanded=${expandedLayout}, embeddedWide=${embeddedWide})`,
                  );
                }
              }
            }
          }
        }
      }
    }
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
    mangaOwnsEdges: false,
    readerSessionActive: false,
    directoryReturnTarget: 'detail',
  });
  assert.equal(classicWideSettingsHome.ownsEdgeTop, false);
  assert.equal(classicWideSettingsHome.indexTopSafeInset, safeTop);
  assert.equal(classicWideSettingsHome.headerMode, 'floatingPill');
  assert.equal(classicWideSettingsHome.headerTopSafeInset, 0);
});

test('detail and its directory keep header ownership after their book is retired', () => {
  for (const route of ['detail', 'directory'] as const) {
    for (const chrome of ['classic', 'native'] as const) {
      const input = {
        route,
        navigationAppearance: prefs(chrome),
        statusBarTopInset: 38,
        expandedLayout: false,
        embeddedWide: false,
        bookPresent: true,
        mangaOwnsEdges: false,
        readerSessionActive: false,
        directoryReturnTarget: 'detail' as const,
      };
      const visible = resolveReaderRouteChromePolicy(input);
      const retiredBook = { ...input, bookPresent: false };
      const exiting = resolveReaderRouteChromePolicy(retiredBook);
      assert.equal(exiting.ownsEdgeTop, true, route);
      assert.equal(exiting.indexTopSafeInset, 0, route);
      assert.equal(exiting.headerTopSafeInset, 38, route);
      assert.deepEqual(exiting, visible);
    }
  }
});

test('manga canvas does not take the header inset from detail and its directory', () => {
  const manga = {
    navigationAppearance: prefs('native'),
    statusBarTopInset: 38,
    expandedLayout: false,
    embeddedWide: false,
    mangaOwnsEdges: true,
    readerSessionActive: true,
  };
  const reading = resolveReaderRouteChromePolicy({ ...manga, route: 'reading', directoryReturnTarget: 'readerControl' });
  assert.equal(reading.headerMode, 'immersive');
  assert.equal(reading.headerTopSafeInset, 0);
  const readerDirectory = resolveReaderRouteChromePolicy({ ...manga, route: 'directory', directoryReturnTarget: 'readerControl' });
  assert.equal(readerDirectory.headerMode, 'immersive');
  assert.equal(readerDirectory.headerTopSafeInset, 0);
  for (const route of ['detail', 'directory'] as const) {
    const detail = resolveReaderRouteChromePolicy({ ...manga, route, directoryReturnTarget: 'detail' });
    assert.equal(detail.headerMode, 'nativeEdge', route);
    assert.equal(detail.indexTopSafeInset, 0, route);
    assert.equal(detail.headerTopSafeInset, 38, route);
    const embedded = resolveReaderRouteChromePolicy({ ...manga, route, embeddedWide: true, directoryReturnTarget: 'detail' });
    assert.equal(embedded.ownsEdgeTop, false, route);
    assert.equal(embedded.indexTopSafeInset, 0, route);
    assert.equal(embedded.headerTopSafeInset, 0, route);
  }
});

test('resolveReaderRouteChromePolicy keeps single-source safeTop on secondary routes under classic override and fullscreen readers', () => {
  const safeTop = 40;
  const classicSecondary = resolveReaderRouteChromePolicy({
    route: 'downloads',
    navigationAppearance: prefs('classic'),
    statusBarTopInset: safeTop,
    expandedLayout: false,
    embeddedWide: false,
    mangaOwnsEdges: false,
    readerSessionActive: false,
    directoryReturnTarget: 'detail',
  });
  assert.equal(classicSecondary.ownsEdgeTop, true);
  assert.equal(classicSecondary.indexTopSafeInset, 0);
  assert.equal(classicSecondary.headerMode, 'floatingPill');
  assert.equal(classicSecondary.headerTopSafeInset, safeTop);
  assert.equal(classicSecondary.nestedStackExtendsEdges, true);

  const classicNarrowSettings = resolveReaderRouteChromePolicy({
    route: 'settings',
    navigationAppearance: prefs('classic'),
    statusBarTopInset: safeTop,
    expandedLayout: false,
    embeddedWide: false,
    mangaOwnsEdges: false,
    readerSessionActive: false,
    directoryReturnTarget: 'detail',
  });
  assert.equal(classicNarrowSettings.ownsEdgeTop, true);
  assert.equal(classicNarrowSettings.indexTopSafeInset, 0);
  assert.equal(classicNarrowSettings.headerMode, 'floatingPill');
  assert.equal(classicNarrowSettings.headerTopSafeInset, safeTop);
  assert.equal(classicNarrowSettings.nestedStackExtendsEdges, true);

  const activeReading = resolveReaderRouteChromePolicy({
    route: 'reading',
    navigationAppearance: prefs('native'),
    statusBarTopInset: safeTop,
    expandedLayout: false,
    embeddedWide: false,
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
