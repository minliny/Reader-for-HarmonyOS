import { hilog } from '@kit.PerformanceAnalysisKit';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import fileIo from '@ohos.file.fs';
import type { BusinessError } from '@ohos.base';
import util from '@ohos.util';
import { quarantineCorruptSnapshotFile, replaceReaderAtomicSnapshot } from '../../../app/ReaderAtomicSnapshotFile';
import { registerLibraryActivationCacheReset } from '../../../app/ReaderLibraryActivationFence';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import {
  matchesLibraryActivation,
  readLibraryActivationState,
  type LibraryActivationFields,
} from '../../../common/ReaderRuntimeOwnerPort';
import { SourceSwitchGateway, type SourceSwitchCommitParams, type SourceSwitchTransactionProjection } from './SourceSwitchGateway';

const INTENT_FILE = 'reader-source-switch-intent-v1.json';
export interface SourceSwitchIntent {
  version: 1;
  operationId: string;
  sequence: number;
  libraryId?: string;
  writerInstanceId?: string;
  params: SourceSwitchCommitParams;
  phase: 'pending' | 'confirmed';
  receipt?: SourceSwitchTransactionProjection;
}
export class SourceSwitchIntentRecoveryError extends Error {
  readonly kind: 'pending' | 'blocked';
  constructor(kind: 'pending' | 'blocked', message: string) { super(message); this.kind = kind; }
}

/** One domain-local fixed intent. Existing platform UUID/AtomicFile and Core
 * journal/head supply identity/persistence/dedup; this is only Reader admission.
 * Real IO stays serialized across Runtime replacement. Reading a file is never
 * a durable write ACK; no new payload replaces a pending/uncleared intent.
 * Preferences' 8192-character value limit cannot hold a normal complete TOC. */
export class SourceSwitchIntentStore {
  private readonly runtime: ReaderRuntimeOwner;
  private readonly gateway: SourceSwitchGateway;
  private static readonly ioLane: AsyncSerialLane = new AsyncSerialLane();
  private static readonly cache: Map<string, SourceSwitchIntent> = new Map<string, SourceSwitchIntent>();

  constructor(runtime: ReaderRuntimeOwner, gateway: SourceSwitchGateway) { this.runtime = runtime; this.gateway = gateway; }

  async load(): Promise<SourceSwitchIntent | undefined> {
    return this.serial(async (): Promise<SourceSwitchIntent | undefined> => {
      this.assertCurrent();
      const key = this.path();
      const disk = await this.read();
      this.assertCurrent();
      const warm = SourceSwitchIntentStore.cache.get(key);
      if (warm !== undefined && disk !== undefined && !this.sameIntent(warm, disk)) {
        throw new SourceSwitchIntentRecoveryError('blocked', '换源待核对标识与持久记录冲突，已保留并停止覆盖');
      }
      const intent = warm ?? disk;
      if (intent !== undefined) {
        const activation = await this.checkActivation(intent);
        if (activation === 'unverified') {
          throw new SourceSwitchIntentRecoveryError('pending', '图书馆状态校验尚未完成，已保留记录；请稍后核对');
        }
        if (activation === 'mismatch') {
          await this.quarantineCorrupt('library_mismatch');
          SourceSwitchIntentStore.cache.delete(key);
          return undefined;
        }
        SourceSwitchIntentStore.cache.set(key, intent);
      } else {
        SourceSwitchIntentStore.cache.delete(key);
      }
      return intent;
    });
  }

