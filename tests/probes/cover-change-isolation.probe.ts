import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CoverCandidateView } from '../../entry/src/main/ets/common/reading/CoverChangePolicy.ts';
import type {
  CoverCommitInput,
  CoverCommitReceipt,
} from '../../entry/src/main/ets/features/reading/application/CoverChangeGateway.ts';
import {
  CoverChangeSession,
  type CoverChangeBookIdentity,
  type CoverChangeScenePorts,
  type CoverChangeSnapshot,
} from '../../entry/src/main/ets/features/reading/application/CoverChangeSession.ts';

function makeBook(id: string, title = `Book ${id}`): CoverChangeBookIdentity {
  return { sourceId: 'src-a', bookId: id, title, author: 'Author', contentKind: 'text' };
}

function makeCommitInput(book: CoverChangeBookIdentity, url: string): CoverCommitInput {
  return {
    sourceId: book.sourceId,
    bookId: book.bookId,
    coverUrl: url,
    referer: undefined,
    expectedRevision: 'rev-1',
  } as unknown as CoverCommitInput;
}

function makeReceipt(book: CoverChangeBookIdentity, url: string): CoverCommitReceipt {
  return {
    sourceId: book.sourceId,
    bookId: book.bookId,
    coverUrl: url,
    displayCoverUrl: url,
    revision: 'rev-2',
  } as unknown as CoverCommitReceipt;
}

function makePorts(overrides: Partial<CoverChangeScenePorts> = {}): {
  ports: CoverChangeScenePorts;
  updated: CoverCommitReceipt[];
  released: string[];
  committed: CoverCommitInput[];
} {
  const updated: CoverCommitReceipt[] = [];
  const released: string[] = [];
  const committed: CoverCommitInput[] = [];
  const ports: CoverChangeScenePorts = {
    discover: async () => ({ candidates: [], completedSources: 1, totalSources: 1 } as never),
    commit: async (input: CoverCommitInput) => {
      committed.push(input);
      return makeReceipt(makeBook(input.bookId), input.coverUrl);
    },
    listEnabledSources: async () => [],
    resolveCandidateCover: async (candidate: CoverCandidateView) => ({
      url: `decoded://${candidate.coverUrl}`,
      transferId: `tx:${candidate.coverUrl}`,
    }),
    releaseDecodedCover: (id: string) => { released.push(id); },
    onCoverUpdated: (receipt: CoverCommitReceipt) => { updated.push(receipt); },
    ...overrides,
  };
  return { ports, updated, released, committed };
}

test('[GREEN-CONTROL] cover change: A without switching commits and publishes receipt for A', async () => {
  const bookA = makeBook('A');
  const { ports, updated, committed } = makePorts();
  const snapshots: CoverChangeSnapshot[] = [];
  const session = new CoverChangeSession(bookA, ports, (s) => snapshots.push(s));
  const result = await session.apply(makeCommitInput(bookA, 'https://img.invalid/a.jpg'), 'https://img.invalid/a.jpg');
  assert.equal(result, 'applied');
  assert.equal(committed.length, 1);
  assert.equal(committed[0].bookId, 'A');
  assert.equal(updated.length, 1);
  assert.equal(updated[0].bookId, 'A');
  assert.equal(snapshots.at(-1)?.applyingKey, '');
  session.dispose();
});

test('[RED-PROBE][D2-2.1] cover change: A -> updateBook(B) while A commit is in flight must not publish A receipt onto B view', async () => {
  const bookA = makeBook('A');
  const bookB = makeBook('B');
  const commitGate = Promise.withResolvers<CoverCommitReceipt>();
  const { ports, updated, committed } = makePorts({
    commit: async (input: CoverCommitInput) => {
      committed.push(input);
      return commitGate.promise;
    },
  });
  const session = new CoverChangeSession(bookA, ports, () => {});
  const pending = session.apply(makeCommitInput(bookA, 'https://img.invalid/a.jpg'), 'https://img.invalid/a.jpg');
  session.updateBook(bookB);
  commitGate.resolve(makeReceipt(bookA, 'https://img.invalid/a.jpg'));
  await pending;

  // UI view-publish eligibility must be invalidated once updateBook(B) switches the active book.
  // Note: this asserts UI mis-delivery isolation only; persistent cover result on disk is verified separately.
  assert.equal(committed[0].bookId, 'A', 'commit payload must stay bound to original book A');
  assert.deepEqual(
    updated,
    [],
    'stale book A commit receipt must NOT be published to book B active view after updateBook(B)',
  );
  session.dispose();
});

