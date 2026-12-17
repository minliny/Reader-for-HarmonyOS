import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import type { LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import type { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }',
  },
});

const { ReadingOfflineHost } = await import('../../entry/src/main/ets/features/reading/application/ReadingOfflineHost.ts');
hooks.deregister();

type UpdateCall = {
  resolve: (entries: LocalReadingTocEntry[]) => void;
  reject: (error: Error) => void;
};

type EmittedOperation = {
  generation: number;
  materialization: string;
  operationFailure?: string;
  confirmation: string;
  readback: string;
};

function fixture() {
  const session: RemoteReadingSession = {
    identity: { sourceId: 's', bookId: 'b' },
    contentKind: 'manga',
    acquisitionMode: 'offline',
    sourceVersion: 'v1',
    catalogVersion: 'cat-1',
    detailUrl: 'https://example.test/book',
    tocUrl: 'https://example.test/toc',
    book: { title: 'Comic', author: 'Author' },
    continuationVariables: [],
    hostRequirements: [],
    entries: [{ index: 0, title: 'Ch 0', url: 'https://example.test/0', variables: [], navigable: true }],
  };
  let entries: LocalReadingTocEntry[] = [{ index: 0, title: 'Ch 0', downloadState: 'cached' }];
  const updates: UpdateCall[] = [];
  const failed: string[] = [];
  const progress: Array<{ finished: boolean; completed: number }> = [];
  const emittedEntries: LocalReadingTocEntry[][] = [];
  const operations: EmittedOperation[] = [];
  let bindingCurrent = true;
  const host = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: {
      updateMangaChapter: async (_session: RemoteReadingSession, _chapterIndex: number,
        _current: () => boolean, evidence?: ReaderWriteEvidence) => {
        evidence?.dispatched();
        evidence?.confirmed();
        return new Promise<LocalReadingTocEntry[]>((resolve, reject): void => {
          updates.push({ resolve, reject });
        });
      },
      loadDirectoryProjection: async () => [{ index: 0, title: 'Ch 0', downloadState: 'missing' }],
    } as never,
    mangaActions: {} as never,
  });
  const binding = {
    session,
    current: () => bindingCurrent,
    currentEntries: () => entries,
    emitEntries: (next: LocalReadingTocEntry[]) => {
      entries = next;
      emittedEntries.push(next);
    },
    emitOperation(op: {
      generation: number;
      materialization: string;
      operationFailure?: string;
      projection: { receipt: { confirmation: string; readback: string } };
    }): void {
      operations.push({
        generation: op.generation,
        materialization: op.materialization,
        operationFailure: op.operationFailure,
        confirmation: op.projection.receipt.confirmation,
        readback: op.projection.receipt.readback,
      });
    },
    onProgress: (next: { finished?: boolean; completedChapters: number }, finished: boolean) => {
      progress.push({ finished, completed: next.completedChapters });
    },
    failed: (error: Error) => { failed.push(error.message); },
  };
  const flush = async (): Promise<void> => {
    await new Promise<void>(resolve => setImmediate(resolve));
  };
  const waitFor = async (condition: () => boolean): Promise<void> => {
    for (let attempt = 0; attempt < 40 && !condition(); attempt += 1) await flush();
    assert.equal(condition(), true, 'expected host state did not settle');
  };
  return { host, binding, updates, failed, progress, emittedEntries, operations, entries: () => entries,
    setBindingCurrent: (value: boolean): void => { bindingCurrent = value; }, flush, waitFor };
}

