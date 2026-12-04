import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { BookGroup, BookshelfManagementData, BookshelfManagementPort } from '../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementIntentStore.ts';
import type { BookshelfManagementMutationState } from '../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementIntentStore.ts';
import type { BookshelfManagementSnapshot } from '../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementOrchestrator.ts';
import type { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const adapter = new Map([
      ['@kit.PerformanceAnalysisKit', 'export const hilog = { warn() {} };'],
      ['../../../app/ReaderRuntimeOwner', 'export class ReaderRuntimeOwner {}'],
      ['./BookshelfManagementIntentStore', 'export class BookshelfManagementGateway {}'],
    ]).get(specifier);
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
  evidence?: ReaderWriteEvidence;
  admitted?: () => boolean;
  recover?: () => Promise<BookshelfManagementMutationState>;
  holdWrite?: () => Promise<void>;

  observeWrites(evidence: ReaderWriteEvidence | undefined, admitted?: () => boolean): void {
    this.evidence = evidence;
    this.admitted = admitted;
  }
  mutationSnapshot(): BookshelfManagementMutationState { return NONE; }
  async recoverWrites(): Promise<BookshelfManagementMutationState> { return await this.recover?.() ?? NONE; }
  async load(): Promise<BookshelfManagementData> {
    this.events.push('read');
    return { groups: this.groups.slice(), books: [FIRST, SECOND], records: [], totalReadTime: 0, latestReadAt: 0 };
  }
  async createGroup(name: string, order: number): Promise<BookGroup> {
    this.evidence?.dispatched();
    const group = { groupId: 1, groupName: name, order, show: true, enableRefresh: true };
    this.groups.push(group);
    this.events.push('create:' + name);
    this.evidence?.confirmed();
    return group;
  }
  async updateGroup(group: BookGroup): Promise<BookGroup> { return group; }
  async setGroupShown(group: BookGroup): Promise<BookGroup> { return group; }
  async deleteGroup(): Promise<boolean> {
    this.evidence?.dispatched();
    this.groups.length = 0;
    this.events.push('delete');
    this.evidence?.confirmed();
    return true;
  }
  async assignGroup(book: ShelfBook, group: string): Promise<ShelfBook> {
    assert.equal(this.admitted?.(), true);
    this.evidence?.dispatched();
    this.dispatched.push(book.sourceId);
    await this.holdWrite?.();
    this.evidence?.confirmed();
    return { ...book, group };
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
      owner.saveGroup('group-editor');
    }
  };
  owner.attachPresentation('group-editor', emit, () => true);
  owner.updateGroupName('Novel', 'group-editor');
  owner.saveGroup('group-editor');
  await finished.promise;
  assert.deepEqual(port.events, ['create:Novel', 'read']);
  assert.equal(owner.currentSnapshot().data.groups[0].groupName, 'Novel');
  finished = Promise.withResolvers<void>();
  owner.deleteGroup(1, 'group-editor');
  await finished.promise;
  assert.deepEqual(port.events, ['create:Novel', 'read', 'delete', 'read']);
  assert.deepEqual(owner.currentSnapshot().data.groups, []);
});
