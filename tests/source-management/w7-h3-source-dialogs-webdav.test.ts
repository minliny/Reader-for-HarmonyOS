import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readerDialogBodyMaxHeight, readerDialogStacksActions } from '../../entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_ABILITY_KIT_STUB,
  STRICT_HILOG_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  createStrictPerformanceKitStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import {
  STRICT_HARMONY_PREFERENCES_STUB,
  resetStrictHarmonyPreferences,
} from '../helpers/strict-harmony-preferences-stub.ts';

const warnings: string[] = [];
const secrets = new Map<string, Uint8Array>();
const globals = globalThis as Record<string, unknown>;
globals['__w7h3Warnings'] = warnings;
const decodeAlias = (tags: Map<number, Uint8Array>): string => new TextDecoder().decode(tags.get(1));
const assetError = (code: number): Error => Object.assign(new Error('AssetStore fixture'), { code });
globals['__w7h3Asset'] = {
  query(tags: Map<number, Uint8Array>): Map<number, Uint8Array>[] {
    const bytes = secrets.get(decodeAlias(tags));
    if (bytes === undefined) throw assetError(24000002);
    return [new Map([[2, bytes]])];
  },
  add(tags: Map<number, Uint8Array>): void {
    const alias = decodeAlias(tags);
    if (secrets.has(alias)) throw assetError(24000003);
    secrets.set(alias, Uint8Array.from(tags.get(2)!));
  },
  remove(tags: Map<number, Uint8Array>): void {
    if (!secrets.delete(decodeAlias(tags))) throw assetError(24000002);
  },
  sha256(bytes: Uint8Array): Uint8Array { return createHash('sha256').update(bytes).digest(); },
};

const hooks = registerStrictHarmonyHooks({
  specifiers: new Map<string, string>([
    ...Object.entries(READING_COMMON_SPECIFIERS),
    ['@kit.PerformanceAnalysisKit', createStrictPerformanceKitStub({ warnSpyGlobal: '__w7h3Warnings' })],
    ['@kit.AbilityKit', STRICT_ABILITY_KIT_STUB],
    ['@ohos.hilog', STRICT_HILOG_STUB],
    ['@ohos.url', STRICT_OHOS_URL_STUB],
    ['@ohos.file.fs', createStrictHarmonyFsStub()],
    ['@ohos.data.preferences', STRICT_HARMONY_PREFERENCES_STUB],
    ['@ohos.app.ability.common', 'export default {};'],
    ['@ohos.file.picker', 'export default {};'],
    ['@ohos.file.statvfs', 'export default {};'],
    ['@ohos.zlib', 'export default {};'],
    ['../../../platform/network/HttpExecuteHost', 'export class HttpExecuteHost { static instance = {}; }'],
    ['@ohos.security.asset', `
      export default {
        Tag: { ALIAS: 1, SECRET: 2, ACCESSIBILITY: 3, CONFLICT_RESOLUTION: 4, RETURN_TYPE: 5 },
        Accessibility: { DEVICE_POWERED_ON: 0 },
        ConflictResolution: { THROW_ERROR: 0 },
        ReturnType: { ALL: 0 },
        ErrorCode: { NOT_FOUND: 24000002, DUPLICATED: 24000003 },
        async query(tags) { return globalThis.__w7h3Asset.query(tags); },
        async add(tags) { globalThis.__w7h3Asset.add(tags); },
        async remove(tags) { globalThis.__w7h3Asset.remove(tags); },
      };
    `],
    ['@ohos.security.cryptoFramework', `export default { createMd() {
      let bytes;
      return { async update(input) { bytes = input.data; },
        async digest() { return { data: globalThis.__w7h3Asset.sha256(bytes) }; } };
    } };`],
    ['@ohos.util', STRICT_OHOS_UTIL_STUB],
    ['../../../app/ReaderRuntimeOwner',
      'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner !== undefined && owner.live === true; } }'],
  ]),
});

const { WebDavConfiguration, WebDavJournalCorruptError } = await import(
  '../../entry/src/main/ets/features/sync/application/WebDavConfiguration.ts'
);
const { WebDavRecordFormatError } = await import(
  '../../entry/src/main/ets/features/sync/application/WebDavCredentialStore.ts'
);
const { SyncLibraryBackupCoordinator } = await import(
  '../../entry/src/main/ets/features/sync/application/SyncLibraryBackupCoordinator.ts'
);
hooks.deregister();

const INTENT_FILE = 'reader-webdav-config-intent-v1.json';
const HEAD_FILE = 'reader-webdav-config-head-v1.json';
const RETIRED_INTENT = JSON.stringify({ version: 1, cleared: true });

