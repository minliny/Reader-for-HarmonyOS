import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { JsonObject } from '@reader/core-harmony';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  cacheDownloadChapter,
  importDownloadSource,
  installDownloadCatalog,
} from '../helpers/download-book-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
  suffixes: {
    '/ReaderHeaderMetrics': 'export const APP_FLOATING_HEADER_BAR_HEIGHT = 56; export const APP_FLOATING_HEADER_TOP_GAP = 8;',
    '/ReaderNavigation': 'export interface BookshelfDetailReturnFocus {}',
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }',
    '/LocalBookImportGateway': 'export class LocalBookImportGateway {}',
    '/SourceGateway': 'export class SourceGateway {}',
    '/BookshelfViewModePreferences': 'export class BookshelfViewModePreferences { static instance = {}; }',
    '/ReaderThemeHost': 'export class ReaderThemeHost {}',
    '/BundledBookSourceSupply': `import { createHash } from 'node:crypto';
      export async function sha256Hex(value) { return createHash('sha256').update(value).digest('hex'); }`,
  },
});

const { ReaderCoreRequestError } = await import('@reader/core-harmony');
const { BookRequestNotDispatchedError } =
  await import('../../entry/src/main/ets/common/BookRequestTypes.ts');
const { BookAcquisitionCoordinator } =
  await import('../../entry/src/main/ets/features/reading/application/BookAcquisitionCoordinator.ts');
const { BookshelfOperationOwner } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts');
const { BookshelfMutationPresentation } =
  await import('../../entry/src/main/ets/features/bookshelf/presentation/BookshelfPresentations.ets');
hooks.deregister();

type Cli = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;
type FixtureBook = { sourceId: string; bookId: string; title: string; author: string };
type RequestOptionsLike = {
  shouldCancel?: () => boolean;
  canContinue?: () => boolean;
  canDispatch?: () => boolean;
  onDispatch?: () => void;
  onCoreAccepted?: (requestId: number) => void;
};
interface CommandRecord {
  method: string;
  params: JsonObject;
  dispatched: boolean;
}
interface ExecutorHooks {
  beforeDispatch?: (method: string, params: JsonObject, options: RequestOptionsLike) => void | Promise<void>;
  afterResult?: (method: string, params: JsonObject, result: unknown, record: CommandRecord) =>
    | void
    | { dropReply: true; error?: Error }
    | Promise<void | { dropReply: true; error?: Error }>;
}
type ReadableSnapshot = {
  confirmation: string;
  membership?: boolean;
  message: string;
  adding: boolean;
  cancelling: boolean;
};

/**
 * Real reader-cli transport with the same dispatch boundary as
 * ReaderRuntimeDirectExecutor: canDispatch/shouldCancel are checked before the
 * real Core command is sent, and onDispatch fires only after admission.
 * Hooks add deterministic pauses or client-side faults; Core remains the sole
 * owner of durable membership, catalog, chapter cache and preparation intents.
 */
function createExecutor(cli: Cli, hooks: ExecutorHooks = {}) {
  const commands: CommandRecord[] = [];
  const executor = async (method: string, params: JsonObject = {}, options: RequestOptionsLike = {}) => {
    const record: CommandRecord = { method, params: structuredClone(params), dispatched: false };
    commands.push(record);
    await hooks.beforeDispatch?.(method, params, options);
    const canDispatch = (): boolean => options.shouldCancel?.() !== true &&
      options.canContinue?.() !== false && options.canDispatch?.() !== false;
    if (!canDispatch()) throw new BookRequestNotDispatchedError('Reader Core request was not dispatched');
    options.onDispatch?.();
    record.dispatched = true;
    const result = await cli.request(method, params);
    const outcome = await hooks.afterResult?.(method, params, result, record);
    if (outcome?.dropReply === true) throw outcome.error ?? new Error('RESPONSE_LOST_AFTER_DISPATCH');
    return result;
  };
  return { executor, commands };
}

function commandsMatching(commands: CommandRecord[], method: string, action?: string): CommandRecord[] {
  return commands.filter((command: CommandRecord): boolean => command.method === method &&
    (action === undefined || command.params['action'] === action));
}

function assertBookIdentity(params: JsonObject, book: FixtureBook): void {
  assert.equal(params['sourceId'], book.sourceId);
  assert.equal(params['bookId'], book.bookId);
}

function assertCommandsTargetOnly(commands: CommandRecord[], book: FixtureBook): void {
  for (const command of commands) {
    if (command.method === 'source.list') continue;
    const sourceId = command.params['sourceId'] ?? command.params['origin'];
    const bookId = command.params['bookId'] ?? command.params['bookUrl'];
    if (sourceId !== undefined) assert.equal(sourceId, book.sourceId, `${command.method} sourceId`);
    if (bookId !== undefined) assert.equal(bookId, book.bookId, `${command.method} bookId`);
  }
}

async function openRealAddRig(
  t: { after(fn: () => Promise<void> | void): void },
  prefix: string,
  book: FixtureBook,
) {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  const cli = await createRealCoreCliRuntime({ dataDirectory: directory, ErrorClass: ReaderCoreRequestError as never });
  t.after(async () => { await cli.close(); await rm(directory, { recursive: true, force: true }); });
  await importDownloadSource(cli, book.sourceId);
  await installDownloadCatalog(cli, book, 1);
  await cacheDownloadChapter(cli, book, 0, 'Cached readable body used by the strict add path.');
  return { cli, directory };
}

function createOwnerRuntime(cli: Cli, coordinator: unknown, directory: string, acquisitions: unknown = coordinator) {
  return {
    __current: true,
    getUIAbilityContext: () => ({ filesDir: directory }),
    supportsCoreCapability: (capability: string): boolean => cli.supportsCoreCapability(capability),
    currentLibraryActivationChecker: () => () => true,
    isLibraryReplacementInProgress: () => false,
    request: (method: string, params: JsonObject = {}, options?: RequestOptionsLike) =>
      (coordinator as { request(method: string, params?: JsonObject, options?: RequestOptionsLike): Promise<unknown> })
        .request(method, params, options),
    bookAcquisitions: () => acquisitions,
  };
}

