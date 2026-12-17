import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReadingChapterWindow, type ReadingSessionChapter } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import type { LocalReadingToc, LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import type { ReadingEntryCatalogPort, ReadingObservedCatalogHost } from '../../entry/src/main/ets/features/reading/application/ReadingEntryHydration.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: READING_COMMON_SPECIFIERS,
  suffixes: READING_COMMON_SUFFIXES,
});
const { admitObservedReadingCatalog, ReadingEntryHydrationCoordinator } = await import('../../entry/src/main/ets/features/reading/application/ReadingEntryHydration.ts');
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
  let catalogCurrent = true;
  const owner = hydration(window, {
    pending: () => true,
    startRequest: () => {
      events.push('start');
      return { isCurrent: () => catalogCurrent, load: () => { events.push('read'); return pending.promise; } };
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

  // Retiring only this request's isCurrent must skip installation and release its tracked receipt.
  events.length = 0;
  catalogCurrent = false;
  const retiredPending = Promise.withResolvers<LocalReadingToc>();
  const retiredOwner = hydration(windowAt([1], 1), {
    pending: () => true,
    startRequest: () => {
      events.push('start');
      return { isCurrent: () => catalogCurrent, load: () => { events.push('read'); return retiredPending.promise; } };
    },
    currentChapter: () => assert.fail('retired catalog reached admission'),
    resumeOnlyChapterIndex: () => undefined,
    installCatalog: () => assert.fail('retired catalog installed'),
    afterAdmitted: () => assert.fail('retired catalog published'),
    fail: () => assert.fail('retired success reported as failure'),
    finish: () => { assert.equal(retiredOwner.catalogInFlight(), false); events.push('finish'); },
    resumePaging: () => assert.fail('retired catalog resumed paging'),
    reportDeferredFailure: () => assert.fail(),
  });
  const retired = retiredOwner.hydrateCatalog();
  retiredPending.resolve({ bookId, entries: rows([1, 2, 3]) });
  await retired;
  assert.deepEqual(events, ['start', 'read', 'finish']);
});

test('catalog hydration preserves an allowed historical body and reports a missing current body', async () => {
  const window = windowAt([1], 1);
  const history: LocalReadingTocEntry = { ...rows([1])[0], navigable: false };
  for (const resumeIndex of [1, undefined]) {
    const events: string[] = [];
    let catalogCurrent = true;
    const owner = hydration(window, {
      pending: () => true,
      startRequest: () => ({ isCurrent: () => catalogCurrent, load: async () => ({ bookId, entries: [history] }) }),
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

  // Retiring only this request's isCurrent must skip both installation and failure publication.
  const staleEvents: string[] = [];
  let staleCurrent = false;
  const staleOwner = hydration(windowAt([1], 1), {
    pending: () => true,
    startRequest: () => ({ isCurrent: () => staleCurrent, load: async () => ({ bookId, entries: [history] }) }),
    currentChapter: () => assert.fail('retired catalog reached admission'),
    resumeOnlyChapterIndex: () => 1,
    installCatalog: () => assert.fail('retired catalog installed'),
    afterAdmitted: () => assert.fail('retired catalog published'),
    fail: () => assert.fail('retired success reported as failure'),
    finish: () => { staleEvents.push('finish'); },
    resumePaging: () => assert.fail('retired catalog resumed paging'),
    reportDeferredFailure: () => assert.fail(),
  });
  await staleOwner.hydrateCatalog();
  assert.deepEqual(staleEvents, ['finish']);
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

test('a retired full catalog failure never publishes failure, installation, or paging', async () => {
  let current = true;
  const pending = Promise.withResolvers<LocalReadingToc>();
  const events: string[] = [];
  const owner = hydration(windowAt([1], 1), {
    pending: () => true,
    startRequest: () => ({ isCurrent: () => current, load: () => pending.promise }),
    currentChapter: () => assert.fail('retired failure reached admission'),
    resumeOnlyChapterIndex: () => undefined,
    installCatalog: () => assert.fail('retired failure installed a catalog'),
    afterAdmitted: () => assert.fail('retired failure published a catalog'),
    fail: isCurrent => { assert.equal(isCurrent(), false); events.push('fail:stale'); },
    finish: () => { events.push('finish'); },
    resumePaging: () => assert.fail('retired failure resumed paging'),
    reportDeferredFailure: () => assert.fail(),
  });
  const operation = owner.hydrateCatalog();
  current = false;
  pending.reject(new Error('late catalog failure'));
  await assert.rejects(operation, { message: 'late catalog failure' });
  assert.deepEqual(events, ['fail:stale', 'finish']);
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