test('WB01 reading: a superseded manga update failure does not report a failure into the newer update', async () => {
  const run = fixture();
  await run.host.operateManga('updateChapter', 0, run.binding as never);
  assert.equal(run.updates.length, 1);
  const second = run.host.operateManga('updateChapter', 0, run.binding as never);
  run.updates[0].reject(new Error('first update failed'));
  await run.waitFor(() => run.updates.length === 2);
  run.updates[1].resolve([{ index: 0, title: 'Ch 0', downloadState: 'completed' }]);
  await second;
  await run.waitFor(() => !run.host.busy());
  assert.deepEqual(run.failed, []);
  assert.equal(run.progress.length, 1);
  assert.equal(run.progress[0].finished, true);
  assert.equal(run.entries()[0].downloadState, 'completed');
  assert.equal(run.operations.some(op => op.materialization === 'retired'), false);
  assert.equal(run.operations.some(op => op.operationFailure === 'first update failed'), false);
  assert.equal(run.operations.some(op => op.generation === 1 && op.materialization !== 'running'), false);
  assert.equal(run.operations.some(op => op.generation === 2 && op.materialization === 'succeeded'), true);
});

test('WB01 reading: a superseded manga update success cannot publish stale entries or completion', async () => {
  const run = fixture();
  await run.host.operateManga('updateChapter', 0, run.binding as never);
  assert.equal(run.updates.length, 1);
  const second = run.host.operateManga('updateChapter', 0, run.binding as never);
  run.updates[0].resolve([{ index: 0, title: 'Ch 0', downloadState: 'cached' }]);
  await run.waitFor(() => run.updates.length === 2);
  run.updates[1].reject(new Error('second update failed'));
  await second;
  await run.waitFor(() => !run.host.busy());
  assert.deepEqual(run.failed, ['second update failed']);
  assert.equal(run.progress.length, 0);
  assert.equal(run.emittedEntries.some(rows => rows.some(row => row.downloadState === 'cached')), false);
  assert.equal(run.entries()[0].downloadState, 'missing');
  assert.equal(run.operations.some(op => op.materialization === 'retired'), false);
  assert.equal(run.operations.some(op => op.generation === 1 && op.materialization !== 'running'), false);
  const failures = run.operations.filter(op => op.operationFailure !== undefined).map(op => op.operationFailure);
  assert.ok(failures.length > 0);
  assert.equal(failures.every(value => value === 'second update failed'), true);
  assert.equal(run.operations.some(op => op.generation === 2 && op.materialization === 'failed'), true);
});

test('WB01 reading: a superseded update that cannot start a replacement keeps the retired receipt on the host without publishing it', async () => {
  const run = fixture();
  await run.host.operateManga('updateChapter', 0, run.binding as never);
  assert.equal(run.updates.length, 1);
  const second = run.host.operateManga('updateChapter', 0, run.binding as never);
  run.setBindingCurrent(false);
  run.updates[0].resolve([{ index: 0, title: 'Ch 0', downloadState: 'cached' }]);
  await second;
  await run.waitFor(() => !run.host.busy());
  const retired = run.host.snapshot();
  assert.ok(retired !== undefined);
  assert.equal(retired.materialization, 'retired');
  assert.equal(retired.projection.receipt.confirmation, 'confirmed');
  assert.equal(retired.projection.receipt.readback, 'idle');
  assert.equal(retired.operationFailure, undefined);
  assert.equal(run.updates.length, 1);
  assert.equal(run.operations.some(op => op.materialization === 'retired'), false);
  assert.equal(run.operations.some(op => op.generation === 1 && op.materialization !== 'running'), false);
});

type HostUpdate = {
  session: RemoteReadingSession;
  chapterIndex: number;
  resolve: (entries: LocalReadingTocEntry[]) => void;
  reject: (error: Error) => void;
};

type HostBindingName = 'A' | 'A2' | 'B';

type EmittedHostOperation = {
  binding: HostBindingName;
  generation: number;
  materialization: string;
  operationFailure?: string;
  materializationFailure?: string;
  confirmation: string;
  readback: string;
  fact: string;
  canRetry: boolean;
};

function hostSession(bookId: string, title: string): RemoteReadingSession {
  return {
    identity: { sourceId: 's', bookId },
    contentKind: 'manga',
    acquisitionMode: 'offline',
    sourceVersion: 'v1',
    catalogVersion: 'cat-1',
    detailUrl: 'https://example.test/book',
    tocUrl: 'https://example.test/toc',
    book: { title, author: 'Author' },
    continuationVariables: [],
    hostRequirements: [],
    entries: [{ index: 0, title: 'Ch 0', url: 'https://example.test/0', variables: [], navigable: true }],
  };
}

