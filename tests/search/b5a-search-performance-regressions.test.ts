import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: new Map<string, string>([
    ['libreader_core_napi.so', STRICT_CORE_NAPI_HOST_STUB],
  ]),
});

const { SearchHost } =
  await import('../../entry/src/main/ets/features/search/application/SearchHost.ts');
const { BookRequestScheduler, BookRequestNotDispatchedError } =
  await import('../../entry/src/main/ets/app/BookRequestScheduler.ts');
hooks.deregister();

test('SearchHost cancels in-flight slow requests when entering detail and retries them on return', async () => {
  let visible = true;
  let inDetail = false;
  let cancelMode = true;
  const cancelled: string[] = [];
  const started: string[] = [];
  const retried = new Set<string>();
  const scheduler = new BookRequestScheduler(async (method, params, options) => {
    if (method === 'book.search') {
      const sid = String(params['sourceId']);
      started.push(sid);
      if (!cancelMode) {
        retried.add(sid);
        return { data: { sourceId: sid, sourceVersion: 'v1', contentKind: 'text', books: [] } };
      }
      await new Promise<void>((resolve, reject) => {
        const timer = setInterval(() => {
          if (options.shouldCancel?.()) {
            clearInterval(timer);
            cancelled.push(sid);
            reject(new BookRequestNotDispatchedError('cancelled'));
          }
        }, 5);
        setTimeout(() => { clearInterval(timer); resolve(); }, 5000).unref();
      });
      return { data: { sourceId: sid, books: [] } };
    }
    return { data: {} };
  });
  const runtime = {
    supportsCoreCapability: () => false,
    visibilityChanged: () => scheduler.visibilityChanged(),
    request: async (method: string, params: Record<string, unknown>, options: Record<string, unknown> = {}) => {
      if (method === 'source.list') {
        return { data: { sources: Array.from({ length: 10 }, (_, i) => ({ sourceId: `s${i}`, sourceVersion: 'v1', name: `S${i}`, enabled: true, bookSourceType: 0 })) } };
      }
      if (method === 'bookshelf.list') return { data: { books: [] } };
      if (method === 'search.history.list') return { data: { keywords: [], count: 0 } };
      if (method === 'search.history.add') return { data: {} };
      if (method === 'book.search') return scheduler.request(method, params, options, 'v1', 'search');
      return { data: {} };
    },
  };
  const host = new SearchHost(() => runtime as never, () => visible, () => {}, undefined, () => false, () => inDetail);
  host.open();
  await setImmediate();
  host.search('abc');
  for (let i = 0; i < 20 && started.length < 8; i++) await setImmediate();
  assert.equal(started.length, 8);
  visible = false;
  inDetail = true;
  host.visibilityChanged();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(cancelled.length, 8);
  const snap = host.presentation();
  assert.equal(snap.failedSourceCount, 0, 'detail cancellation must not fail cursors');
  assert.equal(snap.skippedSourceCount, 0, 'detail cancellation must not cool down cursors');

  // Returning from detail must rewind nextScanIndex and retry all 8 cancelled sources plus s8..s9.
  cancelMode = false;
  visible = true;
  inDetail = false;
  host.visibilityChanged();
  for (let i = 0; i < 40 && retried.size < 10; i++) await setImmediate();
  assert.equal(retried.size, 10, `expected all 10 sources (8 cancelled + 2 pending) to run on return, got ${retried.size}`);
  for (const sid of cancelled) {
    assert.ok(retried.has(sid), `cancelled source ${sid} must be retried on return from detail`);
  }
  host.close();
  scheduler.close();
});

test('SearchHost preserves already-returned ok results even when entering detail right as response arrives', async () => {
  let visible = true;
  let inDetail = false;
  let responseReturned = false;
  let sawInDetailAfterResponse = false;
  const searchStarted = Promise.withResolvers<void>();
  const resolveSearch = Promise.withResolvers<void>();
  const runtime = {
    supportsCoreCapability: () => false,
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'source.list') {
        return { data: { sources: [{ sourceId: 's0', sourceVersion: 'v1', name: 'S0', enabled: true, bookSourceType: 0 }] } };
      }
      if (method === 'bookshelf.list') return { data: { books: [] } };
      if (method === 'search.history.list') return { data: { keywords: [], count: 0 } };
      if (method === 'search.history.add') return { data: {} };
      if (method === 'book.search') {
        searchStarted.resolve();
        await resolveSearch.promise;
        responseReturned = true;
        return { data: { sourceId: String(params['sourceId']), sourceVersion: 'v1', contentKind: 'text', books: [{ bookId: 'b1', title: 'Kept Book', author: 'A' }] } };
      }
      return { data: {} };
    },
  };
  const host = new SearchHost(() => runtime as never, () => visible, () => {}, undefined, () => false, () => {
    if (responseReturned && inDetail) sawInDetailAfterResponse = true;
    return inDetail;
  });
  host.open();
  await setImmediate();
  host.search('kept');
  await searchStarted.promise;
  resolveSearch.resolve();
  // Flip inDetail on the microtask between SearchGateway resolving ok:true and SearchHost line 779 resuming.
  await Promise.resolve();
  await Promise.resolve();
  visible = false;
  inDetail = true;
  for (let i = 0; i < 20 && host.presentation().results.length === 0; i++) await setImmediate();
  assert.equal(sawInDetailAfterResponse, true, 'test must hit the inDetail() === true check after ok response returned');
  assert.equal(host.presentation().results.length, 1, 'valid ok result returned during detail transition must not be dropped');
  assert.equal(host.presentation().results[0].title, 'Kept Book');
  host.close();
});
