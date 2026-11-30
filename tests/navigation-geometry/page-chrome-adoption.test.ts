import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ETS_ROOT = fileURLToPath(new URL('../../entry/src/main/ets', import.meta.url));

function readEts(relPath: string): string {
  return fs.readFileSync(path.join(ETS_ROOT, relPath), 'utf8');
}

test('feature shells and secondary pages adopt ReaderPageChromeFrame instead of ad-hoc chrome offsets', () => {
  for (const rel of [
    'features/shell/MainTabShell.ets',
    'features/source/ui/SourceManagementPage.ets',
    'features/source/ui/SourceV9GroupsPage.ets',
    'features/source/ui/SourceV9TransferPage.ets',
    'features/downloads/ui/SharedDownloadPage.ets',
    'features/reading/ui/ReaderFullDirectory.ets',
    'features/reading/ui/BookDirectoryPage.ets',
    'features/bookshelf/ui/BookshelfMultiSelectPage.ets',
  ]) {
    const content = readEts(rel);
    assert.match(
      content,
      /ReaderPageChromeFrame/,
      `${rel} must adopt ReaderPageChromeFrame helpers`,
    );
  }

  const indexSource = readEts('pages/Index.ets');
  assert.match(indexSource, /resolveReaderRouteChromePolicy\b/);
  assert.match(
    indexSource,
    /private appRouteSafeTop\(route: ReaderRoute\): number\s*\{\s*return this\.chromePolicy\(route\)\.indexTopSafeInset;/,
    'Index.ets appRouteSafeTop must delegate directly to ReaderRouteChromePolicy indexTopSafeInset',
  );
});

test('manga wide panels and toggles do not block child hit-testing with HitTestMode.Block', () => {
  const chrome = readEts('features/manga/ui/MangaReaderChrome.ets');
  const drawer = readEts('features/manga/ui/MangaDirectoryDrawer.ets');
  assert.equal(
    /hitTestBehavior\([^)]*HitTestMode\.Block/.test(chrome),
    false,
    'MangaReaderChrome.ets must not swallow panel/row clicks with HitTestMode.Block',
  );
  assert.equal(
    /hitTestBehavior\([^)]*HitTestMode\.Block/.test(drawer),
    false,
    'MangaDirectoryDrawer.ets must not swallow directory clicks with HitTestMode.Block',
  );

  const surface = readEts('features/manga/ui/MangaReadingSurface.ets');
  const rowIndex = surface.indexOf('Row() {');
  const overlayIndex = surface.indexOf('MangaPanelOverlay(');
  assert.ok(rowIndex >= 0 && overlayIndex > rowIndex);
  const sliceBetween = surface.slice(rowIndex, overlayIndex);
  assert.match(
    sliceBetween,
    /\.onAreaChange\(/,
    'MangaPanelOverlay must be hoisted outside Row() in MangaReadingSurface.ets so scrim covers tablet sidebar',
  );
});

test('book cover surfaces convert logical dimensions to physical pixels via vp2px in Image.sourceSize', () => {
  for (const rel of [
    'features/reading/ui/LocalBookDetail.ets',
    'features/bookshelf/ui/BookshelfContinueCard.ets',
    'features/bookshelf/ui/BookshelfPage.ets',
    'features/downloads/ui/SharedDownloadBookCover.ets',
  ]) {
    const content = readEts(rel);
    const matches = content.match(/\.sourceSize\(\{[\s\S]*?\}\)/g) ?? [];
    assert.ok(matches.length > 0, `${rel} should declare Image.sourceSize`);
    for (const block of matches) {
      assert.match(block, /vp2px\(/, `${rel} Image.sourceSize must convert vp to physical pixels via vp2px(): ${block}`);
    }
  }
});

test('full-screen modal scrims acquire and release app overlay chrome leases', () => {
  for (const rel of [
    'ui/surfaces/ReaderBottomSheet.ets',
    'app/composition/JsonImportDialog.ets',
    'features/bookshelf/ui/BookshelfGroupDialog.ets',
    'features/bookshelf/ui/LocalImportDialog.ets',
    'features/bookshelf/ui/LocalRecoveryPanel.ets',
    'features/settings/ui/SettingsPage.ets',
    'features/settings/ui/RulesManagementPage.ets',
    'features/source/ui/SourceJourneySurface.ets',
    'features/source/ui/SourceV9TransferPage.ets',
    'features/source/ui/SourceV9CheckDialog.ets',
    'features/source/ui/SourceV9GroupsPage.ets',
    'features/bookshelf/ui/BookshelfPage.ets',
    'features/bookshelf/ui/BookshelfShell.ets',
    'features/search/ui/SearchPage.ets',
    'features/search/ui/ReaderLibrarySearchSurface.ets',
    'features/downloads/ui/SharedDownloadSheets.ets',
    'features/reading/ui/ReaderTtsConfigOverlay.ets',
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
});

test('ReaderSurfaceMaterial wires real scrim backdropBlur policy without dead helper duplicate', () => {
  const materialSource = readEts('ui/surfaces/ReaderSurfaceMaterial.ets');
  assert.match(materialSource, /\.backdropBlur\s*\(/);
  assert.equal(/\breaderSheetBackdropBlur\b/.test(materialSource), false);
});

test('all ReaderStandardPage hosts map to routes covered by ReaderRouteChromePolicy', () => {
  const policySource = readEts('app/navigation/ReaderRouteChromePolicy.ts');
  const routeByStandardPageFile = new Map<string, string>([
    ['features/bookshelf/ui/BookshelfSettingsPage.ets', 'bookshelfSettings'],
    ['features/bookshelf/ui/BookshelfManagementPage.ets', 'bookshelfManagement'],
    ['features/settings/ui/RulesManagementPage.ets', 'rulesManagement'],
    ['features/source/ui/SourceToolsPage.ets', 'sourceTools'],
    ['features/sync/ui/SyncPage.ets', 'sync'],
    ['features/sync/ui/ReaderWebDavConfigPage.ets', 'settings'],
    ['features/settings/ui/SettingsPage.ets', 'settings'],
    ['features/settings/ui/SettingsShell.ets', 'settings'],
    ['features/settings/ui/SettingsLicensesPage.ets', 'settings'],
    ['features/settings/ui/ReaderMessagePreviewPage.ets', 'settings'],
    ['features/rss/ui/RssSourceFeedPage.ets', 'rssSourceFeed'],
    ['features/rss/ui/RssEntryDetailPage.ets', 'rssEntryDetail'],
    ['features/rss/ui/RssSubscriptionManagementPage.ets', 'rssSubscriptionManagement'],
    ['features/rss/ui/RssSubscriptionEditorPage.ets', 'rssSubscriptionEditor'],
    ['features/shell/MainTabShell.ets', 'rss'],
  ]);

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
  assert.match(
    indexSource,
    /headerTopSafeInset\s*:\s*this\.chromePolicy\(route,\s*embeddedWide\)\.headerTopSafeInset\b/,
    'Index.ets must pass this.chromePolicy(route, embeddedWide).headerTopSafeInset into AppSecondaryRouteStack',
  );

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
  assert.equal(standardPageCallCount, 18, `Expected 18 ReaderStandardPage call sites, found ${standardPageCallCount}`);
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
    'features/source/ui/SourceManagementPage.ets',
    'features/source/ui/SourceV9GroupsPage.ets',
    'features/source/ui/SourceV9TransferPage.ets',
    'features/downloads/ui/SharedDownloadPage.ets',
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
    'features/settings/ui/SettingsSelectOverlay.ets',
    'ui/controls/ReaderSelectPanel.ets',
    'ui/surfaces/ReaderPanelFrame.ets',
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
  const controlPanel = readEts('features/reading/ui/ReaderControlPanel.ets');
  assert.equal(/\bpanelFrame!/.test(controlPanel), false, 'ReaderControlPanel must not use definite assignment assertion !');

  const controlDirectoryHost = readEts('features/reading/ui/ReaderControlDirectoryHost.ets');
  assert.equal(/\bowner!:|\bonIntent!:/.test(controlDirectoryHost), false,
    'ReaderControlDirectoryHost must not use definite assignment assertion !');
  assert.match(controlDirectoryHost, /@Prop\s+@Watch\('onFrameSyncChanged'\)\s+frameSync\s*:\s*number/);

  const readingSurfaceHost = readEts('features/reading/ui/ReaderReadingSurfaceHost.ets');
  assert.match(readingSurfaceHost, /\bframeSync\s*:\s*\$\$\.actors\.controlDirectory\.syncPanelFrame\(/);

  const removalHost = readEts('features/bookshelf/ui/BookRemovalDialogHost.ets');
  assert.equal(/\bbackdropTicket\b|\bbackdropEffect\b/.test(removalHost), false,
    'BookRemovalDialogHost must not mount dead transparent backdrop animation state');
  assert.match(removalHost, /@StorageLink\('readerAppScheme'\)/);

  const indexSource = readEts('pages/Index.ets');
  assert.match(indexSource, /AppPrimaryRouteSurface\(\{[\s\S]*?headerTopSafeInset:\s*this\.chromePolicy\(route\)\.headerTopSafeInset/);

  const primarySurface = readEts('pages/AppPrimaryRouteSurface.ets');
  assert.match(primarySurface, /ReaderLibrarySearchSurface\(\{[\s\S]*?headerTopSafeInset:\s*input\.headerTopSafeInset/);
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

  const settingsOverlay = readEts('features/settings/ui/SettingsSelectOverlay.ets');
  assert.match(settingsOverlay, /ReaderBottomSheet\s*\(/, 'SettingsSelectOverlay must delegate phone modal sheet to ReaderBottomSheet');

  for (const [rel, retiredHex] of [
    ['features/settings/ui/SettingsSelectOverlay.ets', ['#FF222824', '#FFF7F4EE', '#24FFFFFF', '#1A1E2421']],
    ['features/reading/ui/ReaderControlPanel.ets', ['#FF222824', '#FFF7F4EE', '#2EFFFFFF', '#E6FFFFFF', '#24FFFFFF', '#161E2421']],
    ['features/source/presentation/SourceManagementV9.ts', ['#3FA374', '#247551', '#98BA52', '#7C9C35', '#E0655B', '#C24136', '#E09F46', '#C97A22']],
  ] as const) {
    const src = readEts(rel);
    for (const hex of retiredHex) {
      assert.equal(src.includes(hex), false, `${rel} must use ReaderThemeRegistry token instead of hardcoded ${hex}`);
    }
  }

  const multiSelect = readEts('features/bookshelf/ui/BookshelfMultiSelectPage.ets');
  assert.equal(multiSelect.includes('TOK_DOWNLOAD_DANGER'), false, 'BookshelfMultiSelectPage must use app.action.destructive instead of TOK_DOWNLOAD_DANGER');
  assert.equal(/\.length\s*\)/.test(multiSelect) && /移除书架/.test(multiSelect) && /fontSizeFp\s*\*\s*this\.fontScale\(\)\s*\*\s*'移除书架'\.length/.test(multiSelect),
    false, 'BookshelfMultiSelectPage must not compute button width by multiplying string length');
  assert.match(multiSelect, /ReaderBottomActionDock\s*\(/, 'BookshelfMultiSelectPage must use shared ReaderBottomActionDock');

  const downloadBookList = readEts('features/downloads/ui/SharedDownloadBookList.ets');
  assert.equal(downloadBookList.includes('sharedDownloadTextUnits'), false, 'SharedDownloadBookList must not retain dead charCodeAt width estimator');

  const ttsOverlay = readEts('features/reading/ui/ReaderTtsConfigOverlay.ets');
  assert.match(ttsOverlay, /this\.windowModal\s*\|\|\s*this\.manager[\s\S]*app\.scrim\.modal/,
    'ReaderTtsConfigOverlay must apply semantic scrim when windowModal is true');
  assert.match(ttsOverlay, /\.expandSafeArea\s*\(\s*\[\s*SafeAreaType\.SYSTEM,\s*SafeAreaType\.CUTOUT\s*\]/,
    'ReaderTtsConfigOverlay scrim must expand across system and cutout safe areas');
});

test('native scrolled main headers share canvas-matched material, 1px hairline animation, 16vp inset, and RSS home parity', () => {
  const surfaceSpecs = readEts('ui/surfaces/ReaderSurfaceSpecs.ets');
  assert.equal(surfaceSpecs.includes('#B3FBF8F2'), false, 'Day native scrolled header must not jump to mismatched ivory #B3FBF8F2');
  assert.equal(surfaceSpecs.includes('#B81E2521'), false, 'Night native scrolled header must not jump to green-tinted #B81E2521');
  assert.match(surfaceSpecs, /export function readerNativeScrolledHeaderSolid\([^)]*\):\s*string\s*\{\s*return readerAppColor\('TOK_PAPER',\s*scheme\);/);

  const tokensSource = readEts('ui/foundation/ReaderTokens.ets');
  assert.match(tokensSource, /export const TOK_HOME_TOP_BAR_INSET(?:\s*:\s*number)?\s*=\s*TOK_SCREEN_INSET;/);

  const searchSurface = readEts('features/search/ui/ReaderLibrarySearchSurface.ets');
  assert.match(searchSurface, /this\.nativeIdle\(\)[\s\S]*?\.height\('1px'\)/);
  assert.match(searchSurface, /this\.nativeIdle\(\)[\s\S]*?\.animation\(/);
  assert.equal(
    /if\s*\(this\.nativeIdle\(\)\)\s*\{\s*return\s+this\.headerScrolled\s*\?\s*\{\s*width:\s*\{\s*bottom:\s*1\s*\}/.test(searchSurface),
    false,
    'ReaderLibrarySearchSurface nativeIdle must not use 1vp bottom border',
  );

  const rssPage = readEts('features/rss/ui/RssPage.ets');
  const rssHeaderMatch = rssPage.match(/private rssHeader\(\)\s*\{[\s\S]*?\n\s*\}/);
  assert.ok(rssHeaderMatch, 'RssPage must define rssHeader()');
  assert.equal(rssHeaderMatch[0].includes('searchBar('), false, 'RssPage rssHeader() must keep searchBar in scrollable body');
  assert.equal(rssHeaderMatch[0].includes('statusTabs('), false, 'RssPage rssHeader() must keep statusTabs in scrollable body');
  assert.match(rssPage, /Text\('RSS'\)[\s\S]*?TYPE_APP_HOME_TITLE\.fontSizeFp/);
  assert.match(rssPage, /Text\('RSS'\)[\s\S]*?readerAppColor\('TOK_INK',\s*this\.appThemeScheme\)/);
  assert.match(rssPage, /READER_NATIVE_HEADER_SCROLL_THRESHOLD_VP/);
});

test('source management menus and subpages use SRC_IN stroke SVG tinting and clean clip/shadow split', () => {
  for (const rel of [
    'ui/surfaces/ReaderActionMenuSurface.ets',
    'features/source/ui/SourceManagementListRow.ets',
    'features/source/ui/SourceManagementFiltersAndGroupSheet.ets',
    'features/source/ui/SourceV9GroupsPage.ets',
    'features/source/ui/SourceV9Chrome.ets',
    'features/source/ui/SourceV9TransferPage.ets',
  ]) {
    const src = readEts(rel);
    assert.equal(src.includes('.fillColor('), false, `${rel} must not use .fillColor(...) on stroke SVGs`);
    assert.match(src, /readerSvgTint\(/, `${rel} must tint stroke SVGs with readerSvgTint(...)`);
  }

  const filtersSheet = readEts('features/source/ui/SourceManagementFiltersAndGroupSheet.ets');
  const moreMenuStart = filtersSheet.indexOf('export function SourceManagementMoreMenu');
  assert.ok(moreMenuStart >= 0, 'SourceManagementMoreMenu must be defined');
  const moreMenuBody = filtersSheet.slice(moreMenuStart, filtersSheet.indexOf('@Builder', moreMenuStart + 1));
  assert.equal(/rotate\(\{\s*angle:\s*45\s*\}\)/.test(moreMenuBody), false,
    'SourceManagementMoreMenu must not draw rotated diamond pointer');
  assert.match(moreMenuBody, /\.clip\(true\)/, 'SourceManagementMoreMenu inner Column must clip content');
  assert.match(moreMenuBody, /\.shadow\([\s\S]*\.clip\(false\)/,
    'SourceManagementMoreMenu outer Stack must keep .clip(false) around .shadow(...)');
});
