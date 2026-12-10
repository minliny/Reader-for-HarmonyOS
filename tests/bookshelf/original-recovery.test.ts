import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { BookshelfManagementIntent } from '../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementIntentStore.ts';

const shim = new Map([
  ['@ohos.file.fs', ATOMIC_FILE_FS_STUB],
  ['@ohos.util', createStrictOhosUtilStub({ uuidMode: 'random' })],
  ['../../../app/ReaderRuntimeOwner', 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }'],
  ['../../../app/BookRequestScheduler', 'export class BookRequestNotDispatchedError extends Error {}'],
  ['../../../app/ReaderCoreGateway', `export class ReaderCoreGateway {
    constructor(runtime) { this.runtime = runtime; }
    async loadBookshelf() { return { books: [], total: 0, projectionRevision: 'projected' }; }
    upsertBook(book) { return this.runtime.addReadablePort(book); }
  }`],
  ['../../source/application/SourceGateway', 'export class SourceGateway {}'],
  ['../../../app/BookshelfViewModePreferences', 'export class BookshelfViewModePreferences { static instance = {}; }'],
  ['../../../app/ReaderThemeHost', 'export class ReaderThemeHost {}'],
  ['./LocalBookImportGateway', 'export class LocalBookImportGateway {}'],
  ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
  ['../../../common/diagnostics/ReaderPublicFixtureScope', 'export function readerHostFilesDirectory(path) { return path; }'],
  ['../../../app/BundledBookSourceSupply', `import { createHash } from 'node:crypto';
    export async function sha256Hex(value) { return createHash('sha256').update(value).digest('hex'); }`],
]);
const hooks = registerStrictHarmonyHooks({ specifiers: shim });
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
const { BookshelfManagementIntentStore } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementIntentStore.ts');
const { BookshelfManagementOrchestrator } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementOrchestrator.ts');
const { BookshelfCatalogOwner, BookshelfFlowGateway, BookshelfOperationOwner } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts');
const { flushRegisteredLibraryCaches } =
  await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
hooks.deregister();

const name = 'reader-bookshelf-management-intent-v1.json';
const SHA = (value: string) => createHash('sha256').update(value).digest('hex');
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
  const operation = new BookshelfOperationOwner({ addReadablePort: () => { dispatches += 1; return add.promise; } } as unknown as ReaderRuntimeOwner);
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

test('a reopening queues exact receipt lookup behind an interrupted cold bookshelf lookup', async context => {
  const env = await createRealTestEnv('reader-original-reopen-');
  context.after(() => env.close());
  const original: BookshelfManagementIntent = {
    version: 1, operationId: '00000000-0000-4000-8000-000000000001/1', sequence: 1,
    mutation: { method: 'bookshelf.remove', params: { sourceId: 'local', bookId: 'removed' } },
  };
  original.recordFingerprint = SHA(JSON.stringify(original));
  await writeFile(join(env.filesDir, name), JSON.stringify(original));
  const { promise: started, resolve: queryStarted } = Promise.withResolvers<void>();
  const { promise: waiting, resolve: releaseQuery } = Promise.withResolvers<void>();
  let queries = 0, firstCurrent = true;
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: env.filesDir }), supportsCoreCapability: () => true,
    async request(method: string, params: Record<string, unknown>) {
      assert.equal(method, 'bookshelf.management.mutation.query');
      assert.equal(params['operationId'], original.operationId);
      assert.deepEqual((params['expected'] as BookshelfManagementIntent).mutation, original.mutation);
      if (++queries === 1) {
        queryStarted();
        await waiting;
      }
      return env.cli.request(method, params);
    },
  } as unknown as ReaderRuntimeOwner;
  const operation = new BookshelfOperationOwner(runtime);
  const filter = { readingState: 'all', sourceKind: 'all' };
  let notifySecondSettled!: () => void;
  const secondSettled = new Promise<void>(resolve => {
    notifySecondSettled = resolve;
  });
  const unsubscribe = operation.observe(1, snap => {
    if (queries >= 2 && snap && !snap.reconcileBusy) notifySecondSettled();
  });
  const cold = operation.recoverRemoval(filter, () => firstCurrent);
  try {
    await withTimeout(started, 5000, 'reopen query started');
    firstCurrent = false;
    await operation.recoverRemoval(filter, current);
  } finally {
    releaseQuery();
  }
  try {
    await cold;
    if (queries < 2 || operation.current().reconcileBusy) {
      await withTimeout(secondSettled, 5000, 'second queued recoverRemoval settled');
    }
    assert.equal(queries, 2);
    assert.equal(operation.current().removalMutation?.operationId, original.operationId);
    assert.equal(operation.current().removalMutation?.canContinueOriginal, true);
    assert.notEqual(await readFile(join(env.filesDir, name), 'utf8'), '');
  } finally {
    unsubscribe?.();
  }
});

