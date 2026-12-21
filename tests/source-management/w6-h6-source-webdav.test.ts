import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { BookSource, SourceCheckOutcome } from '../../entry/src/main/ets/common/SourceContracts.ts';
import {
  SourceCheckSession,
  type SourceCheckRunContext,
} from '../../entry/src/main/ets/features/source/application/SourceCheckSession.ts';
import {
  decodeSourceList,
  decodeSourceLoginInspection,
} from '../../entry/src/main/ets/features/source/application/SourceWire.ts';
import { sourceRowActionEligibility } from '../../entry/src/main/ets/features/source/application/SourceCatalogPolicy.ts';
import {
  READING_COMMON_SPECIFIERS,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({ specifiers: { ...READING_COMMON_SPECIFIERS } });
const { WebDavLibraryPanelController } = await import(
  '../../entry/src/main/ets/features/sync/presentation/WebDavLibraryPanelController.ts'
);
hooks.deregister();

function readEts(relPath: string): string {
  return readFileSync(fileURLToPath(new URL(`../../entry/src/main/ets/${relPath}`, import.meta.url)), 'utf8');
}

test('SourceWire normalizes blank loginUrl to undefined and trims non-empty login URLs', () => {
  const list = decodeSourceList([
    { sourceId: 'blank-top', name: 'Blank Top', baseUrl: 'https://a.example', loginUrl: '   ' },
    {
      sourceId: 'blank-top-fallback', name: 'Fallback', baseUrl: 'https://b.example', loginUrl: ' ',
      bookSource: { loginUrl: '  https://b.example/login  ' },
    },
    {
      sourceId: 'blank-both', name: 'Blank Both', baseUrl: 'https://c.example', loginUrl: '',
      bookSource: { loginUrl: '   ' },
    },
    { sourceId: 'trimmed', name: 'Trimmed', baseUrl: 'https://d.example', loginUrl: ' https://d.example/login ' },
  ], false, undefined, false, false);

  assert.equal(list[0].loginUrl, undefined);
  assert.equal(list[1].loginUrl, 'https://b.example/login');
  assert.equal(list[2].loginUrl, undefined);
  assert.equal(list[3].loginUrl, 'https://d.example/login');
  assert.throws(() => decodeSourceList([{ sourceId: 'malformed', name: 'Malformed', hasLoginUi: 'true' }],
    false, undefined, false, false), /invalid hasLoginUi/);

  const inspection = decodeSourceLoginInspection({
    sourceId: 'https://a.example', mode: 'webview', fields: [], loginUrl: '   ',
  }, 'https://a.example');
  assert.equal(inspection.loginUrl, undefined);

  const trimmedInspection = decodeSourceLoginInspection({
    sourceId: 'https://a.example', mode: 'webview', fields: [], loginUrl: ' https://a.example/login ',
  }, 'https://a.example');
  assert.equal(trimmedInspection.loginUrl, 'https://a.example/login');
});

test('login row action requires a nonempty URL or a loginUi declaration', () => {
  const rowState = { busy: false, blocked: false, catalogReady: true, detail: false, group: 'ungrouped' };
  assert.equal(sourceRowActionEligibility(rowState, {}, 'login').visible, false);
  assert.equal(sourceRowActionEligibility(rowState, { loginUrl: '   ' }, 'login').visible, false);
  assert.equal(sourceRowActionEligibility(rowState, { loginUrl: ' https://a.example/login ' }, 'login').visible, true);
  assert.equal(sourceRowActionEligibility(rowState, { hasLoginUi: true }, 'login').enabled, true);
  assert.equal(sourceRowActionEligibility({ ...rowState, blocked: true }, { hasLoginUi: true }, 'login').enabled, false);
  assert.equal(sourceRowActionEligibility({ ...rowState, busy: true }, { hasLoginUi: true }, 'login').enabled, false);
});

test('source login guards surface an unconfigured failure and forward operation cancellation', () => {
  const orchestrator = readEts('features/source/application/SourceOrchestrator.ts');
  assert.match(orchestrator,
    /if \(login\.mode !== 'form'\) \{\s*this\.loginSession\.retire\(\);\s*this\.loginForm = undefined;\s*throw new Error\('当前书源未配置登录入口'\);\s*\}/);

  const gateway = readEts('features/source/application/SourceGateway.ts');
  assert.match(gateway, /'source\.login\.inspect', [^\n]+\{[\s\S]{0,220}?shouldCancel:/);
  assert.match(gateway, /'source\.login\.submit', params, \{[\s\S]{0,220}?shouldCancel:/);
  assert.match(gateway, /'source\.debug', \{[\s\S]{0,260}?shouldCancel:/);
});

test('check sheet status badges narrow on tight rows and unfinished rows keep the 13vp arrow slot', () => {
  const sheet = readEts('features/source/ui/SourceCheckSheet.ets');
  assert.match(sheet,
    /StatusBadge\(\{\s*status: this\.statusBadgeFor\(this\.row\.status\),\s*text: this\.row\.detail,\s*label: this\.row\.detail,\s*minWidth: this\.compactStatusBadge\(\) \? 72 : 84,\s*\}\)/);
  assert.match(sheet,
    /private compactStatusBadge\(\): boolean \{\s*this\.metricsRevision;\s*const width = ReaderWindowCoordinator\.metrics\(\)\.windowRect\.width;\s*return !this\.row\.enabled \|\| this\.fontScale >= 1\.15 \|\| \(width > 0 && width < 360\);\s*\}/);
  assert.match(sheet, /else if \(this\.row\.batchMode\) \{\s*Blank\(\)\.width\(13\)\.height\(13\);\s*\}/);
});

test('source form dialogs use the compact json-import spec, full-width segmented type selector and pane-bounded hosts', () => {
  const surface = readEts('features/source/ui/SourceJourneySurface.ets');
  assert.doesNotMatch(surface, /specId: 'book-removal'/);
  assert.equal((surface.match(/specId: 'source-group-editor'/g) ?? []).length, 0);
  assert.equal((surface.match(/specId: 'source-subscription-transfer'/g) ?? []).length, 0);
  assert.equal((surface.match(/specId: 'source-batch-confirm'/g) ?? []).length, 1);
  assert.equal((surface.match(/specId: 'json-import'/g) ?? []).length, 3);

  for (const label of ['订阅类型', '订阅名称', '订阅链接']) {
    assert.ok(surface.includes(`this.subscriptionFieldLabel('${label}')`), `missing field label ${label}`);
  }
  assert.doesNotMatch(surface, /subscriptionDialogFieldWidth/);
  assert.match(surface,
    /ReaderSegmentedControl\(\{\s*options: \['书源', '替换规则'\],\s*optionIds: \['source', 'replace'\],\s*controlWidth: -1,/);
  assert.match(surface, /this\.subscriptionDialogBody\(\)/);
  assert.match(surface, /this\.editingGroup !== undefined \|\| this\.subscriptionDialogOpen \|\| this\.grouping\.quickGroupCreateOpen;/);
  assert.equal((surface.match(/horizontalGutter: false,/g) ?? []).length, 6);
  assert.ok((surface.match(/showCloseButton: true,/g) ?? []).length >= 3, 'all three compact source form dialogs expose a close button');
  assert.equal((surface.match(/host: this\.dialogBounds\(\),/g) ?? []).length, 5);
  assert.match(surface, /private dialogBounds\(\): ReaderRectVp \| undefined \{/);
  assert.match(surface, /private subscriptionDialogBody\(\) \{/);
  for (const id of ['reader-source-v9-group-name', 'reader-source-filter-group-name']) {
    assert.match(surface, new RegExp(`TextInput\\(\\{[^}]*\\}\\)\\s*\\.id\\('${id}'\\)\\s*\\.enabled\\(!this\\.busy\\)\\s*\\.width\\('100%'\\)`));
  }
  assert.equal((surface.match(/\.width\('100%'\)\s*\n\s*\.height\(resolveSourceControlHeight\('formInput'/g) ?? []).length >= 4, true);
});

test('source page chrome keeps back and actions mounted while content is covered', () => {
  const chrome = readEts('features/source/ui/SourceJourneyPageChrome.ets');
  assert.doesNotMatch(chrome, /if \(this\.contentCovered\) return \[\];/);
  assert.match(chrome, /showBack: this\.batchMode \|\| this\.showBack,/);
  assert.match(chrome, /secondaryHeaderCovered: this\.contentCovered \|\| this\.menuVisible \|\| !this\.inputEnabled,/);
});

test('source switch cover reuses the shared failure cache, placeholder surface and decoded image size', () => {
  const panel = readEts('features/source/ui/SourceSwitchPanel.ets');
  assert.match(panel, /import \{ BookCoverFailureCache \} from '\.\.\/\.\.\/\.\.\/app\/library\/BookCoverFailureCache';/);
  assert.match(panel, /BookCoverFailureCache\.snapshotUrls\(\)/);
  assert.match(panel, /BookCoverFailureCache\.recordFailure\(displayUrl\)/);
  assert.match(panel, /\.autoResize\(true\)/);
  assert.match(panel, /\.sourceSize\(\{[\s\S]{0,260}?width: Math\.max\(1, Math\.round\(SOURCE_SWITCH_VISUAL\.compactCoverWidth\)\),/);
  assert.doesNotMatch(panel, /\.sourceSize\(\{[\s\S]{0,260}?vp2px\(/);
  assert.match(panel, /'app\.cover\.placeholder' :/);
});

test('WebDAV panel uses the paired capsule bar, drops the duplicate restore row and keeps the unconfigured notice', () => {
  const panel = readEts('features/sync/ui/ReaderWebDavLibraryPanel.ets');
  assert.doesNotMatch(panel, /ReaderFormRow\(\{ label: '恢复备份'/);
  assert.match(panel, /Blank\(\)\.width\('100%'\)\.height\(1\)\.backgroundColor\(readerAppColor\('TOK_LINE', this\.scheme\)\)/);
  assert.match(panel, /variant: 'tonal', visualSize: 'medium', controlHeight: 36,\s*label: '立即备份', layout: 'equal'/);
  assert.match(panel, /variant: 'subtle', visualSize: 'medium', controlHeight: 36,\s*label: '恢复备份', layout: 'equal'/);
  assert.match(panel, /drainPendingClose: true, hostTransientToast: true/);
  assert.equal((panel.match(/controlHeight: 36/g) ?? []).length, 2);

  const notices: string[] = [];
  const controller = new WebDavLibraryPanelController({
    gateway: {} as never,
    recovery: {} as never,
    isInputAllowed: (): boolean => true,
    isExternalBusy: (): boolean => false,
    onNotice: (message: string): void => { notices.push(message); },
    onResetFeedback: (): void => {},
    onRetireAlert: (): void => {},
    onRestoreStateChanged: (): void => {},
    onConfigurationChanged: (): void => {},
    onSyncState: (): void => {},
  });
  controller.mounted = true;
  controller.config = { configured: false, url: '', providerIdentity: 'webdav' } as never;
  assert.equal(controller.canUseServer(), false);
  notices.length = 0;
  controller.openSheet('archives');
  assert.equal(controller.sheetVisible, false);
  assert.deepEqual(notices, ['请先配置 WebDAV 服务器']);

  controller.config = { configured: true, url: 'https://dav.example', providerIdentity: 'webdav' } as never;
  assert.equal(controller.canUseServer(), true);
});

test('leaving the source route stops background checks while same-page sheet close keeps the run alive', async () => {
  const sheet = readEts('features/source/ui/SourceCheckSheet.ets');
  const closeSheet = sheet.match(/private closeSheet\(\): void \{[\s\S]*?\n  \}/)?.[0] ?? '';
  assert.ok(closeSheet.length > 0, 'closeSheet must exist');
  assert.doesNotMatch(closeSheet, /\.stop\(/);
  assert.match(closeSheet, /this\.detachBoundSession\(\);/);
  assert.match(closeSheet, /this\.onClose\(\);/);

  const surface = readEts('features/source/ui/SourceJourneySurface.ets');
  assert.match(surface, /aboutToDisappear\(\): void \{\s*this\.mounted = false;\s*this\.stopCheckOnRouteLeave\(\);/);
  assert.match(surface, /private onListInputsChanged\(\): void \{\s*if \(!this\.inputEnabled\) this\.stopCheckOnRouteLeave\(\);/);
  assert.match(surface, /private stopCheckOnRouteLeave\(\): void \{\s*\(this\.host\(\) \?\? this\.retainedHost\)\?\.stopRunningCheckSession\(\);\s*\}/);
  assert.match(surface, /private closeCheck\(\): void \{\s*const background = this\.host\(\)\?\.isCheckSessionRunning\(\) === true;/);
  assert.match(surface, /检测仍在后台继续，重新打开检测面板可查看进度/);
  assert.match(surface, /if \(this\.current\(\) && !this\.consumeBack\(\)\) \{\s*this\.stopCheckOnRouteLeave\(\);\s*this\.onBack\(\);/);

  const orchestrator = readEts('features/source/application/SourceOrchestrator.ts');
  assert.match(orchestrator, /isCheckSessionRunning\(\): boolean \{[\s\S]*?snapshot\.running \|\| snapshot\.rechecking/);
  assert.match(orchestrator, /stopRunningCheckSession\(\): boolean \{\s*if \(!this\.isCheckSessionRunning\(\)\) return false;\s*this\.checkSessionInstance\?\.stop\(\);/);

  const source = (id: string): BookSource => ({
    sourceId: id, name: id, baseUrl: `https://${id}.example`, enabled: true, enabledExplore: true,
    sourceVersion: 'a'.repeat(64), category: 'novel',
  } as BookSource);
  const pending: Array<{ source: BookSource; context: SourceCheckRunContext; resolve: (value?: SourceCheckOutcome) => void }> = [];
  const session = new SourceCheckSession({
    runner: {
      checkSource: (item: BookSource, _options, context: SourceCheckRunContext): Promise<SourceCheckOutcome | undefined> =>
        new Promise<SourceCheckOutcome | undefined>((resolve): void => {
          pending.push({ source: item, context, resolve });
        }),
    },
  });
  const a = source('https://route-leave-a.example/');
  const b = source('https://route-leave-b.example/');
  session.open([a.sourceId, b.sourceId], [a, b]);
  session.attachView();
  const run = session.start();
  for (let attempt = 0; attempt < 100 && pending.length < 2; attempt++) await setImmediate();
  assert.equal(pending.length, 2);
  assert.equal(session.snapshot().running, true);

  // Same-page close detaches the sheet view only: dispatch stays current for reopening.
  session.detachView();
  assert.equal(session.snapshot().running, true);
  assert.equal(session.snapshot().presentationAttached, false);
  assert.equal(pending[0].context.isCurrent(), true);
  assert.equal(pending[1].context.isCurrent(), true);

  // Route leave calls stop(): dispatch is fenced and late results cannot advance the run.
  session.stop();
  const stopped = session.snapshot();
  assert.equal(stopped.running, false);
  assert.equal(stopped.lastStopReason, 'user_stop');
  assert.equal(pending[0].context.isCurrent(), false);
  assert.equal(pending[1].context.isCurrent(), false);
  pending[0].resolve(undefined);
  pending[1].resolve(undefined);
  await run;
  assert.equal(session.snapshot().summary.done, 0);
  assert.equal(session.snapshot().running, false);
});

test('system back route leave stops a running check even after detach and tools mode reports back-preview blocking', () => {
  const surface = readEts('features/source/ui/SourceJourneySurface.ets');
  assert.match(surface,
    /const back = \(\): boolean => \{\s*if \(this\.consumeBack\(\)\) return true;\s*this\.stopCheckOnRouteLeave\(\);\s*return false;\s*\};/);
  assert.match(surface,
    /private host\(\): SourceOrchestrator \| undefined \{\s*const host = this\.showingTools \? this\.presentation\.tools\(this\.identity\) : this\.presentation\.management\(this\.identity\);\s*if \(host !== undefined\) this\.retainedHost = host;\s*return host;\s*\}/);
  assert.match(surface,
    /aboutToDisappear\(\): void \{\s*this\.mounted = false;\s*this\.stopCheckOnRouteLeave\(\);\s*this\.retainedHost = undefined;/);
  assert.doesNotMatch(surface, /if \(!this\.showingTools\) \{/);
  assert.match(surface,
    /private publishBack\(\): void \{\s*this\.onBackPreviewBlocked\(this\.pane !== 'catalog' \|\| this\.grouping\.groupPanel \|\|\s*this\.grouping\.quickGroupCreateOpen \|\| this\.editingGroup !== undefined \|\| this\.subscriptionDialogOpen \|\|\s*this\.more \|\| this\.grouping\.batch \|\| this\.rowActionSource !== undefined \|\| this\.pendingDelete !== undefined \|\|\s*this\.checkPanel\.isOpen\(\) \|\| this\.login !== undefined\);\s*\}/);
  assert.match(surface,
    /if \(this\.showingTools\) this\.onToolsTemporaryBackBridge\?\.\(undefined, this\.identity\);\s*else this\.onTemporaryBackBridge\(undefined, this\.identity\);\s*this\.onBackPreviewBlocked\(false\);/);
});

test('sync, rules and settings surfaces wire back consumption and recovery chrome gates', () => {
  const sync = readEts('features/sync/ui/SyncSurface.ets');
  assert.match(sync, /onBackConsumer: \(handler: \(\(\) => boolean\) \| undefined\): void => \{ this\.remoteBack = handler; \}/);
  assert.match(sync, /if \(this\.remoteBack\?\.\(\) === true\) return; this\.onBack\(\);/);

  const rules = readEts('features/settings/ui/RulesManagementPage.ets');
  assert.match(rules, /ReaderDialogHost\(\{[\s\S]{0,260}?overlayChromeToken: `rules-dialog:\$\{this\.identity\}`, overlayChromeOwner: 'rules-management'/);

  const settings = readEts('features/settings/ui/SettingsPage.ets');
  assert.match(settings,
    /if \(route === 'settings-general' && \(this\.cacheCleanup\?\.operation\.canRetry === true \|\|\s*\(this\.cacheCleanup\?\.busy === true && \(this\.cacheCleanup\?\.operation\.generation \?\? 0\) > 0 &&\s*\(this\.cacheCleanup\?\.confirmation === 'unknown' \|\| this\.cacheCleanup\?\.confirmation === 'undispatched'\)\)\)\)/);
});
