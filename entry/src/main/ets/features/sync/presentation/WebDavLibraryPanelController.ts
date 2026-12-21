import { hilog } from '@kit.PerformanceAnalysisKit';
import { HISTORICAL_RECOVERY_MESSAGE } from '../../../common/LocalRecoveryFormat';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { LocalRecoveryGateway as LocalRecoveryClient } from '../../bookshelf/application/LocalRecoveryGateway';
import type { SyncGateway } from '../application/SyncGateway';
import {
  WEBDAV_INSUFFICIENT_STORAGE,
  WEBDAV_PASSPHRASE_ERROR,
  WEBDAV_TLS_FAILED,
  WEBDAV_TLS_HANDSHAKE_FAILED,
  type SyncLibraryArchiveRow,
  type SyncLibraryBackupConfiguration,
  type SyncLibraryBackupResult,
  type SyncLibraryBackupState,
} from '../application/SyncWebDavCodec';
import { formatWebDavBackupDisplayTime, type WebDavAutoBackupFrequency } from '../application/WebDavAutoBackupPolicy';

export type WebDavLibraryAction = 'export' | 'exportVerified' | 'list' | 'inspect' | 'apply' | 'remove';
export type WebDavLibrarySheet = 'archives' | 'schedule';

export interface WebDavLibraryPanelPorts {
  readonly gateway: SyncGateway;
  readonly recovery: LocalRecoveryClient;
  readonly isInputAllowed: () => boolean;
  readonly isExternalBusy: () => boolean;
  readonly onNotice: (message: string) => void;
  readonly onResetFeedback: () => void;
  readonly onRetireAlert: () => void;
  readonly onRestoreStateChanged: () => void;
  readonly onConfigurationChanged: () => void;
  readonly onSyncState: () => void;
  readonly onOpenConfig?: () => boolean;
}

const MESSAGES: ReadonlyMap<SyncLibraryBackupState, string> = new Map<SyncLibraryBackupState, string>([
  ['exported', '新备份已上传并完成校验，旧备份已保留'],
  ['retirementCompleted', '所选旧备份已清理'],
  ['cleanupFailed', '远端旧包清理未完成，请重试'],
  ['restored', '阅读库已恢复'],
  ['restoredHistorical', HISTORICAL_RECOVERY_MESSAGE],
  ['cancelled', '已取消 WebDAV 操作'],
  ['notConfigured', '请先保存 WebDAV 配置'],
  ['authentication', 'WebDAV 认证失效，请更新账号和密码'],
  ['readOnly', 'WebDAV 缺少可靠的安全写入，仍可读取已有备份'],
  ['empty', '该 WebDAV 目录暂无可恢复的 Reader 书库备份'],
  ['missingDirectory', 'WebDAV 目录无法创建，请在已有共享目录下设置路径（如 /Backup/Reader）'],
  ['providerChanged', 'WebDAV 配置已变更，请重新选择备份'],
  ['conflict', '远端内容与本次操作冲突，已有文件已保留'],
  ['unconfirmed', '远端写入尚未确认，请核对此次备份'],
  ['insufficientStorage', WEBDAV_INSUFFICIENT_STORAGE],
  ['passphraseError', WEBDAV_PASSPHRASE_ERROR],
  ['tlsError', WEBDAV_TLS_FAILED],
  ['tooLarge', '备份内容超过大小上限（元数据 1 MB / 总计 512 MiB）'],
  ['rejected', '备份校验未通过，请核对密码和文件完整性'],
  ['interrupted', '请在本地备份中核对未完成的恢复'],
]);

const SCOPE_UNVERIFIED_MESSAGE = '无法核对备份范围，请重试刷新后再操作';
const MAX_MISSING_LIST_PREVIEW = 5;