test('the Host reserves one durable original before dispatch and reconciles a lost ACK on a new runtime', async context => {
  const env = await createRealTestEnv('reader-original-');
  context.after(() => env.close());
  const path = join(env.filesDir, name);
  let lastSequence: number | undefined;
  let dispatches = 0, lostReply = true;
  const runtime = (): ReaderRuntimeOwner => ({
    getUIAbilityContext: () => ({ filesDir: env.filesDir }),
    supportsCoreCapability: () => true,
    async request(method: string, params: BookshelfManagementIntent, options: { onDispatch?: () => void }) {
      if (method.endsWith('.query')) {
        return env.cli.request(method, params as unknown as Record<string, unknown>);
      }
      assert.equal(method, 'bookshelf.management.mutation.apply');
      const durable = JSON.parse(await readFile(path, 'utf8')) as BookshelfManagementIntent;
      assert.equal(durable.operationId, params.operationId);
      assert.equal(durable.sequence, params.sequence);
      assert.deepEqual(durable.mutation, params.mutation);
      dispatches += 1;
      const res = await env.cli.request(method, params as unknown as Record<string, unknown>, options);
      lastSequence = ((res.data['binding'] as { sequence?: number } | undefined)?.sequence);
      if (lostReply) throw new Error('simulated transport lost response');
      return res;
    },
  }) as unknown as ReaderRuntimeOwner;
  const verify = (_method: string, original: Record<string, unknown>, data: Record<string, unknown>) => {
    const group = data['group'] as { groupName?: string } | string;
    const resolvedName = typeof group === 'string' ? group : group?.groupName;
    assert.equal(resolvedName, original['groupName']);
    return resolvedName;
  };
  const old = new BookshelfManagementIntentStore(runtime());
  await assert.rejects(old.execute('book-group.create', { groupName: 'Novel' }, verify, undefined, current), /lost response/);
  assert.notEqual(await readFile(path, 'utf8'), '');

  const restarted = new BookshelfManagementIntentStore(runtime());
  const outcome = await restarted.recover(verify, current);
  assert.equal(outcome.confirmation, 'confirmed');
  assert.equal(outcome.blocked, false);
  assert.equal(outcome.operationId, undefined);
  assert.equal(outcome.method, undefined);
  assert.equal(outcome.sequence, undefined);
  assert.equal(outcome.sourceId, undefined);
  assert.equal(outcome.bookId, undefined);
  assert.equal(outcome.group, undefined);
  assert.equal(await readFile(path, 'utf8'), '');
  assert.equal(dispatches, 1, 'recovery must query the original instead of applying it again');
  lostReply = false;
  assert.equal(await restarted.execute('book-group.create', { groupName: 'Manga' }, verify, undefined, current), 'Manga');
  assert.equal(lastSequence, 2);
});

test('a retained but malformed original blocks writes and preserves its bytes', async context => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-original-invalid-'));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, name), raw = '{"version":1,"operationId":"corrupt"}';
  await writeFile(path, raw);
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: dir }),
    supportsCoreCapability: () => true,
    request() { assert.fail('invalid original must block before dispatch'); },
  } as unknown as ReaderRuntimeOwner;
  const store = new BookshelfManagementIntentStore(runtime);
  await assert.rejects(store.execute('book-group.create', { groupName: 'Group' }, () => undefined, undefined, current), /原书架记录无效/);
  assert.equal(store.snapshot().blocked, true);
  assert.equal(await readFile(path, 'utf8'), raw);
});

