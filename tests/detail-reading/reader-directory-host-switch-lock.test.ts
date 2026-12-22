import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
});

const { ReaderDirectoryHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryHost.ts');
const {
  flushRegisteredLibraryCaches,
  clearLibraryActivationCacheResets,
} = await import('../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts');
const { ReadingOperationPendingError } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingLegacyOperationDrain.ts');
hooks.deregister();

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const BOOK_A = { sourceId: 'src-a', bookId: 'book-a', title: 'Book A', author: 'Author A', kind: 'novel' as const };
const BOOK_B = { sourceId: 'src-b', bookId: 'book-b', title: 'Book B', author: 'Author B', kind: 'novel' as const };

function baseEntry(index: number, title: string, bookmarks: Array<Record<string, unknown>> = []) {
  return { index, title, navigable: true, downloadState: 'unknown' as const, bookmarks };
}

function makeBinding(
  book: typeof BOOK_A,
  options: {
    current?: () => boolean;
    entries?: () => Array<Record<string, unknown>>;
    emitEntries?: (entries: Array<Record<string, unknown>>) => void;
    emitOperation?: (op: Record<string, unknown>) => void;
    emitWriteAdmission?: (enabled: boolean) => void;
    failed?: (err: Error) => void;
    onSettled?: (confirmed: boolean) => void;
  } = {},
) {
  return {
    book,
    current: options.current ?? (() => true),
    currentEntries: options.entries ?? (() => [baseEntry(0, 'Ch 1')]),
    emitEntries: options.emitEntries ?? (() => {}),
    emitOperation: options.emitOperation,
    emitWriteAdmission: options.emitWriteAdmission,
    failed: options.failed,
    onSettled: options.onSettled,
  };
}

test('A2-D6 (1a): late library A write cannot release library B write lock or overwrite library B operation', async () => {
  const scope = {};
  let libACurrent = true;
  let libBCurrent = true;
  const gateA = deferred<void>();
  const gateB = deferred<void>();
  let pendingReadDRained = false;

  const host = new ReaderDirectoryHost({
    activationScope: scope,
    ownsRuntime: () => true,
    gateway: {
      bookmarkAuthorityAvailable: () => true,
      async pendingBookmarkOperation() { return undefined; },
      async loadBookmarkProjection(_title: string, _author: string, entries: Array<Record<string, unknown>>) {
        return entries.map((e) => ({ ...e, bookmarks: [] }));
      },
      async createPositionBookmark(input: { bookName: string }, _current: () => boolean, evidence: { dispatched: () => void; confirmed: () => void }) {
        if (input.bookName === 'Book A') {
          evidence.dispatched();
          await gateA.promise;
          evidence.confirmed();
          return {} as never;
        }
        evidence.dispatched();
        await gateB.promise;
        evidence.confirmed();
        return {} as never;
      },
    } as never,
  });

  try {
    const bindingA = makeBinding(BOOK_A, { current: () => libACurrent });
    const bindingB = makeBinding(BOOK_B, {
      current: () => libBCurrent,
      emitEntries: () => { pendingReadDRained = true; },
    });

    // 1. Start write on Library A and hang in gateway.
    const writeA = host.createPosition({
      bookName: 'Book A',
      bookAuthor: 'Author A',
      chapterIndex: 0,
      chapterOffset: 10,
      chapterTitle: 'Ch 1',
    }, bindingA as never);
    assert.equal(host.busy(), true);

    // 2. Switch library (activation reset).
    libACurrent = false;
    flushRegisteredLibraryCaches(undefined, scope);
    assert.equal(host.busy(), false);

    // 3. Start write on Library B and queue a pendingRead on B.
    const writeB = host.createPosition({
      bookName: 'Book B',
      bookAuthor: 'Author B',
      chapterIndex: 0,
      chapterOffset: 20,
      chapterTitle: 'Ch 1',
    }, bindingB as never);
    const snapBBefore = host.snapshot();
    assert.ok(snapBBefore !== undefined);
    assert.equal(snapBBefore.book.bookId, 'book-b');
    assert.equal(host.busy(), true);

    const queuedReadB = host.load(bindingB as never);

    // 4. Release Library A's hung write (late return).
    gateA.resolve();
    await writeA;

    // Library B's lock MUST remain held, snapshot MUST remain Book B, pendingRead MUST NOT drain yet.
    assert.equal(host.busy(), true, 'Library A late return must not release Library B write lock');
    assert.equal(host.snapshot()?.book.bookId, 'book-b', 'Library A late return must not overwrite Library B operation');
    assert.equal(pendingReadDRained, false, 'Library A late return must not drain Library B pendingRead');

    // 5. Release Library B's write and finish cleanly.
    gateB.resolve();
    await writeB;
    await queuedReadB;
    assert.equal(host.busy(), false);
    assert.equal(host.snapshot()?.book.bookId, 'book-b');
    assert.equal(host.snapshot()?.projection.receipt.readback, 'succeeded');
    assert.equal(pendingReadDRained, true);
  } finally {
    libBCurrent = false;
    clearLibraryActivationCacheResets(scope);
  }
});

test('A2-D6 (1b): late library A withBookmarkLock (discardBlockedBookmark) cannot release B lock or overwrite B pending', async () => {
  const scope = {};
  let libACurrent = true;
  const gateDiscardA = deferred<boolean>();
  const gateDiscardB = deferred<boolean>();
  const gateWriteB = deferred<void>();
  let currentLibrary: 'A' | 'B' = 'A';

  const pendingA = {
    version: 1,
    method: 'bookmark.create',
    params: { operationId: 'op-a', sequence: 1 },
    context: { sourceId: 'src-a', bookId: 'book-a', title: 'Book A', author: 'Author A' },
    phase: 'pending',
  };
  const pendingB = {
    version: 1,
    method: 'bookmark.create',
    params: { operationId: 'op-b', sequence: 2 },
    context: { sourceId: 'src-b', bookId: 'book-b', title: 'Book B', author: 'Author B' },
    phase: 'pending',
  };

  const host = new ReaderDirectoryHost({
    activationScope: scope,
    ownsRuntime: () => true,
    gateway: {
      bookmarkAuthorityAvailable: () => true,
      async pendingBookmarkOperation() {
        return currentLibrary === 'A' ? pendingA : pendingB;
      },
      async reconcileBookmarkOperation() {
        throw Object.assign(new Error('pending unconfirmed'), { confirmed: false, blocked: true });
      },
      async discardBlockedBookmarkOperation() {
        return currentLibrary === 'A' ? gateDiscardA.promise : gateDiscardB.promise;
      },
      async loadBookmarkProjection(_t: string, _a: string, entries: Array<Record<string, unknown>>) {
        return entries.map((e) => ({ ...e, bookmarks: [] }));
      },
      async createPositionBookmark(_input: unknown, _current: () => boolean, evidence: { dispatched: () => void; confirmed: () => void }) {
        evidence.dispatched();
        await gateWriteB.promise;
        evidence.confirmed();
        return {} as never;
      },
    } as never,
  });

  try {
    const bindingA = makeBinding(BOOK_A, { current: () => libACurrent });
    const bindingB = makeBinding(BOOK_B);

    await host.load(bindingA as never);
    const opA = host.snapshot();
    assert.ok(opA !== undefined);
    assert.equal(opA.canDiscardOriginal, true);

    // Start discardBlockedBookmark on Library A (acquires withBookmarkLock) and hang.
    const discardA = host.discardBlockedBookmark(opA.generation, bindingA as never);
    assert.equal(host.busy(), true);

    // Switch to Library B.
    libACurrent = false;
    currentLibrary = 'B';
    flushRegisteredLibraryCaches(undefined, scope);
    assert.equal(host.busy(), false);

    // Load Library B (sets pendingBookmarkBook to Book B and creates opB).
    await host.load(bindingB as never);
    assert.equal(host.blockingBookmarkBook()?.bookId, 'book-b');
    const opB = host.snapshot();
    assert.ok(opB !== undefined);
    assert.equal(opB.book.bookId, 'book-b');
    assert.equal(opB.canDiscardOriginal, true);

    // Start an active lock on Library B (discardBlockedBookmark) so B holds busy() === true.
    const discardB = host.discardBlockedBookmark(opB.generation, bindingB as never);
    assert.equal(host.busy(), true);

    // Release A's discardBlockedBookmark late WHILE B actively holds the lock.
    gateDiscardA.resolve(true);
    await discardA;

    assert.equal(host.busy(), true, 'Library A late finally must not release Library B active write lock');
    assert.equal(host.blockingBookmarkBook()?.bookId, 'book-b', 'Library A late finally must not overwrite B pendingBookmarkBook');
    assert.equal(host.snapshot()?.book.bookId, 'book-b', 'Library A late clear() must not wipe B operation');

    // Finish B cleanly.
    gateDiscardB.resolve(true);
    await discardB;
    assert.equal(host.busy(), false);
  } finally {
    clearLibraryActivationCacheResets(scope);
  }
});

test('A2-D6 (1c): late library A recoverPending cannot overwrite B lock or pendingBookmarkBook', async () => {
  const scope = {};
  let libACurrent = true;
  const gatePendingA = deferred<Record<string, unknown> | undefined>();
  const gateWriteB = deferred<void>();
  let callCount = 0;

  const host = new ReaderDirectoryHost({
    activationScope: scope,
    ownsRuntime: () => true,
    gateway: {
      bookmarkAuthorityAvailable: () => true,
      async pendingBookmarkOperation() {
        callCount += 1;
        if (callCount === 1) return gatePendingA.promise;
        return undefined;
      },
      async loadBookmarkProjection(_t: string, _a: string, entries: Array<Record<string, unknown>>) {
        return entries.map((e) => ({ ...e, bookmarks: [] }));
      },
      async createPositionBookmark(_input: unknown, _current: () => boolean, evidence: { dispatched: () => void; confirmed: () => void }) {
        evidence.dispatched();
        await gateWriteB.promise;
        evidence.confirmed();
        return {} as never;
      },
    } as never,
  });

  try {
    const bindingA = makeBinding(BOOK_A, { current: () => libACurrent });
    const bindingB = makeBinding(BOOK_B);

    // 1. Start load(A) which enters recoverPending and hangs on pendingBookmarkOperation.
    const loadA = host.load(bindingA as never);
    assert.equal(host.busy(), true);

    // 2. Switch to Library B.
    libACurrent = false;
    flushRegisteredLibraryCaches(undefined, scope);
    assert.equal(host.busy(), false);

    // 3. Start write on Library B.
    const writeB = host.createPosition({
      bookName: 'Book B',
      bookAuthor: 'Author B',
      chapterIndex: 0,
      chapterOffset: 5,
      chapterTitle: 'Ch 1',
    }, bindingB as never);
    assert.equal(host.busy(), true);

    // 4. Release Library A's pendingBookmarkOperation with a stale pending intent from A.
    gatePendingA.resolve({
      version: 1,
      method: 'bookmark.create',
      params: { operationId: 'op-stale-a', sequence: 1 },
      context: { sourceId: 'src-a', bookId: 'book-a', title: 'Book A', author: 'Author A' },
      phase: 'pending',
    });
    await loadA;

    assert.equal(host.busy(), true, 'Library A late recoverPending finally must not unlock Library B');
    assert.equal(host.blockingBookmarkBook(), undefined, 'Library A late recoverPending must not pollute Library B pendingBookmarkBook');
    assert.equal(host.snapshot()?.book.bookId, 'book-b');

    gateWriteB.resolve();
    await writeB;
    assert.equal(host.busy(), false);
  } finally {
    clearLibraryActivationCacheResets(scope);
  }
});

test('A2-D6 (2): load(B) denied, expired, or queued behind active A does not overwrite currentBook', async () => {
  const gateWriteA = deferred<void>();
  let pendingForA = true;
  let allowB = false;

  const host = new ReaderDirectoryHost({
    ownsRuntime: () => true,
    gateway: {
      bookmarkAuthorityAvailable: () => true,
      async pendingBookmarkOperation() {
        return pendingForA
          ? {
            version: 1,
            method: 'bookmark.create',
            params: { operationId: 'op-a', sequence: 1 },
            context: { sourceId: 'src-a', bookId: 'book-a', title: 'Book A', author: 'Author A' },
            phase: 'pending',
          }
          : undefined;
      },
      async reconcileBookmarkOperation() {
        throw new ReadingOperationPendingError('pending unconfirmed', false, false);
      },
      async loadBookmarkProjection(_t: string, _a: string, entries: Array<Record<string, unknown>>) {
        return entries.map((e) => ({ ...e, bookmarks: [] }));
      },
      async createPositionBookmark(_input: unknown, _current: () => boolean, evidence: { dispatched: () => void; confirmed: () => void }) {
        evidence.dispatched();
        await gateWriteA.promise;
        evidence.confirmed();
        return {} as never;
      },
    } as never,
  });

  // Load A with pending bookmark so bookmarkWriteEnabled() === false for A (true for B).
  await host.load(makeBinding(BOOK_A) as never);
  assert.equal(host.bookmarkWriteEnabled(), false);

  // load(B) denied (current() === false) must NOT overwrite currentBook to B.
  await host.load(makeBinding(BOOK_B, { current: () => false }) as never);
  assert.equal(host.bookmarkWriteEnabled(), false, 'denied load(B) must not overwrite currentBook');

  // Clear pending for A, start active write on A, then queue load(B) which later expires before draining.
  pendingForA = false;
  const bindingA = makeBinding(BOOK_A);
  // Start a clean host for the queued-while-active check.
  const host2 = new ReaderDirectoryHost({
    ownsRuntime: () => true,
    gateway: {
      bookmarkAuthorityAvailable: () => true,
      async pendingBookmarkOperation() {
        return {
          version: 1,
          method: 'bookmark.create',
          params: { operationId: 'op-a2', sequence: 1 },
          context: { sourceId: 'src-a', bookId: 'book-a', title: 'Book A', author: 'Author A' },
          phase: 'pending',
        };
      },
      async reconcileBookmarkOperation() {
        await gateWriteA.promise;
        throw new ReadingOperationPendingError('still pending', false, false);
      },
      async loadBookmarkProjection(_t: string, _a: string, entries: Array<Record<string, unknown>>) {
        return entries.map((e) => ({ ...e, bookmarks: [] }));
      },
    } as never,
  });

  const loadA2 = host2.load(bindingA as never);
  assert.equal(host2.busy(), true);

  // Queue load(B) while A is active.
  allowB = true;
  const queuedB = host2.load(makeBinding(BOOK_B, { current: () => allowB }) as never);
  // Expire B before A finishes.
  allowB = false;

  gateWriteA.resolve();
  await loadA2;
  await queuedB;

  assert.equal(host2.bookmarkWriteEnabled(), false, 'expired queued load(B) must not overwrite currentBook A');
});

test('A2-D6 (2b): load(B) superseded during pendingBookmarkOperation does not overwrite currentBook A', async () => {
  const gatePendingB = deferred<Record<string, unknown> | undefined>();
  let phase: 'A' | 'B' = 'A';
  let allowB = true;
  const pendingA = {
    version: 1,
    method: 'bookmark.create',
    params: { operationId: 'op-a-superseded', sequence: 1 },
    context: { sourceId: 'src-a', bookId: 'book-a', title: 'Book A', author: 'Author A' },
    phase: 'pending',
  };

  const host = new ReaderDirectoryHost({
    ownsRuntime: () => true,
    gateway: {
      bookmarkAuthorityAvailable: () => true,
      async pendingBookmarkOperation() {
        if (phase === 'A') return pendingA;
        return gatePendingB.promise;
      },
      async reconcileBookmarkOperation() {
        throw new ReadingOperationPendingError('pending unconfirmed', false, false);
      },
      async loadBookmarkProjection(_t: string, _a: string, entries: Array<Record<string, unknown>>) {
        return entries.map((e) => ({ ...e, bookmarks: [] }));
      },
    } as never,
  });

  // Load A with pending bookmark so currentBook is A and bookmarkWriteEnabled() === false.
  await host.load(makeBinding(BOOK_A) as never);
  assert.equal(host.bookmarkWriteEnabled(), false);

  // Start load(B) which hangs in pendingBookmarkOperation, then preempt bindingB.
  phase = 'B';
  const loadB = host.load(makeBinding(BOOK_B, { current: () => allowB }) as never);
  assert.equal(host.busy(), true);
  allowB = false;

  gatePendingB.resolve(pendingA);
  await loadB;

  assert.equal(host.busy(), false);
  assert.equal(host.blockingBookmarkBook()?.bookId, 'book-a');
  assert.equal(host.bookmarkWriteEnabled(), false, 'superseded load(B) must keep currentBook A and write disabled');
});

test('A2-D6 (2c): load(B) failing in readBookmarkAdmission preserves currentBook A and keeps bookmarkWriteEnabled false', async () => {
  let phase: 'A' | 'B' = 'A';
  const failures: string[] = [];
  const pendingA = {
    version: 1,
    method: 'bookmark.create',
    params: { operationId: 'op-a-err', sequence: 1 },
    context: { sourceId: 'src-a', bookId: 'book-a', title: 'Book A', author: 'Author A' },
    phase: 'pending',
  };

  const host = new ReaderDirectoryHost({
    ownsRuntime: () => true,
    gateway: {
      bookmarkAuthorityAvailable: () => true,
      async pendingBookmarkOperation() {
        if (phase === 'A') return pendingA;
        throw new Error('intent file read failed');
      },
      async reconcileBookmarkOperation() {
        throw new ReadingOperationPendingError('pending unconfirmed', false, false);
      },
      async loadBookmarkProjection(_t: string, _a: string, entries: Array<Record<string, unknown>>) {
        return entries.map((e) => ({ ...e, bookmarks: [] }));
      },
    } as never,
  });

  // Load A with pending bookmark so currentBook is A and bookmarkWriteEnabled() === false.
  await host.load(makeBinding(BOOK_A) as never);
  assert.equal(host.bookmarkWriteEnabled(), false);

  // load(B) throws during readBookmarkAdmission -> must keep currentBook A & pendingBookmarkBook A.
  phase = 'B';
  await host.load(makeBinding(BOOK_B, { failed: (err) => { failures.push(err.message); } }) as never);

  assert.match(failures.at(-1) ?? '', /intent file read failed/);
  assert.equal(host.blockingBookmarkBook()?.bookId, 'book-a', 'failed readBookmarkAdmission must not wipe A pendingBookmarkBook');
  assert.equal(host.bookmarkWriteEnabled(), false, 'failed load(B) must keep currentBook A and write disabled');
});

test('A2-D6 (2d): direct write() after library reset with currentBook undefined fails closed on unknown outcome', async () => {
  const scope = {};
  let allowB = true;
  const host = new ReaderDirectoryHost({
    activationScope: scope,
    ownsRuntime: () => true,
    gateway: {
      bookmarkAuthorityAvailable: () => true,
      async pendingBookmarkOperation() { return undefined; },
      async loadBookmarkProjection(_t: string, _a: string, entries: Array<Record<string, unknown>>) {
        return entries.map((e) => ({ ...e, bookmarks: [] }));
      },
      async createPositionBookmark(_input: unknown, _current: () => boolean, evidence: { dispatched: () => void }) {
        evidence.dispatched();
        allowB = false;
        throw new ReadingOperationPendingError('lost ack without load', false, false);
      },
    } as never,
  });

  try {
    flushRegisteredLibraryCaches(undefined, scope);
    await host.createPosition({
      bookName: 'Book B',
      bookAuthor: 'Author B',
      chapterIndex: 0,
      chapterOffset: 12,
      chapterTitle: 'Ch 1',
    }, makeBinding(BOOK_B, { current: () => allowB }) as never);

    assert.equal(host.snapshot()?.projection.receipt.confirmation, 'unknown');
    assert.equal(host.bookmarkWriteEnabled(), false, 'currentBook === undefined with unknown op must fail closed');
  } finally {
    clearLibraryActivationCacheResets(scope);
  }
});

test('A2-D6 (3): bookmark write evidence settlement, empty receipt, rejection, and catalog-growth reread feedback', async () => {
  let entries = [baseEntry(0, 'Ch 1')];
  let growOnNextRead = false;
  let mode: 'unknown' | 'reject' | 'ok' = 'unknown';
  const failures: string[] = [];
  const settledResults: boolean[] = [];

  const host = new ReaderDirectoryHost({
    ownsRuntime: () => true,
    gateway: {
      bookmarkAuthorityAvailable: () => true,
      async pendingBookmarkOperation() { return undefined; },
      async loadBookmarkProjection(_t: string, _a: string, snapshot: Array<Record<string, unknown>>) {
        const projected = snapshot.map((e) => ({ ...e, bookmarks: [] }));
        if (growOnNextRead) {
          growOnNextRead = false;
          entries = [baseEntry(0, 'Ch 1'), { index: 1, title: 'Ch 2', navigable: true, downloadState: 'unknown' as const }];
        }
        return projected;
      },
      async createPositionBookmark(_input: unknown, _current: () => boolean, evidence: { dispatched: () => void; confirmed: () => void }) {
        if (mode === 'unknown') {
          evidence.dispatched();
          throw new ReadingOperationPendingError('empty receipt, keep original', false, false);
        }
        if (mode === 'reject') {
          throw new Error('pre-dispatch rejected');
        }
        evidence.dispatched();
        evidence.confirmed();
        return {} as never;
      },
    } as never,
  });

  const binding = makeBinding(BOOK_A, {
    entries: () => entries,
    failed: (err) => { failures.push(err.message); },
    onSettled: (confirmed) => { settledResults.push(confirmed); },
  });

  await host.load(binding as never);
  assert.equal(host.bookmarkWriteEnabled(), true);

  // 1. Empty/unknown receipt: must keep confirmation unknown and refuse subsequent blind writes.
  mode = 'unknown';
  await host.createPosition({
    bookName: 'Book A',
    bookAuthor: 'Author A',
    chapterIndex: 0,
    chapterOffset: 10,
    chapterTitle: 'Ch 1',
  }, binding as never);
  assert.equal(host.snapshot()?.projection.receipt.confirmation, 'unknown');
  assert.equal(host.bookmarkWriteEnabled(), false);
  assert.equal(settledResults.at(-1), false);
  assert.match(failures.at(-1) ?? '', /empty receipt/);

  // Attempting a second write while unknown must be refused without overwriting the receipt.
  const countBefore = failures.length;
  await host.createPosition({
    bookName: 'Book A',
    bookAuthor: 'Author A',
    chapterIndex: 0,
    chapterOffset: 20,
    chapterTitle: 'Ch 1',
  }, binding as never);
  assert.equal(host.snapshot()?.projection.receipt.confirmation, 'unknown');
  assert.equal(failures.length, countBefore + 1);
  assert.match(failures.at(-1) ?? '', /尚未刷新|未确认/);

  // 2. Pre-dispatch rejection on a fresh host yields undispatched confirmation and reports error.
  const hostReject = new ReaderDirectoryHost({
    ownsRuntime: () => true,
    gateway: {
      bookmarkAuthorityAvailable: () => true,
      async pendingBookmarkOperation() { return undefined; },
      async loadBookmarkProjection(_t: string, _a: string, snapshot: Array<Record<string, unknown>>) {
        return snapshot.map((e) => ({ ...e, bookmarks: [] }));
      },
      async createPositionBookmark() {
        throw new Error('pre-dispatch rejected');
      },
    } as never,
  });
  const rejectFailures: string[] = [];
  const rejectSettled: boolean[] = [];
  const rejectBinding = makeBinding(BOOK_A, {
    failed: (err) => { rejectFailures.push(err.message); },
    onSettled: (confirmed) => { rejectSettled.push(confirmed); },
  });
  await hostReject.load(rejectBinding as never);
  await hostReject.createPosition({
    bookName: 'Book A',
    bookAuthor: 'Author A',
    chapterIndex: 0,
    chapterOffset: 10,
    chapterTitle: 'Ch 1',
  }, rejectBinding as never);
  assert.equal(hostReject.snapshot()?.projection.receipt.confirmation, 'undispatched');
  assert.equal(rejectSettled.at(-1), false);
  assert.match(rejectFailures.at(-1) ?? '', /pre-dispatch rejected/);

  // 3. Fresh host: confirmed write + catalog-growth during reread surfaces failure & marks stale.
  const hostGrowth = new ReaderDirectoryHost({
    ownsRuntime: () => true,
    gateway: {
      bookmarkAuthorityAvailable: () => true,
      async pendingBookmarkOperation() { return undefined; },
      async loadBookmarkProjection(_t: string, _a: string, snapshot: Array<Record<string, unknown>>) {
        const projected = snapshot.map((e) => ({ ...e, bookmarks: [] }));
        if (growOnNextRead) {
          growOnNextRead = false;
          entries = [baseEntry(0, 'Ch 1'), { index: 1, title: 'Ch 2', navigable: true, downloadState: 'unknown' as const }];
        }
        return projected;
      },
      async createPositionBookmark(_input: unknown, _current: () => boolean, evidence: { dispatched: () => void; confirmed: () => void }) {
        evidence.dispatched();
        evidence.confirmed();
        return {} as never;
      },
    } as never,
  });

  const growthFailures: string[] = [];
  const growthBinding = makeBinding(BOOK_A, {
    entries: () => entries,
    failed: (err) => { growthFailures.push(err.message); },
  });

  entries = [baseEntry(0, 'Ch 1')];
  await hostGrowth.load(growthBinding as never);
  assert.equal(hostGrowth.bookmarkWriteEnabled(), true);

  growOnNextRead = true;
  await hostGrowth.createPosition({
    bookName: 'Book A',
    bookAuthor: 'Author A',
    chapterIndex: 0,
    chapterOffset: 30,
    chapterTitle: 'Ch 1',
  }, growthBinding as never);
  assert.equal(hostGrowth.snapshot()?.projection.receipt.confirmation, 'confirmed');
  assert.equal(hostGrowth.snapshot()?.projection.receipt.readback, 'failed');
  assert.equal(hostGrowth.bookmarkWriteEnabled(), false);
  assert.match(growthFailures.at(-1) ?? '', /incomplete after directory change/);

  // Retry load recovers cleanly.
  await hostGrowth.load(growthBinding as never);
  assert.equal(hostGrowth.snapshot()?.projection.receipt.readback, 'succeeded');
  assert.equal(hostGrowth.bookmarkWriteEnabled(), true);
});

test('A-3 (1): retired view B delayed pendingBookmarkOperation returning undefined or B record cannot clear or overwrite A pending', async () => {
  const pendingA = {
    version: 1,
    method: 'bookmark.create',
    params: { operationId: 'op-a-own', sequence: 1 },
    context: { sourceId: 'src-a', bookId: 'book-a', title: 'Book A', author: 'Author A' },
    phase: 'pending',
  };
  const pendingB = {
    version: 1,
    method: 'bookmark.create',
    params: { operationId: 'op-b-own', sequence: 2 },
    context: { sourceId: 'src-b', bookId: 'book-b', title: 'Book B', author: 'Author B' },
    phase: 'pending',
  };

  for (const delayedReply of [undefined, pendingB] as Array<Record<string, unknown> | undefined>) {
    let phase: 'A' | 'B' = 'A';
    let allowB = true;
    const gateB = deferred<Record<string, unknown> | undefined>();
    const host = new ReaderDirectoryHost({
      ownsRuntime: () => true,
      gateway: {
        bookmarkAuthorityAvailable: () => true,
        async pendingBookmarkOperation() {
          if (phase === 'A') return pendingA;
          return gateB.promise;
        },
        async reconcileBookmarkOperation() {
          throw new ReadingOperationPendingError('pending unconfirmed', false, false);
        },
        async loadBookmarkProjection(_t: string, _a: string, entries: Array<Record<string, unknown>>) {
          return entries.map((e) => ({ ...e, bookmarks: [] }));
        },
      } as never,
    });

    await host.load(makeBinding(BOOK_A) as never);
    const opA = host.snapshot();
    assert.ok(opA !== undefined);
    assert.equal(host.blockingBookmarkBook()?.bookId, 'book-a');
    assert.equal(host.bookmarkWriteEnabled(), false);

    phase = 'B';
    const loadB = host.load(makeBinding(BOOK_B, { current: () => allowB }) as never);
    allowB = false;
    gateB.resolve(delayedReply);
    await loadB;

    assert.equal(host.busy(), false, 'retired view B must still release its own lock generation');
    assert.equal(host.blockingBookmarkBook()?.bookId, 'book-a', 'retired view B delayed reply must not clear or overwrite A pendingBookmarkBook');
    assert.equal(host.snapshot()?.book.bookId, 'book-a');
    assert.equal(host.snapshot()?.generation, opA.generation);
    assert.equal(host.bookmarkWriteEnabled(), false);
  }
});

test('A-3 (2): refreshWriteAdmission error fails closed for both retired view B and active current view', async () => {
  const legacyPending = {
    version: 1,
    method: 'bookmark.delete',
    params: { operationId: 'op-legacy-a', sequence: 3 },
    context: { sourceId: 'src-a', bookId: 'book-a' },
    phase: 'pending',
  };

  for (const retireDuringRefresh of [false, true]) {
    let calls = 0;
    let allowView = true;
    const failures: string[] = [];
    const host = new ReaderDirectoryHost({
      ownsRuntime: () => true,
      gateway: {
        bookmarkAuthorityAvailable: () => true,
        async pendingBookmarkOperation() {
          calls += 1;
          if (calls === 1) return legacyPending;
          if (retireDuringRefresh) allowView = false;
          throw new Error('admission read io failure');
        },
        async reconcileOriginalBookmarkOperation() {
          throw new ReadingOperationPendingError('still waiting receipt', false, false);
        },
        async loadBookmarkProjection(_t: string, _a: string, entries: Array<Record<string, unknown>>) {
          return entries.map((e) => ({ ...e, bookmarks: [] }));
        },
      } as never,
    });

    const binding = makeBinding(BOOK_A, {
      current: () => allowView,
      failed: (err) => { failures.push(err.message); },
    });
    await host.load(binding as never);
    const originalBefore = host.originalBookmarkRecovery();
    assert.ok(originalBefore !== undefined);
    assert.equal(host.blockingBookmarkBook()?.bookId, 'book-a');
    assert.equal(host.bookmarkWriteEnabled(), false);

    // reconcileOriginalBookmark runs inside withBookmarkLock, whose finally calls refreshWriteAdmission().
    const verdict = await host.reconcileOriginalBookmark(originalBefore.generation, originalBefore.identity, binding as never);
    assert.equal(verdict, 'pending');
    assert.equal(host.busy(), false);
    assert.equal(host.blockingBookmarkBook()?.bookId, 'book-a', 'refreshWriteAdmission error must not clear pendingBookmarkBook');
    assert.ok(host.originalBookmarkRecovery() !== undefined, 'refreshWriteAdmission error must not clear originalBookmarkRecovery');
    assert.equal(host.bookmarkWriteEnabled(), false, 'refreshWriteAdmission error must fail closed');
    if (retireDuringRefresh) {
      assert.equal(failures.includes('admission read io failure'), false, 'retired view must not receive late refresh error');
    } else {
      assert.equal(failures.includes('admission read io failure'), true, 'active view should receive refresh error');
    }
  }
});
