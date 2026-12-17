import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  READING_COMMON_SPECIFIERS,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

// ArkUI trailing-closure syntax and decorators are not executable under Node.
// Strip only the view declarations/build methods and keep the form logic verbatim.
function hostLogic(source: string): string {
  return source
    .replace(/^  (?:@\w+\r?\n  (?:private )?\w+\([^\r\n)]*\)|build\(\)) \{(?:[^\r\n]*\}|\r?\n[\s\S]*?^  \})\r?$/gm, '')
    .replace(/@Component\s+(export\s+)?struct\s+(\w+)/g, '$1class $2')
    .replace(/^([ \t]*)(?:@\w+(?:\([^)\n]*\))?[ \t]*)+/gm, '$1');
}

interface GatewayHooks {
  config: () => Promise<Record<string, unknown>>;
  test: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  save: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  resume: (args: Record<string, unknown>) => Promise<boolean>;
}
const gatewayHooks: Partial<GatewayHooks> = {};
const gatewayCalls: Array<{ method: string; args: Record<string, unknown> }> = [];
(globalThis as Record<string, unknown>)['__wb12WebDavHooks'] = gatewayHooks;
(globalThis as Record<string, unknown>)['__wb12WebDavCalls'] = gatewayCalls;

const SYNC_GATEWAY_STUB = `
  export class SyncGateway {
    constructor() {
      this.library = {
        libraryBackupConfiguration: async () => {
          const hooks = globalThis.__wb12WebDavHooks;
          const calls = globalThis.__wb12WebDavCalls;
          calls.push({ method: 'config', args: {} });
          if (hooks && hooks.config) return hooks.config();
          return { url: '', user: '', directory: '', allowInsecureTls: false };
        },
      };
    }
    async testConnection(url, user, password, directory, current, allowInsecureTls) {
      const hooks = globalThis.__wb12WebDavHooks;
      globalThis.__wb12WebDavCalls.push({ method: 'test', args: { url, user, password, directory, allowInsecureTls } });
      if (hooks && hooks.test) return hooks.test({ url, user, password, directory, current, allowInsecureTls });
      return { ok: true, note: '连接成功' };
    }
    async saveConfig(url, user, password, backupPassword, directory, _unused, current, allowInsecureTls) {
      const hooks = globalThis.__wb12WebDavHooks;
      globalThis.__wb12WebDavCalls.push({
        method: 'save', args: { url, user, password, backupPassword, directory, allowInsecureTls },
      });
      if (hooks && hooks.save) return hooks.save({ url, user, password, backupPassword, directory, current, allowInsecureTls });
      return { ok: true };
    }
    async resumeLibraryConfiguration(pendingId, current, url, user, password, backupPassword, directory, allowInsecureTls) {
      const hooks = globalThis.__wb12WebDavHooks;
      globalThis.__wb12WebDavCalls.push({
        method: 'resume', args: { pendingId, url, user, password, backupPassword, directory, allowInsecureTls },
      });
      if (hooks && hooks.resume) return hooks.resume({ pendingId, current, url, user, password, backupPassword, directory, allowInsecureTls });
      return true;
    }
  }
`;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
  },
  suffixes: {
    '/PageBackBar': 'export function PageBackBar() {}',
    '/ReaderSecondaryChrome': 'export class ReaderSecondaryChrome {}',
    '/ReaderButton': 'export function ReaderButton() {}',
    '/ReaderFormField': 'export function ReaderFormField() {}',
    '/ReaderFormRow': 'export function ReaderFormRow() {}',
    '/ReaderToggle': 'export function ReaderToggle() {}',
    '/ReaderPageState': 'export function ReaderPageState() {}',
    '/ReaderStandardPage': 'export function ReaderStandardPage() {}',
    '/CategorySection': 'export function CategorySection() {}',
    '/ReaderEditingVisibility': 'export class ReaderEditingVisibility {}',
    '/ReaderAppColors': 'export function readerAppColor() { return ""; }',
    '/ReaderTypography': `export const TYPE_SYNC_ROW_LABEL = { fontFamily: '', fontWeight: 0, fontSizeFp: 12, lineHeightFp: 18 };
      export function readerLineHeightFp(value) { return value; }`,
    '/ReaderTokens': 'export const TOK_BORDER_W = 1; export const TOK_SPACE_MD = 12; export const TOK_SPACE_SM = 8;',
    '/ReaderPageShell': 'export function readerPageAreaLength(value) { return value; }',
    '/ReaderTransientFeedback': `export class ReaderTransientFeedback {
      constructor() { this.messages = []; }
      reset() { this.messages = []; }
      show(_context, payload, _current) { this.messages.push(payload); }
    }`,
    '/SyncGateway': SYNC_GATEWAY_STUB,
    '/SyncWebDavCodec': `export function canReuseSavedWebDavBackupPassword(url, user, savedUrl, savedUser, hasSaved) {
      return hasSaved && url === savedUrl && user === savedUser;
    }`,
  },
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') return undefined;
    if (!parsed.pathname.endsWith('/ReaderWebDavConfigPage.ets')) return undefined;
    const raw = readFileSync(fileURLToPath(parsed), 'utf8');
    return {
      format: 'module',
      source: stripTypeScriptTypes(hostLogic(raw), { mode: 'strip', sourceUrl: parsed.href }),
      shortCircuit: true,
    };
  },
});

