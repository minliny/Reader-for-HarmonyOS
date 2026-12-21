import assert from 'node:assert/strict';
import { access, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  COVER_CHANGE_APPLY_SPINNER_DELAY_MS,
  COVER_CHANGE_DECODE_CONCURRENCY_MAX,
  type CoverCandidateView,
} from '../../entry/src/main/ets/common/reading/CoverChangePolicy.ts';
import type {
  CoverCommitInput,
  CoverCommitReceipt,
  CoverDiscoverySource,
} from '../../entry/src/main/ets/features/reading/application/CoverChangeGateway.ts';
import {
  CoverChangeSession,
  type CoverChangeBookIdentity,
  type CoverChangeScenePorts,
  type CoverChangeSnapshot,
} from '../../entry/src/main/ets/features/reading/application/CoverChangeSession.ts';
import { flushRegisteredLibraryCaches } from '../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function book(sourceId: string, bookId: string, title: string, coverUrl?: string): CoverChangeBookIdentity & { coverUrl?: string } {
  return { sourceId, bookId, title, author: 'Author', contentKind: 'text', coverUrl };
}

function candidate(sourceId: string, url: string, needsDecode = true): CoverCandidateView {
  return {
    sourceId,
    sourceName: `Source ${sourceId}`,
    coverUrl: url,
    bookName: 'Dune',
    author: 'Author',
    needsDecode,
  };
}

function discoverySource(sourceId: string, needsDecode = true): CoverDiscoverySource {
  return { sourceId, sourceName: `Source ${sourceId}`, needsDecode };
}

(globalThis as Record<string, unknown>).__coverIsolationFsHooks = undefined;

const moduleHooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '@kit.ArkUI': 'export class FrameCallback { onFrame() {} onIdle() {} }',
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__coverIsolationFsHooks' }),
  },
  suffixes: {
    '/BookshelfFlowGateway': 'export const LOCAL_IMPORT_PRESENTATION_KEY = "local-import";',
    '/ReaderClipboardHost': `
      export class ReaderClipboardDraftPaste { async paste() {} retire() {} }
      export function readerClipboardPasteMessage() { return ''; }
    `,
    '/ReaderTransientFeedback': `
      export const READER_FEEDBACK_EXTENDED_MS = 3500;
      export class ReaderTransientFeedback { show() {} reset() {} }
    `,
    '/ReaderCoreGateway': 'export class ReaderCoreGateway {}',
    '/ReadingEntryLifecycle': `
      export class ReadingEntryHost {
        static map = new WeakMap();
        static forRuntime(owner) {
          const host = ReadingEntryHost.map.get(owner);
          if (!host) throw new Error('TEST_HOST_NOT_REGISTERED');
          return host;
        }
      }
    `,
  },
});

