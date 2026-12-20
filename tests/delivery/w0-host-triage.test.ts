import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreCommand, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { BookRequestOptions } from '../../entry/src/main/ets/app/BookRequestScheduler.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import { BookRequestNotDispatchedError, BookRequestScheduler } from '../../entry/src/main/ets/app/BookRequestScheduler.ts';
import { ReaderCoreGateway } from '../../entry/src/main/ets/app/ReaderCoreGateway.ts';
import { settingsBackGestureBlocked, settingsBackMustConsume } from '../../entry/src/main/ets/features/settings/presentation/SettingsBackPolicy.ts';
import { MangaChapterPreparationCoordinator, MangaSessionGateway } from '../../entry/src/main/ets/features/manga/application/MangaSession.ts';
import { SearchHost } from '../../entry/src/main/ets/features/search/application/SearchHost.ts';
import {
  classifyReadingMutationEffects,
  mutationScopes,
} from '../../entry/src/main/ets/features/reading/application/ReadingPreparationEffects.ts';
import { canAppendRemoteReadingCatalog } from '../../entry/src/main/ets/features/reading/application/RemoteReadingEvidence.ts';
import { bookAdmissionNeedsBackgroundRefresh } from '../../entry/src/main/ets/features/reading/application/BookAdmissionRefreshPolicy.ts';
import { RemoteReadingGatewayError } from '../../entry/src/main/ets/common/reading/RemoteReadingContract.ts';
import { ChapterPayDeclinedError, RemoteChapterCacheRefreshError } from '../../entry/src/main/ets/common/reading/RemoteReadingErrors.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { cacheDownloadChapter, downloadChapterUrl, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_OHOS_UTIL_STUB,
  STRICT_SHA256_CRYPTO_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
    'libreader_core_napi.so': `
    const unexpectedAssetCall = () => { throw new Error('Startup must not use the response asset bridge'); };
    export default {
      probeStorageAsync: async () => JSON.stringify(globalThis.__w0StartupNative.probe),
      createRuntime: () => [],
      releaseRuntime: () => {},
      sendCommand: (events, command) => events.push(JSON.stringify(globalThis.__w0StartupNative.dispatch(command))),
      readEvent: events => events.shift() ?? null,
      beginAsset: unexpectedAssetCall,
      writeAsset: unexpectedAssetCall,
      commitAsset: unexpectedAssetCall,
      releaseAsset: unexpectedAssetCall,
    };`,
  },
  suffixes: READING_COMMON_SUFFIXES,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});
const { ReadingEntryPreparation } = await import('../../entry/src/main/ets/features/reading/application/ReadingEntryPreparation.ts');
const { BookAcquisitionCoordinator } =
  await import('../../entry/src/main/ets/features/reading/application/BookAcquisitionCoordinator.ts');
const { ReadingSessionGateway, remoteReadingRefreshSeed } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts');
const { startReaderCoreRuntime } = await import('../../entry/src/main/ets/app/ReaderRuntimeStartup.ts');
const { supplyBundledSources } = await import('../../entry/src/main/ets/app/IncrementalBundledSourceSupply.ts');
const { ReaderRuntimeDirectExecutor } = await import('../../entry/src/main/ets/app/ReaderRuntimeDirectRequest.ts');
const { ReaderRuntimeDownloadsBridge } = await import('../../entry/src/main/ets/app/ReaderRuntimeDownloadsBridge.ts');
const { DownloadCore } = await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
const { ReadingOfflineGateway } = await import('../../entry/src/main/ets/features/reading/application/ReadingOfflineGateway.ts');
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
const { setDefaultDownloadReadingServices } = await import('../helpers/download-runtime-ports-fixture.ts');
setDefaultDownloadReadingServices(createReadingDownloadServices());
hooks.deregister();

function result(method: string, requestId: number, data: JsonObject = {}): ReaderCoreResultEvent {
  return { protocolVersion: 1, requestId, type: 'result', data: { method, ...data } };
}

test('runtime startup dispatches one Host capability registration after reading Core capabilities', async (t) => {
  for (const [httpTimeout, coverTransfer] of [[false, false], [true, false], [false, true], [true, true]])
    await t.test(`HTTP timeout ${httpTimeout}; cover transfer ${coverTransfer}`, async () => {
    const identity = { format: 'reader.storage-bootstrap-identity', version: 1, buildId: '1'.repeat(64),
      contractSha256: '2'.repeat(64), coreInputFingerprint: '3'.repeat(64) };
    const buildIdentity = { schemaVersion: 1, buildId: identity.buildId, gitCommit: 'unknown', gitDirty: false,
      cargoLockSha256: '4'.repeat(64), protocolSha256: '5'.repeat(64), rustProfile: 'test' };
    const coreCapabilities: string[] = [];
    if (httpTimeout) coreCapabilities.push('host.http.timeout.v1');
    if (coverTransfer) coreCapabilities.push('cover.decode.transfer.v1');
    const hostCapabilities = ['http.execute'];
    const sent: ReaderCoreCommand[] = [];
    let resets = 0;
    const globals = globalThis as Record<string, unknown>;
    globals['__w0StartupNative'] = {
      probe: { schemaVersion: 1, buildIdentity, contractSha256: identity.contractSha256,
        coreInputFingerprint: identity.coreInputFingerprint, observation: { freshStorage: true, requiresMigration: false,
          layout: null, explicitMigration: null, observedDataFormatGeneration: null } },
      dispatch(command: ReaderCoreCommand): ReaderCoreResultEvent {
        sent.push(command);
        switch (command.method) {
          case 'core.info': return result(command.method, command.requestId, { buildIdentity, capabilities: coreCapabilities });
          case 'runtime.setHostCapabilities': return result(command.method, command.requestId);
          case 'source.switch.recover': return result(command.method, command.requestId, { recovered: [] });
          default: return assert.fail(`Unexpected startup RPC ${command.method}`);
        }
      },
    };
    try {
      const startup = await startReaderCoreRuntime({
        host: {
          getContext: () => ({ filesDir: '/fixture' }),
          readBundledRawFileText: async () => JSON.stringify(identity),
          needsLegacySnapshotMigration: async () => false,
          setResponseAssetBridge() {},
          createCapabilityRouter: () => null,
        } as never,
        fixtures: { dataDirectory: (filesDir: string) => filesDir } as never,
        capabilities: hostCapabilities,
        isCurrentStarting: () => true,
        resetToNewOnOpenFailure: () => { resets += 1; },
      });
      try {
        assert.deepEqual(startup.capabilities, coreCapabilities);
        assert.equal(resets, 0);
        assert.deepEqual(sent.map(command => command.method), ['core.info', 'runtime.setHostCapabilities', 'source.switch.recover']);
        const expectedExtensions: string[] = [];
        if (httpTimeout) expectedExtensions.push('http.execute.timeoutMs.v1');
        if (coverTransfer) expectedExtensions.push('cover.decode.transfer.v1');
        assert.deepEqual(sent[1].params, { capabilities: hostCapabilities, platform: 'harmonyos',
          ...(expectedExtensions.length > 0 ? { extensions: expectedExtensions } : {}) });
      } finally {
        startup.runtime.close();
      }
    } finally {
      delete globals['__w0StartupNative'];
    }
  });
});

test('real Core RPC accepts startup Host capabilities and reports an empty source-switch recovery',
  { skip: process.env['READER_HOST_TEST_TIER'] === 't0' ? 'requires real reader-cli (T1)' : false }, async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-w0-startup-'));
    try {
      const cli = await createRealCoreCliRuntime({ dataDirectory });
      try {
        const capabilities = [
          'persistence.get', 'persistence.put', 'http.execute', 'manga.resource.transfer',
          'cookie.get', 'cookie.set', 'webview.evaluateJavaScript', 'browser.interactive', 'captcha.verify', 'source.action',
        ];
        const params: JsonObject = { capabilities, platform: 'harmonyos' };
        const extensions: string[] = [];
        if (cli.supportsCoreCapability('host.http.timeout.v1')) extensions.push('http.execute.timeoutMs.v1');
        if (cli.supportsCoreCapability('cover.decode.transfer.v1')) extensions.push('cover.decode.transfer.v1');
        if (extensions.length > 0) params['extensions'] = extensions;
        const registration = await cli.request('runtime.setHostCapabilities', params);
        assert.deepEqual(registration.data, { applied: true, capabilities: capabilities.length, lanes: 0 });
        const recovery = await cli.request('source.switch.recover');
        assert.deepEqual(recovery.data, { recovered: [] });
      } finally {
        await cli.close();
      }
    } finally {
      await rm(dataDirectory, { recursive: true, force: true });
    }
  });

function sessionFixture(): RemoteReadingSession {
  return {
    acquisitionMode: 'offline',
    sourceVersion: 'v1',
    identity: { sourceId: 'source-a', bookId: 'book-a' },
    detailUrl: 'https://reader.test/book/a',
    tocUrl: 'https://reader.test/book/a/toc',
    book: { title: 'Book A', author: 'Author A' },
    continuationVariables: [{ name: 'csrf', value: 'token-1' }],
    entries: [{ index: 0, title: 'Chapter 1', url: 'https://reader.test/book/a/1', variables: [] }],
    hostRequirements: [],
    requiresContextRefresh: true,
  };
}

