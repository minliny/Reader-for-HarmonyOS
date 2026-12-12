import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type {
  ReadingChapterOpeningHost, ReadingChapterOpeningRequest,
} from '../../entry/src/main/ets/features/reading/application/ReadingFirstPageOpening.ts';
import { ReadingChapterWindow, type ReadingSessionChapter } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import type { LocalReadingProgress } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import { ReadingSurfaceLayoutMap } from '../../entry/src/main/ets/features/reading/application/ReadingSurfaceLayoutMap.ts';
import { readingPlaybackChapterDisposition, type ReadingPlaybackChapterSelection } from
  '../../entry/src/main/ets/features/reading/application/ReadingAuxiliaryFlowBridge.ts';
import { ReaderAutoPageCoordinator } from '../../entry/src/main/ets/features/reading/ui/ReaderAutoPageCoordinator.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: READING_COMMON_SPECIFIERS,
  suffixes: READING_COMMON_SUFFIXES,
});
const {
  lastVisibleReadingScalar, prepareReadingChapterOpening, resolveReadingChapterOpeningAnchor,
} = await import('../../entry/src/main/ets/features/reading/application/ReadingFirstPageOpening.ts');
const { findReusableReadingWindowChapter, readReadingWindowChapter } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts');
hooks.deregister();

const previous: LocalReadingProgress = { bookId: 'book', chapterIndex: 5, chapterOffset: 1,
  chapterProgress: 0.5, updatedAt: 1, locationRevision: 'previous', bodyVersion: 'old', processingVersion: 'rules' };
const current = (): boolean => true;

function chapter(overrides: Partial<ReadingSessionChapter> = {}): ReadingSessionChapter {
  return { sourceId: 'source', bookId: 'book', chapterIndex: 5, chapterTitle: 'Opening',
    chapterUrl: undefined, content: 'A😀B\n ', images: [], extractionVia: 'rule', contentVersion: 'body-id',
    bodyVersion: 'old', processingVersion: 'rules', ...overrides };
}

function request(overrides: Partial<ReadingChapterOpeningRequest> = {}): ReadingChapterOpeningRequest {
  return { chapterIndex: 5, refreshContent: false, restored: undefined, explicitContext: undefined,
    prepared: undefined, layoutReady: undefined, ...overrides };
}

function host(overrides: Partial<ReadingChapterOpeningHost> = {}): ReadingChapterOpeningHost {
  return { loadChapter: async () => chapter(), boundaryMode: () => 'lineSeparated',
    confirmContentMetrics: async () => true, applyPosition: () => {}, admit: () => {},
    fail: async error => { assert.fail(error instanceof Error ? error.message : String(error)); },
    ...overrides,
  };
}

function readyWindow(value: ReadingSessionChapter): ReadingChapterWindow {
  const window = new ReadingChapterWindow();
  window.configure(value.sourceId, value.bookId, [value.chapterIndex]);
  window.setCurrent(value);
  return window;
}

test('a prepared chapter is read without a gateway request while layout admission stays pending', async () => {
  const prepared = chapter();
  const layout = Promise.withResolvers<void[]>();
  const events: string[] = [];
  const opening = prepareReadingChapterOpening(request({
    prepared: { chapter: prepared, isCurrent: current }, layoutReady: layout.promise,
  }), new ReadingChapterWindow(), {
    isCurrent: current, contentCurrent: current, restartPreparedEntry: () => assert.fail('prepared entry was current'),
  }, host({
    loadChapter: () => assert.fail('prepared chapter reached the gateway'),
    chapterReady: () => { events.push('chapter ready'); },
    boundaryMode: () => { events.push('paragraph mode'); return 'lineSeparated'; },
    confirmContentMetrics: async (body, map) => {
      assert.equal(body, prepared);
      assert.equal(map.scalarCount(), 5);
      events.push('metrics');
      return true;
    },
    admit: (body, facts) => {
      assert.equal(body, prepared);
      assert.equal(facts.ranges[0].endScalar, 3);
      events.push('admit');
    },
  }));
  await setImmediate();
  assert.deepEqual(events, ['chapter ready']);
  layout.resolve([]);
  await opening;
  assert.deepEqual(events, ['chapter ready', 'paragraph mode', 'metrics', 'admit']);
});

