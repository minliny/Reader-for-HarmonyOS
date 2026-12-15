import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { JsonObject } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type {
  BookGroup, BookshelfManagementData, BookshelfManagementMethod, BookshelfManagementMutationState, BookshelfManagementPort,
} from '../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementGateway.ts';
import type { BookshelfManagementSnapshot } from '../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementOrchestrator.ts';
import type { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';
import { STRICT_PERFORMANCE_KIT_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '../../../app/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }',
    '../../../app/ReaderCoreGateway': 'export class ReaderCoreGateway {}',
    '../../../app/BundledBookSourceSupply':
      'export function sha256Hex() { throw new Error("Queue test uses its injected port"); }',
    './LocalBookImportGateway': 'export class LocalBookImportGateway {}',
    '../../../app/BookshelfViewModePreferences': 'export class BookshelfViewModePreferences { static instance = {}; }',
    '../../../app/ReaderThemeHost': 'export class ReaderThemeHost {}',
    '../../source/application/SourceGateway': 'export class SourceGateway {}',
  },
  suffixes: {
    '/ReaderHeaderMetrics': 'export const APP_FLOATING_HEADER_BAR_HEIGHT = 56; export const APP_FLOATING_HEADER_TOP_GAP = 8;',
    '/ReadingEntryLifecycle': 'export class ReadingEntryLifecycle {}',
  },
  loadEts: true,
  stripEtsDecorators: true,
});
const { BookshelfManagementOrchestrator, recoveredShelfGroup } = await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementOrchestrator.ts');
const { BookshelfManagementPresentation } = await import('../../entry/src/main/ets/features/bookshelf/presentation/BookshelfPresentations.ets');
hooks.deregister();

const NONE: BookshelfManagementMutationState = { confirmation: 'undispatched', blocked: false, canContinueOriginal: false, message: '' };

async function waitUntil(predicate: () => boolean, label: string, maxTurns: number = 200): Promise<void> {
  for (let turn = 0; turn < maxTurns; turn += 1) {
    if (predicate()) return;
    await nextTurn();
  }
  assert.fail(`Timed out after ${maxTurns} turns waiting for: ${label}`);
}
const FIRST: ShelfBook = { sourceId: 'reader-fixture-A', bookId: 'book', title: 'Book A', author: '', addedAt: 1 };
const SECOND: ShelfBook = { sourceId: 'reader-fixture-B', bookId: 'book', title: 'Book B', author: '', addedAt: 2 };

class ManagementPort implements BookshelfManagementPort {
  readonly dispatched: string[] = [];
  readonly events: string[] = [];
  readonly groups: BookGroup[] = [];
  recover?: () => Promise<BookshelfManagementMutationState>;
  holdWrite?: () => Promise<void>;

  writesBlocked(): boolean { return false; }
  mutationSnapshot(): BookshelfManagementMutationState { return NONE; }
  async recoverWrites(): Promise<BookshelfManagementMutationState> { return await this.recover?.() ?? NONE; }
  async load(): Promise<BookshelfManagementData> {
    this.events.push('read');
    return { groups: this.groups.slice(), books: [FIRST, SECOND], records: [], totalReadTime: 0, latestReadAt: 0 };
  }
  async write(method: BookshelfManagementMethod, params: JsonObject,
    evidence: ReaderWriteEvidence, admitted: () => boolean): Promise<void> {
    assert.equal(admitted(), true);
    evidence.dispatched();
    if (method === 'book-group.create') {
      const name = params['groupName'] as string;
      this.groups.push({ groupId: 1, groupName: name, order: params['order'] as number, show: true, enableRefresh: true });
      this.events.push('create:' + name);
    } else if (method === 'book-group.delete') {
      this.groups.length = 0;
      this.events.push('delete');
    } else {
      assert.equal(method, 'bookshelf.group.assign');
      this.dispatched.push(params['sourceId'] as string);
      await this.holdWrite?.();
    }
    evidence.confirmed();
  }
}
function build(port: ManagementPort) {
  return new BookshelfManagementOrchestrator(() => {}, () => true, {} as ReaderRuntimeOwner, port, () => true);
}