const { ReadingEntryHost } = await import('../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
const { buildDetailScenePorts } = await import('../../entry/src/main/ets/app/composition/AppRouteLibraryPortBuilders.ets');
const { ReadingEntryPresentation } = await import('../../entry/src/main/ets/features/reading/presentation/ReadingEntryPresentation.ets');
const { CoverDecodeTransferStore } = await import('../../entry/src/main/ets/platform/reading-resources/CoverDecodeTransferStore.ts');
moduleHooks.deregister();

interface FakeRuntimeOwner {
  readonly id: string;
  request(method: string, params?: Record<string, unknown>): Promise<{
    type: 'result';
    protocolVersion: number;
    requestId: number;
    data: Record<string, unknown>;
  }>;
}

test('D2-2.1 A without switch keeps discovery and commit alive across same-identity metadata refresh', async (t: TestContext) => {
  const pendingCommit = deferred<CoverCommitReceipt>();
  const updated: Array<{ receipt: CoverCommitReceipt; target?: { sourceId: string; bookId: string } }> = [];
  const shelfRefreshes: Array<{ sourceId: string; bookId: string }> = [];
  let discoverCancelled = false;
  let latest: CoverChangeSnapshot | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  t.after(() => { if (timer !== undefined) clearInterval(timer); });

  const ports: CoverChangeScenePorts & {
    onCommittedShelfRefresh?: (target: { sourceId: string; bookId: string }, receipt?: CoverCommitReceipt) => void;
  } = {
    listEnabledSources: async () => [discoverySource('s1', false)],
    discover: (_query, _sources, onProgress, shouldCancel) => new Promise((resolve) => {
      onProgress({ candidates: [candidate('s1', 'https://img.test/a1.jpg', false)], completedSources: 0, totalSources: 1 });
      timer = setInterval(() => {
        if (shouldCancel()) {
          discoverCancelled = true;
          clearInterval(timer);
          timer = undefined;
          resolve({ candidates: [], totalSources: 1 });
        }
      }, 5);
    }),
    commit: () => pendingCommit.promise,
    resolveCandidateCover: async (item) => ({ url: item.coverUrl }),
    releaseDecodedCover: () => {},
    onCoverUpdated: (receipt, target) => { updated.push({ receipt, target }); },
    onCommittedShelfRefresh: (target) => { shelfRefreshes.push(target); },
  };

  const session = new CoverChangeSession(book('src-a', 'book-a', 'Book A'), ports, (snap) => { latest = snap; });
  session.start();
  await delay(15);

  const applyPromise = session.apply({
    sourceId: 'src-a',
    bookId: 'book-a',
    customCoverUrl: 'https://img.test/a1.jpg',
    customCoverSourceId: 's1',
  }, 'https://img.test/a1.jpg');

  // Same identity (A -> A' metadata update) must NOT invalidate the session epoch.
  session.updateBook(book('src-a', 'book-a', 'Book A Revised'));
  assert.equal(latest?.phase, 'searching');
  assert.equal(latest?.applyingKey, 'https://img.test/a1.jpg');

  const receipt: CoverCommitReceipt = {
    customCoverUrl: 'https://img.test/a1.jpg',
    customCoverSourceId: 's1',
    effectiveCoverUrl: 'https://img.test/a1.jpg',
    effectiveCoverSourceId: 's1',
  };
  pendingCommit.resolve(receipt);

  assert.equal(await applyPromise, 'applied');
  await delay(15);
  assert.equal(discoverCancelled, true);
  assert.equal(updated.length, 1);
  assert.deepEqual(updated[0]?.target, { sourceId: 'src-a', bookId: 'book-a' });
  assert.equal(shelfRefreshes.length, 0);
  session.dispose();
});

test('D2-2.1 A->B invalidates stale commit view publish, preserves B apply state/timer, and refreshes shelf for A', async (t: TestContext) => {
  const commitA = deferred<CoverCommitReceipt>();
  const commitB = deferred<CoverCommitReceipt>();
  const updated: Array<{ receipt: CoverCommitReceipt; target?: { sourceId: string; bookId: string } }> = [];
  const shelfRefreshes: Array<{ sourceId: string; bookId: string; receipt?: CoverCommitReceipt }> = [];
  const released: string[] = [];
  let commitCount = 0;
  let latest: CoverChangeSnapshot | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  t.after(() => { if (timer !== undefined) clearInterval(timer); });

  const ports: CoverChangeScenePorts & {
    onCommittedShelfRefresh?: (target: { sourceId: string; bookId: string }, receipt?: CoverCommitReceipt) => void;
  } = {
    listEnabledSources: async () => [discoverySource('s1', true)],
    discover: (_query, _sources, onProgress, shouldCancel) => new Promise((resolve) => {
      onProgress({ candidates: [candidate('s1', 'https://img.test/decoded-a.jpg', true)], completedSources: 1, totalSources: 1 });
      timer = setInterval(() => {
        if (shouldCancel()) {
          clearInterval(timer);
          timer = undefined;
          resolve({ candidates: [], totalSources: 1 });
        }
      }, 5);
    }),
    commit: () => {
      commitCount += 1;
      return commitCount === 1 ? commitA.promise : commitB.promise;
    },
    resolveCandidateCover: async () => ({ url: 'file://decoded-a.bin', transferId: 'tx-a' }),
    releaseDecodedCover: (id) => { released.push(id); },
    onCoverUpdated: (receipt, target) => { updated.push({ receipt, target }); },
    onCommittedShelfRefresh: (target, receipt) => { shelfRefreshes.push({ ...target, receipt }); },
  };

  const session = new CoverChangeSession(book('src-a', 'book-a', 'Book A'), ports, (snap) => { latest = snap; });
  session.start();
  await delay(15);
  assert.ok(released.length === 0);

  const applyA = session.apply({
    sourceId: 'src-a',
    bookId: 'book-a',
    customCoverUrl: 'https://img.test/a-new.jpg',
    customCoverSourceId: 's1',
  }, 'https://img.test/a-new.jpg');

  // Switch to book B while commit A is still in flight.
  session.updateBook(book('src-b', 'book-b', 'Book B'));
  assert.equal(latest?.applyingKey, '');
  assert.equal(latest?.candidates.length, 0);
  assert.equal(latest?.phase, 'idle');
  assert.ok(released.includes('tx-a'), 'decoded transfer from A must be released when switching to B');

  // Start commit B with its own spinner timer before A finishes.
  const applyB = session.apply({
    sourceId: 'src-b',
    bookId: 'book-b',
    customCoverUrl: 'https://img.test/b-new.jpg',
    customCoverSourceId: 's2',
  }, 'https://img.test/b-new.jpg');

  const receiptA: CoverCommitReceipt = {
    customCoverUrl: 'https://img.test/a-new.jpg',
    customCoverSourceId: 's1',
    effectiveCoverUrl: 'https://img.test/a-new.jpg',
    effectiveCoverSourceId: 's1',
  };
  commitA.resolve(receiptA);
  assert.equal(await applyA, 'busy');

  // Stale A receipt must NEVER publish to B's view, yet MUST trigger shelf refresh for A.
  assert.equal(updated.length, 0);
  assert.equal(shelfRefreshes.length, 1);
  assert.equal(shelfRefreshes[0]?.sourceId, 'src-a');
  assert.equal(shelfRefreshes[0]?.bookId, 'book-a');
  assert.equal(shelfRefreshes[0]?.receipt, receiptA);

  // B's applyingKey and spinner timer must remain untouched by A's completion.
  assert.equal(latest?.applyingKey, 'https://img.test/b-new.jpg');
  await delay(COVER_CHANGE_APPLY_SPINNER_DELAY_MS + 40);
  assert.equal(latest?.showApplySpinner, true);

  const receiptB: CoverCommitReceipt = {
    customCoverUrl: 'https://img.test/b-new.jpg',
    customCoverSourceId: 's2',
    effectiveCoverUrl: 'https://img.test/b-new.jpg',
    effectiveCoverSourceId: 's2',
  };
  commitB.resolve(receiptB);
  assert.equal(await applyB, 'applied');
  assert.equal(updated.length, 1);
  assert.deepEqual(updated[0]?.target, { sourceId: 'src-b', bookId: 'book-b' });
  assert.equal(updated[0]?.receipt, receiptB);
  session.dispose();
});

test('D2-2.1 stale commit rejection after A->B returns busy instead of failed', async () => {
  const commitA = deferred<CoverCommitReceipt>();
  const ports: CoverChangeScenePorts = {
    listEnabledSources: async () => [],
    discover: async () => ({ candidates: [], totalSources: 0 }),
    commit: () => commitA.promise,
    resolveCandidateCover: async (item) => ({ url: item.coverUrl }),
    releaseDecodedCover: () => {},
    onCoverUpdated: () => {},
  };

  const session = new CoverChangeSession(book('src-a', 'book-a', 'Book A'), ports, () => {});
  const applyA = session.apply({
    sourceId: 'src-a',
    bookId: 'book-a',
    customCoverUrl: 'https://img.test/a.jpg',
    customCoverSourceId: 's1',
  }, 'https://img.test/a.jpg');
  session.updateBook(book('src-b', 'book-b', 'Book B'));
  commitA.reject(new Error('late failure'));
  assert.equal(await applyA, 'busy');
  session.dispose();
});

test('D2-2.1 A->B->A invalidates original A commit from earlier epoch', async () => {
  const commitA1 = deferred<CoverCommitReceipt>();
  const updated: CoverCommitReceipt[] = [];
  const shelfRefreshes: Array<{ sourceId: string; bookId: string }> = [];

  const ports: CoverChangeScenePorts & {
    onCommittedShelfRefresh?: (target: { sourceId: string; bookId: string }, receipt?: CoverCommitReceipt) => void;
  } = {
    listEnabledSources: async () => [],
    discover: async () => ({ candidates: [], totalSources: 0 }),
    commit: () => commitA1.promise,
    resolveCandidateCover: async (item) => ({ url: item.coverUrl }),
    releaseDecodedCover: () => {},
    onCoverUpdated: (receipt) => { updated.push(receipt); },
    onCommittedShelfRefresh: (target) => { shelfRefreshes.push(target); },
  };

  const session = new CoverChangeSession(book('src-a', 'book-a', 'Book A'), ports, () => {});
  const applyA1 = session.apply({
    sourceId: 'src-a',
    bookId: 'book-a',
    customCoverUrl: 'https://img.test/a1.jpg',
    customCoverSourceId: 's1',
  }, 'https://img.test/a1.jpg');

  session.updateBook(book('src-b', 'book-b', 'Book B'));
  session.updateBook(book('src-a', 'book-a', 'Book A'));

  commitA1.resolve({
    customCoverUrl: 'https://img.test/a1.jpg',
    customCoverSourceId: 's1',
    effectiveCoverUrl: 'https://img.test/a1.jpg',
    effectiveCoverSourceId: 's1',
  });

  assert.equal(await applyA1, 'busy');
  assert.equal(updated.length, 0);
  assert.deepEqual(shelfRefreshes, [{ sourceId: 'src-a', bookId: 'book-a' }]);
  session.dispose();
});

test('D2-2.2 dispose (close/unmount) and reopen still refreshes committed book A bookshelf without publishing to reopened session', async () => {
  const commitA1 = deferred<CoverCommitReceipt>();
  const updatedA1: CoverCommitReceipt[] = [];
  const updatedA2: CoverCommitReceipt[] = [];
  const shelfRefreshes: Array<{ sourceId: string; bookId: string; receipt?: CoverCommitReceipt }> = [];

  const makePorts = (updated: CoverCommitReceipt[]): CoverChangeScenePorts & {
    onCommittedShelfRefresh?: (target: { sourceId: string; bookId: string }, receipt?: CoverCommitReceipt) => void;
  } => ({
    listEnabledSources: async () => [],
    discover: async () => ({ candidates: [], totalSources: 0 }),
    commit: () => commitA1.promise,
    resolveCandidateCover: async (item) => ({ url: item.coverUrl }),
    releaseDecodedCover: () => {},
    onCoverUpdated: (receipt) => { updated.push(receipt); },
    onCommittedShelfRefresh: (target, receipt) => { shelfRefreshes.push({ ...target, receipt }); },
  });

  const sessionA1 = new CoverChangeSession(book('src-a', 'book-a', 'Book A'), makePorts(updatedA1), () => {});
  const applyA1 = sessionA1.apply({
    sourceId: 'src-a',
    bookId: 'book-a',
    customCoverUrl: 'https://img.test/a1.jpg',
    customCoverSourceId: 's1',
  }, 'https://img.test/a1.jpg');

  sessionA1.dispose();
  const sessionA2 = new CoverChangeSession(book('src-a', 'book-a', 'Book A'), makePorts(updatedA2), () => {});

  const receiptA1: CoverCommitReceipt = {
    customCoverUrl: 'https://img.test/a1.jpg',
    customCoverSourceId: 's1',
    effectiveCoverUrl: 'https://img.test/a1.jpg',
    effectiveCoverSourceId: 's1',
  };
  commitA1.resolve(receiptA1);

  assert.equal(await applyA1, 'busy');
  assert.equal(updatedA1.length, 0);
  assert.equal(updatedA2.length, 0);
  assert.equal(shelfRefreshes.length, 1);
  assert.equal(shelfRefreshes[0]?.sourceId, 'src-a');
  assert.equal(shelfRefreshes[0]?.bookId, 'book-a');
  assert.equal(shelfRefreshes[0]?.receipt, receiptA1);
  sessionA2.dispose();
});

test('D2-2.1/2.2 buildDetailScenePorts blocks library switch, blocks wrong book receipt publish, and refreshes shelf for same-library close', async () => {
  const pendingCommit = deferred<{
    type: 'result';
    protocolVersion: number;
    requestId: number;
    data: Record<string, unknown>;
  }>();
  const appliedCalls: Array<{ ownerId: string; receipt: CoverCommitReceipt; target?: { sourceId: string; bookId: string } }> = [];
  let shelfRefreshCount = 0;

  const owner1: FakeRuntimeOwner = {
    id: 'lib-1',
    request: () => pendingCommit.promise,
  };
  const owner2: FakeRuntimeOwner = {
    id: 'lib-2',
    request: async () => ({ type: 'result', protocolVersion: 1, requestId: 2, data: {} }),
  };

  let currentOwner: FakeRuntimeOwner = owner1;
  const readingEntry = {
    applyCoverReceipt: (owner: FakeRuntimeOwner, receipt: CoverCommitReceipt, target?: { sourceId: string; bookId: string }) => {
      appliedCalls.push({ ownerId: owner.id, receipt, target });
    },
  };

  const makePorts = () => buildDetailScenePorts({
    mounting: () => 1,
    mountedOwner: () => currentOwner as never,
    currentReadingRuntime: () => currentOwner as never,
    isCurrentRuntime: (owner: unknown) => owner === currentOwner,
    detailOwnsRoute: () => true,
    isCurrentDetailPresentation: () => true,
    detailShelf: { isCurrent: () => true } as never,
    readingEntry: readingEntry as never,
    shelfRead: {} as never,
    downloadNavigation: {} as never,
    openReading: () => {},
    openFullDirectory: () => {},
    openDetailSourceSwitch: () => {},
    openCurrentDetailGroup: async () => {},
    registerDetailMoreBack: () => {},
    openSourceManagement: () => {},
    refreshBookshelf: () => { shelfRefreshCount += 1; },
    onBackPress: () => true,
  });

  const detailPorts = makePorts();
  const coverPorts = detailPorts.coverChange as CoverChangeScenePorts & {
    onCommittedShelfRefresh?: (target: { sourceId: string; bookId: string }, receipt?: CoverCommitReceipt) => void;
  };
  assert.equal(typeof coverPorts.onCommittedShelfRefresh, 'function');

  // 1. Runtime owner switched (library 1 -> library 2) while commit A is in flight.
  const commit1Promise = coverPorts.commit({
    sourceId: 'src-a',
    bookId: 'book-a',
    customCoverUrl: 'https://img.test/a1.jpg',
    customCoverSourceId: 's1',
  });
  currentOwner = owner2;
  pendingCommit.resolve({
    type: 'result',
    protocolVersion: 1,
    requestId: 1,
    data: {
      book: {
        coverUrl: 'https://img.test/orig.jpg',
        customCoverUrl: 'https://img.test/a1.jpg',
        customCoverSourceId: 's1',
        effectiveCoverUrl: 'https://img.test/a1.jpg',
        effectiveCoverSourceId: 's1',
      },
    },
  });
  const receipt1 = await commit1Promise;
  coverPorts.onCoverUpdated(receipt1, { sourceId: 'src-a', bookId: 'book-a' } as never);
  coverPorts.onCommittedShelfRefresh?.({ sourceId: 'src-a', bookId: 'book-a' }, receipt1);
  assert.equal(appliedCalls.length, 0, 'commit from lib-1 must not publish to lib-2');
  assert.equal(shelfRefreshCount, 0, 'commit from lib-1 must not refresh lib-2 shelf');

  // 2. Same runtime owner, library activation rotated (withLibraryReplacement) while commit is in flight.
  const pendingCommit2 = deferred<{
    type: 'result';
    protocolVersion: number;
    requestId: number;
    data: Record<string, unknown>;
  }>();
  const owner3: FakeRuntimeOwner = {
    id: 'lib-3',
    request: () => pendingCommit2.promise,
  };
  currentOwner = owner3;
  const commit2Promise = coverPorts.commit({
    sourceId: 'src-a',
    bookId: 'book-a',
    customCoverUrl: 'https://img.test/a2.jpg',
    customCoverSourceId: 's1',
  });
  flushRegisteredLibraryCaches(undefined, owner3);
  pendingCommit2.resolve({
    type: 'result',
    protocolVersion: 1,
    requestId: 3,
    data: {
      book: {
        customCoverUrl: 'https://img.test/a2.jpg',
        customCoverSourceId: 's1',
        effectiveCoverUrl: 'https://img.test/a2.jpg',
        effectiveCoverSourceId: 's1',
      },
    },
  });
  const receipt2 = await commit2Promise;
  coverPorts.onCoverUpdated(receipt2, { sourceId: 'src-a', bookId: 'book-a' } as never);
  coverPorts.onCommittedShelfRefresh?.({ sourceId: 'src-a', bookId: 'book-a' }, receipt2);
  assert.equal(appliedCalls.length, 0, 'commit before library activation rotation must not publish');
  assert.equal(shelfRefreshCount, 0, 'commit before library activation rotation must not refresh new library shelf');

  // 3. Same owner, same activation, closed page calls onCommittedShelfRefresh -> refreshes shelf without applying detail view.
  const pendingCommit3 = deferred<{
    type: 'result';
    protocolVersion: number;
    requestId: number;
    data: Record<string, unknown>;
  }>();
  const owner4: FakeRuntimeOwner = {
    id: 'lib-4',
    request: () => pendingCommit3.promise,
  };
  currentOwner = owner4;
  const commit3Promise = coverPorts.commit({
    sourceId: 'src-a',
    bookId: 'book-a',
    customCoverUrl: 'https://img.test/a3.jpg',
    customCoverSourceId: 's1',
  });
  pendingCommit3.resolve({
    type: 'result',
    protocolVersion: 1,
    requestId: 4,
    data: {
      book: {
        customCoverUrl: 'https://img.test/a3.jpg',
        customCoverSourceId: 's1',
        effectiveCoverUrl: 'https://img.test/a3.jpg',
        effectiveCoverSourceId: 's1',
      },
    },
  });
  const receipt3 = await commit3Promise;
  coverPorts.onCommittedShelfRefresh?.({ sourceId: 'src-a', bookId: 'book-a' }, receipt3);
  assert.equal(appliedCalls.length, 0);
  assert.equal(shelfRefreshCount, 1);

  // 4. Live view update passes target identity to applyCoverReceipt and refreshes shelf.
  coverPorts.onCoverUpdated(receipt3, { sourceId: 'src-a', bookId: 'book-a' } as never);
  assert.equal(appliedCalls.length, 1);
  assert.equal(appliedCalls[0]?.ownerId, 'lib-4');
  assert.deepEqual(appliedCalls[0]?.target, { sourceId: 'src-a', bookId: 'book-a' });
  assert.equal(shelfRefreshCount, 2);

  // 5. Real ReadingEntryPresentation.applyCoverReceipt rejects mismatched, missing, or blank target book.
  const presentation = new ReadingEntryPresentation();
  const hostApplied: CoverCommitReceipt[] = [];
  const fakeHost = {
    snapshot: () => ({ book: { sourceId: 'src-b', bookId: 'book-b' } }),
    applyUpdatedCover: (receipt: CoverCommitReceipt) => { hostApplied.push(receipt); },
  };
  (ReadingEntryHost as unknown as { map: WeakMap<object, unknown> }).map.set(owner4, fakeHost);
  const applyCoverReceipt = (presentation as unknown as {
    applyCoverReceipt: (owner: unknown, receipt: CoverCommitReceipt, target?: { sourceId: string; bookId: string }) => void;
  }).applyCoverReceipt.bind(presentation);
  applyCoverReceipt(owner4, receipt3, { sourceId: 'src-a', bookId: 'book-a' });
  assert.equal(hostApplied.length, 0, 'ReadingEntryPresentation must reject receipt targeting book A when host shows book B');
  applyCoverReceipt(owner4, receipt3, undefined);
  assert.equal(hostApplied.length, 0, 'ReadingEntryPresentation must fail closed when target is omitted');
  applyCoverReceipt(owner4, receipt3, { sourceId: '   ', bookId: 'book-b' });
  assert.equal(hostApplied.length, 0, 'ReadingEntryPresentation must fail closed when target sourceId is blank');
  applyCoverReceipt(owner4, receipt3, { sourceId: 'src-b', bookId: '' });
  assert.equal(hostApplied.length, 0, 'ReadingEntryPresentation must fail closed when target bookId is blank');
  applyCoverReceipt(owner4, receipt3, { sourceId: 'src-b', bookId: 'book-b' });
  assert.equal(hostApplied.length, 1);

  // 6. Forged/unregistered receipt, undefined receipt, and mismatched target/origin must all fail closed.
  const appliedBeforeNegatives = appliedCalls.length;
  const shelfBeforeNegatives = shelfRefreshCount;
  const forgedReceipt: CoverCommitReceipt = { effectiveCoverUrl: 'https://img.test/forged.jpg' };
  coverPorts.onCoverUpdated(forgedReceipt, { sourceId: 'src-a', bookId: 'book-a' });
  coverPorts.onCommittedShelfRefresh?.({ sourceId: 'src-a', bookId: 'book-a' }, forgedReceipt);
  coverPorts.onCommittedShelfRefresh?.({ sourceId: 'src-a', bookId: 'book-a' }, undefined);
  coverPorts.onCoverUpdated(receipt3, { sourceId: 'src-b', bookId: 'book-b' });
  coverPorts.onCommittedShelfRefresh?.({ sourceId: 'src-b', bookId: 'book-b' }, receipt3);
  assert.equal(appliedCalls.length, appliedBeforeNegatives, 'forged or mismatched receipt must not publish');
  assert.equal(shelfRefreshCount, shelfBeforeNegatives, 'forged, undefined, or mismatched receipt must not refresh shelf');

  // 7. Switching owner4 -> owner1 -> back to owner4 keeps stale receipt3 invalidated.
  currentOwner = owner1;
  const pendingCommitBack = deferred<{
    type: 'result';
    protocolVersion: number;
    requestId: number;
    data: Record<string, unknown>;
  }>();
  const owner5: FakeRuntimeOwner = {
    id: 'lib-5',
    request: () => pendingCommitBack.promise,
  };
  currentOwner = owner5;
  const commit5Promise = coverPorts.commit({
    sourceId: 'src-a',
    bookId: 'book-a',
    customCoverUrl: 'https://img.test/a5.jpg',
    customCoverSourceId: 's1',
  });
  pendingCommitBack.resolve({
    type: 'result',
    protocolVersion: 1,
    requestId: 5,
    data: { book: { customCoverUrl: 'https://img.test/a5.jpg', customCoverSourceId: 's1', effectiveCoverUrl: 'https://img.test/a5.jpg', effectiveCoverSourceId: 's1' } },
  });
  await commit5Promise;
  currentOwner = owner4;
  coverPorts.onCoverUpdated(receipt3, { sourceId: 'src-a', bookId: 'book-a' });
  coverPorts.onCommittedShelfRefresh?.({ sourceId: 'src-a', bookId: 'book-a' }, receipt3);
  assert.equal(appliedCalls.length, appliedBeforeNegatives, 'stale owner4 receipt must stay invalid after switching to owner5 and back');
  assert.equal(shelfRefreshCount, shelfBeforeNegatives, 'stale owner4 receipt must not refresh shelf after owner switch');
});

test('D2-2.3 scrolled-out blocked decode keeps inFlight slot until promise settles, prevents duplicate decode and retry burst', async () => {
  let activeResolves = 0;
  let maxActiveResolves = 0;
  const resolveByUrl = new Map<string, Array<{
    resolve: () => void;
    reject: (error: Error) => void;
  }>>();
  const released: string[] = [];
  let seq = 0;

  const list = [
    candidate('s1', 'https://img.test/c1.jpg', true),
    candidate('s2', 'https://img.test/c2.jpg', true),
    candidate('s3', 'https://img.test/c3.jpg', true),
    candidate('s4', 'https://img.test/c4.jpg', true),
    candidate('s5', 'https://img.test/c5.jpg', true),
    candidate('s6', 'https://img.test/c6.jpg', true),
  ];

  const ports: CoverChangeScenePorts = {
    listEnabledSources: async () => list.map((item) => discoverySource(item.sourceId, true)),
    discover: async (_query, _sources, onProgress) => {
      onProgress({ candidates: list, completedSources: 6, totalSources: 6 });
      return { candidates: list, totalSources: 6 };
    },
    commit: async () => ({}),
    resolveCandidateCover: (item) => new Promise((resolve, reject) => {
      const id = `tx-${++seq}-${item.sourceId}`;
      activeResolves += 1;
      maxActiveResolves = Math.max(maxActiveResolves, activeResolves);
      const bucket = resolveByUrl.get(item.coverUrl) ?? [];
      bucket.push({
        resolve: () => {
          activeResolves -= 1;
          resolve({ url: `file://${id}.bin`, transferId: id });
        },
        reject: (err) => {
          activeResolves -= 1;
          reject(err);
        },
      });
      resolveByUrl.set(item.coverUrl, bucket);
    }),
    releaseDecodedCover: (id) => { released.push(id); },
    onCoverUpdated: () => {},
  };

  let latest: CoverChangeSnapshot | undefined;
  const session = new CoverChangeSession(book('src-a', 'book-a', 'Book A'), ports, (snap) => { latest = snap; });
  session.start();
  await delay(10);

  assert.equal(activeResolves, 3);
  assert.equal(maxActiveResolves, COVER_CHANGE_DECODE_CONCURRENCY_MAX);
  assert.equal(resolveByUrl.get('https://img.test/c1.jpg')?.length, 1);
  assert.equal(resolveByUrl.get('https://img.test/c2.jpg')?.length, 1);
  assert.equal(resolveByUrl.get('https://img.test/c3.jpg')?.length, 1);

  // Scroll c1, c2, c3 out while their native decode promises are still blocked.
  session.setVisibleKeys(['https://img.test/c4.jpg', 'https://img.test/c5.jpg', 'https://img.test/c6.jpg']);
  await delay(10);
  assert.equal(activeResolves, 3, 'slots must not be released before native promises settle');
  assert.equal(maxActiveResolves, COVER_CHANGE_DECODE_CONCURRENCY_MAX, 'scrolling out blocked cards must not burst past 3');
  assert.equal(resolveByUrl.get('https://img.test/c4.jpg'), undefined);

  // Scroll c2 back in while its first promise is still unresolved -> must NOT launch a duplicate decode.
  session.setVisibleKeys(['https://img.test/c2.jpg', 'https://img.test/c4.jpg', 'https://img.test/c5.jpg']);
  await delay(10);
  assert.equal(resolveByUrl.get('https://img.test/c2.jpg')?.length, 1);
  assert.equal(maxActiveResolves, COVER_CHANGE_DECODE_CONCURRENCY_MAX);

  // Retry c3 while c3 is still blocked in-flight -> must NOT burst past 3.
  session.retryCard(list[2]);
  await delay(10);
  assert.equal(resolveByUrl.get('https://img.test/c3.jpg')?.length, 1);
  assert.equal(maxActiveResolves, COVER_CHANGE_DECODE_CONCURRENCY_MAX);

  // Now settle c1 -> c1 transfer must be released and exactly one queued card starts.
  resolveByUrl.get('https://img.test/c1.jpg')!.shift()!.resolve();
  await delay(10);
  assert.ok(released.some((id) => id.endsWith('-s1')));
  assert.equal(activeResolves, 3);
  assert.equal(maxActiveResolves, COVER_CHANGE_DECODE_CONCURRENCY_MAX);
  assert.equal(resolveByUrl.get('https://img.test/c3.jpg')?.length, 1, 'c3 retry waits for its own blocked promise');

  // Settle c2's original promise -> old transfer released, and the next FIFO queued card (c5) fills the slot.
  resolveByUrl.get('https://img.test/c2.jpg')!.shift()!.resolve();
  await delay(10);
  assert.ok(released.some((id) => id.endsWith('-s2')));
  assert.equal(activeResolves, 3);
  assert.equal(resolveByUrl.get('https://img.test/c5.jpg')?.length, 1);
  assert.equal(maxActiveResolves, COVER_CHANGE_DECODE_CONCURRENCY_MAX);

  // Settle c3's original promise -> c3 retry (at front of queue) starts now.
  resolveByUrl.get('https://img.test/c3.jpg')!.shift()!.resolve();
  await delay(10);
  assert.ok(released.some((id) => id.endsWith('-s3')));
  assert.equal(resolveByUrl.get('https://img.test/c3.jpg')?.length, 1);
  assert.equal(maxActiveResolves, COVER_CHANGE_DECODE_CONCURRENCY_MAX);

  // Drain all remaining queued/in-flight promises (including c2 retry after c4/c5 finish).
  while (activeResolves > 0) {
    for (const bucket of resolveByUrl.values()) {
      while (bucket.length > 0) {
        bucket.shift()!.resolve();
        await delay(5);
      }
    }
    await delay(5);
  }
  assert.equal(latest?.cardStates['https://img.test/c2.jpg']?.state, 'ready');
  assert.equal(latest?.cardStates['https://img.test/c3.jpg']?.state, 'ready');
  assert.equal(latest?.cardStates['https://img.test/c4.jpg']?.state, 'ready');
  assert.equal(latest?.cardStates['https://img.test/c5.jpg']?.state, 'ready');
  assert.equal(maxActiveResolves, COVER_CHANGE_DECODE_CONCURRENCY_MAX);

  // Switching book A -> B while decodes are blocked also holds slots until settled.
  const freshA = [
    candidate('s7', 'https://img.test/c7.jpg', true),
    candidate('s8', 'https://img.test/c8.jpg', true),
    candidate('s9', 'https://img.test/c9.jpg', true),
  ];
  const freshB = [
    candidate('s10', 'https://img.test/c10.jpg', true),
    candidate('s11', 'https://img.test/c11.jpg', true),
  ];
  session.setVisibleKeys(freshA.map((item) => item.coverUrl));
  for (const item of freshA) session.enqueueCandidate(item);
  await delay(10);
  assert.equal(activeResolves, 3);
  session.updateBook(book('src-b', 'book-b', 'Book B'));
  for (const item of freshB) session.enqueueCandidate(item);
  await delay(10);
  assert.equal(activeResolves, 3);
  assert.equal(maxActiveResolves, COVER_CHANGE_DECODE_CONCURRENCY_MAX);
  assert.equal(resolveByUrl.get('https://img.test/c10.jpg'), undefined, 'c10 for B must wait for A blocked decodes');

  while (activeResolves > 0) {
    for (const bucket of resolveByUrl.values()) {
      while (bucket.length > 0) {
        bucket.shift()!.resolve();
        await delay(5);
      }
    }
    await delay(5);
  }
  assert.equal(latest?.cardStates['https://img.test/c10.jpg']?.state, 'ready');
  assert.equal(latest?.cardStates['https://img.test/c11.jpg']?.state, 'ready');
  assert.equal(latest?.cardStates['https://img.test/c7.jpg'], undefined);
  session.dispose();
});

test('D2-2.3 late resolve/reject after dispose, same-URL A->B handoff, and scrolled-out reject release slot cleanly', async () => {
  // 1. Late resolve & reject after dispose release transferId and never emit or pump again.
  let resolveCount = 0;
  let emitCount = 0;
  const releasedAfterDispose: string[] = [];
  const pending = new Map<string, Deferred<{ url: string; transferId?: string }>>();
  const queued = [
    candidate('s1', 'https://img.test/d1.jpg', true),
    candidate('s2', 'https://img.test/d2.jpg', true),
    candidate('s3', 'https://img.test/d3.jpg', true),
    candidate('s4', 'https://img.test/d4.jpg', true),
  ];
  const disposedSession = new CoverChangeSession(
    book('src-a', 'book-a', 'Book A'),
    {
      listEnabledSources: async () => [],
      discover: async () => ({ candidates: [], totalSources: 0 }),
      commit: async () => ({}),
      resolveCandidateCover: (item) => {
        resolveCount += 1;
        const d = deferred<{ url: string; transferId?: string }>();
        pending.set(item.coverUrl, d);
        return d.promise;
      },
      releaseDecodedCover: (id) => { releasedAfterDispose.push(id); },
      onCoverUpdated: () => {},
    },
    () => { emitCount += 1; },
  );
  for (const item of queued) disposedSession.enqueueCandidate(item);
  await delay(10);
  assert.equal(resolveCount, 3);
  disposedSession.dispose();
  const emitsAtDispose = emitCount;
  pending.get('https://img.test/d1.jpg')!.resolve({ url: 'file://d1.bin', transferId: 'tx-d1' });
  pending.get('https://img.test/d2.jpg')!.reject(new Error('late decode error'));
  pending.get('https://img.test/d3.jpg')!.resolve({ url: 'file://d3.bin', transferId: 'tx-d3' });
  await delay(10);
  assert.equal(emitCount, emitsAtDispose, 'late settlements after dispose must not emit');
  assert.equal(resolveCount, 3, 'late settlements after dispose must not pump queued d4');
  assert.deepEqual(releasedAfterDispose.sort(), ['tx-d1', 'tx-d3']);

  // 2. A->B where B queues the same coverUrl waits for A promise to settle without duplicate decode, then recovers ready.
  let active = 0;
  let maxActive = 0;
  const sameUrlCalls: Array<Deferred<{ url: string; transferId?: string }>> = [];
  const sameUrlReleased: string[] = [];
  let sameUrlSnap: CoverChangeSnapshot | undefined;
  const sharedCandidate = candidate('s1', 'https://img.test/shared.jpg', true);
  const sharedSession = new CoverChangeSession(
    book('src-a', 'book-a', 'Book A'),
    {
      listEnabledSources: async () => [],
      discover: async () => ({ candidates: [], totalSources: 0 }),
      commit: async () => ({}),
      resolveCandidateCover: () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        const d = deferred<{ url: string; transferId?: string }>();
        sameUrlCalls.push(d);
        return d.promise.finally(() => { active -= 1; });
      },
      releaseDecodedCover: (id) => { sameUrlReleased.push(id); },
      onCoverUpdated: () => {},
    },
    (snap) => { sameUrlSnap = snap; },
  );
  sharedSession.enqueueCandidate(sharedCandidate);
  await delay(10);
  assert.equal(sameUrlCalls.length, 1);
  sharedSession.updateBook(book('src-b', 'book-b', 'Book B'));
  sharedSession.enqueueCandidate(sharedCandidate);
  await delay(10);
  assert.equal(sameUrlCalls.length, 1, 'B must not duplicate decode while A same URL is still in flight');
  sameUrlCalls[0].resolve({ url: 'file://old-a.bin', transferId: 'tx-old-a' });
  await delay(10);
  assert.deepEqual(sameUrlReleased, ['tx-old-a']);
  assert.equal(sameUrlCalls.length, 2, 'B must start its own decode once A settles');
  sameUrlCalls[1].resolve({ url: 'file://new-b.bin', transferId: 'tx-new-b' });
  await delay(10);
  assert.equal(sameUrlSnap?.cardStates['https://img.test/shared.jpg']?.state, 'ready');
  assert.equal(sameUrlSnap?.cardStates['https://img.test/shared.jpg']?.displayUrl, 'file://new-b.bin');
  assert.equal(maxActive, 1);
  sharedSession.dispose();

  // 3. Scrolled-out blocked decode that rejects still releases slot and pumps queued card.
  let rejectActive = 0;
  let rejectMaxActive = 0;
  const rejectMap = new Map<string, Deferred<{ url: string; transferId?: string }>>();
  let rejectSnap: CoverChangeSnapshot | undefined;
  const rejectItems = [
    candidate('r1', 'https://img.test/r1.jpg', true),
    candidate('r2', 'https://img.test/r2.jpg', true),
    candidate('r3', 'https://img.test/r3.jpg', true),
    candidate('r4', 'https://img.test/r4.jpg', true),
  ];
  const rejectSession = new CoverChangeSession(
    book('src-a', 'book-a', 'Book A'),
    {
      listEnabledSources: async () => [],
      discover: async () => ({ candidates: [], totalSources: 0 }),
      commit: async () => ({}),
      resolveCandidateCover: (item) => {
        rejectActive += 1;
        rejectMaxActive = Math.max(rejectMaxActive, rejectActive);
        const d = deferred<{ url: string; transferId?: string }>();
        rejectMap.set(item.coverUrl, d);
        return d.promise.finally(() => { rejectActive -= 1; });
      },
      releaseDecodedCover: () => {},
      onCoverUpdated: () => {},
    },
    (snap) => { rejectSnap = snap; },
  );
  for (const item of rejectItems) rejectSession.enqueueCandidate(item);
  await delay(10);
  assert.equal(rejectActive, 3);
  rejectSession.setVisibleKeys(['https://img.test/r4.jpg']);
  await delay(10);
  assert.equal(rejectMap.has('https://img.test/r4.jpg'), false, 'r4 must wait while r1..r3 are blocked');
  rejectMap.get('https://img.test/r1.jpg')!.reject(new Error('network drop'));
  await delay(10);
  assert.equal(rejectMap.has('https://img.test/r4.jpg'), true, 'rejecting scrolled-out r1 must release slot for r4');
  assert.equal(rejectSnap?.cardStates['https://img.test/r1.jpg']?.state, 'idle', 'scrolled-out reject must not mark failed');
  rejectMap.get('https://img.test/r4.jpg')!.resolve({ url: 'file://r4.bin', transferId: 'tx-r4' });
  rejectMap.get('https://img.test/r2.jpg')!.reject(new Error('drop'));
  rejectMap.get('https://img.test/r3.jpg')!.reject(new Error('drop'));
  await delay(10);
  assert.equal(rejectSnap?.cardStates['https://img.test/r4.jpg']?.state, 'ready');
  assert.equal(rejectMaxActive, COVER_CHANGE_DECODE_CONCURRENCY_MAX);
  rejectSession.dispose();
});

