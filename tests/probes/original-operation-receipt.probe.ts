import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'random' }),
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '../../../app/ReaderRuntimeOwner': `export class ReaderRuntimeOwner {
      static isCurrent(owner) { return owner.__retired !== true; }
    }`,
    '../../../app/BundledBookSourceSupply': `import { createHash } from 'node:crypto';
      export async function sha256Hex(value) { return createHash('sha256').update(value).digest('hex'); }`,
  },
});
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
const { BookshelfManagementGateway } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementGateway.ts');
hooks.deregister();

const APPLY = 'bookshelf.management.mutation.apply';
const QUERY = 'bookshelf.management.mutation.query';

async function withCore(fn: (ctx: {
  filesDir: string;
  cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>;
}) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'reader-probe-orig-op-'));
  const filesDir = join(root, 'host');
  const dataDirectory = join(root, 'core');
  await Promise.all([mkdir(filesDir, { recursive: true }), mkdir(dataDirectory, { recursive: true })]);
  const cli = await createRealCoreCliRuntime({ dataDirectory, filesDir, ErrorClass: ReaderCoreRequestError as never });
  try {
    await fn({ filesDir, cli });
  } finally {
    await cli.close();
    await rm(root, { recursive: true, force: true });
  }
}

function makeOwner(filesDir: string, cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>, overrides: {
  request?: typeof cli.request;
  releaseAsset?: (bookId: string) => Promise<void>;
} = {}) {
  return {
    __retired: false,
    getUIAbilityContext: () => ({ filesDir }),
    currentLibraryActivationChecker: () => () => true,
    isLibraryReplacementInProgress: () => false,
    supportsCoreCapability: () => true,
    trackLibraryOperation: () => {},
    releaseLocalBookAsset: overrides.releaseAsset ?? (async (_bookId: string, _orig?: () => boolean, beforeUnlink?: () => Promise<boolean>) => {
      if (beforeUnlink !== undefined && !(await beforeUnlink())) return;
    }),
    request: overrides.request ?? cli.request,
  } as unknown as ReaderRuntimeOwner;
}

test('[REFUTED-INFERENCE][GREEN-CONTROL] original operation: real Core empty query during transport pause preserves canApplySameOriginal and applies original once', async () => {
  await withCore(async ({ filesDir, cli }) => {
    const owner = makeOwner(filesDir, cli);
    const gw = new BookshelfManagementGateway(owner);

    // Operation 1: create group to advance head to sequence=1.
    const ev1 = new ReaderWriteEvidence();
    await gw.write('book-group.create', { groupName: 'G1', order: 0 }, ev1, () => true);

    // Operation 2: prepare manually against real Core to inspect pre-dispatch, paused-in-transport, and released states.
    const op2Id = '11111111-1111-4111-8111-111111111111/2';
    const op2Params: JsonObject = {
      operationId: op2Id,
      sequence: 2,
      mutation: { method: 'book-group.create', params: { groupName: 'G2', order: 1 } },
    };

    const qBefore = (await cli.request(QUERY, { operationId: op2Id, expected: op2Params })).data;
    assert.equal((qBefore['head'] as JsonObject)['sequence'], 1);
    assert.equal(qBefore['receipt'], null);
    assert.equal(qBefore['canApplySameOriginal'], true);

    // Simulate host accepted & paused at transport boundary before forwarding to Core.
    const dispatchGate = Promise.withResolvers<void>();
    const dispatchEntered = Promise.withResolvers<void>();
    let notified = false;
    const applyTask = (async () => {
      notified = true;
      dispatchEntered.resolve();
      await dispatchGate.promise;
      return cli.request(APPLY, op2Params);
    })();
    await dispatchEntered.promise;
    const qPaused = (await cli.request(QUERY, { operationId: op2Id, expected: op2Params })).data;
    assert.equal(notified, true);
    assert.equal((qPaused['head'] as JsonObject)['sequence'], 1, 'paused in-flight request still shows head=1');
    assert.equal(qPaused['receipt'], null, 'paused in-flight request shows receipt=null (unknown, not undispatched)');
    assert.equal(qPaused['canApplySameOriginal'], true, 'real Core permits original request');

    // Release the exact original request without retry.
    dispatchGate.resolve();
    const applied = await applyTask;
    assert.equal((applied.data['receipt'] ?? applied.data)['outcome'], 'applied');
    const qAfter = (await cli.request(QUERY, { operationId: op2Id, expected: op2Params })).data;
    assert.equal((qAfter['head'] as JsonObject)['sequence'], 2);
    assert.equal((qAfter['receipt'] as JsonObject)['outcome'], 'applied');
    assert.equal(qAfter['canApplySameOriginal'], true);
  });
});