function multiFixture() {
  const sessionA = hostSession('b', 'Comic A');
  const sessionA2 = hostSession('b', 'Comic A');
  const sessionB = hostSession('b2', 'Comic B');
  let entriesA: LocalReadingTocEntry[] = [{ index: 0, title: 'Ch 0', downloadState: 'cached' }];
  let entriesA2: LocalReadingTocEntry[] = [{ index: 0, title: 'Ch 0', downloadState: 'cached' }];
  let entriesB: LocalReadingTocEntry[] = [{ index: 0, title: 'Ch 0', downloadState: 'cached' }];
  let currentA = true, currentA2 = false, currentB = false;
  const updates: HostUpdate[] = [];
  const failed: Record<HostBindingName, string[]> = { A: [], A2: [], B: [] };
  const progress: Record<HostBindingName, Array<{ finished: boolean; completed: number }>> = { A: [], A2: [], B: [] };
  const emitted: Record<HostBindingName, LocalReadingTocEntry[][]> = { A: [], A2: [], B: [] };
  const operations: EmittedHostOperation[] = [];
  const projections: Record<HostBindingName, LocalReadingTocEntry[]> = {
    A: [{ index: 0, title: 'Ch 0', downloadState: 'completed' }],
    A2: [{ index: 0, title: 'Ch 0', downloadState: 'completed' }],
    B: [{ index: 0, title: 'Ch 0', downloadState: 'completed' }],
  };
  const host = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: {
      updateMangaChapter: async (session: RemoteReadingSession, chapterIndex: number,
        _current: () => boolean, evidence?: ReaderWriteEvidence) => {
        evidence?.dispatched();
        evidence?.confirmed();
        return new Promise<LocalReadingTocEntry[]>((resolve, reject): void => {
          updates.push({ session, chapterIndex, resolve, reject });
        });
      },
      loadDirectoryProjection: async (session: RemoteReadingSession) =>
        session === sessionB ? projections.B : (session === sessionA2 ? projections.A2 : projections.A),
      pendingClearOperation: async () => undefined,
    } as never,
    mangaActions: {} as never,
  });
  const makeBinding = (name: HostBindingName, session: RemoteReadingSession,
    current: () => boolean, getEntries: () => LocalReadingTocEntry[], setEntries: (rows: LocalReadingTocEntry[]) => void) => ({
    session,
    current,
    currentEntries: getEntries,
    emitEntries: (next: LocalReadingTocEntry[]): void => { setEntries(next); emitted[name].push(next); },
    emitOperation: (op: {
      generation: number;
      materialization: string;
      operationFailure?: string;
      materializationFailure?: string;
      projection: { receipt: { confirmation: string; readback: string; fact: string }; facts: { canRetry: boolean } };
    }): void => {
      operations.push({
        binding: name,
        generation: op.generation,
        materialization: op.materialization,
        operationFailure: op.operationFailure,
        materializationFailure: op.materializationFailure,
        confirmation: op.projection.receipt.confirmation,
        readback: op.projection.receipt.readback,
        fact: op.projection.receipt.fact,
        canRetry: op.projection.facts.canRetry,
      });
    },
    onProgress: (next: { finished?: boolean; completedChapters: number }, finished: boolean): void => {
      progress[name].push({ finished, completed: next.completedChapters });
    },
    failed: (error: Error): void => { failed[name].push(error.message); },
  });
  const bindingA = makeBinding('A', sessionA, () => currentA, () => entriesA, rows => { entriesA = rows; });
  const bindingA2 = makeBinding('A2', sessionA2, () => currentA2, () => entriesA2, rows => { entriesA2 = rows; });
  const bindingB = makeBinding('B', sessionB, () => currentB, () => entriesB, rows => { entriesB = rows; });
  const flush = async (): Promise<void> => { await new Promise<void>(resolve => setImmediate(resolve)); };
  const waitFor = async (condition: () => boolean): Promise<void> => {
    for (let attempt = 0; attempt < 60 && !condition(); attempt += 1) await flush();
    assert.equal(condition(), true, 'expected host state did not settle');
  };
  return {
    host, sessionA, sessionA2, sessionB, bindingA, bindingA2, bindingB, updates, failed, progress, emitted, operations,
    entriesA: () => entriesA, entriesA2: () => entriesA2, entriesB: () => entriesB,
    setCurrent: (name: HostBindingName, value: boolean): void => {
      if (name === 'A') currentA = value;
      else if (name === 'A2') currentA2 = value;
      else currentB = value;
    },
    setProjection: (name: HostBindingName, rows: LocalReadingTocEntry[]): void => { projections[name] = rows; },
    flush, waitFor,
  };
}