test('a late original receipt is fenced and a retired batch does not dispatch its remaining selections', async () => {
  const port = new ManagementPort(), owner = build(port);
  const recoverStarted = Promise.withResolvers<void>(), recover = Promise.withResolvers<BookshelfManagementMutationState>();
  const dispatchStarted = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  port.recover = async () => { recoverStarted.resolve(); return await recover.promise; };
  owner.attachPresentation('first', () => {}, () => true);
  owner.open('first');
  await recoverStarted.promise;
  owner.detachPresentation('first');
  const settled = Promise.withResolvers<void>();
  owner.attachPresentation('next', state => { if (!state.busy) settled.resolve(); }, () => true);
  recover.resolve({ confirmation: 'unknown', blocked: true, canContinueOriginal: true, message: 'lost', operationId: 'retired' });
  await settled.promise;
  assert.equal(owner.currentSnapshot().receipt, undefined);
  assert.equal(owner.currentSnapshot().managementMutation, undefined);
  port.holdWrite = async () => { dispatchStarted.resolve(); await release.promise; };
  const batch = owner.assignBooksGroup([FIRST, SECOND], 'Group', 'next');
  await dispatchStarted.promise;
  owner.detachPresentation('next');
  release.resolve();
  await batch;
  assert.deepEqual(port.dispatched, [FIRST.sourceId]);
});

test('a queue reservation suppresses a re-entrant write and a subsequent group deletion reads back in order', async () => {
  const port = new ManagementPort(), owner = build(port);
  let finished = Promise.withResolvers<void>(), reentered = false;
  const emit = (state: BookshelfManagementSnapshot): void => {
    if (!state.busy && state.receipt?.receipt.readback === 'succeeded') finished.resolve();
    if (state.busy && !reentered) {
      reentered = true;
      void owner.saveGroup('Novel', '0', 0, 'group-editor');
    }
  };
  owner.attachPresentation('group-editor', emit, () => true);
  void owner.saveGroup('Novel', '0', 0, 'group-editor');
  await finished.promise;
  assert.deepEqual(port.events, ['create:Novel', 'read']);
  assert.equal(owner.currentSnapshot().data.groups[0].groupName, 'Novel');
  finished = Promise.withResolvers<void>();
  owner.deleteGroup(1, 'group-editor');
  await finished.promise;
  assert.deepEqual(port.events, ['create:Novel', 'read', 'delete', 'read']);
  assert.deepEqual(owner.currentSnapshot().data.groups, []);
});

test('batch grouping preserves the exact composite set and reloads once after its accepted changes', async () => {
  const port = new ManagementPort(), owner = build(port);
  owner.attachPresentation('multi-select', () => {}, () => true);
  const result = await owner.assignBooksGroup([FIRST, FIRST, SECOND], 'Novels', 'multi-select');
  assert.deepEqual(port.dispatched, [FIRST.sourceId, SECOND.sourceId]);
  assert.deepEqual(port.events, ['read']);
  assert.deepEqual(result.batchGroupResults.map(entry => [entry.sourceId, entry.confirmation, entry.readback]), [
    [FIRST.sourceId, 'confirmed', 'succeeded'], [SECOND.sourceId, 'confirmed', 'succeeded'],
  ]);
});

test('the batch leaves the remaining selections undispatched after an unknown original', async () => {
  const port = new ManagementPort(), owner = build(port);
  port.holdWrite = async () => { throw new Error('simulated write transport loss'); };
  owner.attachPresentation('multi-select', () => {}, () => true);
  const result = await owner.assignBooksGroup([FIRST, SECOND], 'Novels', 'multi-select');
  assert.deepEqual(port.dispatched, [FIRST.sourceId]);
  assert.equal(result.receipt?.receipt.confirmation, 'unknown');
  assert.equal(result.mutationBlocked, true);
});

