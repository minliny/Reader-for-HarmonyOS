import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { JsonObject } from '@reader/core-harmony';
import { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';

const shim = new Map([
  ['@ohos.file.fs', ATOMIC_FILE_FS_STUB],
  ['@ohos.util', createStrictOhosUtilStub({ uuidMode: 'random' })],
  ['../../../app/ReaderRuntimeOwner', `export class ReaderRuntimeOwner {
    static isCurrent(owner) { return owner.__retired !== true; }
  }`],
  ['../../source/application/SourceGateway', 'export class SourceGateway {}'],
  ['../../../app/BookshelfViewModePreferences', 'export class BookshelfViewModePreferences { static instance = {}; }'],
  ['../../../app/ReaderThemeHost', 'export class ReaderThemeHost {}'],
  ['./LocalBookImportGateway', `export class LocalBookImportGateway {
    async selectLocalBookUris(current) { return globalThis.__r5Fb3ImportHooks?.select?.(current) ?? []; }
    async stageSelectedLocalBookBatch(uris, current, _onPrepared) { return globalThis.__r5Fb3ImportHooks?.drop?.(uris, current) ?? []; }
    async selectLocalBookInputs(current) { return globalThis.__r5Fb3ImportHooks?.select?.(current) ?? []; }
    async prepareDroppedBookInputs(uris, current) { return globalThis.__r5Fb3ImportHooks?.drop?.(uris, current) ?? []; }
    async releaseUnusedSelections(selections) { globalThis.__r5Fb3ImportHooks?.release?.(selections); }
    async hasBookOnShelf(bookId) { return (await globalThis.__r5Fb3ImportHooks?.hasBook?.(bookId)) ?? false; }
  }`],
  ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
  ['../../../common/diagnostics/ReaderPublicFixtureScope', 'export function readerHostFilesDirectory(path) { return path; }'],
  ['../../../app/BundledBookSourceSupply', `import { createHash } from 'node:crypto';
    export async function sha256Hex(value) { return createHash('sha256').update(value).digest('hex'); }`],
]);
const hooks = registerStrictHarmonyHooks({ specifiers: shim, loadEts: true, stripEtsDecorators: true,
  suffixes: {
    '/ReaderHeaderMetrics': 'export const APP_FLOATING_HEADER_BAR_HEIGHT = 56; export const APP_FLOATING_HEADER_TOP_GAP = 8;',
  },
});
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
const { BookshelfManagementGateway } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementGateway.ts');
const { BookshelfManagementOrchestrator } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementOrchestrator.ts');
const { BookshelfCatalogOwner, BookshelfFlowGateway, BookshelfOperationOwner } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts');
const { BookshelfHost } = await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfHost.ets');
const { BookshelfManagementPresentation } =
  await import('../../entry/src/main/ets/features/bookshelf/presentation/BookshelfPresentations.ets');
const { flushRegisteredLibraryCaches, ReaderLibraryActivationScope } =
  await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
hooks.deregister();

const APPLY = 'bookshelf.management.mutation.apply';
const QUERY = 'bookshelf.management.mutation.query';
const CREATE = 'book-group.create';
const REMOVAL = 'bookshelf.remove';
const legacyFile = 'reader-bookshelf-management-intent-v1.json';
const filter = { readingState: 'all', sourceKind: 'all' };
const current = () => true;

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return await new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label} after ${ms}ms`)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

async function createRealTestEnv(prefix: string) {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const filesDir = join(root, 'host-files');
  const dataDirectory = join(root, 'core-data');
  try {
    await Promise.all([
      mkdir(filesDir, { recursive: true }),
      mkdir(dataDirectory, { recursive: true }),
    ]);
    const cli = await createRealCoreCliRuntime({
      dataDirectory,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
    });
    return {
      root,
      filesDir,
      dataDirectory,
      cli,
      async close() {
        await cli.close();
        await rm(root, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}

test('one attached shelf opening receives import and in-flight readable admissions after replacing an old observer', async () => {
  const add = Promise.withResolvers<void>();
  let dispatches = 0, staleCallbacks = 0;
  const operation = new BookshelfOperationOwner({
    currentLibraryActivationChecker: () => current,
    bookAcquisitions: () => ({
      async addReadableBook(book: JsonObject) {
        dispatches += 1;
        await add.promise;
        return { data: { ...book, created: true, addedAt: 1 } };
      },
    }),
  } as unknown as ReaderRuntimeOwner);
  const retired: string[] = [], attached: string[] = [];
  const old = operation.observe(1, (snapshot, admissions) => {
    if (snapshot?.importPresentation) retired.push(snapshot.importPresentation.state);
    if (admissions?.length) retired.push(String(admissions[0].adding));
  });
  assert.ok(old);
  assert.ok(operation.presentImport(1, current, current));
  const pending = operation.addReadable({ sourceId: 'remote', bookId: 'book', title: 'Book', author: '' },
    () => operation.isObservedBy(1), () => { staleCallbacks += 1; });
  assert.equal(dispatches, 1);

  const latest = operation.observe(2, (snapshot, admissions) => {
    if (snapshot) attached.push(snapshot.importPresentation?.state ?? 'closed');
    if (admissions?.length) attached.push(admissions[0].adding ? 'adding' : admissions[0].confirmation);
  });
  assert.ok(latest);
  old();
  assert.equal(operation.observe(1, () => assert.fail('a retired opening subscribed again')), undefined);
  operation.closeImport(1);
  assert.equal(operation.current().importPresentation?.state, 'fileSelection');
  operation.closeImport(2);
  add.resolve();
  await pending;

  assert.deepEqual(retired, ['fileSelection', 'true']);
  assert.deepEqual(attached, ['adding', 'closed', 'confirmed']);
  assert.equal(staleCallbacks, 0);
  latest();
});

test('R5-FB3: closeImport refuses dismissal during pickerOpening and importing and route exit never resurrects importing', async () => {
  const pickerGate = Promise.withResolvers<unknown[]>();
  const dropGate = Promise.withResolvers<unknown[]>();
  const hasBookGate = Promise.withResolvers<boolean>();
  const hasBookStarted = Promise.withResolvers<void>();
  let released = 0;
  let hasBookEntered = false;
  (globalThis as Record<string, unknown>).__r5Fb3ImportHooks = {
    select: () => pickerGate.promise,
    drop: () => dropGate.promise,
    hasBook: () => { hasBookEntered = true; hasBookStarted.resolve(); return hasBookGate.promise; },
    release: () => { released += 1; },
  };
  const operation = new BookshelfOperationOwner({
    __retired: false,
    supportsCoreCapability: () => true,
    currentLibraryActivationChecker: () => () => true,
    isLibraryReplacementInProgress: () => false,
    getUIAbilityContext: () => ({ filesDir: '/tmp/r5-fb3-nonexistent' }),
    request: async () => ({ data: { items: [], groups: [], readingStates: [] } }),
  } as unknown as ReaderRuntimeOwner);
  const stateWaiters = new Map<string, Array<() => void>>();
  const detach = operation.observe(1, (snapshot) => {
    const state = snapshot?.importPresentation?.state;
    if (state === undefined) return;
    const waiters = stateWaiters.get(state);
    if (!waiters) return;
    stateWaiters.delete(state);
    for (const wake of waiters) wake();
  });
  const waitForImportState = async (expected: string): Promise<void> => {
    if (operation.current().importPresentation?.state === expected) return;
    await withTimeout(new Promise<void>((resolve) => {
      const list = stateWaiters.get(expected) ?? [];
      list.push(resolve);
      stateWaiters.set(expected, list);
    }), 2000, `importPresentation state=${expected}`);
  };
  assert.ok(detach);
  try {
    // 1. Real pickerOpening state via importFiles()
    assert.ok(operation.presentImport(1, current, current));
    const pickerRun = operation.importFiles(filter, current);
    await waitForImportState('pickerOpening');
    assert.equal(operation.current().importPresentation?.state, 'pickerOpening');
    operation.closeImport(1);
    assert.equal(operation.current().importPresentation?.state, 'pickerOpening',
      'Back/dismiss must not clear pickerOpening session');
    pickerGate.resolve([]);
    await pickerRun;
    assert.equal(operation.current().importPresentation?.state, 'fileSelection');
    assert.equal(operation.current().busy, false);

    // 2. Real importing state + route exit mid-hasBookOnShelf must NOT resurrect 'importing'
    const importRun = operation.importFiles(filter, current, ['file:///fake.epub']);
    await waitForImportState('importing');
    assert.equal(operation.current().importPresentation?.state, 'importing');
    operation.closeImport(1);
    assert.equal(operation.current().importPresentation?.state, 'importing',
      'Back/dismiss must not clear importing session');
    dropGate.resolve([{ state: 'ready', input: { bookId: 'local-race' } }]);
    await withTimeout(hasBookStarted.promise, 2000, 'hasBookOnShelf entry');
    assert.equal(hasBookEntered, true);
    operation.closeImportOnRouteExit(1);
    assert.equal(operation.current().importPresentation, undefined);
    hasBookGate.resolve(false);
    await importRun;
    assert.equal(operation.current().importPresentation, undefined,
      'route exit during hasBookOnShelf must never resurrect a stranded importing modal');
    assert.equal(operation.current().busy, false);
    assert.equal(released, 1, 'unused selections must be released after route exit');

    // 3. Normal fileSelection remains closeable
    assert.ok(operation.presentImport(1, current, current));
    operation.closeImport(1);
    assert.equal(operation.current().importPresentation, undefined);
  } finally {
    delete (globalThis as Record<string, unknown>).__r5Fb3ImportHooks;
    pickerGate.resolve([]);
    dropGate.resolve([]);
    hasBookGate.resolve(false);
    detach();
  }
});

type Cli = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;
function bookshelfRuntime(filesDir: string, cli: Cli, options: {
  activation?: InstanceType<typeof ReaderLibraryActivationScope>;
  request?: Cli['request'];
  releaseAsset?: (bookId: string, originalLibrary?: () => boolean) => Promise<void>;
  libraryReplacementSettled?: () => Promise<void> | undefined;
  trackRemoval?: (task: Promise<unknown>, beforeRetirement?: () => Promise<void>) => void;
} = {}) {
  const activation = options.activation ?? new ReaderLibraryActivationScope();
  const runtime = {
    __retired: false,
    getUIAbilityContext: () => ({ filesDir }),
    currentLibraryActivationChecker: () => activation.current(),
    isLibraryReplacementInProgress: () => !activation.isCurrent(),
    libraryReplacementSettled: options.libraryReplacementSettled,
    supportsCoreCapability: (capability: string) => capability !== 'bookshelf.anchorPage.v1',
    request: options.request ?? cli.request,
    trackLibraryOperation<T>(task: Promise<T>, beforeRetirement?: () => Promise<void>): Promise<T> {
      options.trackRemoval?.(task, beforeRetirement);
      return task;
    },
    releaseLocalBookAsset: options.releaseAsset ?? (async () => assert.fail('unexpected asset cleanup')),
  };
  return { owner: runtime as unknown as ReaderRuntimeOwner, retire: () => { runtime.__retired = true; } };
}

async function groupNames(cli: Cli): Promise<string[]> {
  const groups = (await cli.request('book-group.list', {})).data['groups'] as { groupName: string }[];
  return groups.map(group => group.groupName);
}

test('retiring shelf management freezes its rows and revokes idle writes and pending reads', { timeout: 10_000 }, async context => {
  const env = await createRealTestEnv('reader-shelf-management-exit-');
  const heldRead = Promise.withResolvers<void>(), releaseRead = Promise.withResolvers<void>();
  context.after(async () => {
    releaseRead.resolve();
    await env.close();
  });
  let holdRead = false;
  let applyCount = 0;
  const { owner } = bookshelfRuntime(env.filesDir, env.cli, {
    async request(method, params, options) {
      if (method === APPLY) applyCount += 1;
      const reply = await env.cli.request(method, params, options);
      if (holdRead && method === 'book-group.list') {
        heldRead.resolve();
        await releaseRead.promise;
      }
      return reply;
    },
  });
  const host = new BookshelfHost();
  const presentation = new BookshelfManagementPresentation();
  const first = 'management', second = 'management-reopened';
  presentation.open(owner, host, first, current);
  const lane = presentation.host(first);
  assert.ok(lane);
  while (lane.currentSnapshot().busy) await nextTurn();
  const saved = await lane.saveGroup('Visible group', '0', 0, first);
  assert.equal(saved.receipt?.receipt.confirmation, 'confirmed');
  assert.equal(applyCount, 1);
  const idle = presentation.snapshot;
  assert.equal(idle.busy, false);
  assert.deepEqual(idle.data.groups.map(group => group.groupName), ['Visible group']);

  presentation.retire();
  assert.equal(presentation.host(first), undefined);
  assert.equal(lane.isPresentationCurrent(first), false);
  await lane.saveGroup('Stale group', '0', 0, first);
  assert.equal(applyCount, 1);
  assert.strictEqual(presentation.snapshot, idle);

  presentation.open(owner, host, second, current);
  while (lane.currentSnapshot().busy) await nextTurn();
  await BookshelfManagementGateway.forRuntime(owner).write(CREATE,
    { groupName: 'New group from Core' }, new ReaderWriteEvidence(), current);
  holdRead = true;
  lane.open(second);
  await heldRead.promise;
  const painted = presentation.snapshot;
  assert.equal(painted.busy, true);
  assert.deepEqual(painted.data.groups.map(group => group.groupName), ['Visible group']);
  presentation.retire();
  releaseRead.resolve();
  while (lane.currentSnapshot().busy) await nextTurn();
  assert.deepEqual((await groupNames(env.cli)).sort(), ['New group from Core', 'Visible group']);
  assert.equal(applyCount, 2);
  assert.strictEqual(presentation.snapshot, painted);
});

test('lost reply reconciles through the Core receipt and a reopened presentation can write again', async context => {
  const env = await createRealTestEnv('reader-bookshelf-lost-reply-');
  context.after(() => env.close());
  const attempts: JsonObject[] = [], queries: JsonObject[] = [];
  const { owner } = bookshelfRuntime(env.filesDir, env.cli, {
    async request(method, params, options) {
      if (method === QUERY) queries.push(structuredClone(params));
      if (method === APPLY) attempts.push(structuredClone(params));
      const reply = await env.cli.request(method, params, options);
      if (method === APPLY && attempts.length === 1) throw new Error('RPC_ACK_LOST');
      return reply;
    },
  });
  const gateway = BookshelfManagementGateway.forRuntime(owner);
  const orchestrator = new BookshelfManagementOrchestrator(() => {}, current, owner);
  let idle = Promise.withResolvers<void>();
  orchestrator.attachPresentation('groups', snapshot => { if (!snapshot.busy) idle.resolve(); }, current);
  const lost = await orchestrator.saveGroup('Committed group', '0', 0, 'groups');
  assert.equal(lost.mutationBlocked, true);
  assert.equal(lost.receipt?.receipt.confirmation, 'unknown');
  assert.deepEqual(await groupNames(env.cli), ['Committed group']);
  assert.equal(gateway.mutationSnapshot().operationId, attempts[0]['operationId']);
  assert.equal(gateway.mutationSnapshot().sequence, 1);

  idle = Promise.withResolvers<void>();
  orchestrator.reconcile(lost.receipt!.facts.generation!, 'groups');
  await withTimeout(idle.promise, 3000, 'bookshelf management reconciliation');
  const recovered = orchestrator.currentSnapshot();
  assert.equal(recovered.mutationBlocked, false);
  assert.equal(recovered.receipt?.receipt.confirmation, 'confirmed');
  assert.equal(recovered.receipt?.receipt.readback, 'succeeded');
  assert.deepEqual(queries, [{}, { operationId: attempts[0]['operationId'], expected: attempts[0] }]);
  assert.equal(gateway.mutationSnapshot().operationId, undefined);
  assert.equal(attempts.length, 1);
  idle = Promise.withResolvers<void>();
  orchestrator.open('groups');
  await withTimeout(idle.promise, 3000, 'reopened bookshelf management readback');
  const next = await orchestrator.saveGroup('Next group', '1', 0, 'groups');
  assert.equal(next.mutationBlocked, false);
  assert.equal(next.receipt?.receipt.confirmation, 'confirmed');
  assert.deepEqual(await groupNames(env.cli), ['Committed group', 'Next group']);
  assert.equal(attempts[1]['sequence'], 2);
});

test('group and removal surfaces recover only their own exact receipts', async context => {
  const env = await createRealTestEnv('reader-bookshelf-cross-surface-');
  context.after(() => env.close());
  const target = { sourceId: 'local', bookId: 'cross-surface-book' };
  await env.cli.request('bookshelf.add', { ...target, title: 'Local book', author: '' });
  const applied: JsonObject[] = [], exactQueries: unknown[] = [], cleaned: string[] = [];
  let loseFirstQuery = true;
  const { owner } = bookshelfRuntime(env.filesDir, env.cli, {
    async request(method, params, options) {
      if (method === QUERY && params['operationId'] !== undefined) {
        exactQueries.push(params['operationId']);
        if (loseFirstQuery) { loseFirstQuery = false; throw new Error('RPC_QUERY_UNAVAILABLE'); }
      }
      const response = await env.cli.request(method, params, options);
      if (method === APPLY) {
        applied.push(params);
        if ((params['mutation'] as JsonObject)['method'] !== 'book-group.update') throw new Error('RPC_ACK_LOST');
      }
      return response;
    },
    async releaseAsset(bookId) { cleaned.push(bookId); },
  });
  const gateway = BookshelfManagementGateway.forRuntime(owner);
  const removal = new BookshelfOperationOwner(owner);
  const lostRemoval = await removal.remove([target], false, filter, current);
  assert.equal(lostRemoval?.receipt.receipt.confirmation, 'unknown');
  const removalId = removal.current().removalMutation?.operationId;

  const groups = new BookshelfManagementOrchestrator(() => {}, current, owner);
  let idle = Promise.withResolvers<void>();
  groups.attachPresentation('groups', state => { if (!state.busy) idle.resolve(); }, current);
  idle = Promise.withResolvers<void>();
  groups.open('groups');
  await withTimeout(idle.promise, 3000, 'group list while removal receipt is unresolved');
  assert.equal(groups.currentSnapshot().receipt, undefined);
  assert.equal(groups.currentSnapshot().mutationBlocked, true);
  assert.match(groups.currentSnapshot().managementMutation?.message ?? '', /请返回书架处理/);
  assert.equal(groups.currentSnapshot().managementMutation?.operationId, undefined);
  assert.equal(groups.currentSnapshot().managementMutation?.canContinueOriginal, false);
  assert.deepEqual(exactQueries, [removalId]);
  assert.deepEqual(cleaned, []);
  await groups.saveGroup('Too early', '0', 0, 'groups');
  assert.equal(applied.length, 1);

  await removal.recoverRemoval(filter, current);
  assert.deepEqual(exactQueries, [removalId, removalId]);
  assert.deepEqual(cleaned, [target.bookId]);
  assert.equal(removal.current().receipt?.receipt.confirmation, 'confirmed');
  assert.equal(groups.currentSnapshot().managementMutation, undefined);
  const rejected = new ReaderWriteEvidence();
  await assert.rejects(gateway.write('book-group.update', { groupId: 999 }, rejected, current), /book-group not found/);
  assert.equal(rejected.confirmation(), 'undispatched');
  const lostGroup = await groups.saveGroup('Group ACK lost', '0', 0, 'groups');
  assert.equal(lostGroup.receipt?.receipt.confirmation, 'unknown');
  const groupId = lostGroup.managementMutation?.operationId;
  assert.notEqual(groupId, removalId);

  await removal.recoverRemoval(filter, current);
  assert.deepEqual(exactQueries, [removalId, removalId]);
  assert.equal(removal.current().receipt?.receipt.confirmation, 'confirmed');
  assert.equal(removal.current().removalMutation?.operationId, removalId);
  assert.equal(groups.currentSnapshot().receipt?.receipt.confirmation, 'unknown');

  idle = Promise.withResolvers<void>();
  groups.reconcile(lostGroup.receipt!.facts.generation!, 'groups');
  await withTimeout(idle.promise, 3000, 'group receipt after shelf reopen');
  assert.deepEqual(exactQueries, [removalId, removalId, groupId]);
  assert.equal(groups.currentSnapshot().receipt?.receipt.confirmation, 'confirmed');
  assert.deepEqual(await groupNames(env.cli), ['Group ACK lost']);
  assert.equal(removal.canMutate(), true);
});

test('safe continuation queries first and retries only the matching method and original payload', async context => {
  const env = await createRealTestEnv('reader-bookshelf-same-original-');
  context.after(() => env.close());
  const calls: { method: string; params: JsonObject }[] = [];
  const attempts: JsonObject[] = [];
  const { owner } = bookshelfRuntime(env.filesDir, env.cli, {
    async request(method, params, options) {
      calls.push({ method, params: structuredClone(params) });
      if (method === APPLY) {
        attempts.push(structuredClone(params));
        if (attempts.length === 1) {
          options?.onDispatch?.();
          throw new Error('connection lost before Core received command');
        }
      }
      return env.cli.request(method, params, options);
    },
  });
  const gateway = BookshelfManagementGateway.forRuntime(owner);
  const payload = { groupName: 'Held group' };
  const evidence = new ReaderWriteEvidence();
  await assert.rejects(gateway.write(CREATE, payload, evidence, current), /connection lost/);
  assert.equal(evidence.confirmation(), 'unknown');
  payload.groupName = 'Changed caller object';
  assert.deepEqual(await groupNames(env.cli), []);

  const original = gateway.mutationSnapshot().operationId!;
  const stale = await gateway.recoverWrites(current, { operationId: 'stale/1', method: CREATE });
  assert.equal(stale.operationId, original);
  assert.equal(stale.canContinueOriginal, true);
  await gateway.recoverWrites(current, { operationId: original, method: REMOVAL });
  assert.equal(attempts.length, 1);

  const continued = await gateway.recoverWrites(current, { operationId: original, method: CREATE });
  assert.equal(continued.confirmation, 'confirmed');
  assert.equal(continued.blocked, false);
  assert.deepEqual(attempts, [attempts[0], attempts[0]]);
  assert.deepEqual(calls.slice(-2), [
    { method: QUERY, params: { operationId: original, expected: attempts[0] } },
    { method: APPLY, params: attempts[0] },
  ]);
  assert.deepEqual(await groupNames(env.cli), ['Held group']);
});

test('a rejected restore preserves the pending group identity and payload in the same library', async context => {
  const env = await createRealTestEnv('reader-bookshelf-rejected-restore-');
  context.after(() => env.close());
  const activation = new ReaderLibraryActivationScope();
  const attempts: JsonObject[] = [];
  const { owner } = bookshelfRuntime(env.filesDir, env.cli, {
    activation,
    async request(method, params, options) {
      if (method === APPLY) {
        attempts.push(structuredClone(params));
        if (attempts.length === 1) {
          options?.onDispatch?.();
          throw new Error('RPC_ACK_LOST');
        }
      }
      return env.cli.request(method, params, options);
    },
  });
  const gateway = BookshelfManagementGateway.forRuntime(owner);
  await assert.rejects(gateway.write(CREATE, { groupName: 'Pending original' }, new ReaderWriteEvidence(), current),
    /RPC_ACK_LOST/);
  const operationId = gateway.mutationSnapshot().operationId;
  assert.ok(operationId);
  const continuation = { operationId, method: CREATE } as const;
  const release = activation.holdForRestore();
  assert.ok(release);
  assert.equal(gateway.writesBlocked(), true);
  assert.equal(gateway.mutationSnapshot().operationId, operationId);
  await assert.rejects(gateway.recoverWrites(current, continuation), /已退役/);
  assert.equal(attempts.length, 1);
  release(false);

  const settled = await gateway.recoverWrites(current, continuation);
  assert.equal(settled.confirmation, 'confirmed');
  assert.equal(settled.operationId, operationId);
  assert.equal(gateway.writesBlocked(), false);
  assert.deepEqual(attempts, [attempts[0], attempts[0]]);
  assert.deepEqual(await groupNames(env.cli), ['Pending original']);
});

test('a competing Core head is never mistaken for the missing receipt or approval to replay', async context => {
  const env = await createRealTestEnv('reader-bookshelf-newer-head-');
  context.after(() => env.close());
  let sends = 0;
  const { owner } = bookshelfRuntime(env.filesDir, env.cli, {
    async request(method, params, options) {
      if (method !== APPLY) return env.cli.request(method, params, options);
      sends += 1;
      options?.onDispatch?.();
      throw new Error('connection lost');
    },
  });
  const gateway = BookshelfManagementGateway.forRuntime(owner);
  await assert.rejects(gateway.write(CREATE, { groupName: 'Original' }, new ReaderWriteEvidence(), current), /connection lost/);
  await env.cli.request(APPLY, { operationId: '00000000-0000-4000-8000-000000000002/1', sequence: 1,
    mutation: { method: CREATE, params: { groupName: 'Concurrent' } } });
  const result = await gateway.recoverWrites(current, { operationId: gateway.mutationSnapshot().operationId!, method: CREATE });
  assert.equal(result.confirmation, 'unknown');
  assert.equal(result.blocked, true);
  assert.equal(result.canContinueOriginal, false);
  assert.equal(sends, 1);
  assert.deepEqual(await groupNames(env.cli), ['Concurrent']);
});

test('a fresh runtime ignores a corrupt legacy file and never resends uncommitted Host work', async context => {
  const env = await createRealTestEnv('reader-bookshelf-cold-');
  context.after(() => env.close());
  const oldPath = join(env.filesDir, legacyFile);
  await writeFile(oldPath, '{broken');
  const old = bookshelfRuntime(env.filesDir, env.cli, {
    async request(method, params, options) {
      if (method !== APPLY) return env.cli.request(method, params, options);
      options?.onDispatch?.();
      throw new Error('connection lost');
    },
  });
  const oldGateway = BookshelfManagementGateway.forRuntime(old.owner);
  await assert.rejects(oldGateway.write(CREATE, { groupName: 'Never sent' }, new ReaderWriteEvidence(), current), /connection lost/);
  const previous = oldGateway.mutationSnapshot().operationId!;
  old.retire();
  assert.equal(oldGateway.mutationSnapshot().blocked, false);
  const requests: string[] = [];
  const fresh = bookshelfRuntime(env.filesDir, env.cli, {
    async request(method, params, options) {
      requests.push(method);
      return env.cli.request(method, params, options);
    },
  });
  const gateway = BookshelfManagementGateway.forRuntime(fresh.owner);
  assert.equal((await gateway.recoverWrites(current, { operationId: previous, method: CREATE })).blocked, false);
  assert.deepEqual(requests, []);
  assert.deepEqual(await groupNames(env.cli), []);
  await gateway.write(CREATE, { groupName: 'New confirmation' }, new ReaderWriteEvidence(), current);
  assert.deepEqual(await groupNames(env.cli), ['New confirmation']);
  assert.deepEqual(requests, [QUERY, APPLY]);
  assert.equal(await readFile(oldPath, 'utf8'), '{broken');
});

test('a library switch invalidates both the pending operation and work queued before the switch', async context => {
  const first = await createRealTestEnv('reader-bookshelf-library-a-');
  context.after(() => first.close());
  const second = await createRealTestEnv('reader-bookshelf-library-b-');
  context.after(() => second.close());
  const firstApplied = Promise.withResolvers<void>(), finishFirst = Promise.withResolvers<void>();
  const activation = new ReaderLibraryActivationScope();
  const originals: JsonObject[] = [];
  let activeCli = first.cli;
  const { owner } = bookshelfRuntime(first.filesDir, first.cli, {
    activation,
    async request(method, params, options) {
      const reply = await activeCli.request(method, params, options);
      if (method === APPLY) {
        originals.push(structuredClone(params));
        if (originals.length === 1) { firstApplied.resolve(); await finishFirst.promise; }
      }
      return reply;
    },
  });
  const gateway = BookshelfManagementGateway.forRuntime(owner);
  const inFlight = gateway.write(CREATE, { groupName: 'Old library' }, new ReaderWriteEvidence(), current);
  await withTimeout(firstApplied.promise, 5000, 'the first library commits');
  const original = gateway.mutationSnapshot().operationId!;
  const queued = gateway.write(CREATE, { groupName: 'Old queued confirmation' }, new ReaderWriteEvidence(), current);
  activation.rotate();
  activeCli = second.cli;
  assert.equal(gateway.mutationSnapshot().blocked, false);
  const recovery = gateway.recoverWrites(current, { operationId: original, method: CREATE });
  const firstRejected = assert.rejects(inFlight, /已退役/);
  const queuedRejected = assert.rejects(queued, /已退役/);
  finishFirst.resolve();
  await Promise.all([firstRejected, queuedRejected]);
  assert.equal((await recovery).operationId, undefined);
  assert.deepEqual(await groupNames(first.cli), ['Old library']);
  assert.deepEqual(await groupNames(second.cli), []);
  const evidence = new ReaderWriteEvidence();
  await gateway.write(CREATE, { groupName: 'New library' }, evidence, current);
  assert.equal(evidence.confirmation(), 'confirmed');
  assert.equal(originals[1]['sequence'], 1);
  assert.notEqual(originals[1]['operationId'], original);
  assert.deepEqual(await groupNames(second.cli), ['New library']);
});

test('a retired remove or receipt lookup cannot read back or publish before the old caches are reset', async context => {
  const env = await createRealTestEnv('reader-bookshelf-retired-removal-');
  context.after(() => env.close());

  for (const retireOn of [APPLY, QUERY]) {
    const target = { sourceId: 'local', bookId: 'book-' + retireOn };
    await env.cli.request('bookshelf.add', { ...target, title: 'Local book', author: '' });
    const activation = new ReaderLibraryActivationScope();
    const requests: string[] = [];
    let retired = false, exactQueries = 0;
    const { owner } = bookshelfRuntime(env.filesDir, env.cli, {
      activation,
      async request(method, params, options) {
        requests.push(method);
        const reply = await env.cli.request(method, params, options);
        if (retireOn === QUERY && method === QUERY && params['operationId'] !== undefined && ++exactQueries === 1)
          throw new Error('RPC_QUERY_UNAVAILABLE');
        if (method === retireOn && (method !== QUERY || params['operationId'] !== undefined)) {
          activation.rotate();
          retired = true;
        }
        if (method === APPLY && retireOn === QUERY) throw new Error('RPC_ACK_LOST');
        return reply;
      },
    });
    const operation = new BookshelfOperationOwner(owner);
    let publicationsAfterRetirement = 0;
    const unsubscribe = operation.observe(1, snapshot => {
      if (snapshot !== undefined && retired) publicationsAfterRetirement += 1;
    });
    const result = await operation.remove([target], false, filter, current);
    if (retireOn === APPLY) {
      assert.equal(result, undefined);
      assert.deepEqual(requests, [QUERY, APPLY]);
      assert.equal(operation.current().receipt, undefined);
    } else {
      assert.equal(result?.receipt.receipt.confirmation, 'unknown');
      const callsBeforeRecovery = requests.length;
      await operation.recoverRemoval(filter, current);
      assert.deepEqual(requests.slice(callsBeforeRecovery), [QUERY]);
      assert.equal(operation.current().receipt?.receipt.confirmation, 'unknown');
    }
    assert.equal(retired, true);
    assert.equal(publicationsAfterRetirement, 0);
    assert.equal((await env.cli.request('bookshelf.get', target)).data['book'], null);
    unsubscribe?.();
  }
});

test('a rejected restore leaves the original shelf owner unblocked after a confirmed delete readback', async context => {
  const env = await createRealTestEnv('reader-bookshelf-hold-readback-');
  context.after(() => env.close());
  const target = { sourceId: 'local', bookId: 'book-with-held-readback' };
  await env.cli.request('bookshelf.add', { ...target, title: 'Local book', author: '' });
  const activation = new ReaderLibraryActivationScope();
  const readStarted = Promise.withResolvers<void>(), releaseRead = Promise.withResolvers<void>();
  const restoreFinished = Promise.withResolvers<void>(), publishedIdle = Promise.withResolvers<void>();
  let applies = 0, reads = 0, publishedDuringHold = 0, cleaned = false;
  const { owner } = bookshelfRuntime(env.filesDir, env.cli, {
    activation,
    libraryReplacementSettled: () => activation.isCurrent() ? undefined : restoreFinished.promise,
    async request(method, params, options) {
      const reply = await env.cli.request(method, params, options);
      if (method === APPLY) applies += 1;
      if (method === 'bookshelf.list' && ++reads === 1) {
        readStarted.resolve();
        await releaseRead.promise;
      }
      return reply;
    },
    async releaseAsset() { cleaned = true; },
  });
  const operation = new BookshelfOperationOwner(owner);
  let displayedBusy = false;
  operation.observe(1, snapshot => {
    if (snapshot === undefined) return;
    if (!activation.isCurrent()) publishedDuringHold += 1;
    displayedBusy = snapshot.busy;
    if (!snapshot.busy && snapshot.receipt?.receipt.confirmation === 'confirmed') publishedIdle.resolve();
  });
  const removal = operation.remove([target], false, filter, current);
  await withTimeout(readStarted.promise, 5000, 'post-ACK readback starts');
  assert.equal(cleaned, true);
  const releaseRestore = activation.holdForRestore();
  assert.ok(releaseRestore);
  try {
    releaseRead.resolve();
    assert.equal(await removal, undefined);
    assert.equal(operation.current().busy, false);
    assert.equal(operation.current().receipt?.receipt.confirmation, 'confirmed');
    assert.equal(operation.current().receipt?.receipt.readback, 'failed');
    assert.equal(operation.canMutate(), false);
    assert.equal(publishedDuringHold, 0);
    assert.equal(displayedBusy, true);
  } finally {
    releaseRestore(false);
    restoreFinished.resolve();
  }
  await withTimeout(publishedIdle.promise, 5000, 'mounted shelf receives terminal state after rejected restore');
  assert.equal(displayedBusy, false);
  assert.equal(operation.canMutate(), true);
  const readback = await operation.reconcile(operation.current().generation, filter, current);
  assert.equal(readback?.receipt.confirmation, 'confirmed');
  assert.equal(readback?.receipt.readback, 'succeeded');
  assert.equal(applies, 1);
  assert.equal(reads, 2);
});

for (const loseApplyAck of [false, true]) test(`an accepted removal clears its original asset during runtime retirement (lost ACK ${loseApplyAck})`, async context => {
  const env = await createRealTestEnv('reader-bookshelf-close-ack-');
  context.after(() => env.close());
  const target = { sourceId: 'local', bookId: 'book-closing-runtime' };
  await env.cli.request('bookshelf.add', { ...target, title: 'Local book', author: '' });
  const applyCommitted = Promise.withResolvers<void>(), releaseApply = Promise.withResolvers<void>();
  const requests: string[] = [], cleaned: string[] = [];
  const tracked: Promise<unknown>[] = [];
  let original: JsonObject | undefined;
  const { owner, retire } = bookshelfRuntime(env.filesDir, env.cli, {
    trackRemoval(task) { tracked.push(task); },
    async request(method, params, options) {
      requests.push(method);
      const reply = await env.cli.request(method, params, options);
      if (method === APPLY) {
        original = params;
        applyCommitted.resolve();
        await releaseApply.promise;
        if (loseApplyAck) throw new Error('RPC_ACK_LOST');
      }
      if (method === QUERY && params['operationId'] !== undefined) {
        assert.equal(params['operationId'], original?.['operationId']);
        assert.deepEqual(params['expected'], original);
      }
      return reply;
    },
    async releaseAsset(bookId, originalLibrary) {
      assert.equal(originalLibrary?.(), true);
      cleaned.push(bookId);
    },
  });
  const operation = new BookshelfOperationOwner(owner);
  const removal = operation.remove([target], false, filter, current);
  try {
    await withTimeout(applyCommitted.promise, 5000, 'Core commits before retirement');
    assert.equal(tracked.length, 1);
    retire();
  } finally {
    releaseApply.resolve();
  }
  assert.equal(await removal, undefined);
  await tracked[0];
  assert.deepEqual(cleaned, [target.bookId]);
  assert.deepEqual(requests, loseApplyAck ? [QUERY, APPLY, QUERY] : [QUERY, APPLY]);
  assert.equal(operation.current().receipt, undefined);
  assert.equal(operation.current().busy, false);
});

test('a continued removal settles through its exact Core receipt when its retry ACK is lost during retirement', async context => {
  const env = await createRealTestEnv('reader-bookshelf-close-retry-');
  context.after(() => env.close());
  const target = { sourceId: 'local', bookId: 'book-closing-after-retry' };
  await env.cli.request('bookshelf.add', { ...target, title: 'Local book', author: '' });
  const applied = Promise.withResolvers<void>(), releaseAck = Promise.withResolvers<void>();
  const attempts: JsonObject[] = [], checks: JsonObject[] = [], cleaned: string[] = [];
  const { owner, retire } = bookshelfRuntime(env.filesDir, env.cli, {
    async request(method, params, options) {
      if (method === APPLY) {
        attempts.push(structuredClone(params));
        if (attempts.length === 1) {
          options?.onDispatch?.();
          throw new Error('request lost before Core');
        }
        await env.cli.request(method, params, options);
        applied.resolve();
        await releaseAck.promise;
        throw new Error('retry ACK lost after Core commit');
      }
      if (method === QUERY && params['operationId'] !== undefined) checks.push(structuredClone(params));
      return env.cli.request(method, params, options);
    },
    async releaseAsset(bookId) { cleaned.push(bookId); },
  });
  const gateway = BookshelfManagementGateway.forRuntime(owner);
  await assert.rejects(gateway.write(REMOVAL, target, new ReaderWriteEvidence(), current), /request lost before Core/);
  assert.deepEqual(cleaned, []);
  const identity = gateway.mutationSnapshot('removal');
  assert.ok(identity.operationId);
  const continuation = gateway.recoverWrites(current, { operationId: identity.operationId, method: REMOVAL }, 'removal');
  try {
    await withTimeout(applied.promise, 5000, 'retry reaches Core');
    retire();
  } finally {
    releaseAck.resolve();
  }
  assert.equal((await continuation).confirmation, 'confirmed');
  assert.deepEqual(attempts, [attempts[0], attempts[0]]);
  assert.deepEqual(checks, Array.from({ length: 3 }, () => ({ operationId: identity.operationId, expected: attempts[0] })));
  assert.deepEqual(cleaned, [target.bookId]);
  assert.equal((await env.cli.request('bookshelf.get', target)).data['book'], null);
});

for (const retireWhileApplying of [false, true]) test(`orderly retirement rechecks a lost removal receipt without replay (retired during apply ${retireWhileApplying})`, async context => {
  const env = await createRealTestEnv('reader-bookshelf-drain-removal-');
  context.after(() => env.close());
  const target = { sourceId: 'local', bookId: 'unresolved-when-closing' };
  await env.cli.request('bookshelf.add', { ...target, title: 'Local book', author: '' });
  let finishRemoval: (() => Promise<void>) | undefined;
  let applies = 0, exactQueries = 0;
  const cleaned: string[] = [];
  const { owner, retire } = bookshelfRuntime(env.filesDir, env.cli, {
    trackRemoval(_task, beforeRetirement) { finishRemoval = beforeRetirement; },
    async request(method, params, options) {
      const reply = await env.cli.request(method, params, options);
      if (method === APPLY) {
        applies += 1;
        if (retireWhileApplying) retire();
        throw new Error('lost delete ACK');
      }
      if (method === QUERY && params['operationId'] !== undefined && ++exactQueries === 1) throw new Error('lost receipt query');
      return reply;
    },
    async releaseAsset(bookId) { cleaned.push(bookId); },
  });
  const gateway = BookshelfManagementGateway.forRuntime(owner);
  await assert.rejects(gateway.write(REMOVAL, target, new ReaderWriteEvidence(), current), /lost delete ACK/);
  assert.equal(gateway.mutationSnapshot('removal').confirmation, retireWhileApplying ? 'undispatched' : 'unknown');
  assert.equal((await env.cli.request('bookshelf.get', target)).data['book'], null);
  assert.deepEqual(cleaned, []);
  assert.ok(finishRemoval);
  retire();
  await finishRemoval();
  assert.deepEqual(cleaned, [target.bookId]);
  assert.equal(applies, 1);
  assert.equal(exactQueries, 2);
});

for (const holdReadback of [false, true]) test(`a rejected restore retains the exact removal settled by its pre-replacement drain (readback still in flight: ${holdReadback})`, async context => {
  const env = await createRealTestEnv('reader-bookshelf-rejected-after-drain-');
  context.after(() => env.close());
  const target = { sourceId: 'local', bookId: 'unknown-before-restore' };
  await env.cli.request('bookshelf.add', { ...target, title: 'Local book', author: '' });
  const activation = new ReaderLibraryActivationScope();
  const readStarted = Promise.withResolvers<void>(), releaseRead = Promise.withResolvers<void>();
  let finishRemoval: (() => Promise<void>) | undefined;
  let applies = 0, exactQueries = 0, readbacks = 0;
  let originalId: unknown;
  const cleaned: string[] = [];
  const { owner } = bookshelfRuntime(env.filesDir, env.cli, {
    activation,
    trackRemoval(_task, beforeRetirement) { finishRemoval = beforeRetirement; },
    async request(method, params, options) {
      const reply = await env.cli.request(method, params, options);
      if (method === APPLY) { applies += 1; originalId = params['operationId']; throw new Error('lost delete ACK'); }
      if (method === QUERY && params['operationId'] !== undefined && ++exactQueries === 1) throw new Error('lost receipt query');
      if (method === 'bookshelf.list' && ++readbacks === 1 && holdReadback) {
        readStarted.resolve();
        await releaseRead.promise;
      }
      return reply;
    },
    async releaseAsset(bookId) { cleaned.push(bookId); },
  });
  const operation = new BookshelfOperationOwner(owner);
  const removal = operation.remove([target], false, filter, current);
  let releaseRestore: ((retire: boolean) => void) | undefined;
  try {
    if (holdReadback) await withTimeout(readStarted.promise, 5000, 'readback paused before retirement drain');
    else await withTimeout(removal, 5000, 'removal before retirement drain');
    assert.ok(finishRemoval);
    await withTimeout(finishRemoval(), 5000, 'pre-replacement removal drain');
    releaseRestore = activation.holdForRestore();
    assert.ok(releaseRestore);
    releaseRead.resolve();
    await withTimeout(removal, 5000, 'in-flight removal readback');
    assert.equal(operation.current().receipt?.receipt.confirmation, 'unknown');
    assert.ok(originalId);
    assert.equal(operation.current().removalMutation?.operationId, originalId);
  } finally {
    releaseRead.resolve();
    releaseRestore?.(false);
  }
  const result = await operation.reconcile(operation.current().generation, filter, current);
  assert.equal(result?.receipt.confirmation, 'confirmed');
  assert.equal(result?.receipt.readback, 'succeeded');
  assert.equal(operation.current().removalMutation?.operationId, originalId);
  assert.equal(operation.canMutate(), true);
  assert.equal((await env.cli.request('bookshelf.get', target)).data['book'], null);
  assert.deepEqual(cleaned, [target.bookId]);
  assert.equal(applies, 1);
  assert.equal(exactQueries, 2);
});

test('a retained bookshelf owner rejects callbacks invoked after activation rotates', async context => {
  const env = await createRealTestEnv('reader-bookshelf-retired-callback-');
  context.after(() => env.close());
  const target = { sourceId: 'local', bookId: 'book-in-new-activation' };
  await env.cli.request('bookshelf.add', { ...target, title: 'Local book', author: '' });
  const activation = new ReaderLibraryActivationScope();
  const requests: string[] = [], cleaned: string[] = [];
  let dropFirstApply = true;
  const { owner } = bookshelfRuntime(env.filesDir, env.cli, {
    activation,
    async request(method, params, options) {
      requests.push(method);
      if (method === APPLY && dropFirstApply) {
        dropFirstApply = false;
        options?.onDispatch?.();
        throw new Error('RPC_ACK_LOST');
      }
      return env.cli.request(method, params, options);
    },
    async releaseAsset(bookId) { cleaned.push(bookId); },
  });

  const oldRemoval = new BookshelfOperationOwner(owner);
  const oldRecovery = new BookshelfOperationOwner(owner);
  const remove = () => oldRemoval.remove([target], false, filter, current);
  const lost = await oldRecovery.remove([target], false, filter, current);
  assert.equal(lost?.receipt.receipt.confirmation, 'unknown');
  await oldRecovery.recoverRemoval(filter, current);
  assert.equal(oldRecovery.current().removalMutation?.canContinueOriginal, true);
  const generation = oldRecovery.current().generation;
  const resume = () => oldRecovery.continueRemoval(generation, filter, current);
  const requestsBeforeRotation = requests.slice();

  activation.rotate(); // The Host's cache reset has yet to replace the old actors.
  assert.equal(oldRemoval.canMutate(), false);
  assert.equal(await remove(), undefined);
  assert.equal(await resume(), undefined);
  await oldRecovery.recoverRemoval(filter, current);
  assert.deepEqual(requests, requestsBeforeRotation);
  assert.deepEqual(cleaned, []);
  assert.ok((await env.cli.request('bookshelf.get', target)).data['book']);

  const fresh = new BookshelfOperationOwner(owner);
  const removed = await fresh.remove([target], false, filter, current);
  assert.equal(removed?.receipt.receipt.confirmation, 'confirmed');
  assert.deepEqual(cleaned, [target.bookId]);
  assert.equal((await env.cli.request('bookshelf.get', target)).data['book'], null);
});

test('an undispatched head lookup failure or retired recovery leaves a future write available', async context => {
  const env = await createRealTestEnv('reader-bookshelf-before-dispatch-');
  context.after(() => env.close());
  const requests: string[] = [];
  let failQuery = true;
  const { owner } = bookshelfRuntime(env.filesDir, env.cli, {
    async request(method, params, options) {
      requests.push(method);
      if (failQuery) throw new Error('temporary head read failure');
      return env.cli.request(method, params, options);
    },
  });
  const gateway = BookshelfManagementGateway.forRuntime(owner);
  const evidence = new ReaderWriteEvidence();
  await assert.rejects(gateway.write(CREATE, { groupName: 'Group' }, evidence, current), /temporary head read failure/);
  await assert.rejects(gateway.recoverWrites(() => false), /已退役/);
  assert.equal(evidence.confirmation(), 'undispatched');
  assert.equal(gateway.mutationSnapshot().blocked, false);
  assert.deepEqual(requests, [QUERY]);
  failQuery = false;
  await gateway.write(CREATE, { groupName: 'Group' }, evidence, current);
  assert.deepEqual(await groupNames(env.cli), ['Group']);
});

test('a reopened shelf serializes lost delete receipt reads and cleans the local asset only after confirmation', async context => {
  const env = await createRealTestEnv('reader-bookshelf-reopen-removal-');
  context.after(() => env.close());
  const target = { sourceId: 'local', bookId: 'asset-book' };
  await env.cli.request('bookshelf.add', { ...target, title: 'Local book', author: '' });
  const asset = join(env.filesDir, 'asset.source');
  await writeFile(asset, 'original bytes');
  const firstQuery = Promise.withResolvers<void>(), releaseQuery = Promise.withResolvers<void>();
  const released: string[] = [];
  let exactQueries = 0, applies = 0;
  const { owner } = bookshelfRuntime(env.filesDir, env.cli, {
    async request(method, params, options) {
      const reply = await env.cli.request(method, params, options);
      if (method === APPLY) { applies += 1; throw new Error('delete reply lost'); }
      if (method === QUERY && params['operationId'] !== undefined) {
        if (++exactQueries === 1) throw new Error('first exact receipt reply lost');
        if (exactQueries === 2) {
          firstQuery.resolve();
          await releaseQuery.promise;
        }
      }
      return reply;
    },
    async releaseAsset(bookId) {
      assert.equal((await env.cli.request('bookshelf.get', target)).data['book'], null);
      released.push(bookId);
      await rm(asset);
    },
  });
  const operation = new BookshelfOperationOwner(owner);
  const lost = await operation.remove([target], false, filter, current);
  assert.equal(lost?.receipt.receipt.confirmation, 'unknown');
  assert.equal(await readFile(asset, 'utf8'), 'original bytes');

  let firstOpening = true;
  const secondSettled = Promise.withResolvers<void>();
  const unsubscribe = operation.observe(1, snapshot => {
    if (snapshot?.receipt?.receipt.readback === 'succeeded' && !snapshot.reconcileBusy) secondSettled.resolve();
  });
  const recovery = operation.recoverRemoval(filter, () => firstOpening);
  try {
    await withTimeout(firstQuery.promise, 5000, 'first exact receipt read');
    firstOpening = false;
    await operation.recoverRemoval(filter, current);
  } finally {
    releaseQuery.resolve();
  }
  await recovery;
  await withTimeout(secondSettled.promise, 5000, 'queued receipt read after reopening');
  assert.equal(applies, 1);
  assert.equal(exactQueries, 2);
  assert.deepEqual(released, [target.bookId]);
  assert.equal(operation.current().receipt?.receipt.confirmation, 'confirmed');
  assert.equal(operation.canMutate(), true);
  await assert.rejects(readFile(asset, 'utf8'), { code: 'ENOENT' });
  unsubscribe?.();
});

test('a closed shelf retains exact delete confirmation when follow-up readback is interrupted', async context => {
  const env = await createRealTestEnv('reader-bookshelf-retired-readback-');
  context.after(() => env.close());
  const target = { sourceId: 'local', bookId: 'retired-readback-book' };
  await env.cli.request('bookshelf.add', { ...target, title: 'Local book', author: '' });
  const readbackStarted = Promise.withResolvers<void>(), releaseReadback = Promise.withResolvers<void>();
  const cleaned: string[] = [];
  let pauseReadback = false, applies = 0, exactQueries = 0;
  const { owner } = bookshelfRuntime(env.filesDir, env.cli, {
    async request(method, params, options) {
      const response = await env.cli.request(method, params, options);
      if (method === APPLY) { applies += 1; throw new Error('delete reply lost'); }
      if (method === QUERY && params['operationId'] !== undefined && ++exactQueries === 1) throw new Error('first exact receipt reply lost');
      if (method === 'bookshelf.list' && pauseReadback) {
        pauseReadback = false;
        readbackStarted.resolve();
        await releaseReadback.promise;
      }
      return response;
    },
    async releaseAsset(bookId) { cleaned.push(bookId); },
  });
  const operation = new BookshelfOperationOwner(owner);
  assert.equal((await operation.remove([target], false, filter, current))?.receipt.receipt.confirmation, 'unknown');
  const lostId = operation.current().removalMutation?.operationId;
  assert.ok(lostId);
  pauseReadback = true;
  let firstOpening = true;
  const first = operation.recoverRemoval(filter, () => firstOpening);
  try {
    await withTimeout(readbackStarted.promise, 5000, 'follow-up readback starts');
    assert.equal(operation.current().receipt?.receipt.confirmation, 'confirmed');
    assert.equal(operation.current().receipt?.facts.canRetry, true);
    firstOpening = false;
  } finally {
    releaseReadback.resolve();
  }
  await first;
  assert.equal(operation.current().removalMutation?.operationId, lostId);
  assert.equal(operation.current().receipt?.receipt.readback, 'idle');

  await operation.recoverRemoval(filter, current);
  assert.equal(operation.current().receipt?.receipt.confirmation, 'confirmed');
  assert.equal(operation.current().receipt?.receipt.readback, 'succeeded');
  assert.equal(operation.current().receipt?.facts.canRetry, false);
  assert.equal(operation.current().removalMutation?.operationId, lostId);
  assert.equal(operation.canMutate(), true);
  assert.deepEqual(cleaned, [target.bookId]);
  assert.equal(exactQueries, 2);
  assert.equal(applies, 1);
});

test('BookshelfHost waits for library admission before caching freshly opened operation and group owners', () => {
  let held = true;
  const owner = {
    currentLibraryActivationChecker() {
      const admitted = !held;
      return () => admitted;
    },
  } as unknown as ReaderRuntimeOwner;
  const host = new BookshelfHost();
  assert.equal(host.operations(owner), undefined);
  assert.equal(host.management(owner), undefined);
  held = false;
  assert.equal(host.operations(owner)?.canMutate(), true);
  assert.equal(host.management(owner)?.attachPresentation('group', () => {}, current), true);
});

test('a confirmed batch removal waits for all asset cleanup before making failed cleanup available for retry', async context => {
  const env = await createRealTestEnv('reader-bookshelf-removal-cleanup-');
  context.after(() => env.close());
  const first = { sourceId: 'local', bookId: 'first-asset' };
  const second = { sourceId: 'local', bookId: 'second-asset' };
  const remote = { sourceId: 'remote', bookId: 'remote-book' };
  for (const target of [first, second]) {
    await writeFile(join(env.filesDir, target.bookId), 'original bytes');
    await env.cli.request('bookshelf.add', { ...target, title: 'Local book', author: '' });
  }
  let applies = 0;
  const cleanups: string[] = [];
  const tracked: Promise<unknown>[] = [];
  const secondStarted = Promise.withResolvers<void>(), releaseSecond = Promise.withResolvers<void>();
  const { owner } = bookshelfRuntime(env.filesDir, env.cli, {
    trackRemoval(task) { tracked.push(task); },
    async request(method, params, options) {
      if (method === APPLY) applies += 1;
      return env.cli.request(method, params, options);
    },
    async releaseAsset(bookId) {
      cleanups.push(bookId);
      const initialCleanup = cleanups.length <= 2;
      assert.ok(bookId === first.bookId || bookId === second.bookId);
      assert.equal((await env.cli.request('bookshelf.get', { sourceId: 'local', bookId })).data['book'], null);
      if (initialCleanup) {
        if (bookId === first.bookId) throw new Error('asset unavailable');
        secondStarted.resolve();
        await releaseSecond.promise;
      }
      await rm(join(env.filesDir, bookId), { force: true });
    },
  });
  const gateway = BookshelfManagementGateway.forRuntime(owner);
  const evidence = new ReaderWriteEvidence();
  const removal = gateway.write('bookshelf.removeBatch', { targets: [first, second, remote] }, evidence, current);
  let failed = false;
  const failure = assert.rejects(removal, /asset unavailable/).then(() => { failed = true; });
  try {
    await withTimeout(secondStarted.promise, 5000, 'second asset cleanup starts');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(failed, false);
    assert.deepEqual(tracked, [removal]);
  } finally {
    releaseSecond.resolve();
  }
  await failure;
  assert.equal(evidence.confirmation(), 'confirmed');
  assert.equal(await readFile(join(env.filesDir, first.bookId), 'utf8'), 'original bytes');
  await assert.rejects(readFile(join(env.filesDir, second.bookId), 'utf8'), { code: 'ENOENT' });
  assert.deepEqual(cleanups, [first.bookId, second.bookId]);
  const recover = await gateway.recoverWrites(current, undefined, 'removal');
  assert.equal(recover.confirmation, 'confirmed');
  assert.equal(recover.canContinueOriginal, true);
  const continuation = gateway.recoverWrites(current, { operationId: recover.operationId!, method: 'bookshelf.removeBatch' }, 'removal');
  assert.equal((await continuation).blocked, false);
  assert.deepEqual(tracked, [removal, continuation]);
  assert.equal(applies, 1);
  assert.deepEqual(cleanups, [first.bookId, second.bookId, first.bookId, second.bookId]);
  await assert.rejects(readFile(join(env.filesDir, first.bookId), 'utf8'), { code: 'ENOENT' });
});

test('M13: BookshelfCatalogOwner cache reset mid-check emits idle state, clears queued scan, and permits subsequent checks', async () => {
  const snapshots: Array<{ manualRunning: boolean; automaticRunning: boolean; facts?: unknown }> = [];
  const loadGate = Promise.withResolvers<void>();
  const manualFinished = Promise.withResolvers<void>();
  const emptyShelf = {
    books: [], total: 0, projectionRevision: 'rev-1', groups: [], readRecords: [], totalReadTime: 0, latestReadAt: 0,
  };
  const interruptedLoad = loadGate.promise.then(() => emptyShelf);
  let loadCalls = 0;
  let manualStarted = false;

  const owner = {
    bookAcquisitions: () => ({
      sourceRegistryRevision: () => 1,
      visibilityChanged: () => {},
    }),
  } as unknown as ReaderRuntimeOwner;
  const catalogOwner = new BookshelfCatalogOwner(
    owner,
    () => true,
    () => ({
      loadAll() {
        loadCalls += 1;
        return loadCalls === 1 ? interruptedLoad : Promise.resolve(emptyShelf);
      },
    } as unknown as InstanceType<typeof BookshelfFlowGateway>),
  );

  let automaticAllowed = true;
  const binding = {
    identity: 'bookshelf-main',
    current: () => true,
    filter: () => ({ readingState: 'all' as const, sourceKind: 'all' as const }),
    revision: () => 'rev-1',
    automaticAllowed: () => automaticAllowed,
    emit: (snap: { manualRunning: boolean; automaticRunning: boolean; facts?: unknown }) => {
      snapshots.push(snap);
      if (snap.manualRunning) manualStarted = true;
      else if (manualStarted) manualFinished.resolve();
    },
    project: () => {},
    diagnostic: () => {},
  };
  catalogOwner.attach(binding);
  catalogOwner.automatic([], binding as never, 1000);
  // Queue a second automatic scan while first is running.
  catalogOwner.automatic([], binding as never, 1000);
  assert.equal(loadCalls, 1);

  flushRegisteredLibraryCaches(undefined, owner);
  const afterReset = snapshots.at(-1);
  assert.ok(afterReset);
  assert.equal(afterReset.manualRunning, false);
  assert.equal(afterReset.automaticRunning, false);
  assert.equal(afterReset.facts, undefined);

  // Settling the aborted first load must not trigger the stale queued scan or leave work stuck.
  loadGate.resolve();
  // check() already awaits this same promise and retires synchronously after the slot is invalidated.
  await interruptedLoad;
  assert.equal(loadCalls, 1, 'stale queued scan after cache reset must not run');

  // New manual check starts and completes normally.
  automaticAllowed = false;
  catalogOwner.manual([], binding as never, 1000);
  await withTimeout(manualFinished.promise, 5000, 'manual bookshelf catalog check');
  assert.equal(loadCalls, 2);
  assert.equal(snapshots.at(-1)?.manualRunning, false);
});

test('manual shelf refresh resumes remaining books and preserves the two in-flight results', async () => {
  const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
  const inFlight = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  const books = ['first', 'second', 'third'].map(bookId => ({ sourceId: 's', bookId, title: bookId, author: '' }));
  const calls: string[] = [];
  const owner = {
    mangaProbes: {},
    bookAcquisitions: () => ({
      visibilityChanged() {},
      sourceRegistryRevision: () => 1,
      async acquireBook(seed: { bookId: string }) {
        calls.push(seed.bookId);
        if (calls.length === 2) started.resolve();
        await inFlight.promise;
        return { bookId: seed.bookId };
      },
    }),
  };
  const foreground = readerForegroundWork(owner);
  const prefetched: unknown[] = [];
  const catalog = new BookshelfCatalogOwner(owner as never, () => true, () => ({ load: async () => ({}) }) as never);
  let projectionCount = 0;
  let manualStarted = false;
  const binding = {
    identity: 'manual-shelf',
    current: () => true,
    revision: () => '',
    automaticAllowed: () => true,
    filter: () => ({ readingState: 'all', sourceKind: 'all' }),
    prefetch: async (book: unknown) => { prefetched.push(book); },
    project: () => { projectionCount += 1; },
    diagnostic: () => {},
    emit: (snapshot: ReturnType<typeof catalog.snapshot>) => {
      if (snapshot.manualRunning) manualStarted = true;
      if (manualStarted && !snapshot.manualRunning) finished.resolve();
    },
  } as never;
  try {
    catalog.attach(binding);
    catalog.manual(books as never, binding, 0);
    await started.promise;
    foreground.setForeground(false);
    inFlight.resolve();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ['first', 'second']);
    assert.deepEqual(prefetched, []);
    foreground.setForeground(true);
    await finished.promise;
    assert.deepEqual(calls, ['first', 'second', 'third']);
    assert.deepEqual(prefetched, books.map(({ bookId }) => ({ bookId })));
    assert.equal(catalog.snapshot().facts?.value?.succeeded, 3);
    assert.equal(projectionCount, 1);
  } finally { catalog.detach('manual-shelf'); foreground.close(); }
});

test('P1-G: BookshelfManagementPresentation exposes initial group read failure without write receipt, retries via read generation, and isolates read-record.list failures', async context => {
  const env = await createRealTestEnv('reader-bookshelf-p1g-group-read-');
  context.after(() => env.close());
  await BookshelfManagementGateway.forRuntime(bookshelfRuntime(env.filesDir, env.cli).owner).write(
    CREATE, { groupName: '奇幻', order: 0, enableRefresh: true, show: true }, new ReaderWriteEvidence(), current,
  );
  const target: ShelfBook = { sourceId: 'local', bookId: 'p1g-book', title: 'Book', author: '', addedAt: 1 };
  await env.cli.request('bookshelf.add', { sourceId: target.sourceId, bookId: target.bookId, title: target.title, author: '' });

  let failGroupList = true;
  let failReadRecords = true;
  let groupListCalls = 0;
  let readRecordCalls = 0;
  const { owner } = bookshelfRuntime(env.filesDir, env.cli, {
    async request(method, params, options) {
      if (method === 'book-group.list') {
        groupListCalls += 1;
        if (failGroupList) throw new Error('group list read failed');
      }
      if (method === 'read-record.list') {
        readRecordCalls += 1;
        if (failReadRecords) throw new Error('unrelated read-record failure');
      }
      return env.cli.request(method, params, options);
    },
  });

  const presentation = new BookshelfManagementPresentation();
  presentation.openGroup(owner, target, 'bookshelf', current, () => {}, () => {});
  const identity = presentation.groupIdentity;
  assert.ok(identity.length > 0);
  while (presentation.snapshot.busy) await nextTurn();

  // 1. Initial read failed with NO write receipt -> recovery() must be visible and retryable!
  assert.equal(presentation.snapshot.receipt, undefined);
  assert.equal(groupListCalls, 1);
  assert.equal(readRecordCalls, 0, 'group dialog opening must not query read-record.list');
  const failedView = presentation.recovery();
  assert.equal(failedView.visible, true);
  assert.equal(failedView.canRetry, true);
  assert.ok(failedView.generation > 0);
  assert.match(failedView.message, /group list read failed/);
  assert.equal(presentation.canContinue(), false);

  // Stale generation must be ignored; matching read generation triggers a second read.
  presentation.reconcile(identity, failedView.generation + 999);
  await nextTurn();
  assert.equal(groupListCalls, 1);

  failGroupList = false;
  presentation.reconcile(identity, failedView.generation);
  while (presentation.snapshot.busy) await nextTurn();
  assert.equal(groupListCalls, 2);
  assert.equal(readRecordCalls, 0);
  assert.deepEqual(presentation.snapshot.data.groups.map(g => g.groupName), ['奇幻']);
  assert.equal(presentation.recovery().visible, false);
  presentation.retire();
});