test('Settings Back consumes every admitted busy state', () => {
  assert.equal(settingsBackMustConsume({ saving: true, localBusy: false, remoteBusy: false }), true);
  assert.equal(settingsBackMustConsume({ saving: false, localBusy: true, remoteBusy: false }), true);
  assert.equal(settingsBackMustConsume({ saving: false, localBusy: false, remoteBusy: true }), true);
  assert.equal(settingsBackMustConsume({ saving: false, localBusy: false, remoteBusy: false, webdavBusy: true }), true);
  assert.equal(settingsBackMustConsume({ saving: false, localBusy: false, remoteBusy: false, webdavBusy: false }), false);

  let closures = 0;
  const closeInline = (): boolean => { closures += 1; return true; };
  assert.equal(settingsBackMustConsume({ saving: false, localBusy: false, remoteBusy: true }, closeInline), true);
  assert.equal(closures, 1);
  assert.equal(settingsBackMustConsume({ saving: false, localBusy: true, remoteBusy: true }, closeInline), true);
  assert.equal(closures, 1);
});

test('an idle WebDAV editor can receive swipe-back while a pending request blocks the gesture', () => {
  const idleEditor = { saving: false, localBusy: false, remoteBusy: true, webdavBusy: false };
  let closed = false;
  assert.equal(settingsBackGestureBlocked(idleEditor, false), false);
  assert.equal(settingsBackMustConsume(idleEditor, () => { closed = true; return true; }), true);
  assert.equal(closed, true);
  assert.equal(settingsBackGestureBlocked(idleEditor, true), true);
  assert.equal(settingsBackGestureBlocked({ ...idleEditor, webdavBusy: true }, false), true);
});

test('background requests are bounded while foreground work enters its reserved slots', async () => {
  const methods: string[] = [];
  const finishes: Array<() => void> = [];
  const scheduler = new BookRequestScheduler((method) => new Promise<ReaderCoreResultEvent>((resolve) => {
    methods.push(method);
    finishes.push((): void => resolve(result(method, methods.length)));
  }));
  try {
    const first = scheduler.request('background-1', {}, {}, 'v1', 'background');
    const second = scheduler.request('background-2', {}, {}, 'v1', 'background');
    const third = scheduler.request('background-3', {}, {}, 'v1', 'background');
    await setImmediate();
    assert.deepEqual(methods, ['background-1', 'background-2']);

    const foreground = scheduler.request('foreground', {}, {}, 'v1', 'foreground');
    await setImmediate();
    assert.deepEqual(methods, ['background-1', 'background-2', 'foreground']);

    finishes[0]();
    await first;
    await setImmediate();
    assert.deepEqual(methods, ['background-1', 'background-2', 'foreground', 'background-3']);

    finishes[1]();
    finishes[2]();
    finishes[3]();
    await Promise.all([second, third, foreground]);
  } finally {
    scheduler.close();
  }
});

test('a cancelled request is never dispatched and settles as not dispatched', async () => {
  const dispatched: string[] = [];
  const scheduler = new BookRequestScheduler(async (method) => {
    dispatched.push(method);
    return result(method, 1);
  });
  try {
    await assert.rejects(
      scheduler.request('cancelled', {}, { shouldCancel: (): boolean => true }, 'v1', 'background'),
      (error: unknown): boolean => error instanceof BookRequestNotDispatchedError,
    );
    assert.deepEqual(dispatched, []);
  } finally {
    scheduler.close();
  }
});

test('confirmed reading changes keep dictionary/import/supply and single-book changes local', () => {
  const dictionary = classifyReadingMutationEffects('dict-rule.put', { dictId: 'dictionary' });
  assert.equal(dictionary.changesSources, false);
  assert.equal(dictionary.changesAddedBook, false);

  assert.deepEqual(mutationScopes('import.source', { bookId: 'local-book' }),
    [{ kind: 'book', sourceId: 'local', bookId: 'local-book' }]);
  assert.deepEqual(mutationScopes('local_book.import', { bookId: 'local-book' }),
    [{ kind: 'book', sourceId: 'local', bookId: 'local-book' }]);

  const supplyApply = classifyReadingMutationEffects('source.supply', { operation: 'apply', sourceId: 'source-a' });
  const supplyFinish = classifyReadingMutationEffects('source.supply', { operation: 'finish', sourceId: 'source-a' });
  assert.equal(supplyApply.changesSourceReceipts, true);
  assert.equal(supplyApply.changesSources, false);
  assert.equal(supplyFinish.changesSourceReceipts, false);
  assert.equal(supplyFinish.changesSources, false);

  const removal = { sourceId: 'source-a', bookId: 'book-a' };
  const singleRemove = classifyReadingMutationEffects('bookshelf.remove', removal);
  assert.equal(singleRemove.changesAddedBook, true);
  assert.deepEqual(mutationScopes('bookshelf.remove', removal), [{ kind: 'book', ...removal }]);
  const preparations = new ReadingEntryPreparation({ request: async () => { throw new Error('unexpected Core read'); } }, false);
  const unrelated = preparations.captureMangaImageContentValidity('source-b', 'book-a');
  for (const operation of ['apply', 'withdraw']) {
    const affected = preparations.captureContentValidity('source-a', 'book-a');
    const params = { operation, sourceId: 'source-a' };
    assert.equal(affected(), true);
    assert.equal(preparations.observeCoreChange('source.supply', params, {}), true);
    assert.equal(affected(), false);
    assert.equal(unrelated(), true);
  }
  assert.equal(preparations.observeCoreChange('source.supply', { operation: 'finish' }, {}), false);
  const batched = preparations.captureContentValidity('source-c', 'book-a');
  const batchParams = { operation: 'applyBatch', items: [{ sourceId: 'source-a' }, { sourceId: 'source-c' }] };
  assert.equal(preparations.observeCoreChange('source.supply', batchParams, {}), true);
  assert.equal(batched(), false);
  assert.equal(unrelated(), true);
  assert.equal(preparations.observeCoreChange('dict-rule.put', {}, {}), false);
  assert.equal(unrelated(), true);

  const batchUpdate = classifyReadingMutationEffects('source.update.batch', {
    updates: [{ sourceId: 'source-a', enabled: false }, { sourceId: 'source-c', enabled: true }],
  });
  assert.equal(batchUpdate.changesSources, true);
  assert.equal(batchUpdate.changesAddedBook, true);
  assert.deepEqual(
    mutationScopes('source.update.batch', {
      updates: [{ sourceId: 'source-a', enabled: false }, { sourceId: 'source-c', enabled: true }],
    }),
    [{ kind: 'source', sourceId: 'source-a' }, { kind: 'source', sourceId: 'source-c' }],
  );
  assert.deepEqual(mutationScopes('source.update.batch', { updates: [] }), [{ kind: 'global' }]);
});

test('shipping direct requests keep read-only switch queries harmless and leave exact image scopes to their owner',
  { skip: process.env['READER_HOST_TEST_TIER'] === 't0' ? 'requires real reader-cli (T1)' : false }, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'reader-w3a2-direct-'));
    const cli = await createRealCoreCliRuntime({ dataDirectory: directory, ErrorClass: ReaderCoreRequestError });
    t.after(async () => { await cli.close(); await rm(directory, { recursive: true, force: true }); });
    const preparations = new ReadingEntryPreparation(cli, false);
    const target = { sourceId: 'cache-source', bookId: 'cache-target' };
    const targetCurrent = preparations.captureContentValidity(target.sourceId, target.bookId);
    const otherCurrent = preparations.captureContentValidity(target.sourceId, 'cache-other');
    let displayRetirements = 0;
    const direct = new ReaderRuntimeDirectExecutor({
      start: async () => {}, currentRuntime: () => cli, isReady: () => true,
      readingEntryPreparations: () => preparations, advancePreparationIntentEpoch: () => {},
      images: { retireInvalidDisplaySessions() { displayRetirements++; },
        storage: { clearMangaRebuildableCache: () => assert.fail('exact image scope belongs to the captured file owner') } },
      mangaProbes: { beginRequest: () => undefined },
    } as never);
    const query = await direct.execute('source.switch.transaction.query', { operationId: '12345678-dead-4bad-8000-123456789abc/1' });
    assert.equal(query.data['transaction'], null);
    assert.equal(targetCurrent(), true);
    assert.equal(otherCurrent(), true);
    assert.equal(displayRetirements, 0);
    const receipt = await direct.execute('cache.clear', { scope: 'book', ...target,
      operationId: '12345678-dead-4bad-8000-123456789abc/1', sequence: 1 });
    assert.equal(receipt.data['scope'], 'book');
    assert.equal(targetCurrent(), false);
    assert.equal(otherCurrent(), true);
    assert.equal(displayRetirements, 1);
  });

test('appended chapter addresses survive a rotated continuation token', () => {
  const previous = { ...sessionFixture(), catalogVersion: 'catalog-1', contextVersion: 'context-1' };
  const appended = { ...previous, catalogVersion: 'catalog-2', contextVersion: 'context-2',
    continuationVariables: [{ name: 'csrf', value: 'token-2' }],
    entries: [...previous.entries, { index: 2, url: 'https://catalog.test/three', title: 'Three' }] };
  assert.equal(canAppendRemoteReadingCatalog(previous, appended), true);
  assert.equal(canAppendRemoteReadingCatalog(previous, { ...appended, sourceVersion: 'changed' }), false);
  assert.equal(canAppendRemoteReadingCatalog(previous, {
    ...appended, entries: [{ ...appended.entries[0], url: 'https://replaced.test/chapter' }, ...appended.entries.slice(1)],
  }), false);
});