test('group recovery publishes only a newly settled assignment for the exact shelf book', () => {
  const pending: BookshelfManagementMutationState = { ...NONE, operationId: 'group-1', sequence: 1,
    method: 'bookshelf.group.assign', sourceId: FIRST.sourceId, bookId: FIRST.bookId,
    blocked: true, confirmation: 'unknown', group: '待读' };
  const settled: BookshelfManagementMutationState = { ...pending, blocked: false, confirmation: 'confirmed' };
  assert.equal(recoveredShelfGroup(FIRST, pending, settled), '待读');
  assert.equal(recoveredShelfGroup(FIRST, undefined, settled), '待读');
  assert.equal(recoveredShelfGroup(FIRST, settled, settled), undefined);
  assert.equal(recoveredShelfGroup(FIRST, pending, pending), undefined);
  assert.equal(recoveredShelfGroup(FIRST, pending, { ...settled, blocked: true }), undefined);
  assert.equal(recoveredShelfGroup(FIRST, pending, { ...settled, confirmation: 'undispatched' }), undefined);
  assert.equal(recoveredShelfGroup(FIRST, pending, { ...settled, operationId: 'other' }), undefined);
  assert.equal(recoveredShelfGroup(FIRST, pending, { ...settled, method: 'book-group.create' }), undefined);
  assert.equal(recoveredShelfGroup(FIRST, pending, { ...settled, bookId: 'other' }), undefined);
  assert.equal(recoveredShelfGroup(SECOND, pending, settled), undefined);
  assert.equal(recoveredShelfGroup(FIRST, { ...pending, group: '' }, { ...settled, group: '' }), '');
});

for (const continuing of [false, true]) {
  test('recovered group reaches the open book once through ' + (continuing ? 'continueOriginal' : 'reconcile'), async () => {
    const port = new ManagementPort(), owner = build(port);
    const original: BookshelfManagementMutationState = { ...NONE, operationId: 'group-1', sequence: 1,
      method: 'bookshelf.group.assign', sourceId: FIRST.sourceId, bookId: FIRST.bookId, group: '待读',
      blocked: true, canContinueOriginal: true, confirmation: 'unknown' };
    let previous = owner.currentSnapshot().managementMutation;
    const groups: string[] = [];
    let finished = Promise.withResolvers<void>();
    port.recover = async () => original;
    const observe = (snapshot: BookshelfManagementSnapshot): void => {
      const group = recoveredShelfGroup(FIRST, previous, snapshot.managementMutation);
      previous = snapshot.managementMutation;
      if (group !== undefined) groups.push(group);
      if (!snapshot.busy && snapshot.receipt !== undefined) finished.resolve();
    };
    owner.attachPresentation('detail', observe, () => true);
    owner.open('detail');
    await finished.promise;
    assert.deepEqual(groups, []);
    finished = Promise.withResolvers<void>();
    port.recover = async () => ({ ...original, confirmation: 'confirmed', blocked: false, canContinueOriginal: false });
    const generation = owner.currentSnapshot().receipt!.facts.generation;
    if (continuing) owner.continueOriginal(generation, 'detail');
    else owner.reconcile(generation, 'detail');
    await finished.promise;
    assert.deepEqual(groups, ['待读']);
    owner.detachPresentation('detail');
    // Reopening on the same lane replays the receipt, without a new write or recovery.
    previous = owner.currentSnapshot().managementMutation;
    assert.equal(previous?.confirmation, 'confirmed');
    port.recover = async () => NONE;
    owner.attachPresentation('reopened', observe, () => true);
    finished = Promise.withResolvers<void>();
    owner.open('reopened');
    await finished.promise;
    assert.deepEqual(groups, ['待读']);
    assert.deepEqual(port.dispatched, []);
  });
}

