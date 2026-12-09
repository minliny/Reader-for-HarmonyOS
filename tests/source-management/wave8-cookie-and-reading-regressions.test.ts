import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';
import type { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { BookshelfManagementPort, BookshelfManagementMutationState, BookshelfManagementData, BookshelfManagementMethod } from '../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementIntentStore.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { JsonObject } from '@reader/core-harmony';

const quarantineState = { shouldFail: false };
(globalThis as Record<string, unknown>).__wave8Quarantine = quarantineState;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': 'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };',
    '@kit.ArkTS': 'export const util = { TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } }, TextDecoder: { create(e = "utf-8", o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } } };',
    '@ohos.security.asset': 'const enums = new Proxy({}, { get: () => new Proxy({}, { get: (_t, k) => String(k) }) }); export default new Proxy({ async query() { return []; }, async add() {}, async update() {}, async remove() {} }, { get(t, p) { return p in t ? t[p] : enums[p]; } });',
    '@ohos.url': 'export default { URL: { parseURL(raw) { return new URL(raw); } } };',
    '@ohos.util': 'export default { TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } }, TextDecoder: { create(e = "utf-8", o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } } };',
    '@ohos.net.http': 'export default { RequestMethod: { GET: "GET", POST: "POST", HEAD: "HEAD", OPTIONS: "OPTIONS", PUT: "PUT", DELETE: "DELETE" } };',
    '@ohos.file.fs': `
      export default {
        OpenMode: { READ_ONLY: 0 },
        async readText() {
          return JSON.stringify([{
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
                pageId: 'p0', resourceRef: 'res0', imageRevision: 'ir0', width: 100, height: 100
              }
            }
          }]);
        }
      };
    `,
  },
  suffixes: {
    '/ReaderAtomicSnapshotFile': `
      export async function quarantineCorruptSnapshotFile() {
        if (globalThis.__wave8Quarantine.shouldFail) throw new Error('EACCES');
        return 'quarantined';
      }
      export async function replaceReaderAtomicSnapshot() {}
    `,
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

test('H-4122-5: MangaSwitchOperations throws MangaSwitchRecoveryError when quarantining a mismatched intent fails', async () => {
  quarantineState.shouldFail = true;
  const ops = new MangaSwitchOperations({
    getUIAbilityContext: () => ({ filesDir: join(tmpdir(), 'manga-intent-test') }),
    readLibraryBackupIdentity: () => ({ libraryId: 'lib-current', writerInstanceId: 'w-1' }),
  } as never);
  await assert.rejects(() => ops.inspectMangaRecovery(), (err: unknown) => {
    assert.ok(err instanceof MangaSwitchRecoveryError);
    assert.match(err.message, /隔离失败/);
    return true;
  });
  quarantineState.shouldFail = false;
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