const { WebDavConfigurationForm } = await import(
  '../../entry/src/main/ets/features/sync/ui/ReaderWebDavConfigPage.ets'
);
hooks.deregister();

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((res): void => { resolve = res; });
  return { promise, resolve };
}

function reset(): void {
  gatewayCalls.length = 0;
  delete gatewayHooks.config;
  delete gatewayHooks.test;
  delete gatewayHooks.save;
  delete gatewayHooks.resume;
}

function createForm(): {
  form: InstanceType<typeof WebDavConfigurationForm>;
  busy: boolean[];
  saved: number;
  canceled: number;
} {
  const form = new WebDavConfigurationForm();
  const state = { busy: [] as boolean[], saved: 0, canceled: 0 };
  form.onBusy = (busy: boolean): void => { state.busy.push(busy); };
  form.onSaved = (): void => { state.saved += 1; };
  form.onCancel = (): void => { state.canceled += 1; };
  form.formActive = true;
  return {
    form,
    get busy() { return state.busy; },
    get saved() { return state.saved; },
    get canceled() { return state.canceled; },
  } as never;
}

test('WB12 WebDAV: load marks busy, populates saved fields and releases busy only for the current revision', async () => {
  reset();
  const pending = deferred<Record<string, unknown>>();
  gatewayHooks.config = (): Promise<Record<string, unknown>> => pending.promise;
  const harness = createForm();
  const form = harness.form;
  form.aboutToAppear();
  assert.deepEqual(harness.busy, [true]);
  assert.equal(form.loading, true);

  pending.resolve({
    url: 'https://dav.example.test', user: 'reader', directory: '/Reader',
    allowInsecureTls: true, pendingConfigId: 'pending-1', configNeedsOriginal: false,
  });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(form.loading, false);
  assert.deepEqual(harness.busy, [true, false]);
  assert.equal(form.url, 'https://dav.example.test');
  assert.equal(form.user, 'reader');
  assert.equal(form.directory, '/Reader');
  assert.equal(form.allowInsecureTls, true);
  assert.equal(form.pendingId, 'pending-1');
  assert.equal(form.savedUrl, 'https://dav.example.test');
  assert.equal(form.hasSavedBackupPassword, true);
  form.aboutToDisappear();
});

test('WB12 WebDAV: retire invalidates an in-flight load and releases busy, then reactivation reloads', async () => {
  reset();
  const first = deferred<Record<string, unknown>>();
  const second = deferred<Record<string, unknown>>();
  let loadCount = 0;
  gatewayHooks.config = (): Promise<Record<string, unknown>> => {
    loadCount += 1;
    return loadCount === 1 ? first.promise : second.promise;
  };
  const harness = createForm();
  const form = harness.form;
  form.aboutToAppear();
  assert.deepEqual(harness.busy, [true]);

  // The page goes inactive while the first load is still pending.
  form.formActive = false;
  form.retire();
  assert.deepEqual(harness.busy, [true, false]);
  assert.equal(form.loading, true, 'retire does not fabricate a loaded state for the inactive form');

  // The stale reply must not populate the retired form or touch busy again.
  first.resolve({ url: 'https://stale.example.test', user: 'stale', directory: '', allowInsecureTls: false });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(form.url, '');
  assert.equal(form.user, '');
  assert.deepEqual(harness.busy, [true, false]);

  // Reactivation bumps the revision and starts a fresh load.
  form.formActive = true;
  form.retire();
  assert.deepEqual(harness.busy, [true, false, true]);
  assert.equal(loadCount, 2);
  second.resolve({ url: 'https://fresh.example.test', user: 'fresh', directory: '/Fresh', allowInsecureTls: false });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(form.url, 'https://fresh.example.test');
  assert.equal(form.user, 'fresh');
  assert.equal(form.loading, false);
  assert.deepEqual(harness.busy, [true, false, true, false]);
  form.aboutToDisappear();
});

