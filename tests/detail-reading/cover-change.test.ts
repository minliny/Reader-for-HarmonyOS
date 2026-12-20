import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  COVER_CHANGE_APPLY_SPINNER_DELAY_MS,
  COVER_CHANGE_DECODE_CONCURRENCY_MAX,
  exceedsCoverLongPressCancelDrag,
  mergeCoverCandidates,
  resolveCoverGridColumns,
  resolveEffectiveCover,
  validateCoverImageUrl,
  type CoverCandidateView,
} from '../../entry/src/main/ets/common/reading/CoverChangePolicy.ts';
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

test('CoverChangeSession streams candidates, caps concurrent resolves at 3, releases transfers, and retries single card', async () => {
  let activeResolves = 0;
  let maxActiveResolves = 0;
  const released: string[] = [];
  const resolvers: Array<() => void> = [];
  let failOnceUrl = 'https://img.test/2.jpg';
  let latest: CoverChangeSnapshot | undefined;

  const list = [
    candidate('s1', 'https://img.test/1.jpg', true),
    candidate('s2', 'https://img.test/2.jpg', true),
    candidate('s3', 'https://img.test/3.jpg', true),
    candidate('s4', 'https://img.test/4.jpg', true),
  ];

  const ports: CoverChangeScenePorts = {
    listEnabledSourceIds: async () => ['s1', 's2', 's3', 's4'],
    discover: async (_src, _book, _ids, onProgress) => {
      onProgress({ candidates: list, completedSources: 2, totalSources: 4 });
      return { candidates: list, totalSources: 4 };
    },
    commit: async () => ({ effectiveCoverUrl: list[0].coverUrl, effectiveCoverSourceId: 's1' }),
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

  const session = new CoverChangeSession({ sourceId: 'orig', bookId: 'b1' }, ports, (snap) => { latest = snap; });
  session.start();
  await delay(10);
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

  // Retry only the failed card.
  session.retryCard(list[1]);
  await delay(5);
  assert.equal(resolvers.length, 1);
  resolvers.shift()!();
  await delay(10);
  assert.equal(latest?.cardStates['https://img.test/2.jpg']?.state, 'ready');

  // Scrolling card out releases its transfer ID.
  session.setVisibleKeys(['https://img.test/1.jpg']);
  assert.ok(released.includes('tx-s2'));
  assert.ok(released.includes('tx-s3'));
  assert.ok(released.includes('tx-s4'));
  assert.equal(released.includes('tx-s1'), false);

  session.dispose();
  assert.ok(released.includes('tx-s1'));
});

test('CoverChangeSession delays apply spinner until 300ms, cancels discovery on apply, and handles noSources/offline', async () => {
  let cancelled = false;
  let updatedUrl: string | undefined;
  let latest: CoverChangeSnapshot | undefined;
  let finishCommit: (() => void) | undefined;

  const ports: CoverChangeScenePorts = {
    listEnabledSourceIds: async () => ['s1'],
    discover: (_s, _b, _ids, onProgress, shouldCancel) => new Promise((resolve) => {
      onProgress({ candidates: [candidate('s1', 'https://img.test/ok.jpg')], completedSources: 0, totalSources: 1 });
      const timer = setInterval(() => {
        if (shouldCancel()) {
          cancelled = true;
          clearInterval(timer);
          resolve({ candidates: [], totalSources: 1 });
        }
      }, 5);
    }),
    commit: () => new Promise((resolve) => {
      finishCommit = () => resolve({
        customCoverUrl: 'https://img.test/ok.jpg',
        customCoverSourceId: 's1',
        effectiveCoverUrl: 'https://img.test/ok.jpg',
        effectiveCoverSourceId: 's1',
      });
    }),
    resolveCandidateCover: async (item) => ({ url: item.coverUrl }),
    releaseDecodedCover: () => {},
    onCoverUpdated: (receipt) => { updatedUrl = receipt.effectiveCoverUrl; },
  };

  const session = new CoverChangeSession({ sourceId: 'orig', bookId: 'b1' }, ports, (snap) => { latest = snap; });
  session.start();
  await delay(15);
  const applyPromise = session.apply({
    sourceId: 'orig', bookId: 'b1', customCoverUrl: 'https://img.test/ok.jpg', customCoverSourceId: 's1',
  }, 'https://img.test/ok.jpg');
  assert.equal(latest?.showApplySpinner, false);
  await delay(COVER_CHANGE_APPLY_SPINNER_DELAY_MS + 40);
  assert.equal(latest?.showApplySpinner, true);
  assert.equal(cancelled, true);
  finishCommit!();
  assert.equal(await applyPromise, 'applied');
  assert.equal(updatedUrl, 'https://img.test/ok.jpg');
  assert.equal(latest?.showApplySpinner, false);
  session.dispose();

  let emptySnap: CoverChangeSnapshot | undefined;
  const noSourceSession = new CoverChangeSession({ sourceId: 'orig', bookId: 'b1' }, {
    ...ports,
    listEnabledSourceIds: async () => [],
  }, (s) => { emptySnap = s; });
  noSourceSession.start();
  await delay(10);
  assert.equal(emptySnap?.phase, 'noSources');
  noSourceSession.dispose();

  let offlineSnap: CoverChangeSnapshot | undefined;
  const offlineSession = new CoverChangeSession({ sourceId: 'orig', bookId: 'b1' }, {
    ...ports,
    listEnabledSourceIds: async () => ['s1'],
    discover: async () => { throw new Error('NETWORK_ENVIRONMENT offline'); },
  }, (s) => { offlineSnap = s; });
  offlineSession.start();
  await delay(10);
  assert.equal(offlineSnap?.phase, 'offline');
  offlineSession.dispose();
});