test('the accepted deletion keeps its original on disk until independently qualified asset cleanup', async context => {
  const env = await createRealTestEnv('reader-original-remove-');
  context.after(() => env.close());
  const params = { sourceId: 'local', bookId: 'local:first' };
  await env.cli.request('bookshelf.add', {
    ...params,
    title: 'First Book',
    author: 'Test Author',
  });
  const path = join(env.filesDir, name);
  let writes = 0;
  const runtime = (): ReaderRuntimeOwner => ({
    getUIAbilityContext: () => ({ filesDir: env.filesDir }),
    supportsCoreCapability: () => true,
    async request(method: string, reqParams: BookshelfManagementIntent, options: { onDispatch?: () => void }) {
      if (method.endsWith('.query')) return env.cli.request(method, reqParams as unknown as Record<string, unknown>);
      writes += 1;
      return env.cli.request(method, reqParams as unknown as Record<string, unknown>, options);
    },
  }) as unknown as ReaderRuntimeOwner;
  const owner = new BookshelfManagementIntentStore(runtime());
  assert.equal(await owner.execute('bookshelf.remove', params, (_method, _, data) => data['removed'], undefined, current), true);
  const stored = JSON.parse(await readFile(path, 'utf8')) as BookshelfManagementIntent;
  const restarted = new BookshelfManagementIntentStore(runtime());
  const recover = await restarted.recover(() => undefined, current);
  assert.equal(recover.confirmation, 'confirmed');
  assert.equal(recover.canContinueOriginal, true);
  await assert.rejects(restarted.execute('book-group.create', { groupName: 'Group' }, () => undefined, undefined, current), /核对/);
  await assert.rejects(restarted.completeRemoval(stored.operationId, async () => { throw new Error('asset unavailable'); }, current));
  assert.notEqual(await readFile(path, 'utf8'), '');
  await restarted.completeRemoval(stored.operationId, async original => {
    assert.equal(original.operationId, stored.operationId);
    assert.deepEqual(original.mutation.params, params);
  }, current);
  assert.equal(await readFile(path, 'utf8'), '');
  assert.equal(writes, 1);
});

test('a newer Core head without the exact receipt leaves the original blocked after restart', async context => {
  const env = await createRealTestEnv('reader-original-superseded-');
  context.after(() => env.close());
  const path = join(env.filesDir, name);
  let sent = 0;
  const runtime = (): ReaderRuntimeOwner => ({
    getUIAbilityContext: () => ({ filesDir: env.filesDir }),
    supportsCoreCapability: () => true,
    async request(method: string, reqParams: BookshelfManagementIntent, options: { onDispatch?: () => void }) {
      if (method.endsWith('.query')) return env.cli.request(method, reqParams as unknown as Record<string, unknown>);
      sent += 1;
      options.onDispatch?.();
      throw new Error('simulated transport loss');
    },
  }) as unknown as ReaderRuntimeOwner;
  await assert.rejects(new BookshelfManagementIntentStore(runtime())
    .execute('book-group.create', { groupName: 'Original' }, () => undefined, undefined, current), /transport loss/);
  const prior = await readFile(path, 'utf8');
  for (const [seq, groupName] of [[1, 'Concurrent-1'], [2, 'Concurrent-2']] as const) {
    await env.cli.request('bookshelf.management.mutation.apply', {
      operationId: `00000000-0000-4000-8000-00000000000${seq + 1}/${seq}`,
      sequence: seq,
      mutation: { method: 'book-group.create', params: { groupName } },
    });
  }
  const cold = new BookshelfManagementIntentStore(runtime());
  const result = await cold.recover(() => assert.fail('head alone cannot qualify an original'), current,
    { operationId: JSON.parse(prior).operationId, method: 'book-group.create' });
  assert.equal(result.confirmation, 'unknown');
  assert.equal(result.blocked, true);
  assert.equal(result.canContinueOriginal, false);
  assert.equal(await readFile(path, 'utf8'), prior);
  assert.equal(sent, 1);
});

test('continuation applies only the operation identity and action shown to the user', async context => {
  const env = await createRealTestEnv('reader-original-continuance-');
  context.after(() => env.close());
  const path = join(env.filesDir, name);
  let sent = 0;
  const owner = new BookshelfManagementIntentStore({
    getUIAbilityContext: () => ({ filesDir: env.filesDir }),
    supportsCoreCapability: () => true,
    async request(method: string, reqParams: BookshelfManagementIntent, options: { onDispatch?: () => void }) {
      if (method.endsWith('.query')) return env.cli.request(method, reqParams as unknown as Record<string, unknown>);
      options.onDispatch?.();
      sent += 1;
      if (sent === 1) throw new Error('transport lost before Core admission');
      assert.equal(reqParams.mutation.params['groupName'], 'Held group');
      return env.cli.request(method, reqParams as unknown as Record<string, unknown>);
    },
  } as unknown as ReaderRuntimeOwner);
  const qualify = (_method: string, _params: Record<string, unknown>, reply: Record<string, unknown>) => {
    const group = reply['group'] as { groupName?: string } | string;
    assert.equal(typeof group === 'string' ? group : group?.groupName, 'Held group');
  };
  await assert.rejects(owner.execute('book-group.create', { groupName: 'Held group' }, qualify, undefined, current), /transport lost/);
  const prior = await readFile(path, 'utf8');
  const held = JSON.parse(prior) as BookshelfManagementIntent;
  const stale = await owner.recover(qualify, current, { operationId: 'retired-original/1', method: held.mutation.method });
  assert.equal(stale.operationId, held.operationId);
  assert.equal(stale.canContinueOriginal, true);
  await owner.recover(qualify, current, { operationId: held.operationId, method: 'bookshelf.remove' });
  assert.equal(sent, 1);
  assert.equal(await readFile(path, 'utf8'), prior);
  const result = await owner.recover(qualify, current, { operationId: held.operationId, method: held.mutation.method });
  assert.equal(result.confirmation, 'confirmed');
  assert.equal(await readFile(path, 'utf8'), '');
  assert.equal(sent, 2);
});