test('WB12 WebDAV: save keeps busy until the current reply, clears secrets and ignores a retired reply', async () => {
  reset();
  const saveReply = deferred<Record<string, unknown>>();
  gatewayHooks.config = async () => ({
    url: 'https://dav.example.test', user: 'reader', directory: '/Reader', allowInsecureTls: false,
  });
  gatewayHooks.save = (): Promise<Record<string, unknown>> => saveReply.promise;
  const harness = createForm();
  const form = harness.form;
  form.aboutToAppear();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(harness.busy, [true, false]);
  form.password = 'secret';
  form.backupPassword = 'backup-secret';

  const submitting = form.submit('save');
  assert.equal(form.action, 'save');
  assert.deepEqual(harness.busy, [true, false, true]);
  assert.equal(form.ready(), false, 'fields are locked while saving');
  await form.submit('test');
  assert.equal(gatewayCalls.filter(call => call.method === 'test').length, 0,
    'a second action cannot dispatch while one is in flight');

  saveReply.resolve({ ok: true });
  await submitting;
  assert.equal(form.action, undefined);
  assert.equal(form.password, '');
  assert.equal(form.backupPassword, '');
  assert.equal(harness.saved, 1);
  assert.deepEqual(harness.busy, [true, false, true, false]);

  // A reply arriving after the page retired must not report saved or busy again.
  const lateReply = deferred<Record<string, unknown>>();
  gatewayHooks.save = (): Promise<Record<string, unknown>> => lateReply.promise;
  form.url = 'https://second.example.test';
  const late = form.submit('save');
  form.formActive = false;
  form.retire();
  const busyAfterRetire = [...harness.busy];
  lateReply.resolve({ ok: true });
  await late;
  assert.equal(harness.saved, 1, 'a retired save reply must not call onSaved');
  assert.deepEqual(harness.busy, busyAfterRetire, 'a retired reply must not toggle busy');
  assert.equal(form.password, '');
  form.aboutToDisappear();
});

test('WB12 WebDAV: connection test reports the current result and releases busy; inactive form refuses to dispatch', async () => {
  reset();
  const testReply = deferred<Record<string, unknown>>();
  gatewayHooks.config = async () => ({
    url: 'https://dav.example.test', user: 'reader', directory: '/Reader', allowInsecureTls: true,
  });
  gatewayHooks.test = (): Promise<Record<string, unknown>> => testReply.promise;
  const harness = createForm();
  const form = harness.form;
  form.aboutToAppear();
  await new Promise<void>(resolve => setImmediate(resolve));
  form.password = 'secret';
  const testing = form.submit('test');
  assert.deepEqual(gatewayCalls.filter(call => call.method === 'test').map(call => call.args.allowInsecureTls), [true]);
  testReply.resolve({ ok: false, error: '认证失败' });
  await testing;
  assert.equal(form.action, undefined);
  assert.deepEqual(harness.busy, [true, false, true, false]);
  assert.equal(harness.saved, 0);
  assert.equal(harness.canceled, 0);
  assert.deepEqual(
    (form as unknown as { feedback: { messages: Array<{ message: string }> } }).feedback.messages,
    [{ message: '认证失败' }],
  );

  // Once inactive, ready() is false and submit must not dispatch another request.
  form.formActive = false;
  form.retire();
  const before = gatewayCalls.length;
  await form.submit('test');
  assert.equal(gatewayCalls.length, before, 'an inactive form must not dispatch a test connection');
  form.aboutToDisappear();
});
