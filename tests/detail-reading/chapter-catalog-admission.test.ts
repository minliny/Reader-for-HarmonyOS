import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { ReadingChapterWindow, type ReadingSessionChapter } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import type { LocalReadingToc, LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import type { ReadingEntryCatalogPort, ReadingObservedCatalogHost } from '../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts';

const noopProxy = 'const fn = () => noop; const noop = new Proxy(fn, { get: (_t, k) => k === "then" ? undefined : noop, construct: () => noop });';
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('/SourceGateway') || specifier.endsWith('/SourceGateway.ts')) return { url: `data:text/javascript,${encodeURIComponent('export class SourceGateway {}')}`, shortCircuit: true };
    if (specifier.endsWith('/BookshelfFlowGateway') || specifier.endsWith('/BookshelfFlowGateway.ts')) return { url: `data:text/javascript,${encodeURIComponent('export class BookshelfFlowGateway {}')}`, shortCircuit: true };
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
const { admitObservedReadingCatalog, ReadingEntryHydrationCoordinator } = await import('../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
hooks.deregister();

const sourceId = 'source';
const bookId = 'book';
const rows = (indexes: number[]): LocalReadingTocEntry[] => indexes.map(index =>
  ({ index, title: `Chapter ${index}`, downloadState: 'unknown' }));

function chapter(chapterIndex: number): ReadingSessionChapter {
  return { sourceId, bookId, chapterIndex, chapterTitle: `Chapter ${chapterIndex}`,
    chapterUrl: `https://example.test/${chapterIndex}`, content: 'Full chapter', images: [],
    contentVersion: `content-${chapterIndex}`, extractionVia: 'rule' };
}

function windowAt(indexes: number[], current: number, neighbours: number[] = []): ReadingChapterWindow {
  const window = new ReadingChapterWindow();
  window.configure(sourceId, bookId, indexes);
  window.setCurrent(chapter(current));
  for (const index of neighbours) assert.equal(window.admitNeighbour(chapter(index)), true);
  return window;
}

function catalog(indexes: number[]): RemoteReadingSession {
  return { identity: { sourceId, bookId }, acquisitionMode: 'online', sourceVersion: 'source-v1',
    catalogVersion: 'catalog', contextVersion: 'context', detailUrl: 'https://example.test/book',
    tocUrl: 'https://example.test/book/chapters', book: { title: 'Book', author: 'Author' },
    continuationVariables: [], hostRequirements: [],
    entries: rows(indexes).map(row => ({ index: row.index, title: row.title,
      url: `https://example.test/${row.index}`, variables: [] })),
  };
}

function hydration(window: ReadingChapterWindow, catalog: ReadingEntryCatalogPort): ReadingEntryHydrationCoordinator {
  const coordinator = new ReadingEntryHydrationCoordinator({
    chapterWindow: window, isSessionActive: () => true, catalog,
    captureWindowSelection: () => assert.fail(), captureWindowRequest: () => assert.fail(),
    postFrame: () => assert.fail(), reportWindowFailure: () => assert.fail(),
  }, {
    now: () => 0, mark: () => undefined, phase: () => undefined, firstBuild: () => undefined,
  }, {
    set: () => assert.fail(), clear: () => assert.fail(), visibleBody: () => false, ready: () => false,
    activeSelection: () => true, completing: () => false, restartMeasurement: () => assert.fail(),
    fail: error => assert.fail(error.message),
  });
  coordinator.beginMount(1, 0);
  return coordinator;
}

test('simultaneous catalog hydration uses one read and reattaches bodies before paging resumes', async () => {
  const window = windowAt([1, 2], 1, [2]);
  const pending = Promise.withResolvers<LocalReadingToc>();
  const events: string[] = [];
  const owner = hydration(window, {
    pending: () => true,
    startRequest: () => {
      events.push('start');
      return { isCurrent: () => true, load: () => { events.push('read'); return pending.promise; } };
    },
    currentChapter: () => chapter(1), resumeOnlyChapterIndex: () => undefined,
    installCatalog: (entries, current) => {
      events.push('install');
      window.configure(sourceId, bookId, entries.map(entry => entry.index));
      window.setCurrent(current);
      assert.equal(window.get(2), undefined);
    },
    afterAdmitted: () => {
      assert.equal(window.get(2)?.contentVersion, 'content-2');
      events.push('directory published');
    },
    fail: () => assert.fail('current full catalog failed'),
    finish: () => { assert.equal(owner.catalogInFlight(), false); events.push('finish'); },
    resumePaging: () => { assert.equal(owner.catalogInFlight(), false); events.push('paging'); },
    reportDeferredFailure: () => assert.fail(),
  });
  const first = owner.hydrateCatalog();
  const second = owner.hydrateCatalog();
  assert.equal(owner.catalogInFlight(), true);
  assert.deepEqual(events, ['start', 'read']);
  pending.resolve({ bookId, entries: rows([1, 2, 3]) });
  await Promise.all([first, second]);
  assert.deepEqual(events, ['start', 'read', 'install', 'directory published', 'finish', 'paging']);
});

test('catalog hydration preserves an allowed historical body and reports a missing current body', async () => {
  const window = windowAt([1], 1);
  const history: LocalReadingTocEntry = { ...rows([1])[0], navigable: false };
  for (const resumeIndex of [1, undefined]) {
    const events: string[] = [];
    const owner = hydration(window, {
      pending: () => true,
      startRequest: () => ({ isCurrent: () => true, load: async () => ({ bookId, entries: [history] }) }),
      currentChapter: () => chapter(1), resumeOnlyChapterIndex: () => resumeIndex,
      installCatalog: entries => { assert.equal(entries[0], history); events.push('install'); },
      afterAdmitted: () => { events.push('published'); },
      fail: isCurrent => { assert.equal(isCurrent(), true); events.push('fail'); },
      finish: () => { events.push('finish'); }, resumePaging: () => { events.push('paging'); },
      reportDeferredFailure: () => assert.fail(),
    });
    const result = owner.hydrateCatalog();
    assert.equal(owner.catalogInFlight(), true);
    if (resumeIndex === undefined) {
      await assert.rejects(result, { message: 'READING_CATALOG_CURRENT_CHAPTER_MISSING' });
      assert.deepEqual(events, ['fail', 'finish']);
    } else {
      await result;
      assert.deepEqual(events, ['install', 'published', 'finish', 'paging']);
    }
  }
});

test('a late full catalog only releases its tracked receipt', async () => {
  let current = true;
  const pending = Promise.withResolvers<LocalReadingToc>();
  const owner = hydration(windowAt([1], 1), {
    pending: () => true,
    startRequest: () => ({ isCurrent: () => current, load: () => pending.promise }),
    currentChapter: () => assert.fail('retired response reached admission'),
    resumeOnlyChapterIndex: () => undefined,
    installCatalog: () => assert.fail('retired response installed a catalog'),
    afterAdmitted: () => assert.fail('retired response published a catalog'),
    fail: () => assert.fail('success receipt reported as a failure'),
    finish: () => assert.equal(owner.catalogInFlight(), false),
    resumePaging: () => assert.fail('retired response resumed paging'),
    reportDeferredFailure: () => assert.fail(),
  });
  const operation = owner.hydrateCatalog();
  assert.equal(owner.catalogInFlight(), true);
  current = false;
  pending.resolve({ bookId, entries: rows([1]) });
  await operation;
  assert.equal(owner.catalogInFlight(), false);
});

function observedHost(overrides: Partial<ReadingObservedCatalogHost> = {}): ReadingObservedCatalogHost {
  return { catalogPending: () => true, currentToc: () => rows([1, 2]),
    protectedWindow: () => ({ bodies: [chapter(1)], discardUnprotectedPreparations: () => {} }),
    admitSession: () => true, beginCatalogUpdate: () => {}, installCatalog: () => {}, afterAdmitted: () => {},
    ...overrides,
  };
}

test('an already installed extension restores only protected measured bodies and projects navigability', () => {
  const window = windowAt([1, 2, 3], 1, [2, 3]);
  const source = catalog([1, 2, 3, 4, 5]);
  source.entries[3].navigable = false;
  const events: string[] = [];
  admitObservedReadingCatalog(source, source, chapter(1), sourceId, bookId, window, observedHost({
    protectedWindow: () => ({ bodies: [chapter(1), chapter(2)],
      discardUnprotectedPreparations: () => { events.push('discard unprotected preparations'); } }),
    admitSession: () => { events.push('admit gateway'); return true; },
    beginCatalogUpdate: () => { events.push('clear pending catalog'); },
    installCatalog: (entries, current) => {
      events.push('install');
      assert.equal(entries[3].navigable, false);
      assert.equal(entries[3].downloadState, 'unknown');
      window.configure(sourceId, bookId, entries.filter(entry => entry.navigable !== false).map(entry => entry.index));
      window.setCurrent(current);
    },
    afterAdmitted: () => {
      events.push('release and resume');
      assert.equal(window.get(2)?.contentVersion, 'content-2');
      assert.equal(window.get(3), undefined);
    },
  }));
  assert.deepEqual(events, ['admit gateway', 'discard unprotected preparations', 'clear pending catalog',
    'install', 'release and resume']);
});

test('an observed catalog cannot change the address of a captured gesture body', () => {
  const window = windowAt([1, 2], 1, [2]);
  const source = catalog([1, 2, 3]);
  source.entries[1].url = 'https://example.test/replaced-2';
  admitObservedReadingCatalog(source, source, chapter(1), sourceId, bookId, window, observedHost({
    protectedWindow: () => ({ bodies: [chapter(1), chapter(2)],
      discardUnprotectedPreparations: () => assert.fail('the old speculative state was disturbed') }),
    admitSession: () => assert.fail('the active gesture uses a different body'),
  }));
  assert.equal(window.get(2)?.chapterUrl, 'https://example.test/2');
});