function createCapturedAcquisitions(coordinator: unknown) {
  let addOperation: Promise<unknown> | undefined;
  let cancelOperation: Promise<unknown> | undefined;
  const acquisitions = {
    request: (method: string, params: JsonObject = {}, options?: RequestOptionsLike) =>
      (coordinator as { request(method: string, params?: JsonObject, options?: RequestOptionsLike): Promise<unknown> })
        .request(method, params, options),
    addReadableBook: (params: JsonObject): Promise<unknown> => {
      const pending = (coordinator as { addReadableBook(book: JsonObject): Promise<unknown> }).addReadableBook(params);
      addOperation = pending;
      return pending;
    },
    cancelReadableBook: (sourceId: string, bookId: string): Promise<unknown> => {
      const pending = (coordinator as { cancelReadableBook(sourceId: string, bookId: string): Promise<void> })
        .cancelReadableBook(sourceId, bookId);
      cancelOperation = pending;
      return pending;
    },
  };
  return { acquisitions, current: (): Promise<unknown> | undefined => addOperation,
    currentCancel: (): Promise<unknown> | undefined => cancelOperation };
}

async function readIntent(cli: Cli, book: FixtureBook): Promise<JsonObject> {
  const { data } = await cli.request('reading.preparation', {
    action: 'status', sourceId: book.sourceId, bookId: book.bookId,
  });
  const rows = data['intents'];
  assert.ok(Array.isArray(rows), 'reading.preparation status must return intents');
  const row = (rows as JsonObject[]).find((item: JsonObject): boolean =>
    item['sourceId'] === book.sourceId && item['bookId'] === book.bookId);
  assert.ok(row !== undefined, 'reading.preparation intent must exist for the target book');
  return row as JsonObject;
}

async function shelfHas(cli: Cli, book: FixtureBook): Promise<boolean> {
  const { data } = await cli.request('bookshelf.get', { sourceId: book.sourceId, bookId: book.bookId });
  const shelfBook = data['book'];
  if (shelfBook === null || shelfBook === undefined) return false;
  const value = shelfBook as JsonObject;
  assert.equal(value['sourceId'], book.sourceId);
  assert.equal(value['bookId'], book.bookId);
  return true;
}

const DETERMINISTIC_TIMEOUT_MS = 5000;

async function waitUntil(predicate: () => boolean, label: string, timeoutMs: number = DETERMINISTIC_TIMEOUT_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await nextTurn();
  }
}

async function awaitDeterministicPause(reached: Promise<void>, settled: Promise<unknown>, label: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      reached,
      settled.then(
        () => { throw new Error(`${label}: operation settled before reaching the deterministic pause`); },
        (error) => {
          throw new Error(`${label}: operation failed before reaching the deterministic pause: ` +
            `${error instanceof Error ? error.message : String(error)}`);
        },
      ),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label}: timed out waiting for the deterministic pause`)),
          DETERMINISTIC_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function releaseGateAndSettle(gate: { resolve(): void }, operation: Promise<unknown>, label: string): Promise<void> {
  const settled = operation.then(() => undefined, () => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  gate.resolve();
  try {
    await Promise.race([
      settled,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label}: timed out waiting for operation after releasing gate`)),
          DETERMINISTIC_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// Real CLI: reader-cli owns source/catalog/chapter cache, preparation intent and shelf membership.
// Controlled boundary: only pause before reading.entry.prepare dispatch and enforce canDispatch/shouldCancel.
test('real Core cancel before reading.entry.prepare dispatch revokes the add intent and confirms absence on readback',
  { skip: process.env['READER_HOST_TEST_TIER'] === 't0' ? 'requires real reader-cli (T1)' : false }, async t => {
    const book: FixtureBook = {
      sourceId: 'source-add-cancel', bookId: 'book-add-cancel',
      title: 'Add Cancel Book', author: 'Author',
    };
    const rig = await openRealAddRig(t, 'reader-add-cancel-', book);
    const gate = Promise.withResolvers<void>();
    const reached = Promise.withResolvers<void>();
    let paused = false;
    const { executor, commands } = createExecutor(rig.cli, {
      beforeDispatch: async (method) => {
        if (method === 'reading.entry.prepare' && !paused) {
          paused = true;
          reached.resolve();
          await gate.promise;
        }
      },
    });
    const coordinator = new BookAcquisitionCoordinator(executor as never,
      (capability: string): boolean => rig.cli.supportsCoreCapability(capability));
    t.after(() => coordinator.close());
    const runtimeOwner = createOwnerRuntime(rig.cli, coordinator, rig.directory);
    const owner = new BookshelfOperationOwner(runtimeOwner as never);
    const snapshots: ReadableSnapshot[][] = [];
    const unsubscribe = owner.observe(1, (_operation, readable) => {
      if (readable !== undefined) snapshots.push(readable.map((item): ReadableSnapshot => ({
        confirmation: item.confirmation, membership: item.membership, message: item.message,
        adding: item.adding, cancelling: item.cancelling,
      })));
    });
    t.after(() => unsubscribe?.());
    const effects: Array<{ membership?: boolean; duplicate: boolean }> = [];
    let addSettled = false;
    const addPromise = owner.addReadable(book, () => true, (effect) => effects.push(effect))
      .then(() => { addSettled = true; });

    try {
    await awaitDeterministicPause(reached.promise, addPromise, 'entry.prepare cancel pause');
    assert.equal(addSettled, false);
    assert.equal(commandsMatching(commands, 'bookshelf.add').length, 0);
    const prepares = commandsMatching(commands, 'reading.entry.prepare');
    assert.equal(prepares.length, 1);
    assert.equal(prepares[0].dispatched, false);
    assertBookIdentity(prepares[0].params, book);
    assert.equal(prepares[0].params['chapterIndex'], 0);
    const begins = commandsMatching(commands, 'reading.preparation', 'begin');
    assert.equal(begins.length, 1);
    assert.equal(begins[0].dispatched, true);
    assertBookIdentity(begins[0].params, book);
    assert.equal(begins[0].params['reason'], 'add');
    assert.equal((begins[0].params['pendingAdd'] as JsonObject)['bookId'], book.bookId);

    const cancelEffects: Array<{ membership?: boolean; duplicate: boolean }> = [];
    await owner.cancelReadable(book.sourceId, book.bookId, () => true, (effect) => cancelEffects.push(effect));
    const cancels = commandsMatching(commands, 'reading.preparation', 'cancel');
    assert.equal(cancels.length, 1);
    assert.equal(cancels[0].dispatched, true);
    assertBookIdentity(cancels[0].params, book);
    assert.equal(cancels[0].params['revision'], 1);
    const statuses = commandsMatching(commands, 'reading.preparation', 'status');
    assert.equal(statuses.length, 1);
    assertBookIdentity(statuses[0].params, book);
    const gets = commandsMatching(commands, 'bookshelf.get');
    assert.equal(gets.length, 1);
    assert.equal(gets[0].dispatched, true);
    assertBookIdentity(gets[0].params, book);
    const afterCancel = snapshots.at(-1)?.[0];
    assert.equal(afterCancel?.confirmation, 'none');
    assert.equal(afterCancel?.membership, false);
    assert.equal(afterCancel?.message, '已取消加入书架');
    assert.equal(afterCancel?.adding, true);
    assert.equal(afterCancel?.cancelling, false);
    assert.deepEqual(cancelEffects, [{ membership: false, duplicate: false }]);
    const cancelledIntent = await readIntent(rig.cli, book);
    assert.equal(cancelledIntent['state'], 'cancelled');
    assert.equal(cancelledIntent['reason'], 'add');
    assert.equal(cancelledIntent['pendingAdd'] ?? null, null);
    assert.equal(await shelfHas(rig.cli, book), false);

    await releaseGateAndSettle(gate, addPromise, 'entry.prepare cancel settle');
    assert.equal(addSettled, true);
    assert.equal(commandsMatching(commands, 'bookshelf.add').length, 0);
    assert.equal(commandsMatching(commands, 'reading.entry.prepare').filter((command) => command.dispatched).length, 0);
    assert.equal(commandsMatching(commands, 'reading.preparation', 'cancel').length, 1);
    assert.equal(commandsMatching(commands, 'reading.preparation', 'status').length, 1);
    const finalSnapshot = snapshots.at(-1)?.[0];
    assert.equal(finalSnapshot?.confirmation, 'none');
    assert.equal(finalSnapshot?.membership, false);
    assert.equal(finalSnapshot?.message, '已取消加入书架');
    assert.equal(finalSnapshot?.adding, false);
    assert.equal(finalSnapshot?.cancelling, false);
    assert.equal(effects.some((effect) => effect.membership === true), false);
    assert.equal(effects.at(-1)?.membership, false);
    assert.equal(await shelfHas(rig.cli, book), false);
    assertCommandsTargetOnly(commands, book);
    } finally {
      await releaseGateAndSettle(gate, addPromise, 'entry.prepare cancel cleanup');
    }
  });