test('prepared validity is checked after layout and again after content metrics', async () => {
  for (const retireAt of ['layout', 'metrics']) {
    let valid = true;
    const layout = Promise.withResolvers<void[]>();
    const events: string[] = [];
    const operation = prepareReadingChapterOpening(request({
      prepared: { chapter: chapter(), isCurrent: () => valid }, layoutReady: layout.promise,
    }), new ReadingChapterWindow(), {
      isCurrent: current, contentCurrent: current, restartPreparedEntry: async () => { events.push('restart'); },
    }, host({
      confirmContentMetrics: async () => { events.push('metrics'); valid = false; return true; },
      admit: () => assert.fail('retired prepared body reached page admission'),
    }));
    if (retireAt === 'layout') valid = false;
    layout.resolve([]);
    await operation;
    assert.deepEqual(events, retireAt === 'layout' ? ['restart'] : ['metrics', 'restart']);
  }
});

test('selection retirement ignores a late body and content invalidation after metrics fails before admission', async () => {
  const read = Promise.withResolvers<ReadingSessionChapter>();
  let selection = true;
  const operation = prepareReadingChapterOpening(request(), new ReadingChapterWindow(), {
    isCurrent: () => selection, contentCurrent: current, restartPreparedEntry: () => assert.fail(),
  }, host({
    loadChapter: () => read.promise,
    chapterReady: () => assert.fail('late chapter received a first-page trace'),
    boundaryMode: () => assert.fail('late chapter was laid out'),
    admit: () => assert.fail('late chapter was admitted'),
  }));
  selection = false;
  read.resolve(chapter());
  await operation;

  let valid = true;
  const errors: string[] = [];
  await prepareReadingChapterOpening(request(), new ReadingChapterWindow(), {
    isCurrent: current, contentCurrent: () => valid, restartPreparedEntry: () => assert.fail(),
  }, host({
    confirmContentMetrics: async () => { valid = false; return true; },
    admit: () => assert.fail('superseded content was admitted'),
    fail: async error => { assert.ok(error instanceof Error); errors.push(error.message); },
  }));
  assert.deepEqual(errors, ['READING_CONTENT_EPOCH_CHANGED']);
});

test('committed migration publishes ordered requested and restored positions before metrics', async () => {
  const body = chapter({ bodyVersion: 'new', positionMigration: { status: 'committed',
    previousBodyVersion: 'old', previousProcessingVersion: 'rules', bodyVersion: 'new', processingVersion: 'rules',
    anchors: [{ id: 'requested', previousOffset: 2, offset: 3 }, { id: 'restored', previousOffset: 1, offset: 2 }] } });
  const explicitContext = { bodyVersion: 'old', processingVersion: 'rules',
    anchors: [{ id: 'requested', offset: 2 }, { id: 'restored', offset: 1 }] };
  const events: string[] = [];
  await prepareReadingChapterOpening(request({ restored: previous, explicitContext }), new ReadingChapterWindow(), {
    isCurrent: current, contentCurrent: current, restartPreparedEntry: () => assert.fail(),
  }, host({
    loadChapter: async context => { assert.equal(context, explicitContext); return body; },
    applyPosition: update => {
      if (update.kind === 'requested') { assert.equal(update.offset, 3); events.push('requested'); }
      else {
        assert.equal(update.progress.kind, 'restored');
        assert.equal(update.progress.progress.bodyVersion, 'new');
        assert.equal(update.progress.progress.chapterOffset, 2);
        assert.equal(update.progress.progress.locationRevision, 'previous');
        events.push('restored');
      }
    },
    confirmContentMetrics: async () => { events.push('metrics'); return true; },
    admit: () => { events.push('admit'); },
  }));
  assert.deepEqual(events, ['requested', 'restored', 'metrics', 'admit']);
});

