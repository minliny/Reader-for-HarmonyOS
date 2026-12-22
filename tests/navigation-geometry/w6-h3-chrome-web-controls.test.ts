import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  executeBrowserInteractiveCapability,
  executeCaptchaVerifyCapability,
} from '../../entry/src/main/ets/app/InteractiveHostCapabilityAdapter.ts';
import { readerCoreRequestTimeoutMs } from '../../entry/src/main/ets/app/ReaderCoreRequestTimeout.ts';
import {
  COMPACT_OPTION_CHIP_GAP,
  COMPACT_OPTION_CHIP_PADDING,
  COMPACT_OPTION_CHIP_ROW_GAP,
  resolveStackedOptionColumnCount,
} from '../../entry/src/main/ets/ui/controls/ReaderOptionGroupGeometry.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function readEts(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('W6-H3 full-screen interactive Web host paints every safe area with TOK_PAPER', () => {
  const host = readEts('entry/src/main/ets/ui/platform/ArkWebExecutionHost.ets');
  assert.match(host, /this\.interactive && this\.interactiveBounds === undefined/);
  assert.match(host, /\.width\(this\.hostWidth > 0 \? this\.hostWidth : '100%'\)/);
  assert.match(host, /\.height\(this\.hostHeight > 0 \? this\.hostHeight : '100%'\)/);
  assert.match(host, /\.position\(\{ x: 0, y: 0 \}\)/);
  assert.match(host, /\.backgroundColor\(this\.color\('TOK_PAPER'\)\)/);
});