test('P1-G: BookshelfManagementPresentation exposes initial group read failure without write receipt and retries on read generation', async () => {
  let failLoad = true;
  let loadCalls = 0;
  let lastIncludeRecords: boolean | undefined;
  const groups: BookGroup[] = [{ groupId: 1, groupName: '玄幻', order: 0, show: true, enableRefresh: true }];
  const port = {
    writesBlocked: () => false,
    mutationSnapshot: () => NONE,
    recoverWrites: async () => NONE,
    async load(includeRecords?: boolean): Promise<BookshelfManagementData> {
      loadCalls += 1;
      lastIncludeRecords = includeRecords;
      if (failLoad) throw new Error('initial group list read failed');
      return { groups, books: [FIRST], records: [], totalReadTime: 0, latestReadAt: 0 };
    },
    write: async () => {},
  };
  const owner = new BookshelfManagementOrchestrator(() => {}, () => true, {} as ReaderRuntimeOwner, port, () => true);
  const presentation = new BookshelfManagementPresentation();
  const identity = 'group-read-retry';
  presentation.open({} as ReaderRuntimeOwner, { management: () => owner } as never, identity, () => true);
  owner.open(identity, false);
  while (owner.currentSnapshot().busy) await new Promise(resolve => setImmediate(resolve));

  assert.equal(loadCalls >= 1, true);
  assert.equal(lastIncludeRecords, false);
  assert.equal(presentation.snapshot.receipt, undefined);
  const failed = presentation.recovery();
  assert.equal(failed.visible, true);
  assert.equal(failed.canRetry, true);
  assert.match(failed.message, /initial group list read failed/);
  assert.equal(presentation.canContinue(), false);

  const callsBeforeRetry = loadCalls;
  failLoad = false;
  presentation.reconcile(identity, failed.generation);
  while (owner.currentSnapshot().busy) await new Promise(resolve => setImmediate(resolve));
  assert.equal(loadCalls, callsBeforeRetry + 1);
  assert.deepEqual(presentation.snapshot.data.groups.map(g => g.groupName), ['玄幻']);
  assert.equal(presentation.recovery().visible, false);
  presentation.retire();
});