test('an invalid later anchor reports the failure after earlier ordered migration updates', async () => {
  const events: string[] = [];
  await prepareReadingChapterOpening(request({ explicitContext: { bodyVersion: 'old', processingVersion: 'rules',
    anchors: [{ id: 'requested', offset: 1 }, { id: 'later', offset: 4 }] } }), new ReadingChapterWindow(), {
    isCurrent: current, contentCurrent: current, restartPreparedEntry: () => assert.fail(),
  }, host({
    loadChapter: async () => chapter({ bodyVersion: 'new', positionMigration: { status: 'committed',
      previousBodyVersion: 'old', previousProcessingVersion: 'rules', bodyVersion: 'new', processingVersion: 'rules',
      anchors: [{ id: 'requested', previousOffset: 1, offset: 2 }] } }),
    applyPosition: update => { assert.deepEqual(update, { kind: 'requested', offset: 2 }); events.push('requested'); },
    admit: () => assert.fail('invalid migration reached admission'),
    fail: async error => { assert.ok(error instanceof Error); events.push(error.message); },
  }));
  assert.deepEqual(events, ['requested', 'READING_POSITION_MIGRATION_ANCHOR_MISSING']);
});

test('stored versions become a restore context and reject a body with no successful migration', async () => {
  await prepareReadingChapterOpening(request({ restored: previous }), new ReadingChapterWindow(), {
    isCurrent: current, contentCurrent: current, restartPreparedEntry: () => assert.fail(),
  }, host({
    loadChapter: async context => {
      assert.deepEqual(context, { bodyVersion: 'old', processingVersion: 'rules', anchors: [{ id: 'restored', offset: 1 }] });
      return chapter({ bodyVersion: 'different' });
    },
    confirmContentMetrics: () => assert.fail('stale saved versions reached metrics'),
    admit: () => assert.fail('stale saved versions reached admission'),
    fail: async error => { assert.ok(error instanceof Error); assert.equal(error.message, 'READING_POSITION_CONTEXT_STALE'); },
  }));
});

test('body cache is shared and kept lazy, while partial, forced and foreign-version requests read through', async () => {
  const stored = chapter();
  const window = readyWindow(stored);
  const load = async (): Promise<ReadingSessionChapter> => chapter({ contentVersion: 'gateway-content' });
  assert.equal((await readReadingWindowChapter(window, 5, () => assert.fail('cache hit called the gateway'))).contentVersion,
    stored.contentVersion);
  assert.equal((await readReadingWindowChapter(window, 5, load, true)).contentVersion, 'gateway-content');
  assert.equal((await readReadingWindowChapter(window, 5, load, false,
    { anchors: [], bodyVersion: 'foreign', processingVersion: 'rules' })).contentVersion, 'gateway-content');
  const partial = readyWindow(chapter({ documentRange: { startScalar: 0, endScalar: 5, totalScalars: 8 } }));
  assert.equal((await readReadingWindowChapter(partial, 5, load)).contentVersion, 'gateway-content');
});

test('cache classification defers a directory proof to the gateway despite a compatible cached body', async () => {
  const window = readyWindow(chapter());
  const proof = { sourceId: 'source', bookId: 'book', catalogRevision: 'catalog', structureRevision: 'structure',
    nodeId: 'chapter-5', chapterIndex: 5, url: 'https://example.com/chapter-5' };
  const context = { bodyVersion: 'old', processingVersion: 'rules', directoryTargetProof: proof, anchors: [] };
  const read = async (): Promise<ReadingSessionChapter> => chapter({ contentVersion: 'gateway-content' });
  assert.equal(findReusableReadingWindowChapter(window, 5, false, context), undefined);
  assert.equal((await readReadingWindowChapter(window, 5, read, false, context)).contentVersion, 'gateway-content');
});

test('opening anchor preserves request precedence, stale restore progress and the visible Unicode end', () => {
  const body = chapter();
  const map = new ReadingSurfaceLayoutMap(body.content);
  const restored = { kind: 'restored' as const, progress: { ...previous, chapterOffset: 99 } };
  assert.deepEqual(resolveReadingChapterOpeningAnchor(body, map, restored, 1, 1), { offset: 1, progress: 0.2 });
  assert.deepEqual(resolveReadingChapterOpeningAnchor(body, map, restored, undefined, 1), { offset: 2, progress: 0.4 });
  assert.deepEqual(resolveReadingChapterOpeningAnchor(body, map, restored), { offset: 2, progress: 0.4 });
  assert.deepEqual(resolveReadingChapterOpeningAnchor(body, map, undefined, undefined, NaN), { offset: 0, progress: 0 });
  assert.deepEqual(resolveReadingChapterOpeningAnchor(body, map, undefined), { offset: 0, progress: 0 });
});