test('a Core catalog append with a new continuation token keeps existing chapter addresses',
  { skip: process.env['READER_HOST_TEST_TIER'] === 't0' ? 'requires real reader-cli (T1)' : false }, async t => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-w3a2-catalog-'));
    const cli = await createRealCoreCliRuntime({ dataDirectory, ErrorClass: ReaderCoreRequestError });
    t.after(async () => {
      await cli.close();
      await rm(dataDirectory, { recursive: true, force: true });
    });
    const book = { sourceId: 'source-catalog-rotation', bookId: 'book-catalog-rotation', title: 'Book', author: 'Author' };
    await importDownloadSource(cli, book.sourceId);
    await installDownloadCatalog(cli, book, 1);
    const detailUrl = 'https://example.test/book-catalog-rotation';
    const source = await cli.request('source.list', { sourceId: book.sourceId, includeBookSource: false });
    const sourceVersion = (source.data['sources'] as JsonObject[])[0]['sourceVersion'] as string;
    const chapter = (index: number) => `<li><a href="${downloadChapterUrl(book.bookId, index)}">Chapter ${index}</a></li>`;
    const publish = (token: string, chapters: string) => cli.request('book.toc', {
      sourceId: book.sourceId, bookId: book.bookId, tocUrl: detailUrl,
      tocResponse: `<ol>${chapters}</ol>`, variables: { csrf: token },
    });
    const seed = { ...book, contentKind: 'text' as const, detailUrl, sourceVersion };
    const coordinator = new BookAcquisitionCoordinator((method, params, options) => cli.request(method, params, options));
    t.after(() => coordinator.close());
    await publish('token-1', chapter(0));
    const previous = await ReadingSessionGateway.openCachedCatalogSession(cli, seed, () => true, true);
    assert.equal(await coordinator.hasCurrentCatalogProjection(previous, () => true), true);
    await publish('token-2', chapter(0) + chapter(1));
    const next = await ReadingSessionGateway.openCachedCatalogSession(cli, seed, () => true, true);
    assert.equal(await coordinator.hasCurrentCatalogProjection(previous, () => true), false);
    assert.equal(await coordinator.hasCurrentCatalogProjection(next, () => true), true);
    assert.equal(previous.continuationVariables.find(variable => variable.name === 'csrf')?.value, 'token-1');
    assert.equal(next.continuationVariables.find(variable => variable.name === 'csrf')?.value, 'token-2');
    assert.notEqual(previous.contextVersion, next.contextVersion);
    assert.notEqual(previous.catalogVersion, next.catalogVersion);
    assert.equal(next.entries.length, 2);
    assert.equal(canAppendRemoteReadingCatalog(previous, next), true);
  });

test('offline/context-stale admissions always require one background refresh', () => {
  const session = sessionFixture();
  assert.equal(bookAdmissionNeedsBackgroundRefresh({ ...session, acquisitionMode: 'offline', refreshRecommended: false }), true);
  assert.equal(bookAdmissionNeedsBackgroundRefresh({
    ...session, acquisitionMode: 'online', requiresContextRefresh: true, refreshRecommended: false,
  }), true);
  assert.equal(bookAdmissionNeedsBackgroundRefresh({
    ...session, acquisitionMode: 'online', requiresContextRefresh: false, refreshRecommended: false,
  }), false);
  assert.equal(bookAdmissionNeedsBackgroundRefresh(session, true), false);
});

test('cache misses refresh once and publish a session with variables bound to the current source version', async (t) => {
  for (const currentVersion of ['v1', 'v2']) await t.test(currentVersion, async () => {
    const old = sessionFixture();
    const original = currentVersion === 'v1' ? old : { ...old, acquisitionMode: 'online' as const };
    const published: RemoteReadingSession[] = [];
    const calls: string[] = [];
    const { identity, entries } = original;
    const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
      calls.push(method + (params['cacheOnly'] === true ? ':cached' : ''));
      let data: JsonObject = {};
      switch (method) {
        case 'source.list': data = { sources: [{ sourceId: identity.sourceId, enabled: true, sourceVersion: currentVersion }] }; break;
        case 'search-book.get': break;
        case 'book.detail':
          assert.deepEqual((params['book'] as JsonObject)['variables'], currentVersion === 'v1' ? { csrf: 'token-1' } : undefined);
          data = { ...identity, sourceVersion: currentVersion, contentKind: 'text', tocUrl: original.tocUrl,
            book: { bookId: identity.bookId, ...original.book }, variables: { csrf: 'token-2' } };
          break;
        case 'book.toc':
          assert.deepEqual(params['variables'], { csrf: 'token-2' });
          data = { ...identity, sourceVersion: currentVersion, toc: [{ ...entries[0], variables: {} }] };
          break;
        case 'cache.book.status':
          assert.equal(params['includeChapterStates'], false);
          assert.ok(calls.includes('book.toc'));
          data = { ...identity, chapters: [{ chapterIndex: entries[0].index, title: entries[0].title, url: entries[0].url }] };
          break;
        case 'chapter.content':
          if (params['cacheOnly'] === true) throw new RemoteReadingGatewayError('chapterNotDownloaded', 'fixture miss');
          assert.deepEqual(params['variables'], { csrf: 'token-2' });
          data = { ...identity, chapterTitle: 'Chapter 1', content: '这是经过书源规则解析的章节正文。'.repeat(25), via: 'rule' };
          break;
        default: assert.fail(method);
      }
      return result(method, calls.length, data);
    });
    try {
      const runtime: ReadingGatewayRuntime = {
        request: (method, params, options) => coordinator.request(method, params, options),
        bookAcquisitions: () => coordinator,
      };
      const gateway = new ReadingSessionGateway(identity.sourceId, identity.bookId, { kind: 'remote', session: original }, runtime);
      gateway.observeRemoteSession((next) => published.push(next));
      const chapter = await gateway.loadChapter(identity.bookId, 0, () => true);
      assert.equal(chapter.chapterTitle, 'Chapter 1');
      assert.equal(published.length, 1);
      assert.equal(await gateway.ensureRemoteSession(), published[0]);
      await gateway.loadChapter(identity.bookId, 0, () => true);
      assert.equal(calls.filter(method => method === 'chapter.content:cached').length, 1);
      assert.equal(calls.filter(method => method === 'book.detail').length, 1);
      assert.deepEqual(remoteReadingRefreshSeed({ ...original, sourceVersion: 'v2', continuationSourceVersion: 'v1' },
        'v2').searchVariables, []);
    } finally {
      coordinator.close();
    }
  });
});