// Real CLI: reader-cli commits bookshelf.add, shelf membership and the read preparation intent.
// Controlled boundary: drop only the client-side reply after the real bookshelf.add was accepted.
test('real Core bookshelf.add with a lost reply is read back as committed without cancelling read intent',
  { skip: process.env['READER_HOST_TEST_TIER'] === 't0' ? 'requires real reader-cli (T1)' : false }, async t => {
    const book: FixtureBook = {
      sourceId: 'source-add-lost-reply', bookId: 'book-add-lost-reply',
      title: 'Lost Reply Book', author: 'Author',
    };
    const rig = await openRealAddRig(t, 'reader-add-lost-reply-', book);
    let replyDropped = false;
    const { executor, commands } = createExecutor(rig.cli, {
      afterResult: (method) => {
        if (method === 'bookshelf.add' && !replyDropped) {
          replyDropped = true;
          return { dropReply: true, error: new Error('CONNECTION_LOST_AFTER_ADD_DISPATCH') };
        }
        return undefined;
      },
    });
    const coordinator = new BookAcquisitionCoordinator(executor as never,
      (capability: string): boolean => rig.cli.supportsCoreCapability(capability));
    t.after(() => coordinator.close());
    const runtimeOwner = createOwnerRuntime(rig.cli, coordinator, rig.directory);
    const owner = new BookshelfOperationOwner(runtimeOwner as never);
    const snapshots: ReadableSnapshot[][] = [];
    const unsubscribe = owner.observe(1, (_operation, readable) => {
      if (readable !== undefined) snapshots.push(readable.map((item): ReadableSnapshot => ({
        confirmation: item.confirmation, membership: item.membership, message: item.message,
        adding: item.adding, cancelling: item.cancelling,
      })));
    });
    t.after(() => unsubscribe?.());
    const effects: Array<{ membership?: boolean; duplicate: boolean }> = [];
    await owner.addReadable(book, () => true, (effect) => effects.push(effect));
    const unknown = snapshots.at(-1)?.[0];
    assert.equal(unknown?.confirmation, 'unknown');
    assert.equal(unknown?.membership, undefined);
    assert.match(unknown?.message ?? '', /^加入书架未完成：/);
    assert.ok((unknown?.message ?? '').includes('CONNECTION_LOST_AFTER_ADD_DISPATCH'));
    assert.equal(unknown?.adding, false);
    const adds = commandsMatching(commands, 'bookshelf.add');
    assert.equal(adds.length, 1);
    assert.equal(adds[0].dispatched, true);
    assertBookIdentity(adds[0].params, book);
    assert.equal(adds[0].params['requireReadable'], true);
    assert.equal(adds[0].params['preparationRevision'], 1);
    assert.equal(await shelfHas(rig.cli, book), true);
    const committedIntent = await readIntent(rig.cli, book);
    assert.equal(committedIntent['state'], 'active');
    assert.equal(committedIntent['reason'], 'read');
    assert.equal(committedIntent['pendingAdd'] ?? null, null);
    assert.equal(committedIntent['revision'], 2);
    const blocks = commandsMatching(commands, 'reading.preparation', 'block');
    assert.equal(blocks.length, 1);
    assertBookIdentity(blocks[0].params, book);
    assert.equal(blocks[0].params['revision'], 1);

    await owner.addReadable(book, () => true, (effect) => effects.push(effect));
    assert.equal(commandsMatching(commands, 'bookshelf.add').length, 1);

    const cancelEffects: Array<{ membership?: boolean; duplicate: boolean }> = [];
    await owner.cancelReadable(book.sourceId, book.bookId, () => true, (effect) => cancelEffects.push(effect));
    assert.equal(commandsMatching(commands, 'reading.preparation', 'cancel').length, 0);
    const gets = commandsMatching(commands, 'bookshelf.get');
    assert.equal(gets.length, 1);
    assert.equal(gets[0].dispatched, true);
    assertBookIdentity(gets[0].params, book);
    const statuses = commandsMatching(commands, 'reading.preparation', 'status');
    assert.equal(statuses.length, 2);
    const settled = snapshots.at(-1)?.[0];
    assert.equal(settled?.confirmation, 'none');
    assert.equal(settled?.membership, true);
    assert.equal(settled?.message, '');
    assert.equal(settled?.adding, false);
    assert.equal(settled?.cancelling, false);
    assert.deepEqual(cancelEffects, [{ membership: true, duplicate: false }]);
    const afterReadback = await readIntent(rig.cli, book);
    assert.equal(afterReadback['reason'], 'read');
    assert.equal(afterReadback['revision'], 2);
    assert.equal(await shelfHas(rig.cli, book), true);
    assertCommandsTargetOnly(commands, book);
  });

