import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  COVER_CHANGE_APPLY_SPINNER_DELAY_MS,
  COVER_CHANGE_DECODE_CONCURRENCY_MAX,
  COVER_CHANGE_DEFAULT_SENTINEL_URL,
  exceedsCoverLongPressCancelDrag,
  extractCoverCandidatesFromSearchBooks,
  isDefaultCoverUrl,
  mergeCoverCandidates,
  resolveCoverGridColumns,
  resolveEffectiveCover,
  validateCoverImageUrl,
  type CoverCandidateView,
} from '../../entry/src/main/ets/common/reading/CoverChangePolicy.ts';
import {
  CoverChangeGateway,
  type CoverDiscoverySource,
} from '../../entry/src/main/ets/features/reading/application/CoverChangeGateway.ts';
import {
  CoverChangeSession,
  type CoverChangeScenePorts,
  type CoverChangeSnapshot,
} from '../../entry/src/main/ets/features/reading/application/CoverChangeSession.ts';

function candidate(sourceId: string, url: string, needsDecode = false): CoverCandidateView {
  return {
    sourceId,
    sourceName: `Source ${sourceId}`,
    coverUrl: url,
    bookName: 'Dune',
    author: 'Frank Herbert',
    needsDecode,
  };
}

function discoverySource(sourceId: string, needsDecode = false): CoverDiscoverySource {
  return {
    sourceId,
    sourceName: `Source ${sourceId}`,
    needsDecode,
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('resolveCoverGridColumns matches cover-change.visual.json formula and clamps to [2, 6]', () => {
  assert.equal(resolveCoverGridColumns(350, 1), 3);
  assert.equal(resolveCoverGridColumns(290, 1), 2);
  assert.equal(resolveCoverGridColumns(350, 1.4), 2);
  assert.equal(resolveCoverGridColumns(680, 1), 6);
  assert.equal(resolveCoverGridColumns(1200, 1), 6);
  assert.equal(resolveCoverGridColumns(120, 1), 2);
  assert.equal(resolveCoverGridColumns(350, 0), 3);
});

test('validateCoverImageUrl accepts only http(s) URLs with host and no whitespace', () => {
  assert.equal(validateCoverImageUrl('  https://cdn.test/cover.jpg  '), 'https://cdn.test/cover.jpg');
  assert.equal(validateCoverImageUrl('http://img.test/a.png?v=1'), 'http://img.test/a.png?v=1');
  assert.equal(validateCoverImageUrl('ftp://cdn.test/a.jpg'), undefined);
  assert.equal(validateCoverImageUrl('file:///tmp/a.jpg'), undefined);
  assert.equal(validateCoverImageUrl('https://'), undefined);
  assert.equal(validateCoverImageUrl('https://cdn.test/bad url.jpg'), undefined);
  assert.equal(validateCoverImageUrl('   '), undefined);
});

test('resolveEffectiveCover follows Core precedence and clears sourceId for manual URLs', () => {
  assert.deepEqual(
    resolveEffectiveCover('src-origin', 'https://orig.test/a.jpg', 'https://custom.test/b.jpg', 'src-alt'),
    { effectiveCoverUrl: 'https://custom.test/b.jpg', effectiveCoverSourceId: 'src-alt' },
  );
  assert.deepEqual(
    resolveEffectiveCover('src-origin', 'https://orig.test/a.jpg', 'https://manual.test/c.jpg', undefined),
    { effectiveCoverUrl: 'https://manual.test/c.jpg', effectiveCoverSourceId: undefined },
  );
  assert.deepEqual(
    resolveEffectiveCover('src-origin', 'https://orig.test/a.jpg'),
    { effectiveCoverUrl: 'https://orig.test/a.jpg', effectiveCoverSourceId: 'src-origin' },
  );
  assert.equal(isDefaultCoverUrl(COVER_CHANGE_DEFAULT_SENTINEL_URL), true);
  assert.equal(isDefaultCoverUrl('  READER://DEFAULT-COVER  '), true);
  assert.equal(isDefaultCoverUrl('https://orig.test/a.jpg'), false);
  assert.deepEqual(
    resolveEffectiveCover('src-origin', 'https://orig.test/a.jpg', COVER_CHANGE_DEFAULT_SENTINEL_URL, undefined, 'https://orig.test/a.jpg', 'src-origin'),
    {},
  );
  assert.deepEqual(
    resolveEffectiveCover('src-origin', 'https://orig.test/a.jpg', undefined, undefined, 'https://core.test/d.jpg', 'src-core'),
    { effectiveCoverUrl: 'https://core.test/d.jpg', effectiveCoverSourceId: 'src-core' },
  );
  assert.deepEqual(resolveEffectiveCover('src-origin', undefined), {});
});

test('mergeCoverCandidates deduplicates by URL and exceedsCoverLongPressCancelDrag respects 10vp threshold', () => {
  const merged = mergeCoverCandidates(
    [candidate('a', 'https://img.test/1.jpg')],
    [
      candidate('b', 'https://img.test/1.jpg'),
      candidate('c', '   '),
      candidate('d', 'https://img.test/2.jpg', true),
    ],
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[1].sourceId, 'd');
  assert.equal(merged[1].needsDecode, true);
  assert.equal(exceedsCoverLongPressCancelDrag(6, 8), false);
  assert.equal(exceedsCoverLongPressCancelDrag(6, 8.1), true);
});

test('extractCoverCandidatesFromSearchBooks matches exact title case-insensitively and sorts exact author first', () => {
  const extracted = extractCoverCandidatesFromSearchBooks(
    [
      { title: 'Dune', author: 'Other Author', coverUrl: 'https://img.test/other.jpg' },
      { name: 'dune', author: 'frank herbert', coverUrl: 'https://img.test/exact.jpg' },
      { title: 'Dune Messiah', author: 'Frank Herbert', coverUrl: 'https://img.test/wrong.jpg' },
      { title: 'Dune', author: 'Frank Herbert', coverUrl: '   ' },
      { title: 'Dune', author: 'Frank Herbert', coverUrl: 'https://img.test/exact.jpg' },
    ],
    'src-a',
    'Source A',
    true,
    'Dune',
    'Frank Herbert',
  );
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].coverUrl, 'https://img.test/exact.jpg');
  assert.equal(extracted[0].needsDecode, true);
  assert.equal(extracted[1].coverUrl, 'https://img.test/other.jpg');
});

