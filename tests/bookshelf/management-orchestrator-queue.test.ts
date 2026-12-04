import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { BookGroup, BookshelfManagementData, BookshelfManagementPort } from '../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementIntentStore.ts';
import type { BookshelfManagementMethod, BookshelfManagementMutationState } from '../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementIntentStore.ts';
import type { BookshelfManagementSnapshot } from '../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementOrchestrator.ts';
import type { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const adapter = new Map([
      ['@kit.PerformanceAnalysisKit', 'export const hilog = { warn() {} };'],
      ['../../../app/ReaderRuntimeOwner', 'export class ReaderRuntimeOwner {}'],
      ['../../../app/ReaderCoreGateway', 'export class ReaderCoreGateway {}'],
      ['../../../app/BookRequestScheduler', 'export class BookRequestNotDispatchedError extends Error {}'],
      ['../../../app/BundledBookSourceSupply', 'export function sha256Hex() { throw new Error("Queue test uses its injected port"); }'],
    ]).get(specifier) ?? (specifier.startsWith('@ohos.') ? 'export default {};' : undefined);
    return adapter === undefined ? nextResolve(specifier, context) :
      { url: `data:text/javascript,${encodeURIComponent(adapter)}`, shortCircuit: true };
  },
});
const { BookshelfManagementOrchestrator } = await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementOrchestrator.ts');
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
