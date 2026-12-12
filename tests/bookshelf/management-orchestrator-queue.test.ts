import assert from 'node:assert/strict';
import { test } from 'node:test';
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
    '../../../app/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}',
    '../../../app/ReaderCoreGateway': 'export class ReaderCoreGateway {}',
    '../../../app/BundledBookSourceSupply':
      'export function sha256Hex() { throw new Error("Queue test uses its injected port"); }',
  },
});
const { BookshelfManagementOrchestrator, recoveredShelfGroup } = await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementOrchestrator.ts');
hooks.deregister();

const NONE: BookshelfManagementMutationState = { confirmation: 'undispatched', blocked: false, canContinueOriginal: false, message: '' };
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