// Real CLI: reader-cli owns source/catalog/chapter cache, preparation intent and shelf membership.
// Controlled boundary: pause before reading.entry.prepare dispatch; fail only the first client-side bookshelf.get readback.
test('real Core read-only membership readback failure after cancellation recovers on retry',
  { skip: process.env['READER_HOST_TEST_TIER'] === 't0' ? 'requires real reader-cli (T1)' : false }, async t => {
    const book: FixtureBook = {
      sourceId: 'source-add-readback', bookId: 'book-add-readback',
      title: 'Readback Recovery Book', author: 'Author',
    };
    const rig = await openRealAddRig(t, 'reader-add-readback-', book);
    const gate = Promise.withResolvers<void>();
    const reached = Promise.withResolvers<void>();
    let paused = false;
    let shelfGetAttempts = 0;
    const { executor, commands } = createExecutor(rig.cli, {
      beforeDispatch: async (method) => {
        if (method === 'reading.entry.prepare' && !paused) {
          paused = true;
          reached.resolve();
          await gate.promise;
        }
        if (method === 'bookshelf.get') {
          shelfGetAttempts += 1;
          if (shelfGetAttempts === 1) throw new Error('READ_ONLY_READBACK_FAILED');
        }
      },
    });
    const coordinator = new BookAcquisitionCoordinator(executor as never,
      (capability: string): boolean => rig.cli.supportsCoreCapability(capability));
    t.after(() => coordinator.close());
    const runtimeOwner = createOwnerRuntime(rig.cli, coordinator, rig.directory);
    const owner = new BookshelfOperationOwner(runtimeOwner as never);
    const snapshots: ReadableSnapshot[][] = [];
    const unsubscribe = owner.observe(1, (_operation, readable) => {
      if (readable !== undefined) snapshots.push(readable.map((item): ReadableSnapshot => ({
        confirmation: item.confirmation, membership: item.membership, message: item.message,
        adding: item.adding, cancelling: item.cancelling,
      })));
    });
    t.after(() => unsubscribe?.());
    const effects: Array<{ membership?: boolean; duplicate: boolean }> = [];
    let addSettled = false;
    const addPromise = owner.addReadable(book, () => true, (effect) => effects.push(effect))
      .then(() => { addSettled = true; });

    try {
      await awaitDeterministicPause(reached.promise, addPromise, 'readback cancel pause');
      assert.equal(addSettled, false);
      const firstCancelEffects: Array<{ membership?: boolean; duplicate: boolean }> = [];
      await owner.cancelReadable(book.sourceId, book.bookId, () => true, (effect) => firstCancelEffects.push(effect));
      assert.deepEqual(firstCancelEffects, [{ membership: undefined, duplicate: false }]);
      assert.ok(snapshots.some((row) =>
        row[0]?.message.startsWith('取消状态未确认，请重试：READ_ONLY_READBACK_FAILED') === true &&
        row[0]?.membership === undefined && row[0]?.cancelling === false));
      const firstGet = commandsMatching(commands, 'bookshelf.get')[0];
      assert.equal(firstGet.dispatched, false);
      assertBookIdentity(firstGet.params, book);
      const firstCancels = commandsMatching(commands, 'reading.preparation', 'cancel');
      assert.equal(firstCancels.length, 1);
      assert.equal(firstCancels[0].dispatched, true);
      assertBookIdentity(firstCancels[0].params, book);
      assert.equal(firstCancels[0].params['revision'], 1);
      assert.equal(commandsMatching(commands, 'reading.preparation', 'status').length, 1);
      const intentAfterReadbackFailure = await readIntent(rig.cli, book);
      assert.equal(intentAfterReadbackFailure['state'], 'cancelled');
      assert.equal(intentAfterReadbackFailure['reason'], 'add');
      assert.equal(intentAfterReadbackFailure['pendingAdd'] ?? null, null);
      assert.equal(await shelfHas(rig.cli, book), false);

      // Keep the original add pending while retrying the readback check.
      const retryCancelEffects: Array<{ membership?: boolean; duplicate: boolean }> = [];
      await owner.cancelReadable(book.sourceId, book.bookId, () => true, (effect) => retryCancelEffects.push(effect));
      assert.deepEqual(retryCancelEffects, [{ membership: false, duplicate: false }]);
      const gets = commandsMatching(commands, 'bookshelf.get');
      assert.equal(gets.length, 2);
      assert.equal(gets[0].dispatched, false);
      assert.equal(gets[1].dispatched, true);
      assertBookIdentity(gets[1].params, book);
      const cancels = commandsMatching(commands, 'reading.preparation', 'cancel');
      assert.equal(cancels.length, 1);
      assert.equal(cancels[0].dispatched, true);
      assertBookIdentity(cancels[0].params, book);
      assert.equal(cancels[0].params['revision'], 1);
      assert.equal(commandsMatching(commands, 'reading.preparation', 'status').length, 2);
      const recovered = snapshots.at(-1)?.[0];
      assert.equal(recovered?.confirmation, 'none');
      assert.equal(recovered?.membership, false);
      assert.equal(recovered?.message, '已取消加入书架');
      assert.equal(recovered?.adding, true);
      assert.equal(recovered?.cancelling, false);
      const cancelledIntent = await readIntent(rig.cli, book);
      assert.equal(cancelledIntent['state'], 'cancelled');
      assert.equal(cancelledIntent['pendingAdd'] ?? null, null);
      assert.equal(await shelfHas(rig.cli, book), false);

      await releaseGateAndSettle(gate, addPromise, 'readback cancel settle');
      assert.equal(addSettled, true);
      assert.equal(commandsMatching(commands, 'bookshelf.add').length, 0);
      assert.equal(commandsMatching(commands, 'reading.entry.prepare').filter((command) => command.dispatched).length, 0);
      const finalSnapshot = snapshots.at(-1)?.[0];
      assert.equal(finalSnapshot?.confirmation, 'none');
      assert.equal(finalSnapshot?.membership, false);
      assert.equal(finalSnapshot?.message, '已取消加入书架');
      assert.equal(finalSnapshot?.adding, false);
      assert.equal(effects.some((effect) => effect.membership === true), false);

      // Once the original add has settled and pending is false, retrying cancellation must not repeat the Core cancel.
      const settledRetryEffects: Array<{ membership?: boolean; duplicate: boolean }> = [];
      await owner.cancelReadable(book.sourceId, book.bookId, () => true, (effect) => settledRetryEffects.push(effect));
      assert.deepEqual(settledRetryEffects, []);
      assert.equal(commandsMatching(commands, 'reading.preparation', 'cancel').length, 1);
      assert.equal(commandsMatching(commands, 'reading.preparation', 'status').length, 2);
      assert.equal(commandsMatching(commands, 'bookshelf.get').length, 2);
      const settledSnapshot = snapshots.at(-1)?.[0];
      assert.equal(settledSnapshot?.confirmation, 'none');
      assert.equal(settledSnapshot?.membership, false);
      assert.equal(settledSnapshot?.message, '已取消加入书架');
      assert.equal(settledSnapshot?.adding, false);
      assert.equal(await shelfHas(rig.cli, book), false);
      assertCommandsTargetOnly(commands, book);
    } finally {
      await releaseGateAndSettle(gate, addPromise, 'readback cancel cleanup');
    }
  });

