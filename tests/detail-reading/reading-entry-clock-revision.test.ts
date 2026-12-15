import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import { READING_COMMON_SPECIFIERS, READING_COMMON_SUFFIXES, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { ReadingPreparationContext } from '../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.app.ability.common': 'export default {};',
  },
  suffixes: {
    '/SourceGateway': READING_COMMON_SUFFIXES['/SourceGateway'],
    '/ReaderRuntimeOwner': READING_COMMON_SUFFIXES['/ReaderRuntimeOwner'],
    '/LocalBookImportGateway': 'export class LocalBookImportGateway {}',
    '/MangaAdmissionGateway': 'export class MangaAdmissionGateway {}',
    '/BookshelfManagementGateway': 'export class BookshelfManagementGateway {} export function isBookshelfRemovalMethod() { return false; }',
    '/ReaderThemeHost': 'export class ReaderThemeHost {}',
    '/BookshelfViewModePreferences': 'export class BookshelfViewModePreferences {}',
    '/ReaderHostRegistry': 'export class ReaderHostRegistry {}',
    '/ReaderTransientFeedback': 'export function registerReaderSourceActionHandler() { return () => {}; }',
    '/NetworkRoutePolicy':
      'export async function readPreparationNetworkAdmission() { return { allowed: true, deep: false }; }\n' +
      'export function registerNetworkMetadataInvalidatedListener() { return () => {}; }',
  },
});

const { ReadingEntryHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
const { ReadingEntryPreparation } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingEntryPreparation.ts');
const { ReaderRuntimeOwner: Owner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner');
hooks.deregister();

function makePreparationContext(revisionRef: { value: string }, diagnostics: string[]): ReadingPreparationContext {
  return {
    isCurrent: () => true,
    foreground: () => true,
    shelfVisible: () => true,
    readingActive: () => false,
    settingsAvailable: () => true,
    revision: () => revisionRef.value,
    diagnostic: (message: string) => { diagnostics.push(message); },
  };
}

test('ReadingEntryHost.preparePersisted accepts unfiltered loadAll() under filtered shelf projectionRevision when library clocks match', async (t) => {
  const revisionRef = { value: 'online-filter/42' };
  const diagnostics: string[] = [];
  const preparedBooks: Array<{ sourceId: string; bookId: string; neighborOffset: number }> = [];
  let bookshelfListCalls = 0;

  let preparation!: InstanceType<typeof ReadingEntryPreparation>;
  const owner = Owner.install({} as never);
  t.after(() => owner.close());
  const runtime = Object.assign(owner, {
    supportsCoreCapability: (cap: string) => cap === 'reading.entry.prepare.v1',
    readingEntryPreparations: () => preparation,
    bookAcquisitions: () => ({
      visibilityChanged: () => {},
      request: async (method: string, params: JsonObject) => {
        if (method === 'bookshelf.list') {
          bookshelfListCalls += 1;
          return {
            protocolVersion: 1,
            requestId: 2,
            type: 'result' as const,
            data: {
              total: 2,
              unfilteredOnlineTotal: 1,
              unfilteredTotal: 2,
              changed: false,
              projectionRevision: 'all-scope/42',
              books: [
                { sourceId: 'local', bookId: 'local-1', title: 'Local', author: 'A', addedAt: 1, sortIndex: 0 },
                { sourceId: 'src-1', bookId: 'remote-1', title: 'Remote', author: 'B', addedAt: 2, sortIndex: 1 },
              ],
            },
          };
        }
        if (method === 'reading.entry.prepare') {
          preparedBooks.push({
            sourceId: String(params['sourceId']),
            bookId: String(params['bookId']),
            neighborOffset: Number(params['neighborOffset']),
          });
          return {
            protocolVersion: 1,
            requestId: 1,
            type: 'result' as const,
            data: {
              sourceId: params['sourceId'],
              bookId: params['bookId'],
              chapterIndex: 0,
              kind: 'ready',
              reason: 'prepared',
            },
          };
        }
        assert.fail(`unexpected coordinator request ${method}`);
      },
    }),
  });

  preparation = new ReadingEntryPreparation(runtime as never);
  const host = new ReadingEntryHost(runtime);
  host.preparePersisted(makePreparationContext(revisionRef, diagnostics));

  const deadline = Date.now() + 3000;
  while (preparedBooks.length < 6 && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }

  assert.deepEqual(diagnostics, []);
  assert.equal(bookshelfListCalls, 1);
  assert.equal(preparedBooks.length, 6);
  assert.deepEqual(
    preparedBooks.filter(entry => entry.neighborOffset === 0).map(entry => entry.bookId),
    ['local-1', 'remote-1'],
  );

  // Switching to another filter with the same library clock (42) must not trigger a duplicate full scan.
  revisionRef.value = 'text-filter/42';
  host.preparePersisted(makePreparationContext(revisionRef, diagnostics));
  await new Promise(resolve => setTimeout(resolve, 320));
  assert.deepEqual(diagnostics, []);
  assert.equal(bookshelfListCalls, 1, 'same library clock across filter change must not re-scan');
  assert.equal(preparedBooks.length, 6);

  preparation.close();
  host.retire();
});

test('ReadingEntryPreparation normalizes persistedCompletedRevision and persistedTargetsRevision by library clock across filter switches', async () => {
  const preparedCalls: Array<{ bookId: string; neighborOffset: number }> = [];
  let loadSeedsCalls = 0;
  let allowSweep = true;

  const runtime = {
    supportsCoreCapability: (cap: string) => cap === 'reading.entry.prepare.v1',
    bookAcquisitions: () => ({
      visibilityChanged: () => {},
      request: async (method: string, params: JsonObject) => {
        if (method === 'reading.entry.prepare') {
          preparedCalls.push({
            bookId: String(params['bookId']),
            neighborOffset: Number(params['neighborOffset']),
          });
          if (preparedCalls.length === 2) {
            // Interrupt sweep during the second target so b1@0 is committed while b2@0 aborts.
            allowSweep = false;
          }
          return {
            protocolVersion: 1,
            requestId: 1,
            type: 'result' as const,
            data: {
              sourceId: params['sourceId'],
              bookId: params['bookId'],
              chapterIndex: 0,
              kind: 'ready',
              reason: 'prepared',
            },
          };
        }
        assert.fail(`unexpected RPC ${method}`);
      },
    }),
  };

  const prep = new ReadingEntryPreparation(runtime as never);
  const seeds = [
    { sourceId: 'src-1', bookId: 'b1' },
    { sourceId: 'src-1', bookId: 'b2' },
  ];
  const loadSeeds = async () => {
    loadSeedsCalls += 1;
    return seeds;
  };

  // First pass runs under filter-a/100, loads seeds once, commits b1@0, then aborts during b2@0.
  await prep.preparePersistedShelf('filter-a/100', loadSeeds, () => allowSweep);
  assert.equal(loadSeedsCalls, 1);
  assert.deepEqual(preparedCalls, [
    { bookId: 'b1', neighborOffset: 0 },
    { bookId: 'b2', neighborOffset: 0 },
  ]);

  // Resume under filter-b/100 (same library clock 100): persistedTargets & persistedSeeds are retained!
  allowSweep = true;
  await prep.preparePersistedShelf('filter-b/100', loadSeeds, () => allowSweep);
  assert.equal(loadSeedsCalls, 1, 'persistedSeeds must be retained across same-clock filter switch');
  assert.equal(
    preparedCalls.filter(call => call.bookId === 'b1' && call.neighborOffset === 0).length,
    1,
    'b1@0 must not be re-prepared after filter switch',
  );
  assert.equal(preparedCalls.length, 7);

  // Switching to filter-c/100 (same clock 100) after completion must be a no-op.
  await prep.preparePersistedShelf('filter-c/100', loadSeeds, () => true);
  assert.equal(loadSeedsCalls, 1);
  assert.equal(preparedCalls.length, 7);

  // Advancing library clock to 101 runs a fresh scan.
  await prep.preparePersistedShelf('filter-c/101', loadSeeds, () => true);
  assert.equal(loadSeedsCalls, 2);
  assert.equal(preparedCalls.length, 13);

  prep.close();
});

test('empty and trailing-slash shelf projectionRevisions are safely ignored without scanning', async () => {
  let loadSeedsCalls = 0;
  let coordinatorCalls = 0;
  let prep!: InstanceType<typeof ReadingEntryPreparation>;
  const runtime = {
    supportsCoreCapability: (cap: string) => cap === 'reading.entry.prepare.v1',
    readingEntryPreparations: () => prep,
    bookAcquisitions: () => ({
      visibilityChanged: () => {},
      request: async () => {
        coordinatorCalls += 1;
        assert.fail('empty or trailing-slash clock must not dispatch RPC');
      },
    }),
  } as unknown as ReaderRuntimeOwner;

  prep = new ReadingEntryPreparation(runtime as never);
  const host = new ReadingEntryHost(runtime);
  const loadSeeds = async () => {
    loadSeedsCalls += 1;
    return [{ sourceId: 'src-1', bookId: 'b1' }];
  };

  for (const invalidRevision of ['', 'filter-a/']) {
    await prep.preparePersistedShelf(invalidRevision, loadSeeds, () => true);
    const diagnostics: string[] = [];
    host.preparePersisted(makePreparationContext({ value: invalidRevision }, diagnostics));
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.deepEqual(diagnostics, []);
  }
  assert.equal(loadSeedsCalls, 0);
  assert.equal(coordinatorCalls, 0);

  prep.close();
  host.retire();
});
