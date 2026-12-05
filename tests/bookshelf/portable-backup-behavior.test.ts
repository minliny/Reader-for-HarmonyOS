import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const filesystemPort = `
  import { access, mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
  export default {
    access: p => access(p).then(() => true, e => e.code === 'ENOENT' ? false : Promise.reject(e)),
    stat, readText: p => readFile(p, 'utf8'), listFile: readdir,
    mkdtemp: p => mkdtemp(p.replace(/X+$/, '')),
    mkdir: (p, recursive) => mkdir(p, { recursive }),
    rmdir: p => rm(p, { recursive: true }),
  };
`;

const hooks = registerHooks({
  resolve(specifier, context, next) {
    let source: string | undefined;
    if (specifier === '@ohos.file.fs') source = filesystemPort;
    else if (specifier.endsWith('/LocalRecoveryFile')) {
      source = `export const recoveryUtf8 = text => new TextEncoder().encode(text);
        export class LocalRecoveryFileError extends Error {
          constructor(reason) { super(reason); this.reason = reason; }
        }
        export const LOCAL_RECOVERY_MAX_BYTES = 512 * 1024 * 1024;
        const unused = () => { throw new Error('The refused operation must not access backup bytes'); };
        export const detectRecoveryFileFormat = unused, openPlainRecoveryFile = unused, openRecoveryFile = unused,
          recoveryCopyBytes = unused, recoveryDigest = unused, recoveryHashFile = unused, recoveryOutput = unused,
          recoveryRead = unused, recoveryReserve = unused, recoveryText = unused, recoveryVisitFile = unused,
          recoveryWithFile = unused, sealPlainRecoveryFile = unused, sealRecoveryFile = unused, selectRecoveryDocument = unused;`;
    } else if (specifier === '@kit.PerformanceAnalysisKit') {
      source = 'export const hilog = { warn() {} };';
    } else if (specifier.endsWith('/ReaderRuntimeOwner')) {
      source = 'export class ReaderRuntimeOwner {}';
    } else if (specifier.startsWith('@ohos.')) {
      source = 'export default {};';
    }
    return source === undefined ? next(specifier, context) :
      { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(source)}` };
  },
});
const { LocalRecoveryGateway } = await import('../../entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts');
hooks.deregister();

test('a cold plaintext rollback rechecks user admission before any physical restore and preserves the same journal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-recovery-test-'));
  const directory = join(root, 'reader-local-recovery');
  await mkdir(directory);
  const file = join(directory, 'restore.json');
  const journal = {
    schemaVersion: 1,
    operationId: 'quarantined-v1-11111111-2222-3333-4444-555555555555',
    packageSha256: 'a'.repeat(64),
    bundleSha256: 'b'.repeat(64),
    rollbackKind: 'physical',
    rollbackId: 'c'.repeat(32),
    rollbackSha256: 'd'.repeat(64),
    rollbackRequested: true,
    unprotected: true,
  };
  const original = JSON.stringify(journal);
  let admissions = 0;
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: root }),
    request: () => assert.fail('Core must receive no request after the user revokes admission'),
  };
  try {
    await writeFile(file, original);
    const gateway = new LocalRecoveryGateway(runtime as never);
    assert.deepEqual(await gateway.pendingRecovery(), { action: 'rollback', needsPassphrase: false });
    const cancelledAtAdmission = async (): Promise<void> => {
      admissions++;
      throw new Error('User revoked admission');
    };
    assert.deepEqual(await gateway.rollbackPackage('', cancelledAtAdmission), { state: 'interrupted' });
    assert.equal(admissions, 1);
    assert.equal(await readFile(file, 'utf8'), original);
    await writeFile(file, JSON.stringify({ ...journal, unprotected: undefined }));
    assert.deepEqual(await gateway.rollbackPackage('', cancelledAtAdmission), { state: 'rejected' });
    assert.equal(admissions, 1);

    // Encrypted physical rollback must attempt passphrase verification via openPending (not skip to rollback).
    assert.deepEqual(await gateway.rollbackPackage('secret', cancelledAtAdmission), { state: 'interrupted' });
    assert.equal(admissions, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
