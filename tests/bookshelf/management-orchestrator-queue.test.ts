import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { projectOperationFacts } from '../../entry/src/main/ets/app/ReaderOperationFacts.ts';
import { projectPersistedReceipt } from '../../entry/src/main/ets/app/ReaderPersistedReceiptProjection.ts';
import { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';

const sourceRoot = new URL('../../entry/src/main/ets/', import.meta.url);
const stripped = (relPath: string): string => {
  const raw = readFileSync(new URL(relPath, sourceRoot), 'utf8');
  return stripTypeScriptTypes(
    raw.replace(/^import[^;]*;\s*/gm, '').replace(/^export\s+\{[\s\S]*?\}\s+from[^;]*;\s*/gm, ''),
  ).replace(/^export /gm, '');
};

function loadOrchestrator(gatewayStub: Record<string, unknown>, runtimeCurrent: () => boolean = () => true) {
  class StubRuntimeOwner {
    static isCurrent() { return runtimeCurrent(); }
    static current() { return new StubRuntimeOwner(); }
  }
  class StubBookshelfManagementGateway {
    constructor() {
      return gatewayStub;
    }
  }
  const hilog = { info() {}, warn() {}, error() {}, debug() {} };
  return new Function(
    'hilog',
    'ReaderRuntimeOwner',
    'ReaderWriteEvidence',
    'projectOperationFacts',
    'projectPersistedReceipt',
    'BookshelfManagementGateway',
    stripped('features/bookshelf/application/BookshelfManagementOrchestrator.ets') +
      '; return { BookshelfManagementOrchestrator };',
  )(
    hilog,
    StubRuntimeOwner,
    ReaderWriteEvidence,
    projectOperationFacts,
    projectPersistedReceipt,
    StubBookshelfManagementGateway,
  ) as {
    BookshelfManagementOrchestrator: new (
      emit: (snap: Record<string, unknown>) => void,
      isCurrent: () => boolean,
      owner?: unknown,
    ) => {
      attachPresentation(identity: string, emit: (snap: Record<string, unknown>) => void, current: () => boolean): boolean;
      detachPresentation(identity: string): void;
      open(identity?: string): void;
      assignBookGroup(book: Record<string, unknown>, group: string, identity: string): Promise<Record<string, unknown>>;
      assignBooksGroup(books: Array<Record<string, unknown>>, group: string, identity: string): Promise<Record<string, unknown>>;
      currentSnapshot(): Record<string, unknown>;
    };
  };
}

test('stale session recoverWrites and assignBooksGroup never overwrite new session receipt or dispatch remaining batch', async () => {
  const recoverGate = Promise.withResolvers<Record<string, unknown>>();
  let recoverCalls = 0;
  let assignCalls = 0;
  const assignGate1 = Promise.withResolvers<void>();

  const gateway = {
    mutationSnapshot: () => ({ confirmation: 'idle', blocked: false, canContinueOriginal: false, message: '' }),
    observeWrites() {},
    async recoverWrites() {
      recoverCalls += 1;
      if (recoverCalls === 1) return await recoverGate.promise;
      return { confirmation: 'confirmed', blocked: false, canContinueOriginal: false, message: '' };
    },
    async load() {
      return { groups: [], books: [], records: [], totalReadTime: 0, latestReadAt: 0 };
    },
    async assignGroup() {
      assignCalls += 1;
      if (assignCalls === 1) await assignGate1.promise;
      return {};
    },
  };

  const { BookshelfManagementOrchestrator } = loadOrchestrator(gateway);
  const snapshots: Array<Record<string, unknown>> = [];
  const orch = new BookshelfManagementOrchestrator((s) => snapshots.push(s), () => true);
  assert.equal(orch.attachPresentation('id-1', (s) => snapshots.push(s), () => true), true);

  // Start open() in session 1 while recoverWrites is pending.
  orch.open('id-1');
  await new Promise((r) => setTimeout(r, 10));

  // Switch presentation (session bumps!) before session 1's recoverWrites settles.
  orch.detachPresentation('id-1');
  assert.equal(orch.attachPresentation('id-2', (s) => snapshots.push(s), () => true), true);

  // Stale session 1 recoverWrites resolves with an unknown/pending operationId!
  recoverGate.resolve({
    confirmation: 'unknown',
    blocked: true,
    canContinueOriginal: true,
    message: 'stale unknown write',
    operationId: 'stale-op-1',
    method: 'book-group.create',
  });
  await new Promise((r) => setTimeout(r, 20));

  // Session 2 MUST NOT have received session 1's stale receipt or managementMutation!
  const snapAfterStale = orch.currentSnapshot();
  assert.equal(snapAfterStale['receipt'], undefined);
  assert.equal(snapAfterStale['managementMutation'], undefined);

  // Batch assignBooksGroup: if presentation detaches after book 1, remaining books MUST NOT be dispatched.
  const books = [
    { sourceId: 's1', bookId: 'b1', title: 'Book 1', contentKind: 'text', addedAt: 1 },
    { sourceId: 's1', bookId: 'b2', title: 'Book 2', contentKind: 'text', addedAt: 2 },
  ];
  const batchPromise = orch.assignBooksGroup(books, '玄幻', 'id-2');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(assignCalls, 1);
  orch.detachPresentation('id-2');
  assignGate1.resolve();
  await batchPromise;
  assert.equal(assignCalls, 1, 'remaining books in retired session must not be dispatched');
});

test('open() does not leave busy stuck true when presentation detaches synchronously during publish', async () => {
  const gateway = {
    mutationSnapshot: () => ({ confirmation: 'idle', blocked: false, canContinueOriginal: false, message: '' }),
    observeWrites() {},
    async recoverWrites() {
      return { confirmation: 'confirmed', blocked: false, canContinueOriginal: false, message: '' };
    },
    async load() {
      return { groups: [], books: [], records: [], totalReadTime: 0, latestReadAt: 0 };
    },
  };
  const { BookshelfManagementOrchestrator } = loadOrchestrator(gateway);
  let orch: InstanceType<typeof BookshelfManagementOrchestrator>;
  let detachOnBusy = false;
  orch = new BookshelfManagementOrchestrator(() => {}, () => true);
  orch.attachPresentation('id-1', (snap) => {
    if (detachOnBusy && snap['busy'] === true) {
      detachOnBusy = false;
      orch.detachPresentation('id-1');
    }
  }, () => true);
  detachOnBusy = true;
  orch.open('id-1');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(orch.currentSnapshot()['busy'], false);
});

test('writeReservations counter keeps busy=true until all queued writes settle', async () => {
  const gate1 = Promise.withResolvers<void>();
  const gate2 = Promise.withResolvers<void>();
  let callIdx = 0;
  const gateway = {
    mutationSnapshot: () => ({ confirmation: 'idle', blocked: false, canContinueOriginal: false, message: '' }),
    observeWrites() {},
    async recoverWrites() {
      return { confirmation: 'confirmed', blocked: false, canContinueOriginal: false, message: '' };
    },
    async load() {
      return { groups: [], books: [], records: [], totalReadTime: 0, latestReadAt: 0 };
    },
    async assignGroup() {
      callIdx += 1;
      if (callIdx === 1) await gate1.promise;
      else await gate2.promise;
      return {};
    },
  };
  const { BookshelfManagementOrchestrator } = loadOrchestrator(gateway);
  const orch = new BookshelfManagementOrchestrator(() => {}, () => true);
  assert.equal(orch.attachPresentation('id-1', () => {}, () => true), true);

  const book1 = { sourceId: 's1', bookId: 'b1', title: 'B1', contentKind: 'text', addedAt: 1 };
  const book2 = { sourceId: 's1', bookId: 'b2', title: 'B2', contentKind: 'text', addedAt: 2 };
  const enqueueWrite = (orch as unknown as {
    enqueueWrite: (session: number, op: () => Promise<void>) => Promise<void>;
    session: number;
  }).enqueueWrite.bind(orch);
  const session = (orch as unknown as { session: number }).session;
  const p1 = enqueueWrite(session, async () => { await gateway.assignGroup(book1); });
  const p2 = enqueueWrite(session, async () => { await gateway.assignGroup(book2); });

  await new Promise((r) => setTimeout(r, 10));
  assert.equal(orch.currentSnapshot()['busy'], true);
  gate1.resolve();
  await p1;
  // Write 2 is still pending -> busy MUST remain true!
  assert.equal(orch.currentSnapshot()['busy'], true);
  gate2.resolve();
  await p2;
  assert.equal(orch.currentSnapshot()['busy'], false);
});
