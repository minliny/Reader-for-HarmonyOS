import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { BookRequestOptions } from '../../entry/src/main/ets/app/BookRequestScheduler.ts';
import type { LocalReadingAnchor, LocalReadingProgress } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { ReadingEntryPreparationsPort } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import type { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_SHA256_CRYPTO_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
  },
});
export const { BookRequestNotDispatchedError } = await import('../../entry/src/main/ets/app/BookRequestScheduler.ts');
export const { RemoteReadingGatewayError } = await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
export const { ReadingPositionGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingPositionGateway.ts');
export const { ReadingSessionProgressOwner } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts');
export const { drainLegacyReadingProgress, ReadingLegacyProgressDrain } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingLegacyProgressDrain.ts');
export const { ReaderCoreRequestError } = await import('@reader/core-harmony');
hooks.deregister();

export const identity = { sourceId: 'src-1', bookId: 'book-windows' };
export const layout = { viewportWidth: 360, viewportHeight: 780, fontScale: 1 };

export function anchor(chapterIndex: number, chapterOffset: number, chapterProgress: number): LocalReadingAnchor {
  return { chapterIndex, chapterOffset, chapterProgress };
}

export type Cli = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;

export async function openProgressCli(t: TestContext, openCli: typeof createRealCoreCliRuntime) {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-progress-state-'));
  let cli: Cli | undefined;
  t.after(async () => {
    await cli?.close();
    await rm(dataDirectory, { recursive: true, force: true });
  });
  const open = async () => {
    cli = await openCli({ dataDirectory, ErrorClass: ReaderCoreRequestError });
    return cli;
  };
  await open();
  return {
    get cli() {
      assert.ok(cli);
      return cli;
    },
    async reopen() {
      const previousPid = cli?.sessionPid;
      assert.equal(typeof previousPid, 'number');
      await cli?.close();
      const renewed = await open();
      assert.equal(typeof renewed.sessionPid, 'number');
      assert.notEqual(renewed.sessionPid, previousPid);
      return renewed;
    },
  };
}

export async function importPositionBook(cli: Cli): Promise<string> {
  const text = Array.from({ length: 5 }, (_, index) =>
    `第${['一', '二', '三', '四', '五'][index]}章 阅读
${'这是测试正文。'.repeat(30)}`).join('\n');
  const bytes = Buffer.from(text);
  const bookId = `local:${createHash('sha256').update(bytes).digest('hex')}`;
  await cli.request('local_book.import', { bookId, bytesBase64: bytes.toString('base64'), fileName: 'progress.txt' });
  return bookId;
}

type ProgressRow = LocalReadingProgress & { progressRevision: string };

export async function readRow(cli: Cli, book = identity): Promise<ProgressRow> {
  const { data } = await cli.request('reading.progress.get', book);
  assert.equal(data.found, true);
  assert.ok(typeof data.progressRevision === 'string' && data.progressRevision.length > 0);
  return { ...(data.progress as LocalReadingProgress), progressRevision: data.progressRevision };
}

export async function createProgressRuntime(t: TestContext, openCli: typeof createRealCoreCliRuntime) {
  let owner: InstanceType<typeof ReadingSessionProgressOwner> | undefined;
  // Register before the CLI cleanup so no scheduled owner retry can outlive its transport.
  t.after(() => owner?.retire());
  const storage = await openProgressCli(t, openCli);
  let lane: Promise<void> = Promise.resolve();
  const requests: Array<{ method: string; params: JsonObject }> = [];
  const rig = {
    requests,
    storage,
    holdRead: () => Promise.resolve(),
    beforeDispatch: undefined as ((method: string, params: JsonObject) => void) | undefined,
    update: (params: JsonObject): Promise<ReaderCoreResultEvent> => commit(params),
    query: (params: JsonObject): Promise<ReaderCoreResultEvent> =>
      storage.cli.request('reading.progress.operation.query', params),
    async setPosition(next: LocalReadingAnchor & { updatedAt?: number }) {
      const { data } = await storage.cli.request('reading.progress.update', {
        ...identity, chapterIndex: next.chapterIndex, chapterOffset: next.chapterOffset,
        chapterProgress: next.chapterProgress, updatedAt: next.updatedAt ?? Math.floor(Date.now() / 1000),
      });
      const row = await readRow(storage.cli);
      assert.equal(row.progressRevision, data.progressRevision);
      assert.equal(row.chapterIndex, next.chapterIndex);
      assert.equal(row.chapterOffset, next.chapterOffset);
      assert.equal(row.chapterProgress, next.chapterProgress);
      return row;
    },
    position: () => readRow(storage.cli),
    async receiptStatus(operationId: unknown) {
      const { data } = await storage.cli.request('reading.progress.operation.query', { ...identity, operationId });
      return data.status;
    },
    async republish() {
      const { data: { manifest, payload } } = await storage.cli.request('runtime.storage.export');
      const { data } = await storage.cli.request('runtime.storage.apply', { manifest, payload });
      assert.equal(data.applied, true);
    },
  };
  function commit(params: JsonObject): Promise<ReaderCoreResultEvent> {
    if (params.transactionId === undefined) {
      assert.ok(typeof params.operationId === 'string' && params.operationId.length > 0,
        'ordinary progress updates require their Host operation identity');
    }
    return storage.cli.request('reading.progress.update', params);
  }
  const initial = await rig.setPosition({ ...anchor(1, 10, 0.1), updatedAt: 100 });
  const preparations = {
    captureContentValidity: () => () => true,
  } as ReadingEntryPreparationsPort;
  const runtime = {
    readingEntryPreparations: () => preparations,
    supportsCoreCapability: (capability: string) => storage.cli.supportsCoreCapability(capability),
    async request(method: string, params: JsonObject, options?: BookRequestOptions) {
      if (options?.canDispatch?.() === false) throw new BookRequestNotDispatchedError('retired before dispatch');
      requests.push({ method, params: structuredClone(params) });
      rig.beforeDispatch?.(method, params);
      options?.onDispatch?.();
      if (method === 'reading.progress.get') {
        await rig.holdRead();
        return storage.cli.request(method, params);
      }
      if (method === 'reading.progress.update') return rig.update(params);
      if (method === 'reading.progress.operation.query') return rig.query(params);
      assert.fail(`Unexpected method ${method}`);
    },
  } as unknown as ReadingGatewayRuntime;
  const serialize = (operation: () => Promise<void>) => {
    const run = lane.then(operation);
    lane = run.then(() => undefined, () => undefined);
    return run;
  };
  owner = new ReadingSessionProgressOwner(runtime, identity.sourceId, identity.bookId, serialize);
  return {
    runtime,
    preparations,
    commit,
    rig,
    initial,
    owner,
    updates: () => requests.filter(({ method }) => method === 'reading.progress.update').map(({ params }) => params),
    queries: () => requests.filter(({ method }) => method === 'reading.progress.operation.query').map(({ params }) => params),
  };
}
