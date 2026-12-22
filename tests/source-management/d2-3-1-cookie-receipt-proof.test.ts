import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ARKTS_UTIL_STUB,
  STRICT_HILOG_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub(),
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(r) { return r?._alive !== false; } }',
    '/ReaderRuntimeIdentity': 'export function isCurrentRuntimeOwner(r) { return r?._alive !== false; }',
    '/ReaderRuntimePort': `
      export function isCurrentRuntimeRequestPort(r) { return r?._alive !== false; }
      export function currentRuntimeRequestPort() { return {}; }
    `,
    '/ReaderUIVerificationProbe': 'export const ReaderUIVerificationProbe = { enabled() { return false; } };',
  },
});

const { RulesMutationOwner } =
  await import('../../entry/src/main/ets/features/settings/application/RulesManagementGateway.ts');

after(() => {
  hooks.deregister();
});

const COOKIE_FILE = 'reader-source-cookie-cleanup-v1.json';
const FINGERPRINT = 'a'.repeat(64);
const SOURCE_ID = 'https://d231.example/';

function createEnv(prefix: string, operationId: string, sequence: number): {
  root: string;
  filesDir: string;
  cookiePath: string;
  cleanup: () => void;
} {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const filesDir = join(root, 'host-files');
  mkdirSync(filesDir, { recursive: true });
  const cookiePath = join(filesDir, COOKIE_FILE);
  writeFileSync(cookiePath, JSON.stringify({
    operationId,
    sequence,
    method: 'source.delete',
    sourceIds: [SOURCE_ID],
  }), 'utf8');
  return {
    root,
    filesDir,
    cookiePath,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

test('D2-3.1: superseded persisted source.delete with missing exact receipt must never wipe cookies or confirm', async (t) => {
  const opId = 'op-d231-superseded/3';
  const env = createEnv('d231-superseded-', opId, 3);
  t.after(env.cleanup);

  let applyCalls = 0;
  let clearedCookies = 0;
  const runtime = {
    _alive: true,
    getUIAbilityContext: () => ({ filesDir: env.filesDir }),
    supportsCoreCapability: (cap: string) =>
      cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.source-management.v1',
    async request(method: string) {
      if (method === 'rules.mutation.apply') {
        applyCalls += 1;
        throw new Error('apply must not be called when head surpassed sequence');
      }
      if (method === 'rules.mutation.query') {
        return {
          type: 'result',
          protocolVersion: 1,
          requestId: 'q1',
          deliveryId: 'd1',
          data: {
            head: { operationId: 'other-op/5', sequence: 5, payloadFingerprint: FINGERPRINT },
            receipt: null,
          },
        };
      }
      throw new Error(`unexpected method ${method}`);
    },
  };

  const owner = RulesMutationOwner.forRuntime(runtime as never);
  const snap = await owner.recoverOriginal(
    () => true,
    () => { throw new Error('qualify must not run without applied receipt'); },
    true,
    'source-management',
    async () => { clearedCookies += 1; return true; },
    opId,
  );

  assert.equal(clearedCookies, 0, 'cookies must never be wiped when deletion receipt is missing');
  assert.equal(applyCalls, 0);
  assert.equal(snap.blocked, false, 'superseded cookie-only record must not brick future writes');
  assert.equal(snap.canRetryOriginal, false);
  assert.equal(snap.confirmation, 'undispatched');
  assert.match(snap.message, /删除回执缺失/);
  const quarantined = readdirSync(env.filesDir).filter((name) => name.startsWith(`${COOKIE_FILE}.corrupt-`));
  assert.equal(quarantined.length, 1, 'persisted proof must be quarantined for inspection');
  assert.ok(readFileSync(join(env.filesDir, quarantined[0]), 'utf8').includes(opId), 'quarantined proof must retain opId');
});

test('D2-3.1: RulesMutationOwner.run() writes dispatching (not cleanup) proof before apply and does not deadlock if post-cleanup clear fails', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'd231-run-'));
  const filesDir = join(root, 'host-files');
  mkdirSync(filesDir, { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const cookiePath = join(filesDir, COOKIE_FILE);
  let preApplyProof: Record<string, unknown> | undefined;
  let seq = 0;
  const runtime = {
    _alive: true,
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: (cap: string) =>
      cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.source-management.v1',
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'rules.mutation.query') {
        return {
          type: 'result', protocolVersion: 1, requestId: 'q', deliveryId: 'd',
          data: {
            head: seq === 0 ? null : { operationId: `prev/${seq}`, sequence: seq, payloadFingerprint: FINGERPRINT },
            receipt: null,
          },
        };
      }
      if (method === 'rules.mutation.apply') {
        if (existsSync(cookiePath)) {
          preApplyProof = JSON.parse(readFileSync(cookiePath, 'utf8')) as Record<string, unknown>;
        }
        seq = params['sequence'] as number;
        return {
          type: 'result', protocolVersion: 1, requestId: 'a', deliveryId: 'd',
          data: {
            binding: {
              operationId: params['operationId'],
              sequence: seq,
              payloadFingerprint: FINGERPRINT,
            },
            method: 'source.delete',
            ackFingerprint: FINGERPRINT,
            outcome: 'applied',
            data: { deleted: 1 },
          },
        };
      }
      throw new Error(`unexpected method ${method}`);
    },
  };

  const owner = RulesMutationOwner.forRuntime(runtime as never);
  let cleanupRan = false;
  const result = await owner.run(
    '删除书源',
    () => true,
    async (request, confirmed) => {
      const ev = await request('source.delete', { sourceIds: [SOURCE_ID] });
      confirmed();
      return ev.data;
    },
    undefined,
    async () => {
      cleanupRan = true;
      // Inject post-cleanup proof clear failure by replacing the cookie path with a directory.
      rmSync(cookiePath, { force: true });
      mkdirSync(cookiePath, { recursive: true });
      return true;
    },
  );
  assert.ok(preApplyProof !== undefined, 'must persist dispatching proof before rules.mutation.apply');
  assert.equal(preApplyProof['stage'], 'dispatching', 'pre-apply proof must be dispatching, never cleanup');
  assert.deepEqual(preApplyProof['sourceIds'], [SOURCE_ID]);
  assert.equal(cleanupRan, true);
  assert.equal(result['deleted'], 1);
  const snap = owner.snapshot();
  assert.equal(snap.confirmation, 'confirmed');
  assert.equal(snap.blocked, false, 'post-cleanup proof clear failure must never permanently deadlock writes');
  assert.equal(snap.canRetryOriginal, false);
});

