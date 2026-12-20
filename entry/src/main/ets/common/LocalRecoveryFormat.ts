export const LOCAL_RECOVERY_ENCRYPTED_MAGIC = 'ReaderLocalRecovery/1\n';
export const LOCAL_RECOVERY_PLAIN_MAGIC = 'ReaderLocalRecovery/1-plain\n';
export const LOCAL_RECOVERY_HEADER_LENGTH_BYTES = 4;
export const LOCAL_RECOVERY_SALT_BYTES = 16;
export const LOCAL_RECOVERY_IV_BYTES = 12;
export const LOCAL_RECOVERY_TAG_BYTES = 16;
export const LOCAL_RECOVERY_PLAIN_DIGEST_BYTES = 32;
/** Total framing overhead of an encrypted `.readerbackup` stream (magic + salt + iv + tag + 4B header length = 70 B). */
export const LOCAL_RECOVERY_ENCRYPTED_ENVELOPE_BYTES =
  LOCAL_RECOVERY_ENCRYPTED_MAGIC.length + LOCAL_RECOVERY_SALT_BYTES + LOCAL_RECOVERY_IV_BYTES +
  LOCAL_RECOVERY_TAG_BYTES + LOCAL_RECOVERY_HEADER_LENGTH_BYTES;
/** Total framing overhead of a plain `.readerbackup` stream (magic + sha256 digest + 4B header length = 64 B). */
export const LOCAL_RECOVERY_PLAIN_ENVELOPE_BYTES =
  LOCAL_RECOVERY_PLAIN_MAGIC.length + LOCAL_RECOVERY_PLAIN_DIGEST_BYTES + LOCAL_RECOVERY_HEADER_LENGTH_BYTES;
export const LOCAL_RECOVERY_PLAIN_CORE_PASSPHRASE = 'reader.local.recovery.plain.v1';
export const HISTORICAL_RECOVERY_MESSAGE = '这次恢复已被后续操作替代。';

export type LocalRecoveryFileFormat = 'encrypted' | 'plain' | 'invalid';
export type LocalRecoveryOutcomeState =
  'cancelled' | 'passphraseRequired' | 'preview' | 'exported' | 'restored' | 'restoredHistorical' |
  'rolledBack' | 'interrupted' | 'rejected' | 'failed' | 'tooLarge';
export type LocalRecoveryDialogKind =
  | 'export'
  | 'unlock'
  | 'apply'
  | 'rollback'
  | 'confirmDiscardRollback'
  | 'rollbackDecision'
  | 'discardSystemCorrupt';
export type LocalRecoveryRollbackDecision = 'liveProofStale' | 'notCommitted' | 'unknown';
export type LocalRecoveryFileErrorReason = 'rejected' | 'tooLarge' | 'cancelled';

export interface LocalRecoveryConfirmationText {
  title: string;
  action: string;
  message: string;
}

export interface LocalRecoveryOutcomeMessageInput {
  state: string;
  included?: number;
  missing?: number;
  rollbackSuperseded?: boolean;
  rollbackKeptCurrent?: boolean;
}

const EXPORT_CONFIRMATION: LocalRecoveryConfirmationText = { title: '立即备份', action: '确认备份', message: '' };
const UNLOCK_CONFIRMATION: LocalRecoveryConfirmationText = { title: '输入恢复包口令', action: '确认', message: '' };
const APPLY_CONFIRMATION: LocalRecoveryConfirmationText = {
  title: '恢复本地阅读库',
  action: '确认恢复',
  message: '恢复包将替换当前阅读库。导入的联网书源和自动更新需重新启用。',
};
const ROLLBACK_CONFIRMATION: LocalRecoveryConfirmationText = {
  title: '回退未完成的恢复',
  action: '确认回退',
  message: '将用恢复前的检查点替换当前阅读库。',
};
const CONFIRM_DISCARD_ROLLBACK_CONFIRMATION: LocalRecoveryConfirmationText = {
  title: '确认回退',
  action: '确认回退',
  message: '备份之后的更改将被丢弃，是否继续回退到恢复前的检查点？',
};
const NOT_COMMITTED_DECISION_CONFIRMATION: LocalRecoveryConfirmationText = {
  title: '上次回退未完成',
  action: '重新回滚',
  message: '上次物理回退尚未提交。您可以重新回滚，或保留当前书库。',
};
const UNKNOWN_DECISION_CONFIRMATION: LocalRecoveryConfirmationText = {
  title: '无法确认上次回退状态',
  action: '重新回滚',
  message: '无法确认上次回退是否完成。您可以重新回滚，或保留当前书库。',
};
const DISCARD_SYSTEM_CORRUPT_CONFIRMATION: LocalRecoveryConfirmationText = {
  title: '清除损坏迁移记录',
  action: '确认清除',
  message: '将清除已隔离的损坏系统迁移记录，之后可手动恢复本地备份。',
};
const EMPTY_CONFIRMATION: LocalRecoveryConfirmationText = { title: '', action: '', message: '' };

const RECOVERY_OUTCOME_MESSAGES: ReadonlyMap<string, string> = new Map<string, string>([
  ['exported', '恢复包已导出。'],
  ['restored', '阅读库已恢复。'],
  ['restoredHistorical', HISTORICAL_RECOVERY_MESSAGE],
  ['rolledBack', '已回退到恢复前的阅读库。'],
  ['interrupted', '恢复或回退操作未完成，请继续处理或重试。'],
  ['rejected', '恢复包未通过校验，请核对口令与文件完整性。'],
  ['tooLarge', '备份超过恢复包大小限制。'],
  ['failed', '备份或恢复操作未完成，请重试。'],
]);

export function localRecoveryConfirmationText(
  dialog?: LocalRecoveryDialogKind,
  decision?: LocalRecoveryRollbackDecision,
): LocalRecoveryConfirmationText {
  switch (dialog) {
    case 'export': return EXPORT_CONFIRMATION;
    case 'unlock': return UNLOCK_CONFIRMATION;
    case 'apply': return APPLY_CONFIRMATION;
    case 'rollback': return ROLLBACK_CONFIRMATION;
    case 'confirmDiscardRollback': return CONFIRM_DISCARD_ROLLBACK_CONFIRMATION;
    case 'rollbackDecision':
      return decision === 'notCommitted' ? NOT_COMMITTED_DECISION_CONFIRMATION : UNKNOWN_DECISION_CONFIRMATION;
    case 'discardSystemCorrupt': return DISCARD_SYSTEM_CORRUPT_CONFIRMATION;
    default: return EMPTY_CONFIRMATION;
  }
}

export function formatLocalRecoveryOutcomeMessage(result: LocalRecoveryOutcomeMessageInput): string | undefined {
  let message = RECOVERY_OUTCOME_MESSAGES.get(result.state);
  if (result.state === 'rolledBack' && result.rollbackSuperseded === true) {
    message = '已回退到恢复前的阅读库，书库已被之后的恢复操作替换。';
  } else if (result.rollbackKeptCurrent === true) {
    message = '已保留当前阅读库。';
  }
  if (message === undefined) return undefined;
  if (result.included !== undefined && result.missing !== undefined) {
    message += `包含原书 ${result.included} 本，缺少原书 ${result.missing} 本。`;
  }
  return message;
}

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