test('WB07 supersede: switching to another book retires the old update and publishes only the new book update', async () => {
  const run = multiFixture();
  const first = run.host.operateManga('updateChapter', 0, run.bindingA as never);
  await run.waitFor(() => run.updates.length === 1);
  run.setCurrent('A', false);
  run.setCurrent('B', true);
  const second = run.host.operateManga('updateChapter', 0, run.bindingB as never);
  run.updates[0].reject(new Error('old book update failed'));
  await first;
  await run.waitFor(() => run.updates.length === 2);
  assert.deepEqual(run.updates[1].session, run.sessionB);
  assert.deepEqual(run.failed.A, []);
  assert.deepEqual(run.failed.B, []);
  assert.equal(run.progress.A.length, 0);
  assert.equal(run.progress.B.length, 0);
  assert.equal(run.host.snapshot()?.generation, 2);
  assert.equal(run.host.snapshot()?.materialization, 'running');
  assert.equal(run.operations.some(op => op.binding === 'B' && op.materialization === 'retired'), false);
  assert.equal(run.operations.some(op => op.operationFailure === 'old book update failed'), false);
  run.updates[1].resolve([{ index: 0, title: 'Ch 0', downloadState: 'completed' }]);
  await second;
  await run.waitFor(() => !run.host.busy());
  assert.deepEqual(run.failed.B, []);
  assert.equal(run.progress.B.length, 1);
  assert.equal(run.progress.B[0].finished, true);
  assert.equal(run.entriesB()[0].downloadState, 'completed');
  const snapshot = run.host.snapshot();
  assert.equal(snapshot?.generation, 2);
  assert.equal(snapshot?.materialization, 'succeeded');
  assert.equal(snapshot?.operationFailure, undefined);
  assert.equal(snapshot?.projection.receipt.fact, 'confirmedCurrent');
  assert.equal(run.operations.some(op => op.binding === 'A' && op.materialization === 'retired'), false);
});

test('WB07 supersede: closing and reopening the page retires the old update without stale entries or completion', async () => {
  const run = multiFixture();
  const first = run.host.operateManga('updateChapter', 0, run.bindingA as never);
  await run.waitFor(() => run.updates.length === 1);
  run.setCurrent('A', false);
  run.setCurrent('A2', true);
  const reopened = run.host.operateManga('updateChapter', 0, run.bindingA2 as never);
  run.updates[0].resolve([{ index: 0, title: 'Ch 0', downloadState: 'cached' }]);
  await first;
  await run.waitFor(() => run.updates.length === 2);
  assert.deepEqual(run.updates[1].session, run.sessionA2);
  assert.equal(run.emitted.A2.some(rows => rows.some(row => row.downloadState === 'cached')), false);
  assert.equal(run.progress.A2.length, 0);
  assert.equal(run.operations.some(op => op.binding === 'A2' && op.materialization === 'retired'), false);
  run.updates[1].resolve([{ index: 0, title: 'Ch 0', downloadState: 'completed' }]);
  await reopened;
  await run.waitFor(() => !run.host.busy());
  assert.equal(run.progress.A2.length, 1);
  assert.equal(run.progress.A2[0].finished, true);
  assert.equal(run.entriesA2()[0].downloadState, 'completed');
  assert.deepEqual(run.failed.A2, []);
  assert.equal(run.host.snapshot()?.generation, 2);
  assert.equal(run.host.snapshot()?.materialization, 'succeeded');
});

