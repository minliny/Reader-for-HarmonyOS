import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__portableBackupFsHooks' }),
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/LocalRecoveryFile': `import { createHash } from 'node:crypto';
        import { readFile } from 'node:fs/promises';
        export const recoveryUtf8 = text => new TextEncoder().encode(text);
        export class LocalRecoveryFileError extends Error {
          constructor(reason) { super(reason); this.reason = reason; }
        }
        export const LOCAL_RECOVERY_MAX_BYTES = 512 * 1024 * 1024;
        const unused = () => { throw new Error('The refused operation must not access backup bytes'); };
        export const detectRecoveryFileFormat = unused, openPlainRecoveryFile = unused,
          recoveryCopyBytes = unused, recoveryDigest = unused, recoveryOutput = unused,
          recoveryRead = unused, recoveryText = unused, recoveryVisitFile = unused,
          sealPlainRecoveryFile = unused, sealRecoveryFile = unused, selectRecoveryDocument = unused;
        export const recoveryHashFile = async path => createHash('sha256').update(await readFile(path)).digest('hex');
        export const recoveryReserve = async () => {};
        export const openRecoveryFile = async (path, _plaintext, passphrase) => {
          globalThis.__portableBackupEncryptedOpen?.(path, passphrase);
          throw new Error('Encrypted recovery authentication interrupted');
        };
        export const recoveryWithFile = async (_path, _mode, action) => action({ fd: 0 });`,
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}',
  },
});
export const { LocalRecoveryGateway } = await import('../../entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts');
hooks.deregister();