test('[GREEN-CONTROL] original operation: rejection settles cleanly with zero local deletion', async () => {
  await withCore(async ({ filesDir, cli }) => {
    let released = 0;
    const owner = makeOwner(filesDir, cli, {
      releaseAsset: async () => { released += 1; },
    });
    const gw = new BookshelfManagementGateway(owner);
    const ev = new ReaderWriteEvidence();
    // Removing a non-existent book or invalid group update yields deterministic rejection.
    await assert.rejects(() =>
      gw.write('book-group.update', { groupId: 999999, groupName: 'Missing' }, ev, () => true),
    );
    assert.equal(released, 0, 'rejected mutation must cause zero local asset deletion');
  });
});

test('[GREEN-CONTROL] original operation: cleanup failure keeps confirmed receipt and exact same-original continuation never re-runs Core apply', async () => {
  await withCore(async ({ filesDir, cli }) => {
    const text = Buffer.from('第一章 标题\n正文内容。', 'utf8');
    const bookId = `local:${(await import('node:crypto')).createHash('sha256').update(text).digest('hex')}`;
    await cli.request('local_book.import', { bookId, bytesBase64: text.toString('base64'), fileName: 'probe.txt' });
    await cli.request('bookshelf.add', { sourceId: 'local', bookId, title: 'Probe', author: 'A' });

    let applyCalls = 0;
    let failCleanup = true;
    let releaseCalls = 0;
    const owner = makeOwner(filesDir, cli, {
      releaseAsset: async () => {
        releaseCalls += 1;
        if (failCleanup) throw new Error('INJECTED_CLEANUP_FAILURE');
      },
      request: async (method, params, options) => {
        if (method === APPLY) applyCalls += 1;
        return cli.request(method, params, options);
      },
    });
    const gw = new BookshelfManagementGateway(owner);
    const ev = new ReaderWriteEvidence();
    await assert.rejects(
      () => gw.write('bookshelf.remove', { sourceId: 'local', bookId }, ev, () => true),
      /INJECTED_CLEANUP_FAILURE/,
    );
    assert.equal(applyCalls, 1);
    const pending = gw.mutationSnapshot('removal');
    assert.equal(pending.confirmation, 'confirmed');
    assert.equal(pending.blocked, true);
    assert.equal(pending.canContinueOriginal, true);

    // Retry exact same original continuation -> must retry cleanup ONLY, never re-send APPLY.
    failCleanup = false;
    const settled = await gw.recoverWrites(() => true, {
      operationId: pending.operationId!,
      method: pending.method!,
    }, 'removal');
    assert.equal(applyCalls, 1, 'continuation after cleanup failure must NOT re-run Core apply');
    assert.equal(releaseCalls, 2, 'cleanup retry must invoke releaseLocalBookAsset again');
    assert.equal(settled.blocked, false);
    assert.equal(settled.confirmation, 'confirmed');
  });
});

test('[GREEN-CONTROL] original operation: BookshelfManagementGateway keeps exact same operationId and sequence on empty-receipt continuation (no bad reorder/re-issue caller)', async () => {
  await withCore(async ({ filesDir, cli }) => {
    const applyPayloads: JsonObject[] = [];
    let dropFirstApplyResponse = true;
    const owner = makeOwner(filesDir, cli, {
      request: async (method, params, options) => {
        if (method === APPLY) {
          applyPayloads.push(params);
          if (dropFirstApplyResponse) {
            dropFirstApplyResponse = false;
            (options as { onDispatch?: () => void } | undefined)?.onDispatch?.();
            throw new Error('TRANSPORT_DROPPED_AFTER_DISPATCH');
          }
        }
        return cli.request(method, params, options);
      },
    });
    const gw = new BookshelfManagementGateway(owner);
    const ev = new ReaderWriteEvidence();
    await assert.rejects(
      () => gw.write('book-group.create', { groupName: 'Exact', order: 0 }, ev, () => true),
      /TRANSPORT_DROPPED_AFTER_DISPATCH/,
    );
    const pending = gw.mutationSnapshot('group');
    assert.equal(pending.confirmation, 'unknown');
    assert.equal(pending.blocked, true);
    const settled = await gw.recoverWrites(() => true, {
      operationId: pending.operationId!,
      method: pending.method!,
    });
    assert.equal(settled.confirmation, 'confirmed');
    assert.equal(applyPayloads.length, 2);
    assert.equal(applyPayloads[1]['operationId'], applyPayloads[0]['operationId'], 'continuation must keep exact operationId');
    assert.equal(applyPayloads[1]['sequence'], applyPayloads[0]['sequence'], 'continuation must keep exact sequence');
  });
});
