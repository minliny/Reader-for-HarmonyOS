import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { normalizeReaderNavigationPreferences, probeHarmonyCapabilities, resolveReaderModalScrimSpec,
  type HarmonyCapabilityPort } from '../../entry/src/main/ets/common/HarmonyCapabilityPolicy.ts';
import {
  resolveReaderRootTitleBarActionOwnership,
  type ReaderRootTitleBarActionHost,
  type ReaderRootTitleBarActionInput,
} from '../../entry/src/main/ets/app/navigation/ReaderRootTitleBarActionPolicy.ts';
import {
  READER_FLOATING_ACTION_DISC_MARGIN_VP,
  readerPrimaryActionRightInset,
  readerNativeSecondaryContentStartInset,
  readerScrollDistanceFromTop,
  readerTopFadeProgress,
  readerTopGradientBlurOptions,
} from '../../entry/src/main/ets/ui/layout/ReaderScrollLayout.ts';

const ETS_ROOT = fileURLToPath(new URL('../../entry/src/main/ets', import.meta.url));

function readEts(relPath: string): string {
  return fs.readFileSync(path.join(ETS_ROOT, relPath), 'utf8');
}

function readPrivateMethod(source: string, name: string): string {
  const signature = `private ${name}() {`;
  const start = source.indexOf(signature);
  assert.ok(start >= 0, name);
  const open = start + signature.length - 1;
  const end = findMatchingBraceEnd(source, open);
  assert.ok(end > open, name);
  return source.slice(open + 1, end);
}

