import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatMangaTileFailureIdentity,
  isMangaTileFailureCurrent,
  resolveMangaRetryTargetTile,
  resolveVisibleMangaFailedTiles,
} from '../../entry/src/main/ets/features/manga/presentation/MangaControlPolicy.ts';
import { MangaChapterPreparationCoordinator } from '../../entry/src/main/ets/features/manga/application/MangaSession.ts';

test('M4-2 (NEW-A2-M7-1): 800x15000 out-of-order tiles 5/6 only match active strip intersection', () => {
  const input = {
    continuous: true,
    displayedOrdinal: 0,
    firstVisiblePage: 0,
    lastVisiblePage: 0,
    failedTileKeys: ['0:0', '0:5', '0:6'],
    activeTileKeys: ['0:5', '0:6'],
    preferredTile: { page: 0, region: 6 },
    visibleRowKeys: [{ page: 0, region: 5 }, { page: 0, region: 6 }],
    tileErrorOf: (page: number, region: number) => (page === 0 && region === 6 ? 'MANGA_TILE_FAILED' : ''),
  };
  assert.deepEqual(
    resolveVisibleMangaFailedTiles(input),
    [{ page: 0, region: 5 }, { page: 0, region: 6 }],
  );
  assert.deepEqual(
    resolveMangaRetryTargetTile(input),
    { page: 0, region: 5 },
  );
});

test('M4-2 (NEW-A2-M7-1): falls back to visible page range only when no active tile list exists', () => {
  assert.deepEqual(
    resolveVisibleMangaFailedTiles({
      continuous: true,
      displayedOrdinal: 2,
      firstVisiblePage: 2,
      lastVisiblePage: 2,
      failedTileKeys: ['1:0', '2:0', '3:0'],
      activeTileKeys: [],
    }),
    [{ page: 2, region: 0 }],
  );
});

test('M4-2 (NEW-A2-M7-3): failedTileKeys identity binds (generation, uri) so new URI is never shadowed', () => {
  const identities = new Map<string, string>();
  identities.set('0:6', formatMangaTileFailureIdentity(1, 'file:///old-tile-6.png'));

  assert.equal(isMangaTileFailureCurrent(identities, '0:6', 1, 'file:///old-tile-6.png'), true);
  assert.equal(isMangaTileFailureCurrent(identities, '0:6', 1, 'file:///new-tile-6.png'), false);
  assert.equal(isMangaTileFailureCurrent(identities, '0:6', 2, 'file:///old-tile-6.png'), false);
});

test('M4-2 (NEW-A2-M7-3): trim + re-activate serializes cacheJobs with job-level currentness (no overlap)', async () => {
  const events: string[] = [];
  const oldGate = Promise.withResolvers<void>();
  let callIndex = 0;

  const coord = Object.create(MangaChapterPreparationCoordinator.prototype) as MangaChapterPreparationCoordinator;
  const internal = coord as unknown as Record<string, unknown>;
  const entry = {
    chapter: {
      manifest: {
        manifestVersion: 'v1',
        chapter: { sourceId: 'src', bookId: 'book', chapterId: 'ch-e' },
      },
    },
    total: 5,
    optionalPaused: false,
    completed: false,
  };
  internal['cacheJobs'] = new Map();
  internal['history'] = [entry];
  internal['active'] = undefined;
  internal['isInWindow'] = () => true;
  internal['materialize'] = async (
    _chapter: unknown,
    _total: number,
    _intent: string,
    current: () => boolean,
    _modeOf: unknown,
    onComplete: () => void,
  ) => {
    const id = ++callIndex;
    events.push(`start:${id}`);
    if (id === 1) {
      await oldGate.promise;
      events.push(`end:1:current=${current()}`);
      if (current()) onComplete();
      return;
    }
    events.push(`end:2:current=${current()}`);
    if (current()) onComplete();
  };

  const prepareCache = (internal['prepareCache'] as (
    e: unknown,
    c: () => boolean,
    m: () => 'chapter' | 'background',
    onDone: () => void,
  ) => Promise<void>).bind(coord);

  const first = prepareCache(entry, () => true, () => 'background', () => events.push('complete:1'));
  await Promise.resolve();
  // Trim marks the old job cancelled.
  coord.trimOptionalAdjacentPreparation();
  // Re-activate immediately for the same chapter before old job finishes.
  const second = prepareCache(entry, () => true, () => 'chapter', () => events.push('complete:2'));
  await Promise.resolve();
  assert.ok(events.includes('start:2'), 'fresh replacement job must start immediately');
  assert.ok(events.includes('complete:2'), 'replacement job must complete under its own currentness');

  oldGate.resolve();
  await Promise.all([first, second]);
  assert.ok(events.includes('end:1:current=false'), 'old cancelled job must observe current=false and abort');
  assert.equal(events.includes('complete:1'), false, 'old cancelled job must never call onComplete');
});
