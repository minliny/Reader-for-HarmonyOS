import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type {
  ReadingEntryHydrationHost, ReadingEntryDeadlineHost, ReadingEntryWindowLane,
} from '../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts';
import { ReadingChapterWindow, type ReadingSessionChapter } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import { extendReadingParagraphWindow } from '../../entry/src/main/ets/features/reading/application/ReadingDocumentWindow.ts';
import { readingChapterLayoutMap } from '../../entry/src/main/ets/features/reading/application/ReadingSurfaceLayoutMap.ts';

const noopProxy = 'const fn = () => noop; const noop = new Proxy(fn, { get: (_t, k) => k === "then" ? undefined : noop, construct: () => noop });';
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('/SourceService') || specifier.endsWith('/SourceService.ts')) return { url: `data:text/javascript,${encodeURIComponent('export class SourceGateway {}')}`, shortCircuit: true };
    if (specifier.endsWith('/BookshelfFlowService') || specifier.endsWith('/BookshelfFlowService.ts')) return { url: `data:text/javascript,${encodeURIComponent('export class BookshelfFlowGateway {}')}`, shortCircuit: true };
    if (specifier.endsWith('/ReaderRuntimeOwner') || specifier.endsWith('/ReaderRuntimeOwner.ts')) return { url: `data:text/javascript,${encodeURIComponent('export class ReaderRuntimeOwner { static current() { return new ReaderRuntimeOwner(); } static isCurrent() { return true; } }')}`, shortCircuit: true };
    if (specifier === '@reader/core-harmony') return { url: `data:text/javascript,${encodeURIComponent('export class ReaderCoreRequestError extends Error {}\nexport function isReaderCoreTransactionPendingError() { return false; }')}`, shortCircuit: true };
    if (specifier === '@kit.PerformanceAnalysisKit') return { url: `data:text/javascript,${encodeURIComponent('export const hilog = { info() {}, warn() {}, error() {}, debug() {} };')}`, shortCircuit: true };
    if (specifier === '@kit.ArkData') return { url: `data:text/javascript,${encodeURIComponent('export const uniformTypeDescriptor = { getUniformDataTypeByFilenameExtension: () => "" };')}`, shortCircuit: true };
    if (specifier === '@kit.ImageKit') return { url: `data:text/javascript,${encodeURIComponent('export const image = {};')}`, shortCircuit: true };
    if (specifier === '@kit.ArkTS') return { url: `data:text/javascript,${encodeURIComponent(`export const util = { TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } }, TextDecoder: { create(e = 'utf-8', o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } }, generateRandomUUID: () => '00000000-0000-4000-8000-000000000001' };`)}`, shortCircuit: true };
    if (specifier === '@ohos.util') return { url: `data:text/javascript,${encodeURIComponent(`export default { TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } }, TextDecoder: { create(e = 'utf-8', o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } }, generateRandomUUID: () => '00000000-0000-4000-8000-000000000001' };`)}`, shortCircuit: true };
    if (specifier.startsWith('@ohos.') || specifier.startsWith('@kit.')) return { url: `data:text/javascript,${encodeURIComponent(`${noopProxy} export default noop;`)}`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { ReadingEntryHydrationCoordinator } = await import('../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
hooks.deregister();

function chapter(index: number): ReadingSessionChapter {
  return { sourceId: 'local', bookId: 'book', chapterIndex: index, chapterTitle: 'Title', chapterUrl: undefined,
    content: '𐐷', documentRange: { startScalar: 0, endScalar: 1, totalScalars: 3 },
    contentVersion: 'version', extractionVia: 'local', images: [] };
}

function full(partial: ReadingSessionChapter): ReadingSessionChapter {
  return { ...partial, content: '𐐷\nZ', documentRange: undefined };
}

function fixture() {
  let current = chapter(1);
  const frames: (() => void)[] = [];
  const requests: { chapter: ReadingSessionChapter; lane: ReadingEntryWindowLane; completion: PromiseWithResolvers<ReadingSessionChapter> }[] = [];
  const admitted: number[] = [];
  const errors: Error[] = [];
  const host: ReadingEntryHydrationHost = {
    chapterWindow: new ReadingChapterWindow(),
    isSessionActive: () => true,
    catalog: {
      pending: () => false, startRequest: () => assert.fail(), currentChapter: () => current,
      resumeOnlyChapterIndex: () => undefined, installCatalog: () => assert.fail(),
      afterAdmitted: () => assert.fail(), fail: () => assert.fail(), finish: () => assert.fail(),
      resumePaging: () => assert.fail(), reportDeferredFailure: () => assert.fail(),
    },
    postFrame: run => frames.push(run),
    captureWindowSelection: partial => () => current === partial,
    captureWindowRequest: (partial, lane) => ({
      isCurrent: () => current === partial,
      complete: isCurrent => {
        assert.equal(isCurrent(), true);
        const completion = Promise.withResolvers<ReadingSessionChapter>();
        requests.push({ chapter: partial, lane, completion });
        return completion.promise;
      },
      boundaryMode: () => 'lineSeparated',
      admit: (expanded, ranges, map) => {
        assert.equal(map, readingChapterLayoutMap(expanded));
        assert.deepEqual(ranges.map(range => [range.startScalar, range.endScalar]), [[0, 1], [2, 3]]);
        admitted.push(expanded.chapterIndex);
        current = expanded;
      },
    }),
    reportWindowFailure: error => errors.push(error),
  };
  const deadlines: ReadingEntryDeadlineHost = {
    set: () => assert.fail(), clear: () => assert.fail(), ready: () => false, visibleBody: () => false,
    activeSelection: () => true, completing: () => false, restartMeasurement: () => assert.fail(),
    fail: error => assert.fail(error.message),
  };
  const coordinator = new ReadingEntryHydrationCoordinator(host, {
    now: () => 0, mark: () => undefined, phase: () => undefined, firstBuild: () => undefined,
  }, deadlines);
  coordinator.beginMount(1, 0);
  const owner = {
    schedule: (partial: ReadingSessionChapter) => coordinator.scheduleWindow(partial, 'paged', true),
    expand: (partial: ReadingSessionChapter, lane: ReadingEntryWindowLane) => coordinator.expandWindow(partial, lane),
    reset: () => coordinator.beginMount(2, 0),
  };
  return { owner, frames, requests, admitted, errors,
    get chapter() { return current; }, set chapter(value) { current = value; } };
}

test('window expansion coalesces frame and playback requests', async () => {
  const fixtureState = fixture();
  const { owner, frames, requests, admitted } = fixtureState;
  const partial = fixtureState.chapter;
  owner.schedule(partial);
  owner.schedule(partial);
  assert.equal(frames.length, 1);
  assert.equal(requests.length, 0);
  const foreground = owner.expand(partial, 'foreground');
  frames.shift()!();
  assert.deepEqual(requests.map(request => request.lane), ['foreground']);
  requests[0].completion.resolve(full(partial));
  await foreground;
  assert.deepEqual(admitted, [1]);
  owner.schedule(fixtureState.chapter);
  assert.equal(frames.length, 0);
});

test('stale frames and old settlements leave newer window admissions intact', async () => {
  const fixtureState = fixture();
  const { owner, frames, requests, admitted } = fixtureState;
  owner.schedule(fixtureState.chapter);
  fixtureState.chapter = chapter(2);
  owner.schedule(fixtureState.chapter);
  frames.shift()!();
  assert.equal(requests.length, 0);
  frames.shift()!();
  const old = owner.expand(fixtureState.chapter, 'foreground');
  assert.deepEqual(requests.map(request => request.lane), ['background']);
  const nextChapter = chapter(3);
  fixtureState.chapter = nextChapter;
  owner.reset();
  const next = owner.expand(nextChapter, 'foreground');
  requests[0].completion.resolve(full(requests[0].chapter));
  await old;
  assert.deepEqual(admitted, []);
  const joined = owner.expand(nextChapter, 'background');
  assert.equal(requests.length, 2);
  requests[1].completion.resolve(full(nextChapter));
  await Promise.all([next, joined]);
  assert.deepEqual(admitted, [3]);
});

test('background failure reaches its owner and releases a later retry', async () => {
  const fixtureState = fixture();
  const { owner, frames, requests, errors } = fixtureState;
  const partial = fixtureState.chapter;
  const failed = new Error('expansion failed');
  owner.schedule(partial);
  frames.shift()!();
  requests[0].completion.reject(failed);
  await setImmediate();
  assert.deepEqual(errors, [failed]);
  const retry = owner.expand(partial, 'foreground');
  assert.equal(requests.length, 2);
  requests[1].completion.resolve(full(partial));
  await retry;
  assert.deepEqual(fixtureState.admitted, [1]);
});

test('extendReadingParagraphWindow aborts when Core window makes no forward progress', async () => {
  const partial: ReadingSessionChapter = {
    sourceId: 'remote',
    bookId: 'book',
    chapterIndex: 0,
    chapterTitle: 'Title',
    chapterUrl: 'https://reader.test/ch1',
    content: 'aa\nbb',
    documentRange: { startScalar: 0, endScalar: 5, totalScalars: 20 },
    bodyVersion: 'b1',
    processingVersion: 'p1',
    contentVersion: 'v1',
    extractionVia: 'rule',
    images: [],
  };
  const runtime = {
    supportsCoreCapability: (cap: string) => cap === 'reading.document.window.v1',
    request: async () => ({
      data: {
        kind: 'ready',
        sourceId: 'remote',
        bookId: 'book',
        chapterIndex: 0,
        positionScope: { sourceId: 'remote', bookId: 'book', chapterIndex: 0, bodyVersion: 'b1', processingVersion: 'p1' },
        startScalar: 0,
        endScalar: 5,
        totalScalars: 20,
        hasMore: true,
        baseUrl: 'https://reader.test/ch1',
        content: 'aa\nbb',
        blocks: [{ kind: 'text', startScalar: 0, endScalar: 5, text: 'aa\nbb' }],
      },
    }),
  };
  await assert.rejects(
    extendReadingParagraphWindow(runtime as never, partial, 3, 'after', 'lineSeparated', () => true, false),
    /made no progress/,
  );
});