function formatLibraryOutcomeNotice(outcome: SyncLibraryBackupResult): string {
  if (outcome.state === 'tooLarge') {
    return outcome.tooLargeScope === 'meta'
      ? '元数据压缩包超过 1 MB 上限'
      : '备份总大小超过 512 MiB 上限，请关闭“包含本地原书”后备份或减少原书';
  }
  if (outcome.state === 'tlsError') {
    return outcome.tlsInsecureAllowed === true ? WEBDAV_TLS_HANDSHAKE_FAILED : WEBDAV_TLS_FAILED;
  }
  if (outcome.state === 'exported') {
    const missingCount = outcome.missing ?? 0;
    const includedCount = outcome.included ?? 0;
    const hasMissing = missingCount > 0;
    const reusedCount = outcome.reusedOriginals ?? 0;
    const hasReused = outcome.originalVerification === 'metadataReused' && reusedCount > 0;
    const cleanupFailedCount = outcome.cleanupFailedCount ?? 0;
    const hasCleanupFailure = outcome.cleanupFailed === true && cleanupFailedCount > 0;
    if (!hasMissing && !hasReused && !hasCleanupFailure) {
      return MESSAGES.get('exported') ?? '新备份已上传并完成校验，旧备份已保留';
    }
    const parts: string[] = [];
    if (hasMissing) {
      const total = outcome.expectedOriginals ?? (includedCount + missingCount);
      const list = outcome.missingOriginals ?? [];
      const shown = list.slice(0, MAX_MISSING_LIST_PREVIEW).join('、');
      const extra = list.length > MAX_MISSING_LIST_PREVIEW ? ` 等 ${list.length} 项` : '';
      const detail = shown.length > 0 ? `（缺项：${shown}${extra}）` : '';
      parts.push(`部分完成：元数据已备份，原书已包含 ${includedCount}/${total} 本，缺少 ${missingCount} 本${detail}`);
    } else if (hasReused) {
      parts.push(`新备份已上传；${reusedCount} 本原书按元数据/长度复用（未重读分块内容校验），旧备份已保留`);
    } else {
      parts.push('新备份已上传并完成校验');
    }
    if (hasMissing && hasReused) {
      parts.push(`${reusedCount} 本原书按元数据/长度复用（未重读分块内容校验）`);
    }
    if (hasCleanupFailure) {
      parts.push(`旧备份清理未完成（${cleanupFailedCount} 项未清理，未重复发布）`);
    }
    return parts.join('；');
  }
  if (outcome.state === 'cleanupFailed') {
    const base = MESSAGES.get('cleanupFailed') ?? '远端旧包清理未完成，请重试';
    const detail = outcome.cleanupDetail?.trim() ?? '';
    return detail.length > 0 ? `${base}：${detail}` : base;
  }
  return MESSAGES.get(outcome.state) ?? 'WebDAV 操作未完成，请重试';
}

export class WebDavLibraryPanelController {
  config: SyncLibraryBackupConfiguration | undefined = undefined;
  archives: SyncLibraryArchiveRow[] = [];
  loading: boolean = false;
  readOnly: boolean = false;
  deletionUnavailable: boolean = false;
  stagingPending: boolean = false;
  sheet: WebDavLibrarySheet = 'archives';
  sheetVisible: boolean = false;
  editing: boolean = false;
  action: WebDavLibraryAction | 'configure' | 'preferences' | undefined = undefined;
  preview: SyncLibraryBackupResult | undefined = undefined;
  confirmation: boolean = false;
  previewTime: string = '';
  configReadError: boolean = false;
  preferencesReadError: boolean = false;
  archiveRefreshError: boolean = false;
  mounted: boolean = false;
  formBusy: boolean = false;
  opening: number = 0;

  private readonly ports: WebDavLibraryPanelPorts;
  /** Last saved/loaded includeOriginals preference; survives a failed config readback. */
  private confirmedIncludeOriginals: boolean | undefined = undefined;

  constructor(ports: WebDavLibraryPanelPorts) {
    this.ports = ports;
  }

  refresh(): void {
    if (!this.mounted) return;
    this.retire();
    void this.load(this.opening);
  }

  retire(): void {
    ++this.opening;
    this.ports.onRetireAlert();
    this.ports.onResetFeedback();
    this.confirmation = false;
    this.loading = false;
    this.formBusy = false;
    this.sheetVisible = false;
    this.editing = false;
    this.action = undefined;
    this.preview = undefined;
    this.archives = [];
    this.stagingPending = false;
    this.readOnly = false;
    this.deletionUnavailable = false;
    this.configReadError = false;
    this.preferencesReadError = false;
    this.archiveRefreshError = false;
    this.confirmedIncludeOriginals = undefined;
    this.ports.gateway.library.cancelLibraryPreview(this.ports.recovery);
    this.ports.onSyncState();
  }

  requestInFlight(): boolean { return this.loading || this.formBusy || this.action !== undefined; }
  current(opening: number): boolean { return this.mounted && this.opening === opening; }
  admitted(opening: number): boolean {
    return this.current(opening) && !this.ports.isExternalBusy() && this.ports.isInputAllowed();
  }
  canAct(): boolean {
    return this.admitted(this.opening) && !this.loading && !this.confirmation && this.action === undefined;
  }

