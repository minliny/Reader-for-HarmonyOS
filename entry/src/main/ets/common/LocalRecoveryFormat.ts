export const LOCAL_RECOVERY_ENCRYPTED_MAGIC = 'ReaderLocalRecovery/1\n';
export const LOCAL_RECOVERY_PLAIN_MAGIC = 'ReaderLocalRecovery/1-plain\n';
export const LOCAL_RECOVERY_PLAIN_CORE_PASSPHRASE = 'reader.local.recovery.plain.v1';

export type LocalRecoveryFileFormat = 'encrypted' | 'plain' | 'invalid';
export type LocalRecoveryDialogKind =
  | 'export'
  | 'unlock'
  | 'apply'
  | 'rollback'
  | 'confirmDiscardRollback'
  | 'rollbackDecision'
  | 'discardSystemCorrupt';
export type LocalRecoveryFileErrorReason = 'rejected' | 'tooLarge' | 'cancelled';

export function readLocalRecoveryFileErrorReason(error: unknown): LocalRecoveryFileErrorReason | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const candidate = error as { name?: unknown; reason?: unknown };
  if (candidate.name !== 'LocalRecoveryFileError') return undefined;
  return candidate.reason === 'rejected' || candidate.reason === 'tooLarge' || candidate.reason === 'cancelled'
    ? candidate.reason
    : undefined;
}

export function classifyRecoveryFileHeader(prefixText: string): LocalRecoveryFileFormat {
  if (prefixText.startsWith(LOCAL_RECOVERY_ENCRYPTED_MAGIC)) return 'encrypted';
  if (prefixText.startsWith(LOCAL_RECOVERY_PLAIN_MAGIC)) return 'plain';
  return 'invalid';
}

function bytesMatchAsciiPrefix(bytes: Uint8Array, ascii: string): boolean {
  if (bytes.byteLength < ascii.length) return false;
  for (let i = 0; i < ascii.length; i += 1) {
    if (bytes[i] !== ascii.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Classifies a backup header from raw prefix bytes without UTF-8 decoding
 * trailing random salt bytes in encrypted archives.
 */
export function classifyRecoveryFileHeaderBytes(bytes: Uint8Array): LocalRecoveryFileFormat {
  if (bytesMatchAsciiPrefix(bytes, LOCAL_RECOVERY_PLAIN_MAGIC)) return 'plain';
  if (bytesMatchAsciiPrefix(bytes, LOCAL_RECOVERY_ENCRYPTED_MAGIC)) return 'encrypted';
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
    case 'confirmDiscardRollback':
    case 'rollbackDecision':
    case 'discardSystemCorrupt':
      return true;
  }
}
