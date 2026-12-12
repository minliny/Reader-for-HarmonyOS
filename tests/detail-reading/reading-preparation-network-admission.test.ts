import assert from 'node:assert/strict';
import test from 'node:test';
import { registerStrictHarmonyHooks, STRICT_PERFORMANCE_KIT_STUB } from '../helpers/strict-harmony-hooks.ts';

type Admission = { allowed: boolean; deep: boolean };
type Deferred<T> = { resolve: (value: T) => void };

const network = {
  requests: [] as Array<Deferred<Admission>>,
  listener: undefined as (() => void) | undefined,
};
(globalThis as Record<string, unknown>)['__readingPreparationNetwork'] = network;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/NetworkRoutePolicy': `
      export function registerNetworkMetadataInvalidatedListener(listener) {
        globalThis.__readingPreparationNetwork.listener = listener;
        return () => {
          if (globalThis.__readingPreparationNetwork.listener === listener) {
            globalThis.__readingPreparationNetwork.listener = undefined;
          }
        };
      }
      export function readPreparationNetworkAdmission() {
        const requests = globalThis.__readingPreparationNetwork.requests;
        return new Promise(resolve => requests.push({ resolve }));
      }
    `,
  },
});

const { ReadingEntryPreparation } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingEntryPreparation.ts'
);
hooks.deregister();

function runtime(visibilityChanged: () => void) {
  return {
    supportsCoreCapability: (capability: string): boolean => capability === 'reading.preparation.v1',
    bookAcquisitions: () => ({
      visibilityChanged,
      resumeReadingPreparations: async (): Promise<void> => {},
    }),
    request: async (): Promise<never> => { throw new Error('unexpected Core request'); },
  } as never;
}

test('reading preparation ignores stale network results and publishes only current state', async () => {
  network.requests = [];
  network.listener = undefined;
  let visibility = 0;
  const preparations = new ReadingEntryPreparation(runtime((): void => { visibility += 1; }));
  preparations.setForeground(true, false);
  const first = network.requests.shift() as Deferred<Admission>;
  preparations.setForeground(false, false);
  preparations.setForeground(true, false);
  const second = network.requests.shift() as Deferred<Admission>;

  second.resolve({ allowed: true, deep: true });
  await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
  assert.equal(preparations.deepReadingPrefetchNetworkAllowed(), true);

  first.resolve({ allowed: false, deep: false });
  await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
  assert.equal(preparations.deepReadingPrefetchNetworkAllowed(), true);
  assert.ok(visibility >= 1);
  preparations.close();
  assert.equal(network.listener, undefined);
});

test('closing reading preparation prevents a late network result from publishing', async () => {
  network.requests = [];
  network.listener = undefined;
  let visibility = 0;
  const preparations = new ReadingEntryPreparation(runtime((): void => { visibility += 1; }));
  preparations.setForeground(true, false);
  const pending = network.requests.shift() as Deferred<Admission>;
  const beforeClose = visibility;

  preparations.close();
  pending.resolve({ allowed: true, deep: true });
  await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });

  assert.equal(visibility, beforeClose);
  assert.equal(preparations.deepReadingPrefetchNetworkAllowed(), false);
  assert.equal(network.listener, undefined);
});

test('only progress drain keeps content validity after retirement until close or a book change', () => {
  let retired = false;
  const preparations = new ReadingEntryPreparation(runtime((): void => {}), false, {
    retired: () => retired,
  });
  const removedBook = { sourceId: 'source', bookId: 'removed' };
  const unaffected = preparations.readingProjectionRevision('source', 'retained');
  const affected = preparations.readingProjectionRevision(removedBook.sourceId, removedBook.bookId);
  const ordinary = preparations.captureContentValidity('source', 'retained');
  const removed = preparations.captureContentValidity(removedBook.sourceId, removedBook.bookId, true);
  const retained = preparations.captureContentValidity('source', 'retained', true);
  const mangaImages = preparations.captureMangaImageContentValidity('source', 'retained');
  assert.equal(ordinary(), true);
  assert.equal(removed(), true);
  assert.equal(retained(), true);
  assert.equal(mangaImages(), true);

  retired = true;
  assert.equal(ordinary(), false);
  assert.equal(removed(), true);
  assert.equal(retained(), true);
  assert.equal(mangaImages(), false);

  assert.equal(preparations.observeCoreChange('bookshelf.remove', removedBook, { removed: true }), true);
  assert.ok(preparations.readingProjectionRevision(removedBook.sourceId, removedBook.bookId) > affected);
  assert.equal(preparations.readingProjectionRevision('source', 'retained'), unaffected);
  assert.equal(removed(), false);
  assert.equal(retained(), true);

  preparations.close();
  assert.equal(retained(), false);
});

test('Ability foreground transitions preserve the catalog permission established by the visible route', async () => {
  network.requests = [];
  const resumed = Promise.withResolvers<() => boolean>();
  const preparations = new ReadingEntryPreparation({
    supportsCoreCapability: () => true,
    bookAcquisitions: () => ({
      visibilityChanged: () => {},
      resumeReadingPreparations: async (_allowed: () => boolean, catalogAllowed: () => boolean) => {
        resumed.resolve(catalogAllowed);
      },
    }),
  } as never);
  try {
    preparations.setForeground(true, true);
    preparations.setForeground(false);
    preparations.setForeground(true);
    network.requests.at(-1)?.resolve({ allowed: true, deep: false });
    const allowed = await resumed.promise;
    assert.equal(allowed(), true);
    preparations.setForeground(false);
    assert.equal(allowed(), false);
    preparations.setForeground(false, false);
    preparations.setForeground(true);
    assert.equal(allowed(), false);
  } finally { preparations.close(); }
});
