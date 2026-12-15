import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

const PRUNED_ROUTE_FIELDS = [
  'launchNavigationPreferences',
  'sessionLaunchMaterial',
  'sourceSwitchScopeId',
  'readingReadyGeneration',
  'quoteCardAction',
  'onLoadControlBookmarks',
  'onDownloadBook',
  'onDownloadChapter',
  'onDismissSourceSwitchFailure',
  'onRetryFailedSourceSwitch',
] as const;

const PRUNED_SHARED_FIELDS = [
  'readingRecordGateway',
  'interactiveChapterPreparation',
  'textSelectionActivity',
] as const;

function extractBraceBlock(source: string, headerPattern: RegExp): string {
  const match = headerPattern.exec(source);
  assert.notEqual(match, null, `Expected declaration matching ${headerPattern}`);
  const openBrace = source.indexOf('{', match!.index);
  assert.notEqual(openBrace, -1);
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1] ?? '';
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inSingle) {
      if (ch === '\\') i += 1;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === '\\') i += 1;
      else if (ch === '`') inTemplate = false;
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === '`') { inTemplate = true; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(openBrace + 1, i);
    }
  }
  throw new Error(`Unterminated block for ${headerPattern}`);
}

function topLevelFieldNames(blockBody: string): string[] {
  const names: string[] = [];
  let depth = 0;
  let parenDepth = 0;
  let angleDepth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let current = '';
  const flush = (): void => {
    const trimmed = current.trim();
    current = '';
    if (trimmed.length === 0) return;
    const cleaned = trimmed.replace(/^readonly\s+/, '');
    const match = /^([A-Za-z_$][A-Za-z0-9_$]*)\s*:/.exec(cleaned);
    if (match !== null) names.push(match[1]);
  };
  for (let i = 0; i < blockBody.length; i += 1) {
    const ch = blockBody[i];
    const next = blockBody[i + 1] ?? '';
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inSingle) {
      if (ch === '\\') i += 1;
      else if (ch === "'") inSingle = false;
      if (depth === 0 && parenDepth === 0) current += ch;
      continue;
    }
    if (inDouble) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inDouble = false;
      if (depth === 0 && parenDepth === 0) current += ch;
      continue;
    }
    if (inTemplate) {
      if (ch === '\\') i += 1;
      else if (ch === '`') inTemplate = false;
      if (depth === 0 && parenDepth === 0) current += ch;
      continue;
    }
    if (ch === '/' && next === '/') { inLineComment = true; i += 1; continue; }
    if (ch === '/' && next === '*') { inBlockComment = true; i += 1; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === '`') { inTemplate = true; continue; }
    if (ch === '{') { depth += 1; continue; }
    if (ch === '}') { depth -= 1; continue; }
    if (ch === '(') { parenDepth += 1; if (depth === 0 && parenDepth === 1) current += ch; continue; }
    if (ch === ')') { parenDepth -= 1; continue; }
    if (ch === '<') { angleDepth += 1; continue; }
    if (ch === '>' && blockBody[i - 1] !== '=') { angleDepth = Math.max(0, angleDepth - 1); continue; }
    if (depth === 0 && parenDepth === 0 && angleDepth === 0) {
      if (ch === ';' || ch === ',') {
        flush();
      } else {
        current += ch;
      }
    }
  }
  flush();
  return names;
}