test('real Core text reader gates VIP recovery and replaces a rejected cached body only after confirmation',
  { skip: process.env['READER_HOST_TEST_TIER'] === 't0' ? 'requires real reader-cli (T1)' : false }, async t => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-w3a2-paid-cache-'));
    const cli = await createRealCoreCliRuntime({ dataDirectory, ErrorClass: ReaderCoreRequestError });
    t.after(async () => {
      await cli.close();
      await rm(dataDirectory, { recursive: true, force: true });
    });
    const book = { sourceId: 'source-paid-cache', bookId: 'book-paid-cache', title: 'Book', author: 'Author' };
    const detailUrl = 'https://example.test/book-paid-cache';
    await cli.request('source.import', { sourceId: book.sourceId, baseUrl: detailUrl, bookSource: {
      bookSourceName: 'VIP fixture', bookSourceUrl: detailUrl, bookSourceType: 0,
      ruleToc: { chapterList: 'ol li', chapterName: 'a@text', chapterUrl: 'a@href', isVip: 'a@data-vip', isPay: 'a@data-pay' },
      ruleContent: { content: 'article@text' },
    } });
    await cli.request('book.detail', { sourceId: book.sourceId, book: { bookId: book.bookId, title: book.title, author: book.author }, bookUrl: detailUrl,
      detailResponse: '<main>Book detail</main>' });
    const chapterUrl = downloadChapterUrl(book.bookId, 0);
    const publishPayFlags = (vip: boolean, paid: boolean) => cli.request('book.toc',
      { sourceId: book.sourceId, bookId: book.bookId, tocUrl: detailUrl,
        tocResponse: `<ol><li><a href="${chapterUrl}" data-vip="${vip}" data-pay="${paid}">Chapter 0</a></li></ol>` });
    await publishPayFlags(false, false);
    const cached = '请先登录';
    await cacheDownloadChapter(cli, book, 0, cached);
    const source = await cli.request('source.list', { sourceId: book.sourceId, includeBookSource: false });
    const sourceVersion = (source.data['sources'] as JsonObject[])[0]['sourceVersion'] as string;
    const seed = { ...book, detailUrl, sourceVersion, contentKind: 'text' } as const;
    const formerlyFree = await ReadingSessionGateway.openCachedCatalogSession(cli, seed, () => true, true);
    assert.equal(formerlyFree.entries[0].isVip, false);
    await publishPayFlags(true, false);
    const session = await ReadingSessionGateway.openCachedCatalogSession(cli, seed, () => true, true);
    assert.equal(session.sourceVersion, formerlyFree.sourceVersion);
    assert.equal(session.entries[0].index, formerlyFree.entries[0].index);
    assert.equal(session.entries[0].url, formerlyFree.entries[0].url);
    assert.equal(session.entries[0].isVip, true);
    assert.equal(session.entries[0].isPay, false);
    // These paths share Core's exact catalog facts. Automatic manga descriptor
    // renewal must stop before a content rule can execute a pay action.
    const mangaRequests: string[] = [];
    const manga = new MangaSessionGateway({
      supportsCoreCapability: capability => capability === 'manga.chapter.v1',
      request: (method, params, options) => {
        mangaRequests.push(method);
        return cli.request(method, params, options);
      },
    });
    await assert.rejects(manga.chapter(book.sourceId, book.bookId, 0, 'refresh', () => true), /请在阅读器中确认/);
    assert.deepEqual(mangaRequests, ['cache.book.status']);

    const replacement = '这段正文来自显式刷新请求，经真实 Core 解析并写回缓存。'.repeat(8);
    const requests: JsonObject[] = [];
    const runtime: ReadingGatewayRuntime = {
      request(method, params, options) {
        if (method === 'cache.book.status') return cli.request(method, params, options);
        assert.equal(method, 'chapter.content');
        assert.ok(params);
        requests.push(params);
        return cli.request(method, params['forceRefresh'] === true
          ? { ...params, chapterResponse: `<article>${replacement}</article>` } : params, options);
      },
    };
    let refresh: RemoteChapterCacheRefreshError | undefined;
    await assert.rejects(ReadingSessionGateway.loadRemoteChapter(runtime, session, 0), error => {
      assert.ok(error instanceof RemoteChapterCacheRefreshError);
      assert.equal(error.session, session);
      assert.equal(error.chapterIndex, 0);
      assert.ok(error.positionContext?.bodyVersion);
      assert.ok(error.positionContext.processingVersion);
      refresh = error;
      return true;
    });
    assert.deepEqual(requests.map(params => [params['cacheOnly'], params['forceRefresh']]), [[true, undefined]]);

    const current = () => true;
    let confirmations = 0;
    const confirmPay = (allowed: boolean) => async (title: string, kind: string, admitted: () => boolean) => {
      assert.equal(title, 'Chapter 0');
      assert.equal(kind, 'text');
      assert.equal(admitted(), true);
      confirmations += 1;
      return allowed;
    };
    await assert.rejects(ReadingSessionGateway.loadRemoteChapter(runtime, formerlyFree, 0, current, true,
      undefined, undefined, confirmPay(false)), ChapterPayDeclinedError);
    assert.equal(confirmations, 1);
    assert.equal(requests.length, 1);

    const changePayWhileConfirming = async (): Promise<boolean> => {
      await publishPayFlags(true, true);
      return true;
    };
    await assert.rejects(ReadingSessionGateway.loadRemoteChapter(runtime, formerlyFree, 0, current, true,
      undefined, undefined, changePayWhileConfirming), /目录章节已更新/);
    assert.equal(requests.length, 1);
    await publishPayFlags(true, false);
    await assert.rejects(manga.chapter(book.sourceId, book.bookId, 0, 'refresh', current,
      undefined, undefined, undefined, undefined, 'foreground', changePayWhileConfirming), /目录章节已更新/);
    assert.deepEqual(mangaRequests, ['cache.book.status', 'cache.book.status', 'cache.book.status']);
    await publishPayFlags(true, false);
    confirmations = 0;

    const originalPosition = refresh?.positionContext;
    assert.ok(originalPosition);
    const position = { ...originalPosition, anchors: [{ id: 'reading-position', offset: 2 }] };
    await assert.rejects(ReadingSessionGateway.loadRemoteChapter(runtime, session, 0, current, true,
      position, undefined, confirmPay(false)), ChapterPayDeclinedError);
    assert.equal(requests.length, 1);
    assert.equal(confirmations, 1);

    const refreshed = await ReadingSessionGateway.loadRemoteChapter(runtime, session, 0, current, true,
      position, undefined, confirmPay(true));
    assert.equal(confirmations, 2);
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1], {
      sourceId: book.sourceId, bookId: book.bookId,
      chapterIndex: 0, chapterTitle: 'Chapter 0', chapterUrl, forceRefresh: true,
      variables: { book: JSON.stringify({ author: book.author, bookUrl: detailUrl, name: book.title }) },
      positionContext: position,
    });
    assert.equal(refreshed.content, replacement);
    assert.equal(refreshed.positionMigration?.status, 'committed');
    assert.equal(refreshed.positionMigration?.previousBodyVersion, position.bodyVersion);
    assert.equal(refreshed.positionMigration?.reason, 'positions_partially_restored');
    assert.deepEqual(refreshed.positionMigration?.anchors, [{ id: 'reading-position', previousOffset: 2, offset: 0 }]);
    const cachedAfterRefresh = await ReadingSessionGateway.loadRemoteChapter(runtime, session, 0);
    assert.equal(cachedAfterRefresh.content, replacement);
    assert.equal(requests[2]['cacheOnly'], true);
  });

async function verifyPreparationRetirement(failure: Error): Promise<void> {
  const book = { sourceId: 'source-a', bookId: 'book-a' };
  const calls: string[] = [];
  let stillActive = true;
  let cleanupFailure = true;
  const coordinator = new BookAcquisitionCoordinator(async (method, params, options) => {
    calls.push(method);
    if (params['preparationRevision'] === 1) {
      options.onCoreAccepted?.(42);
      throw failure;
    }
    if (method === 'runtime.cancel') {
      assert.equal(params['requestId'], 42);
      if (cleanupFailure) throw new Error('cancel transport stopped');
      return result(method, calls.length, { cancelled: stillActive });
    }
    if (method === 'runtime.status') return result(method, calls.length,
      { activeRequestIds: stillActive ? [42] : [], activeRequestCount: stillActive ? 1 : 0, shuttingDown: false });
    return result(method, calls.length);
  });
  try {
    await assert.rejects(coordinator.request('chapter.content', { ...book, preparationRevision: 1 }, {}, 'background'), failure);
    await assert.rejects(coordinator.request('cache.clear', { ...book, scope: 'book' }), /cancel transport stopped/);
    cleanupFailure = false;
    await assert.rejects(coordinator.request('cache.clear', { ...book, scope: 'book' }), /尚未确认终止/);
    await assert.rejects(coordinator.request('bookshelf.remove', book), /尚未确认终止/);
    await assert.rejects(coordinator.request('cache.book.prefetch', book), /尚未确认终止/);
    await assert.rejects(coordinator.request('cache.book.prefetch', book, {}, 'background'), /尚未确认终止/);
    assert.equal(calls.includes('cache.clear') || calls.includes('bookshelf.remove') || calls.includes('cache.book.prefetch'), false);
    await coordinator.request('bookshelf.remove', { ...book, bookId: 'other' });
    stillActive = false;
    const callCount = calls.length;
    await coordinator.request('cache.clear', { ...book, scope: 'book' });
    await coordinator.request('bookshelf.remove', book);
    await coordinator.request('cache.book.prefetch', book);
    assert.deepEqual(calls.slice(callCount), ['runtime.cancel', 'runtime.status', 'cache.clear', 'bookshelf.remove', 'cache.book.prefetch']);
  } finally { coordinator.close(); }
}

test('transport errors and SDK cancellation or timeout acknowledgements still require Core retirement proof', async t => {
  const failures = [new Error('transport stopped'),
    Object.assign(new Error('Reader-Core request cancelled by caller: 42'), { requestId: 42 }),
    Object.assign(new Error('Reader-Core request timed out: 42'), { requestId: 42 })];
  for (const failure of failures) {
    await t.test(failure.message, () => verifyPreparationRetirement(failure));
  }
});

test('explicit pre-dispatch rejection and a structured terminal error release preparation fences without reconciliation', async () => {
  const failures = [new BookRequestNotDispatchedError('not dispatched'),
    new ReaderCoreRequestError({ protocolVersion: 1, type: 'error', requestId: 42,
      error: { code: 'CANCELLED', message: 'terminal', retryable: false } })];
  for (const failure of failures) {
    const calls: string[] = [];
    const coordinator = new BookAcquisitionCoordinator(async (method, _params, options) => {
      calls.push(method);
      if (method === 'chapter.content') {
        if (!(failure instanceof BookRequestNotDispatchedError)) options.onCoreAccepted?.(42);
        throw failure;
      }
      return result(method, calls.length);
    });
    try {
      const book = { sourceId: 'source-a', bookId: 'book-a' };
      await assert.rejects(coordinator.request('chapter.content', { ...book, preparationRevision: 1 }, {}, 'background'), failure);
      await coordinator.request('bookshelf.remove', book);
      assert.deepEqual(calls, ['chapter.content', 'bookshelf.remove']);
    } finally { coordinator.close(); }
  }
});

test('adjacent manga lease acquisition is foreground and session materialization is background', async () => {
  const identity = { ...sessionFixture().identity, chapterId: 'https://reader.test/chapter' };
  const pageId = `mp1:${'a'.repeat(64)}`;
  const chapter = { chapterIndex: 0, chapterTitle: 'Chapter 1', resources: [], cached: true,
    manifest: { chapter: identity, manifestVersion: 'manifest-1', sourceRuleVersion: 'source-1',
      decodeRevision: 'identity-v1' as const, pages: [{ ordinal: 0, pageId, resourceRef: `manga:${pageId}` }] } };
  const calls: [string, string | undefined][] = [];
  const runtime: ReadingGatewayRuntime = createDownloadRuntimePortFixture({
    request: async (method: string) => assert.fail(`Unexpected direct request: ${method}`),
    requestBook: async (method: string, params?: JsonObject, options?: BookRequestOptions, priority?: 'foreground' | 'background') => {
      calls.push([method, priority]);
      if (method === 'manga.cache.materialization.prepare') {
        assert.deepEqual(options, {});
        assert.deepEqual(params, { chapter: identity, manifestVersion: 'manifest-1', intent: calls.length === 1 ? 'cache' : 'download' });
        return result(method, calls.length, { ...params, token: `lease-${calls.length}` });
      }
      assert.equal(method, 'manga.cache.materialization.complete');
      assert.equal(params?.['token'], 'lease-2');
      return result(method, calls.length, { completed: true, manifestVersion: 'manifest-1' });
    },
  }, { imageResources: {
    markOfflineImageChapterComplete: async () => {},
    isOfflineImageChapterComplete: async () => true,
  } });
  const current = () => true;
  await new MangaSessionGateway(runtime).prepareMaterialization(chapter, 'cache', current, 'foreground');
  await MangaChapterPreparationCoordinator.forRuntime(runtime).prepareDownload(chapter, 1, current);
  assert.deepEqual(calls, [
    ['manga.cache.materialization.prepare', 'foreground'],
    ['manga.cache.materialization.prepare', 'background'],
    ['manga.cache.materialization.complete', 'background'],
  ]);
});