test('the main tab shell and directory use shared chrome geometry', () => {
  const mainTabShell = readEts('app/navigation/MainTabShell.ets');
  assert.match(mainTabShell, /resolvedHeaderGeometry\(\)[\s\S]*?applyReaderStandardFloatingHeader\(input\)/);
  assert.match(mainTabShell, /ReaderPageScaffold\(\{ frameStyle: this\.frameStyle\(\), headerVisible: this\.headerVisible,/);

  const bookDirectory = readEts('features/reading/ui/BookDirectoryPage.ets');
  assert.match(bookDirectory, /ReaderFullDirectory\(\{ manga: true,[^;]*headerTopSafeInset: this\.headerTopSafeInset/);
  const fullDirectory = readEts('features/reading/ui/ReaderFullDirectory.ets');
  assert.match(fullDirectory, /ReaderPageChromeFrame/);
  assert.match(fullDirectory, /ReaderPageScaffold\(\{ frameStyle: this\.frameStyle\(\), geometry: this\.geometry/);
  assert.match(fullDirectory, /\.padding\(\{ top: this\.geometry\.content\.startInset, bottom: readerInteractiveSafeBottom\(/);

  const indexSource = readEts('pages/Index.ets');
  assert.match(indexSource, /resolveReaderRouteChromePolicy\b/);
  assert.match(
    indexSource,
    /private appRouteSafeTop\(route: ReaderRoute\): number\s*\{\s*return this\.chromePolicy\(route\)\.indexTopSafeInset;/,
    'Index.ets appRouteSafeTop must delegate directly to ReaderRouteChromePolicy indexTopSafeInset',
  );
});

test('Discover native chrome gives its title and refresh action one owner each', () => {
  const shell = readEts('app/navigation/MainTabShell.ets');
  const scaffold = readEts('ui/layout/ReaderPageScaffold.ets');
  const discover = readEts('features/discover/ui/DiscoverPage.ets');
  assert.match(discover, /MainTabShell\(\{[^;]*headerVisible: !this\.nativeChrome\(\)/);
  assert.match(shell, /this\.activeTab === 'discover'\) &&\s*!this\.headerVisible && isReaderNativeChromeStyle/);
  assert.match(shell, /safeArea: nativeEdgeTop \? 'systemVertical' : 'none'/);
  assert.match(scaffold, /if \(this\.headerVisible \|\| this\.headerPresentationOnly\) \{\s*Column\(\) \{\s*ReaderFixedHeaderHost\(/);
  assert.doesNotMatch(discover, /ReaderFixedHeaderHost/);
  assert.match(discover, /private discoverBody\(\) \{\s*ReaderImmersiveTopContent\(\{\s*immersiveEnabled: this\.nativeChrome\(\),[^;]*this\.discoverContent\(\)/);
  assert.match(discover, /List\(\{ space: 0, scroller: this\.discoverScroller \}\) \{\s*if \(this\.nativeChrome\(\)\) \{\s*ListItem\(\) \{\s*ReaderTabLargeTitle\(\{ title: '发现'/);
  assert.match(discover, /overlayContent: \(\): void => \{ this\.nativeRefreshOverlay\(\); \}/);
  assert.match(discover, /private nativeRefreshOverlay\(\) \{\s*if \(this\.nativeChrome\(\) && this\.floatingActionsHost === 'floatingFallback'\) \{[\s\S]*?ReaderFloatingGlassButton\(\{[\s\S]*?identity: 'reader-discover-refresh', label: '刷新', actionEnabled: !this\.presentation\.loading/);
  assert.match(discover, /readerTopFadeProgress\(readerScrollDistanceFromTop\(y, this\.safeTop\(\)\)\)/);
  assert.match(discover, /scrollResetGeneration !== this\.presentation\.scrollResetGeneration[\s\S]*?scrollEdge\(Edge\.Top\);\s*this\.topFadeProgress = 0;/);
  assert.match(discover, /AppTopBar\(\{\s*title: '发现',\s*floating: true,\s*centered: true/);
});

test('native secondary content clears the 44vp painted action bottom by 8vp', () => {
  assert.equal(readerNativeSecondaryContentStartInset(0), 52);
  const safeTop = 136 / 3.5;
  assert.equal(readerNativeSecondaryContentStartInset(safeTop) * 3.5, 318);
});

test('Discover top blur starts when content moves past its inset-adjusted top', () => {
  const safeTop = 30;
  const viewportHeight = 400;
  const progress = (offset: number) => readerTopFadeProgress(readerScrollDistanceFromTop(offset, safeTop));
  assert.equal(readerTopGradientBlurOptions(viewportHeight, safeTop, progress(-safeTop)), undefined);
  assert.equal(readerTopGradientBlurOptions(viewportHeight, safeTop, progress(-safeTop - 12)), undefined);
  assert.deepEqual(readerTopGradientBlurOptions(viewportHeight, safeTop, progress(-safeTop + 22)), {
    radius: 14,
    options: {
      fractionStops: [[1, 0], [0.72, 30 / 400], [0.28, 86 / 400], [0, 114 / 400]],
      direction: 3,
    },
  });
});

test('Bookshelf and Discover share the primary action inset policy', () => {
  const search = readEts('features/search/ui/ReaderLibrarySearchSurface.ets');
  const discover = readEts('features/discover/ui/DiscoverPage.ets');
  const index = readEts('pages/Index.ets');
  assert.match(search, /private floatingActionRightInset\(\): number \{[^}]*readerPrimaryActionRightInset\(readerInteractiveSafeRight\(ReaderWindowCoordinator\.metrics\(\)\)\)/);
  assert.match(discover, /private refreshRightInset\([^)]*\): number \{[^}]*readerPrimaryActionRightInset\(readerInteractiveSafeRight\(ReaderWindowCoordinator\.metrics\(\)\), this\.contentFrame\(\)\.right\)/);
  assert.match(index, /private primaryActionRightInset\(\): number \{[^}]*readerDiscoverPageGeometryInput\([^;]*\.content\.frame\.right[^;]*;\s*return readerPrimaryActionRightInset\(readerInteractiveSafeRight\(metrics\), contentRight\)/);
  assert.match(discover, /private pageGeometry\(\): ReaderPageGeometry \{[^}]*readerDiscoverPageGeometryInput\(/);
});

test('painted primary actions align to the compact 16vp grid and clear wider safe edges', () => {
  for (const [safeRight, paintedInset] of [[0, 16], [12, 16], [16, 16], [31.5, 31.5],
    [-2, 16], [NaN, 16], [Infinity, 16]]) {
    assert.equal(readerPrimaryActionRightInset(safeRight) + READER_FLOATING_ACTION_DISC_MARGIN_VP, paintedInset);
  }
  assert.equal(readerPrimaryActionRightInset(0, 90) + READER_FLOATING_ACTION_DISC_MARGIN_VP, 90);
  assert.equal(readerPrimaryActionRightInset(24, 20) + READER_FLOATING_ACTION_DISC_MARGIN_VP, 24);
});

function rootTitleBarInput(overrides: Partial<ReaderRootTitleBarActionInput> = {}): ReaderRootTitleBarActionInput {
  return {
    route: 'bookshelf',
    bookshelfSearchMode: 'idle',
    preferences: normalizeReaderNavigationPreferences({ override: 'systemNative', renderMode: 'quality' }),
    appScheme: 'day',
    systemScheme: 'day',
    immersiveMaterialAvailable: true,
    foreground: true,
    covered: false,
    modalPresented: false,
    ...overrides,
  };
}

test('root title bar ownership is limited to the native quality same-theme API 26 path', () => {
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput()),
    { action: 'bookshelf', host: 'nativeTitleBar' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ route: 'discover', bookshelfSearchMode: 'results' })),
    { action: 'discover', host: 'nativeTitleBar' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ bookshelfSearchMode: 'input' })),
    { action: 'none', host: 'none' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ bookshelfSearchMode: 'results' })),
    { action: 'none', host: 'none' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ route: 'settings' })),
    { action: 'none', host: 'none' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ route: 'bookshelfMultiSelect' })),
    { action: 'none', host: 'none' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({
    preferences: normalizeReaderNavigationPreferences({ override: 'unset', renderMode: 'quality' }),
  })), { action: 'none', host: 'none' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({
    preferences: normalizeReaderNavigationPreferences({ override: 'systemNative', renderMode: 'performance' }),
  })), { action: 'bookshelf', host: 'floatingFallback' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ systemScheme: 'night' })),
    { action: 'bookshelf', host: 'floatingFallback' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ appScheme: 'night', systemScheme: 'night' })),
    { action: 'bookshelf', host: 'nativeTitleBar' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ appScheme: 'sepia', systemScheme: 'sepia' })),
    { action: 'bookshelf', host: 'floatingFallback' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ immersiveMaterialAvailable: false })),
    { action: 'bookshelf', host: 'floatingFallback' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ foreground: false })),
    { action: 'bookshelf', host: 'floatingFallback' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ covered: true })),
    { action: 'bookshelf', host: 'floatingFallback' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ modalPresented: true })),
    { action: 'bookshelf', host: 'floatingFallback' });

  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput()),
    { action: 'bookshelf', host: 'nativeTitleBar' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ route: 'discover', bookshelfSearchMode: 'results' })),
    { action: 'discover', host: 'nativeTitleBar' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ route: 'search', bookshelfSearchMode: 'idle' })),
    { action: 'none', host: 'none' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({
    route: 'search',
    bookshelfSearchMode: 'idle',
    preferences: normalizeReaderNavigationPreferences({ override: 'systemNative', renderMode: 'performance' }),
  })), { action: 'none', host: 'none' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ route: 'search', bookshelfSearchMode: 'input' })),
    { action: 'none', host: 'none' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ route: 'bookshelf', bookshelfSearchMode: 'input' })),
    { action: 'none', host: 'none' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ route: 'bookshelf', bookshelfSearchMode: 'results' })),
    { action: 'none', host: 'none' });
  assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({
    preferences: normalizeReaderNavigationPreferences({ override: 'unset', renderMode: 'quality' }),
  })), { action: 'none', host: 'none' });
  for (const [override, expectedHost] of [
    [{ preferences: normalizeReaderNavigationPreferences({ override: 'systemNative', renderMode: 'performance' }) }, 'floatingFallback'],
    [{ immersiveMaterialAvailable: false }, 'floatingFallback'],
    [{ systemScheme: 'night' }, 'floatingFallback'],
    [{ appScheme: 'sepia', systemScheme: 'sepia' }, 'floatingFallback'],
    [{ foreground: false }, 'floatingFallback'],
    [{ covered: true }, 'floatingFallback'],
    [{ modalPresented: true }, 'floatingFallback'],
  ] as ReadonlyArray<[Partial<ReaderRootTitleBarActionInput>, ReaderRootTitleBarActionHost]>) {
    assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput(override)),
      { action: 'bookshelf', host: expectedHost });
    assert.deepEqual(resolveReaderRootTitleBarActionOwnership(rootTitleBarInput({ ...override, route: 'discover' })),
      { action: 'discover', host: expectedHost });
  }
  for (const route of ['bookshelf', 'search', 'discover', 'settings', 'bookshelfMultiSelect']) {
    for (const bookshelfSearchMode of ['idle', 'input', 'results']) {
      for (const renderMode of ['quality', 'performance'] as const) {
        for (const immersiveMaterialAvailable of [true, false]) {
          for (const covered of [false, true]) {
            const sample = rootTitleBarInput({
              route,
              bookshelfSearchMode,
              preferences: normalizeReaderNavigationPreferences({ override: 'systemNative', renderMode }),
              immersiveMaterialAvailable,
              covered,
            });
            const ownership = resolveReaderRootTitleBarActionOwnership(sample);
            const expectedNative = ownership.action !== 'none' &&
              renderMode === 'quality' && immersiveMaterialAvailable && !covered;
            assert.equal(ownership.action === 'none', ownership.host === 'none');
            assert.equal(ownership.host === 'nativeTitleBar', expectedNative);
            assert.equal(ownership.host === 'floatingFallback', ownership.action !== 'none' && !expectedNative);
          }
        }
      }
    }
  }
});