test('WB07 supersede: re-entering the same book keeps old failure facts out of the successor progress, hint, retry and readback', async () => {
  const run = multiFixture();
  const first = run.host.operateManga('updateChapter', 0, run.bindingA as never);
  await run.waitFor(() => run.updates.length === 1);
  run.setCurrent('A', false);
  run.setCurrent('A2', true);
  const reentered = run.host.operateManga('updateChapter', 0, run.bindingA2 as never);
  run.updates[0].reject(new Error('old update failed'));
  await first;
  await run.waitFor(() => run.updates.length === 2);
  assert.equal(run.host.snapshot()?.generation, 2);
  assert.equal(run.host.snapshot()?.materialization, 'running');
  assert.equal(run.host.snapshot()?.operationFailure, undefined);
  assert.equal(run.host.snapshot()?.materializationFailure, undefined);
  assert.equal(run.operations.some(op => op.operationFailure === 'old update failed'), false);
  run.updates[1].resolve([{ index: 0, title: 'Ch 0', downloadState: 'completed' }]);
  await reentered;
  await run.waitFor(() => !run.host.busy());
  const snapshot = run.host.snapshot();
  assert.equal(snapshot?.generation, 2);
  assert.equal(snapshot?.materialization, 'succeeded');
  assert.equal(snapshot?.operationFailure, undefined);
  assert.equal(snapshot?.materializationFailure, undefined);
  assert.equal(snapshot?.projection.receipt.confirmation, 'confirmed');
  assert.equal(snapshot?.projection.receipt.readback, 'succeeded');
  assert.equal(snapshot?.projection.receipt.fact, 'confirmedCurrent');
  assert.equal(snapshot?.projection.facts.canRetry, false);
  assert.deepEqual(run.failed.A2, []);
  assert.equal(run.progress.A2.length, 1);
  assert.equal(run.operations.some(op => op.binding === 'A2' && op.materializationFailure === 'old update failed'), false);
});

test('WB07 supersede: a retired confirmed update keeps its original receipt and recovers readback on re-entry', async () => {
  const run = multiFixture();
  const first = run.host.operateManga('updateChapter', 0, run.bindingA as never);
  await run.waitFor(() => run.updates.length === 1);
  const second = run.host.operateManga('updateChapter', 0, run.bindingA as never);
  run.setCurrent('A', false);
  run.updates[0].resolve([{ index: 0, title: 'Ch 0', downloadState: 'cached' }]);
  await first;
  await second;
  await run.waitFor(() => !run.host.busy());
  assert.equal(run.updates.length, 1);
  const retired = run.host.snapshot();
  assert.ok(retired !== undefined);
  assert.equal(retired.generation, 1);
  assert.equal(retired.materialization, 'retired');
  assert.equal(retired.projection.receipt.confirmation, 'confirmed');
  assert.equal(retired.projection.receipt.readback, 'idle');
  assert.equal(retired.operationFailure, undefined);
  assert.equal(run.operations.some(op => op.materialization === 'retired'), false);
  run.setProjection('A', [{ index: 0, title: 'Ch 0', downloadState: 'completed' }]);
  run.setCurrent('A', true);
  await run.host.load(run.bindingA as never);
  const recovered = run.host.snapshot();
  assert.equal(recovered?.generation, 1);
  assert.equal(recovered?.materialization, 'retired');
  assert.equal(recovered?.projection.receipt.confirmation, 'confirmed');
  assert.equal(recovered?.projection.receipt.readback, 'succeeded');
  assert.equal(recovered?.projection.receipt.fact, 'confirmedCurrent');
  assert.equal(recovered?.projection.facts.canRetry, false);
  assert.equal(run.entriesA()[0].downloadState, 'completed');
  assert.equal(run.updates.length, 1, 'recovery reads the original receipt without replaying the update');
});