  async accept(params: SourceSwitchCommitParams, admitted: () => boolean): Promise<SourceSwitchIntent> {
    return this.serial(async (): Promise<SourceSwitchIntent> => {
      this.assertCurrent(); if (!admitted()) throw new SourceSwitchIntentRecoveryError('pending', '换源操作已退役');
      const key = this.path();
      const disk = await this.read(), warm = SourceSwitchIntentStore.cache.get(key);
      this.assertCurrent(); if (!admitted()) throw new SourceSwitchIntentRecoveryError('pending', '换源操作已退役');
      if (disk !== undefined || warm !== undefined) {
        throw new SourceSwitchIntentRecoveryError('blocked', '上一次换源仍需核对，不能覆盖或创建另一标识');
      }
      const nonce = util.generateRandomUUID();
      // The opaque nonce query discovers only the domain head. No matching
      // shelf/row or absence result is treated as a dispatch receipt.
      const query = await this.gateway.queryTransaction(nonce, undefined, admitted);
      this.assertCurrent(); if (!admitted()) throw new SourceSwitchIntentRecoveryError('pending', '换源操作已退役');
      if (query.transaction !== undefined) throw new SourceSwitchIntentRecoveryError('blocked', '换源标识已存在，不能重新分配');
      const watermark = query.head?.sequence ?? 0;
      if (!Number.isSafeInteger(watermark) || watermark < 0 || watermark >= Number.MAX_SAFE_INTEGER) {
        throw new SourceSwitchIntentRecoveryError('blocked', '换源流水号已达到上限，不能重置');
      }
      const sequence = watermark + 1;
      // Binding the complete identity to its sequence prevents a pruned old
      // operationId being resubmitted with a new head, without unbounded IDs.
      const operationId = `${nonce}/${sequence}`;
      let activationFields: LibraryActivationFields | undefined;
      if (this.runtime.readLibraryBackupIdentity !== undefined) {
        const activationState = await readLibraryActivationState(this.runtime);
        this.assertCurrent(); if (!admitted()) throw new SourceSwitchIntentRecoveryError('pending', '换源操作已退役');
        if (activationState.status !== 'ok' || activationState.identity === undefined) {
          throw new SourceSwitchIntentRecoveryError('pending', '图书馆状态校验尚未完成，请稍后重试');
        }
        activationFields = {
          libraryId: activationState.identity.libraryId,
          writerInstanceId: activationState.identity.writerInstanceId,
        };
      }
      // JSON round-trip fixes optional omissions and breaks mutable page/TOC
      // references before persistence; no hashing or chapter matcher is invented.
      const fixed = JSON.parse(JSON.stringify(params)) as SourceSwitchCommitParams;
      fixed.operationId = operationId;
      fixed.sequence = sequence;
      const intent: SourceSwitchIntent = {
        version: 1,
        operationId,
        sequence,
        libraryId: activationFields?.libraryId,
        writerInstanceId: activationFields?.writerInstanceId,
        params: fixed,
        phase: 'pending',
      };
      await this.write(intent);
      SourceSwitchIntentStore.cache.set(key, intent);
      return intent;
    });
  }

  /** Retry only the exact idempotent AtomicFile snapshot and require ACK. */
  async ensureDurable(intent: SourceSwitchIntent, admitted: () => boolean): Promise<void> {
    await this.serial(async (): Promise<void> => {
      this.assertCurrent(); if (!admitted()) throw new SourceSwitchIntentRecoveryError('pending', '换源操作已退役');
      const key = this.path();
      const disk = await this.read(), warm = SourceSwitchIntentStore.cache.get(key);
      this.assertCurrent(); if (!admitted()) throw new SourceSwitchIntentRecoveryError('pending', '换源操作已退役');
      if ((disk !== undefined && !this.sameIntent(disk, intent)) || (warm !== undefined && !this.sameIntent(warm, intent))) {
        throw new SourceSwitchIntentRecoveryError('blocked', '旧换源标识不能覆盖新待核对记录');
      }
      await this.write(intent);
      SourceSwitchIntentStore.cache.set(key, intent);
    });
  }

  async confirm(intent: SourceSwitchIntent, receipt: SourceSwitchTransactionProjection): Promise<void> {
    await this.serial(async (): Promise<void> => this.confirmUnlocked(intent, receipt));
  }

  private async confirmUnlocked(intent: SourceSwitchIntent, receipt: SourceSwitchTransactionProjection): Promise<void> {
    this.assertCurrent();
    const key = this.path();
    const disk = await this.read(), warm = SourceSwitchIntentStore.cache.get(key);
    this.assertCurrent();
    if ((disk !== undefined && !this.sameIntent(disk, intent)) || (warm !== undefined && !this.sameIntent(warm, intent)) ||
      receipt.operationId !== intent.operationId || receipt.sequence !== intent.sequence) {
      throw new SourceSwitchIntentRecoveryError('blocked', '换源回执与原标识不一致，已保留并停止覆盖');
    }
    const confirmed: SourceSwitchIntent = { version: intent.version, operationId: intent.operationId,
      sequence: intent.sequence, ...(intent.libraryId !== undefined ? { libraryId: intent.libraryId } : {}),
      ...(intent.writerInstanceId !== undefined ? { writerInstanceId: intent.writerInstanceId } : {}),
      params: intent.params, phase: 'confirmed', receipt };
    await this.write(confirmed);
    SourceSwitchIntentStore.cache.set(key, confirmed);
  }

