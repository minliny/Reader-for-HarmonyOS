import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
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
    '/BookRequestScheduler': 'export class BookRequestNotDispatchedError extends Error {}',
  },
});

const { SourceGateway } =
  await import('../../entry/src/main/ets/features/source/application/SourceGateway.ts');
const { RulesMutationOwner } =
  await import('../../entry/src/main/ets/features/settings/application/RulesManagementGateway.ts');

after(() => {
  hooks.deregister();
});

test('disabling and re-enabling a source via real Core preserves login cookies while deletion clears them', async () => {
  const root = mkdtempSync(join(tmpdir(), 'reader-source-cookie-policy-'));
  const filesDir = join(root, 'host-files');
  const dataDirectory = join(root, 'core-data');
  mkdirSync(filesDir, { recursive: true });
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;

  try {
    cli = await createRealCoreCliRuntime({ dataDirectory, filesDir });
    const activeCli = cli;
    const sourceId = 'https://login-source.example/';
    await activeCli.request('source.import', {
      sourceId,
      bookSource: {
        bookSourceName: 'Login Source',
        bookSourceUrl: sourceId,
        loginUrl: 'https://login-source.example/login',
        enabled: true,
      },
    });

    const clearedCookies: string[] = [];
    let failNextCookieClear = false;
    const runtime = {
      _alive: true,
      getUIAbilityContext: () => ({ filesDir }),
      supportsCoreCapability: (cap: string) =>
        cap === 'rules.mutation.exact.v1' ||
        cap === 'rules.mutation.source-management.v1' ||
        cap === 'source.list.summary.v1',
      sourceHost: {
        clearSourceCookieSession: async (id: string) => {
          if (failNextCookieClear) {
            throw new Error('transient cookie failure');
          }
          clearedCookies.push(id);
        },
        takeSourceHttpDiagnostics: () => [],
      },
      request: (method: string, params: Record<string, unknown>, opts?: unknown) =>
        activeCli.request(method, params, opts as never),
    };

    const gateway = new SourceGateway(runtime as never);
    const cookiePath = join(filesDir, 'reader-source-cookie-cleanup-v1.json');

    // Disabling must preserve cookies and must not write cleanup recovery state.
    await gateway.updateSource(sourceId, { enabled: false }, () => true);
    assert.deepEqual(clearedCookies, []);
    assert.equal(gateway.originalMutationSnapshot()?.blocked, false);

    // Re-enabling preserves cookies as well.
    await gateway.updateSource(sourceId, { enabled: true }, () => true);
    assert.deepEqual(clearedCookies, []);

    // Deleting a source still enforces persisted cookie cleanup and recovers after failure.
    failNextCookieClear = true;
    const blockedDelete = await gateway.deleteSources([sourceId], () => true);
    assert.equal(blockedDelete.deletedCount, 1);
    assert.equal(blockedDelete.cookieCleanupFailures, 1);
    assert.equal(gateway.originalMutationSnapshot()?.blocked, true);
    const persisted = JSON.parse(readFileSync(cookiePath, 'utf8')) as { method?: string; sourceIds?: string[] };
    assert.equal(persisted.method, 'source.delete');
    assert.deepEqual(persisted.sourceIds, [sourceId]);

    failNextCookieClear = false;
    const recovered = await gateway.recoverOriginalSource(() => true, true);
    assert.equal(recovered?.blocked, false);
    assert.deepEqual(clearedCookies, [sourceId]);
    assert.equal(readFileSync(cookiePath, 'utf8'), '');
  } finally {
    await cli?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('stale pre-upgrade source.update cookie cleanup file is drained cleanly without clearing cookies or blocking writes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'reader-source-cookie-drain-'));
  const filesDir = join(root, 'host-files');
  const dataDirectory = join(root, 'core-data');
  mkdirSync(filesDir, { recursive: true });
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;

  try {
    cli = await createRealCoreCliRuntime({ dataDirectory, filesDir });
    const activeCli = cli;
    const cookiePath = join(filesDir, 'reader-source-cookie-cleanup-v1.json');
    writeFileSync(cookiePath, JSON.stringify({
      operationId: 'legacy-op/1',
      sequence: 1,
      method: 'source.update',
      sourceIds: ['https://stale-disable.example/'],
    }));

    const clearedCookies: string[] = [];
    const runtime = {
      _alive: true,
      getUIAbilityContext: () => ({ filesDir }),
      supportsCoreCapability: (cap: string) =>
        cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.source-management.v1',
      sourceHost: {
        clearSourceCookieSession: async (id: string) => { clearedCookies.push(id); },
      },
      request: (method: string, params: Record<string, unknown>, opts?: unknown) =>
        activeCli.request(method, params, opts as never),
    };

    const owner = RulesMutationOwner.forRuntime(runtime as never);
    assert.equal(await owner.hasPendingCookieCleanup(), false);
    assert.equal(await owner.hasPendingPersistedRecovery(), false);
    assert.equal(owner.snapshot().blocked, false);
    assert.equal(readFileSync(cookiePath, 'utf8'), '');
    assert.deepEqual(clearedCookies, []);
  } finally {
    await cli?.close();
    rmSync(root, { recursive: true, force: true });
  }
});
