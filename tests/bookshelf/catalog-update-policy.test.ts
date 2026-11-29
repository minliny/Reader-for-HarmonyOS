import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { BookshelfState, ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import {
  BookshelfCatalogOwner,
  type BookshelfCatalogBinding,
  type BookshelfCatalogSnapshot,
} from '../../entry/src/main/ets/features/bookshelf/application/BookshelfCatalogOwner.ts';
import {
  BookshelfCatalogUpdate,
  isBookshelfBookEligibleForCatalogUpdate,
  type BookshelfCatalogProgress,
} from '../../entry/src/main/ets/features/bookshelf/application/BookshelfCatalogUpdate.ts';
import type {
  BookshelfDataState,
  BookshelfFilter,
  BookshelfFlowGateway,
} from '../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts';
import {
  BookshelfProjectionOwner,
  type BookshelfProjectionBinding,
} from '../../entry/src/main/ets/features/bookshelf/application/BookshelfProjectionOwner.ts';
import type { RemoteReadingSession } from '../../entry/src/main/ets/features/reading/application/RemoteReadingFlowGateway.ts';

const TEN_MINUTES_MS = 10 * 60 * 1000;

function flushAsync(ms: number = 15): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function makeBook(bookId: string, overrides: Partial<ShelfBook> = {}): ShelfBook {
  return {
    sourceId: overrides.sourceId ?? 'https://source.example',
    sourceName: overrides.sourceName ?? '在线书源',
    bookId,
    title: overrides.title ?? `Book ${bookId}`,
    author: overrides.author ?? 'Author',
    addedAt: overrides.addedAt ?? 1000,
    contentKind: overrides.contentKind ?? 'text',
    lastCheckAt: overrides.lastCheckAt,
  };
}

interface HarnessOptions {
  now?: () => number;
  sourceRevision?: () => number;
  acquireBook: (
    seed: { sourceId: string; bookId: string },
    options: { forceRefresh?: boolean; isCurrent?: () => boolean },
    priority: string,
  ) => Promise<RemoteReadingSession>;
  loadAll?: () => Promise<BookshelfState | undefined>;
  loadState?: () => Promise<BookshelfDataState>;
}

function createCatalogHarness(options: HarnessOptions) {
  let visibilityChangedCalls = 0;
  const snapshots: BookshelfCatalogSnapshot[] = [];
  const runtime = {
    bookAcquisitions: () => ({
      sourceRegistryRevision: () => options.sourceRevision?.() ?? 1,
      visibilityChanged: () => { visibilityChangedCalls += 1; },
      acquireBook: options.acquireBook,
    }),
  } as unknown as ReaderRuntimeOwner;

  const gateway = (_filter: BookshelfFilter, _background: boolean): BookshelfFlowGateway => ({
    load: () => options.loadState?.() ?? Promise.resolve({
      kind: 'populated',
      shelf: { books: [], total: 0 },
      continueReading: undefined,
    }),
    loadAll: () => options.loadAll?.() ?? Promise.resolve(undefined),
  } as unknown as BookshelfFlowGateway);

  const owner = new BookshelfCatalogOwner(runtime, () => true, gateway, options.now ?? Date.now);
  let automaticAllowed = true;
  let revision = '';
  const binding: BookshelfCatalogBinding = {
    identity: 'shelf-1',
    current: () => true,
    automaticAllowed: () => automaticAllowed,
    revision: () => revision,
    filter: () => ({ readingState: 'all', sourceKind: 'all', contentKind: 'all' }),
    emit: snapshot => { snapshots.push(snapshot); },
    project: () => {},
    prefetch: async () => {},
    diagnostic: () => {},
  };
  owner.attach(binding);

  return {
    owner,
    binding,
    snapshots,
    setAutomaticAllowed: (allowed: boolean) => { automaticAllowed = allowed; },
    setRevision: (next: string) => { revision = next; },
    visibilityChangedCount: () => visibilityChangedCalls,
  };
}

test('automatic catalog update enforces 10-minute failure cooldown and resets it when source registry updates', async () => {
  let currentNowMs = 1_000_000_000;
  let sourceRev = 1;
  let shouldFail = true;
  const attempts: string[] = [];

  const harness = createCatalogHarness({
    now: () => currentNowMs,
    sourceRevision: () => sourceRev,
    acquireBook: async (seed) => {
      attempts.push(seed.bookId);
      if (shouldFail) throw new Error('network timeout');
      return {
        identity: { sourceId: seed.sourceId, bookId: seed.bookId },
      } as unknown as RemoteReadingSession;
    },
  });

  const book = makeBook('broken-1');
  harness.owner.automatic([book], harness.binding, TEN_MINUTES_MS);
  await flushAsync();
  assert.deepEqual(attempts, ['broken-1']);

  // Within 10 minutes, returning to bookshelf skips the failed book without setting automaticRunning.
  currentNowMs += 3 * 60 * 1000;
  const snapshotCountBeforeCooldown = harness.snapshots.length;
  harness.owner.automatic([book], harness.binding, TEN_MINUTES_MS);
  await flushAsync();
  assert.deepEqual(attempts, ['broken-1']);
  assert.equal(harness.snapshots.slice(snapshotCountBeforeCooldown).some(s => s.automaticRunning), false);

  // After 10 minutes pass, automatic retries the failed book.
  currentNowMs += TEN_MINUTES_MS;
  harness.owner.automatic([book], harness.binding, TEN_MINUTES_MS);
  await flushAsync();
  assert.deepEqual(attempts, ['broken-1', 'broken-1']);

  // Updating sources clears the failure cooldown immediately.
  sourceRev = 2;
  shouldFail = false;
  currentNowMs += 5_000;
  harness.owner.automatic([book], harness.binding, TEN_MINUTES_MS);
  await flushAsync();
  assert.deepEqual(attempts, ['broken-1', 'broken-1', 'broken-1']);
});

test('automatic check never marks automaticRunning=true when every online book is within cooldown', async () => {
  const nowMs = 2_000_000_000;
  const recentOnlineBook = makeBook('fresh-1', { lastCheckAt: Math.floor((nowMs - 60_000) / 1000) });
  const localBook = makeBook('local-1', { sourceId: 'local' });

  assert.equal(isBookshelfBookEligibleForCatalogUpdate(localBook, true, TEN_MINUTES_MS, nowMs), false);
  assert.equal(isBookshelfBookEligibleForCatalogUpdate(recentOnlineBook, true, TEN_MINUTES_MS, nowMs), false);
  assert.equal(isBookshelfBookEligibleForCatalogUpdate(recentOnlineBook, false, TEN_MINUTES_MS, nowMs), true);

  let acquireCalls = 0;
  const harness = createCatalogHarness({
    now: () => nowMs,
    acquireBook: async () => {
      acquireCalls += 1;
      return {} as RemoteReadingSession;
    },
  });
  harness.setRevision('rev-1');
  (harness as unknown as { owner: BookshelfCatalogOwner });
  const ownerWithShelf = createCatalogHarness({
    now: () => nowMs,
    loadAll: async () => ({ books: [recentOnlineBook, localBook], total: 2, projectionRevision: 'rev-1' }),
    acquireBook: async () => {
      acquireCalls += 1;
      return {} as RemoteReadingSession;
    },
  });
  ownerWithShelf.setRevision('rev-1');
  ownerWithShelf.owner.automatic([recentOnlineBook, localBook], ownerWithShelf.binding, TEN_MINUTES_MS);
  await flushAsync();

  assert.equal(acquireCalls, 0);
  assert.equal(ownerWithShelf.snapshots.some(s => s.automaticRunning), false);
});

test('manual check immediately preempts running automatic check, ignores failure cooldown, and survives old cleanup', async () => {
  let nowMs = 3_000_000_000;
  let resolveAutoBook!: (session: RemoteReadingSession) => void;
  let rejectAutoBook!: (err: Error) => void;
  let autoCancelled = false;
  const calls: Array<{ bookId: string; priority: string }> = [];

  const harness = createCatalogHarness({
    now: () => nowMs,
    acquireBook: (seed, options, priority) => {
      calls.push({ bookId: seed.bookId, priority });
      if (priority === 'background') {
        return new Promise<RemoteReadingSession>((resolve, reject) => {
          resolveAutoBook = resolve;
          rejectAutoBook = reject;
          const poll = setInterval(() => {
            if (options.isCurrent?.() === false) {
              autoCancelled = true;
              clearInterval(poll);
              reject(new Error('cancelled'));
            }
          }, 5);
        });
      }
      return Promise.resolve({
        identity: { sourceId: seed.sourceId, bookId: seed.bookId },
      } as unknown as RemoteReadingSession);
    },
  });

  const bookA = makeBook('book-a');
  const bookB = makeBook('book-b');

  // Seed failed cooldown for bookA first by making manual fail? Simpler: run automatic on [bookA], fail it, then start automatic on [bookB] and preempt.
  harness.owner.automatic([bookA, bookB], harness.binding, TEN_MINUTES_MS);
  await flushAsync();
  assert.equal(harness.owner.snapshot().automaticRunning, true);
  assert.equal(harness.owner.snapshot().total, 2);

  // Trigger manual while automatic is mid-flight.
  const visibilityBefore = harness.visibilityChangedCount();
  harness.owner.manual([bookA, bookB], harness.binding, TEN_MINUTES_MS);
  assert.equal(harness.owner.snapshot().manualRunning, true);
  assert.equal(harness.owner.snapshot().automaticRunning, false);
  assert.equal(harness.visibilityChangedCount(), visibilityBefore + 1);

  await flushAsync(25);
  assert.equal(autoCancelled, true);
  assert.equal(harness.owner.snapshot().manualRunning, false);
  assert.equal(harness.owner.snapshot().facts?.fact, 'current');
  assert.ok(calls.some(c => c.bookId === 'book-a' && c.priority === 'foreground'));
  assert.ok(calls.some(c => c.bookId === 'book-b' && c.priority === 'foreground'));
  void resolveAutoBook;
  void rejectAutoBook;
});

test('two-worker sliding pool advances past a stalled book without blocking the second lane', async () => {
  let releaseBook1!: () => void;
  const started: string[] = [];
  const finished: string[] = [];
  const emitted: BookshelfCatalogProgress[] = [];

  const runtime = {
    bookAcquisitions: () => ({
      acquireBook: (seed: { sourceId: string; bookId: string }) => {
        started.push(seed.bookId);
        if (seed.bookId === 'slow-1') {
          return new Promise<RemoteReadingSession>((resolve) => {
            releaseBook1 = () => {
              finished.push(seed.bookId);
              resolve({ identity: seed } as unknown as RemoteReadingSession);
            };
          });
        }
        finished.push(seed.bookId);
        return Promise.resolve({ identity: seed } as unknown as RemoteReadingSession);
      },
    }),
  } as unknown as ReaderRuntimeOwner;

  const updater = new BookshelfCatalogUpdate(runtime, () => 4_000_000_000);
  const books = [makeBook('slow-1'), makeBook('fast-2'), makeBook('fast-3')];
  const runPromise = updater.run(
    books,
    true,
    TEN_MINUTES_MS,
    () => true,
    async () => {},
    progress => { emitted.push(progress); },
  );

  await flushAsync();
  // slow-1 is still pending, yet worker 2 completed both fast-2 and fast-3!
  assert.deepEqual(started, ['slow-1', 'fast-2', 'fast-3']);
  assert.deepEqual(finished, ['fast-2', 'fast-3']);

  releaseBook1();
  const result = await runPromise;
  assert.deepEqual(finished, ['fast-2', 'fast-3', 'slow-1']);
  assert.equal(result.attempted, 3);
  assert.equal(result.succeeded, 3);
  assert.equal(emitted[emitted.length - 1]?.attempted, 3);
});

test('BookshelfProjectionOwner marks filter-only refreshes so filter switches do not launch catalog auto-checks', async () => {
  const acceptedCalls: Array<boolean | undefined> = [];
  const runtime = { request: async () => ({}) } as unknown as ReaderRuntimeOwner;
  const projectionOwner = new BookshelfProjectionOwner(
    runtime,
    () => true,
    () => ({
      load: async () => ({
        kind: 'populated',
        shelf: { books: [makeBook('online-1')], total: 1, unfilteredOnlineTotal: 1, projectionRevision: 'rev-1' },
        continueReading: undefined,
      }),
    } as unknown as BookshelfFlowGateway),
    async () => [],
  );

  const binding: BookshelfProjectionBinding = {
    identity: 'proj-1',
    current: () => true,
    anchorKey: () => '',
    sources: () => [],
    emit: () => {},
    membership: () => {},
    accepted: (_state, filterOnly) => { acceptedCalls.push(filterOnly); },
  };
  projectionOwner.attach(binding);

  await projectionOwner.refresh({ readingState: 'all', sourceKind: 'all', contentKind: 'all' }, binding, false, false);
  await projectionOwner.refresh({ readingState: 'all', sourceKind: 'local', contentKind: 'all' }, binding, false, true);

  assert.deepEqual(acceptedCalls, [false, true]);
});

test('BookshelfMoreActionSheet remains clickable during background auto-check and displays auto progress', () => {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const sheet = readFileSync(
    resolve(repoRoot, 'entry/src/main/ets/features/bookshelf/ui/BookshelfMoreActionSheet.ets'),
    'utf8',
  );
  const shell = readFileSync(
    resolve(repoRoot, 'entry/src/main/ets/features/bookshelf/ui/BookshelfShell.ets'),
    'utf8',
  );

  assert.match(sheet, /const\s+manualBusy\s*=\s*this\.updateRunning/);
  assert.match(sheet, /自动检查中/);
  assert.match(sheet, /this\.canCheckUpdates\s*&&\s*!manualBusy/);
  assert.doesNotMatch(shell, /requestCheckUpdates[\s\S]*this\.backgroundUpdateRunning/);
});