test('foreground catalog joins leave manga pagination and download readback in the background', async (t) => {
  const { identity, book, detailUrl, tocUrl, entries } = sessionFixture();
  const seed = { ...identity, ...book, detailUrl, contentKind: 'manga' as const };
  const pages = [0, 1].map(ordinal => {
    const pageId = `mp1:${String(ordinal).repeat(64)}`;
    return { ordinal, pageId, resourceRef: `manga:${pageId}` };
  });
  const chapter = { chapterIndex: 0, chapterTitle: 'Chapter 1', resources: [], cached: true,
    manifest: { chapter: { ...identity, chapterId: 'https://reader.test/chapter' },
      manifestVersion: 'manifest-1', sourceRuleVersion: 'source-1', decodeRevision: 'identity-v1' as const, pages: pages.slice(0, 1) } };
  for (const cacheFirst of [false, true]) await t.test(cacheFirst ? 'forceRefresh waits on a cache-first acquisition' :
    'forceRefresh joins an existing refresh', async () => {
    const calls: string[] = [];
    const releaseFirst = Promise.withResolvers<ReaderCoreResultEvent>();
    const release = Promise.withResolvers<ReaderCoreResultEvent>();
    const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
      calls.push(method);
      const id = calls.length;
      switch (method) {
        case 'source.check.run': return params['sourceId'] === 'first-check' ? releaseFirst.promise : release.promise;
        case 'source.check.ephemeral.run': return release.promise;
        case 'cache.book.status': return result(method, id, { ...identity, tocAvailable: false, chapters: [] });
        case 'source.list': return result(method, id, { sources: [{ sourceId: identity.sourceId, enabled: true, sourceVersion: 'v1' }] });
        case 'search-book.get': return result(method, id);
        case 'book.detail': return result(method, id, { ...identity, sourceVersion: 'v1', contentKind: 'manga', tocUrl,
          book: { bookId: identity.bookId, ...book } });
        case 'book.toc': return result(method, id, { ...identity, sourceVersion: 'v1', toc: [{ ...entries[0], variables: {} }] });
        case 'manga.pages.window':
          assert.deepEqual(params, { ...chapter.manifest.chapter, manifestVersion: 'manifest-1', start: 0, limit: 2 });
          return result(method, id, { ...chapter, manifest: { ...chapter.manifest, pages }, pageStart: 0, totalPages: 2 });
        case 'cache.download.operation.query': return result(method, id);
        default: return assert.fail(method);
      }
    });
    const gateway = new MangaSessionGateway({
      request: (method, params, options) => coordinator.request(method, params, options),
      requestBook: (method, params, options, priority) => coordinator.request(method, params, options, priority),
    });
    try {
      await coordinator.request('source.list');
      const held = [coordinator.request('source.check.run', { sourceId: 'first-check' }),
        coordinator.request('source.check.ephemeral.run', { sourceId: 'second-check' })];
      const catalog = coordinator.acquireBook(seed, { forceRefresh: !cacheFirst }, 'background');
      await setImmediate();
      const initial = ['source.list', 'source.check.run', 'source.check.ephemeral.run', 'search-book.get'];
      assert.deepEqual(calls, initial);
      if (cacheFirst) {
        // Let the cache miss settle, then occupy its slot before book.detail can start.
        held.push(coordinator.request('source.check.run', { sourceId: 'replacement-check' }));
        releaseFirst.resolve(result('source.check.run', 1));
        await setImmediate();
        initial.push('cache.book.status', 'source.check.run');
        assert.deepEqual(calls, initial);
      }
      const full = gateway.fullChapter(chapter, 2, () => true);
      const download = coordinator.request('cache.download.operation.query', { ...identity, action: 'prefetch' }, {}, 'background');
      const background = Promise.all([full, download, catalog, ...held]);
      void background.catch(() => {});

      const foreground = coordinator.acquireBook(seed, { forceRefresh: true }, 'foreground');
      void foreground.catch(() => {});
      await setImmediate();
      const expected = [...initial, 'book.detail', 'book.toc'];
      if (cacheFirst) expected.push('search-book.get', 'book.detail', 'book.toc');
      assert.deepEqual(calls, expected);
      const refreshed = await foreground;
      assert.equal((await catalog) === refreshed, !cacheFirst);
      releaseFirst.resolve(result('source.check.run', 1));
      release.resolve(result('source.check.run', 2));
      const [completed] = await background;
      assert.deepEqual(completed.manifest.pages, pages);
      assert.deepEqual(calls.slice(-2), ['manga.pages.window', 'cache.download.operation.query']);
    } finally {
      releaseFirst.resolve(result('source.check.run', 1));
      release.resolve(result('source.check.run', 2));
      coordinator.close();
    }
  });
});

test('cleanup protection readback runs while offline verification occupies both background slots', { timeout: 3000 }, async () => {
  const session = sessionFixture();
  session.entries.push({ ...session.entries[0], index: 1, url: 'https://reader.test/book/a/2' });
  const identity = session.identity;
  const calls: string[] = [];
  const releaseDisk = Promise.withResolvers<void>();
  const cleanupStarted = Promise.withResolvers<void>();
  const storageSummary = { totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0,
    protectedChapters: [], removedChapters: [], hasMore: false, completedQueueChapters: [], completedQueueHasMore: false };
  const transport = {
    async request(method: string, params: JsonObject) {
      calls.push(method);
      const id = calls.length;
      switch (method) {
        case 'cache.book.status': return result(method, id, { ...identity,
          chapters: session.entries.map(entry => ({ chapterIndex: entry.index, state: 'completed', cachedBytes: 10 })) });
        case 'bookshelf.list': return result(method, id, { total: 1,
          books: [{ ...identity, ...session.book, addedAt: 1, sortIndex: 0 }] });
        case 'cache.download.operation.query': return result(method, id, { head: null, receipt: null, canResumeOriginal: false });
        case 'cache.storage.summary': return result(method, id, storageSummary);
        case 'cache.storage.cleanup': return result(method, id, { ...storageSummary, removedContentBytes: 0 });
        case 'chapter.content':
          assert.equal(params['cacheOnly'], true);
          return result(method, id, { ...identity, content: 'Cached text' });
        default: return assert.fail(`Unexpected cleanup RPC ${method}`);
      }
    },
  };
  let waitingOnCleanup = 0;
  const direct = new ReaderRuntimeDirectExecutor({
    start: async () => {},
    currentRuntime: () => transport,
    isReady: () => true,
    readingEntryPreparations: () => ({ observeCoreChange: () => false, invalidateCachedChapters() {} }),
    images: { retireInvalidDisplaySessions() {} },
    mangaProbes: { beginRequest: () => undefined },
    waitForDownloadStorageIdle: () => {
      waitingOnCleanup += 1;
      return bridge.waitForDownloadStorageIdle();
    },
  } as never);
  const coordinator = new BookAcquisitionCoordinator((method, params, options) => direct.execute(method, params, options));
  const runtime = createDownloadRuntimePortFixture({
    bookAcquisitions: () => coordinator,
    request: (method: string, params?: JsonObject, options?: BookRequestOptions) => coordinator.request(method, params, options),
    supportsCoreCapability: (capability: string) => capability === 'chapter.content.cacheOnly.v1',
    readDownloadStorageBindings: () => bridge.readDownloadStorageBindings(),
  }, { imageResources: { isOfflineImageChapterComplete: async () => true } });
  const shelf = new ReaderCoreGateway(runtime as never);
  const bridge: InstanceType<typeof ReaderRuntimeDownloadsBridge> = new ReaderRuntimeDownloadsBridge({
    runtime,
    request: runtime.request,
    isCurrentReady: () => true,
    shelf: (current, background) => shelf.loadDownloadShelf(current, background),
    storage: () => ({
      setStorageLimits() {},
      captureReadingStorageInventory: async () => ({ files: [], writeRevision: 0 }),
      clearMangaRebuildableCache: async () => { cleanupStarted.resolve(); await releaseDisk.promise; },
      mangaStorageCapacity: async () => ({ cacheBudgetBytes: 1024 }),
      readingStorageFacts: async () => ({ physicalFiles: [], availableBytes: 1024, mangaClass: () => undefined }),
      isReadingStorageInventoryCurrent: () => true,
      readingStorageCleanupReceipt: async () => ({ deletedBytes: 0, deletedFiles: 0 }),
    }) as never,
  });
  try {
    const cleanup = bridge.getDownloadStorageGateway().cleanup();
    await cleanupStarted.promise;
    const projection = new ReadingOfflineGateway(runtime).loadProjection(session);
    const completed = Promise.all([cleanup, projection]);
    void completed.catch(() => {});
    await setImmediate();
    assert.equal(waitingOnCleanup, 2);
    assert.deepEqual(calls, ['cache.book.status']);
    releaseDisk.resolve();
    await setImmediate();
    const protectionRead = calls.indexOf('bookshelf.list');
    const cleanupDispatch = calls.indexOf('cache.storage.cleanup');
    const offlineDispatch = calls.indexOf('chapter.content');
    assert.ok(protectionRead >= 0 && protectionRead < cleanupDispatch && cleanupDispatch < offlineDispatch, calls.join(', '));
    const receiptRead = calls.indexOf('cache.download.operation.query');
    assert.ok(receiptRead > protectionRead && receiptRead < cleanupDispatch, calls.join(', '));
    const [receipt, entries] = await completed;
    assert.equal(receipt.cleanupError, undefined);
    assert.deepEqual(entries.map(entry => entry.downloadState), ['completed', 'completed']);
  } finally {
    releaseDisk.resolve();
    coordinator.close();
    await bridge.closeCoordinator();
  }
});

