import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  STRICT_SHA256_CRYPTO_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 512 * 1024 * 1024; } };',
    '@ohos.file.fileuri': 'export default { FileUri: class { constructor(uri) { this.name = uri.split("/").pop() || ""; } } };',
    '@ohos.file.picker': 'export default { DocumentSelectOptions: class {}, DocumentViewPicker: class {} };',
    '@ohos.app.ability.common': 'export default {};',
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.zlib': 'export default { async compressFile() {}, async decompressFile() {} };',
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
  },
  suffixes: { '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}' },
});
const { LocalRecoveryGateway } =
  await import('../../entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts');
const { sealPlainRecoveryFile } = await import('../../entry/src/main/ets/platform/backup/LocalRecoveryFile.ts');
const { resolveCoreRecoveryPassphrase } = await import('../../entry/src/main/ets/common/LocalRecoveryFormat.ts');
hooks.deregister();

type Runtime = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;

async function exportPackage(runtime: Runtime, password: string) {
  const { data } = await runtime.request('library.package.export', { password });
  const { content, packageSha256 } = data;
  assert.equal(typeof content, 'string');
  assert.equal(packageSha256, createHash('sha256').update(content).digest('hex'));
  return { content, packageSha256: packageSha256 as string };
}

test('Arch-1: committedCurrent resumePackage still runs reconcileLibraryActivationFence(true) before finishing journal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-arch1-committed-fence-'));
  const recoveryDir = join(root, 'reader-local-recovery');
  const dataDirectory = join(root, 'target-core');
  let source: Runtime | undefined;
  let target: Runtime | undefined;
  try {
    await mkdir(recoveryDir, { recursive: true });
    const password = resolveCoreRecoveryPassphrase('');
    source = await createRealCoreCliRuntime({ dataDirectory: join(root, 'source-core') });
    await source.request('bookshelf.add', { sourceId: 'arch1', bookId: 'imported', title: 'Imported', author: '' });
    const archive = await exportPackage(source, password);
    await source.close();

    target = await createRealCoreCliRuntime({ dataDirectory, filesDir: root });
    const rollback = await exportPackage(target, password);
    const operationId = 'quarantined-v1-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const binding = { operationId, packageSha256: archive.packageSha256 };
    assert.equal((await target.request('library.package.restore.status', binding)).data['status'], 'missing');
    const applied = await target.request('library.package.restore.apply', {
      ...binding, content: archive.content, password, quarantineRestoredRules: true,
    });
    assert.deepEqual(applied.data, { ...binding, status: 'committedCurrent' });

    const header = new TextEncoder().encode(JSON.stringify({ ...archive, rows: [] }));
    const lenPrefix = new Uint8Array(4);
    new DataView(lenPrefix.buffer).setUint32(0, header.byteLength);
    const packagePath = join(recoveryDir, 'pending.readerbackup');
    await sealPlainRecoveryFile(packagePath, async emit => {
      await emit(lenPrefix);
      await emit(header);
    });
    await writeFile(join(recoveryDir, 'rollback.metadata'), rollback.content, 'utf8');
    const journalPath = join(recoveryDir, 'restore.json');
    const journal = JSON.stringify({
      schemaVersion: 1,
      ...binding,
      bundleSha256: createHash('sha256').update(await readFile(packagePath)).digest('hex'),
      rollbackKind: 'portable',
      rollbackSha256: rollback.packageSha256,
      unprotected: true,
    });
    await writeFile(journalPath, journal, 'utf8');

    const firstPid = target.sessionPid;
    await target.close();
    const rpcAndFenceCalls: string[] = [];
    target = await createRealCoreCliRuntime({
      dataDirectory, filesDir: root,
      beforeDispatch(method) {
        if (method !== 'core.info') rpcAndFenceCalls.push(method);
      },
      onResult(method, _params, { data }) {
        if (method === 'library.package.restore.status') {
          assert.deepEqual(data, { ...binding, status: 'committedCurrent' });
        }
      },
    });
    assert.notEqual(target.sessionPid, firstPid);
    const fenceCalls: boolean[] = [];
    let failFence = true;
    const runtime = {
      ...target,
      async reconcileLibraryActivationFence(quarantineUnscoped?: boolean) {
        rpcAndFenceCalls.push('fence');
        fenceCalls.push(quarantineUnscoped === true);
        assert.equal(await readFile(journalPath, 'utf8'), journal);
        if (failFence) throw new Error('FENCE_RETRY_NEEDED');
        return [];
      },
    };
    const gateway = new LocalRecoveryGateway(runtime as never);
    assert.deepEqual(await gateway.resumePackage(''), { state: 'interrupted' });
    assert.deepEqual(fenceCalls, [true]);
    assert.equal(await readFile(journalPath, 'utf8'), journal);
    assert.deepEqual(await gateway.pendingRecovery(), { action: 'restore', needsPassphrase: false });

    failFence = false;
    const outcome = await gateway.resumePackage('');
    assert.equal(outcome.state, 'restored');
    assert.deepEqual(fenceCalls, [true, true]);
    assert.equal(await gateway.pendingRecovery(), undefined);
    const resumeSteps = ['library.package.inspect', 'library.package.restore.status', 'fence'];
    assert.deepEqual(rpcAndFenceCalls, [...resumeSteps, ...resumeSteps]);
  } finally {
    try {
      await (target ?? source)?.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
});
