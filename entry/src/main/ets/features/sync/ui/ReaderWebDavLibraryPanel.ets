import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { resolveReaderButtonMatrixPaint } from '../../../ui/controls/ReaderControlSpecs';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { TOK_BORDER_W, TOK_SPACE_MD, TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { TYPE_APP_ROW_DETAIL, TYPE_APP_ROW_LABEL,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { LocalRecoveryClient as LocalRecoveryGateway } from '../../../app/services/LocalRecoveryService';
import { CategorySection } from '../../../ui/patterns/CategorySection';
import { SyncGateway } from '../application/SyncGateway';
import type { SyncLibraryArchiveRow, SyncLibraryBackupResult, SyncLibraryRemovalStatus } from '../application/SyncWebDavCodec';
import { webDavAutoBackupLabel, type WebDavAutoBackupFrequency } from '../application/WebDavAutoBackupPolicy';
import { formatBackupDisplayTime } from '../application/WebDavLibraryBackup';

type LibraryAction = 'test' | 'saveConfig' | 'export' | 'cleanup' | 'list' | 'inspect' | 'apply' | 'remove' | 'retireParts' |
  'leaveRetirement';

@Component
export struct ReaderWebDavLibraryPanel {
  @Prop @Watch('refreshOpening') navigationGeneration: number = 0;
  @Prop @Watch('refreshOpening') configurationId: string = '';
  @Prop externalBusy: boolean = false;
  editingHost: ReaderEditingVisibility | undefined = undefined;
  isInputAllowed: () => boolean = (): boolean => false;
  onBusyChange: (busy: boolean) => void = (_busy: boolean): void => {};
  onOpenConfig: (() => void) | undefined = undefined;
  onConfigurationChanged: () => void = (): void => {};
  onRestoreStateChanged: () => void = (): void => {};
  @StorageLink('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @State private url: string = '';
  @State private user: string = '';
  @State private password: string = '';
  @State private backupPassword: string = '';
  @State private directory: string = '';
  @State private allowInsecureTls: boolean = false;
  @State private autoBackupFrequency: WebDavAutoBackupFrequency = 'off';
  @State private configured: boolean = false;
  @State @Watch('publishBusy') private editing: boolean = false;
  @State @Watch('publishBusy') private archiveSheetVisible: boolean = false;
  @State @Watch('publishBusy') private autoBackupSheetVisible: boolean = false;
  @State private includeOriginals: boolean = false;
  @State private backupPasswordMissing: boolean = false;
  @State private includeOriginalsSaving: boolean = false;
  @State private pending: boolean = false;
  @State private publicationUnavailable: boolean = false;
  @State private retirementUnavailable: boolean = false;
  @State private localCleanupPending: boolean = false;
  @State private cleanupReceipt: string = '';
  @State private pendingConfigId: string = '';
  @State private configNeedsOriginal: boolean = false;
  @State private removal: SyncLibraryRemovalStatus | undefined = undefined;
  @State private archives: SyncLibraryArchiveRow[] | undefined = undefined;
  private providerIdentity: string | undefined;
  @State private readOnly: boolean = false;
  @State private deletionUnavailable: boolean = false;
  @State @Watch('publishBusy') private loading: boolean = true;
  @State private loadError: boolean = false;
  @State @Watch('publishBusy') private active: LibraryAction | undefined = undefined;
  @State @Watch('publishBusy') private preview: SyncLibraryBackupResult | undefined = undefined;
  @State private previewTimeLabel: string = '';
  private mounted: boolean = false;
  private openingGeneration: number = 0;
  private revision: number = 0;
  private confirmationOpen: boolean = false;
  private reportedBusy: boolean = false;
  private readonly gateway: SyncGateway = new SyncGateway();
  private readonly recovery: LocalRecoveryGateway = new LocalRecoveryGateway();
  private readonly alert: ReaderNativeAlertOwner = new ReaderNativeAlertOwner();
  private readonly feedback: ReaderTransientFeedback = new ReaderTransientFeedback();

  aboutToAppear(): void { this.mounted = true; this.refreshOpening(); }
  aboutToDisappear(): void { this.mounted = false; this.retireOpening(); }

  private retireOpening(): void {
    this.openingGeneration++;
    this.revision++;
    this.alert.retire();
    this.feedback.reset();
    this.confirmationOpen = false;
    this.active = undefined;
    this.preview = undefined;
    this.previewTimeLabel = '';
    this.editing = false;
    this.archiveSheetVisible = false;
    this.autoBackupSheetVisible = false;
    this.readOnly = false;
    this.deletionUnavailable = false;
    this.localCleanupPending = false;
    this.backupPasswordMissing = false;
    this.includeOriginalsSaving = false;
    this.archives = undefined;
    this.password = '';
    this.backupPassword = '';
    this.gateway.cancelLibraryPreview(this.recovery);
    this.publishBusy();
  }

  private publishBusy(): void {
    const busy = this.mounted && (this.editing || this.archiveSheetVisible ||
      this.autoBackupSheetVisible || this.active !== undefined || this.preview !== undefined || this.confirmationOpen);
    if (busy === this.reportedBusy) return;
    this.reportedBusy = busy;
    this.onBusyChange(busy);
  }

  private configuredHostLabel(): string {
    if (!this.configured && !this.backupPasswordMissing) return '未配置';
    const host = this.url.trim().replace(/^https?:\/\//i, '').split('/')[0];
    if (this.backupPasswordMissing) {
      return host.length > 0 ? `${host}（未设备份密码）` : '未设备份密码';
    }
    return host.length > 0 ? host : '已配置';
  }

  private promptConfigRequired(): void {
    const revision = this.revision;
    this.showMessage(this.backupPasswordMissing ? '请先在服务器配置中补充备份密码' : '请先配置 WebDAV 服务器',
      (): boolean => this.current(revision) && this.isInputAllowed());
  }

  private openConfig(): void {
    if (!this.canAct()) return;
    if (this.onOpenConfig !== undefined) this.onOpenConfig();
    else this.editing = true;
  }

  private openAutoBackupSheet(): void {
    if (!this.canAct() || this.editing || this.pendingConfigId.length > 0) return;
    if (!this.configured) { this.promptConfigRequired(); return; }
    this.autoBackupSheetVisible = true;
    this.publishBusy();
  }

  private closeAutoBackupSheet(): void {
    if (!this.autoBackupSheetVisible) return;
    this.autoBackupSheetVisible = false;
    this.publishBusy();
  }

  private async chooseAutoBackupFrequency(frequency: WebDavAutoBackupFrequency): Promise<void> {
    this.closeAutoBackupSheet();
    const revision = this.revision;
    const ok = await this.gateway.setLibraryAutoBackupFrequency(frequency);
    if (!this.current(revision)) return;
    if (ok) {
      this.autoBackupFrequency = frequency;
    } else {
      this.showMessage('自动备份设置保存失败', (): boolean => this.current(revision) && this.isInputAllowed());
    }
  }

  private async toggleIncludeOriginals(enabled: boolean): Promise<void> {
    if (this.externalBusy || !this.canAct() || this.includeOriginalsSaving) return;
    const revision = this.revision;
    this.includeOriginalsSaving = true;
    try {
      const ok = await this.gateway.setLibraryIncludeOriginals(enabled);
      if (!this.current(revision)) return;
      if (ok) {
        this.includeOriginals = enabled;
      } else {
        this.showMessage('包含本地原书设置保存失败', (): boolean => this.current(revision) && this.isInputAllowed());
      }
    } finally {
      if (this.current(revision)) this.includeOriginalsSaving = false;
    }
  }

  private openArchiveSheet(): void {
    if (!this.canAct() || this.editing || this.pendingConfigId.length > 0) return;
    if (!this.configured) { this.promptConfigRequired(); return; }
    this.archiveSheetVisible = true;
    this.publishBusy();
    void this.run('list');
  }

  private closeArchiveSheet(): void {
    if (!this.archiveSheetVisible) return;
    this.archiveSheetVisible = false;
    this.publishBusy();
  }

  private refreshOpening(): void {
    if (!this.mounted) return;
    this.retireOpening();
    void this.readConfiguration(this.revision);
  }

  private current(revision: number): boolean { return this.mounted && this.revision === revision; }

  private canAct(): boolean {
    return this.mounted && !this.externalBusy && this.isInputAllowed() && !this.loading &&
      this.active === undefined && !this.confirmationOpen;
  }

  private async readConfiguration(revision: number, preserveDraft: boolean = false): Promise<void> {
    this.loading = true;
    this.loadError = false;
    try {
      const state = await this.gateway.libraryBackupConfiguration();
      if (!this.current(revision)) return;
      if (!preserveDraft) {
        this.url = state.url;
        this.user = state.user;
        this.directory = state.directory;
        this.allowInsecureTls = state.allowInsecureTls;
      }
      this.autoBackupFrequency = state.autoBackupFrequency;
      this.includeOriginals = state.includeOriginals;
      this.configured = state.configured;
      this.backupPasswordMissing = state.backupPasswordMissing === true;
      if (this.providerIdentity !== state.providerIdentity) {
        this.archives = undefined;
        this.deletionUnavailable = false;
        this.localCleanupPending = false;
      }
      this.providerIdentity = state.providerIdentity;
      this.pending = state.pendingPublication;
      this.publicationUnavailable = state.publicationUnavailable === true;
      this.retirementUnavailable = state.retirementUnavailable === true;
      this.cleanupReceipt = state.cleanupReceipt ?? '';
      this.pendingConfigId = state.pendingConfigId ?? '';
      this.configNeedsOriginal = state.configNeedsOriginal === true;
      this.removal = state.removal;
    } catch (_) {
      hilog.warn(0x5244, 'Reader', 'WebDAV library panel load failed');
      if (this.current(revision)) this.loadError = true;
    } finally {
      if (this.current(revision)) this.loading = false;
    }
    if (this.current(revision) && !this.loadError && this.pendingConfigId.length === 0) {
      void this.refreshLocalCleanup(revision);
    }
  }

  private async refreshLocalCleanup(revision: number): Promise<void> {
    const provider = this.providerIdentity;
    if (provider === undefined || !this.current(revision)) return;
    const opening = this.openingGeneration;
    // Reading the remote list or preview advances the action revision only.
    const current = (): boolean => this.mounted && this.openingGeneration === opening && this.isInputAllowed() &&
      this.providerIdentity === provider && !this.editing && !this.loadError && this.pendingConfigId.length === 0;
    if (!current()) return;
    const status = await this.gateway.sweepLibraryPayloads(provider, current);
    if (current()) this.localCleanupPending = status !== 'done';
  }

  private async run(action: LibraryAction, row?: SyncLibraryArchiveRow): Promise<void> {
    if (!this.canAct() || (action === 'apply') !== (this.preview !== undefined)) return;
    if (action === 'test' && (!this.editing || this.url.trim().length === 0)) return;
    if (action === 'saveConfig' && (!this.editing || this.url.trim().length === 0) &&
      (this.pendingConfigId.length === 0 || this.configNeedsOriginal)) return;
    if (action !== 'saveConfig' && action !== 'test' && (!this.configured || this.editing || this.pendingConfigId.length > 0)) return;
    if ((action === 'export' || action === 'cleanup') && this.publicationUnavailable) return;
    if (action === 'cleanup' && this.cleanupReceipt.length === 0) return;
    if (action === 'remove' && (row === undefined || this.removal !== undefined || this.readOnly || this.deletionUnavailable ||
      this.retirementUnavailable)) return;
    if ((action === 'retireParts' || action === 'leaveRetirement') &&
      (this.removal === undefined || this.retirementUnavailable)) return;
    const revision = ++this.revision;
    const current = (): boolean => this.current(revision) && this.isInputAllowed();
    this.active = action;
    this.feedback.reset();
    let configurationChanged = false;
    let outcome: SyncLibraryBackupResult = { state: 'failed' };
    try {
      if (action === 'test') {
        const tested = await this.gateway.testConnection(this.url.trim(), this.user.trim(), this.password,
          this.directory.trim(), current, this.allowInsecureTls);
        if (!this.current(revision)) return;
        this.active = undefined;
        this.showMessage(tested.ok ? (tested.note ?? 'WebDAV 连接成功') :
          (tested.error ?? 'WebDAV 连接测试失败，请核对地址、账号与密码'), current);
        return;
      } else if (action === 'saveConfig') {
        const recovering = this.pendingConfigId.length > 0;
        const saved = recovering ?
          await this.gateway.resumeLibraryConfiguration(this.pendingConfigId, current,
            this.url, this.user, this.password, this.backupPassword, this.directory) :
          (await this.gateway.saveConfig(this.url, this.user, this.password, this.backupPassword, this.directory,
            undefined, current, this.allowInsecureTls)).ok;
        if (this.current(revision) && saved) {
          configurationChanged = true;
          this.editing = false;
          this.readOnly = false;
          this.deletionUnavailable = false;
          this.archives = undefined;
        }
        if (this.current(revision)) {
          this.password = '';
          this.backupPassword = '';
          this.showMessage(saved ? 'WebDAV 配置已保存' :
            recovering ? '原配置尚未恢复，请核对原 HTTPS 地址、账号和密码' :
              'WebDAV 配置未保存，请核对 HTTPS 地址、账号及备份密码', current);
        }
      } else if (action === 'export' || action === 'cleanup') {
        outcome = await this.gateway.backupLibrary(this.recovery, this.includeOriginals, current,
          action === 'cleanup' ? this.cleanupReceipt : undefined);
      } else if (action === 'list') outcome = await this.gateway.listLibraryArchives(current);
      else if (action === 'inspect') {
        outcome = await this.gateway.previewLibraryBackup(this.recovery, current, row);
        if (this.current(revision) && outcome.state === 'preview') {
          this.previewTimeLabel = row !== undefined ? formatBackupDisplayTime(row.fileName) : '';
        }
      }
      else if (action === 'remove' && row !== undefined) outcome = await this.gateway.removeLibraryArchive(row, current);
      else if (action === 'retireParts' && this.removal !== undefined) {
        outcome = await this.gateway.resumeLibraryRetirement(this.removal.receipt, current);
      } else if (action === 'leaveRetirement' && this.removal !== undefined) {
        outcome = await this.gateway.leaveLibraryRetirement(this.removal.receipt, current);
      } else if (action === 'apply') outcome = await this.gateway.restoreLibraryBackup(this.recovery, current);
    } catch (_) { /* Outcome stays failed for the current owner. */ }
    if (!this.current(revision)) return;
    this.active = undefined;
    if (outcome.state === 'preview') {
      this.preview = outcome;
      return;
    }
    if (action === 'list' && outcome.archives !== undefined) this.archives = outcome.archives;
    this.preview = undefined;
    const removal = action === 'remove' || action === 'retireParts';
    if (outcome.state === 'deletionUnavailable') this.deletionUnavailable = true;
    if (outcome.state === 'readOnly') {
      if (removal) this.deletionUnavailable = true;
      else this.readOnly = true;
    }
    if (action === 'apply' || outcome.state === 'interrupted') this.onRestoreStateChanged();
    if (action !== 'saveConfig' && outcome.state !== 'listed') {
      this.showMessage(action === 'cleanup' && outcome.state === 'exported' ? '本机暂存已清理' :
        removal && outcome.state === 'conflict' ? '所选旧包或替代备份已变化，清理未继续' :
          removal && outcome.state === 'readOnly' ? '服务端不支持安全删除，现有备份仍可读取和恢复' : this.outcomeMessage(outcome), current);
    }
    if (action === 'export' || action === 'cleanup' || action === 'saveConfig' || removal || action === 'leaveRetirement') {
      if (!this.editing || action === 'saveConfig') await this.readConfiguration(revision, this.editing);
      if (removal) {
        const refreshed = await this.gateway.listLibraryArchives(current);
        if (this.current(revision) && refreshed.archives !== undefined) this.archives = refreshed.archives;
      } else if (action === 'export' && outcome.state === 'exported' && this.current(revision)) this.archives = undefined;
    }
    if (configurationChanged && current()) this.onConfigurationChanged();
  }

  private outcomeMessage(outcome: SyncLibraryBackupResult): string {
    switch (outcome.state) {
      case 'exported': return '新备份已上传并完成校验，旧备份已保留';
      case 'cleanupPending': return '远端备份已完成校验，本机暂存待清理';
      case 'retirementPending': return '远端旧包清理待续办，请查看清理状态';
      case 'retirementCompleted': return '所选旧备份已清理';
      case 'retirementAbandoned': return '已放弃本次清理，旧备份仍可读取';
      case 'retirementPaused': return '本次清理已停止，已保留远端文件与清理记录';
      case 'deletionUnavailable': return '服务端不支持安全删除，现有备份仍可读取和恢复';
      case 'cleanupFailed': return '远端旧包清理未完成，可以继续原操作或退出';
      case 'replacementUnverified': return '未能验证可恢复的同库替代备份，清理已暂停。请核对备份口令或远端列表。';
      case 'replacementMissingOriginals': return '替代备份缺少旧备份中的原书，清理已暂停。';
      case 'restored': return '阅读库已恢复';
      case 'cancelled': return '已取消 WebDAV 操作';
      case 'notConfigured': return '请先保存 WebDAV 配置';
      case 'authentication': return 'WebDAV 认证失效，请更新账号和密码';
      case 'readOnly': return 'WebDAV 缺少可靠的安全写入，仍可读取已有备份';
      case 'empty': return '该 WebDAV 目录暂无可恢复的 Reader 书库备份';
      case 'missingDirectory': return 'WebDAV 目录无法创建，请在已有共享目录下设置路径（如 /Backup/Reader）';
      case 'providerChanged': return 'WebDAV 配置已变更，请重新选择备份';
      case 'conflict': return '远端内容与本次备份冲突，已有文件已保留';
      case 'unconfirmed': return '远端写入尚未确认，请核对此次备份';
      case 'tooLarge': return '元数据压缩包超过 1 MB 上限';
      case 'rejected': return '备份校验未通过，请核对密码和文件完整性';
      case 'interrupted': return '请在本地备份中核对未完成的恢复';
      default: return 'WebDAV 操作未完成，请重试';
    }
  }

  private showMessage(message: string, current: () => boolean): void {
    this.feedback.show(() => this.getUIContext(), { message }, current);
  }

  private cancelPreview(): void {
    if (!this.canAct() || this.preview === undefined) return;
    this.gateway.cancelLibraryPreview(this.recovery);
    this.preview = undefined;
  }

  private requestRestore(): void {
    if (!this.canAct() || this.preview === undefined) return;
    const revision = this.revision;
    const current = (): boolean => this.current(revision) && this.isInputAllowed() && this.preview !== undefined;
    this.confirmationOpen = true;
    this.publishBusy();
    try {
      const paint = resolveReaderButtonMatrixPaint('primary', true);
      const decision = this.alert.present((options: ReaderNativeAlertOptions): void => this.getUIContext().showAlertDialog(options),
        'confirmation-cancelable', {
          title: '从 WebDAV 恢复阅读库',
          message: '已校验的备份将替换当前阅读库。导入的联网书源和自动更新需重新启用。',
          primaryButton: { value: '取消', action: (): void => {} },
          secondaryButton: { value: '替换并恢复', style: DialogButtonStyle.HIGHLIGHT,
            backgroundColor: readerAppColor(paint.surface, this.scheme), fontColor: readerAppColor(paint.ink, this.scheme),
            action: (): void => {
              this.confirmationOpen = false;
              if (current()) void this.run('apply');
              this.publishBusy();
            } },
        }, current);
      void decision.decision.then((result): void => {
        if (!current()) return;
        this.confirmationOpen = false;
        this.publishBusy();
        if (result === 'native-failure') this.showMessage('暂时无法确认恢复，请重试', current);
      });
    } catch (_) {
      this.confirmationOpen = false;
      this.publishBusy();
      if (current()) this.showMessage('暂时无法确认恢复，请重试', current);
    }
  }

  private requestArchiveRemoval(row: SyncLibraryArchiveRow): void {
    if (!this.canAct() || this.preview !== undefined || this.removal !== undefined ||
      this.readOnly || this.deletionUnavailable || this.retirementUnavailable || !row.canDelete) return;
    const revision = this.revision;
    const current = (): boolean => this.current(revision) && this.isInputAllowed() &&
      this.removal === undefined && !this.retirementUnavailable &&
      this.archives?.some((candidate: SyncLibraryArchiveRow): boolean => candidate.fileName === row.fileName &&
        candidate.providerIdentity === row.providerIdentity &&
        candidate.canDelete) === true;
    this.confirmationOpen = true;
    this.publishBusy();
    try {
      const paint = resolveReaderButtonMatrixPaint('danger', true);
      const decision = this.alert.present((options: ReaderNativeAlertOptions): void => this.getUIContext().showAlertDialog(options),
        'confirmation-cancelable', {
          title: '删除此备份？',
          message: formatBackupDisplayTime(row.fileName),
          primaryButton: { value: '取消', action: (): void => {} },
          secondaryButton: { value: '删除', style: DialogButtonStyle.HIGHLIGHT,
            backgroundColor: readerAppColor(paint.surface, this.scheme), fontColor: readerAppColor(paint.ink, this.scheme),
            action: (): void => {
              this.confirmationOpen = false;
              if (current()) void this.run('remove', row);
              this.publishBusy();
            } },
        }, current);
      void decision.decision.then((result): void => {
        if (!current()) return;
        this.confirmationOpen = false;
        this.publishBusy();
        if (result === 'native-failure') this.showMessage('暂时无法确认远端清理，请重试', current);
      });
    } catch (_) {
      this.confirmationOpen = false;
      this.publishBusy();
      if (current()) this.showMessage('暂时无法确认远端清理，请重试', current);
    }
  }

  private archiveDate(row: SyncLibraryArchiveRow): string {
    return formatBackupDisplayTime(row.fileName);
  }

  private archiveSize(row: SyncLibraryArchiveRow): string {
    return row.bytes >= 1024 * 1024 ? `${(row.bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.ceil(row.bytes / 1024)} KB`;
  }

  private archiveLibrary(row: SyncLibraryArchiveRow): string {
    return row.library === 'same' ? '本库备份' : row.library === 'other' ? '其他书库' : '书库未知';
  }

  @Builder
  private field(label: string, text: string, secret: boolean, change: (value: string) => void, showTopDivider: boolean = true) {
    ReaderFormRow({ kind: 'standard', label, showTopDivider, contentMinWidth: 156 }) {
      ReaderFormField({ scheme: this.scheme, specId: 'sync-credential', text, password: secret,
        editingHost: this.editingHost,
        fieldAccessibilityLabel: label, isEditable: this.active === undefined, onTextChange: change });
    }
  }

  @Builder
  private configuration() {
    this.field('服务器地址', this.url, false, (value: string): void => { if (this.canAct()) this.url = value; }, false);
    this.field('账号', this.user, false, (value: string): void => { if (this.canAct()) this.user = value; });
    this.field('密码', this.password, true, (value: string): void => { if (this.canAct()) this.password = value; });
    this.field('备份密码', this.backupPassword, true, (value: string): void => { if (this.canAct()) this.backupPassword = value; });
    this.field('备份目录', this.directory, false, (value: string): void => { if (this.canAct()) this.directory = value; });
    ReaderFormRow({ label: '信任自签证书',
      actionEnabled: this.canAct(),
      onLabelAction: (): void => { if (this.canAct()) this.allowInsecureTls = !this.allowInsecureTls; } }) {
      ReaderToggle({ value: this.allowInsecureTls, specId: 'standard-toggle', accessibilityLabel: '信任自签证书',
        actionEnabled: this.canAct(), onToggle: (value: boolean): void => {
          if (this.canAct()) this.allowInsecureTls = value;
        } });
    }
    Column({ space: TOK_SPACE_SM }) {
      ReaderButton({ scheme: this.scheme, variant: 'tonal', label: '测试连接', layout: 'full',
        actionEnabled: this.canAct() && this.url.trim().length > 0,
        onAction: (): void => { void this.run('test'); } });
      Row({ space: TOK_SPACE_SM }) {
        ReaderButton({ scheme: this.scheme, variant: 'subtle', label: '取消', layout: 'equal',
          onAction: (): void => { if (this.canAct()) this.refreshOpening(); } });
        ReaderButton({ scheme: this.scheme, variant: 'primary',
          label: this.pendingConfigId.length > 0 ? '续办原配置' : '保存', layout: 'equal',
          onAction: (): void => { void this.run('saveConfig'); } });
      }.width('100%');
    }.width('100%').padding(TOK_SPACE_SM);
  }

  @Builder
  private configNotice() {
    ReaderRecoveryNotice({ tag: '配置保存待核对', actionLabel: this.configNeedsOriginal ? '重填原配置' : '续办原配置',
      view: { visible: true, canRetry: true, generation: this.revision,
        message: this.configNeedsOriginal ? '请输入原 HTTPS 地址、目录、账号和密码以继续。' : '将从已保存配置继续。' },
      onReconcile: (expected: number): void => {
        if (!this.current(expected) || !this.canAct()) return;
        if (this.configNeedsOriginal) this.editing = true;
        else void this.run('saveConfig');
      } });
  }

  @Builder
  private retirementNotice() {
    ReaderRecoveryNotice({ tag: '远端旧包清理待续办',
      actionLabel: this.removal?.phase === 'manifest' ? '核对所选旧备份' : '继续清理分片',
      secondaryActionLabel: this.removal?.phase === 'manifest' ? '放弃本次清理' : '退出本次清理',
      view: { visible: true, canRetry: true, generation: this.revision,
        message: this.removal?.phase === 'waiting' ? `为已开始的读取保留分片，预计还需 ${this.removal?.waitMinutes ?? 0} 分钟。` :
          '只续办已确认的旧备份，不重新上传。' },
      onReconcile: (expected: number): void => { if (this.current(expected)) void this.run('retireParts'); },
      onSecondaryAction: (expected: number): void => { if (this.current(expected)) void this.run('leaveRetirement'); } });
  }

  @Builder
  private deletionUnavailableNotice() {
    ReaderRecoveryNotice({ tag: '服务端不支持安全删除',
      view: { visible: true, canRetry: false, generation: this.revision, message: '现有备份仍可读取和恢复。' } });
  }

  @Builder
  private localJournalNotice() {
    ReaderRecoveryNotice({ tag: '本机操作日志待核对', actionLabel: '重新核对日志',
      view: { visible: true, canRetry: true, generation: this.revision,
        message: this.publicationUnavailable && this.retirementUnavailable ? '备份和删除日志暂不可读，远端备份仍可读取。' :
          this.publicationUnavailable ? '备份日志暂不可读，远端备份仍可读取。' : '删除日志暂不可读，远端备份仍可读取。' },
      onReconcile: (expected: number): void => {
        if (this.current(expected) && this.canAct()) void this.readConfiguration(expected);
      } });
  }

  @Builder
  private localCleanupNotice() {
    ReaderRecoveryNotice({ tag: '本机暂存待清理', actionLabel: '重试清理',
      view: { visible: true, canRetry: true, generation: this.revision,
        message: '本机暂存文件暂未清理，远端备份仍可读取。' },
      onReconcile: (expected: number): void => {
        if (this.current(expected) && this.canAct()) void this.refreshLocalCleanup(expected);
      } });
  }

  @Builder
  private archiveSheetContent() {
    Column({ space: TOK_SPACE_SM }) {
      Row()
        .width(36).height(4).borderRadius(2)
        .backgroundColor(readerAppColor('TOK_READ_HANDLE', this.scheme));
      Row() {
        Text('恢复备份')
          .fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(FontWeight.Medium)
          .fontSize(17).lineHeight('22fp')
          .fontColor(readerAppColor('TOK_INK', this.scheme));
        Blank();
        ReaderButton({ scheme: this.scheme, variant: 'subtle', label: '关闭',
          onAction: (): void => { this.closeArchiveSheet(); } });
      }.width('100%').padding({ left: TOK_SPACE_MD, right: TOK_SPACE_SM });
      if (this.active === 'list') {
        Column() {
          ReaderPageState({ variant: 'inline', padded: false, loading: true, title: '正在读取…' });
        }.width('100%').padding(TOK_SPACE_MD);
      } else if ((this.archives?.length ?? 0) === 0) {
        ReaderFormRow({ label: '暂无备份', showTopDivider: false });
      } else {
        Scroll() {
          Column() {
            ForEach(this.archives ?? [], (row: SyncLibraryArchiveRow, index: number): void => {
              Row({ space: TOK_SPACE_SM }) {
                Button({ type: ButtonType.Normal, stateEffect: false }) {
                  Text(this.archiveDate(row))
                    .width('100%').textAlign(TextAlign.Start)
                    .fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
                    .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp).lineHeight(`${TYPE_APP_ROW_LABEL.lineHeightFp ?? 21}fp`)
                    .fontFeature('"tnum" on')
                    .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
                    .fontColor(readerAppColor('TOK_INK', this.scheme));
                }
                  .layoutWeight(1).constraintSize({ minHeight: 52 }).padding({ left: TOK_SPACE_MD, right: TOK_SPACE_SM, top: 6, bottom: 6 })
                  .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 0, 0, true))
                  .onClick((): void => {
                    this.closeArchiveSheet();
                    void this.run('inspect', row);
                  });
                if (row.canDelete && this.removal === undefined && !this.readOnly && !this.deletionUnavailable && !this.retirementUnavailable) {
                  Button('删除', { type: ButtonType.Normal, stateEffect: false })
                    .constraintSize({ minHeight: 52 }).padding({ left: TOK_SPACE_SM, right: TOK_SPACE_MD })
                    .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 0, 0, true))
                    .fontSize(14).fontColor(readerAppColor('TOK_DANGER', this.scheme))
                    .onClick((): void => { this.requestArchiveRemoval(row); });
                }
              }
                .width('100%')
                .border({ width: { top: index === 0 ? 0 : TOK_BORDER_W }, color: readerAppColor('TOK_ROW_DIVIDER', this.scheme) });
            }, (row: SyncLibraryArchiveRow): string => row.fileName);
          }.width('100%');
        }.width('100%').constraintSize({ maxHeight: this.sheetListMaxHeight() }).scrollBar(BarState.Auto);
      }
    }.width('100%').padding({ top: TOK_SPACE_SM });
  }

  private sheetMaxHeight(): number {
    this.metricsRevision;
    const h = readerWindowMetrics().windowRect.height;
    return Math.round((h > 0 ? h : 780) * 0.8);
  }

  private sheetListMaxHeight(): number {
    return Math.max(140, Math.min(360, this.sheetMaxHeight() - 128));
  }

  @Builder
  private pendingNotice() {
    ReaderRecoveryNotice({ tag: this.cleanupReceipt.length > 0 ? '本机暂存待清理' : '备份待核对',
      actionLabel: this.cleanupReceipt.length > 0 ? '清理本机暂存' : '核对此次备份',
      view: { visible: true, canRetry: true, generation: this.revision,
        message: this.cleanupReceipt.length > 0 ? '远端备份已校验确认。' : '将核对原备份，有缺失时继续上传同一份加密内容。' },
      onReconcile: (expected: number): void => {
        if (this.current(expected)) void this.run(this.cleanupReceipt.length > 0 ? 'cleanup' : 'export');
      } });
  }

  @Builder
  private processing() {
    ReaderPageState({ variant: 'inline', padded: false, loading: true,
      title: this.loading ? '正在读取…' : this.active === 'test' ? '正在测试连接…' :
        this.active === 'saveConfig' ? '正在保存…' :
        this.active === 'export' ? '正在备份…' : this.active === 'cleanup' ? '正在清理暂存…' :
          this.active === 'list' ? '正在读取备份…' : this.active === 'remove' || this.active === 'retireParts' ?
            '正在删除备份…' : this.active === 'leaveRetirement' ? '正在取消清理…' :
              this.active === 'inspect' ? '正在读取备份…' : '正在恢复阅读库…' });
  }

  @Builder
  private statusReadFailed() {
    ReaderPageState({ variant: 'inline', padded: false, title: 'WebDAV 配置暂时无法读取', actionLabel: '重试',
      secondaryActionLabel: '服务器配置',
      actionGeneration: this.revision,
      onAction: (expected: number): void => {
        if (this.current(expected) && this.canAct()) void this.readConfiguration(expected);
      },
      onSecondaryAction: (expected: number): void => {
        if (this.current(expected) && this.canAct()) this.openConfig();
      } });
  }

  @Builder
  private autoBackupSheetContent() {
    Column({ space: TOK_SPACE_SM }) {
      Row()
        .width(36).height(4).borderRadius(2)
        .backgroundColor(readerAppColor('TOK_READ_HANDLE', this.scheme));
      Row() {
        Text('自动备份')
          .fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(FontWeight.Medium)
          .fontSize(17).lineHeight('22fp')
          .fontColor(readerAppColor('TOK_INK', this.scheme));
        Blank();
        ReaderButton({ scheme: this.scheme, variant: 'subtle', label: '关闭',
          onAction: (): void => { this.closeAutoBackupSheet(); } });
      }.width('100%').padding({ left: TOK_SPACE_MD, right: TOK_SPACE_SM });
      Scroll() {
        Column() {
          ForEach(['off', 'daily', 'onBackground'] as WebDavAutoBackupFrequency[],
            (option: WebDavAutoBackupFrequency, index: number): void => {
              Button({ type: ButtonType.Normal, stateEffect: false }) {
                Row() {
                  Text(webDavAutoBackupLabel(option))
                    .layoutWeight(1).textAlign(TextAlign.Start)
                    .fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
                    .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp).lineHeight(`${TYPE_APP_ROW_LABEL.lineHeightFp ?? 21}fp`)
                    .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
                    .fontColor(readerAppColor('TOK_INK', this.scheme));
                  if (this.autoBackupFrequency === option) {
                    Text('✓')
                      .fontSize(16).fontWeight(FontWeight.Medium)
                      .fontColor(readerAppColor('app.action.fill', this.scheme));
                  }
                }.width('100%').padding({ left: TOK_SPACE_MD, right: TOK_SPACE_MD, top: 6, bottom: 6 });
              }
                .width('100%').constraintSize({ minHeight: 52 })
                .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 0, 0, true))
                .border({ width: { top: index === 0 ? 0 : TOK_BORDER_W }, color: readerAppColor('TOK_ROW_DIVIDER', this.scheme) })
                .onClick((): void => { void this.chooseAutoBackupFrequency(option); });
            }, (option: WebDavAutoBackupFrequency): string => option);
        }.width('100%');
      }.width('100%').constraintSize({ maxHeight: this.sheetListMaxHeight() }).scrollBar(BarState.Auto);
    }.width('100%').padding({ top: TOK_SPACE_SM });
  }

  @Builder
  private actions() {
    if (this.preview !== undefined) {
      ReaderFormRow({ kind: 'standard', showTopDivider: false,
        label: this.previewTimeLabel.length > 0 ? this.previewTimeLabel : '备份已校验',
        secondaryText: `包含原书 ${this.preview.included ?? 0} 本，缺少原书 ${this.preview.missing ?? 0} 本` });
      Row({ space: TOK_SPACE_SM }) {
        ReaderButton({ scheme: this.scheme, variant: 'subtle', label: '取消', layout: 'equal',
          onAction: (): void => this.cancelPreview() });
        ReaderButton({ scheme: this.scheme, variant: 'primary', label: '恢复…', layout: 'equal',
          onAction: (): void => this.requestRestore() });
      }.width('100%').padding(TOK_SPACE_SM);
    } else {
      ReaderFormRow({ label: '服务器配置', disclosure: true, showTopDivider: false,
        actionEnabled: !this.externalBusy && this.canAct(),
        onAction: (): void => { this.openConfig(); } }) {
        Text(this.configuredHostLabel())
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
          .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).constraintSize({ maxWidth: 160 })
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }
      if (this.backupPasswordMissing) {
        Column() {
          ReaderRecoveryNotice({ tag: '需要补充备份密码', actionLabel: '去配置',
            view: { visible: true, canRetry: true, generation: this.revision,
              message: '已保留原有服务器信息，请补充备份加密密码后再执行备份或恢复。' },
            onReconcile: (expected: number): void => {
              if (this.current(expected) && this.canAct()) this.openConfig();
            } });
        }.width('100%').padding(TOK_SPACE_SM);
      }
      if (this.configured) {
        if (this.publicationUnavailable || this.retirementUnavailable) {
          Column() { this.localJournalNotice(); }.width('100%').padding(TOK_SPACE_SM);
        }
        if (this.localCleanupPending) {
          Column() { this.localCleanupNotice(); }.width('100%').padding(TOK_SPACE_SM);
        }
        if (this.removal !== undefined && !this.retirementUnavailable) {
          Column() { this.retirementNotice(); }.width('100%').padding(TOK_SPACE_SM);
        }
        if (this.deletionUnavailable) {
          Column() { this.deletionUnavailableNotice(); }.width('100%').padding(TOK_SPACE_SM);
        }
        if (!this.publicationUnavailable && (this.cleanupReceipt.length > 0 || (this.pending && !this.readOnly))) {
          Column() { this.pendingNotice(); }.width('100%').padding(TOK_SPACE_SM);
        }
      }
      ReaderFormRow({ label: '自动备份', disclosure: true,
        actionEnabled: !this.externalBusy && this.canAct(),
        onAction: (): void => { this.openAutoBackupSheet(); } }) {
        Text(webDavAutoBackupLabel(this.autoBackupFrequency))
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
          .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }
      ReaderFormRow({ label: '包含本地原书',
        actionEnabled: !this.externalBusy && this.canAct() && !this.includeOriginalsSaving,
        onLabelAction: (): void => { void this.toggleIncludeOriginals(!this.includeOriginals); } }) {
        ReaderToggle({ value: this.includeOriginals, specId: 'standard-toggle', accessibilityLabel: '包含本地原书',
          actionEnabled: !this.externalBusy && this.canAct() && !this.includeOriginalsSaving,
          onToggle: (value: boolean): void => {
            void this.toggleIncludeOriginals(value);
          } });
      }
      ReaderFormRow({ label: '恢复备份', disclosure: true,
        actionEnabled: !this.externalBusy && this.canAct(),
        onAction: (): void => { this.openArchiveSheet(); } });
      if (!this.pending && this.cleanupReceipt.length === 0 && !this.publicationUnavailable) {
        Column() {
          ReaderButton({ scheme: this.scheme, variant: 'primary', visualSize: 'large', label: '立即备份', layout: 'full',
            actionEnabled: !this.externalBusy && this.canAct(),
            onAction: (): void => {
              if (!this.configured) { this.promptConfigRequired(); return; }
              void this.run('export');
            } });
        }
          .width('100%')
          .padding({ top: TOK_SPACE_SM, bottom: TOK_SPACE_MD, left: TOK_SPACE_MD, right: TOK_SPACE_MD })
          .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_ROW_DIVIDER', this.scheme) });
      }
    }
  }

  build() {
    Stack() {
      CategorySection({ title: 'WebDAV 备份' }) {
        if (this.loading || (this.active !== undefined && this.active !== 'list')) {
          Column() { this.processing(); }.width('100%').padding(TOK_SPACE_SM);
        } else if (this.editing) {
          this.configuration();
        } else if (this.loadError) {
          Column() { this.statusReadFailed(); }.width('100%').padding(TOK_SPACE_SM);
        } else if (this.pendingConfigId.length > 0) {
          Column() { this.configNotice(); }.width('100%').padding(TOK_SPACE_SM);
        } else {
          this.actions();
        }
      }
      ReaderBottomSheet({
        visible: this.archiveSheetVisible,
        specId: 'bookshelf-book-action',
        surfaceWidth: Math.min(420, readerWindowMetrics().windowRect.width > 0 ? readerWindowMetrics().windowRect.width : 390),
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        scrollable: false,
        maxSurfaceHeight: this.sheetMaxHeight(),
        nativeId: 'reader-webdav-archive-sheet',
        drainPendingClose: true,
        content: (): void => { this.archiveSheetContent(); },
        onRequestClose: (): void => { this.closeArchiveSheet(); },
      });
      ReaderBottomSheet({
        visible: this.autoBackupSheetVisible,
        specId: 'bookshelf-book-action',
        surfaceWidth: Math.min(420, readerWindowMetrics().windowRect.width > 0 ? readerWindowMetrics().windowRect.width : 390),
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        scrollable: false,
        maxSurfaceHeight: this.sheetMaxHeight(),
        nativeId: 'reader-webdav-auto-backup-sheet',
        drainPendingClose: true,
        content: (): void => { this.autoBackupSheetContent(); },
        onRequestClose: (): void => { this.closeAutoBackupSheet(); },
      });
    }.width('100%');
  }
}