test('a queued read begin is withdrawn before a clear or removal releases the background slots', async () => {
  for (const mutation of ['cache.clear', 'bookshelf.remove']) {
    const held = Promise.withResolvers<ReaderCoreResultEvent>();
    const calls: string[] = [];
    const coordinator = new BookAcquisitionCoordinator(async (method) => {
      calls.push(method);
      if (method === 'cache.book.status' || method === 'manga.retention.list') return held.promise;
      return result(method, calls.length);
    });
    try {
      const book = { sourceId: 'source-a', bookId: 'book-a' };
      const background = ['cache.book.status', 'manga.retention.list'].map(method => coordinator.request(method, book, {}, 'background'));
      const begin = assert.rejects(coordinator.request('reading.preparation', { ...book, action: 'begin', reason: 'read' },
        {}, 'background'), BookRequestNotDispatchedError);
      await coordinator.request(mutation, { ...book, scope: 'book' });
      held.resolve(result('held', 1));
      await Promise.all([...background, begin]);
      assert.deepEqual(calls, ['cache.book.status', 'manga.retention.list', mutation]);
    } finally { coordinator.close(); }
  }
});

test('source supply admits only a generation-current version read even when the batch has no finish', async () => {
  const oldRead = Promise.withResolvers<ReaderCoreResultEvent>();
  const reads: Array<string | undefined> = [];
  let version = 'v1';
  const row = (sourceId: string, sourceVersion: string): JsonObject => ({ sourceId, sourceVersion, enabled: true });
  const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
    if (method === 'source.supply') { version = 'v2'; throw new Error('item acknowledged by Core but reply was lost'); }
    assert.equal(method, 'source.list');
    const sourceId = params['sourceId'] as string | undefined;
    reads.push(sourceId);
    if (reads.length === 2) return oldRead.promise;
    return result(method, reads.length, { sources: sourceId === undefined ? [row('source-a', version), row('source-b', 'other')] : [row(sourceId, version)] });
  }, (capability) => capability === 'source.list.byId.v1');
  try {
    await coordinator.request('source.list');
    const stale = coordinator.request('source.list', { sourceId: 'source-a' });
    await assert.rejects(coordinator.request('source.supply', { sourceId: 'source-a', operation: 'apply' }, {}, 'background'), /reply was lost/);
    assert.equal(await coordinator.currentSourceVersion('source-a'), 'v2');
    oldRead.resolve(result('source.list', 2, { sources: [row('source-a', 'v1')] }));
    await stale;
    assert.equal(await coordinator.currentSourceVersion('source-a'), 'v2');
    assert.equal(await coordinator.currentSourceVersion('source-b'), 'other');
    assert.deepEqual(reads, [undefined, 'source-a', 'source-a']);
  } finally { coordinator.close(); }
});

test('bundled source supply applies the shipped collection in one Core transaction',
  { skip: process.env['READER_HOST_TEST_TIER'] === 't0' ? 'requires real reader-cli (T1)' : false }, async () => {
  const rawFiles = new URL('../../entry/src/main/resources/rawfile/', import.meta.url);
  const read = (file: string) => readFile(new URL(file, rawFiles), 'utf8');
  const index = JSON.parse(await read('bundled-sources/index.json')) as {
    digest: string; items: { sourceId: string }[];
  };
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-core-bundled-source-batch-'));
  const operations: unknown[] = [];
  const updates: unknown[] = [];
  const refreshes: string[][] = [];
  const failures: string[] = [];
  const cli = await createRealCoreCliRuntime({ dataDirectory });
  try {
    const resources = {
      digest: index.digest, read, legacyIds: async () => [], current: () => true,
      request: (params: JsonObject, onUpdate?: NonNullable<BookRequestOptions['onUpdate']>) => {
        operations.push(params['operation']);
        return cli.request('source.supply', params, { onUpdate: event => {
          updates.push(event.kind);
          onUpdate?.(event);
        } });
      },
      onSourcesChanged: (ids: string[]) => { refreshes.push(ids); },
      failure: (sourceId: string, error: Error) => { failures.push(`${sourceId}: ${error.message}`); },
    };
    const summary = await supplyBundledSources(resources);
    assert.deepEqual(failures, []);
    assert.equal(summary.processed, 160);
    assert.equal(summary.installedOrUpgraded, 160);
    assert.equal(summary.failed, 0);
    assert.deepEqual(operations, ['status', 'status', 'applyBatch']);
    assert.deepEqual(updates, ['sourceChanged']);
    assert.deepEqual(refreshes, [index.items.map(item => item.sourceId)]);
    const listed = await cli.request('source.list');
    assert.equal((listed.data['sources'] as JsonObject[]).length, 160);
    assert.equal((await supplyBundledSources(resources)).installedOrUpgraded, 0);
    assert.deepEqual(operations, ['status', 'status', 'applyBatch', 'status']);
    assert.equal(refreshes.length, 1);
  } finally {
    await cli.close();
    await rm(dataDirectory, { recursive: true, force: true });
  }
});

test('real Core validates and publishes 161 source supply items atomically',
  { skip: process.env['READER_HOST_TEST_TIER'] === 't0' ? 'requires real reader-cli (T1)' : false }, async () => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-core-source-batch-capacity-'));
  const cli = await createRealCoreCliRuntime({ dataDirectory });
  const items = Array.from({ length: 161 }, (_, index) => {
    const sourceId = `https://sources.example.test/${index}`;
    const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
    const rules = { bookSourceUrl: sourceId };
    const document = JSON.stringify({ ...rules, bookSourceName: `Example ${index}`,
      builtinId: `fixture-${index}`, builtinVersion: 1, ruleFingerprint: sha256(JSON.stringify(rules)) });
    return { sourceId, document, itemDigest: sha256(document) };
  });
  const batch = { operation: 'applyBatch', bundleId: 'fixture', digest: 'fixture-v1', items };
  const updates: unknown[] = [];
  const options: BookRequestOptions = { onUpdate: event => updates.push(event.data['sourceIds']) };
  try {
    await assert.rejects(cli.request('source.supply', { ...batch,
      items: [...items.slice(0, -1), { ...items[160], itemDigest: '0'.repeat(64) }] }, options), /resource digest mismatch/);
    assert.deepEqual(updates, []);
    assert.deepEqual((await cli.request('source.list')).data['sources'], []);
    const accepted = await cli.request('source.supply', batch, options);
    assert.equal(accepted.data['complete'], true);
    assert.equal((accepted.data['items'] as JsonObject[]).filter(item => item['changed'] === true).length, 161);
    assert.deepEqual(updates, [items.map(item => item.sourceId)]);
    assert.deepEqual((await cli.request('source.supply', { operation: 'status', bundleId: batch.bundleId,
      digest: batch.digest })).data, { complete: true });
  } finally {
    await cli.close();
    await rm(dataDirectory, { recursive: true, force: true });
  }
});