function readEts(relPath: string): string {
  return readFileSync(fileURLToPath(new URL(`../../entry/src/main/ets/${relPath}`, import.meta.url)), 'utf8');
}

async function withTempDir(t: TestContext, prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('#7 WebDAV: a 0-byte config intent retires in place instead of quarantining and blocking the first open', async (t) => {
  resetStrictHarmonyPreferences();
  secrets.clear();
  warnings.length = 0;
  const filesDir = await withTempDir(t, 'w7h3-empty-intent-');
  const store = new WebDavConfiguration();
  store.attachContext({ filesDir } as never);
  const intentPath = join(filesDir, INTENT_FILE);
  await writeFile(intentPath, '', 'utf8');

  assert.equal(await store.loadConfigIntent(), undefined, '0-byte intent must be treated as a retired empty intent');
  assert.equal(await readFile(intentPath, 'utf8'), RETIRED_INTENT);
  assert.equal((await readdir(filesDir)).some((name) => name.startsWith(`${INTENT_FILE}.corrupt.`)), false,
    '0-byte historical intent must not be quarantined as corrupt evidence');
  assert.ok(warnings.some((line) => line.startsWith('WEBDAV_CONFIG_LOAD_FAIL') &&
    line.includes('empty_config_intent_retired') && line.includes('bytes=0')),
    'retiring a 0-byte intent must be recorded through the standard load-failure log');
});

test('#7 WebDAV: a non-empty corrupt config intent still quarantines with WebDavJournalCorruptError', async (t) => {
  resetStrictHarmonyPreferences();
  secrets.clear();
  warnings.length = 0;
  const filesDir = await withTempDir(t, 'w7h3-corrupt-intent-');
  const store = new WebDavConfiguration();
  store.attachContext({ filesDir } as never);
  const intentPath = join(filesDir, INTENT_FILE);
  await writeFile(intentPath, '{not-json', 'utf8');

  await assert.rejects(() => store.loadConfigIntent(), (error: unknown) => error instanceof WebDavJournalCorruptError);
  assert.equal(existsSync(intentPath), false);
  assert.ok((await readdir(filesDir)).some((name) => name.startsWith(`${INTENT_FILE}.corrupt.`)));
  assert.ok(warnings.some((line) => line.includes('corrupt_config_intent')));
});

test('#7 WebDAV: save() overwrites a legacy head whose previous record hash no longer matches instead of deadlocking', async (t) => {
  resetStrictHarmonyPreferences();
  secrets.clear();
  const filesDir = await withTempDir(t, 'w7h3-stale-head-');
  const store = new WebDavConfiguration();
  store.attachContext({ filesDir } as never);
  const configA = { url: 'https://dav.example/a', user: 'reader', password: 'pw-a', backupPassword: 'backup-a', directory: '/A' };
  const configB = { url: 'https://dav.example/b', user: 'reader', password: 'pw-b', backupPassword: 'backup-b', directory: '/B' };
  const opA = 'aaaabbbb-0000-4000-8000-000000000020';
  const opB = 'aaaabbbb-0000-4000-8000-000000000021';
  await store.save(configA, undefined, undefined, opA);

  // Simulate an orphaned head binding: same operationId but a payload hash with no matching ciphertext.
  const headPath = join(filesDir, HEAD_FILE);
  await writeFile(headPath, JSON.stringify({ version: 1, operationId: opA, payloadHash: 'c'.repeat(64) }), 'utf8');
  warnings.length = 0;

  await store.save(configB, undefined, undefined, opB);
  assert.ok(warnings.some((line) => line.includes('finish_previous_head_mismatch')),
    'stale previous head binding must be recorded and cleaned up rather than throwing');
  assert.equal(await readFile(join(filesDir, INTENT_FILE), 'utf8'), RETIRED_INTENT);
  const loaded = await store.load();
  assert.equal(loaded?.url, configB.url);
  assert.equal(loaded?.directory, configB.directory);
});

test('#7 WebDAV: coordinator retries reconcile once after WebDavJournalCorruptError and rethrows other failures', async () => {
  const owner = { live: true, getUIAbilityContext: () => { throw new Error('no ability context'); } };
  let reconcileCalls = 0;
  const retryCredentials = {
    async reconcileConfigIntent() {
      reconcileCalls += 1;
      if (reconcileCalls === 1) throw new WebDavJournalCorruptError('WebDAV 配置待确认记录已损坏并隔离，请核对后再试');
      return undefined;
    },
    async loadSerializedState() { return { config: null }; },
  };
  warnings.length = 0;
  const coordinator = new SyncLibraryBackupCoordinator(owner as never, retryCredentials as never);
  const config = await coordinator.libraryBackupConfiguration();
  assert.equal(reconcileCalls, 2, 'corrupt intent reconcile must be retried exactly once');
  assert.equal(config.configured, false);
  assert.equal(config.url, '');
  assert.ok(warnings.some((line) => line.includes('retrying reconcile once')));

  let nonRetryCalls = 0;
  const failingCredentials = {
    async reconcileConfigIntent() {
      nonRetryCalls += 1;
      throw new Error('RECONCILE_UNAVAILABLE');
    },
    async loadSerializedState() { return { config: null }; },
  };
  const failing = new SyncLibraryBackupCoordinator(owner as never, failingCredentials as never);
  await assert.rejects(() => failing.libraryBackupConfiguration(), /RECONCILE_UNAVAILABLE/);
  assert.equal(nonRetryCalls, 1, 'only WebDavJournalCorruptError is retried');
});

test('#7 WebDAV: coordinator degrades unreadable state and intent payloads to the unconfigured form', async () => {
  const owner = { live: true, getUIAbilityContext: () => { throw new Error('no ability context'); } };
  let loadCalls = 0;
  const formatErrorCredentials = {
    async reconcileConfigIntent() { return undefined; },
    async loadSerializedState() {
      loadCalls += 1;
      throw loadCalls === 1 ? new SyntaxError('Unexpected end of JSON input') : new WebDavRecordFormatError('head_binding_mismatch');
    },
  };
  warnings.length = 0;
  const coordinator = new SyncLibraryBackupCoordinator(owner as never, formatErrorCredentials as never);
  for (const attempt of [1, 2]) {
    const config = await coordinator.libraryBackupConfiguration();
    assert.equal(config.configured, false, `state read failure ${attempt} must fall back to unconfigured`);
    assert.equal(config.url, '');
    assert.equal(config.user, '');
    assert.equal(config.providerIdentity, undefined);
  }
  assert.ok(warnings.filter((line) => line.includes('falling back to unconfigured')).length >= 2);

  const pending = {
    version: 1, operationId: 'aaaabbbb-0000-4000-8000-000000000030', payloadHash: 'a'.repeat(64), phase: 'prepared',
  };
  const unreadablePayloadCredentials = {
    async reconcileConfigIntent() { return pending; },
    async loadSerializedState() { return { config: null }; },
    async canContinueConfigIntent() { throw new SyntaxError('Unexpected end of JSON input'); },
  };
  warnings.length = 0;
  const pendingCoordinator = new SyncLibraryBackupCoordinator(owner as never, unreadablePayloadCredentials as never);
  const pendingConfig = await pendingCoordinator.libraryBackupConfiguration();
  assert.equal(pendingConfig.pendingConfigId, pending.operationId);
  assert.equal(pendingConfig.configNeedsOriginal, true);
  assert.ok(warnings.some((line) => line.includes('config intent payload unreadable')));

  let thrownCalls = 0;
  const failingContinue = {
    async reconcileConfigIntent() { return pending; },
    async loadSerializedState() { return { config: null }; },
    async canContinueConfigIntent() { thrownCalls += 1; throw new Error('CONTINUE_UNAVAILABLE'); },
  };
  const failing = new SyncLibraryBackupCoordinator(owner as never, failingContinue as never);
  await assert.rejects(() => failing.libraryBackupConfiguration(), /CONTINUE_UNAVAILABLE/);
  assert.equal(thrownCalls, 1);
});

test('#8 login overlay migrates to ReaderDialogSurface and drops the bounded List/LazyForEach body', () => {
  const overlay = readEts('features/source/ui/SourceLoginOverlay.ets');
  assert.match(overlay, /import \{ DialogActionView, ReaderDialogSurface \} from '\.\.\/\.\.\/\.\.\/ui\/surfaces\/ReaderDialogSurface';/);
  assert.match(overlay, /ReaderDialogSurface\(\{\s*specId: 'json-import',\s*containerWidthVp: this\.containerWidthVp,\s*title: '登录书源',\s*showCloseButton: true,/);
  assert.match(overlay, /actions: this\.dialogActions\(\),/);
  assert.match(overlay, /body: \(\): void => \{ this\.loginFormBody\(\); \},/);
  assert.match(overlay, /private dialogActions\(\): DialogActionView\[\] \{/);
  assert.doesNotMatch(overlay, /\bList\s*\(/);
  assert.doesNotMatch(overlay, /LazyForEach/);
  assert.doesNotMatch(overlay, /constraintSize\(\{ maxHeight: '60%' \}\)/);
  assert.doesNotMatch(overlay, /ReaderArrayDataSource|indexedListRows/);
  assert.match(overlay, /Column\(\{ space: 10 \}\) \{[\s\S]*?ForEach\(this\.state\.fields,/);
  assert.match(overlay, /ReaderInlineSelect\(\{[\s\S]*?controlWidth: 180, maxTriggerWidthVp: 180,/);
  assert.doesNotMatch(overlay, /\.borderRadius\(14\)/);
});

test('#8 SourceOrchestrator pushes submitting login form snapshots at submit start and end', () => {
  const orchestrator = readEts('features/source/application/SourceOrchestrator.ts');
  assert.match(orchestrator, /readonly loginForm\?: SourceLoginFormState;/);
  assert.match(orchestrator, /private loginForm: SourceLoginFormState \| undefined = undefined;/);
  assert.match(orchestrator,
    /const values = this\.loginSession\.beginSubmit\(form\.sourceId, form\.generation\);\s*this\.loginForm = this\.loginSession\.snapshot\(\);\s*this\.publishSnapshot\(\);/);
  assert.match(orchestrator,
    /if \(active\(\)\) \{\s*this\.loginForm = this\.loginSession\.finishSubmit\(form\.sourceId, form\.generation, loginError\);\s*this\.publishSnapshot\(\);\s*\}/);
  assert.match(orchestrator, /loginForm: this\.loginForm,/);
  assert.match(orchestrator,
    /loginValue\(form: SourceLoginFormState, name: string, value: string\): SourceLoginFormState \{\s*const next = this\.loginSession\.setValue\(form\.sourceId, form\.generation, name, value\);\s*this\.loginForm = next;\s*return next;\s*\}/);
  assert.match(orchestrator,
    /cancelLogin\(\): void \{\s*this\.loginSession\.retire\(\);\s*this\.loginForm = undefined;\s*this\.publishSnapshot\(\);\s*\}/);

  const surface = readEts('features/source/ui/SourceJourneySurface.ets');
  assert.match(surface,
    /const liveLogin = this\.snapshot\(\)\.loginForm;\s*if \(liveLogin !== undefined && this\.login !== undefined &&\s*liveLogin\.sourceId === this\.login\.sourceId && liveLogin\.generation === this\.login\.generation\) \{\s*this\.login = liveLogin;\s*\}/);
});

test('#10 SourceJourneySurface: compact form dialogs, full-width segmented selector and pane-bounded hosts', () => {
  const surface = readEts('features/source/ui/SourceJourneySurface.ets');
  assert.equal((surface.match(/specId: 'json-import'/g) ?? []).length, 3);
  assert.doesNotMatch(surface, /subscriptionDialogFieldWidth/);
  assert.doesNotMatch(surface, /specId: 'source-group-editor'|specId: 'source-subscription-transfer'/);
  assert.match(surface, /import \{ ReaderSegmentedControl \} from '\.\.\/\.\.\/\.\.\/ui\/controls\/ReaderSegmentedControl';/);
  assert.match(surface,
    /ReaderSegmentedControl\(\{\s*options: \['书源', '替换规则'\],\s*optionIds: \['source', 'replace'\],\s*controlWidth: -1,\s*selectedIndex: this\.subscriptions\.replacementSubscription \? 1 : 0,\s*inputIdentity: `source-subscription-type:\$\{this\.identity\}`,/);
  assert.equal((surface.match(/host: this\.dialogBounds\(\),/g) ?? []).length, 5);
  assert.match(surface, /import \{ ReaderRectVp, readerInteractiveSafeBottom, readerStableInteractiveSafeBottom,/);
  assert.match(surface, /private dialogBounds\(\): ReaderRectVp \| undefined \{\s*if \(!\(this\.dialogWidth > 0 && this\.dialogHeight > 0\)\) return undefined;\s*return new ReaderRectVp\(this\.dialogOriginX, this\.dialogOriginY, this\.dialogWidth, this\.dialogHeight\);\s*\}/);
  assert.match(surface, /\.onAreaChange\(\(_old: Area, next: Area\): void => \{\s*const width = readerPageAreaLength\(next\.width\);\s*const height = readerPageAreaLength\(next\.height\);\s*const originX = readerPageAreaLength\(next\.globalPosition\.x\);\s*const originY = readerPageAreaLength\(next\.globalPosition\.y\);/);
  for (const id of ['reader-source-v9-group-name', 'reader-source-filter-group-name']) {
    assert.match(surface,
      new RegExp(`TextInput\\(\\{[^}]*\\}\\)\\s*\\.id\\('${id}'\\)\\s*\\.enabled\\(!this\\.busy\\)\\s*\\.width\\('100%'\\)\\s*\\.height\\(resolveSourceControlHeight\\('formInput', this\\.fontScale\\)\\)`));
  }
  assert.match(surface,
    /TextInput\(\{ text: this\.subscriptions\.subscriptionName, placeholder: '请输入订阅名称' \}\)\s*\.enabled\(!this\.subscriptionEditorBusy\(\)\)\s*\.width\('100%'\)\s*\.height\(resolveSourceControlHeight\('formInput', this\.fontScale\)\)/);
  assert.match(surface,
    /TextInput\(\{ text: this\.subscriptions\.subscriptionUrl, placeholder: 'https:\/\/…' \}\)\s*\.enabled\(!this\.subscriptionEditorBusy\(\)\)\s*\.width\('100%'\)\s*\.height\(resolveSourceControlHeight\('formInput', this\.fontScale\)\)/);
  assert.equal((surface.match(/closeEnabled: !this\.busy,\s*onClose: \(\): void => \{ if \(!this\.busy\) this\.close(?:GroupEditor|QuickGroupCreate)\(\); \},/g) ?? []).length, 2);
  assert.equal((surface.match(/closeEnabled: !this\.subscriptionEditorBusy\(\),\s*onClose: \(\): void => \{ if \(!this\.subscriptionEditorBusy\(\)\) this\.closeSubscriptionEditor\(\); \},/g) ?? []).length, 1);
});

test('#10 sweep: SourceCheckSheet narrows status badges and ReaderDialogSurface stacks 3 actions / balances centered close headers', () => {
  const sheet = readEts('features/source/ui/SourceCheckSheet.ets');
  assert.match(sheet, /minWidth: this\.compactStatusBadge\(\) \? 72 : 84,/);
  assert.match(sheet,
    /private compactStatusBadge\(\): boolean \{\s*this\.metricsRevision;\s*const width = ReaderWindowCoordinator\.metrics\(\)\.windowRect\.width;\s*return !this\.row\.enabled \|\| this\.fontScale >= 1\.15 \|\| \(width > 0 && width < 360\);\s*\}/);

  const dialog = readEts('ui/surfaces/ReaderDialogSurface.ets');
  assert.match(dialog,
    /private stackActions\(\): boolean \{\s*return readerDialogStacksActions\(this\.spec\(\)\.actionsLayout === 'stack', this\.fontScale\(\), this\.actions\.length,\s*this\.actions\.length >= 3 \? this\.resolvedCardWidth\(\) : 0\);\s*\}/);
  assert.equal(readerDialogStacksActions(true, 1, 2, 360), true, 'explicit stack layout');
  assert.equal(readerDialogStacksActions(false, 1.6, 2, 360), true, 'two actions stack from 1.6×');
  assert.equal(readerDialogStacksActions(false, 1.599, 2, 359), false, 'narrow width does not stack two actions');
  assert.equal(readerDialogStacksActions(false, 1.15, 3, 360), true, 'three actions stack from 1.15×');
  assert.equal(readerDialogStacksActions(false, 1.149, 3, 359), true, 'three actions stack below 360vp');
  assert.equal(readerDialogStacksActions(false, 1.149, 3, 360), false, 'three actions fit at 360vp below 1.15×');
  assert.match(dialog,
    /private resolvedCardWidth\(\): number \{\s*if \(this\.readerWindowMetricsRevision < 0\) return 0;\s*return this\.resolvedFrame\(\)\.width;\s*\}/);
  assert.match(dialog,
    /if \(this\.spec\(\)\.headerTextAlign === TextAlign\.Center\) \{\s*Row\(\)\.width\(32\)\.height\(32\)\.flexShrink\(0\);\s*\}\s*Text\(this\.title\)/);
  assert.equal(readerDialogBodyMaxHeight(432, 1.0, 19, 26, 12, 12, 44, 20, 2, false, 333.7), 272);
  assert.equal(readerDialogBodyMaxHeight(432, 1.6, 19, 26, 12, 12, 44, 20, 2, false, 333.7), 148);
  assert.equal(readerDialogBodyMaxHeight(432, 2.0, 19, 26, 12, 12, 44, 20, 2, false, 333.7), 112);
  assert.equal(readerDialogBodyMaxHeight(200, 2.0, 19, 26, 12, 12, 44, 20, 2, false, 333.7), 64);
});