test('[RED-PROBE][D2-2.1] cover change: A -> B -> A while A commit is in flight must not resurrect stale view eligibility', async () => {
  const bookA = makeBook('A');
  const bookB = makeBook('B');
  const commitGate = Promise.withResolvers<CoverCommitReceipt>();
  const { ports, updated } = makePorts({
    commit: async () => commitGate.promise,
  });
  const session = new CoverChangeSession(bookA, ports, () => {});
  const pending = session.apply(makeCommitInput(bookA, 'https://img.invalid/a.jpg'), 'https://img.invalid/a.jpg');
  session.updateBook(bookB);
  session.updateBook(bookA);
  commitGate.resolve(makeReceipt(bookA, 'https://img.invalid/a.jpg'));
  await pending;

  assert.deepEqual(
    updated,
    [],
    'A -> B -> A must advance session epoch / invalidate the earlier commit view publication',
  );
  session.dispose();
});

test('[GREEN-CONTROL] cover change: closing page (dispose) suppresses stale view update and releases decoded covers', async () => {
  const bookA = makeBook('A');
  const commitGate = Promise.withResolvers<CoverCommitReceipt>();
  const { ports, updated, released } = makePorts({
    commit: async () => commitGate.promise,
  });
  const session = new CoverChangeSession(bookA, ports, () => {});
  session.enqueueCandidate({
    coverUrl: 'https://img.invalid/cand.webp',
    needsDecode: true,
    sourceId: 'src-a',
    sourceName: 'Source A',
  } as unknown as CoverCandidateView);
  await Promise.resolve();
  await Promise.resolve();
  const pending = session.apply(makeCommitInput(bookA, 'https://img.invalid/a.jpg'), 'https://img.invalid/a.jpg');
  session.dispose();
  commitGate.resolve(makeReceipt(bookA, 'https://img.invalid/a.jpg'));
  const status = await pending;
  assert.equal(status, 'busy');
  assert.deepEqual(updated, [], 'disposed session must not call onCoverUpdated');
  assert.ok(released.includes('tx:https://img.invalid/cand.webp'), 'dispose must release decoded cover transfer');
});

test('[RED-PROBE][D2-2.1] cover change: updateBook switching sourceId during manual-key commit must not publish stale receipt onto new view', async () => {
  const bookA = makeBook('A');
  const libBBookA: CoverChangeBookIdentity = { sourceId: 'src-lib-b', bookId: 'A', title: 'Book A (Lib B)', contentKind: 'text' };
  const commitGate = Promise.withResolvers<CoverCommitReceipt>();
  const { ports, updated } = makePorts({
    commit: async () => commitGate.promise,
  });
  const session = new CoverChangeSession(bookA, ports, () => {});
  const pending = session.apply(makeCommitInput(bookA, 'https://img.invalid/manual.jpg'), 'manual-input');
  // Interleaved manual target switch to same bookId in a different source/library.
  session.updateBook(libBBookA);
  commitGate.resolve(makeReceipt(bookA, 'https://img.invalid/manual.jpg'));
  await pending;

  assert.deepEqual(
    updated,
    [],
    'switching source/library identity via updateBook must invalidate stale manual commit view publish',
  );
  session.dispose();
});

test('[RED-PROBE][D2-2.3] cover change: scrolled-out in-flight decode must not free concurrency slot before native promise settles', async () => {
  const bookA = makeBook('A');
  const gates: Array<PromiseWithResolvers<{ url: string; transferId?: string }>> = [];
  let maxConcurrent = 0;
  let active = 0;
  const { ports } = makePorts({
    resolveCandidateCover: async () => {
      active += 1;
      maxConcurrent = Math.max(maxConcurrent, active);
      const gate = Promise.withResolvers<{ url: string; transferId?: string }>();
      gates.push(gate);
      try {
        return await gate.promise;
      } finally {
        active -= 1;
      }
    },
  });
  const session = new CoverChangeSession(bookA, ports, () => {});
  const cands = [0, 1, 2, 3].map((i) => ({
    coverUrl: `https://img.invalid/c${i}.webp`,
    needsDecode: true,
    sourceId: 'src-a',
    sourceName: 'Source A',
  }) as unknown as CoverCandidateView);
  session.setVisibleKeys(cands.slice(0, 3).map((c) => c.coverUrl));
  for (const c of cands.slice(0, 3)) session.enqueueCandidate(c);
  assert.equal(active, 3);
  // Scroll out c0 while its native decode promise is still unsettled, then show c3.
  session.setVisibleKeys(cands.slice(1, 4).map((c) => c.coverUrl));
  session.enqueueCandidate(cands[3]);
  try {
    assert.ok(
      maxConcurrent <= 3,
      `decode slot must stay occupied until native promise settles (maxConcurrent=${maxConcurrent}, expected <= 3)`,
    );
  } finally {
    for (const g of gates) g.resolve({ url: 'decoded://done', transferId: 'tx:done' });
    session.dispose();
  }
});