test('the HDS capability is gated independently of immersive surface availability', () => {
  let materialCalls = 0;
  const port: HarmonyCapabilityPort = {
    distributionVersion: () => 260000,
    api26: () => true,
    navigation: () => false,
    material: () => { materialCalls += 1; return 'unavailable'; },
    grip: () => false,
    surfaceMaterial: () => true,
  };
  const unsupported = probeHarmonyCapabilities(port);
  assert.equal(unsupported.nativeNavigation, false);
  assert.equal(unsupported.immersiveSurfaceMaterial, true);
  assert.equal(probeHarmonyCapabilities({
    ...port, distributionVersion: () => 60000, navigation: () => true,
  }).nativeNavigation, false);
  assert.equal(materialCalls, 0);
  assert.equal(probeHarmonyCapabilities({
    ...port, navigation: () => true, surfaceMaterial: () => false,
  }).nativeNavigation, true);
  assert.equal(materialCalls, 1);
});

test('the capability-gated root navigation preserves the standard fallback and the shared route stack', () => {
  const index = readEts('pages/Index.ets');
  const routeStack = readEts('app/navigation/ReaderRouteStackSurface.ets');
  const hds = readPrivateMethod(routeStack, 'hdsNavigation');
  const standard = readPrivateMethod(routeStack, 'standardNavigation');
  const rootContent = readPrivateMethod(routeStack, 'rootContent');

  assert.match(index, /useHdsNavigation: readerHarmonyCapabilities\(\)\.nativeNavigation/);
  assert.match(routeStack, /@Prop useHdsNavigation: boolean = false;/);
  assert.match(routeStack, /if \(this\.useHdsNavigation\) \{\s*this\.hdsNavigation\(\);\s*\} else \{\s*this\.standardNavigation\(\);\s*\}/);
  assert.match(routeStack, /private rootTitleBarActive\(\): boolean \{\s*return this\.rootTitleBarActions && \(!this\.hasDestination \|\| this\.rootPushUncovered\(\)\);/);
  assert.match(routeStack, /private rootPushUncovered\(\): boolean \{[\s\S]*?this\.pendingPushLane !== undefined[\s\S]*?this\.paint\.motion === 'push' && this\.paint\.from === ROOT_LANE/);
  assert.match(standard, /\bNavigation\(this\.pathStack\) \{\s*this\.rootContent\(\);\s*\}/);
  assert.match(hds, /\bHdsNavigation\(this\.pathStack\) \{\s*this\.rootContent\(\);\s*\}/);
  for (const navigator of [hds, standard]) {
    assert.match(navigator, /\.mode\(NavigationMode\.Stack\)/);
    assert.match(navigator, /\.hideTitleBar\(!this\.rootTitleBarActive\(\)\)/);
    assert.match(navigator, /\.hideBackButton\(true\)/);
    assert.match(navigator, /\.hideToolBar\(true\)/);
    assert.match(navigator, /\.navDestination\(this\.destination\)/);
    assert.match(navigator, /\.customNavContentTransition\([^;]*this\.nativeTransition\(/);
  }

  assert.match(standard, /\.titleMode\(NavigationTitleMode\.Mini\)\s*\.title\('', \{ barStyle: this\.rootTitleBarActive\(\) \? BarStyle\.SAFE_AREA_PADDING : BarStyle\.STACK,\s*backgroundColor: Color\.Transparent \}\)\s*\.menus\(this\.titleBarMenus\)/);
  assert.match(standard, /\.safeAreaPadding\(\{ top: this\.rootTitleBarActive\(\) \? this\.rootTitleBarSafeTop : 0 \}\)/);
  assert.match(standard, /\.expandSafeArea\(this\.extendsToWindowEdges \? \[SafeAreaType\.SYSTEM, SafeAreaType\.CUTOUT\] : \[\],\s*this\.extendsToWindowEdges \? \[SafeAreaEdge\.TOP, SafeAreaEdge\.BOTTOM\] : \[\]\)/);
  assert.match(standard, /\.ignoreLayoutSafeArea\(\[LayoutSafeAreaType\.SYSTEM\], this\.extendsToWindowEdges \?\s*\(this\.rootTitleBarActive\(\) \? \[LayoutSafeAreaEdge\.BOTTOM\] : \[LayoutSafeAreaEdge\.TOP, LayoutSafeAreaEdge\.BOTTOM\]\) : \[\]\)/);

  assert.match(routeStack, /private paddedTitleBar\(\): boolean \{\s*return !this\.useHdsNavigation && this\.rootTitleBarActive\(\);\s*\}/);
  assert.match(rootContent, /ForEach\(this\.rootTabs\(\)/);
  assert.match(rootContent, /\.ignoreLayoutSafeArea\(\[LayoutSafeAreaType\.SYSTEM\], this\.paddedTitleBar\(\) && this\.extendsToWindowEdges \?\s*\[LayoutSafeAreaEdge\.TOP\] : \[\]\)/);
  assert.match(rootContent, /\.expandSafeArea\(this\.paddedTitleBar\(\) && this\.extendsToWindowEdges \? \[SafeAreaType\.SYSTEM, SafeAreaType\.CUTOUT\] : \[\],\s*this\.paddedTitleBar\(\) && this\.extendsToWindowEdges \? \[SafeAreaEdge\.TOP\] : \[\]\)/);
});

test('the HDS root title bar is clear, full bleed and bound to the shared action builder', () => {
  const routeStack = readEts('app/navigation/ReaderRouteStackSurface.ets');
  const hds = readPrivateMethod(routeStack, 'hdsNavigation');
  const stackBuilder = readPrivateMethod(routeStack, 'hdsTitleBarStack');
  const lazyHdsImports = /import\s+lazy\s*\{([^{}]+)\}\s*from\s+'@kit\.UIDesignKit';/.exec(routeStack)?.[1];
  assert.ok(lazyHdsImports);
  const names = lazyHdsImports.split(',').map(name => name.trim());
  for (const name of ['BlurStrategy', 'DividerShowType', 'HdsNavigation', 'HdsNavigationTitleMode']) {
    assert.ok(names.includes(name), name);
  }
  assert.match(hds, /\.titleMode\(HdsNavigationTitleMode\.MINI\)/);
  assert.match(hds, /avoidLayoutSafeArea: this\.rootTitleBarSafeTop > 0/);
  assert.match(hds, /enableComponentSafeArea: false/);
  assert.match(hds, /\.expandSafeArea\(\[SafeAreaType\.SYSTEM, SafeAreaType\.CUTOUT\], \[SafeAreaEdge\.TOP, SafeAreaEdge\.BOTTOM\]\)/);
  assert.match(hds, /\.ignoreLayoutSafeArea\(\[LayoutSafeAreaType\.SYSTEM\], \[LayoutSafeAreaEdge\.TOP, LayoutSafeAreaEdge\.BOTTOM\]\)/);
  assert.doesNotMatch(hds, /\.safeAreaPadding\(/);
  assert.match(hds, /stackBuilder: \(\): void => this\.hdsTitleBarStack\(\)/);
  assert.match(stackBuilder, /this\.titleBarMenus\(\);/);
  assert.match(hds, /divider: \{ showType: DividerShowType\.OFF \}/);
  assert.match(hds, /blurStrategy: BlurStrategy\.DISABLE/);
  assert.match(hds, /scrollEffectOpts: \{ enableScrollEffect: false \}/);
  assert.match(hds, /originalStyle: \{ backgroundStyle: \{ backgroundColor: Color\.Transparent \} \}/);
  assert.doesNotMatch(hds, /\b(?:IMMERSIVE_GRADIENT_BLUR|linearGradientBlur|backdropBlur|backgroundBlurStyle)\b/);
});

test('root title bar host scopes the same floating buttons and hides duplicate content actions', () => {
  const index = readEts('pages/Index.ets');
  const primary = readEts('pages/AppPrimaryRouteSurface.ets');
  const search = readEts('features/search/ui/ReaderLibrarySearchSurface.ets');
  const discover = readEts('features/discover/ui/DiscoverPage.ets');

  assert.match(index, /rootTitleBarActions: this\.rootTitleBarActionKind\(\) !== 'none'/);
  assert.match(index, /rootTitleBarSafeTop: this\.appContentTopInset\(\)/);
  assert.match(index, /titleBarMenus: \(\): void => \{ this\.rootTitleBarMenus\(\); \}/);
  assert.match(index, /private rootTitleBarOwnership\(\): ReaderRootTitleBarActionOwnership \{\s*const capabilities = readerHarmonyCapabilities\(\);\s*return resolveReaderRootTitleBarActionOwnership\(\{\s*route: this\.rootTitleBarRoute\(\)/);
  assert.match(index, /private bookshelfFloatingActionsHost\(\): ReaderRootTitleBarActionHost \{\s*const ownership = this\.rootTitleBarOwnership\(\);\s*return ownership\.action === 'bookshelf' \? ownership\.host : 'none';\s*\}/);
  assert.match(index, /private discoverFloatingActionsHost\(\): ReaderRootTitleBarActionHost \{\s*const ownership = this\.rootTitleBarOwnership\(\);\s*return ownership\.action === 'discover' \? ownership\.host : 'none';\s*\}/);
  assert.match(index, /private rootTitleBarMenus\(\) \{\s*if \(this\.rootTitleBarActionKind\(\) === 'bookshelf'\) \{[\s\S]*?ReaderFloatingGlassButton\(\{\s*symbol: readerUiSymbol\('search'\),\s*identity: 'reader-bookshelf-search-entry', label: '搜索书籍'/);
  assert.match(index, /symbol: readerMoreSymbol\(true\),\s*presentation: readerMorePresentation\(true\),\s*identity: this\.rootTitleBarMoreIdentity\(\), label: '更多操作'/);
  assert.match(index, /symbol: readerUiSymbol\('refresh'\),\s*identity: 'reader-discover-refresh', label: '刷新'/);
  assert.match(index, /floatingActionsHost: this\.bookshelfFloatingActionsHost\(\)/);
  assert.match(index, /floatingActionsHost: this\.discoverFloatingActionsHost\(\)/);
  assert.match(primary, /idleActionsInteractive: \$\$\.scope\.foreground && !\$\$\.scope\.covered && \$\$\.actions\.bookshelfAcceptsInput/);

  const nativeIdleBranch = search.match(
    /if \(this\.nativeChrome\(\) && this\.mode === 'idle'\) \{([\s\S]*?)\} else \{/,
  )?.[1] ?? '';
  assert.match(nativeIdleBranch, /if \(this\.floatingActionsHost === 'floatingFallback'\) \{\s*this\.floatingIdleActions\(\);\s*\}/);
  assert.doesNotMatch(nativeIdleBranch, /ReaderFixedHeaderHost/);
  assert.match(discover, /if \(this\.nativeChrome\(\) && this\.floatingActionsHost === 'floatingFallback'\) \{/);
  assert.match(search, /private classicLibraryBar\(\) \{[\s\S]*?this\.libraryMoreAction\(\)/);
  assert.match(search, /private libraryMoreAction\(\) \{[\s\S]*?readerMoreSymbol\(isReaderNativeChromeStyle\(this\.appearance\)\)/);
  assert.match(search, /private scopeChanged\(\): void \{[\s\S]*?if \(this\.mode === 'idle'\) return;[\s\S]*?setTimeout\(/);
  assert.match(search, /private surfaceTransition\(submit: boolean, dropdown: boolean\): TransitionEffect \{[\s\S]*?readerMotionAnimateParam\('search\.surface\.back', this\.reduceMotion\)/);
  assert.match(search, /this\.results\(\);[\s\S]*?\.transition\(this\.surfaceTransition\(true, false\)\)/);
  assert.match(search, /!this\.nativeChrome\(\)[\s\S]*?\.transition\(this\.surfaceTransition\(false, false\)\)[\s\S]*?\.transition\(this\.surfaceTransition\(false, true\)\)/);
});

test('manga catalog is a sibling of the viewport and does not block child hit-testing', () => {
  const surface = readEts('features/manga/ui/MangaReadingSurface.ets');
  assert.doesNotMatch(surface, /hitTestBehavior\([^)]*HitTestMode\.Block/);
  const build = surface.slice(surface.indexOf('  build() {'));
  assert.match(build, /Stack\(\{ alignContent: Alignment.Top \}\)/);
  assert.match(build, /this\.viewport\(/);
  assert.match(build, /if \(this\.directory\)\s*(?:\{\s*)?this\.catalog\(\)/);
});

test('book cover surfaces express logical dimensions in vp in Image.sourceSize', () => {
  for (const rel of [
    'features/bookshelf/ui/BookshelfScene.ets',
  ]) {
    const content = readEts(rel);
    const matches = content.match(/\.sourceSize\(\{[\s\S]*?\}\)/g) ?? [];
    assert.ok(matches.length > 0, `${rel} should declare Image.sourceSize`);
    for (const block of matches) {
      assert.doesNotMatch(block, /vp2px\(/, `${rel} Image.sourceSize must use vp logical dimensions, not vp2px(): ${block}`);
      assert.match(block, /width:\s*Math\.max\(1, Math\.round\(this\.coverWidth\)\)/, `${rel} Image.sourceSize must use vp cover width: ${block}`);
      assert.match(block, /height:\s*Math\.max\(1, Math\.round\(this\.coverHeight\)\)/, `${rel} Image.sourceSize must use vp cover height: ${block}`);
    }
  }
});

test('full-screen modal scrims acquire and release app overlay chrome leases', () => {
  for (const rel of [
    'ui/surfaces/ReaderBottomSheet.ets',
    'ui/surfaces/ReaderDialogHost.ets',
  ]) {
    const content = readEts(rel);
    assert.match(
      content,
      /acquireAppOverlayChrome\s*\(/,
      `${rel} must acquire overlay chrome via acquireAppOverlayChrome`,
    );
    assert.match(
      content,
      /\.release\(/,
      `${rel} must release overlay chrome via lease handle .release()`,
    );
  }
  for (const rel of [
    'app/composition/JsonImportDialog.ets',
    'features/bookshelf/ui/BookshelfDialogs.ets',
    'features/source/ui/SourceJourneySurface.ets',
    'features/bookshelf/ui/LocalRecoveryPanel.ets',
    'features/reading/ui/ReaderControlTtsContent.ets',
  ]) {
    const content = readEts(rel);
    assert.match(content, /ReaderDialogHost\s*\(/, `${rel} must delegate scrim and overlay chrome to ReaderDialogHost`);
    assert.match(content, /\boverlayChromeToken\s*:/, `${rel} must configure overlayChromeToken on ReaderDialogHost`);
  }
});

test('modal scrims preserve standard tint and explicit transparency without backdrop blur', () => {
  const preferences = { override: 'systemNative', renderMode: 'quality' } as const;
  assert.deepEqual(resolveReaderModalScrimSpec(preferences, 'day', '#5C151715', false, false),
    { scrimColor: '#5C151715', radiusVp: 0, blurred: false });
  assert.deepEqual(resolveReaderModalScrimSpec(preferences, 'day', '#5C151715'),
    { scrimColor: '#3D151715', radiusVp: 0, blurred: false });
  for (const transparent of ['#00000000', '#00FF0000', 'transparent']) {
    assert.deepEqual(resolveReaderModalScrimSpec(preferences, 'night', transparent, false, true, true),
      { scrimColor: transparent, radiusVp: 0, blurred: false });
  }
});

test('all ReaderStandardPage hosts map to routes covered by ReaderRouteChromePolicy', () => {
  const policySource = readEts('app/navigation/ReaderRouteChromePolicy.ts');
  const routeByStandardPageFile = new Map<string, string>([
    ['features/bookshelf/ui/BookshelfSecondary.ets', 'bookshelfSettings'],
    ['features/downloads/ui/SharedDownloadScene.ets', 'downloads'],
    ['features/settings/ui/RulesManagementPage.ets', 'rulesManagement'],
    ['features/sync/ui/SyncSurface.ets', 'sync'],
    ['features/sync/ui/ReaderWebDavConfigPage.ets', 'settings'],
    ['features/settings/ui/SettingsPage.ets', 'settings'],
  ]);

  const secondary = readEts('features/bookshelf/ui/BookshelfSecondary.ets');
  assert.match(secondary, /export struct BookshelfManagementSurface[\s\S]*?ReaderStandardPage\s*\(/);
  assert.match(policySource, /'bookshelfManagement'/);

  for (const [rel, route] of routeByStandardPageFile.entries()) {
    const content = readEts(rel);
    assert.match(content, /ReaderStandardPage\s*\(/, `${rel} should host ReaderStandardPage`);
    assert.match(
      policySource,
      new RegExp(`'${route}'`),
      `Route '${route}' hosted by ${rel} must be explicitly routed in ReaderRouteChromePolicy.ts`,
    );
  }
});

function collectEtsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectEtsFiles(full));
    } else if (entry.name.endsWith('.ets')) {
      results.push(full);
    }
  }
  return results;
}

function findMatchingBraceEnd(source: string, openBraceIndex: number): number {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  for (let i = openBraceIndex; i < source.length; i += 1) {
    const ch = source[i];
    const prev = i > 0 ? source[i - 1] : '';
    if (inSingle) {
      if (ch === '\'' && prev !== '\\') inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"' && prev !== '\\') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === '`' && prev !== '\\') inTemplate = false;
      continue;
    }
    if (ch === '\'') {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

test('ReaderStandardPage receives headerTopSafeInset from Index chromePolicy instead of re-reading window metrics', () => {
  const standardPage = readEts('ui/layout/ReaderStandardPage.ets');
  assert.equal(
    standardPage.includes('readerStableContentSafeTop'),
    false,
    'ReaderStandardPage.ets must not read readerStableContentSafeTop directly',
  );
  assert.match(
    standardPage,
    /@Prop(?:\s+@Watch\([^)]*\))?\s+headerTopSafeInset\s*:\s*number\b/,
    'ReaderStandardPage.ets must declare @Prop headerTopSafeInset: number',
  );

  const indexSource = readEts('pages/Index.ets');
  assert.match(indexSource,
    /AppSecondaryRouteStack\(\{[^;]*?headerTopSafeInset:\s*this\.chromePolicy\(route,\s*embeddedWide\)\.headerTopSafeInset\b/,
    'Index must forward its route safe-top policy directly without inverse flipping');

  let standardPageCallCount = 0;
  for (const file of collectEtsFiles(ETS_ROOT)) {
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    if (rel === 'ui/layout/ReaderStandardPage.ets') continue;
    const source = fs.readFileSync(file, 'utf8');
    const pattern = /\bReaderStandardPage\s*\(\s*\{/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source)) !== null) {
      standardPageCallCount += 1;
      const openBrace = source.indexOf('{', match.index);
      const closeBrace = findMatchingBraceEnd(source, openBrace);
      assert.ok(closeBrace > openBrace, `${rel} has unclosed ReaderStandardPage({ ... }) call`);
      const callBody = source.slice(openBrace, closeBrace + 1);
      assert.match(
        callBody,
        /\bheaderTopSafeInset\s*:/,
        `${rel} ReaderStandardPage({ ... }) call site #${standardPageCallCount} must explicitly pass headerTopSafeInset`,
      );
    }
  }
  assert.ok(standardPageCallCount > 0, 'Expected ReaderStandardPage calls in production ETS');
});

test('PageBackBar callers never pass topSafeInset or scrolled, and Source/Download pages consume Index headerTopSafeInset', () => {
  let pageBackBarCallCount = 0;
  for (const file of collectEtsFiles(ETS_ROOT)) {
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    if (rel === 'ui/chrome/PageBackBar.ets') continue;
    const source = fs.readFileSync(file, 'utf8');
    const pattern = /\bPageBackBar\s*\(\s*\{/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source)) !== null) {
      pageBackBarCallCount += 1;
      const openBrace = source.indexOf('{', match.index);
      const closeBrace = findMatchingBraceEnd(source, openBrace);
      assert.ok(closeBrace > openBrace, `${rel} has unclosed PageBackBar({ ... }) call`);
      const callBody = source.slice(openBrace, closeBrace + 1);
      assert.equal(
        /\btopSafeInset\s*:/.test(callBody),
        false,
        `${rel} PageBackBar({ ... }) call site #${pageBackBarCallCount} must not pass topSafeInset (owned by ReaderFixedHeaderHost)`,
      );
      assert.equal(
        /\bscrolled\s*:/.test(callBody),
        false,
        `${rel} PageBackBar({ ... }) call site #${pageBackBarCallCount} must not pass scrolled (owned by ReaderFixedHeaderHost)`,
      );
    }
  }
  assert.ok(pageBackBarCallCount > 0, 'Expected PageBackBar call sites in ets');

  for (const rel of [
    'features/source/ui/SourceJourneySurface.ets',
    'features/downloads/ui/SharedDownloadScene.ets',
  ]) {
    const content = readEts(rel);
    assert.equal(
      content.includes('readerStableContentSafeTop'),
      false,
      `${rel} must consume Index headerTopSafeInset instead of calling readerStableContentSafeTop`,
    );
    assert.match(
      content,
      /@Prop(?:\s+@Watch\([^)]*\))?\s+headerTopSafeInset\s*:\s*number\b/,
      `${rel} must declare @Prop headerTopSafeInset: number`,
    );
  }
});

test('Batch A: fallback systemMaterial clear, clip/shadow split, and Rules header slot balance', () => {
  const material = readEts('ui/surfaces/ReaderSurfaceMaterial.ets');
  assert.match(
    material,
    /instance\.systemMaterial\(uiMaterial\.Material\.empty\)/,
    'applyReaderImmersiveMaterial must clear retained systemMaterial on non-native fallback',
  );

  for (const rel of [
    'ui/controls/ReaderSelectPanel.ets',
    'ui/surfaces/ReaderPanelFrame.ets',
    'ui/surfaces/ReaderBoundedSurface.ets',
    'ui/chrome/ReaderReadingTopBar.ets',
    'ui/chrome/PageBackBar.ets',
    'ui/patterns/ReaderBottomTabBar.ets',
  ]) {
    const lines = readEts(rel).split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (!/\.clip\(true\)/.test(lines[i])) continue;
      const chainLines: string[] = [lines[i]];
      for (let j = i - 1; j >= Math.max(0, i - 10); j -= 1) {
        if (/[;}]\s*$/.test(lines[j]) && !/\.clip\(/.test(lines[j])) break;
        chainLines.unshift(lines[j]);
        if (/^\s*\}\./.test(lines[j])) break;
      }
      if (!/;\s*$/.test(lines[i])) {
        for (let j = i + 1; j < Math.min(lines.length, i + 10); j += 1) {
          chainLines.push(lines[j]);
          if (/;\s*$/.test(lines[j])) break;
        }
      }
      assert.equal(
        /\.shadow\(/.test(chainLines.join('\n')),
        false,
        `${rel}:${i + 1} must not combine .clip(true) and .shadow(...) on the same node`,
      );
    }
  }

  const pageBackBar = readEts('ui/chrome/PageBackBar.ets');
  assert.match(
    pageBackBar,
    /Blank\(\)\.width\(this\.variant === 'download' \? DOWNLOAD_HEADER_SLOT_WIDTH : this\.resolvedSlotWidth\(\)\)/,
    'PageBackBar must use resolvedSlotWidth() for centered spacer when showBack is false',
  );

  const rulesPage = readEts('features/settings/ui/RulesManagementPage.ets');
  assert.match(
    rulesPage,
    /trailingWidthVp:\s*56\b/,
    'RulesManagementPage must match its 56vp trailing minWidth with trailingWidthVp: 56',
  );
});

test('Batch B: UI Text lineHeight uses explicit units (fp/vp) and Text.maxLines pairs with textOverflow', () => {
  const bareLineHeightAllowlist = new Set([
    'features/reading/ui/ReadingSurface.ets:readerAppearanceLineHeight(this.appearance)',
    'features/reading/ui/ReaderFacingChapter.ets:readerAppearanceLineHeight(this.appearance)',
    'features/reading/ui/ReaderNativeTextMeasurement.ets:style.lineHeight',
  ]);
  const nonTextMaxLinesFiles = new Set([
    'ui/controls/ReaderFormField.ets',
    'ui/controls/ReaderSearchField.ets',
  ]);

  for (const file of collectEtsFiles(ETS_ROOT)) {
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    const top = rel.split('/')[0];
    const source = fs.readFileSync(file, 'utf8');

    if (top === 'ui' || top === 'app' || top === 'features') {
      let i = 0;
      while (i < source.length) {
        const idx = source.indexOf('.lineHeight(', i);
        if (idx < 0) break;
        const argStart = idx + '.lineHeight('.length;
        let depth = 1;
        let j = argStart;
        let inStr: string | null = null;
        while (j < source.length && depth > 0) {
          const ch = source[j];
          const prev = j > 0 ? source[j - 1] : '';
          if (inStr) {
            if (ch === inStr && prev !== '\\') inStr = null;
          } else {
            if (ch === '\'' || ch === '"' || ch === '`') inStr = ch;
            else if (ch === '(') depth += 1;
            else if (ch === ')') depth -= 1;
          }
          if (depth > 0) j += 1;
        }
        assert.equal(depth, 0, `${rel} has unclosed .lineHeight(...)`);
        const arg = source.slice(argStart, j).trim().replace(/\s+/g, ' ');
        i = j + 1;
        if (bareLineHeightAllowlist.has(`${rel}:${arg}`)) continue;
        if (/\breaderLineHeightFp\s*\(/.test(arg) || /fp['"`]$/.test(arg) || /`[^`]*fp`/.test(arg) ||
          /vp['"`]$/.test(arg) || /`[^`]*vp`/.test(arg) || /px['"`]$/.test(arg) || /undefined$/.test(arg) ||
          /\?\s*['"`][^'"`]*fp['"`]\s*:\s*undefined$/.test(arg) || /\?\s*`[^`]*fp`\s*:\s*undefined$/.test(arg)) {
          continue;
        }
        assert.fail(`${rel} has bare numeric .lineHeight(${arg}); use readerLineHeightFp(...) or explicit fp/vp unit`);
      }
    }

    if (!nonTextMaxLinesFiles.has(rel)) {
      const lines = source.split('\n');
      for (let li = 0; li < lines.length; li += 1) {
        if (!/\.maxLines\(/.test(lines[li])) continue;
        const win = lines.slice(Math.max(0, li - 3), Math.min(lines.length, li + 7)).join('\n');
        assert.match(
          win,
          /\.textOverflow\(/,
          `${rel}:${li + 1} sets .maxLines(...) without .textOverflow(...)`,
        );
      }
    }
  }
});

test('Batch C: structural ArkTS hygiene, dead backdrop removal, and remaining Safe-Top threading', () => {
  const controlPanel = readEts('features/reading/ui/ReaderControlPanelHost.ets') +
    '\n' + readEts('features/reading/ui/ReaderControlPanelSurface.ets');
  assert.equal(/\bpanelFrame!/.test(controlPanel), false, 'ReaderControlPanel must not use definite assignment assertion !');

  const controlDirectoryHost = readEts('features/reading/ui/ReaderControlDirectoryHost.ets');
  assert.equal(/\bowner!:|\bonIntent!:/.test(controlDirectoryHost), false,
    'ReaderControlDirectoryHost must not use definite assignment assertion !');
  assert.match(controlDirectoryHost, /@Prop\s+@Watch\('onFrameSyncChanged'\)\s+frameSync\s*:\s*number/);

  const readingSurfaceHost = readEts('features/reading/ui/ReaderReadingSurfaceHost.ets');
  assert.match(readingSurfaceHost, /this\.actors!\.controlDirectory\.syncPanelFrame\(/);
  assert.match(readingSurfaceHost, /\bframeSync\s*:\s*this\.syncControlFrame\(/);

  const removalHost = readEts('features/bookshelf/ui/BookshelfDialogs.ets').split('export struct BookshelfGroupDialog')[0];
  assert.equal(/\bbackdropTicket\b|\bbackdropEffect\b/.test(removalHost), false,
    'BookRemovalDialogHost must not mount dead transparent backdrop animation state');
  assert.match(removalHost, /ReaderDialogHost\(\{[^;]*overlayChromeOwner: 'book-removal'/);

  const indexSource = readEts('pages/Index.ets');
  assert.match(indexSource, /AppPrimaryRouteSurface\(\{[\s\S]*?headerTopSafeInset:\s*this\.chromePolicy\(route\)\.headerTopSafeInset/);

  const primarySurface = readEts('pages/AppPrimaryRouteSurface.ets');
  assert.match(primarySurface, /ReaderLibrarySearchSurface\(\{[\s\S]*?headerTopSafeInset:\s*(?:\$\$|input)\.headerTopSafeInset/);
  assert.match(primarySurface, /BookshelfDetailScene\(\{[\s\S]*?headerTopSafeInset:\s*\$\$\.headerTopSafeInset/);
  assert.match(primarySurface, /DetailDirectoryScene\(\{[\s\S]*?headerTopSafeInset:\s*\$\$\.headerTopSafeInset/);

  for (const rel of [
    'features/search/ui/ReaderLibrarySearchSurface.ets',
    'features/reading/ui/LocalBookDetail.ets',
    'features/reading/ui/ReaderFullDirectory.ets',
    'features/reading/ui/BookDirectoryPage.ets',
  ]) {
    const content = readEts(rel);
    assert.match(
      content,
      /@Prop(?:\s+@Watch\([^)]*\))?\s+headerTopSafeInset\s*:\s*number\b/,
      `${rel} must declare @Prop headerTopSafeInset: number`,
    );
  }
});

test('UI foundation hygiene: no inverted feature visual imports, retired hex colors, or charCodeAt width math', () => {
  const surfaceSpecs = readEts('ui/surfaces/ReaderSurfaceSpecs.ets');
  for (const forbidden of [
    'ReaderSourceChromeVisual',
    'SourceSwitchVisual',
    'MangaDirectoryVisual',
    'SharedDownloadVisualSpec',
  ]) {
    assert.equal(
      surfaceSpecs.includes(forbidden),
      false,
      `ui/surfaces/ReaderSurfaceSpecs.ets must not depend on feature-domain visual spec ${forbidden}`,
    );
  }


  const retiredControlPanelHex = ['#FF222824', '#FFF7F4EE', '#2EFFFFFF', '#E6FFFFFF', '#24FFFFFF', '#161E2421'] as const;
  for (const [rel, retiredHex] of [
    ['features/reading/ui/ReaderControlPanelHost.ets', retiredControlPanelHex],
    ['features/reading/ui/ReaderControlPanelSurface.ets', retiredControlPanelHex],
    ['features/source/ui/SourceJourneySurface.ets', ['#3FA374', '#247551', '#98BA52', '#7C9C35', '#E0655B', '#C24136', '#E09F46', '#C97A22']],
  ] as const) {
    const src = readEts(rel);
    for (const hex of retiredHex) {
      assert.equal(src.includes(hex), false, `${rel} must use ReaderThemeRegistry token instead of hardcoded ${hex}`);
    }
  }

  const multiSelect = readEts('features/bookshelf/ui/BookshelfSecondary.ets').split('export struct BookshelfManagementSurface')[0];
  assert.equal(multiSelect.includes('TOK_DOWNLOAD_DANGER'), false, 'BookshelfMultiSelectPage must use app.action.destructive instead of TOK_DOWNLOAD_DANGER');
  assert.equal(/\.length\s*\)/.test(multiSelect) && /移除书架/.test(multiSelect) && /fontSizeFp\s*\*\s*this\.fontScale\(\)\s*\*\s*'移除书架'\.length/.test(multiSelect),
    false, 'BookshelfMultiSelectPage must not compute button width by multiplying string length');
  assert.match(multiSelect, /footerMode\s*:\s*'floatingActionBar'/,
    'BookshelfMultiSelectPage must delegate bottom action dock styling to ReaderFooterHost via floatingActionBar');

  const downloads = readEts('features/downloads/ui/SharedDownloadScene.ets');
  assert.match(downloads, /\bReaderBottomSheet\s*\(/, 'Downloads must use shared phone-sheet chrome');
  assert.doesNotMatch(downloads, /\b(?:sharedDownloadTextUnits|charCodeAt)\s*\(/);

  const ttsOverlay = readEts('features/reading/ui/ReaderControlTtsContent.ets');
  assert.match(ttsOverlay, /ReaderDialogHost\(\{[\s\S]*?overlayChromeToken: this\.focusPrefix/,
    'TTS configuration must use shared modal and overlay chrome');
  const dialog = readEts('ui/surfaces/ReaderDialogHost.ets');
  assert.match(dialog, /\.expandSafeArea\(\[SafeAreaType\.SYSTEM, SafeAreaType\.CUTOUT\]/,
    'Shared dialog scrim must expand across system and cutout safe areas');
});

test('shared action menus render semantic symbols and source management delegates check dialog and input chrome', () => {
  const menu = readEts('ui/surfaces/ReaderActionMenuSurface.ets');
  assert.doesNotMatch(menu, /\.fillColor\(/);
  assert.match(menu, /ReaderSymbolIcon\(\{/);
  assert.equal(menu.includes('readerSvgTint('), false);
  const source = readEts('features/source/ui/SourceJourneySurface.ets');
  const secondaryRoutes = readEts('pages/AppSecondaryRouteStack.ets');
  assert.match(secondaryRoutes, /SourceJourneySurface\(\{[^;]*?headerTopSafeInset:\s*input\.headerTopSafeInset/);
  assert.match(source, /SourceJourneyPageChrome\(\{[^;]*?secondaryChrome:\s*this\.secondaryChrome/);
  assert.match(readEts('features/source/ui/SourceJourneyPageChrome.ets'), /PageBackBar\(\{/);
  assert.match(source, /SourceCheckSheet\(\{/);
  const checkSheet = readEts('features/source/ui/SourceCheckSheet.ets');
  assert.match(checkSheet, /ReaderBottomSheet\(\{[^;]*specId:\s*'source-v9-check'[^;]*nativeId:\s*'reader-source-v9-check-sheet'/);
  assert.doesNotMatch(checkSheet, /\.fillColor\(|charCodeAt\(|readerSvgTint\(/);
  assert.match(source, /ReaderInlineSelect\(\{/);
  assert.doesNotMatch(source, /\.fillColor\(|charCodeAt\(/);
});

test('settings home chooses its scrolling or fixed title and delegates the restore policy', () => {
  const settings = readEts('features/settings/ui/SettingsPage.ets');
  assert.match(settings, /immersiveTitle: route === 'settings-home' \? this\.title\(route\) : ''/);
  assert.match(settings, /if \(route === 'settings-home' && !this\.embeddedWide\) \{\s*AppTopBar\([\s\S]*?\} else \{\s*PageBackBar\(/);
  assert.match(settings, /this\.onHomeScrollDeparture\(\{ offsetY: y, nativeTitle: this\.nativeHomeTitle\(\) \}\)/);
  assert.match(settings, /initialScrollY: route === 'settings-home' \? readerHomeScrollRestore\(this\.homeScroll, this\.nativeHomeTitle\(\)\) : 0/);
  assert.match(settings, /contentEndInset: this\.homeContentEndInset\(route\)/);

  const standard = readEts('ui/layout/ReaderStandardPage.ets');
  assert.match(standard, /return this\.nativeChrome\(\) && !this\.embeddedWide;/);
  assert.match(standard, /return this\.immersiveTitle\.length > 0 && this\.edgeToEdgeNativeTop\(\);/);
  assert.match(standard, /headerVisible: !this\.usesImmersiveTop\(\)/);
  const scaffold = readEts('ui/layout/ReaderPageScaffold.ets');
  assert.match(scaffold, /if \(this\.headerVisible \|\| this\.headerPresentationOnly\) \{\s*Column\(\) \{\s*ReaderFixedHeaderHost\(/);
  assert.match(standard, /if \(this\.usesImmersiveTop\(\)\) \{\s*input\.contentGap = this\.resolvedHeaderTopSafeInset\(\);\s*\} else \{\s*applyReaderPageChromeHeader\(/);
  assert.match(standard,
    /if \(this\.secondaryChrome !== undefined \|\| \(this\.scrollOwner !== 'native-list' && this\.immersiveTitle\.length > 0\)\) \{\s*ReaderImmersiveTopContent\(\{ immersiveEnabled: this\.usesImmersiveTop\(\) \|\| this\.nativeSecondary\(\),[^;]*?effects: isReaderRealtimeBlurEnabled\(this\.navigationPreferences\)/);
  assert.match(standard, /private pageContent\(\) \{\s*Column\(\) \{\s*if \(this\.usesImmersiveTop\(\)\) \{\s*ReaderTabLargeTitle\([\s\S]*?\}\s*Column\(\{ space: readerStandardPageSpec\(this\.variant\)\.space \}\) \{\s*this\.content\(\);/);
  assert.match(standard, /onScrollOffsetChange: \(offset: number\): void => this\.updateTopFade\(offset\)/);
  assert.match(standard, /private updateTopFade\(offset: number\): void \{\s*if \(this\.secondaryChrome !== undefined\) this\.onSecondaryScroll\(offset\);\s*if \(this\.secondaryChrome === undefined && !this\.usesImmersiveTop\(\)\) return;\s*const next = readerTopFadeProgress\(offset\);/);
  assert.match(standard, /resolveReaderStandardScrollAnchor\(/);
  assert.equal(/immersiveTop\s*!==\s*this\.lastImmersiveTop[\s\S]{0,120}scrollEdge\s*\(\s*Edge\.Top\s*\)/.test(standard), false,
    'ReaderStandardPage must preserve scroll anchor instead of forcing scrollEdge(Edge.Top) on immersiveTop toggle');
  const scroll = readEts('ui/layout/ReaderPageScrollHost.ets');
  assert.match(scroll, /onDidScroll\([\s\S]*?readReaderScrollerOffsetY\(this\.scroller\);\s*if \(offset !== undefined\) this\.onScrollOffsetChange\?\.\(offset\);/);
});