test('Audit A 3.1: BookshelfManagementOrchestrator patches local snapshot immediately on Core ACK, blocks duplicate writes on readback failure, and recovers via read-only retry', async () => {
  let failLoad = false;
  let loadCalls = 0;
  let writeCalls = 0;
  let nextId = 10;
  let groups: BookGroup[] = [{ groupId: 1, groupName: '旧分组', order: 0, show: true, enableRefresh: true }];
  let books: ShelfBook[] = [{ ...FIRST, group: '旧分组' }, { ...SECOND }];
  const port: BookshelfManagementPort = {
    writesBlocked: () => false,
    mutationSnapshot: () => NONE,
    recoverWrites: async () => NONE,
    async load(): Promise<BookshelfManagementData> {
      loadCalls += 1;
      if (failLoad) throw new Error('bookshelf readback failed');
      return { groups: groups.map(g => ({ ...g })), books: books.map(b => ({ ...b })), records: [], totalReadTime: 0, latestReadAt: 0 };
    },
    async write(method: BookshelfManagementMethod, params: JsonObject, evidence: ReaderWriteEvidence, admitted: () => boolean): Promise<void> {
      assert.equal(admitted(), true);
      writeCalls += 1;
      evidence.dispatched();
      if (method === 'book-group.create') {
        groups.push({
          groupId: nextId++,
          groupName: params['groupName'] as string,
          order: params['order'] as number,
          enableRefresh: params['enableRefresh'] as boolean,
          show: params['show'] as boolean,
        });
      } else if (method === 'book-group.update') {
        groups = groups.map(g => g.groupId === params['groupId'] ? {
          ...g,
          groupName: (params['groupName'] as string | undefined) ?? g.groupName,
          order: (params['order'] as number | undefined) ?? g.order,
          show: (params['show'] as boolean | undefined) ?? g.show,
          enableRefresh: (params['enableRefresh'] as boolean | undefined) ?? g.enableRefresh,
        } : g);
      } else if (method === 'book-group.delete') {
        groups = groups.filter(g => g.groupId !== params['groupId']);
      } else if (method === 'bookshelf.group.assign') {
        const g = (params['group'] as string) || undefined;
        books = books.map(b => b.sourceId === params['sourceId'] && b.bookId === params['bookId'] ? { ...b, group: g } : b);
      }
      evidence.confirmed();
    },
  };

  const owner = new BookshelfManagementOrchestrator(() => {}, () => true, {} as ReaderRuntimeOwner, port, () => true);
  const id = 'audit-a-3-1';
  owner.attachPresentation(id, () => {}, () => true);
  owner.open(id, false);
  await waitUntil(() => !owner.currentSnapshot().busy, 'initial bookshelf management load');
  assert.equal(loadCalls, 1);

  // 1. Create group when readback fails -> immediately visible in snapshot, mutationBlocked=true blocks duplicate saveGroup.
  failLoad = true;
  const created = await owner.saveGroup('新玄幻', '5', 0, id);
  assert.equal(writeCalls, 1);
  assert.equal(created.receipt?.receipt.confirmation, 'confirmed');
  assert.equal(created.receipt?.receipt.readback, 'failed');
  assert.equal(created.receipt?.receipt.fact, 'confirmedRefreshFailed');
  assert.equal(created.receipt?.facts.canRetry, true);
  assert.equal(created.mutationBlocked, true);
  assert.deepEqual(created.data.groups.map(g => [g.groupName, g.order]), [['旧分组', 0], ['新玄幻', 5]]);

  // Duplicate mutation while readback failed must be blocked (writeCalls stays 1).
  await owner.saveGroup('重复创建', '6', 0, id);
  owner.deleteGroup(1, id);
  owner.toggleGroupShown(1, id);
  await owner.assignBookGroup(FIRST, '新玄幻', id);
  assert.equal(writeCalls, 1);

  // Read-only reconcile recovers canonical groupId without re-writing.
  failLoad = false;
  owner.reconcile(created.receipt!.facts.generation, id);
  await waitUntil(() => !owner.currentSnapshot().busy, 'reconcile after group create readback failure');
  assert.equal(writeCalls, 1);
  assert.equal(owner.currentSnapshot().mutationBlocked, false);
  assert.equal(owner.currentSnapshot().receipt?.receipt.fact, 'confirmedCurrent');
  assert.deepEqual(owner.currentSnapshot().data.groups.map(g => [g.groupId, g.groupName, g.order]), [[1, '旧分组', 0], [10, '新玄幻', 5]]);

  // 2. Rename + reorder + toggle + assign + delete all patch immediately when readback fails.
  failLoad = true;
  const renamed = await owner.saveGroup('改名分组', '-1', 1, id);
  assert.deepEqual(renamed.data.groups.map(g => [g.groupId, g.groupName, g.order]), [[1, '改名分组', -1], [10, '新玄幻', 5]]);
  assert.equal(renamed.mutationBlocked, true);
  failLoad = false;
  owner.reconcile(renamed.receipt!.facts.generation, id);
  await waitUntil(() => !owner.currentSnapshot().busy, 'reconcile after group rename readback failure');

  failLoad = true;
  owner.toggleGroupShown(1, id);
  await waitUntil(() => !owner.currentSnapshot().busy, 'toggleGroupShown with readback failure');
  assert.equal(owner.currentSnapshot().data.groups.find(g => g.groupId === 1)?.show, false);
  assert.equal(owner.currentSnapshot().mutationBlocked, true);
  failLoad = false;
  owner.reconcile(owner.currentSnapshot().receipt!.facts.generation, id);
  await waitUntil(() => !owner.currentSnapshot().busy, 'reconcile after toggleGroupShown');

  failLoad = true;
  const assigned = await owner.assignBooksGroup([FIRST, SECOND], '新玄幻', id);
  assert.equal(assigned.data.books.find(b => b.sourceId === FIRST.sourceId)?.group, '新玄幻');
  assert.equal(assigned.data.books.find(b => b.sourceId === SECOND.sourceId)?.group, '新玄幻');
  assert.equal(assigned.mutationBlocked, true);
  failLoad = false;
  owner.reconcile(assigned.receipt!.facts.generation, id);
  await waitUntil(() => !owner.currentSnapshot().busy, 'reconcile after assignBooksGroup');

  failLoad = true;
  owner.deleteGroup(1, id);
  await waitUntil(() => !owner.currentSnapshot().busy, 'deleteGroup with readback failure');
  assert.deepEqual(owner.currentSnapshot().data.groups.map(g => g.groupId), [10]);
  assert.equal(owner.currentSnapshot().mutationBlocked, true);
  failLoad = false;
  owner.reconcile(owner.currentSnapshot().receipt!.facts.generation, id);
  await waitUntil(() => !owner.currentSnapshot().busy, 'reconcile after deleteGroup');
  assert.equal(owner.currentSnapshot().mutationBlocked, false);
  assert.deepEqual(owner.currentSnapshot().data.groups.map(g => g.groupId), [10]);
});

