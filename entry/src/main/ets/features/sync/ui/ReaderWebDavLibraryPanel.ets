import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { resolveReaderButtonMatrixPaint } from '../../../ui/controls/ReaderControlSpecs';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { TOK_BORDER_W, TOK_SPACE_MD, TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { TYPE_APP_ROW_DETAIL,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { LocalRecoveryClient as LocalRecoveryGateway } from '../../../app/services/LocalRecoveryService';
import { CategorySection } from '../../../ui/patterns/CategorySection';
import { SyncGateway } from '../application/SyncGateway';
import { WebDavConfigurationForm } from './ReaderWebDavConfigPage';
import type { SyncLibraryArchiveRow, SyncLibraryBackupResult } from '../application/SyncWebDavCodec';
import { webDavAutoBackupLabel, type WebDavAutoBackupFrequency } from '../application/WebDavAutoBackupPolicy';
import { formatBackupDisplayTime } from '../application/WebDavLibraryBackup';

type LibraryAction = 'export' | 'list' | 'inspect' | 'apply' | 'remove';
type LibrarySheet = 'archives' | 'schedule';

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
  @State private autoBackupFrequency: WebDavAutoBackupFrequency = 'off';
  @State private configured: boolean = false;
  @State @Watch('publishBusy') private editing: boolean = false;
  @State @Watch('publishBusy') private sheet: LibrarySheet | undefined;
  @State private includeOriginals: boolean = false;
  @State private backupPasswordMissing: boolean = false;
  @State private includeOriginalsSaving: boolean = false;
  @State private localCleanupPending: boolean = false;
  @State private pendingConfigId: string = '';
  @State private configNeedsOriginal: boolean = false;
  @State private archives: SyncLibraryArchiveRow[] | undefined = undefined;
  private providerIdentity: string | undefined;
  @State private readOnly: boolean = false;
  @State private deletionUnavailable: boolean = false;
  @State @Watch('publishBusy') private loading: boolean = true;
  @State private loadError: boolean = false;
  @State @Watch('publishBusy') private active: LibraryAction | 'continueConfig' | undefined = undefined;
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
    this.sheet = undefined;
    this.readOnly = false;
    this.deletionUnavailable = false;
    this.localCleanupPending = false;
    this.backupPasswordMissing = false;
    this.includeOriginalsSaving = false;
    this.archives = undefined;
    this.gateway.library.cancelLibraryPreview(this.recovery);
    this.publishBusy();
  }

  private publishBusy(): void {
    const busy = this.mounted && (this.editing || this.sheet !== undefined || this.active !== undefined || this.preview !== undefined || this.confirmationOpen);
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

  private openSheet(sheet: LibrarySheet): void {
    if (!this.canAct() || this.editing || this.pendingConfigId.length > 0) return;
    if (!this.configured) { this.promptConfigRequired(); return; }
    this.sheet = sheet;
    if (sheet === 'archives') void this.run('list');
  }

  private async chooseAutoBackupFrequency(frequency: WebDavAutoBackupFrequency): Promise<void> {
    if (!this.canAct()) return;
    this.sheet = undefined;
    const revision = this.revision;
    const ok = await this.gateway.library.setLibraryAutoBackupFrequency(frequency);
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
      const ok = await this.gateway.library.setLibraryIncludeOriginals(enabled);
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

  private async readConfiguration(revision: number): Promise<void> {
    this.loading = true;
    this.loadError = false;
    try {
      const state = await this.gateway.library.libraryBackupConfiguration();
      if (!this.current(revision)) return;
      this.url = state.url;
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
      this.pendingConfigId = state.pendingConfigId ?? '';
      this.configNeedsOriginal = state.configNeedsOriginal === true;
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
    const status = await this.gateway.library.sweepLibraryPayloads(provider, current);
    if (current()) this.localCleanupPending = status !== 'done';
  }

  private async run(action: LibraryAction, row?: SyncLibraryArchiveRow): Promise<void> {
    if (!this.canAct() || (action === 'apply') !== (this.preview !== undefined)) return;
    if (!this.configured || this.editing || this.pendingConfigId.length > 0) return;
    if (action === 'remove' && (row === undefined || this.readOnly || this.deletionUnavailable)) return;
    const revision = ++this.revision;
    const current = (): boolean => this.current(revision) && this.isInputAllowed();
    this.active = action;
    this.feedback.reset();
    let outcome: SyncLibraryBackupResult = { state: 'failed' };
    try {
      if (action === 'export') {
        outcome = await this.gateway.library.backupLibrary(this.recovery, this.includeOriginals, current);
      } else if (action === 'list') outcome = await this.gateway.library.listLibraryArchives(current);
      else if (action === 'inspect') {
        outcome = await this.gateway.library.previewLibraryBackup(this.recovery, current, row);
        if (this.current(revision) && outcome.state === 'preview') {
          this.previewTimeLabel = row !== undefined ? formatBackupDisplayTime(row.fileName) : '';
        }
      }
      else if (action === 'remove' && row !== undefined) outcome = await this.gateway.library.removeLibraryArchive(row, current);
      else if (action === 'apply') outcome = await this.gateway.library.restoreLibraryBackup(this.recovery, current);
    } catch (_) { /* Outcome stays failed for the current owner. */ }
    if (!this.current(revision)) return;
    this.active = undefined;
    if (outcome.state === 'preview') {
      this.preview = outcome;
      return;
    }
    if (action === 'list' && outcome.archives !== undefined) this.archives = outcome.archives;
    this.preview = undefined;
    const removal = action === 'remove';
    if (outcome.state === 'deletionUnavailable') this.deletionUnavailable = true;
    if (outcome.state === 'readOnly') {
      if (removal) this.deletionUnavailable = true;
      else this.readOnly = true;
    }
    if (action === 'apply' || outcome.state === 'interrupted') this.onRestoreStateChanged();
    if (outcome.state !== 'listed') {
      this.showMessage(this.outcomeMessage(outcome), current);
    }
    if (action === 'export' || removal) {
      if (!this.editing) await this.readConfiguration(revision);
      if (removal) {
        const refreshed = await this.gateway.library.listLibraryArchives(current);
        if (this.current(revision) && refreshed.archives !== undefined) this.archives = refreshed.archives;
      } else if (action === 'export' && outcome.state === 'exported' && this.current(revision)) this.archives = undefined;
    }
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
    this.gateway.library.cancelLibraryPreview(this.recovery);
    this.preview = undefined;
  }

  private confirm(action: 'apply' | 'remove', row?: SyncLibraryArchiveRow): void {
    if (!this.canAct() || (action === 'apply') !== (this.preview !== undefined)) return;
    if (action === 'remove' && (row?.canDelete !== true || this.readOnly || this.deletionUnavailable)) return;
    const revision = this.revision;
    const current = (): boolean => this.current(revision) && this.isInputAllowed() &&
      (action === 'apply' ? this.preview !== undefined :
        this.archives?.some((candidate: SyncLibraryArchiveRow): boolean =>
          candidate.fileName === row?.fileName && candidate.providerIdentity === row?.providerIdentity && candidate.canDelete) === true);
    this.confirmationOpen = true;
    this.publishBusy();
    const failed = (): void => {
      if (!current()) return;
      this.confirmationOpen = false;
      this.publishBusy();
      this.showMessage('暂时无法确认操作，请重试', current);
    };
    try {
      const paint = resolveReaderButtonMatrixPaint(action === 'apply' ? 'primary' : 'danger', true);
      const decision = this.alert.present((options: ReaderNativeAlertOptions): void => this.getUIContext().showAlertDialog(options),
        'confirmation-cancelable', {
          title: action === 'apply' ? '从 WebDAV 恢复阅读库' : '删除此备份？',
          message: row === undefined ? '已校验的备份将替换当前阅读库。导入的联网书源和自动更新需重新启用。' :
            formatBackupDisplayTime(row.fileName),
          primaryButton: { value: '取消', action: (): void => {} },
          secondaryButton: { value: action === 'apply' ? '替换并恢复' : '删除', style: DialogButtonStyle.HIGHLIGHT,
            backgroundColor: readerAppColor(paint.surface, this.scheme), fontColor: readerAppColor(paint.ink, this.scheme),
            action: (): void => {
              this.confirmationOpen = false;
              if (current()) void this.run(action, row);
              this.publishBusy();
            } },
        }, current);
      void decision.decision.then((result): void => {
        if (result === 'native-failure') { failed(); return; }
        if (!current()) return;
        this.confirmationOpen = false;
        this.publishBusy();
      });
    } catch (_) { failed(); }
  }

  private async continueStoredConfiguration(): Promise<void> {
    const revision = ++this.revision;
    const current = (): boolean => this.current(revision) && this.isInputAllowed();
    this.active = 'continueConfig';
    const saved = await this.gateway.resumeLibraryConfiguration(this.pendingConfigId, current);
    if (!this.current(revision)) return;
    this.active = undefined;
    if (!current()) return;
    if (saved) {
      await this.readConfiguration(revision);
      if (current()) this.onConfigurationChanged();
    } else this.showMessage('原配置尚未恢复，请核对原服务器信息', current);
  }

  @Builder
  private configNotice() {
    ReaderRecoveryNotice({ tag: '配置保存待核对', actionLabel: this.configNeedsOriginal ? '重填原配置' : '续办原配置',
      view: { visible: true, canRetry: true, generation: this.revision,
        message: this.configNeedsOriginal ? '请输入原 HTTPS 地址、目录、账号和密码以继续。' : '将从已保存配置继续。' },
      onReconcile: (expected: number): void => {
        if (!this.current(expected) || !this.canAct()) return;
        if (this.configNeedsOriginal) this.editing = true;
        else void this.continueStoredConfiguration();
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

  private sheetMaxHeight(): number {
    this.metricsRevision;
    const height = readerWindowMetrics().windowRect.height;
    return Math.round((height > 0 ? height : 780) * 0.8);
  }

  @Builder
  private sheetContent() {
    Column({ space: TOK_SPACE_SM }) {
      Row() {
        Text(this.sheet === 'archives' ? '恢复备份' : '自动备份').fontColor(readerAppColor('TOK_INK', this.scheme));
        Blank();
        ReaderButton({ scheme: this.scheme, variant: 'subtle', label: '关闭',
          onAction: (): void => { this.sheet = undefined; } });
      }.width('100%').padding(TOK_SPACE_MD);
      if (this.active === 'list') {
        ReaderPageState({ variant: 'inline', padded: true, loading: true, title: '正在读取备份…' });
      } else {
        Scroll() {
          Column() {
            if (this.sheet === 'archives') {
              if ((this.archives?.length ?? 0) === 0) { ReaderFormRow({ label: '暂无备份' }); }
              ForEach(this.archives ?? [], (row: SyncLibraryArchiveRow): void => {
                Row({ space: TOK_SPACE_SM }) {
                  ReaderButton({ scheme: this.scheme, variant: 'subtle', label: formatBackupDisplayTime(row.fileName),
                    layout: 'equal', actionEnabled: this.canAct(), onAction: (): void => {
                      this.sheet = undefined;
                      void this.run('inspect', row);
                    } });
                  if (row.canDelete && !this.readOnly && !this.deletionUnavailable) {
                    ReaderButton({ scheme: this.scheme, variant: 'danger', label: '删除',
                      actionEnabled: this.canAct(), onAction: (): void => this.confirm('remove', row) });
                  }
                }.width('100%').padding(TOK_SPACE_SM);
              }, (row: SyncLibraryArchiveRow): string => row.fileName);
            } else {
              ForEach(['off', 'daily', 'onBackground'] as WebDavAutoBackupFrequency[],
                (option: WebDavAutoBackupFrequency): void => {
                  ReaderFormRow({ label: webDavAutoBackupLabel(option),
                    secondaryText: this.autoBackupFrequency === option ? '已选择' : '',
                    actionEnabled: this.canAct(), onAction: (): void => { void this.chooseAutoBackupFrequency(option); } });
                }, (option: WebDavAutoBackupFrequency): string => option);
            }
          }.width('100%');
        }.width('100%').constraintSize({ maxHeight: Math.max(140, Math.min(360, this.sheetMaxHeight() - 128)) });
      }
    }.width('100%');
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
  private actions() {
    if (this.preview !== undefined) {
      ReaderFormRow({ kind: 'standard', showTopDivider: false,
        label: this.previewTimeLabel.length > 0 ? this.previewTimeLabel : '备份已校验',
        secondaryText: `包含原书 ${this.preview.included ?? 0} 本，缺少原书 ${this.preview.missing ?? 0} 本` });
      Row({ space: TOK_SPACE_SM }) {
        ReaderButton({ scheme: this.scheme, variant: 'subtle', label: '取消', layout: 'equal',
          onAction: (): void => this.cancelPreview() });
        ReaderButton({ scheme: this.scheme, variant: 'primary', label: '恢复…', layout: 'equal',
          onAction: (): void => this.confirm('apply') });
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
      if (this.localCleanupPending) {
        Column() { this.localCleanupNotice(); }.width('100%').padding(TOK_SPACE_SM);
      }
      if (this.deletionUnavailable) {
        ReaderRecoveryNotice({ tag: '服务端不支持安全删除',
          view: { visible: true, canRetry: false, generation: this.revision, message: '现有备份仍可读取和恢复。' } });
      }
      ReaderFormRow({ label: '自动备份', disclosure: true,
        actionEnabled: !this.externalBusy && this.canAct(),
        onAction: (): void => { this.openSheet('schedule'); } }) {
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
        onAction: (): void => { this.openSheet('archives'); } });
      if (!this.readOnly) {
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
          ReaderPageState({ variant: 'inline', padded: true, loading: true,
            title: this.loading ? '正在读取…' : '正在处理 WebDAV 操作…' });
        } else if (this.editing) {
          WebDavConfigurationForm({ inline: true, enabled: this.isInputAllowed() && !this.externalBusy,
            editingHost: this.editingHost, onCancel: (): void => this.refreshOpening(),
            onSaved: (): void => { this.refreshOpening(); this.onConfigurationChanged(); } });
        } else if (this.loadError) {
          Column() { this.statusReadFailed(); }.width('100%').padding(TOK_SPACE_SM);
        } else if (this.pendingConfigId.length > 0) {
          Column() { this.configNotice(); }.width('100%').padding(TOK_SPACE_SM);
        } else {
          this.actions();
        }
      }
      ReaderBottomSheet({
        visible: this.sheet !== undefined,
        specId: 'bookshelf-book-action',
        surfaceWidth: Math.min(420, readerWindowMetrics().windowRect.width || 390),
        scheme: this.scheme, reduceMotion: this.reduceMotion, scrollable: false,
        maxSurfaceHeight: this.sheetMaxHeight(),
        nativeId: this.sheet === 'schedule' ? 'reader-webdav-auto-backup-sheet' : 'reader-webdav-archive-sheet',
        drainPendingClose: true,
        content: (): void => { this.sheetContent(); },
        onRequestClose: (): void => { this.sheet = undefined; },
      });
    }.width('100%');
  }
}