test('a Core-proved target reuses a complete resident body only at the matching catalog revision', async () => {
  const body = chapter({ catalogRevision: 'current-catalog' });
  const window = readyWindow(body);
  const proof = { sourceId: body.sourceId, bookId: body.bookId, chapterIndex: body.chapterIndex,
    catalogRevision: 'current-catalog', structureRevision: 'tree', nodeId: 'chapter-5', url: 'chapter-5' };
  assert.equal((await readReadingWindowChapter(window, 5, () => assert.fail('matching proof repeated a chapter read'),
    false, { anchors: [], directoryTargetProof: proof })).contentVersion, body.contentVersion);
  assert.equal(findReusableReadingWindowChapter(window, 5, false,
    { anchors: [], directoryTargetProof: { ...proof, catalogRevision: 'superseded' } }), undefined);
  assert.equal(findReusableReadingWindowChapter(window, 5, false,
    { anchors: [], directoryTargetProof: { ...proof, bookId: 'different' } }), undefined);
  assert.equal(findReusableReadingWindowChapter(window, 5, false,
    { bodyVersion: 'other', processingVersion: 'rules', anchors: [], directoryTargetProof: proof }), undefined);
});

test('a complete empty chapter can open at scalar zero and supplies an end-of-chapter boundary', async () => {
  const body = chapter({ content: '' });
  const installed: number[] = [];
  await prepareReadingChapterOpening(request(), readyWindow(body), {
    isCurrent: current, contentCurrent: current, restartPreparedEntry: () => assert.fail('unexpected restart'),
  }, host({
    loadChapter: async () => body,
    admit: (loaded, projection) => {
      assert.equal(loaded.content, '');
      assert.deepEqual(projection.ranges, []);
      assert.equal(lastVisibleReadingScalar(loaded.content, projection.map), -1);
      installed.push(resolveReadingChapterOpeningAnchor(loaded, projection.map, undefined, 0, 0).offset);
    },
  }));
  assert.deepEqual(installed, [0]);
});

test('automatic chapter acquisition cancels when its timer owner is retired before the body arrives', async () => {
  const automatic = new ReaderAutoPageCoordinator({
    now: () => 0, schedule: () => 1, cancel: () => {}, active: () => true, ready: () => true,
    canResumeTurn: () => true, turn: () => ({ kind: 'busy' }), changed: () => {},
  });
  automatic.start();
  const generation = automatic.snapshot().generation;
  const playback: ReadingPlaybackChapterSelection = {
    selection: 7, lifecycle: 3, request: {
      owner: 'automaticPage', automaticGeneration: generation,
      current: () => automatic.snapshot().status === 'running' && automatic.snapshot().generation === generation,
    },
  };
  const body = Promise.withResolvers<ReadingSessionChapter>();
  const origin = chapter({ chapterIndex: 4 });
  const window = new ReadingChapterWindow();
  window.configure(origin.sourceId, origin.bookId, [4, 5]);
  window.setCurrent(origin);
  const opening = prepareReadingChapterOpening(request(), window, {
    isCurrent: () => readingPlaybackChapterDisposition(playback, true, false, 7, 3, false) === 'current',
    contentCurrent: current, restartPreparedEntry: () => assert.fail('unexpected restart'),
  }, host({
    loadChapter: () => body.promise,
    admit: () => assert.fail('retired chapter may not advance to measurement'),
  }));
  automatic.reset();
  body.resolve(chapter());
  await opening;
  assert.equal(readingPlaybackChapterDisposition(playback, true, false, 7, 3, false), 'restore');
  assert.equal(window.get(4)?.chapterIndex, 4);
  assert.equal(window.get(5), undefined);
});
