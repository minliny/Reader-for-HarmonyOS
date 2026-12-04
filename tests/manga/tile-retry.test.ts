import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MangaSessionController } from '../../entry/src/main/ets/features/manga/application/MangaSession.ts';
import type { MangaPreparedEntry } from '../../entry/src/main/ets/common/MangaContracts.ts';

test('a native-failed visible tile supports forced retry while a retired tile cannot acquire again', async () => {
  let acquired = 0;
  let failedPreparedAlias: string | undefined;
  let preparedReads = 0;
  const loadSessions: Array<number | undefined> = [];
  const released: string[] = [];
  const ref = 'manga:mp1:' + 'c'.repeat(64);
  // This fixture starts at the prepared Host DTO seam. No Core command is dispatched.
  const entry: MangaPreparedEntry = {
    chapter: {
      chapterIndex: 0, chapterTitle: 'chapter', cached: true, pageStart: 0, totalPages: 1,
      manifest: { chapter: { sourceId: 'source', bookId: 'book', chapterId: 'chapter' },
        sourceRuleVersion: 'source-v1', manifestVersion: 'manifest-v1', decodeRevision: 'identity-v1',
        pages: [{ pageId: 'page', ordinal: 0, resourceRef: ref }] },
      resources: [{ resourceRef: ref, request: { url: 'https://fixture.invalid/page.png' } }],
    },
    progress: { token: { epoch: 1, revision: 0 }, location: null }, targetOrdinal: 0, recoveryRequired: false,
  };
  const controller = new MangaSessionController({
    request: async () => assert.fail('prepared Host rendering does not use a Core RPC'),
    beginMangaDisplaySession: () => 7,
    tryAcquireMangaPreparedImage: () => {
      if (failedPreparedAlias === undefined) return undefined;
      preparedReads++;
      return { pixelMap: undefined, fileUri: failedPreparedAlias, width: 600, height: 600, revision: '1' };
    },
    loadReadingImage: async (_source, _book, _chapter, _version, _image, _base, _network, _current,
      _ref, _position, _rules, _preview, _decode, session) => {
      loadSessions.push(session);
      const revision = `${++acquired}`;
      return { pixelMap: undefined, fileUri: `file:///tile-${revision}.png`, width: 600, height: 600, revision };
    },
    releaseReadingImage: uri => { released.push(uri); },
  });
  const tile = { ordinal: 0, tileIndex: 0 };
  try {
    await controller.openPrepared(entry);
    controller.setNativeViewportTiles([tile]);
    await controller.setTileWindow([]);
    assert.equal(controller.tile(0, 0)?.image?.fileUri, 'file:///tile-1.png');
    await controller.retryTile(0, 0);
    assert.equal(acquired, 1);

    failedPreparedAlias = 'file:///tile-1.png';
    await controller.retryTile(0, 0, true);
    assert.equal(preparedReads, 0);
    assert.equal(acquired, 2);
    assert.deepEqual(loadSessions, [7, undefined]);
    assert.equal(controller.tile(0, 0)?.image?.fileUri, 'file:///tile-2.png');
    assert.deepEqual(released, ['file:///tile-1.png']);

    controller.setNativeViewportTiles([]);
    await controller.setTileWindow([]);
    await controller.retryTile(0, 0, true);
    assert.equal(acquired, 2);
  } finally { await controller.close(); }
});

test('an unpainted adjacent chapter holds its own image and cannot overwrite the current chapter progress', async () => {
  const released: string[] = [];
  const runtime: ConstructorParameters<typeof MangaSessionController>[0] = {
    request: async () => assert.fail('prepared chapters are read-only before a confirmed native paint'),
    loadReadingImage: async (_source, _book, chapter) =>
      ({ pixelMap: undefined, fileUri: `file:///chapter-${chapter}.png`, width: 600, height: 600, revision: 'p1' }),
    releaseReadingImage: uri => released.push(uri),
  };
  const first = new MangaSessionController(runtime);
  const next = new MangaSessionController(runtime);
  const prepared = (index: number): MangaPreparedEntry => {
    const resourceRef = 'manga:mp1:' + String(index + 1).repeat(64);
    return { chapter: { chapterIndex: index, chapterTitle: `Chapter ${index}`, cached: true,
      pageStart: 0, totalPages: 1, manifest: { chapter: { sourceId: 'source', bookId: 'book', chapterId: `chapter-${index}` },
        sourceRuleVersion: 'rules-v1', manifestVersion: `manifest-${index}`, decodeRevision: 'identity-v1',
        pages: [{ pageId: `page-${index}`, ordinal: 0, resourceRef }] },
      resources: [{ resourceRef, request: { url: `https://fixture.invalid/${index}.png` } }] },
      progress: { token: { epoch: 1, revision: 0 }, location: null }, targetOrdinal: 0, recoveryRequired: false };
  };
  try {
    await first.openPrepared(prepared(0));
    await next.openCandidate(prepared(1), 'first', false, () => true);
    assert.equal(first.tile(0, 0)?.image?.fileUri, 'file:///chapter-0.png');
    assert.equal(next.tile(0, 0)?.image?.fileUri, 'file:///chapter-1.png');
    await assert.rejects(next.savePosition(0, 0, 0), /MANGA_POSITION_NOT_VISIBLE/);
    await next.close('candidate');
    assert.deepEqual(released, ['file:///chapter-1.png']);
    assert.equal(first.tile(0, 0)?.image?.fileUri, 'file:///chapter-0.png');
  } finally { await first.close(); await next.close('candidate'); }
});
