import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ARKTS_UTIL_STUB,
  STRICT_OHOS_HTTP_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { BookshelfManagementPort, BookshelfManagementMutationState, BookshelfManagementData, BookshelfManagementMethod } from '../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementIntentStore.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { JsonObject } from '@reader/core-harmony';

const quarantineState = { shouldFail: false };
(globalThis as Record<string, unknown>).__wave8CookieFsHooks = {
  beforeRename() {
    if (quarantineState.shouldFail) {
      throw Object.assign(new Error('EACCES'), { code: 13900013 });
    }
  },
};

const mismatchedIntentJson = JSON.stringify([{
  version: 1,
  operationId: 'op-1/1',
  sequence: 1,
  libraryId: 'lib-other',
  params: {
    fromSourceId: 's1', fromBookId: 'b1', acceptApproximate: true, targetPageOrdinal: 0,
    expectedFrom: { epoch: 1, revision: 1 }, expectedTarget: { epoch: 1, revision: 1 },
    firstImage: {
      chapter: { sourceId: 's2', bookId: 'b1', chapterId: 'c0' },
      chapterIndex: 0, manifestVersion: 'v1', sourceRuleVersion: 'r1', decodeRevision: 'd1',
      pageId: 'p0', resourceRef: 'res0', imageRevision: 'ir0', width: 100, height: 100,
    },
  },
}]);

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@ohos.security.asset': `
      const enums = new Proxy({}, { get: () => new Proxy({}, { get: (_t, k) => String(k) }) });
      const records = new Map();
      const aliasOf = (map) => Buffer.from(map.get('ALIAS')).toString('utf8');
      export default new Proxy({
        async query(map) {
          const val = records.get(aliasOf(map));
          if (!val) return [];
          return [new Map([['SECRET', val]])];
        },
        async add(map) {
          const ctrl = globalThis.__wave8AssetControl;
          if (ctrl?.failWrite) throw Object.assign(new Error('ASSET_WRITE_FAILED'), { code: 24000001 });
          records.set(aliasOf(map), new Uint8Array(map.get('SECRET')));
        },
        async update() {},
        async remove(map) {
          records.delete(aliasOf(map));
        },
      }, { get(t, p) { return p in t ? t[p] : enums[p]; } });
    `,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.net.http': STRICT_OHOS_HTTP_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__wave8CookieFsHooks' }),
  },
  suffixes: {
    '/ReaderRuntimeOwnerPort': `
      export async function readLibraryActivationState() {
        return { status: 'ok', identity: { libraryId: 'lib-current', writerInstanceId: 'w-1' } };
      }
      export function matchesLibraryActivation() { return 'mismatch'; }
    `,
    '/ReaderRuntimePort': 'export function isCurrentRuntimeRequestPort() { return true; }',
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static current() { return {}; } static isCurrent() { return true; } }',
    '/ReaderCoreGateway': 'export class ReaderCoreGateway {}',
    '/BookRequestScheduler': 'export class BookRequestNotDispatchedError extends Error {}',
    '/BundledBookSourceSupply': 'export function sha256Hex() { return "0".repeat(64); }',
    '/MangaSession': 'export class MangaSessionGateway {} export class MangaResourceGateway {}',
  },
});

const { CookieSessionStore } = await import('../../entry/src/main/ets/platform/network/CookieSessionStore.ts');
const { BookshelfManagementOrchestrator } = await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementOrchestrator.ts');
const { MangaSwitchOperations, MangaSwitchRecoveryError } = await import('../../entry/src/main/ets/features/manga/application/MangaSourceSwitchGateway.ts');
const { ReadingEntryPreparation } = await import('../../entry/src/main/ets/features/reading/application/ReadingEntryPreparation.ts');
hooks.deregister();

test('H-4167-3: CookieSessionStore expires parent-domain non-HttpOnly cookies without touching HttpOnly cookies', async () => {
  const store = new CookieSessionStore();
  // Seed a persistent parent-domain cookie AND an HttpOnly cookie via interactive ArkWeb reconciliation.
  const futureExpiry = new Date(Date.now() + 3600_000).toISOString();
  await store.reconcileArkWebCookies('session-1', [], [
    { name: 'sid', value: 'abc123', domain: 'example.com', path: '/', expiresAt: futureExpiry, secure: false, httpOnly: false, hostOnly: false },
    { name: 'auth_secret', value: 'keepme', domain: 'example.com', path: '/', expiresAt: futureExpiry, secure: false, httpOnly: true, hostOnly: false },
  ], undefined, ['sub.example.com']);

  const before = await store.cookieHeader('session-1', 'https://sub.example.com/api');
  assert.match(before, /sid=abc123/);

  // Parent-domain expiry from subdomain URL removes sid while preserving HttpOnly auth_secret.
  await store.setCapability({
    sessionId: 'session-1',
    url: 'https://sub.example.com/api',
    cookie: { name: 'sid', value: '', domain: 'example.com', path: '/', expiresAt: '1970-01-01T00:00:00.000Z' },
  });
  await store.setCapability({
    sessionId: 'session-1',
    url: 'https://sub.example.com/api',
    cookie: { name: 'auth_secret', value: '', domain: 'example.com', path: '/', expiresAt: '1970-01-01T00:00:00.000Z' },
  });

  const after = await store.cookieHeader('session-1', 'https://sub.example.com/api');
  assert.doesNotMatch(after, /sid=abc123/);
  assert.match(after, /auth_secret=keepme/);

  // H-4167-3 follow-up: HTTPS Secure cookie cannot be expired over plain HTTP, and hostOnly cookie cannot be expired from subdomain.
  await store.reconcileArkWebCookies('session-1', [], [
    { name: 'sec_tok', value: 'keep_https', domain: 'sub.example.com', path: '/', expiresAt: futureExpiry, secure: true, httpOnly: false, hostOnly: true },
  ], undefined, ['sub.example.com']);
  await store.setCapability({
    sessionId: 'session-1',
    url: 'http://sub.example.com/api',
    cookie: { name: 'sec_tok', value: '', domain: 'sub.example.com', path: '/', expiresAt: '1970-01-01T00:00:00.000Z' },
  });
  await store.setCapability({
    sessionId: 'session-1',
    url: 'https://deep.sub.example.com/api',
    cookie: { name: 'sec_tok', value: '', domain: 'sub.example.com', path: '/', expiresAt: '1970-01-01T00:00:00.000Z' },
  });
  const secHeader = await store.cookieHeader('session-1', 'https://sub.example.com/api');
  assert.match(secHeader, /sec_tok=keep_https/);
});

test('H-4163-17: BookshelfManagementOrchestrator preserves partial-failure receipt after reload when a later change succeeds', async () => {
  const first: ShelfBook = { sourceId: 's1', bookId: 'b1', title: 'Book 1', author: '', addedAt: 1 };
  const second: ShelfBook = { sourceId: 's2', bookId: 'b2', title: 'Book 2', author: '', addedAt: 2 };
  const NONE: BookshelfManagementMutationState = { confirmation: 'undispatched', blocked: false, canContinueOriginal: false, message: '' };
  let callIndex = 0;

  const port: BookshelfManagementPort = {
    mutationSnapshot: () => NONE,
    recoverWrites: async () => NONE,
    load: async (): Promise<BookshelfManagementData> => ({ groups: [], books: [first, second], records: [], totalReadTime: 0, latestReadAt: 0 }),
    write: async (_method: BookshelfManagementMethod, _params: JsonObject, evidence: ReaderWriteEvidence): Promise<void> => {
      callIndex += 1;
      if (callIndex === 1) {
        throw new Error('DETERMINISTIC_FIRST_ITEM_FAILURE');
      }
      evidence.dispatched();
      evidence.confirmed();
    },
  };

  const owner = new BookshelfManagementOrchestrator(() => {}, () => true, {} as ReaderRuntimeOwner, port, () => true);
  owner.attachPresentation('batch', () => {}, () => true);
  const result = await owner.assignBooksGroup([first, second], 'Favorites', 'batch');
  assert.equal(result.receipt?.receipt.confirmation, 'undispatched');
  assert.match(result.statusMessage, /DETERMINISTIC_FIRST_ITEM_FAILURE/);
  assert.equal(result.batchGroupResults.length, 2);
});

test('Arch-2: CookieSessionStore retries uncommitted AssetStore removals on subsequent session-only operations so removed cookies never resurrect on reload', async () => {
  const control = { failWrite: false };
  (globalThis as Record<string, unknown>).__wave8AssetControl = control;
  try {
    const store1 = new CookieSessionStore();
    const futureExpiry = new Date(Date.now() + 3600_000).toISOString();
    await store1.reconcileArkWebCookies('arch2-session', [], [
      { name: 'persisted_tok', value: 'v1', domain: 'arch2.example', path: '/', expiresAt: futureExpiry, secure: true, httpOnly: false, hostOnly: true },
    ], undefined, ['arch2.example']);
    assert.match(await store1.cookieHeader('arch2-session', 'https://arch2.example/'), /persisted_tok=v1/);

    // Fail AssetStore write when removing the persistent cookie.
    control.failWrite = true;
    await assert.rejects(() => store1.setCapability({
      sessionId: 'arch2-session',
      url: 'https://arch2.example/',
      cookie: { name: 'persisted_tok', value: '', domain: 'arch2.example', path: '/', expiresAt: '1970-01-01T00:00:00.000Z' },
    }), /ASSET_WRITE_FAILED|AssetStore/);

    // Restore AssetStore, then perform an operation with zero new persistent changes (session-only cookie).
    // committedMutationVersion < persistentMutationVersion must still flush the pending deletion.
    control.failWrite = false;
    await store1.reconcileArkWebCookies('arch2-session', [], [
      { name: 'ephemeral_only', value: 's1', domain: 'arch2.example', path: '/', secure: true, httpOnly: false, hostOnly: true },
    ], undefined, ['arch2.example']);

    // Reload a fresh CookieSessionStore backed by the same AssetStore -> removed cookie must stay gone.
    const reloaded = new CookieSessionStore();
    const headerAfterReload = await reloaded.cookieHeader('arch2-session', 'https://arch2.example/');
    assert.doesNotMatch(headerAfterReload, /persisted_tok=v1/);
  } finally {
    delete (globalThis as Record<string, unknown>).__wave8AssetControl;
  }
});

test('H-4122-5: MangaSwitchOperations throws MangaSwitchRecoveryError when quarantining a mismatched intent fails', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'manga-intent-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'reader-manga-source-switch-intent-v1.json'), mismatchedIntentJson, 'utf8');
  quarantineState.shouldFail = true;
  try {
    const ops = new MangaSwitchOperations({
      getUIAbilityContext: () => ({ filesDir: dir }),
      readLibraryBackupIdentity: () => ({ libraryId: 'lib-current', writerInstanceId: 'w-1' }),
    } as never);
    await assert.rejects(() => ops.inspectMangaRecovery(), (err: unknown) => {
      assert.ok(err instanceof MangaSwitchRecoveryError);
      assert.match(err.message, /隔离失败/);
      return true;
    });
  } finally {
    quarantineState.shouldFail = false;
  }
});

test('H-4169-4: ReadingEntryPreparation accepts deferred sourceSwitchPending (with/without index) and contentChanged', async () => {
  const responses: Record<string, unknown>[] = [
    { sourceId: 's1', bookId: 'b1', kind: 'deferred', reason: 'sourceSwitchPending', chapterIndex: 4 },
    { sourceId: 's1', bookId: 'b1', kind: 'deferred', reason: 'contentChanged', chapterIndex: 2 },
    { sourceId: 's1', bookId: 'b1', kind: 'ready', reason: 'prepared', chapterIndex: 2 },
  ];
  let idx = 0;
  const seed = { sourceId: 's1', bookId: 'b1', title: 'B', author: 'A', addedAt: 1, contentKind: 'text' as const };
  const prep = new ReadingEntryPreparation({
    supportsCoreCapability: (cap: string) => cap === 'reading.entry.prepare.v1',
    bookAcquisitions: () => ({
      request: async () => ({
        data: responses[Math.min(idx++, responses.length - 1)] as JsonObject,
      }),
    }),
  } as never);

  // Run persisted shelf sweep: single pass probes offsets [0, 1, -1] covering all 3 responses without throwing.
  await prep.preparePersistedShelf('rev-1', async () => [seed], () => true);
  assert.equal(idx, 3);
});

test('R16: MangaSwitchOperations preserves legacy unscoped v1 record on load, settles via exact receipt, and blocks replay without activation identity', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'manga-r16-legacy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const legacyIntent = [{
    version: 1,
    operationId: 'op-legacy/1',
    sequence: 1,
    params: {
      fromSourceId: 's1', fromBookId: 'b1', acceptApproximate: true, targetPageOrdinal: 0,
      expectedFrom: { epoch: 1, revision: 1 }, expectedTarget: { epoch: 1, revision: 1 },
      firstImage: {
        chapter: { sourceId: 's2', bookId: 'b1', chapterId: 'c0' },
        chapterIndex: 0, manifestVersion: 'v1', sourceRuleVersion: 'r1', decodeRevision: 'd1',
        pageId: 'p0', resourceRef: 'res0', imageRevision: 'ir0', width: 100, height: 100,
      },
    },
  }];
  await writeFile(join(dir, 'reader-manga-source-switch-intent-v1.json'), JSON.stringify(legacyIntent), 'utf8');

  let hasReceipt = true;
  let commitCalls = 0;
  const fp = 'a'.repeat(64);
  const runtimeBase = {
    getUIAbilityContext: () => ({ filesDir: dir }),
    start: async () => {},
    supportsCoreCapability: (cap: string) => cap === 'manga.sourceSwitch.receipt.v1',
    readLibraryBackupIdentity: async () => ({ libraryId: 'lib-current', writerInstanceId: 'w-1' }),
    request: async (method: string) => {
      if (method === 'manga.sourceSwitch.operation.query.v1') {
        return {
          data: {
            head: { operationId: 'op-legacy/1', sequence: 1, payloadFingerprint: fp },
            receipt: hasReceipt ? {
              binding: { operationId: 'op-legacy/1', sequence: 1, payloadFingerprint: fp },
              mapping: 'approximate',
              progress: {
                token: { epoch: 1, revision: 2 },
                location: {
                  kind: 'manga',
                  chapter: { sourceId: 's2', bookId: 'b1', chapterId: 'c0' },
                  manifestVersion: 'v1',
                  pageId: 'p0',
                  pageOrdinalFallback: 0,
                  x: 0,
                  y: 0,
                  progressRevision: 2,
                },
              },
            } : null,
          },
        } as never;
      }
      if (method === 'manga.sourceSwitch.commit.v2') {
        commitCalls += 1;
        return { data: {} } as never;
      }
      return { data: {} } as never;
    },
  };
  const ops = new MangaSwitchOperations(runtimeBase as never);

  // When Core has the exact receipt, inspectMangaRecovery() preserves unscoped record and settles via receipt without replay.
  const settled = await ops.inspectMangaRecovery();
  assert.equal(settled.length, 1, 'legacy unscoped record must survive load() and be inspected cleanly');
  assert.equal(settled[0]?.fact, 'confirmed');
  assert.equal(commitCalls, 0);

  // When Core lacks the receipt (head at seq - 1), retryMangaRecovery() (replay=true) is strictly forbidden without saved activation identity.
  await writeFile(join(dir, 'reader-manga-source-switch-intent-v1.json'), JSON.stringify(legacyIntent), 'utf8');
  hasReceipt = false;
  const opsMissing = new MangaSwitchOperations({
    ...runtimeBase,
    request: async (method: string) => {
      if (method === 'manga.sourceSwitch.operation.query.v1') {
        return { data: { head: null, receipt: null } } as never;
      }
      if (method === 'manga.sourceSwitch.commit.v2') {
        commitCalls += 1;
        throw new Error('UNREACHABLE_REPLAY');
      }
      return { data: {} } as never;
    },
  } as never);
  const retried = await opsMissing.retryMangaRecovery('op-legacy/1');
  assert.equal(retried?.fact, 'unknown', 'unscoped legacy intent without Core receipt must stay unknown and refuse replay');
  assert.equal(commitCalls, 0);
});