// Real CLI: reader-cli owns source/catalog/chapter cache, preparation intent and shelf membership.
// Controlled boundary: pause before reading.entry.prepare dispatch and fail only the first client-side bookshelf.get readback.
test('real Core cancellation readback retry after the original add settles and pending is false avoids duplicate cancel',
  { skip: process.env['READER_HOST_TEST_TIER'] === 't0' ? 'requires real reader-cli (T1)' : false }, async t => {
    const book: FixtureBook = {
      sourceId: 'source-add-readback-settled', bookId: 'book-add-readback-settled',
      title: 'Settled Readback Recovery Book', author: 'Author',
    };
    const rig = await openRealAddRig(t, 'reader-add-readback-settled-', book);
    const gate = Promise.withResolvers<void>();
    const reached = Promise.withResolvers<void>();
    let paused = false;
    let shelfGetAttempts = 0;
    const { executor, commands } = createExecutor(rig.cli, {
      beforeDispatch: async (method) => {
        if (method === 'reading.entry.prepare' && !paused) {
          paused = true;
          reached.resolve();
          await gate.promise;
        }
        if (method === 'bookshelf.get') {
          shelfGetAttempts += 1;
          if (shelfGetAttempts === 1) throw new Error('READ_ONLY_READBACK_FAILED');
        }
      },
    });
    const coordinator = new BookAcquisitionCoordinator(executor as never,
      (capability: string): boolean => rig.cli.supportsCoreCapability(capability));
    t.after(() => coordinator.close());
    const runtimeOwner = createOwnerRuntime(rig.cli, coordinator, rig.directory);
    const owner = new BookshelfOperationOwner(runtimeOwner as never);
    const snapshots: ReadableSnapshot[][] = [];
    const unsubscribe = owner.observe(1, (_operation, readable) => {
      if (readable !== undefined) snapshots.push(readable.map((item): ReadableSnapshot => ({
        confirmation: item.confirmation, membership: item.membership, message: item.message,
        adding: item.adding, cancelling: item.cancelling,
      })));
    });
    t.after(() => unsubscribe?.());
    const effects: Array<{ membership?: boolean; duplicate: boolean }> = [];
    let addSettled = false;
    const addPromise = owner.addReadable(book, () => true, (effect) => effects.push(effect))
      .then(() => { addSettled = true; });

    try {
      await awaitDeterministicPause(reached.promise, addPromise, 'settled readback pause');
      assert.equal(addSettled, false);
      const firstCancelEffects: Array<{ membership?: boolean; duplicate: boolean }> = [];
      await owner.cancelReadable(book.sourceId, book.bookId, () => true, (effect) => firstCancelEffects.push(effect));
      assert.deepEqual(firstCancelEffects, [{ membership: undefined, duplicate: false }]);
      const firstGet = commandsMatching(commands, 'bookshelf.get')[0];
      assert.equal(firstGet.dispatched, false);
      assertBookIdentity(firstGet.params, book);
      const firstCancels = commandsMatching(commands, 'reading.preparation', 'cancel');
      assert.equal(firstCancels.length, 1);
      assert.equal(firstCancels[0].dispatched, true);
      assertBookIdentity(firstCancels[0].params, book);
      assert.equal(firstCancels[0].params['revision'], 1);
      assert.equal(commandsMatching(commands, 'reading.preparation', 'status').length, 1);
      const intentAfterFailure = await readIntent(rig.cli, book);
      assert.equal(intentAfterFailure['state'], 'cancelled');
      assert.equal(intentAfterFailure['reason'], 'add');
      assert.equal(intentAfterFailure['pendingAdd'] ?? null, null);
      assert.equal(await shelfHas(rig.cli, book), false);
      const pendingSnapshot = snapshots.at(-1)?.[0];
      assert.equal(pendingSnapshot?.adding, true);
      assert.equal(pendingSnapshot?.membership, undefined);
      assert.equal(pendingSnapshot?.cancelling, false);
      assert.match(pendingSnapshot?.message ?? '', /^取消状态未确认，请重试：READ_ONLY_READBACK_FAILED/);

      await releaseGateAndSettle(gate, addPromise, 'settled readback add settle');
      assert.equal(addSettled, true);
      assert.deepEqual(effects, [{ membership: undefined, duplicate: false }]);
      const settledSnapshot = snapshots.at(-1)?.[0];
      assert.equal(settledSnapshot?.adding, false);
      assert.equal(settledSnapshot?.membership, undefined);
      assert.equal(settledSnapshot?.confirmation, 'none');
      assert.equal(settledSnapshot?.cancelling, false);
      assert.match(settledSnapshot?.message ?? '', /^取消状态未确认，请重试：READ_ONLY_READBACK_FAILED/);
      assert.equal(commandsMatching(commands, 'reading.preparation', 'cancel').length, 1);
      assert.equal(commandsMatching(commands, 'reading.preparation', 'status').length, 1);
      assert.equal(commandsMatching(commands, 'bookshelf.get').length, 1);
      assert.equal(commandsMatching(commands, 'bookshelf.add').length, 0);
      assert.equal(commandsMatching(commands, 'reading.entry.prepare').filter((command) => command.dispatched).length, 0);

      // Retry readback verification only after the original add ended and pending is false.
      const retryEffects: Array<{ membership?: boolean; duplicate: boolean }> = [];
      await owner.cancelReadable(book.sourceId, book.bookId, () => true, (effect) => retryEffects.push(effect));
      assert.deepEqual(retryEffects, [{ membership: false, duplicate: false }]);
      const gets = commandsMatching(commands, 'bookshelf.get');
      assert.equal(gets.length, 2);
      assert.equal(gets[0].dispatched, false);
      assert.equal(gets[1].dispatched, true);
      assertBookIdentity(gets[1].params, book);
      const cancels = commandsMatching(commands, 'reading.preparation', 'cancel');
      assert.equal(cancels.length, 1);
      assert.equal(cancels[0].dispatched, true);
      assertBookIdentity(cancels[0].params, book);
      assert.equal(cancels[0].params['revision'], 1);
      assert.equal(commandsMatching(commands, 'reading.preparation', 'status').length, 2);
      const recovered = snapshots.at(-1)?.[0];
      assert.equal(recovered?.confirmation, 'none');
      assert.equal(recovered?.membership, false);
      assert.equal(recovered?.message, '已取消加入书架');
      assert.equal(recovered?.adding, false);
      assert.equal(recovered?.cancelling, false);
      const cancelledIntent = await readIntent(rig.cli, book);
      assert.equal(cancelledIntent['state'], 'cancelled');
      assert.equal(cancelledIntent['reason'], 'add');
      assert.equal(cancelledIntent['pendingAdd'] ?? null, null);
      assert.equal(await shelfHas(rig.cli, book), false);
      assert.equal(effects.some((effect) => effect.membership === true), false);
      // Only the retry callback learns the result. The settled add is never re-delivered.
      assert.deepEqual(effects, [{ membership: undefined, duplicate: false }]);
      assertCommandsTargetOnly(commands, book);
    } finally {
      await releaseGateAndSettle(gate, addPromise, 'settled readback cleanup');
    }
  });