  /** Settle terminal or cross-library stale intents without navigating the active picker. */
  async settleTerminalInBackground(admitted: () => boolean): Promise<'none' | 'settled' | 'pending' | 'libraryMismatch'> {
    return this.serial(async (): Promise<'none' | 'settled' | 'pending' | 'libraryMismatch'> => {
      this.assertCurrent();
      if (!admitted()) return 'pending';
      const key = this.path();
      const disk = await this.read();
      this.assertCurrent();
      const warm = SourceSwitchIntentStore.cache.get(key);
      if (warm !== undefined && disk !== undefined && !this.sameIntent(warm, disk)) {
        throw new SourceSwitchIntentRecoveryError('blocked', '换源待核对标识与持久记录冲突，已保留并停止覆盖');
      }
      const intent = warm ?? disk;
      if (intent === undefined) {
        SourceSwitchIntentStore.cache.delete(key);
        return 'none';
      }
      const activation = await this.checkActivation(intent);
      this.assertCurrent();
      if (activation === 'unverified') {
        return 'pending';
      }
      if (activation === 'mismatch') {
        await this.quarantineCorrupt('library_mismatch');
        SourceSwitchIntentStore.cache.delete(key);
        return 'libraryMismatch';
      }
      const query = await this.gateway.queryTransaction(intent.operationId, intent.params, admitted);
      this.assertCurrent();
      const tx = query.transaction;
      if (tx === undefined) {
        if (intent.phase === 'pending') {
          // Never silently abort a pending intent in background when Core returns no
          // transaction: preserve it for Book A's own explicit recovery/check.
          return 'pending';
        }
        await this.quarantineCorrupt('library_mismatch');
        SourceSwitchIntentStore.cache.delete(key);
        return 'libraryMismatch';
      }
      if (tx.phase === 'pending') return 'pending';
      await this.confirmUnlocked(intent, tx);
      await this.clearUnlocked(intent);
      return 'settled';
    });
  }

  /** Clear a pending intent only when the command was proved undispatched. */
  async abortUndispatched(intent: SourceSwitchIntent): Promise<void> {
    await this.serial(async (): Promise<void> => this.abortUndispatchedUnlocked(intent));
  }

  private async abortUndispatchedUnlocked(intent: SourceSwitchIntent): Promise<void> {
    this.assertCurrent();
    const key = this.path();
    const disk = await this.read(), warm = SourceSwitchIntentStore.cache.get(key);
    this.assertCurrent();
    if ((disk !== undefined && !this.sameIntent(disk, intent)) || (warm !== undefined && !this.sameIntent(warm, intent)) ||
      (warm?.phase ?? disk?.phase ?? 'pending') !== 'pending') {
      throw new SourceSwitchIntentRecoveryError('blocked', '换源状态已变更，不能清除未派发记录');
    }
    try { await this.replace(''); }
    catch (_) { throw new SourceSwitchIntentRecoveryError('pending', '未派发换源记录清理尚未确认；请重试核对'); }
    this.assertCurrent();
    if (SourceSwitchIntentStore.cache.get(key) !== warm) throw new SourceSwitchIntentRecoveryError('pending', '旧换源服务不能清除新记录');
    SourceSwitchIntentStore.cache.delete(key);
  }

  /** Exact Core proof plus actual clear fsync ACK precedes any next seq. */
  async clear(intent: SourceSwitchIntent): Promise<void> {
    await this.serial(async (): Promise<void> => this.clearUnlocked(intent));
  }