test('bundled source supply refreshes open searches once after committed batch updates', { timeout: 3000 }, async (t) => {
  const rawFiles = new URL('../../entry/src/main/resources/rawfile/', import.meta.url);
  const read = (file: string) => readFile(new URL(file, rawFiles), 'utf8');
  const index = JSON.parse(await read('bundled-sources/index.json')) as {
    bundleId: string; digest: string; items: { sourceId: string; itemDigest: string; file: string }[];
  };
  const [first, second, ...unchanged] = index.items;
  for (const outcome of ['item failure', 'resource failure', 'interruption', 'complete', 'commit with lost acknowledgment', 'update with lost acknowledgment', 'timeout without a commit']) await t.test(outcome, async () => {
    const sources = new Map([first, second].map(({ sourceId }) => [sourceId, 'v1']));
    const receipts = new Map(unchanged.map(item => [item.sourceId, item.itemDigest]));
    receipts.set(first.sourceId, '0'.repeat(64));
    const updates: string[] = [];
    let sourceReads = 0, publications = 0, resets = 0, readbacks = 0;
    let current = true;
    const committedDespiteTimeout = outcome === 'commit with lost acknowledgment' || outcome === 'update with lost acknowledgment';
    const noCommit = outcome === 'timeout without a commit';
    const itemFailure = outcome === 'item failure';
    const resourceFailure = outcome === 'resource failure';
    const committed = outcome === 'complete' || committedDespiteTimeout;
    const coordinator = new BookAcquisitionCoordinator(async (method, params, options) => {
      switch (method) {
        case 'source.list':
          sourceReads += 1;
          return result(method, 1, { sources: Array.from(sources, ([sourceId, sourceVersion]) =>
            ({ sourceId, sourceVersion, name: sourceId, enabled: true, bookSourceType: 0 })) });
        case 'search.history.list': return result(method, 2, { keywords: [], count: 0 });
        case 'source.supply': {
          const operation = params['operation'];
          if (operation === 'status') {
            if (params['bundleId'] !== index.bundleId) return result(method, 3, { items: [] });
            if (updates.length > 0) {
              assert.deepEqual(updates, [first.sourceId, second.sourceId]);
              assert.equal(publications, 0);
              readbacks += 1;
            }
            return result(method, 3, { items: Array.from(receipts, ([sourceId, itemDigest]) => ({ sourceId, itemDigest, dirty: false })) });
          }
          assert.equal(operation, 'applyBatch');
          assert.equal(publications, 0);
          const items = params['items'] as JsonObject[];
          updates.push(...items.map(item => item['sourceId'] as string));
          if (itemFailure) throw new Error('Second item rejected the batch');
          if (noCommit) throw new Error('Reader-Core request timed out: 5');
          const applied = items.map(item => {
            const sourceId = item['sourceId'] as string;
            sources.set(sourceId, 'v2');
            receipts.set(sourceId, item['itemDigest'] as string);
            return { sourceId, accepted: true, changed: true };
          });
          if (outcome === 'commit with lost acknowledgment') throw new Error('Reader-Core request timed out: 5');
          options.onUpdate?.({ protocolVersion: 1, type: 'update', requestId: 5, kind: 'sourceChanged',
            data: { bundleId: index.bundleId, sourceIds: updates } });
          if (outcome === 'update with lost acknowledgment') throw new Error('Reader-Core request timed out: 5');
          return result(method, 5, { complete: true, items: applied });
        }
        default: return assert.fail(method);
      }
    });
    const refreshed = Promise.withResolvers<void>();
    const search: SearchHost = new SearchHost(() => coordinator, () => true, () => {
      if (search.sourceState === 'ready' && search.sources().some(source => source.sourceVersion === 'v2')) refreshed.resolve();
    });
    const unsubscribe = coordinator.subscribe(change => {
      if (change.reset) resets += 1;
      search.refreshCandidates(change);
    });
    try {
      search.open();
      await setImmediate();
      assert.equal(search.sources().find(source => source.sourceId === first.sourceId)?.sourceVersion, 'v1');
      const summary = await supplyBundledSources({
        digest: index.digest, legacyIds: async () => [], current: () => current,
        read: async file => {
          if (resourceFailure && file === second.file) throw new Error('Bundle document unavailable');
          const text = await read(file);
          if (outcome === 'interruption' && file !== 'bundled-sources/index.json') current = false;
          return text;
        },
        request: (params, onUpdate) => coordinator.request('source.supply', params, { onUpdate }, 'background'),
        onSourcesChanged: ids => { publications += 1; coordinator.bundledSourcesChanged(ids); },
      });
      assert.deepEqual(updates, outcome === 'interruption' || resourceFailure ? [] : [first.sourceId, second.sourceId]);
      assert.equal(summary.failed, resourceFailure ? 1 : itemFailure || committedDespiteTimeout || noCommit ? 2 : 0);
      assert.equal(summary.interrupted, outcome === 'interruption');
      assert.equal(summary.installedOrUpgraded, outcome === 'complete' ? 2 : 0);
      assert.equal(readbacks, itemFailure || committedDespiteTimeout || noCommit ? 1 : 0);
      assert.equal(publications, committed ? 1 : 0);
      if (committed) await refreshed.promise;
      assert.equal(resets, committed ? 1 : 0);
      assert.equal(sourceReads, committed ? 2 : 1);
      const version = committed ? 'v2' : 'v1';
      assert.equal(search.sources().find(source => source.sourceId === first.sourceId)?.sourceVersion, version);
      assert.equal(await coordinator.currentSourceVersion(first.sourceId), version);
    } finally {
      unsubscribe();
      search.close();
      coordinator.close();
    }
  });
});

test('bundled source supply resumes older receipts without restoring predecessor withdrawals', async () => {
  const rawFiles = new URL('../../entry/src/main/resources/rawfile/', import.meta.url);
  const read = (file: string) => readFile(new URL(file, rawFiles), 'utf8');
  const index = JSON.parse(await read('bundled-sources/index.json')) as {
    bundleId: string; digest: string; items: { sourceId: string; itemDigest: string; file: string }[];
  };
  const [withdrawn, pending, ...settled] = index.items;
  const retired = 'https://retired.example.test';
  const operations: unknown[] = [];
  const published: string[][] = [];
  const summary = await supplyBundledSources({
    digest: index.digest, read, legacyIds: async () => [pending.sourceId], current: () => true,
    async request(params, onUpdate) {
      operations.push(params['operation']);
      switch (params['operation']) {
        case 'status': {
          const items = params['bundleId'] === index.bundleId
            ? [...settled.map(item => ({ ...item, dirty: false })),
              { sourceId: pending.sourceId, itemDigest: 'prior', dirty: true },
              { sourceId: retired, itemDigest: 'prior', dirty: true }]
            : [{ sourceId: withdrawn.sourceId, itemDigest: 'withdrawn', dirty: false }];
          return result('source.supply', 1, { items });
        }
        case 'withdraw': {
          assert.equal(params['sourceId'], retired);
          return result('source.supply', 2, { accepted: true, changed: true });
        }
        case 'applyBatch': {
          assert.deepEqual(params['items'], [{ sourceId: pending.sourceId, itemDigest: pending.itemDigest,
            document: await read(pending.file), legacyManaged: true }]);
          onUpdate?.({ protocolVersion: 1, type: 'update', requestId: 3, kind: 'sourceChanged',
            data: { bundleId: index.bundleId, sourceIds: [pending.sourceId] } });
          return result('source.supply', 3, { complete: true,
            items: [{ sourceId: pending.sourceId, accepted: true, changed: true }] });
        }
        default: return assert.fail(String(params['operation']));
      }
    },
    onSourcesChanged: ids => published.push(ids),
  });
  assert.deepEqual(operations, ['status', 'status', 'withdraw', 'applyBatch']);
  assert.equal(summary.processed, 160);
  assert.equal(summary.installedOrUpgraded, 2);
  assert.deepEqual(published, [[retired, pending.sourceId]]);
});

test('a complete older source supply with an unsealed digest only seals its receipt', async () => {
  const rawFiles = new URL('../../entry/src/main/resources/rawfile/', import.meta.url);
  const index = JSON.parse(await readFile(new URL('bundled-sources/index.json', rawFiles), 'utf8')) as {
    bundleId: string; digest: string; items: Array<{ sourceId: string; itemDigest: string }>;
  };
  const expected = index.items.map(({ sourceId, itemDigest }) => ({ sourceId, itemDigest }));
  const operations: unknown[] = [];
  const summary = await supplyBundledSources({
    digest: index.digest, legacyIds: async () => [], current: () => true,
    read: file => {
      assert.equal(file, 'bundled-sources/index.json');
      return readFile(new URL(file, rawFiles), 'utf8');
    },
    async request(params) {
      const operation = params['operation'];
      operations.push(operation);
      if (operation === 'status') {
        const items = params['bundleId'] === index.bundleId ? expected.map(item => ({ ...item, dirty: false })) : [];
        return result('source.supply', 1, { items });
      }
      assert.equal(operation, 'finish');
      assert.equal(params['bundleId'], index.bundleId);
      assert.deepEqual(params['expected'], expected);
      return result('source.supply', 2, { complete: true });
    },
    onSourcesChanged: () => assert.fail('sealing old item receipts must not reload sources'),
  });
  assert.deepEqual(operations, ['status', 'status', 'finish']);
  assert.equal(summary.processed, expected.length);
  assert.equal(summary.failed, 0);
});

test('a reconciled supply commit invalidates the old versions cached after a batch timeout without an open search', { timeout: 3000 }, async () => {
  const rawFiles = new URL('../../entry/src/main/resources/rawfile/', import.meta.url);
  const read = (file: string) => readFile(new URL(file, rawFiles), 'utf8');
  const index = JSON.parse(await read('bundled-sources/index.json')) as {
    bundleId: string; digest: string; items: { sourceId: string; itemDigest: string }[];
  };
  const [first, second, ...unchanged] = index.items;
  const changedIds = [first.sourceId, second.sourceId];
  const untouched = unchanged[0].sourceId;
  const readbackStarted = Promise.withResolvers<void>();
  const commit = Promise.withResolvers<void>();
  const requested: string[] = [];
  const sourceReads: Array<string | undefined> = [];
  const notices: string[][] = [];
  const receipt = (item: typeof first) => ({ sourceId: item.sourceId, itemDigest: item.itemDigest, dirty: false });
  let version = 'v1', readbacks = 0;
  const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
    if (method === 'source.list') {
      const sourceId = params['sourceId'] as string | undefined;
      sourceReads.push(sourceId);
      const rows = [...changedIds, untouched].map(id => ({ sourceId: id, enabled: true,
        sourceVersion: id === untouched ? 'untouched' : version }));
      return result(method, 1, { sources: sourceId === undefined ? rows : rows.filter(row => row.sourceId === sourceId) });
    }
    assert.equal(method, 'source.supply');
    if (params['operation'] === 'applyBatch') {
      requested.push(...(params['items'] as JsonObject[]).map(item => item['sourceId'] as string));
      throw new Error('Reader-Core request timed out: 2');
    }
    assert.equal(params['operation'], 'status');
    if (params['bundleId'] !== index.bundleId) return result(method, 3, { items: [] });
    if (requested.length === 0) return result(method, 4, { items: unchanged.map(receipt) });
    readbacks += 1;
    readbackStarted.resolve();
    await commit.promise;
    return result(method, 5, { items: index.items.map(receipt) });
  }, capability => capability === 'source.list.byId.v1');
  try {
    await coordinator.request('source.list');
    const supply = supplyBundledSources({
      digest: index.digest, read, legacyIds: async () => [], current: () => true,
      request: params => coordinator.request('source.supply', params, {}, 'background'),
      onSourcesChanged: ids => { notices.push(ids); coordinator.bundledSourcesChanged(ids); },
    });
    void supply.catch(() => {});
    await readbackStarted.promise;
    assert.deepEqual(requested, changedIds);
    // The caller read has timed out, but Core still serves the old rules until the commit.
    await coordinator.request('source.list');
    assert.equal(await coordinator.currentSourceVersion(first.sourceId), 'v1');
    assert.equal(await coordinator.currentSourceVersion(second.sourceId), 'v1');
    assert.deepEqual(sourceReads, [undefined, undefined]);

    version = 'v2';
    commit.resolve();
    const summary = await supply;
    assert.equal(summary.failed, 2);
    assert.equal(summary.installedOrUpgraded, 0);
    assert.equal(readbacks, 1);
    assert.deepEqual(notices, [changedIds]);
    assert.equal(await coordinator.currentSourceVersion(first.sourceId), 'v2');
    assert.equal(await coordinator.currentSourceVersion(second.sourceId), 'v2');
    assert.equal(await coordinator.currentSourceVersion(untouched), 'untouched');
    assert.deepEqual(sourceReads, [undefined, undefined, ...changedIds]);
  } finally {
    commit.resolve();
    coordinator.close();
  }
});