test('Spec Blocker: multi-book batch sets readbackBlocked immediately after book 1 confirms even if detached mid-batch', async () => {
  let writeCalls = 0;
  let loadCalls = 0;
  const secondWriteEntered = Promise.withResolvers<void>();
  const releaseSecondWrite = Promise.withResolvers<void>();
  const port: BookshelfManagementPort = {
    async load() {
      loadCalls += 1;
      return {
        groups: [{ groupId: 1, groupName: '玄幻', order: 0, enableRefresh: true, show: true }],
        books: [{ ...FIRST }, { ...SECOND }],
        records: [],
        totalReadTime: 0,
        latestReadAt: 0,
      };
    },
    async recoverWrites() { return NONE; },
    mutationSnapshot() { return NONE; },
    writesBlocked() { return false; },
    async write(_method, _params, evidence) {
      writeCalls += 1;
      if (writeCalls === 1) {
        evidence.confirmed();
        return;
      }
      secondWriteEntered.resolve();
      await releaseSecondWrite.promise;
    },
  };

  let attached = true;
  const owner = new BookshelfManagementOrchestrator(() => {}, () => attached, {} as ReaderRuntimeOwner, port, () => true);
  const firstId = 'batch-detach-1';
  owner.attachPresentation(firstId, () => {}, () => attached);
  owner.open(firstId, false);
  await waitUntil(() => !owner.currentSnapshot().busy, 'initial load before batch detach');

  const batchPromise = owner.assignBooksGroup([FIRST, SECOND], '玄幻', firstId);
  await secondWriteEntered.promise;
  // Detach while book 2 write is in flight (book 1 already confirmed!).
  attached = false;
  owner.detachPresentation(firstId);
  releaseSecondWrite.resolve();
  await batchPromise;

  // Immediately upon re-attach before reload runs, readbackBlocked must keep mutationBlocked === true and block new writes!
  attached = true;
  const secondId = 'batch-detach-2';
  owner.attachPresentation(secondId, () => {}, () => attached);
  assert.equal(owner.currentSnapshot().data.books.find(b => b.sourceId === FIRST.sourceId)?.group, '玄幻');
  assert.equal(owner.currentSnapshot().mutationBlocked, true);
  await owner.saveGroup('应被拦截', '1', 0, secondId);
  assert.equal(writeCalls, 2, 'must block new mutations while mid-batch readback is still unverified');
  assert.equal(loadCalls, 1);
});