  private async clearUnlocked(intent: SourceSwitchIntent): Promise<void> {
    this.assertCurrent();
    const key = this.path();
    const disk = await this.read(), warm = SourceSwitchIntentStore.cache.get(key);
    this.assertCurrent();
    const proof = warm?.phase === 'confirmed' ? warm.receipt : disk?.receipt;
    if ((disk !== undefined && !this.sameIntent(disk, intent)) || (warm !== undefined && !this.sameIntent(warm, intent)) ||
      (warm?.phase ?? disk?.phase) !== 'confirmed' || proof === undefined || proof.phase === 'pending') {
      throw new SourceSwitchIntentRecoveryError('blocked', '换源结果未确认或标识已变，不能清除原记录');
    }
    try { await this.replace(''); }
    catch (_) { throw new SourceSwitchIntentRecoveryError('pending', '换源已确认，原标识清理尚未确认；请重试核对，不能开始下一次换源'); }
    this.assertCurrent();
    if (SourceSwitchIntentStore.cache.get(key) !== warm) throw new SourceSwitchIntentRecoveryError('pending', '旧换源服务不能清除新记录');
    SourceSwitchIntentStore.cache.delete(key);
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    return SourceSwitchIntentStore.ioLane.enqueue(work);
  }
  private async read(): Promise<SourceSwitchIntent | undefined> {
    let raw: string;
    try { raw = await fileIo.readText(this.path()); }
    catch (error) {
      if ((error as BusinessError).code === 13900002) return undefined;
      throw new SourceSwitchIntentRecoveryError('pending', '换源待核对记录暂时不可读，已停止新操作；请重试核对');
    }
    if (raw === '') return undefined;
    let value: SourceSwitchIntent;
    try {
      value = JSON.parse(raw) as SourceSwitchIntent;
      if (value?.version !== 1 || typeof value.operationId !== 'string' || value.operationId.length === 0 ||
        value.operationId.length > 128 || !Number.isSafeInteger(value.sequence) || value.sequence <= 0 ||
        (value.libraryId !== undefined && (typeof value.libraryId !== 'string' || value.libraryId.trim().length === 0)) ||
        (value.writerInstanceId !== undefined && (typeof value.writerInstanceId !== 'string' || value.writerInstanceId.trim().length === 0)) ||
        (value.phase !== 'pending' && value.phase !== 'confirmed') || value.params?.operationId !== value.operationId ||
        value.params?.sequence !== value.sequence || typeof value.params.from?.sourceId !== 'string' ||
        typeof value.params.from?.bookId !== 'string' || typeof value.params.target?.sourceId !== 'string' ||
        typeof value.params.target?.bookId !== 'string' || !Array.isArray(value.params.newToc) || value.params.newToc.length === 0 ||
        (value.phase === 'confirmed' && (value.receipt?.operationId !== value.operationId || value.receipt?.sequence !== value.sequence ||
          (value.receipt.phase !== 'pending' && value.receipt.phase !== 'finalized' && value.receipt.phase !== 'rolledBack')))) {
        throw new Error('schema_invalid');
      }
      return value;
    } catch (error) {
      await this.quarantineCorrupt(error instanceof Error ? error.message : 'malformed_json');
      throw new SourceSwitchIntentRecoveryError('blocked', '换源待核对记录已损坏并隔离，请核对书架后再试');
    }
  }

  private async quarantineCorrupt(reason: string): Promise<void> {
    this.assertCurrent();
    hilog.warn(0x5244, 'Reader', 'Quarantining invalid source switch intent: %{public}s', reason);
    await quarantineCorruptSnapshotFile(
      this.path(),
      readerHostFilesDirectory(this.runtime.getUIAbilityContext().filesDir),
      '',
    );
  }
  private async write(intent: SourceSwitchIntent): Promise<void> {
    this.assertCurrent(); const raw = JSON.stringify(intent);
    try { await this.replace(raw); }
    catch (_) { throw new SourceSwitchIntentRecoveryError('pending', '换源标识保存尚未确认，原操作已保留，请重试核对'); }
  }

  /** AtomicFile is the installed SDK/platform replacement primitive, already
   * used by BundledSourceLedger. Reader adds only durability acknowledgement:
   * sync the published base file and parent directory before dispatching Core.
   * finishWrite can have published before throwing: never call failWrite or
   * compensate once finish was invoked, and preserve the exact warm intent. */
  private async replace(raw: string): Promise<void> {
    await replaceReaderAtomicSnapshot(this.path(), readerHostFilesDirectory(this.runtime.getUIAbilityContext().filesDir), raw);
  }
  private sameIntent(left: SourceSwitchIntent, right: SourceSwitchIntent): boolean {
    return left.operationId === right.operationId && left.sequence === right.sequence &&
      left.libraryId === right.libraryId && left.writerInstanceId === right.writerInstanceId &&
      JSON.stringify(left.params) === JSON.stringify(right.params);
  }
  private assertCurrent(): void {
    if (!ReaderRuntimeOwner.isCurrent(this.runtime)) throw new SourceSwitchIntentRecoveryError('pending', '换源服务已退役，请由当前服务核对保留记录');
  }
  private async checkActivation(intent: SourceSwitchIntent): Promise<'match' | 'mismatch' | 'unverified'> {
    if (this.runtime.readLibraryBackupIdentity === undefined) {
      return 'match';
    }
    const state = await readLibraryActivationState(this.runtime);
    return matchesLibraryActivation(intent, state);
  }

  private path(): string { return `${readerHostFilesDirectory(this.runtime.getUIAbilityContext().filesDir)}/${INTENT_FILE}`; }
  static clearWarmCache(): void { SourceSwitchIntentStore.cache.clear(); }
}

registerLibraryActivationCacheReset((): void => {
  SourceSwitchIntentStore.clearWarmCache();
});