// Real CLI: reader-cli owns source/catalog/chapter cache, preparation intent and shelf membership.
// Controlled boundary: pause before bookshelf.add dispatch; the presentation route scope is a controlled page/book identity.
test('stale detail admission after page or book change suppresses projection without cancelling Core intent',
  { skip: process.env['READER_HOST_TEST_TIER'] === 't0' ? 'requires real reader-cli (T1)' : false }, async (t) => {
    for (const scenario of ['page', 'book'] as const) {
      await t.test(scenario, async (t) => {
        // Real CLI: reader-cli owns source/catalog/chapter cache, preparation intent and shelf membership.
        // Controlled boundary: pause before bookshelf.add dispatch; scenario changes only the presentation page/book identity.
        const book: FixtureBook = {
          sourceId: 'source-add-stale', bookId: 'book-add-stale',
          title: 'Stale Admission Book', author: 'Author',
        };
        const rig = await openRealAddRig(t, `reader-add-stale-${scenario}-`, book);
        const gate = Promise.withResolvers<void>();
        const reached = Promise.withResolvers<void>();
        let paused = false;
        const { executor, commands } = createExecutor(rig.cli, {
          beforeDispatch: async (method) => {
            if (method === 'bookshelf.add' && !paused) {
              paused = true;
              reached.resolve();
              await gate.promise;
            }
          },
        });
        const coordinator = new BookAcquisitionCoordinator(executor as never,
          (capability: string): boolean => rig.cli.supportsCoreCapability(capability));
        t.after(() => coordinator.close());
        const captured = createCapturedAcquisitions(coordinator);
        const runtimeOwner = createOwnerRuntime(rig.cli, coordinator, rig.directory, captured.acquisitions);
        const owner = new BookshelfOperationOwner(runtimeOwner as never);
        const detailA = {
          sourceId: book.sourceId, bookId: book.bookId, title: book.title, author: book.author,
          coverUrl: '', intro: '', kind: 'novel', lastChapter: '',
        };
        const detailB = {
          ...detailA, bookId: 'book-add-stale-other', title: 'Other Detail Book',
        };
        const state = { route: 'detail', generation: 1, mounting: 1, retired: false, book: detailA };
        const membershipCalls: boolean[] = [];
        const failures: string[] = [];
        let refreshShelfCalls = 0;
        let refreshSearchCalls = 0;
        const scope = {
          owner: () => runtimeOwner,
          isCurrentOwner: (candidate: unknown): boolean => candidate === runtimeOwner,
          host: () => ({ operations: () => owner }),
          instance: () => 1,
          mounting: () => state.mounting,
          generation: () => state.generation,
          retired: () => state.retired,
          route: () => state.route,
          filter: () => ({ readingState: 'all', sourceKind: 'all' }),
          pickerInputAllowed: () => true,
          invalidate: () => {},
          refreshShelf: () => { refreshShelfCalls += 1; },
          apply: () => {},
          feedback: () => {},
          readSelection: async () => undefined,
          shelfProjection: () => ({}),
          readingActive: () => false,
          selectionMatches: async () => undefined,
          confirmRemoval: () => {},
          leaveSelection: () => {},
          finishSelection: () => {},
          detailBook: () => state.book,
          detailSession: () => undefined,
          inBookshelf: () => false,
          detailBlocked: () => false,
          setMembership: (value: boolean) => { membershipCalls.push(value); },
          refreshSearchMembership: () => { refreshSearchCalls += 1; },
          showFailure: (title: string, message: string) => { failures.push(`${title}:${message}`); },
          readRetainedImport: () => '',
          writeRetainedImport: () => {},
        };
        const presentation = new BookshelfMutationPresentation(scope as never, () => {});
        t.after(() => presentation.detach());
        presentation.mount(runtimeOwner as never);
        const identity = presentation.identity();
        presentation.request(identity);
        const operation = captured.current();
        assert.ok(operation !== undefined, 'stale detail add operation must start');
        try {
          await awaitDeterministicPause(reached.promise, operation, `stale ${scenario} bookshelf.add pause`);
          assert.equal(presentation.admission(detailA).adding, true);
          const addsBeforeNavigation = commandsMatching(commands, 'bookshelf.add');
          assert.equal(addsBeforeNavigation.length, 1);
          assert.equal(addsBeforeNavigation[0].dispatched, false);
          assertBookIdentity(addsBeforeNavigation[0].params, book);
          assert.equal(addsBeforeNavigation[0].params['requireReadable'], true);
          assert.equal(addsBeforeNavigation[0].params['preparationRevision'], 1);

          if (scenario === 'page') {
            state.route = 'bookshelf';
            state.generation = 2;
          } else {
            state.book = detailB;
            state.generation = 2;
          }
          assert.equal(presentation.isCurrent(identity), false);
          const commandCountBeforeCancel = commands.length;
          presentation.cancel(identity);
          presentation.cancel(presentation.identity());
          assert.equal(commands.length, commandCountBeforeCancel);
          assert.equal(commandsMatching(commands, 'reading.preparation', 'cancel').length, 0);

          await releaseGateAndSettle(gate, operation, `stale ${scenario} detail add settle`);
          await waitUntil(() => presentation.admission(detailA).confirmation === 'confirmed',
            'stale detail admission confirmation');
          const adds = commandsMatching(commands, 'bookshelf.add');
          assert.equal(adds.length, 1);
          assert.equal(adds[0].dispatched, true);
          assertBookIdentity(adds[0].params, book);
          assert.equal(commandsMatching(commands, 'reading.preparation', 'begin').length, 1);
          assert.equal(commandsMatching(commands, 'reading.preparation', 'cancel').length, 0);
          assert.equal(commandsMatching(commands, 'reading.preparation', 'status').length, 0);
          assert.equal(commandsMatching(commands, 'bookshelf.get').length, 0);
          assert.equal(commandsMatching(commands, 'reading.entry.prepare').length, 1);
          assert.equal(commandsMatching(commands, 'reading.entry.prepare')[0].dispatched, true);
          assert.deepEqual(membershipCalls, []);
          assert.equal(refreshShelfCalls, 0);
          assert.equal(refreshSearchCalls, 0);
          assert.deepEqual(failures, []);
          const staleAdmission = presentation.admission(detailA);
          assert.equal(staleAdmission.confirmation, 'confirmed');
          assert.equal(staleAdmission.membership, true);
          assert.equal(staleAdmission.adding, false);
          if (scenario === 'book') {
            const otherAdmission = presentation.admission(detailB);
            assert.equal(otherAdmission.confirmation, 'none');
            assert.equal(otherAdmission.membership, undefined);
            assert.equal(otherAdmission.key, '');
          }
          assert.equal(presentation.addRecovery(), undefined);
          assert.equal(await shelfHas(rig.cli, book), true);
          const committedIntent = await readIntent(rig.cli, book);
          assert.equal(committedIntent['state'], 'active');
          assert.equal(committedIntent['reason'], 'read');
          assert.equal(committedIntent['pendingAdd'] ?? null, null);
          assert.equal(committedIntent['revision'], 2);
          assertCommandsTargetOnly(commands, book);
        } finally {
          await releaseGateAndSettle(gate, operation, `stale ${scenario} detail cleanup`);
        }
      });
    }
  });