test('D2-3.1: empty receipt in flight keeps original proof without wiping cookies; rejected clears proof without wiping', async (t) => {
  const opId = 'op-d231-inflight/2';
  const env = createEnv('d231-inflight-', opId, 2);
  t.after(env.cleanup);

  let mode: 'empty' | 'rejected' = 'empty';
  let clearedCookies = 0;
  const runtime = {
    _alive: true,
    getUIAbilityContext: () => ({ filesDir: env.filesDir }),
    supportsCoreCapability: (cap: string) =>
      cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.source-management.v1',
    async request(method: string) {
      if (method === 'rules.mutation.query') {
        if (mode === 'empty') {
          return {
            type: 'result', protocolVersion: 1, requestId: 'q1', deliveryId: 'd1',
            data: {
              head: { operationId: 'prev-op/1', sequence: 1, payloadFingerprint: FINGERPRINT },
              receipt: null,
            },
          };
        }
        return {
          type: 'result', protocolVersion: 1, requestId: 'q2', deliveryId: 'd2',
          data: {
            head: { operationId: opId, sequence: 2, payloadFingerprint: FINGERPRINT },
            receipt: {
              binding: { operationId: opId, sequence: 2, payloadFingerprint: FINGERPRINT },
              method: 'source.delete',
              ackFingerprint: FINGERPRINT,
              outcome: 'rejected',
              data: { message: 'source locked' },
            },
          },
        };
      }
      throw new Error(`unexpected method ${method}`);
    },
  };

  const owner = RulesMutationOwner.forRuntime(runtime as never);
  const inflight = await owner.recoverOriginal(
    () => true,
    () => { throw new Error('qualify must not run'); },
    false,
    'source-management',
    async () => { clearedCookies += 1; return true; },
    opId,
  );
  assert.equal(clearedCookies, 0);
  assert.equal(inflight.blocked, true);
  assert.equal(inflight.canRetryOriginal, true);
  assert.ok(readFileSync(env.cookiePath, 'utf8').includes(opId));

  mode = 'rejected';
  const rejected = await owner.recoverOriginal(
    () => true,
    () => { throw new Error('qualify must not run'); },
    true,
    'source-management',
    async () => { clearedCookies += 1; return true; },
    opId,
  );
  assert.equal(clearedCookies, 0);
  assert.equal(rejected.blocked, false);
  assert.equal(rejected.confirmation, 'undispatched');
  assert.equal(readFileSync(env.cookiePath, 'utf8'), '');
});

test('D2-3.1: after applied receipt, cleanup failure retries only cleanup without re-applying', async (t) => {
  const opId = 'op-d231-cleanup-retry/4';
  const env = createEnv('d231-cleanup-', opId, 4);
  t.after(env.cleanup);

  let applyCalls = 0;
  let cleanupCalls = 0;
  let failCleanup = true;
  const runtime = {
    _alive: true,
    getUIAbilityContext: () => ({ filesDir: env.filesDir }),
    supportsCoreCapability: (cap: string) =>
      cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.source-management.v1',
    async request(method: string) {
      if (method === 'rules.mutation.apply') {
        applyCalls += 1;
        throw new Error('must never re-apply after applied receipt');
      }
      if (method === 'rules.mutation.query') {
        return {
          type: 'result', protocolVersion: 1, requestId: 'q1', deliveryId: 'd1',
          data: {
            head: { operationId: opId, sequence: 4, payloadFingerprint: FINGERPRINT },
            receipt: {
              binding: { operationId: opId, sequence: 4, payloadFingerprint: FINGERPRINT },
              method: 'source.delete',
              ackFingerprint: FINGERPRINT,
              outcome: 'applied',
              data: { deleted: 1 },
            },
          },
        };
      }
      throw new Error(`unexpected method ${method}`);
    },
  };

  const owner = RulesMutationOwner.forRuntime(runtime as never);
  const first = await owner.recoverOriginal(
    () => true,
    () => {},
    true,
    'source-management',
    async () => { cleanupCalls += 1; if (failCleanup) throw new Error('cookie host busy'); return true; },
    opId,
  );
  assert.equal(applyCalls, 0);
  assert.equal(cleanupCalls, 1);
  assert.equal(first.blocked, true);
  assert.equal(first.confirmation, 'confirmed');
  assert.equal(first.writeStage, 'cleanup');
  assert.ok(readFileSync(env.cookiePath, 'utf8').includes(opId));

  failCleanup = false;
  const second = await owner.recoverOriginal(
    () => true,
    () => {},
    true,
    'source-management',
    async () => { cleanupCalls += 1; return true; },
    opId,
  );
  assert.equal(applyCalls, 0);
  assert.equal(cleanupCalls, 2);
  assert.equal(second.blocked, false);
  assert.equal(second.confirmation, 'confirmed');
  assert.equal(readFileSync(env.cookiePath, 'utf8'), '');
});