test('W6-H3 interactive jobs are keyed by operationId with a requestId cancellation index', () => {
  const executor = readEts('entry/src/main/ets/platform/network/ArkWebExecutor.ts');
  assert.match(executor, /operationId: number;/);
  assert.match(executor, /private requestOperations: Map<number, Set<number>>/);
  assert.match(executor, /private registerJob\(job: ArkWebJob\): void/);
  assert.match(executor, /private unregisterJob\(operationId: number\): void/);
  assert.match(executor, /private cancelOperation\(operationId: number\): void/);
  assert.match(executor, /cancel\(requestId: number\): void \{\s*for \(const job of this\.jobsForRequest\(requestId\)\)/);
  assert.match(executor, /this\.jobQueue\.cancelQueued\(operationId, cancelFailure\)/);
  assert.match(executor, /while \(this\.requestOperations\.has\(candidate\)\)/);
  assert.equal(executor.includes('ARKWEB_INTERACTIVE_REQUEST_BUSY'), false);
  assert.match(executor, /job\.operationId = previous\.operationId;/);
  assert.match(executor, /this\.jobs\.set\(job\.operationId, job\);/);
});

test('W6-H3 interactive HTTP errors pass through 401/403/429 and surface explicit 404/5xx retry errors', () => {
  const executor = readEts('entry/src/main/ets/platform/network/ArkWebExecutor.ts');
  assert.match(executor, /if \(job\.interactive\) \{\s*if \(status === 401 \|\| status === 403 \|\| status === 429\) return;/);
  assert.match(executor, /HTTP 404/);
  assert.match(executor, /服务器暂时不可用（HTTP \$\{status\}）/);
  assert.match(executor, /this\.recordInteractiveError\(job, url, status, 'network', message\);/);
  assert.match(executor, /message = customMessage \?\? \(host !== undefined/);
});

test('W6-H3 browser.interactive honors awaitCompletion=false without blocking Core', async () => {
  let started = 0;
  let release: ((value: Record<string, unknown>) => void) | undefined;
  const pending = new Promise<Record<string, unknown>>((resolve) => { release = resolve; });
  const response = await executeBrowserInteractiveCapability(
    { url: 'https://login.example.test/start', title: '登录', awaitCompletion: false },
    51,
    (_url, _profileId, _title, _requestId, _subresourceUrls, timeoutMs) => {
      started += 1;
      assert.equal(timeoutMs, undefined);
      return pending;
    },
    (raw) => new URL(raw).hostname,
  );
  assert.equal(started, 1);
  assert.deepEqual(response, { accepted: true, completed: false });
  release?.({ finalUrl: 'https://login.example.test/done' });
  await pending;
});

test('W6-H3 awaitCompletion=false absorbs late rejection and forwards bounded timeoutMs', async () => {
  let observedTimeout: number | undefined;
  const response = await executeBrowserInteractiveCapability(
    { url: 'https://login.example.test/start', timeoutMs: 30_000, awaitCompletion: false },
    52,
    async (_url, _profileId, _title, _requestId, _subresourceUrls, timeoutMs) => {
      observedTimeout = timeoutMs;
      throw new Error('CANCELLED');
    },
    (raw) => new URL(raw).hostname,
  );
  assert.equal(observedTimeout, 30_000);
  assert.deepEqual(response, { accepted: true, completed: false });
  await new Promise((resolve) => setTimeout(resolve, 10));

  let captchaTimeout: number | undefined;
  const captcha = await executeCaptchaVerifyCapability(
    { imageUrl: 'https://captcha.example.test/a.png', timeoutMs: 12_345 },
    53,
    async (_url, _profileId, _title, _requestId, _subresourceUrls, timeoutMs) => {
      captchaTimeout = timeoutMs;
      return { code: ' 123456 ' };
    },
    (raw) => new URL(raw).hostname,
  );
  assert.equal(captchaTimeout, 12_345);
  assert.deepEqual(captcha, { code: '123456' });
});

test('W6-H3 host registry forwards current-state checks and timeoutMs for interactive capabilities', () => {
  const registry = readEts('entry/src/main/ets/app/ReaderHostRegistry.ts');
  assert.match(registry, /const interactiveCurrent = \(\): boolean =>\s*this\.startsNewWork\(\) && AppStorage\.get<boolean>\('readerAppForeground'\) !== false;/);
  assert.equal(registry.includes("if (!interactiveCurrent()) return Promise.reject(new Error('CANCELLED'));"), false);
  assert.match(registry, /openInteractive\(targetUrl, profileId, title, interactiveCurrent, undefined, reqId,\s*subresourceUrls, undefined, timeoutMs\)/);
  assert.match(registry, /openInteractive\(imageUrl, profileId, title, interactiveCurrent, undefined, reqId,\s*subresourceUrls, true, timeoutMs\)/);
});

test('W6-H3 host registry rejects source-check, background and teardown interactive popups before executor admission', () => {
  const registry = readEts('entry/src/main/ets/app/ReaderHostRegistry.ts');
  assert.match(registry, /private isSourceCheckInteractiveRequest\(event: ReaderCoreHostRequestEvent\): boolean \{\s*if \(this\.sourceChecks\.has\(event\.requestId\)\) return true;/);
  assert.match(registry, /const raw = event\.params\['diagnostic'\];\s*if \(raw === null \|\| typeof raw !== 'object' \|\| Array\.isArray\(raw\)\) return false;/);
  assert.match(registry, /if \(typeof diagnosticRequestId === 'number' && this\.sourceChecks\.has\(diagnosticRequestId\)\) return true;/);
  assert.match(registry, /typeof traceId === 'string' && traceId\.length > 0 &&\s*typeof diagnosticRequestId === 'number' && Number\.isSafeInteger\(diagnosticRequestId\) &&\s*typeof stage === 'string' && \['L2', 'L3', 'L4', 'L5'\]\.includes\(stage\)/);
  assert.match(registry, /private interactivePopupDeniedReason\(event: ReaderCoreHostRequestEvent\): string \| undefined \{\s*if \(this\.isSourceCheckInteractiveRequest\(event\)\) return 'SOURCE_CHECK_INTERACTIVE_DENIED';\s*if \(!this\.startsNewWork\(\)\) return 'INTERACTIVE_HOST_TEARDOWN';\s*if \(AppStorage\.get<boolean>\('readerAppForeground'\) === false\) return 'INTERACTIVE_HOST_BACKGROUND';\s*return undefined;\s*\}/);

  const browserStart = registry.indexOf("router.register('browser.interactive'");
  const captchaStart = registry.indexOf("router.register('captcha.verify'");
  const routerEnd = registry.indexOf('return router;', captchaStart);
  assert.ok(browserStart >= 0 && captchaStart > browserStart && routerEnd > captchaStart);
  const browserHandler = registry.slice(browserStart, captchaStart);
  const captchaHandler = registry.slice(captchaStart, routerEnd);
  const guard = /const denied = this\.interactivePopupDeniedReason\(event\);\s*if \(denied !== undefined\) return Promise\.reject\(new Error\(denied\)\);/;
  assert.match(browserHandler, guard);
  assert.match(browserHandler, /return executeBrowserInteractiveCapability\(/);
  assert.match(captchaHandler, guard);
  assert.match(captchaHandler, /return executeCaptchaVerifyCapability\(/);

  for (const [handler, executeCall] of [
    [browserHandler, 'executeBrowserInteractiveCapability('],
    [captchaHandler, 'executeCaptchaVerifyCapability('],
  ] as const) {
    const deniedAt = handler.indexOf('interactivePopupDeniedReason(event)');
    const executeAt = handler.indexOf(executeCall);
    const openAt = handler.indexOf('openInteractive(');
    assert.ok(deniedAt >= 0 && deniedAt < executeAt && executeAt < openAt);
  }
});

test('W6-H3 direct request derives shouldCancel from canContinue and extends the 60s timeout tier', () => {
  const direct = readEts('entry/src/main/ets/app/ReaderRuntimeDirectRequest.ts');
  assert.match(direct, /const shouldCancel = requestOptions\.shouldCancel \?\?\s*\(requestOptions\.canContinue === undefined \? undefined : \(\): boolean => requestOptions\.canContinue\?\.\(\) === false\);/);
  assert.match(direct, /const options: BookRequestOptions = \{\s*\.\.\.requestOptions,\s*shouldCancel,/);
  assert.equal(readerCoreRequestTimeoutMs('book.detail'), 60_000);
  assert.equal(readerCoreRequestTimeoutMs('source.debug'), 60_000);
  assert.equal(readerCoreRequestTimeoutMs('book.toc'), 60_000);
  assert.equal(readerCoreRequestTimeoutMs('unknown.command'), 30_000);
});

test('W6-H3 shared chrome fixes: PageBackBar actions, secondary title stability, dock bottom stroke', () => {
  const pageBackBar = readEts('entry/src/main/ets/ui/chrome/PageBackBar.ets');
  assert.match(pageBackBar, /private usesSharedTextActions\(\): boolean \{\s*return this\.secondaryContract\(\) && this\.secondaryActions\.length > 0 &&/);
  assert.equal(/this\.secondaryContract\(\) && this\.trailing !== undefined && this\.secondaryActions\.length > 0/.test(pageBackBar), false);

  const secondary = readEts('entry/src/main/ets/ui/chrome/ReaderSecondaryChrome.ets');
  assert.match(secondary, /\.constraintSize\(\{ minHeight: CIRCULAR_SLOT_VP \}\)/);
  assert.match(secondary, /\.opacity\(this\.chrome\.header\?\.covered === true \? 0\.45 : 1\)/);

  const dock = readEts('entry/src/main/ets/ui/surfaces/ReaderBottomActionDock.ets');
  assert.match(dock, /\{ top: this\.dockStrokeWidth, left: this\.dockStrokeWidth,\s*right: this\.dockStrokeWidth, bottom: 0 \}/);
});

test('W6-H3 transient toast clears route bottom bars and overlay hosts mount safe-area peers', () => {
  const toast = readEts('entry/src/main/ets/ui/feedback/ReaderTransientToast.ets');
  assert.match(toast, /const TRANSIENT_TOAST_MIN_BOTTOM_OFFSET_VP = 98;/);
  assert.match(toast, /@Prop route: string = '';/);
  assert.match(toast, /private routeBottomClearance\(\): number/);
  assert.match(toast, /this\.route === 'detail' \|\| this\.route === 'downloads' \|\| this\.route === 'bookshelfMultiSelect' \|\|\s*this\.route === 'source' \|\| this\.route === 'sourceTools'/);
  assert.match(toast, /const minimum = Math\.max\(52, routeClearance\);/);

  const overlay = readEts('entry/src/main/ets/pages/AppOverlayHost.ets');
  assert.match(overlay, /BookRemovalDialogHost\(\{ presentation: \$\$\.bookRemoval \}\);\s*if \(\$\$\.bookRemoval\.opening !== undefined\) \{\s*ReaderTransientToast\(\{ priority: 30, route: \$\$\.route \?\? '' \}\);\s*\}/);
  assert.match(overlay, /ReaderSourceSwitchSurfaces\(\{[\s\S]*?\}\.width\('100%'\)\.height\('100%'\)\s*\.ignoreLayoutSafeArea\(\[LayoutSafeAreaType\.SYSTEM\], \[LayoutSafeAreaEdge\.ALL\]\)\s*\.zIndex\(appOverlayZIndex\('sourceSwitch'\)\)/);
  assert.match(overlay, /ReaderTransientToast\(\{ route: \$\$\.route \}\)/);
  assert.match(overlay, /readonly route\?: ReaderRoute;/);
});

test('W6-H3 Index blocks edge back gestures while route or wide-settings modals are active', () => {
  const index = readEts('entry/src/main/ets/pages/Index.ets');
  assert.match(index, /private activeRouteModalPresented\(\): boolean/);
  assert.match(index, /this\.navigationOwner\.canSwitchSettingsPane\(this\.journeys\.currentReadingRuntime\(\)\)/);
  assert.match(index, /this\.rootTitleBarOverlayPresented\(\)/);
  assert.match(index, /readerOwnedLayoutModals\(this\.mountedWindowId \?\? this\.currentWindowId\(\)\)/);
  assert.match(index, /private appRouteBackGestureDecision\(\): BackGesturePreviewDecision/);
  assert.match(index, /private appRouteBackGestureEnabled\(\): boolean \{\s*return this\.appRouteBackGestureDecision\(\)\.allowInteractivePreview;/);
  assert.match(index, /backGestureEnabled: this\.appRouteBackGestureEnabled\(\),/);
  assert.match(index, /route: this\.route,\s*allocateWebToken:[\s\S]*?onWebBack:/);
  assert.match(index, /if \(this\.activeSourceBackBlocked\(\)\) return true;/);
  assert.match(index, /this\.sourceBackPreview\.isBlocked\('sourceTools', id\)/);
  assert.match(index, /this\.sourceBackPreview\.isBlocked\('source', id\)/);
});

test('W6-H3 source back preview signal forwards sourceTools modals with route-specific identity checks', () => {
  const stack = readEts('entry/src/main/ets/pages/AppSecondaryRouteStack.ets');
  const start = stack.indexOf('onBackPreviewBlocked: (blocked: boolean): void => {');
  const end = stack.indexOf('onTemporaryBackBridge:', start);
  assert.ok(start >= 0 && end > start);
  const callback = stack.slice(start, end);
  assert.equal(callback.includes('!showingTools'), false);
  assert.equal(callback.includes('!blocked || identityCurrent'), false);
  assert.match(callback, /const targetRoute: 'source' \| 'sourceTools' = input\.paint === 'sourceTools' \? 'sourceTools' : 'source';/);
  assert.match(callback, /input\.actions\.sourceIdentity\(generation, input\.scope\.mounting, targetRoute\)/);
  assert.match(callback, /const openingCurrent = generation === \(targetRoute === 'sourceTools' \? current\.sourceToolsOpening : current\.sourceOpening\);/);
  assert.match(callback, /const identityCurrent = targetRoute === 'sourceTools'\s*\? input\.presentations\.source\.tools\(identity\) !== undefined\s*: input\.presentations\.source\.isManagementCurrent\(identity\);/);
  assert.match(callback, /input\.actions\.setSourceBackBlocked\(targetRoute, identity, blocked, openingCurrent, identityCurrent\);/);
});

test('W7-H2 #13: option groups keep compact content-sized chips and stacked rows within the host width', () => {
  const group = readEts('entry/src/main/ets/ui/controls/ReaderOptionGroup.ets');
  assert.match(group, /@Prop\s+compact:\s*boolean\s*=\s*false;/);
  assert.match(group, /private stackedColumnCount\(\): number/);
  assert.match(group, /private stackedRows\(\): StackedOptionSlot\[\]\[\]/);
  assert.match(group, /Blank\(\)\.layoutWeight\(1\)/);
  assert.equal(group.includes('.layoutWeight(stacked ? 0 : 1)'), false);
  assert.equal(group.includes('layoutWeight(0)'), false);
  assert.match(group, /\.layoutWeight\(1\)\s*\.padding\(\{ left: stacked \? 12 : 8/);

  const compactStart = group.indexOf('private compactChipButton(');
  const compactEnd = group.indexOf('private chipsRow()', compactStart);
  assert.ok(compactStart > 0 && compactEnd > compactStart);
  const compactButton = group.slice(compactStart, compactEnd);
  assert.equal(compactButton.includes('.layoutWeight('), false,
    'Compact chips must size to content instead of filling the row');
  assert.equal(COMPACT_OPTION_CHIP_PADDING, 10);
  assert.match(compactButton, /\.padding\(\{ left: COMPACT_OPTION_CHIP_PADDING, right: COMPACT_OPTION_CHIP_PADDING, top: 4, bottom: 4 \}\)/);
  assert.match(compactButton, /\.constraintSize\(\{ minWidth: 44, minHeight: this\.chipHeight\(false\) \}\)/);
  assert.match(compactButton, /\.responseRegion\(readerUnionTouchRegion\('100%', this\.chipHeight\(false\)\)\)/);
  assert.deepEqual([COMPACT_OPTION_CHIP_GAP, COMPACT_OPTION_CHIP_ROW_GAP], [8, 6]);
  assert.match(group, /Flex\(\{ wrap: FlexWrap\.Wrap, alignItems: ItemAlign\.Center,\s*space: \{ main: LengthMetrics\.vp\(COMPACT_OPTION_CHIP_GAP\), cross: LengthMetrics\.vp\(COMPACT_OPTION_CHIP_ROW_GAP\) \} \}\)/);
  assert.equal(group.includes('stackedTrackWidth'), false,
    'Stacked mode must never size itself from computed column widths');
  assert.equal(group.includes('stackedColumnsWidth'), false);
  assert.match(group, /\.width\(this\.controlWidth > 0 \? this\.controlWidth : '100%'\)/);

  assert.equal(resolveStackedOptionColumnCount(0, 1), 2);
  assert.equal(resolveStackedOptionColumnCount(240, 1), 2);
  assert.equal(resolveStackedOptionColumnCount(261, 1), 2);
  assert.equal(resolveStackedOptionColumnCount(262, 1), 3);
  assert.equal(resolveStackedOptionColumnCount(320, 1), 3);
  assert.equal(resolveStackedOptionColumnCount(360, 1), 3);
  assert.equal(resolveStackedOptionColumnCount(680, 1.75), 3);
});

test('W6-H3 StatusBadge minWidth contract and download confirmation surface spec', () => {
  const badge = readEts('entry/src/main/ets/ui/controls/StatusBadge.ets');
  assert.match(badge, /@Prop minWidth\?: number = undefined;/);
  assert.match(badge, /\.constraintSize\(this\.minWidth !== undefined \? \{ minHeight: 18, minWidth: this\.minWidth \} : \{ minHeight: 18 \}\)/);
  assert.match(badge, /\.alignItems\(VerticalAlign\.Center\)\.justifyContent\(FlexAlign\.Center\)/);

  const specs = readEts('entry/src/main/ets/ui/surfaces/ReaderSurfaceSpecs.ets');
  const start = specs.indexOf("'download-confirmation': new DialogSurfaceSpec");
  assert.ok(start >= 0);
  const confirmation = specs.slice(start, start + 700);
  assert.match(confirmation, /hasShadow: false/);
  assert.match(confirmation, /headerGap: 0/);
});