// Real CLI: reader-cli owns source/catalog/chapter cache, preparation intent and shelf membership.
// Controlled boundary: pause before the real bookshelf.add dispatch and keep the presentation identity current so user cancel is admitted.
for (const failFirstRead of [false, true]) {
  test(failFirstRead ? 'detail offers cancellation retry after the original add settles with unreadable membership' :
    'real Core cancel before bookshelf.add dispatch with a valid detail identity leaves the intent cancelled and shelf empty',
  { skip: process.env['READER_HOST_TEST_TIER'] === 't0' ? 'requires real reader-cli (T1)' : false }, async t => {
    const book: FixtureBook = {
      sourceId: 'source-add-dispatch-cancel', bookId: 'book-add-dispatch-cancel',
      title: 'Dispatch Cancel Book', author: 'Author',
    };
    const rig = await openRealAddRig(t, 'reader-add-dispatch-cancel-', book);
    const gate = Promise.withResolvers<void>();
    const reached = Promise.withResolvers<void>();
    let paused = false, failedRead = false;
    const { executor, commands } = createExecutor(rig.cli, {
      beforeDispatch: async (method) => {
        if (failFirstRead && !failedRead && method === 'bookshelf.get') {
          failedRead = true;
          throw new Error('FIRST_SHELF_READ_FAILED');
        }
        if (method === 'bookshelf.add' && !paused) {
          paused = true;
          reached.resolve();
          await gate.promise;
        }
      },
    });
    const coordinator = new BookAcquisitionCoordinator(executor as never,
      (capability: string): boolean => rig.cli.supportsCoreCapability(capability));
    t.after(() => coordinator.close());
    const captured = createCapturedAcquisitions(coordinator);
    const runtimeOwner = createOwnerRuntime(rig.cli, coordinator, rig.directory, captured.acquisitions);
    const owner = new BookshelfOperationOwner(runtimeOwner as never);
    const detail = {
      sourceId: book.sourceId, bookId: book.bookId, title: book.title, author: book.author,
      coverUrl: '', intro: '', kind: 'novel', lastChapter: '',
    };
    const state = { route: 'detail', generation: 1, mounting: 1, retired: false, book: detail };
    const membershipCalls: boolean[] = [];
    const failures: string[] = [];
    let refreshShelfCalls = 0;
    let refreshSearchCalls = 0;
    const scope = {
      owner: () => runtimeOwner,
      isCurrentOwner: (candidate: unknown): boolean => candidate === runtimeOwner,
      host: () => ({ operations: () => owner }),
      instance: () => 1,
      mounting: () => state.mounting,
      generation: () => state.generation,
      retired: () => state.retired,
      route: () => state.route,
      filter: () => ({ readingState: 'all', sourceKind: 'all' }),
      pickerInputAllowed: () => true,
      invalidate: () => {},
      refreshShelf: () => { refreshShelfCalls += 1; },
      apply: () => {},
      feedback: () => {},
      readSelection: async () => undefined,
      shelfProjection: () => ({}),
      readingActive: () => false,
      selectionMatches: async () => undefined,
      confirmRemoval: () => {},
      leaveSelection: () => {},
      finishSelection: () => {},
      detailBook: () => state.book,
      detailSession: () => undefined,
      inBookshelf: () => false,
      detailBlocked: () => false,
      setMembership: (value: boolean) => { membershipCalls.push(value); },
      refreshSearchMembership: () => { refreshSearchCalls += 1; },
      showFailure: (title: string, message: string) => { failures.push(`${title}:${message}`); },
      readRetainedImport: () => '',
      writeRetainedImport: () => {},
    };
    const presentation = new BookshelfMutationPresentation(scope as never, () => {});
    t.after(() => presentation.detach());
    presentation.mount(runtimeOwner as never);
    const identity = presentation.identity();
    presentation.request(identity);
    const operation = captured.current();
    assert.ok(operation !== undefined, 'dispatch cancel add operation must start');
    try {
      await awaitDeterministicPause(reached.promise, operation, 'bookshelf.add cancel pause');
      assert.equal(presentation.isCurrent(identity), true);
      assert.equal(presentation.admission(detail).adding, true);
      const pausedAdds = commandsMatching(commands, 'bookshelf.add');
      assert.equal(pausedAdds.length, 1);
      assert.equal(pausedAdds[0].dispatched, false);
      assertBookIdentity(pausedAdds[0].params, book);
      assert.equal(pausedAdds[0].params['requireReadable'], true);
      assert.equal(pausedAdds[0].params['preparationRevision'], 1);
      assert.equal(commandsMatching(commands, 'reading.entry.prepare').length, 1);
      assert.equal(commandsMatching(commands, 'reading.entry.prepare')[0].dispatched, true);

      presentation.cancel(identity);
      if (failFirstRead) {
        await waitUntil(() => failedRead && !presentation.admission(detail).cancelling, 'failed cancellation read');
        await releaseGateAndSettle(gate, operation, 'finish pending add before retry');
        await waitUntil(() => !presentation.admission(detail).adding, 'settled add');
        const notice = presentation.addRecovery();
        assert.ok(notice?.canRetry, 'detail must offer a way to resolve the unconfirmed cancellation');
        assert.match(notice.message, /FIRST_SHELF_READ_FAILED/);
        assert.deepEqual(membershipCalls, []);
        assert.equal(presentation.mutationEnabled(detail), false);
        presentation.request(identity);
        presentation.retryCancellation(identity, notice.generation - 1);
        state.generation += 1;
        presentation.retryCancellation(identity, notice.generation);
        assert.equal(commandsMatching(commands, 'bookshelf.get').length, 1);
        assert.equal(commandsMatching(commands, 'reading.preparation', 'status').length, 1);
        assert.equal(presentation.addRecovery()?.generation, notice.generation);
        const reopened = presentation.identity();
        presentation.retryCancellation(reopened, notice.generation);
        presentation.retryCancellation(reopened, notice.generation);
        await waitUntil(() => presentation.admission(detail).membership === false, 'retry after failed membership read');
        assert.equal(presentation.addRecovery(), undefined);
        assert.equal(presentation.mutationEnabled(detail), true);
        assert.deepEqual(membershipCalls, [false]);
        assert.equal(commandsMatching(commands, 'reading.preparation', 'cancel').length, 1);
        assert.equal(commandsMatching(commands, 'reading.preparation', 'status').length, 2);
        assert.deepEqual(commandsMatching(commands, 'bookshelf.get').map(c => c.dispatched), [false, true]);
        assert.deepEqual(commandsMatching(commands, 'bookshelf.add').map(c => c.dispatched), [false]);
        assert.equal(commandsMatching(commands, 'reading.entry.prepare').length, 1);
        assert.equal((await readIntent(rig.cli, book))['state'], 'cancelled');
        assert.equal(await shelfHas(rig.cli, book), false);
        assertCommandsTargetOnly(commands, book);
        return;
      }
      await waitUntil(() => {
        const snapshot = presentation.admission(detail);
        const gets = commandsMatching(commands, 'bookshelf.get');
        return snapshot.cancelling === false && snapshot.membership === false &&
          snapshot.message === '已取消加入书架' && gets.length === 1 && gets[0].dispatched;
      }, 'bookshelf.add pre-dispatch cancellation readback');
      const cancelCommands = commandsMatching(commands, 'reading.preparation', 'cancel');
      assert.equal(cancelCommands.length, 1);
      assert.equal(cancelCommands[0].dispatched, true);
      assertBookIdentity(cancelCommands[0].params, book);
      assert.equal(cancelCommands[0].params['revision'], 1);
      assert.equal(commandsMatching(commands, 'reading.preparation', 'status').length, 1);
      const gets = commandsMatching(commands, 'bookshelf.get');
      assert.equal(gets.length, 1);
      assert.equal(gets[0].dispatched, true);
      assertBookIdentity(gets[0].params, book);
      assert.equal(commandsMatching(commands, 'bookshelf.add').length, 1);
      assert.equal(commandsMatching(commands, 'bookshelf.add')[0].dispatched, false);
      assert.equal(commandsMatching(commands, 'reading.preparation', 'block').length, 0);
      const pendingCancelSnapshot = presentation.admission(detail);
      assert.equal(pendingCancelSnapshot.confirmation, 'none');
      assert.equal(pendingCancelSnapshot.membership, false);
      assert.equal(pendingCancelSnapshot.message, '已取消加入书架');
      assert.equal(pendingCancelSnapshot.adding, true);
      assert.equal(pendingCancelSnapshot.cancelling, false);
      assert.deepEqual(membershipCalls, [false]);
      assert.equal(refreshShelfCalls, 0);
      assert.equal(refreshSearchCalls, 0);
      assert.deepEqual(failures, []);
      const cancelledIntent = await readIntent(rig.cli, book);
      assert.equal(cancelledIntent['state'], 'cancelled');
      assert.equal(cancelledIntent['reason'], 'add');
      assert.equal(cancelledIntent['pendingAdd'] ?? null, null);
      assert.equal(await shelfHas(rig.cli, book), false);

      await releaseGateAndSettle(gate, operation, 'bookshelf.add cancel settle');
      await waitUntil(() => presentation.admission(detail).adding === false,
        'bookshelf.add cancel final admission');
      const finalAdds = commandsMatching(commands, 'bookshelf.add');
      assert.equal(finalAdds.length, 1);
      assert.equal(finalAdds[0].dispatched, false);
      assertBookIdentity(finalAdds[0].params, book);
      assert.equal(commandsMatching(commands, 'reading.preparation', 'cancel').length, 1);
      assert.equal(commandsMatching(commands, 'reading.preparation', 'status').length, 1);
      assert.equal(commandsMatching(commands, 'reading.preparation', 'block').length, 0);
      assert.equal(commandsMatching(commands, 'reading.entry.prepare').filter((command) => command.dispatched).length, 1);
      const finalSnapshot = presentation.admission(detail);
      assert.equal(finalSnapshot.confirmation, 'none');
      assert.equal(finalSnapshot.membership, false);
      assert.equal(finalSnapshot.message, '已取消加入书架');
      assert.equal(finalSnapshot.adding, false);
      assert.equal(finalSnapshot.cancelling, false);
      assert.deepEqual(membershipCalls, [false, false]);
      assert.equal(refreshShelfCalls, 0);
      assert.equal(refreshSearchCalls, 0);
      assert.deepEqual(failures, []);
      assert.equal(presentation.addRecovery(), undefined);
      assert.equal(await shelfHas(rig.cli, book), false);
      const finalIntent = await readIntent(rig.cli, book);
      assert.equal(finalIntent['state'], 'cancelled');
      assert.equal(finalIntent['reason'], 'add');
      assert.equal(finalIntent['pendingAdd'] ?? null, null);
      assertCommandsTargetOnly(commands, book);
    } finally {
      await releaseGateAndSettle(gate, operation, 'bookshelf.add cancel cleanup');
    }
  });
}