test('U01: ReadingSessionContext and LocalReadingExperience drop the 13 genuinely unused route/shared fields', () => {
  const ctxSource = readFileSync(`${REPO_ROOT}entry/src/main/ets/features/reading/ui/ReadingSessionContext.ets`, 'utf8');
  const expSource = readFileSync(`${REPO_ROOT}entry/src/main/ets/features/reading/ui/LocalReadingExperience.ets`, 'utf8');

  const routeIfaceFields = topLevelFieldNames(extractBraceBlock(ctxSource, /export interface ReadingSessionRoute\s*\{/));
  const sharedIfaceFields = topLevelFieldNames(extractBraceBlock(ctxSource, /export interface ReadingSessionSharedActors\s*\{/));
  const expRouteFields = topLevelFieldNames(extractBraceBlock(expSource, /private readonly route:\s*ReadingSessionRoute\s*=\s*\{/));
  const expSharedFields = topLevelFieldNames(extractBraceBlock(expSource, /private readonly shared:\s*ReadingSessionSharedActors\s*=\s*\{/));

  for (const dead of PRUNED_ROUTE_FIELDS) {
    assert.equal(routeIfaceFields.includes(dead), false, `ReadingSessionRoute still declares dead field ${dead}`);
    assert.equal(expRouteFields.includes(dead), false, `LocalReadingExperience.route still wires dead field ${dead}`);
  }
  for (const dead of PRUNED_SHARED_FIELDS) {
    assert.equal(sharedIfaceFields.includes(dead), false, `ReadingSessionSharedActors still declares dead field ${dead}`);
    assert.equal(expSharedFields.includes(dead), false, `LocalReadingExperience.shared still wires dead field ${dead}`);
  }
  assert.equal(
    expSource.includes('interactiveChapterPreparation'),
    false,
    'LocalReadingExperience should not retain dead interactiveChapterPreparation field/import',
  );
});

test('U01: ReadingRenderState and ReaderPageGeometryHost operate cleanly with trimmed ReadingSessionRoute omitting all 13 dead fields', async () => {
  const hooks = registerStrictHarmonyHooks({
    specifiers: {
      '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
      '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
      '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
      '@ohos.arkui.UIContext': `export class UIContext {} ${STRICT_ARKUI_FRAME_CALLBACK_STUB}`,
      '@ohos.arkui.node': STRICT_ARKUI_FRAME_CALLBACK_STUB,
    },
    suffixes: READING_COMMON_SUFFIXES,
    loadEts: true,
    stripEtsDecorators: true,
  });
  try {
    const {
      ReadingChromeState,
      ReadingOverlayState,
      ReadingPageTurnState,
      ReadingRenderState,
      ReadingSessionState,
    } = await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
    const { ReaderPageGeometryHost } = await import('../../entry/src/main/ets/features/reading/ui/ReaderPageGeometryHost.ets');

    const renderState = new ReadingRenderState(
      new ReadingChromeState(),
      new ReadingPageTurnState(),
      new ReadingOverlayState(),
      new ReadingSessionState(),
    );
    renderState.chrome.viewportWidth = 390;
    renderState.chrome.viewportHeight = 844;
    renderState.session.mounted = true;

    const trimmedRoute = {
      sourceId: () => 'local',
      bookId: () => 'book-u01',
      bookKind: () => 'txt',
      bookTitle: () => 'U01 Trim',
      bookAuthor: () => 'Author',
      bookCoverUrl: () => '',
      sourceName: () => 'Local',
      totalChapters: () => 10,
      remoteSession: () => undefined,
      remoteBookSeed: () => undefined,
      expandedLayout: () => false,
      paneWidthHint: () => 390,
      paneHeightHint: () => 844,
      appForeground: () => true,
      windowChromeActive: () => true,
      windowChromeOverlayActive: () => false,
      interactionBlocked: () => false,
      controlObscured: () => false,
      reduceMotion: () => false,
      readerAppScheme: () => 'day',
      sharedAppearanceRevision: () => 0,
      readerWindowMetricsRevision: () => 0,
      smartGestureSettings: () => ({ enabled: false }),
      sourceSwitchTransactionId: () => undefined,
      sourceSwitchFailureMessage: () => '',
      sourceSwitchRollbackInFlight: () => false,
      sourceSwitchCompletion: () => undefined,
      sourceSwitchCompletionVisible: () => false,
      sourceSwitchPresentationVisible: () => false,
      requestedChapterIndex: () => undefined,
      requestedBookmarkAnchor: () => undefined,
      bookmarkIdentity: () => ({ sourceId: 'local', bookId: 'book-u01' }),
      chapterStartBookmarkCreationEnabled: () => false,
      bookmarkLoadMessage: () => '',
      bookmarkRecovery: () => ({ bookmarks: { visible: false, generation: 0 }, offline: { visible: false, generation: 0 }, presentationId: '' }),
      directoryEntries: () => [],
      offlineBookOperationActive: () => false,
      isReaderIdentityCurrent: () => true,
      matchesReaderIdentity: (s: string, b: string) => s === 'local' && b === 'book-u01',
      externalInputCurrent: () => true,
      uiContext: () => ({
        px2vp: (v: number) => v,
        vp2px: (v: number) => v,
        fp2px: (v: number) => v,
        getMeasureUtils: () => ({
          measureTextSize: ({ textContent }: { textContent: string }) => ({ width: textContent.length * 10, height: 18 }),
          measureText: ({ textContent }: { textContent: string }) => textContent.length * 10,
        }),
      }),
      chapterSelectionToken: () => 1,
      advanceChapterSelectionToken: () => 2,
      entryPresentationProvider: () => undefined,
      registerExit: () => undefined,
      positionContextForScope: () => undefined,
      resolveSourceSwitchTransactionId: async () => undefined,
      onRemoteSessionReady: () => {},
      onDirectoryProjectionChanged: () => {},
      onChapterCommitted: () => {},
      onOpenBookInfo: () => {},
      onDeleteBookmarks: () => {},
      onCreateChapterStartBookmark: () => {},
      onCreateCurrentPageBookmark: () => {},
      onTogglePageBookmark: () => {},
      onReadingReady: () => {},
      onReadingCommitted: () => {},
      confirmChapterPay: async () => false,
      onReadingFailure: () => {},
      hasPrefetchListener: () => false,
      publishPrefetchActivity: () => {},
      onSwitchSource: () => {},
      onRollbackReaderTarget: () => {},
      onReconcileBookmarks: () => {},
      onContinueBookmarks: () => {},
      onReconcileOffline: () => {},
      onContinueOffline: () => {},
      onExit: () => {},
    };

    assert.equal(renderState.controlInputEnabled(trimmedRoute as never), true);
    assert.equal(renderState.pageInteractionEnabled(trimmedRoute as never), true);
    assert.equal(renderState.pageBookmarkEnabled(trimmedRoute as never), false);

    const geometry = new ReaderPageGeometryHost();
    const layout = geometry.progressLayout(renderState.chrome, trimmedRoute as never, {
      ready: true,
      revision: 0,
      densityPixels: 3,
      systemFontScale: 1,
      windowRect: { left: 0, top: 0, width: 390, height: 844 },
      statusBarHeight: 44,
      statusBarRect: { left: 0, top: 0, width: 390, height: 44 },
      statusBarCutoutRect: { left: 0, top: 0, width: 0, height: 0 },
      systemInsets: { top: 44, right: 0, bottom: 28, left: 0 },
      cutoutInsets: { top: 0, right: 0, bottom: 0, left: 0 },
      gestureInsets: { top: 0, right: 0, bottom: 28, left: 0 },
      navigationInsets: { top: 0, right: 0, bottom: 28, left: 0 },
      foldable: false,
      foldStatus: 0,
    } as never);
    assert.ok(layout.viewportWidth > 0 && layout.viewportHeight > 0);
  } finally {
    hooks.deregister();
  }
});