test('CoverChangeGateway.discover seeds from search-book.related, searches concurrently, and reports offline when all fail', async () => {
  const progressUrls: string[][] = [];
  let inFlightSearch = 0;
  let maxInFlightSearch = 0;
  const gateway = new CoverChangeGateway({
    request: async (method, params) => {
      if (method === 'search-book.related') {
        return {
          type: 'result',
          protocolVersion: 1,
          requestId: 1,
          data: {
            books: [
              { origin: 's1', name: 'Dune', author: 'Frank Herbert', coverUrl: 'https://img.test/cached.jpg' },
            ],
          },
        };
      }
      if (method === 'book.search') {
        inFlightSearch += 1;
        maxInFlightSearch = Math.max(maxInFlightSearch, inFlightSearch);
        await delay(15);
        inFlightSearch -= 1;
        const src = String(params?.['sourceId'] ?? '');
        if (src === 's2') throw new Error('timeout');
        return {
          type: 'result',
          protocolVersion: 1,
          requestId: 2,
          data: {
            books: [{ title: 'Dune', author: 'Frank Herbert', coverUrl: `https://img.test/${src}.jpg` }],
          },
        };
      }
      throw new Error(`unexpected method ${method}`);
    },
  });
  const result = await gateway.discover(
    { sourceId: 'orig', bookId: 'b1', title: 'Dune', author: 'Frank Herbert', contentKind: 'text' },
    [discoverySource('s1'), discoverySource('s2'), discoverySource('s3')],
    (update) => { progressUrls.push(update.candidates.map((item) => item.coverUrl)); },
    () => false,
  );
  assert.ok(maxInFlightSearch >= 2, `expected concurrent book.search, got max=${maxInFlightSearch}`);
  assert.deepEqual(progressUrls[0], ['https://img.test/cached.jpg']);
  assert.equal(result.candidates.length, 3);
  assert.equal(result.totalSources, 3);

  const offlineGateway = new CoverChangeGateway({
    request: async (method) => {
      if (method === 'search-book.related') throw new Error('cache miss');
      throw new Error('NETWORK_ENVIRONMENT offline');
    },
  });
  await assert.rejects(
    () => offlineGateway.discover(
      { sourceId: 'orig', bookId: 'b1', title: 'Dune' },
      [discoverySource('s1'), discoverySource('s2')],
      () => {},
      () => false,
    ),
    /NETWORK_ENVIRONMENT/,
  );

  const emptyTitle = await offlineGateway.discover(
    { sourceId: 'orig', bookId: 'b1', title: '   ' },
    [discoverySource('s1')],
    () => {},
    () => false,
  );
  assert.deepEqual(emptyTitle, { candidates: [], totalSources: 1 });
});