  async load(opening: number): Promise<void> {
    this.loading = true;
    this.ports.onSyncState();
    let loaded = false;
    try {
      const config = await this.ports.gateway.library.libraryBackupConfiguration();
      if (!this.current(opening)) return;
      if (config.providerIdentity !== this.config?.providerIdentity) {
        this.archives = [];
        this.archiveRefreshError = false;
        this.readOnly = false;
        this.deletionUnavailable = false;
        this.stagingPending = false;
      }
      this.config = config;
      this.preferencesReadError = config.preferencesReadError === true;
      this.confirmedIncludeOriginals = this.preferencesReadError ? undefined : config.includeOriginals === true;
      this.configReadError = false;
      loaded = true;
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'WEBDAV_LIBRARY_PANEL_LOAD_FAIL reason=%{public}s detail=%{private}s',
        'library_configuration_read', errorMessageOf(error));
      if (this.current(opening)) this.configReadError = true;
    } finally {
      if (this.current(opening)) {
        this.loading = false;
        this.ports.onSyncState();
      }
    }
    if (loaded && this.current(opening)) void this.sweep();
  }

  async sweep(): Promise<void> {
    const opening = this.opening;
    const provider = this.config?.providerIdentity;
    if (provider === undefined) return;
    const current = (): boolean => this.admitted(opening) && !this.editing &&
      this.config?.pendingConfigId === undefined && this.config?.providerIdentity === provider;
    if (!current()) return;
    const status = await this.ports.gateway.library.sweepLibraryPayloads(provider, current);
    if (current()) {
      this.stagingPending = status !== 'done';
      this.ports.onSyncState();
    }
  }

  async setAutoBackup(value: WebDavAutoBackupFrequency | boolean): Promise<void> {
    if (!this.canAct()) return;
    if (this.preferencesReadError) {
      this.ports.onNotice(SCOPE_UNVERIFIED_MESSAGE);
      return;
    }
    const opening = this.opening;
    this.action = 'preferences';
    this.sheetVisible = false;
    this.ports.onSyncState();
    try {
      const saved = typeof value === 'boolean' ?
        await this.ports.gateway.library.setLibraryIncludeOriginals(value) :
        await this.ports.gateway.library.setLibraryAutoBackupFrequency(value);
      if (!this.admitted(opening)) return;
      if (saved) {
        if (typeof value === 'boolean') this.confirmedIncludeOriginals = value === true;
        await this.load(opening);
      } else {
        this.ports.onNotice('自动备份设置保存失败');
      }
    } finally {
      if (this.current(opening)) {
        this.action = undefined;
        this.ports.onSyncState();
      }
    }
  }

  /** Whether the currently displayed config was confirmed by a successful readback and is executable. */
  hasConfirmedConfig(): boolean {
    return !this.configReadError && this.config !== undefined;
  }

  canUseServer(): boolean {
    if (!this.canAct() || this.editing) return false;
    if (!this.hasConfirmedConfig()) {
      this.ports.onNotice(this.configReadError
        ? 'WebDAV 配置刷新失败，请重新刷新配置后再试'
        : '请先配置 WebDAV 服务器');
      return false;
    }
    if (this.config?.pendingConfigId !== undefined) return false;
    if (this.config?.configured === true) return true;
    this.ports.onNotice(this.config?.backupPasswordMissing === true ? '请先在服务器配置中补充备份密码' : '请先配置 WebDAV 服务器');
    return false;
  }

  openSheet(sheet: WebDavLibrarySheet): void {
    if (!this.canUseServer()) return;
    if (sheet === 'schedule' && this.preferencesReadError) {
      this.ports.onNotice(SCOPE_UNVERIFIED_MESSAGE);
      return;
    }
    this.sheet = sheet;
    this.sheetVisible = true;
    if (sheet === 'archives') this.archiveRefreshError = false;
    this.ports.onSyncState();
    if (sheet === 'archives') void this.run('list');
  }

  async run(action: WebDavLibraryAction, row?: SyncLibraryArchiveRow): Promise<void> {
    if (!this.canUseServer() || (this.preview !== undefined) !== (action === 'apply')) return;
    if ((action === 'export' || action === 'exportVerified') &&
      (this.preferencesReadError || this.confirmedIncludeOriginals === undefined)) {
      this.ports.onNotice(SCOPE_UNVERIFIED_MESSAGE);
      return;
    }
    if (action === 'remove' && (row?.canDelete !== true || this.readOnly || this.deletionUnavailable)) return;
    const opening = this.opening;
    this.action = action;
    try {
      this.ports.onResetFeedback();
      this.ports.onSyncState();
      await this.performAction(opening, action, row);
    } finally {
      if (this.current(opening)) {
        this.action = undefined;
        this.ports.onSyncState();
      }
    }
  }

  private async performAction(opening: number, action: WebDavLibraryAction, row?: SyncLibraryArchiveRow): Promise<void> {
    const current = (): boolean => this.admitted(opening);
    const library = this.ports.gateway.library;
    let shouldReloadConfig = false;
    let shouldRefreshArchives = false;
    try {
      let outcome: SyncLibraryBackupResult;
      switch (action) {
        case 'export': outcome = await library.backupLibrary(
          this.ports.recovery, this.confirmedIncludeOriginals === true, current); break;
        case 'exportVerified': outcome = await library.backupLibrary(
          this.ports.recovery, this.confirmedIncludeOriginals === true, current, true); break;
        case 'list': outcome = await library.listLibraryArchives(current); break;
        case 'inspect': outcome = await library.previewLibraryBackup(this.ports.recovery, current, row); break;
        case 'apply': outcome = await library.restoreLibraryBackup(this.ports.recovery, current); break;
        default: outcome = await library.removeLibraryArchive(row as SyncLibraryArchiveRow, current);
      }
      if (!current()) return;
      if (action === 'inspect' && outcome.state === 'preview') {
        this.previewTime = row === undefined ? '备份已校验' : formatWebDavBackupDisplayTime(row.fileName);
        this.preview = outcome;
        return;
      }
      if (action === 'list') {
        if (outcome.state === 'listed' || outcome.state === 'empty') {
          this.archives = outcome.archives ?? [];
          this.archiveRefreshError = false;
        } else {
          this.archiveRefreshError = true;
        }
      }
      if (action === 'remove' && outcome.state === 'retirementCompleted') {
        this.archives = this.archives.filter((candidate: SyncLibraryArchiveRow): boolean =>
          !(candidate.providerIdentity === row?.providerIdentity && candidate.fileName === row?.fileName));
        this.ports.onSyncState();
      }
      if (action === 'apply' || outcome.state === 'interrupted') this.ports.onRestoreStateChanged();
      this.preview = undefined;
      if (outcome.state === 'readOnly' && action !== 'remove') this.readOnly = true;
      if (outcome.state === 'readOnly' && action === 'remove') {
        this.deletionUnavailable = true;
      }
      if (outcome.state !== 'listed') this.ports.onNotice(formatLibraryOutcomeNotice(outcome));
      shouldReloadConfig = ((action === 'export' || action === 'exportVerified') && outcome.state === 'exported') ||
        (action === 'remove' && outcome.state === 'retirementCompleted');
      shouldRefreshArchives = action === 'remove' && outcome.state === 'retirementCompleted';
    } catch (_) {
      if (current()) this.ports.onNotice('WebDAV 操作未完成，请重试');
    }
    if (shouldReloadConfig && current()) await this.load(opening);
    if (shouldRefreshArchives && current()) {
      try {
        const list = await library.listLibraryArchives(current);
        if (!current()) return;
        if (list.state === 'listed' || list.state === 'empty') {
          this.archives = list.archives ?? [];
          this.archiveRefreshError = false;
        } else {
          this.archiveRefreshError = true;
        }
      } catch (_) {
        if (current()) this.archiveRefreshError = true;
      }
    }
  }

  edit(): void {
    if (!this.canAct()) return;
    if (this.ports.onOpenConfig?.() === true) return;
    this.editing = true;
    this.ports.onSyncState();
  }

  async resume(): Promise<void> {
    const pending = this.config?.pendingConfigId;
    if (!this.canAct() || pending === undefined) return;
    if (this.config?.configNeedsOriginal === true) {
      this.editing = true;
      this.ports.onSyncState();
      return;
    }
    const opening = this.opening;
    this.action = 'configure';
    this.ports.onSyncState();
    try {
      if (await this.ports.gateway.resumeLibraryConfiguration(pending, () => this.admitted(opening))) {
        if (this.admitted(opening)) this.saved();
      } else if (this.admitted(opening)) this.ports.onNotice('原配置尚未恢复，请核对原服务器信息');
    } finally {
      if (this.current(opening)) {
        this.action = undefined;
        this.ports.onSyncState();
      }
    }
  }

  async abandonPendingConfig(): Promise<void> {
    const pending = this.config?.pendingConfigId;
    if (!this.canAct() || pending === undefined) return;
    const opening = this.opening;
    this.action = 'configure';
    this.ports.onSyncState();
    try {
      await this.ports.gateway.abandonConfigSave(pending, () => this.admitted(opening));
      if (!this.admitted(opening)) return;
      await this.load(opening);
      this.ports.onConfigurationChanged();
      this.ports.onNotice('已放弃未确认的 WebDAV 配置保存');
    } catch (_) {
      if (this.admitted(opening)) this.ports.onNotice('原配置记录尚未清除，请重试');
    } finally {
      if (this.current(opening)) {
        this.action = undefined;
        this.ports.onSyncState();
      }
    }
  }

  saved(): void {
    this.refresh();
    this.ports.onConfigurationChanged();
    this.ports.onNotice('WebDAV 配置已保存');
  }

  cancelPreview(): void {
    this.ports.gateway.library.cancelLibraryPreview(this.ports.recovery);
    this.preview = undefined;
    this.ports.onSyncState();
  }
}
