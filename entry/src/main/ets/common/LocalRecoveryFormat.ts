export const LOCAL_RECOVERY_ENCRYPTED_MAGIC = 'ReaderLocalRecovery/1\n';
export const LOCAL_RECOVERY_PLAIN_MAGIC = 'ReaderLocalRecovery/1-plain\n';
export const LOCAL_RECOVERY_PLAIN_CORE_PASSPHRASE = 'reader.local.recovery.plain.v1';

export type LocalRecoveryFileFormat = 'encrypted' | 'plain' | 'invalid';
export type LocalRecoveryDialogKind = 'export' | 'unlock' | 'apply' | 'rollback';

export function classifyRecoveryFileHeader(prefixText: string): LocalRecoveryFileFormat {
  if (prefixText.startsWith(LOCAL_RECOVERY_ENCRYPTED_MAGIC)) return 'encrypted';
  if (prefixText.startsWith(LOCAL_RECOVERY_PLAIN_MAGIC)) return 'plain';
  return 'invalid';
}

export function resolveCoreRecoveryPassphrase(userPassphrase: string): string {
  return userPassphrase.length === 0 ? LOCAL_RECOVERY_PLAIN_CORE_PASSPHRASE : userPassphrase;
}

export function isLocalRecoveryDialogReady(
  kind: LocalRecoveryDialogKind,
  passphrase: string,
  confirmation: string,
  pendingNeedsPassphrase: boolean,
): boolean {
  switch (kind) {
    case 'export':
      return passphrase.length === 0 || passphrase === confirmation;
    case 'unlock':
      return passphrase.length > 0;
    case 'apply':
      return true;
    case 'rollback':
      return !pendingNeedsPassphrase || passphrase.length > 0;
  }
}
