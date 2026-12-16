import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import type { BookRequestOptions } from '../../entry/src/main/ets/common/BookRequestTypes.ts';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB, STRICT_PERFORMANCE_KIT_STUB, createRealCoreHarmonyIndexResolver,
  createStrictOhosUtilStub, registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const coreResolver = createRealCoreHarmonyIndexResolver(import.meta.url);
const sessionImports: string[] = [];
let loadingDownloadCore = true;
const hooks = registerStrictHarmonyHooks({
  resolve(specifier, context, nextResolve) {
    if (loadingDownloadCore && /\/ReadingSessionGateway(?:\.ts)?$/.test(specifier)) sessionImports.push(specifier);
    return coreResolver(specifier, context, nextResolve);
  },
  specifiers: {
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
  },
});
const { DownloadCore } = await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
loadingDownloadCore = false;
const { ReadingSessionGateway } = await import('../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts');
const { ReadingOfflineGateway, TextPrefetchSuspended } = await import('../../entry/src/main/ets/features/reading/application/ReadingOfflineGateway.ts');
hooks.deregister();

test('loading DownloadCore does not load the reading session gateway', () => {
  assert.deepEqual(sessionImports, []);
});

test('download rows and reading enforce the same local Core catalog identity and entry checks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-download-local-toc-'));
  try {
    const cli = await createRealCoreCliRuntime({ dataDirectory: join(root, 'core') });
    try {
      const text = '第一章 开始\n这是本地目录第一章的正文。\n第二章 回家\n这是本地目录第二章的正文。';
      const bookId = 'local:' + createHash('sha256').update(text).digest('hex');
      const book = { sourceId: 'local', bookId, title: '本地目录', author: 'Test', addedAt: 1, contentKind: 'text' as const };
      const filePath = join(root, 'catalog.txt');
      await writeFile(filePath, text);
      const { data: parsed } = await cli.request('import.parse', {
        kind: 'localBook', input: { bookId, fileName: 'catalog.txt', filePath },
      });
      const { data: stored } = await cli.request('import.persist', { transactionId: 'local-toc', parsed });
      await cli.request('import.finalize', { rollbackToken: stored.rollbackToken });
      const { data } = await cli.request('local_book.toc', { bookId });
      const toc = data.toc as JsonObject[];
      assert.ok(toc.length > 0);
      const expected = toc.map(entry => [entry.index, entry.title]);
      const guards: Array<() => boolean> = [];
      let current = true;
      let change: JsonObject = {};
      const runtime = createDownloadRuntimePortFixture({
        async request(method: string, params: JsonObject = {}, options?: BookRequestOptions) {
          if (method === 'cache.book.status') return cli.request(method, params);
          assert.equal(method, 'local_book.toc');
          assert.deepEqual(params, { bookId });
          assert.ok(options?.shouldCancel);
          guards.push(options.shouldCancel);
          const event = await cli.request(method, params);
          return { ...event, data: { ...event.data, ...change } };
        },
      });
      const downloads = new DownloadCore(runtime);
      try {
        const read = () => ReadingSessionGateway.loadLocalToc(runtime, bookId, () => current);
        const rows = () => downloads.rows(book, () => current);
        const reading = await read();
        const download = await rows();
        assert.deepEqual(reading.entries.map(row => [row.index, row.title]), expected);
        assert.deepEqual(download.chapters.map(row => [row.index, row.title]), expected);
        assert.ok(download.ready && download.confirmed && download.saved() === toc.length);
        assert.deepEqual(guards.map(cancel => cancel()), [false, false]);
        current = false;
        assert.deepEqual(guards.map(cancel => cancel()), [true, true]);
        current = true;
        const cases: Array<[JsonObject, RegExp]> = [
          [{ sourceId: 'online' }, /non-local sourceId/],
          [{ bookId: bookId + '-other' }, /mismatched bookId/],
          [{ toc: [toc[0], toc[0]] }, /duplicate chapter index/],
          [{ toc: [{ ...toc[0], level: 0 }] }, /invalid navigation level/],
          [{ toc: [{ ...toc[0], displayTitle: 1 }] }, /displayTitle is invalid/],
        ];
        for (const [damage, reason] of cases) {
          change = damage;
          await assert.rejects(read(), reason);
          await assert.rejects(rows(), reason);
        }
      } finally { downloads.dispose(); }
    } finally { await cli.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('only gate cancellation of a live text range is resumable', async () => {
  const session: RemoteReadingSession = {
    identity: { sourceId: 'remote', bookId: 'title' }, acquisitionMode: 'offline', contentKind: 'text',
    book: { title: 'Text', author: 'Test' }, detailUrl: '', tocUrl: '', continuationVariables: [], hostRequirements: [],
    entries: [{ index: 0, title: 'First', url: 'https://example.test/1', variables: [] }],
  };
  const cancelled = Object.assign(new Error('transport stopped'), { code: 'CANCELLED' });
  const cases = [
    { gate: true, retired: false, error: cancelled, resumable: true },
    { gate: false, retired: false, error: new Error('Reader-Core request cancelled by caller: 42'), resumable: false },
    { gate: true, retired: false, error: Object.assign(new Error('read failed'), { code: 'EIO' }), resumable: false },
    { gate: true, retired: true, error: cancelled, resumable: false },
  ];
  for (const { gate, retired, error, resumable } of cases) {
    let live = true;
    let paused = false;
    const runtime = createDownloadRuntimePortFixture({
      async request(method: string, params: JsonObject = {}, options?: BookRequestOptions): Promise<never> {
        assert.equal(method, 'cache.book.prefetch');
        assert.deepEqual([params.sourceId, params.bookId, params.chapterRange], ['remote', 'title', [0, 1]]);
        assert.equal(options?.shouldCancel?.(), false);
        options?.onCoreAccepted?.(42);
        paused = gate;
        assert.equal(options?.shouldCancel?.(), gate);
        live = !retired;
        throw error;
      },
    });
    const offline = new ReadingOfflineGateway(runtime, undefined, true);
    await assert.rejects(offline.prefetchTextRange(session, 0, 1, {
      isCurrent: () => live, suspendWire: () => paused, keepRange: () => true, wantsChapter: index => index === 0,
      onProgress: () => assert.fail('a failed wire cannot confirm a chapter'),
      onBookChanged: () => assert.fail('a failed wire cannot publish a book change'),
    }), failure => resumable ? failure instanceof TextPrefetchSuspended : failure === error);
  }
});