test('a lost supply batch ACK with failed readback invalidates all unresolved sources once', async () => {
  const rawFiles = new URL('../../entry/src/main/resources/rawfile/', import.meta.url);
  const read = (file: string) => readFile(new URL(file, rawFiles), 'utf8');
  const index = JSON.parse(await read('bundled-sources/index.json')) as {
    bundleId: string; digest: string; items: { sourceId: string; itemDigest: string }[];
  };
  const expectedIds = index.items.slice(0, 2).map(item => item.sourceId);
  const attempted: string[] = [];
  const notices: string[][] = [];
  let readbacks = 0;
  const summary = await supplyBundledSources({
    digest: index.digest, read, legacyIds: async () => [], current: () => true,
    async request(params) {
      if (params['operation'] === 'applyBatch') {
        attempted.push(...(params['items'] as JsonObject[]).map(item => item['sourceId'] as string));
        throw new Error('Source supply ACK lost');
      }
      assert.equal(params['operation'], 'status');
      if (params['bundleId'] !== index.bundleId) return result('source.supply', 1, { items: [] });
      if (String(params['digest']).endsWith(':readback')) {
        readbacks += 1;
        throw new Error('Source supply readback unavailable');
      }
      return result('source.supply', 2, { items: index.items.slice(2).map(item => ({ ...item, dirty: false })) });
    },
    onSourcesChanged: ids => notices.push(ids),
  });
  assert.deepEqual(attempted, expectedIds);
  assert.equal(readbacks, 1);
  assert.deepEqual(notices, [expectedIds]);
  assert.equal(summary.failed, 2);
  assert.equal(summary.installedOrUpgraded, 0);
});

test('explicit pause and cancel finish while both background slots are occupied', async t => {
  await t.test('without a queued report', () => verifySaturatedDownloadControls(false));
  await t.test('with a queued same-chapter report', () => verifySaturatedDownloadControls(true));
});

async function verifySaturatedDownloadControls(withQueuedReport: boolean): Promise<void> {
  const book = sessionFixture().identity;
  const chapter = { ...book, chapterIndex: 0 };
  const release = Promise.withResolvers<ReaderCoreResultEvent>();
  const calls: string[] = [];
  const query = 'cache.download.operation.query';
  const settle = 'cache.download.operation.settle';
  const report = 'cache.chapter.materialization.report';
  let receipt: { binding: JsonObject; action: string; phase: string; data: JsonObject } | undefined;
  const originals = new Map<string, JsonObject>();
  const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
    calls.push(method);
    const id = calls.length;
    switch (method) {
      case 'source.check.run':
      case 'cache.book.prefetch': return release.promise;
      case 'cache.book.status': return result(method, id, { ...book, chapters: [] });
      case query: {
        const head = params['action'] === 'prefetch' ? undefined : receipt;
        if (params['expected'] !== undefined) {
          const original = originals.get(String(params['operationId']));
          assert.ok(original, 'read back the exact admitted operation');
          assert.deepEqual(params['expected'], { action: params['action'], params: original });
        }
        return result(method, id, { head: head?.binding ?? null,
          receipt: head !== undefined && head.binding['operationId'] === params['operationId'] ? head : null });
      }
      case report:
      case 'cache.download.pause':
      case 'cache.download.cancel': {
        const action = method === report ? 'report' : method === 'cache.download.pause' ? 'pause' : 'cancel';
        const sequence = action === 'report' ? 1 : Number(withQueuedReport) + (action === 'pause' ? 1 : 2);
        assert.equal(params['sequence'], sequence);
        assert.equal(receipt?.phase, sequence === 1 ? undefined : 'settled');
        originals.set(String(params['operationId']), params);
        const data = { ...chapter, state: action === 'report' ? 'completed' : action === 'pause' ? 'paused' : 'cancelled' };
        receipt = { binding: { operationId: params['operationId']!, sequence: params['sequence']!, payloadFingerprint: 'fingerprint' },
          action, phase: 'committed', data };
        if (action === 'pause') throw new Error('Pause reply was lost');
        return result(method, id, data);
      }
      case settle:
        assert.ok(receipt);
        assert.deepEqual(params, { ...chapter, action: receipt.action, ...receipt.binding });
        receipt.phase = 'settled';
        return result(method, id, { ...receipt });
      default: return assert.fail(method);
    }
  });
  const runtime: ReadingGatewayRuntime = {
    request: (method, params, options) => coordinator.request(method, params, options),
    requestBook: (method, params, options, priority) => coordinator.request(method, params, options, priority),
  };
  const core = new DownloadCore(createDownloadRuntimePortFixture(runtime));
  try {
    const blockers = ['source.check.run', 'cache.book.prefetch'];
    const held = blockers.map(method => coordinator.request(method, { sourceId: 'unrelated', bookId: 'other' }, {}, 'background'));
    await setImmediate();
    assert.deepEqual(calls, blockers);
    const status = core.status(book, () => true);
    const recovery = core.recoverTextPrefetch(book, async () => assert.fail('there is no pending prefetch'));
    const background = Promise.all([...held, status, recovery]);
    void background.catch(() => {});
    const materialization = withQueuedReport ? core.requestExact(report, { ...chapter, token: 'lease', outcome: 'completed' }) : undefined;
    void materialization?.catch(() => {});
    await setImmediate();
    assert.deepEqual(calls, blockers);
    const controls = Promise.all([core.control(book, 0, 'pause'), core.control(book, 0, 'cancel')]);
    void controls.catch(() => {});
    await setImmediate();
    const reportCalls = withQueuedReport ? [query, report, query, settle] : [];
    const pauseQueries = withQueuedReport ? [query, query] : [query];
    assert.deepEqual(calls, [...blockers, ...reportCalls, ...pauseQueries, 'cache.download.pause', query, settle,
      query, query, 'cache.download.cancel', query, settle]);
    if (materialization !== undefined) assert.deepEqual((await materialization).data, { ...chapter, state: 'completed' });
    assert.deepEqual(await controls, [{ ...chapter, state: 'paused' }, { ...chapter, state: 'cancelled' }]);
    release.resolve(result('held', 1));
    await background;
    assert.deepEqual(calls.slice(-2), ['cache.book.status', query]);
  } finally {
    release.resolve(result('held', 1));
    coordinator.close();
  }
}

test('Explore and download receipt commands use the production foreground and background lanes', async () => {
  const dispatched: { method: string; gate: PromiseWithResolvers<ReaderCoreResultEvent> }[] = [];
  const coordinator = new BookAcquisitionCoordinator((method) => {
    const gate = Promise.withResolvers<ReaderCoreResultEvent>();
    dispatched.push({ method, gate });
    return gate.promise;
  });
  const finish = (index: number): void => dispatched[index].gate.resolve(result(dispatched[index].method, index + 1));
  const background = ['cache.book.status', 'manga.retention.list', 'source.supply', 'source.supply',
    'cache.download.operation.query', 'cache.download.operation.query',
    'cache.download.operation.settle', 'cache.download.operation.settle'];
  try {
    const pending = background.map(method => coordinator.request(method, {}, {}, 'background'));
    for (let index = 0; index < 8; index += 1)
      pending.push(coordinator.request('book.search', { keyword: String(index) }, {}, 'foreground'));
    pending.push(coordinator.request('source.explore', {}, {}, 'foreground'),
      coordinator.request('source.exploreKinds', {}, {}, 'foreground'));
    assert.deepEqual(dispatched.map(entry => entry.method), [...background.slice(0, 2), ...Array(8).fill('book.search')]);

    finish(0);
    await setImmediate();
    assert.equal(dispatched[10]?.method, 'source.explore');
    finish(1);
    await setImmediate();
    assert.equal(dispatched[11]?.method, 'source.exploreKinds');
    for (let index = 2; index < pending.length; index += 1) {
      finish(index);
      await setImmediate();
    }
    await Promise.all(pending);
    assert.deepEqual(dispatched.slice(12).map(entry => entry.method), background.slice(2));
  } finally {
    coordinator.close();
  }
});
