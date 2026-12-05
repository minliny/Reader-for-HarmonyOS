import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { InitialReadingOpenRequest, ReadingInitialChapterPorts } from '../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts';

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
const { loadInitialReading, restartPreparedReadingEntry } = await import('../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
hooks.deregister();
import type { LocalReadingProgressState, LocalReadingToc } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { ReadingEntrySnapshot } from '../../entry/src/main/ets/features/reading/application/ReadingEntrySnapshot.ts';
import type { ReadingInitialEntryGateway } from '../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts';
import { RemoteReadingGatewayError } from '../../entry/src/main/ets/common/reading/RemoteReadingContract.ts';
import { remoteReadingFailureKindOf } from '../../entry/src/main/ets/features/reading/application/RemoteContentAdmission.ts';
import {
  LOCAL_REMATERIALIZE_MIGRATION_MESSAGE,
  recordLocalBookRematerializeFailureMessage,
  clearLocalBookRematerializeFailureMessage,
} from '../../entry/src/main/ets/common/LocalBookImportContracts.ts';
import { readingFailureHint } from '../../entry/src/main/ets/features/reading/presentation/ReadingFailurePresentation.ts';
import { createRequestedRemoteReadingPositionContext } from '../../entry/src/main/ets/common/reading/RemoteReadingPositionMigration.ts';
import { ReaderBookmarkAnchorRequest } from '../../entry/src/main/ets/features/reading/presentation/ReaderBookmarkAnchorRequest.ts';

const missing: LocalReadingProgressState = { kind: 'missing' };
const toc: LocalReadingToc = { bookId: 'book', entries: [{ index: 5, title: 'Chapter', downloadState: 'cached' }] };

function restored(chapterIndex: number, chapterOffset: number, presentationPending = false): LocalReadingProgressState {
  return { kind: 'restored', presentationPending,
    progress: { bookId: 'book', chapterIndex, chapterOffset, chapterProgress: 0.2, updatedAt: 1,
      bodyVersion: 'body', processingVersion: 'processing' },
  };
}

function snapshot(progress: LocalReadingProgressState = restored(5, 2)): ReadingEntrySnapshot {
  return {
    chapter: { sourceId: 'local', bookId: 'book', chapterIndex: 5, chapterTitle: 'Chapter',
      chapterUrl: undefined, content: 'BCD', images: [], extractionVia: 'local', contentVersion: 'hash',
      bodyVersion: 'body', processingVersion: 'processing',
      documentRange: { startScalar: 1, endScalar: 4, totalScalars: 6 } },
    progress, requestedScalar: 2, resumeOnly: true, isCurrent: () => true,
  };
}

function gateway(overrides: Partial<ReadingInitialEntryGateway> = {}): ReadingInitialEntryGateway {
  return { loadProgress: async () => missing, hasPendingSourceSwitch: () => false, ...overrides };
}

interface TestInitialChapterOverrides {
  selectionToken?: ReadingInitialChapterPorts['selection']['token'];
  isSelectionActive?: ReadingInitialChapterPorts['selection']['isActive'];
  hasFailed?: ReadingInitialChapterPorts['selection']['hasFailed'];
  selection?: ReadingInitialChapterPorts['selection']['target'];
  positionContext?: ReadingInitialChapterPorts['selection']['positionContext'];
  bookId?: ReadingInitialChapterPorts['session']['bookId'];
  isLocal?: ReadingInitialChapterPorts['session']['isLocal'];
  sourceSwitchRequested?: ReadingInitialChapterPorts['session']['sourceSwitchRequested'];
  hasPendingSourceSwitch?: ReadingInitialChapterPorts['session']['hasPendingSourceSwitch'];
  remoteSession?: ReadingInitialChapterPorts['session']['remoteSession'];
  activeGateway?: ReadingInitialChapterPorts['session']['activeGateway'];
  ensureSession?: ReadingInitialChapterPorts['session']['ensureSession'];
  retirePreparedSession?: ReadingInitialChapterPorts['session']['retirePreparedSession'];
  waitForContentIdle?: ReadingInitialChapterPorts['session']['waitForContentIdle'];
  rematerializeLocalBook?: ReadingInitialChapterPorts['session']['rematerializeLocalBook'];
  loadAppearance?: ReadingInitialChapterPorts['layout']['loadAppearance'];
  loadSettings?: ReadingInitialChapterPorts['layout']['loadSettings'];
  paragraphBoundaryMode?: ReadingInitialChapterPorts['layout']['paragraphBoundaryMode'];
  startTrace?: ReadingInitialChapterPorts['layout']['startTrace'];
  trace?: ReadingInitialChapterPorts['layout']['trace'];
  preparedEntry?: ReadingInitialChapterPorts['catalog']['preparedEntry'];
  discardPreparedEntry?: ReadingInitialChapterPorts['catalog']['discardPreparedEntry'];
  clearChapterWindow?: ReadingInitialChapterPorts['catalog']['clearChapterWindow'];
  loadToc?: ReadingInitialChapterPorts['catalog']['loadToc'];
  admitFullToc?: ReadingInitialChapterPorts['catalog']['admitFullToc'];
  admitSnapshotToc?: ReadingInitialChapterPorts['catalog']['admitSnapshotToc'];
  configureChapterWindow?: ReadingInitialChapterPorts['catalog']['configureChapterWindow'];
  readableToc?: ReadingInitialChapterPorts['catalog']['readableToc'];
  requireKnownChapter?: ReadingInitialChapterPorts['catalog']['requireKnownChapter'];
  restoreProgress?: ReadingInitialChapterPorts['opening']['restoreProgress'];
  openInitialChapter?: ReadingInitialChapterPorts['opening']['openInitialChapter'];
  fail?: ReadingInitialChapterPorts['opening']['fail'];
  contentGeneration?: () => number;
}

function host(ports: TestInitialChapterOverrides = {}): ReadingInitialChapterPorts {
  const defaultSession = gateway({
    captureEntryContentValidity: ports.contentGeneration === undefined ? undefined : () => {
      const baseline = ports.contentGeneration!();
      return () => ports.contentGeneration!() === baseline;
    },
  });
  return {
    selection: {
      token: ports.selectionToken ?? (() => 4),
      isActive: ports.isSelectionActive ?? ((lifecycle, selection) => lifecycle === 12 && selection === 4),
      hasFailed: ports.hasFailed ?? (() => false),
      target: ports.selection ?? (() => ({ chapterIndex: undefined, bookmark: undefined })),
      positionContext: ports.positionContext ?? (() => undefined),
    },
    session: {
      bookId: ports.bookId ?? (() => 'book'),
      isLocal: ports.isLocal ?? (() => true),
      sourceSwitchRequested: ports.sourceSwitchRequested ?? (() => false),
      hasPendingSourceSwitch: ports.hasPendingSourceSwitch ?? (() => false),
      remoteSession: ports.remoteSession ?? (() => undefined),
      activeGateway: ports.activeGateway ?? (() => defaultSession),
      ensureSession: ports.ensureSession ?? (async () => {}),
      retirePreparedSession: ports.retirePreparedSession ?? (() => {}),
      waitForContentIdle: ports.waitForContentIdle ?? (async () => {}),
      rematerializeLocalBook: ports.rematerializeLocalBook,
    },
    layout: {
      loadAppearance: ports.loadAppearance ?? (async () => {}),
      loadSettings: ports.loadSettings ?? (async () => {}),
      paragraphBoundaryMode: ports.paragraphBoundaryMode ?? (() => 'lineSeparated'),
      startTrace: ports.startTrace ?? (() => {}),
      trace: ports.trace ?? (() => {}),
    },
    catalog: {
      preparedEntry: ports.preparedEntry ?? (() => undefined),
      discardPreparedEntry: ports.discardPreparedEntry ?? (() => {}),
      clearChapterWindow: ports.clearChapterWindow ?? (() => {}),
      loadToc: ports.loadToc ?? (async () => toc),
      admitFullToc: ports.admitFullToc ?? (() => {}),
      admitSnapshotToc: ports.admitSnapshotToc ?? (() => true),
      configureChapterWindow: ports.configureChapterWindow ?? (() => {}),
      readableToc: ports.readableToc ?? (() => toc.entries),
      requireKnownChapter: ports.requireKnownChapter ?? (index => index ?? 5),
    },
    opening: {
      restoreProgress: ports.restoreProgress ?? (() => {}),
      openInitialChapter: ports.openInitialChapter ?? (async () => {}),
      fail: ports.fail ?? (error => assert.fail(error.message)),
    },
  };
}

test('layout and TOC reads overlap while the presented intent outranks a durable read', async () => {
  const appearance = Promise.withResolvers<void>();
  const pending = restored(7, 11, true);
  const events: string[] = [];
  const session = gateway({
    loadProgress: async () => { events.push('progress'); return restored(5, 1); },
    pendingPresentedProgress: () => pending,
  });
  const operation = loadInitialReading(12, host({
    loadAppearance: () => { events.push('appearance'); return appearance.promise; },
    loadSettings: async () => { events.push('settings'); },
    ensureSession: async () => { events.push('session'); },
    activeGateway: () => session,
    loadToc: async () => { events.push('toc'); return toc; },
    discardPreparedEntry: () => { events.push('discard'); },
    admitFullToc: entries => { assert.equal(entries, toc.entries); events.push('admit toc'); },
    configureChapterWindow: () => { events.push('configure'); },
    restoreProgress: (progress, bookmark) => { assert.equal(progress, pending); assert.equal(bookmark, undefined); events.push('restore'); },
    openInitialChapter: async (request) => {
      assert.equal(request.chapterIndex, 7);
      assert.equal(request.selectionToken, 4);
      events.push('open');
      await request.layoutReady;
      events.push('layout awaited');
    },
  }));
  await setImmediate();
  assert.deepEqual(events, ['appearance', 'settings', 'session', 'toc', 'progress', 'discard', 'admit toc', 'configure', 'restore', 'open']);
  appearance.resolve();
  await operation;
  assert.equal(events.at(-1), 'layout awaited');
});

test('retiring the selection ignores a rejected snapshot and does not read a fallback', async () => {
  let ownsSelection = true;
  const requested = Promise.withResolvers<ReadingEntrySnapshot | undefined>();
  const dispatched = Promise.withResolvers<void>();
  const session = gateway({ loadEntrySnapshot: () => { dispatched.resolve(); return requested.promise; } });
  const operation = loadInitialReading(12, host({
    activeGateway: () => session,
    isSelectionActive: () => ownsSelection,
    loadToc: () => assert.fail('an obsolete snapshot must not start a fallback'),
    fail: () => assert.fail('an obsolete snapshot must not fail current reading'),
  }));
  await dispatched.promise;
  ownsSelection = false;
  requested.reject(new RemoteReadingGatewayError('storageFailure', 'obsolete failure'));
  await operation;
});

test('an expired prepared session retires before rebuilding and reuses the original layout barrier', async () => {
  const layoutReady = Promise.resolve([]);
  const events: string[] = [];
  await restartPreparedReadingEntry(12, 4, layoutReady, host({
    retirePreparedSession: () => { events.push('retire'); },
    ensureSession: async (lifecycle, selection, discard) => {
      assert.deepEqual([lifecycle, selection, discard], [12, 4, true]); events.push('rebuild');
    },
    loadToc: async () => { events.push('read'); return toc; },
    openInitialChapter: async (request) => { assert.equal(request.layoutReady, layoutReady); events.push('open'); },
  }));
  assert.deepEqual(events, ['retire', 'rebuild', 'read', 'open']);
});

test('the narrow read only falls back for a rebuildable derivative error', async () => {
  for (const code of ['cacheDerivedCorrupt', 'storageFailure', 'identityMismatch'] as const) {
    const error = new RemoteReadingGatewayError(code, code);
    const session = gateway({ loadEntrySnapshot: async () => { throw error; } });
    const events: string[] = [];
    await loadInitialReading(12, host({
      activeGateway: () => session,
      loadToc: async () => { events.push('toc'); return toc; },
      openInitialChapter: async () => { events.push('open'); },
      fail: failure => { assert.equal(failure, error); events.push('failure'); },
    }));
    assert.deepEqual(events, code === 'cacheDerivedCorrupt' ? ['toc', 'open'] : ['failure'], code);
  }
});

test('a pending presented position settles before an untargeted resume-only retry', async () => {
  let pending: LocalReadingProgressState | undefined = restored(5, 2, true);
  const durability = Promise.withResolvers<void>();
  const requested = Promise.withResolvers<void>();
  const known = snapshot();
  const events: string[] = [];
  const session = gateway({
    pendingPresentedProgress: () => pending,
    loadEntrySnapshot: async (target, _current, context, mode) => {
      assert.equal(mode, 'lineSeparated');
      events.push(`read:${target}`);
      if (target !== undefined) {
        assert.equal(target, 5);
        assert.deepEqual(context, { bodyVersion: 'body', processingVersion: 'processing', anchors: [{ id: 'presented', offset: 2 }] });
        return undefined;
      }
      assert.equal(context, undefined);
      return known;
    },
    awaitPresentedProgressPersistence: async () => {
      events.push('durability');
      requested.resolve();
      await durability.promise;
      pending = undefined;
      return undefined;
    },
  });
  const operation = loadInitialReading(12, host({
    activeGateway: () => session,
    loadToc: () => assert.fail('a verified window is not a full-directory fallback'),
    admitFullToc: () => assert.fail('a narrow snapshot is not a full TOC'),
    admitSnapshotToc: value => { assert.equal(value, known); events.push('admit'); return true; },
    restoreProgress: value => { assert.equal(value, known.progress); events.push('restore'); },
    openInitialChapter: async (request) => {
      assert.equal(request.chapterIndex, 5);
      assert.equal(request.offset, 2);
      assert.equal(request.positionContext, undefined);
      events.push('open');
    },
  }));
  await requested.promise;
  assert.deepEqual(events, ['read:5', 'durability']);
  durability.resolve();
  await operation;
  assert.deepEqual(events, ['read:5', 'durability', 'read:undefined', 'admit', 'restore', 'open']);
});

test('a newer pending intent suppresses a returned window and takes the full fallback', async () => {
  const read = Promise.withResolvers<ReadingEntrySnapshot | undefined>();
  const dispatched = Promise.withResolvers<void>();
  let pending: LocalReadingProgressState | undefined;
  let opened: InitialReadingOpenRequest | undefined;
  const session = gateway({
    pendingPresentedProgress: () => pending,
    loadEntrySnapshot: () => { dispatched.resolve(); return read.promise; },
  });
  const operation = loadInitialReading(12, host({
    activeGateway: () => session,
    admitSnapshotToc: () => assert.fail('the snapshot lost to a newer intent'),
    openInitialChapter: async (request) => { opened = request; },
  }));
  await dispatched.promise;
  pending = restored(8, 1, true);
  read.resolve(snapshot());
  await operation;
  assert.equal(opened?.chapterIndex, 8);
});

test('a content epoch can retry twice, while each retry clears only its speculative window', async () => {
  const failure = new Error('entry content epoch changed');
  const session = gateway({ captureEntryContentValidity: () => () => false });
  const events: string[] = [];
  await loadInitialReading(12, host({
    activeGateway: () => session,
    loadToc: async () => { events.push('read'); throw failure; },
    waitForContentIdle: async () => { events.push('idle'); },
    discardPreparedEntry: () => { events.push('discard'); },
    clearChapterWindow: () => { events.push('clear'); },
    fail: error => { assert.equal(error, failure); events.push('failure'); },
  }));
  assert.deepEqual(events, ['read', 'idle', 'discard', 'clear', 'read', 'idle', 'discard', 'clear', 'read', 'failure']);
});

test('a cold directory jump stops after its proof becomes stale during the narrow entry read', async () => {
  const proof = { sourceId: 'local', bookId: 'book', chapterIndex: 5, nodeId: 'chapter-5',
    url: 'local:5', catalogRevision: 'catalog-1', structureRevision: 'structure-1' };
  const bookmark = new ReaderBookmarkAnchorRequest(1, 5, 0, undefined, proof);
  const failure = new RemoteReadingGatewayError('positionContextStale', '章节内容已变化，原位置已保留。');
  const events: string[] = [];
  let epoch = 0;
  const session = gateway({
    captureEntryContentValidity: () => {
      const requestEpoch = epoch;
      return () => epoch === requestEpoch;
    },
    loadEntrySnapshot: async (index, _current, context) => {
      assert.equal(index, 5);
      assert.equal(context?.directoryTargetProof, proof);
      events.push('read');
      epoch = 1;
      throw failure;
    },
  });
  await loadInitialReading(12, host({
    activeGateway: () => session,
    selection: () => ({ chapterIndex: undefined, bookmark }),
    positionContext: request => createRequestedRemoteReadingPositionContext(
      'local', 'book', request.chapterIndex, request.chapterOffset, request.positionScope, request.directoryTargetProof),
    waitForContentIdle: async () => { events.push('idle'); },
    loadToc: async () => { events.push('toc'); return toc; },
    openInitialChapter: async () => { events.push('open'); },
    fail: error => { assert.equal(error, failure); events.push('failure'); },
  }));
  assert.deepEqual(events, ['read', 'failure']);
});

test('an unscoped remote bookmark fails before reading a targeted snapshot', async () => {
  const requested = new ReaderBookmarkAnchorRequest(1, 5, 2);
  const session = gateway({ loadEntrySnapshot: () => assert.fail('unverified coordinates must never reach the gateway') });
  let actual = '';
  await loadInitialReading(12, host({
    activeGateway: () => session,
    isLocal: () => false,
    selection: () => ({ chapterIndex: undefined, bookmark: requested }),
    fail: error => { actual = error.message; },
  }));
  assert.equal(actual, 'READING_POSITION_SCOPE_UNAVAILABLE');
});

test('local reading auto-rematerializes on local_book_not_materialized and classifies missing source as LOCAL_BOOK_UNMATERIALIZED', async () => {
  let loadCount = 0;
  let rematerializeCount = 0;
  let openedChapter: number | undefined;
  await loadInitialReading(12, host({
    loadToc: async () => {
      loadCount += 1;
      if (loadCount === 1) throw new Error('local book is not materialized; call local_book.import first');
      return toc;
    },
    rematerializeLocalBook: async () => {
      rematerializeCount += 1;
      return true;
    },
    openInitialChapter: async (request) => { openedChapter = request.chapterIndex; },
  }));
  assert.equal(rematerializeCount, 1);
  assert.equal(loadCount, 2);
  assert.equal(openedChapter, 5);

  let chapterRematerialized = 0;
  let openAttempts = 0;
  await loadInitialReading(12, host({
    rematerializeLocalBook: async () => {
      chapterRematerialized += 1;
      return true;
    },
    openInitialChapter: async (request) => {
      openAttempts += 1;
      if (openAttempts === 1) throw new Error('local book is not materialized; call local_book.import first');
      openedChapter = request.chapterIndex;
    },
  }));
  assert.equal(chapterRematerialized, 1);
  assert.equal(openAttempts, 2);

  let failedError: Error | undefined;
  await loadInitialReading(12, host({
    loadToc: async () => { throw new Error('local book is not materialized; call local_book.import first'); },
    rematerializeLocalBook: async () => false,
    fail: (error) => { failedError = error; },
  }));
  assert.equal(remoteReadingFailureKindOf(failedError), 'LOCAL_BOOK_UNMATERIALIZED');
  assert.match(readingFailureHint('LOCAL_BOOK_UNMATERIALIZED', 'LOCAL_BOOK_UNMATERIALIZED'), /重新导入原书/);
  assert.match(readingFailureHint('SOURCE_UNAVAILABLE', 'SOURCE_UNAVAILABLE'), /切换书源/);
});

test('local reading rematerializes at most once per open across content retries and surfaces migration copy', async () => {
  let selectionActive = true;
  let contentGeneration = 1;
  let rematerializeCount = 0;
  let openAttempts = 0;
  let failedError: Error | undefined;
  await loadInitialReading(12, host({
    isSelectionActive: (lifecycle, selection) => lifecycle === 12 && selection === 4 && selectionActive,
    contentGeneration: () => contentGeneration,
    rematerializeLocalBook: async () => {
      rematerializeCount += 1;
      return false;
    },
    openInitialChapter: async () => {
      openAttempts += 1;
      contentGeneration += 1;
      throw new Error('local book is not materialized; call local_book.import first');
    },
    fail: (error) => { failedError = error; selectionActive = false; },
  }));
  assert.equal(rematerializeCount, 1);
  assert.ok(openAttempts >= 1);
  assert.equal(remoteReadingFailureKindOf(failedError), 'LOCAL_BOOK_UNMATERIALIZED');

  recordLocalBookRematerializeFailureMessage('book', LOCAL_REMATERIALIZE_MIGRATION_MESSAGE);
  let migrationError: Error | undefined;
  try {
    await loadInitialReading(12, host({
      loadToc: async () => { throw new Error('local_book_not_materialized'); },
      rematerializeLocalBook: async () => false,
      fail: (error) => { migrationError = error; },
    }));
  } finally {
    clearLocalBookRematerializeFailureMessage('book');
  }
  assert.equal(migrationError?.message, LOCAL_REMATERIALIZE_MIGRATION_MESSAGE);
});