test('CoverChangeSession marks non-decoding ready immediately, caps decoding at 3, releases transfers, and retries single card', async () => {
  let activeResolves = 0;
  let maxActiveResolves = 0;
  const released: string[] = [];
  const resolvers: Array<() => void> = [];
  let failOnceUrl = 'https://img.test/2.jpg';
  let latest: CoverChangeSnapshot | undefined;

  const list = [
    candidate('plain', 'https://img.test/plain.jpg', false),
    candidate('s1', 'https://img.test/1.jpg', true),
    candidate('s2', 'https://img.test/2.jpg', true),
    candidate('s3', 'https://img.test/3.jpg', true),
    candidate('s4', 'https://img.test/4.jpg', true),
  ];

  const ports: CoverChangeScenePorts = {
    listEnabledSources: async () => list.map((item) => discoverySource(item.sourceId, item.needsDecode)),
    discover: async (_query, _sources, onProgress) => {
      onProgress({ candidates: list, completedSources: 2, totalSources: 5 });
      return { candidates: list, totalSources: 5 };
    },
    commit: async () => ({ effectiveCoverUrl: list[0].coverUrl, effectiveCoverSourceId: 'plain' }),
    resolveCandidateCover: (item) => new Promise((resolve, reject) => {
      activeResolves += 1;
      maxActiveResolves = Math.max(maxActiveResolves, activeResolves);
      resolvers.push(() => {
        activeResolves -= 1;
        if (item.coverUrl === failOnceUrl) {
          failOnceUrl = '';
          reject(new Error('decode failed'));
          return;
        }
        resolve({ url: `file://${item.sourceId}.png`, transferId: `tx-${item.sourceId}` });
      });
    }),
    releaseDecodedCover: (id) => { released.push(id); },
    onCoverUpdated: () => {},
  };

  const session = new CoverChangeSession(
    { sourceId: 'orig', bookId: 'b1', title: 'Dune', author: 'Frank Herbert' },
    ports,
    (snap) => { latest = snap; },
  );
  session.start();
  await delay(10);
  // Non-decoding cover becomes ready immediately without touching resolveCandidateCover.
  assert.equal(latest?.cardStates['https://img.test/plain.jpg']?.state, 'ready');
  assert.equal(latest?.cardStates['https://img.test/plain.jpg']?.displayUrl, 'https://img.test/plain.jpg');
  assert.equal(maxActiveResolves, COVER_CHANGE_DECODE_CONCURRENCY_MAX);
  assert.equal(resolvers.length, 3);

  while (resolvers.length > 0) {
    const fn = resolvers.shift()!;
    fn();
    await delay(5);
  }
  await delay(10);
  assert.equal(latest?.phase, 'ready');
  assert.equal(latest?.cardStates['https://img.test/1.jpg']?.state, 'ready');
  assert.equal(latest?.cardStates['https://img.test/2.jpg']?.state, 'failed');
  assert.equal(latest?.cardStates['https://img.test/4.jpg']?.state, 'ready');

  // Retry failed card even after visibleKeys narrows to another card.
  session.setVisibleKeys(['https://img.test/1.jpg']);
  assert.ok(released.includes('tx-s3'));
  assert.ok(released.includes('tx-s4'));
  assert.equal(released.includes('tx-s1'), false);

  session.retryCard(list[2]);
  await delay(5);
  assert.equal(resolvers.length, 1);
  resolvers.shift()!();
  await delay(10);
  assert.equal(latest?.cardStates['https://img.test/2.jpg']?.state, 'ready');

  session.setVisibleKeys(['https://img.test/1.jpg']);
  assert.ok(released.includes('tx-s2'));
  assert.equal(released.includes('tx-s1'), false);

  session.dispose();
  assert.ok(released.includes('tx-s1'));
});

