import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const noopProxy = 'const fn = () => noop; const noop = new Proxy(fn, { get: (_t, k) => k === "then" ? undefined : noop, construct: () => noop });';
const portModules = new Map<string, string>([
  ['@kit.ArkData', 'export const uniformTypeDescriptor = { getUniformDataTypeByFilenameExtension: () => "" };'],
  ['@kit.PerformanceAnalysisKit', 'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };'],
  ['@ohos.hilog', 'export default { info() {}, warn() {}, error() {}, debug() {} };'],
  ['@ohos.util', `
    export default {
      TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
      TextDecoder: { create(e = 'utf-8', o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } },
      generateRandomUUID: () => '00000000-0000-4000-8000-000000000001',
    };
  `],
]);

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('/ReaderRuntimeOwner') || specifier.endsWith('/ReaderRuntimeOwner.ts')) {
      return { url: `data:text/javascript,${encodeURIComponent('export class ReaderRuntimeOwner {}')}`, shortCircuit: true };
    }
    const port = portModules.get(specifier);
    if (port !== undefined) {
      return { url: `data:text/javascript,${encodeURIComponent(port)}`, shortCircuit: true };
    }
    if (specifier.startsWith('@ohos.') || specifier.startsWith('@kit.')) {
      return {
        url: `data:text/javascript,${encodeURIComponent(`${noopProxy} export default noop;`)}`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { LocalBookImportGateway } =
  await import('../../entry/src/main/ets/features/bookshelf/application/LocalBookImportGateway.ts');
hooks.deregister();

function makeRuntimeStub(options: {
  sourcePath?: string;
  shelfBook?: Record<string, unknown>;
  tocEntries?: Array<Record<string, unknown>>;
  tocError?: Error;
  parseError?: Error;
  failFinalize?: boolean;
  created?: boolean;
  addError?: Error;
}) {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  let commits = 0;
  let parseDelay: Promise<void> | undefined;
  const runtime = {
    async retainedLocalBookSourcePath(_bookId: string) {
      return options.sourcePath;
    },
    async commitLocalBookInput(input: Record<string, unknown>) {
      commits += 1;
      return { bookId: input['bookId'], assetKind: input['assetKind'], path: '/tmp/committed', created: true };
    },
    async discardLocalBookInput() {},
    setParseGate(promise: Promise<void>) {
      parseDelay = promise;
    },
    async request(method: string, params: Record<string, unknown>) {
      calls.push({ method, params });
      if (method === 'bookshelf.get') {
        return {
          data: {
            book: options.shelfBook ?? null,
            originalExpectation: { state: 'present' },
          },
        };
      }
      if (method === 'local_book.toc') {
        if (options.tocError !== undefined) throw options.tocError;
        return {
          data: {
            sourceId: 'local',
            bookId: params['bookId'],
            toc: options.tocEntries ?? [],
          },
        };
      }
      if (method === 'import.parse') {
        if (parseDelay !== undefined) await parseDelay;
        if (options.parseError !== undefined) throw options.parseError;
        return {
          data: {
            preview: {
              title: 'Test Novel',
              author: 'Author',
              summary: { integrity: { schemaVersion: 1, readability: 'complete' } },
              firstChapter: 'Ch 1',
            },
          },
        };
      }
      if (method === 'import.persist') {
        return {
          data: {
            persisted: {
              kind: 'localBook',
              data: {
                book: {
                  bookId: 'book-local-1',
                  title: 'Test Novel',
                  author: 'Author',
                  kind: 'novel',
                  lastChapter: 'Ch 4',
                },
              },
            },
            rollbackToken: { kind: 'localBook', transactionId: params['transactionId'], journal: {} },
          },
        };
      }
      if (method === 'import.finalize') {
        if (options.failFinalize) throw new Error('finalize boom');
        return { data: { kind: 'localBook', data: { finalized: true } } };
      }
      if (method === 'import.rollback') {
        return { data: { rolledBack: true } };
      }
      if (method === 'bookshelf.add') {
        if (options.addError !== undefined) throw options.addError;
        return { data: { sourceId: 'local', bookId: 'book-local-1', created: options.created ?? false, addedAt: 1 } };
      }
      throw new Error(`unexpected method: ${method}`);
    },
  };
  return { runtime, calls, getCommits: () => commits };
}

test('rematerializeRetainedLocalBook returns false when retained .source file is missing', async () => {
  const { runtime, calls } = makeRuntimeStub({ sourcePath: undefined });
  const gateway = new LocalBookImportGateway(runtime as never);
  assert.equal(await gateway.rematerializeRetainedLocalBook('book-missing', 'Novel'), false);
  assert.equal(calls.length, 0);
});

test('rematerializeRetainedLocalBook deduplicates concurrent calls, runs parse/persist/finalize without upsertBook, and preserves .source', async () => {
  const { runtime, calls } = makeRuntimeStub({ sourcePath: '/files/reader-import/books/abc.source' });
  const gate = Promise.withResolvers<void>();
  runtime.setParseGate(gate.promise);
  const gateway = new LocalBookImportGateway(runtime as never);

  const p1 = gateway.rematerializeRetainedLocalBook('book-local-1', 'ReaderFramework');
  const p2 = gateway.rematerializeRetainedLocalBook('book-local-1', 'ReaderFramework');
  await Promise.resolve();
  gate.resolve();
  assert.deepEqual(await Promise.all([p1, p2]), [true, true]);

  assert.deepEqual(calls.map(c => c.method), ['import.parse', 'import.persist', 'import.finalize']);
  assert.equal((calls[0].params['input'] as Record<string, unknown>)['fileName'], 'ReaderFramework.txt');
});

test('preserveExisting fast-paths readable books but repairs unmaterialized books', async () => {
  const selection = {
    state: 'ready',
    input: { bookId: 'book-local-1', fileName: 'Novel.txt', stagedPath: '/tmp/staged.source', assetKind: 'source' },
  } as const;

  const healthy = makeRuntimeStub({
    shelfBook: { sourceId: 'local', bookId: 'book-local-1', title: 'Novel', author: 'A', addedAt: 1, sortIndex: 1, lastReadAt: 2 },
    tocEntries: [{ index: 0, title: 'Ch 1', url: 'local://0' }],
  });
  const healthyResult = await new LocalBookImportGateway(healthy.runtime as never)
    .importPreparedSelections([selection as never], undefined, true);
  assert.equal(healthyResult.imported, 1, JSON.stringify(healthyResult.items));
  assert.equal(healthyResult.items[0].disposition, 'existing');
  assert.equal(healthy.getCommits(), 1);
  assert.equal(healthy.calls.some(c => c.method === 'import.parse' || c.method === 'import.persist'), false);

  const unadopted = makeRuntimeStub({
    shelfBook: { sourceId: 'local', bookId: 'book-local-1', title: 'Novel', author: 'A', addedAt: 1, sortIndex: 1, lastReadAt: 2 },
    tocError: new Error('local_book_not_materialized'),
  });
  const repairedResult = await new LocalBookImportGateway(unadopted.runtime as never)
    .importPreparedSelections([selection as never], undefined, true);
  assert.equal(repairedResult.imported, 1, JSON.stringify(repairedResult.items));
  assert.equal(unadopted.getCommits(), 1);
  assert.deepEqual(
    unadopted.calls.map(c => c.method),
    ['bookshelf.get', 'local_book.toc', 'import.parse', 'import.persist', 'bookshelf.add', 'import.finalize'],
  );
});

test('rematerializeRetainedLocalBook records migration failure copy separately and clears it on next retry', async () => {
  const migrationStub = makeRuntimeStub({
    sourcePath: '/files/reader-import/books/migr.source',
    parseError: new Error('local_book_position_migration_required: existing progress and bookmarks were preserved'),
  });
  const gateway = new LocalBookImportGateway(migrationStub.runtime as never);
  assert.equal(await gateway.rematerializeRetainedLocalBook('book-migr-1', 'Novel'), false);
  assert.match(LocalBookImportGateway.rematerializeFailureMessage('book-migr-1'), /已保留原有阅读进度与书签/);
  assert.match(LocalBookImportGateway.rematerializeFailureMessage('book-missing-other'), /原文件缺失/);

  const missingStub = makeRuntimeStub({ sourcePath: undefined });
  assert.equal(await new LocalBookImportGateway(missingStub.runtime as never).rematerializeRetainedLocalBook('book-migr-1', 'Novel'), false);
  assert.match(LocalBookImportGateway.rematerializeFailureMessage('book-migr-1'), /原文件缺失/);
});


test('TXT and EPUB imports publish the acknowledged shelf add before finalizing retained content', async () => {
  for (const fileName of ['Novel.txt', 'Novel.epub']) {
    const { runtime, calls, getCommits } = makeRuntimeStub({ created: true });
    const gateway = new LocalBookImportGateway(runtime as never);
    const result = await gateway.importPreparedSelections([{ state: 'ready',
      input: { bookId: 'book-local-1', fileName, stagedPath: '/tmp/selected.source', assetKind: 'source' } } as never]);
    assert.equal(result.imported, 1);
    assert.equal(result.items[0].disposition, 'created');
    assert.equal(getCommits(), 1);
    assert.deepEqual(calls.map(call => call.method), ['import.parse', 'import.persist', 'bookshelf.add', 'import.finalize']);
    assert.equal((calls[0].params['input'] as Record<string, unknown>)['fileName'], fileName);
  }
});

test('lost shelf-add transport leaves the staged EPUB for exact recovery and never rolls it back', async () => {
  const { runtime, calls, getCommits } = makeRuntimeStub({ addError: new Error('simulated transport timeout') });
  const gateway = new LocalBookImportGateway(runtime as never);
  const result = await gateway.importPreparedSelections([{ state: 'ready',
    input: { bookId: 'book-local-1', fileName: 'Novel.epub', stagedPath: '/tmp/selected.source', assetKind: 'source' } } as never]);
  assert.equal(result.failed, 1);
  assert.equal(result.items[0].failure?.code, 'recoveryPending');
  assert.equal(getCommits(), 1);
  assert.deepEqual(calls.map(call => call.method), ['import.parse', 'import.persist', 'bookshelf.add']);
});

test('rematerializeRetainedLocalBook isolates in-flight promises by runtimeOwner', async () => {
  const first = makeRuntimeStub({ sourcePath: '/files/reader-import/books/a.source' });
  const second = makeRuntimeStub({ sourcePath: '/files/reader-import/books/b.source' });
  const gate = Promise.withResolvers<void>();
  first.runtime.setParseGate(gate.promise);
  const firstPromise = new LocalBookImportGateway(first.runtime as never).rematerializeRetainedLocalBook('book-shared', 'BookA');
  const secondPromise = new LocalBookImportGateway(second.runtime as never).rematerializeRetainedLocalBook('book-shared', 'BookB');
  await Promise.resolve();
  assert.equal(await secondPromise, true);
  assert.deepEqual(second.calls.map(c => c.method), ['import.parse', 'import.persist', 'import.finalize']);
  gate.resolve();
  assert.equal(await firstPromise, true);
  assert.deepEqual(first.calls.map(c => c.method), ['import.parse', 'import.persist', 'import.finalize']);
});