test('a pre-save query failure in execute() leaves the management store unblocked', async context => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-original-presave-'));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: dir }),
    supportsCoreCapability: () => true,
    async request(method: string) {
      if (method.endsWith('.query')) throw new Error('temporary read failure');
      assert.fail('apply must not run when query failed');
    },
  } as unknown as ReaderRuntimeOwner;
  const store = new BookshelfManagementIntentStore(runtime);
  await assert.rejects(store.execute('book-group.create', { groupName: 'Group' }, () => undefined, undefined, current), /temporary read failure/);
  assert.equal(store.snapshot().blocked, false);
});

test('a cancelled recover() lease before any pending intent does not poison the management store', async context => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-original-cancelled-recover-'));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: dir }),
    supportsCoreCapability: () => true,
  } as unknown as ReaderRuntimeOwner;
  const store = new BookshelfManagementIntentStore(runtime);
  await assert.rejects(store.recover(() => undefined, () => false), /已退役/);
  assert.equal(store.snapshot().blocked, false);
});

test('H-4122-2: BookshelfManagementIntentStore binds libraryId/writerInstanceId and quarantines foreign-library intent on load', async context => {
  const root = await mkdtemp(join(tmpdir(), 'reader-original-lib-fence-'));
  const filesDir = join(root, 'host-files');
  const dataDirA = join(root, 'core-a');
  const dataDirB = join(root, 'core-b');
  let cliA: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  let cliB: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  context.after(async () => {
    await cliA?.close();
    await cliB?.close();
    await rm(root, { recursive: true, force: true });
  });
  await Promise.all([
    mkdir(filesDir, { recursive: true }),
    mkdir(dataDirA, { recursive: true }),
    mkdir(dataDirB, { recursive: true }),
  ]);
  cliA = await createRealCoreCliRuntime({ dataDirectory: dataDirA, filesDir, ErrorClass: ReaderCoreRequestError as never });
  cliB = await createRealCoreCliRuntime({ dataDirectory: dataDirB, filesDir, ErrorClass: ReaderCoreRequestError as never });

  const idA = await cliA.readLibraryBackupIdentity();
  const idB = await cliB.readLibraryBackupIdentity();
  assert.ok(idA && idB && idA.libraryId !== idB.libraryId);

  let activeCli = cliA;
  const runtime = {
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: () => true,
    readLibraryBackupIdentity: async () => activeCli.readLibraryBackupIdentity(),
    async request(method: string, reqParams: Record<string, unknown>) {
      if (method.endsWith('.query')) return activeCli.request(method, reqParams);
      throw new Error('transport lost after save');
    },
  } as unknown as ReaderRuntimeOwner;
  const ownerA = new BookshelfManagementIntentStore(runtime);
  await assert.rejects(ownerA.execute('book-group.create', { groupName: 'Group A' }, () => undefined, undefined, current), /transport lost/);
  const path = join(filesDir, 'reader-bookshelf-management-intent-v1.json');
  const saved = JSON.parse(await readFile(path, 'utf8')) as BookshelfManagementIntent;
  assert.equal(saved.libraryId, idA.libraryId);
  assert.equal(saved.writerInstanceId, idA.writerInstanceId);

  // Switch active library to cliB -> load()/recover() quarantines the foreign intent instead of wedging lib-B.
  activeCli = cliB;
  const ownerB = new BookshelfManagementIntentStore(runtime);
  const recovered = await ownerB.recover(() => undefined, current);
  assert.equal(recovered.blocked, false);
  const filesAfter = await readdir(filesDir);
  assert.ok(!filesAfter.includes('reader-bookshelf-management-intent-v1.json'), 'original foreign intent path should be quarantined');
  assert.ok(filesAfter.some((fileName) => fileName.startsWith('reader-bookshelf-management-intent-v1.json.corrupt-')));
});