test('CoverChangeSession delays apply spinner, keeps discovery alive on failure, cancels only after commit success, and handles noSources/offline', async () => {
  let cancelled = false;
  let shouldFailCommit = true;
  let updatedUrl: string | undefined;
  let latest: CoverChangeSnapshot | undefined;
  let finishCommit: (() => void) | undefined;

  const ports: CoverChangeScenePorts = {
    listEnabledSources: async () => [discoverySource('s1')],
    discover: (_query, _sources, onProgress, shouldCancel) => new Promise((resolve) => {
      onProgress({ candidates: [candidate('s1', 'https://img.test/ok.jpg')], completedSources: 0, totalSources: 1 });
      const timer = setInterval(() => {
        if (shouldCancel()) {
          cancelled = true;
          clearInterval(timer);
          resolve({ candidates: [], totalSources: 1 });
        }
      }, 5);
    }),
    commit: () => new Promise((resolve, reject) => {
      finishCommit = () => {
        if (shouldFailCommit) {
          reject(new Error('save failed'));
          return;
        }
        resolve({
          customCoverUrl: 'https://img.test/ok.jpg',
          customCoverSourceId: 's1',
          effectiveCoverUrl: 'https://img.test/ok.jpg',
          effectiveCoverSourceId: 's1',
        });
      };
    }),
    resolveCandidateCover: async (item) => ({ url: item.coverUrl }),
    releaseDecodedCover: () => {},
    onCoverUpdated: (receipt) => { updatedUrl = receipt.effectiveCoverUrl; },
  };

  const session = new CoverChangeSession(
    { sourceId: 'orig', bookId: 'b1', title: 'Dune' },
    ports,
    (snap) => { latest = snap; },
  );
  session.start();
  await delay(15);

  // Failed commit MUST keep ongoing discovery running.
  const failPromise = session.apply({
    sourceId: 'orig', bookId: 'b1', customCoverUrl: 'https://img.test/ok.jpg', customCoverSourceId: 's1',
  }, 'https://img.test/ok.jpg');
  assert.equal(latest?.showApplySpinner, false);
  await delay(COVER_CHANGE_APPLY_SPINNER_DELAY_MS + 40);
  assert.equal(latest?.showApplySpinner, true);
  assert.equal(cancelled, false);
  finishCommit!();
  assert.equal(await failPromise, 'failed');
  assert.equal(cancelled, false);
  assert.equal(latest?.phase, 'searching');
  assert.equal(latest?.showApplySpinner, false);

  // Successful commit cancels discovery only after commit resolves.
  shouldFailCommit = false;
  const applyPromise = session.apply({
    sourceId: 'orig', bookId: 'b1', customCoverUrl: 'https://img.test/ok.jpg', customCoverSourceId: 's1',
  }, 'https://img.test/ok.jpg');
  await delay(15);
  assert.equal(cancelled, false);
  finishCommit!();
  assert.equal(await applyPromise, 'applied');
  await delay(15);
  assert.equal(cancelled, true);
  assert.equal(updatedUrl, 'https://img.test/ok.jpg');
  assert.equal(latest?.showApplySpinner, false);
  session.dispose();

  let emptySnap: CoverChangeSnapshot | undefined;
  const noSourceSession = new CoverChangeSession(
    { sourceId: 'orig', bookId: 'b1', title: 'Dune' },
    { ...ports, listEnabledSources: async () => [] },
    (s) => { emptySnap = s; },
  );
  noSourceSession.start();
  await delay(10);
  assert.equal(emptySnap?.phase, 'noSources');
  noSourceSession.dispose();

  let offlineSnap: CoverChangeSnapshot | undefined;
  const offlineSession = new CoverChangeSession(
    { sourceId: 'orig', bookId: 'b1', title: 'Dune' },
    {
      ...ports,
      listEnabledSources: async () => [discoverySource('s1')],
      discover: async () => { throw new Error('NETWORK_ENVIRONMENT offline'); },
    },
    (s) => { offlineSnap = s; },
  );
  offlineSession.start();
  await delay(10);
  assert.equal(offlineSnap?.phase, 'offline');
  offlineSession.dispose();
});