test('D2-2.3 CoverDecodeTransferStore.cleanupOrphans removes stale cover/temp files while preserving live, in-flight, and unknown entries', async (t: TestContext) => {
  const root = await mkdtemp(path.join(tmpdir(), 'reader-cover-orphan-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__coverIsolationFsHooks;
    await rm(root, { recursive: true, force: true });
  });

  const store = new CoverDecodeTransferStore();
  // Unconfigured and missing directory must succeed cleanly without creating files.
  assert.equal(typeof (store as { cleanupOrphans?: unknown }).cleanupOrphans, 'function');
  const cleanup = (store as {
    cleanupOrphans: (shouldCancel?: () => boolean) => Promise<{ removed: number; retained: number; failed: number }>;
  }).cleanupOrphans.bind(store);

  assert.deepEqual(await cleanup(), { removed: 0, retained: 0, failed: 0 });
  store.configure(root);
  assert.deepEqual(await cleanup(), { removed: 0, retained: 0, failed: 0 });
  await assert.rejects(() => access(path.join(root, 'reader-cover-decode-v1')));

  const dir = path.join(root, 'reader-cover-decode-v1');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'cover-99.bin'), Uint8Array.of(9, 9));
  await writeFile(path.join(dir, '.cover-tmp-88'), Uint8Array.of(8, 8));
  await writeFile(path.join(dir, 'cover-m4abc12-1a2b3c4-7.bin'), Uint8Array.of(7, 7));
  await writeFile(path.join(dir, '.cover-tmp-m4abc12-1a2b3c4-8'), Uint8Array.of(8, 7));
  await writeFile(path.join(dir, 'keep-me.txt'), 'unknown');
  await mkdir(path.join(dir, 'nested'));

  // Publish live cover and capture its actual generated filename.
  const livePublished = await store.publish('tx-live', Uint8Array.of(1, 2, 3), () => true);
  const liveName = path.basename(livePublished.fileUri.replace(/^file:\/\//, ''));

  // Cancelled scan removes nothing.
  assert.deepEqual(await cleanup(() => true), { removed: 0, retained: 0, failed: 0 });
  assert.equal((await readdir(dir)).includes('cover-99.bin'), true);

  // Pause an in-flight publish right before rename so both temp and target paths are active.
  const fsyncGate = deferred<void>();
  const fsyncEntered = deferred<void>();
  let inflightTempName = '';
  (globalThis as Record<string, unknown>).__coverIsolationFsHooks = {
    beforeRename: async (from: string, to: string) => {
      if (to.startsWith(dir + '/')) {
        inflightTempName = path.basename(from);
        fsyncEntered.resolve();
        await fsyncGate.promise;
      }
    },
  };
  const inFlightPublish = store.publish('tx-inflight', Uint8Array.of(4, 5, 6), () => true);
  await fsyncEntered.promise;

  const result = await cleanup();
  assert.equal(result.removed, 4, 'must remove legacy and instance-prefixed orphan cover/temp files');
  assert.equal(result.failed, 0);
  const namesDuringWrite = (await readdir(dir)).sort();
  assert.equal(namesDuringWrite.includes('cover-99.bin'), false);
  assert.equal(namesDuringWrite.includes('.cover-tmp-88'), false);
  assert.equal(namesDuringWrite.includes('cover-m4abc12-1a2b3c4-7.bin'), false);
  assert.equal(namesDuringWrite.includes('.cover-tmp-m4abc12-1a2b3c4-8'), false);
  assert.equal(namesDuringWrite.includes(inflightTempName), true, 'must retain in-flight temp file');
  assert.equal(namesDuringWrite.includes(liveName), true, 'must retain live cover');
  assert.equal(namesDuringWrite.includes('keep-me.txt'), true, 'must retain unknown file');
  assert.equal(namesDuringWrite.includes('nested'), true, 'must retain subdirectory');

  fsyncGate.resolve();
  const inflightPublished = await inFlightPublish;
  const inflightPath = inflightPublished.fileUri.replace(/^file:\/\//, '');
  const liveBytes = await store.load('tx-live', () => true);
  const inflightBytes = await store.load('tx-inflight', () => true);
  assert.deepEqual(Array.from(liveBytes?.bytes ?? []), [1, 2, 3]);
  assert.deepEqual(Array.from(inflightBytes?.bytes ?? []), [4, 5, 6]);
  assert.deepEqual(Array.from(await readFile(inflightPath)), [4, 5, 6]);
  await flushMicrotasks();
});

test('D2-2.3 CoverDecodeTransferStore.cleanupOrphans avoids restart filename collision, propagates listFile errors, counts unlink failures, and stops on configure switch', async (t: TestContext) => {
  const root1 = await mkdtemp(path.join(tmpdir(), 'reader-cover-orphan-r1-'));
  const root2 = await mkdtemp(path.join(tmpdir(), 'reader-cover-orphan-r2-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__coverIsolationFsHooks;
    await rm(root1, { recursive: true, force: true });
    await rm(root2, { recursive: true, force: true });
  });

  // 1. Pre-existing legacy cover-1.bin being unlinked must NOT collide with a restarted store's first publish().
  const dir1 = path.join(root1, 'reader-cover-decode-v1');
  await mkdir(dir1, { recursive: true });
  await writeFile(path.join(dir1, 'cover-1.bin'), Uint8Array.of(99, 98));
  const restarted = new CoverDecodeTransferStore();
  restarted.configure(root1);
  const unlinkEntered = deferred<void>();
  const unlinkGate = deferred<void>();
  (globalThis as Record<string, unknown>).__coverIsolationFsHooks = {
    beforeUnlink: async (target: string) => {
      if (target === path.join(dir1, 'cover-1.bin')) {
        unlinkEntered.resolve();
        await unlinkGate.promise;
      }
    },
  };
  const cleanupPromise = restarted.cleanupOrphans();
  await unlinkEntered.promise;
  const fresh = await restarted.publish('tx-restart', Uint8Array.of(7, 8, 9), () => true);
  unlinkGate.resolve();
  const cleanupSummary = await cleanupPromise;
  assert.equal(cleanupSummary.removed, 1);
  assert.equal(cleanupSummary.failed, 0);
  const freshLoaded = await restarted.load('tx-restart', () => true);
  assert.ok(freshLoaded !== undefined, 'restarted publish must not be deleted by concurrent cleanup of legacy cover-1.bin');
  assert.deepEqual(Array.from(freshLoaded.bytes), [7, 8, 9]);
  assert.deepEqual(Array.from(await readFile(fresh.fileUri.replace(/^file:\/\//, ''))), [7, 8, 9]);

  // 2. Non-ENOENT listFile error propagates to caller.
  (globalThis as Record<string, unknown>).__coverIsolationFsHooks = {
    beforeListFile: async () => {
      const err = new Error('EACCES: permission denied') as Error & { code: string };
      err.code = 'EACCES';
      throw err;
    },
  };
  await assert.rejects(() => restarted.cleanupOrphans(), /permission denied/);

  // 3. Per-file unlink failure is counted in `failed` while other orphans still clean up.
  await writeFile(path.join(dir1, 'cover-50.bin'), Uint8Array.of(5));
  await writeFile(path.join(dir1, 'cover-51.bin'), Uint8Array.of(6));
  (globalThis as Record<string, unknown>).__coverIsolationFsHooks = {
    beforeUnlink: async (target: string) => {
      if (target.endsWith('cover-50.bin')) throw new Error('UNLINK_FAILED');
    },
  };
  const partialFailure = await restarted.cleanupOrphans();
  assert.equal(partialFailure.failed, 1);
  assert.equal(partialFailure.removed, 1);
  assert.equal((await readdir(dir1)).includes('cover-50.bin'), true);
  assert.equal((await readdir(dir1)).includes('cover-51.bin'), false);

  // 4. Directory change via configure() mid-scan stops cleanup and retains remaining files.
  await writeFile(path.join(dir1, 'cover-60.bin'), Uint8Array.of(1));
  await writeFile(path.join(dir1, 'cover-61.bin'), Uint8Array.of(2));
  let switched = false;
  (globalThis as Record<string, unknown>).__coverIsolationFsHooks = {
    beforeStat: async (target: string) => {
      if (!switched && target.startsWith(dir1 + '/')) {
        switched = true;
        restarted.configure(root2);
      }
    },
  };
  const stopped = await restarted.cleanupOrphans();
  assert.equal(stopped.removed, 0);
  const remaining = await readdir(dir1);
  assert.equal(remaining.includes('cover-60.bin'), true);
  assert.equal(remaining.includes('cover-61.bin'), true);
  (globalThis as Record<string, unknown>).__coverIsolationFsHooks = undefined;
});

test('1C rework: CoverChangeSession.dispose invokes ports.dispose to release activation listener', () => {
  let disposeCalls = 0;
  const session = new CoverChangeSession(
    { sourceId: 's1', bookId: 'b1', title: 'T', author: 'A', contentKind: 'text' },
    {
      discover: async () => ({ candidates: [], failedSources: 0, totalSources: 0 }),
      commit: async () => { throw new Error('unexpected'); },
      listEnabledSources: async () => [],
      resolveCandidateCover: async () => ({ state: 'failed' }),
      releaseDecodedCover: () => {},
      onCoverUpdated: () => {},
      dispose: () => { disposeCalls += 1; },
    },
    () => {},
  );
  session.dispose();
  assert.equal(disposeCalls, 1, 'CoverChangeSession.dispose must invoke ports.dispose');
});