test('R06: retiring settled lost-ACK management intent retains identity so BookshelfManagementOrchestrator reconciles to confirmed and unblocks writes', async context => {
  const { root, filesDir, cli } = await createRealTestEnv('reader-r06-retire-identity-');
  context.after(async () => {
    await cli.close();
    await rm(root, { recursive: true, force: true });
  });

  let loseReply = true;
  const runtime = {
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: () => true,
    readLibraryBackupIdentity: async () => cli.readLibraryBackupIdentity(),
    loadBookshelf: async () => ({ groups: [], books: [], records: [], totalReadTime: 0, latestReadAt: 0 }),
    bookAcquisitions: () => ({}),
    async request(method: string, reqParams: Record<string, unknown>, options?: { onDispatch?: () => void }) {
      const response = await cli.request(method, reqParams, options);
      if (loseReply && method === 'bookshelf.management.mutation.apply') {
        loseReply = false;
        throw new Error('RPC_ACK_LOST');
      }
      return response;
    },
  } as unknown as ReaderRuntimeOwner;

  const store = new BookshelfManagementIntentStore(runtime);
  const portAdapter = {
    mutationSnapshot: () => store.snapshot(),
    recoverWrites: (admitted: () => boolean, continuation?: { operationId: string; method: never }) =>
      store.recover(() => undefined, admitted, continuation),
    load: async () => {
      const groupRes = await cli.request('book-group.list', {});
      const rawGroups = (groupRes.data['groups'] as Array<{
        groupId: number; groupName: string; order: number; enableRefresh?: boolean; show?: boolean;
      }> | undefined) ?? [];
      return {
        groups: rawGroups.map((g) => ({
          groupId: g.groupId,
          groupName: g.groupName,
          order: g.order,
          enableRefresh: g.enableRefresh ?? true,
          show: g.show ?? true,
        })),
        books: [],
        records: [],
        totalReadTime: 0,
        latestReadAt: 0,
      };
    },
    write: (method: never, params: never, evidence: never, currentAdmitted: () => boolean) =>
      store.execute(method, params, () => undefined, evidence, currentAdmitted),
  };
  const orchestrator = new BookshelfManagementOrchestrator(
    () => {},
    () => true,
    runtime,
    portAdapter as never,
    () => true,
  );
  let latest = orchestrator.currentSnapshot();
  orchestrator.attachPresentation('groups-page', (snap) => { latest = snap; }, () => true);

  await orchestrator.saveGroup('R06 Group', '0', 0, 'groups-page');
  assert.equal(latest.mutationBlocked, true);
  assert.equal(latest.receipt?.receipt.confirmation, 'unknown');
  const receiptGeneration = latest.receipt!.facts.generation!;

  // Reconcile recovers Core applied receipt and retires the pending intent (clearing store operationId per 27e8b41df),
  // while BookshelfManagementOrchestrator transitions receipt to confirmed and clears mutationBlocked.
  orchestrator.reconcile(receiptGeneration, 'groups-page');
  await withTimeout(
    new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        if (!latest.busy && !latest.mutationBlocked && latest.receipt?.receipt.confirmation === 'confirmed' &&
          latest.receipt?.receipt.readback === 'succeeded') {
          clearInterval(timer);
          resolve();
        }
      }, 5);
    }),
    3000,
    'R06 orchestrator reconcile',
  );
  assert.equal(latest.mutationBlocked, false);
  assert.equal(latest.receipt?.receipt.confirmation, 'confirmed');
  assert.equal(store.snapshot().operationId, undefined);
  assert.equal(store.snapshot().blocked, false);

  // open() (re-recover & reload) must NOT revive the stale unknown lock, and new writes succeed.
  orchestrator.open('groups-page');
  await withTimeout(
    new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        if (!latest.busy && latest.data.groups.some((g) => g.groupName === 'R06 Group')) {
          clearInterval(timer);
          resolve();
        }
      }, 5);
    }),
    3000,
    'R06 orchestrator reopen',
  );
  assert.equal(latest.mutationBlocked, false);
  await orchestrator.saveGroup('R06 Group Two', '1', 0, 'groups-page');
  assert.equal(latest.mutationBlocked, false);
  assert.equal(latest.receipt?.receipt.confirmation, 'confirmed');
  assert.ok(latest.data.groups.some((g) => g.groupName === 'R06 Group Two'));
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

  flushRegisteredLibraryCaches();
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
