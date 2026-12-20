import { LocalRecoveryGateway as LocalRecoveryClient } from '../../bookshelf/application/LocalRecoveryGateway';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { resolveReaderButtonMatrixPaint } from '../../../ui/controls/ReaderControlSpecs';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryGroup } from '../../../ui/feedback/ReaderRecoveryGroup';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { readerDynamicSurfaceWidth } from '../../../ui/foundation/ReaderSurfaceResolvers';
import type { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { CategorySection } from '../../../ui/patterns/CategorySection';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { SyncGateway } from '../application/SyncGateway';
import type { SyncLibraryArchiveRow, SyncLibraryBackupConfiguration, SyncLibraryBackupResult } from '../application/SyncWebDavCodec';
import { formatWebDavBackupDisplayTime, webDavAutoBackupLabel, type WebDavAutoBackupFrequency } from '../application/WebDavAutoBackupPolicy';
import {
  WebDavLibraryPanelController,
  type WebDavLibraryAction,
  type WebDavLibrarySheet,
} from '../presentation/WebDavLibraryPanelController';
import { WebDavConfigurationForm } from './ReaderWebDavConfigPage';

type LibraryAction = WebDavLibraryAction;
type LibrarySheet = WebDavLibrarySheet;

@Component
export struct ReaderWebDavLibraryPanel {
  @Prop @Watch('refresh') navigationGeneration: number = 0;
  @Prop @Watch('refresh') configurationId: string = '';
  @Prop externalBusy: boolean = false;
  editingHost: ReaderEditingVisibility | undefined;
  isInputAllowed: () => boolean = (): boolean => false;
  onBusyChange: (busy: boolean, requestPending: boolean, requestAbortable?: boolean) => void =
    (_busy: boolean, _requestPending: boolean, _requestAbortable?: boolean): void => {};
  onBackConsumer?: (handler: (() => boolean) | undefined) => void;
  onOpenConfig: (() => void) | undefined;
  onConfigurationChanged: () => void = (): void => {};
  onRestoreStateChanged: () => void = (): void => {};
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @State private config: SyncLibraryBackupConfiguration | undefined = undefined;
  @State @Watch('syncArchives') private archives: SyncLibraryArchiveRow[] = [];
  private readonly archiveRows = new ReaderArrayDataSource<SyncLibraryArchiveRow>();
  @State @Watch('reportBusy') private loading: boolean = false;
  @State private readOnly: boolean = false;
  @State private deletionUnavailable: boolean = false;
  @State private stagingPending: boolean = false;
  @State private sheet: LibrarySheet = 'archives';
  @State @Watch('reportBusy') private sheetVisible: boolean = false;
  @State @Watch('reportBusy') private editing: boolean = false;
  @State @Watch('reportBusy') private action: LibraryAction | 'configure' | 'preferences' | undefined = undefined;
  @State @Watch('reportBusy') private preview: SyncLibraryBackupResult | undefined = undefined;
  @State @Watch('reportBusy') private confirmation: boolean = false;
  @State private previewTime: string = '';
  private mounted: boolean = false;
  private formBusy: boolean = false;
  private formBusyAbortable: boolean = false;
  private reportedBusy: boolean = false;
  private reportedRequestPending: boolean = false;
  private reportedRequestAbortable: boolean = false;
  private opening: number = 0;
  private readonly gateway: SyncGateway = new SyncGateway();
  private readonly recovery: LocalRecoveryClient = new LocalRecoveryClient();
  private readonly alert: ReaderNativeAlertOwner = new ReaderNativeAlertOwner();
  private readonly feedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  @State private configReadError: boolean = false;
  @State private preferencesReadError: boolean = false;
  @State private archiveRefreshError: boolean = false;
  private readonly controller: WebDavLibraryPanelController = new WebDavLibraryPanelController({
    gateway: this.gateway,
    recovery: this.recovery,
    isInputAllowed: (): boolean => this.isInputAllowed(),
    isExternalBusy: (): boolean => this.externalBusy,
    onNotice: (message: string): void => this.notice(message),
    onResetFeedback: (): void => this.feedback.reset(),
    onRetireAlert: (): void => this.alert.retire(),
    onRestoreStateChanged: (): void => this.onRestoreStateChanged(),
    onConfigurationChanged: (): void => this.onConfigurationChanged(),
    onSyncState: (): void => this.syncFromController(),
    onOpenConfig: (): boolean => {
      if (this.onOpenConfig === undefined) return false;
      this.onOpenConfig();
      return true;
    },
  });

  aboutToAppear(): void {
    this.mounted = true;
    this.controller.mounted = true;
    this.onBackConsumer?.((): boolean => this.consumeBack());
    this.refresh();
  }
  aboutToDisappear(): void {
    this.mounted = false;
    this.controller.mounted = false;
    this.onBackConsumer?.(undefined);
    this.retire();
  }

  private syncFromController(): void {
    this.opening = this.controller.opening;
    this.config = this.controller.config;
    this.archives = this.controller.archives;
    this.loading = this.controller.loading;
    this.readOnly = this.controller.readOnly;
    this.deletionUnavailable = this.controller.deletionUnavailable;
    this.stagingPending = this.controller.stagingPending;
    this.sheet = this.controller.sheet;
    this.sheetVisible = this.controller.sheetVisible;
    this.editing = this.controller.editing;
    this.action = this.controller.action;
    this.preview = this.controller.preview;
    this.confirmation = this.controller.confirmation;
    this.previewTime = this.controller.previewTime;
    this.configReadError = this.controller.configReadError;
    this.preferencesReadError = this.controller.preferencesReadError;
    this.archiveRefreshError = this.controller.archiveRefreshError;
    this.formBusy = this.controller.formBusy;
    if (!this.formBusy) this.formBusyAbortable = false;
    this.reportBusy();
  }

  private refresh(): void {
    if (!this.mounted) return;
    this.controller.refresh();
  }

  private retire(): void {
    this.controller.retire();
  }

  private syncArchives(): void {
    this.archiveRows.syncRows(this.archives,
      (row: SyncLibraryArchiveRow): string => JSON.stringify([row.providerIdentity, row.fileName]),
      (prev: SyncLibraryArchiveRow, next: SyncLibraryArchiveRow): boolean => prev.canDelete !== next.canDelete);
  }

  private reportBusy(): void {
    const requestPending = this.mounted && this.requestInFlight();
    const requestAbortable = requestPending && this.isRequestAbortable();
    const busy = this.mounted && (requestPending || this.confirmation || this.sheetVisible || this.editing || this.preview !== undefined);
    if (busy === this.reportedBusy && requestPending === this.reportedRequestPending &&
      requestAbortable === this.reportedRequestAbortable) return;
    this.reportedBusy = busy;
    this.reportedRequestPending = requestPending;
    this.reportedRequestAbortable = requestAbortable;
    this.onBusyChange(busy, requestPending, requestAbortable);
  }

  private requestInFlight(): boolean { return this.loading || this.formBusy || this.action !== undefined; }

  private current(opening: number): boolean { return this.mounted && this.opening === opening; }
  private admitted(opening: number): boolean { return this.current(opening) && !this.externalBusy && this.isInputAllowed(); }

  private canAct(): boolean {
    return this.admitted(this.opening) && !this.loading && !this.confirmation && this.action === undefined;
  }

  private async load(opening: number): Promise<void> {
    await this.controller.load(opening);
  }

  private async sweep(): Promise<void> {
    await this.controller.sweep();
  }

  private async setAutoBackup(value: WebDavAutoBackupFrequency | boolean): Promise<void> {
    await this.controller.setAutoBackup(value);
  }

  private openSheet(sheet: LibrarySheet): void {
    this.controller.openSheet(sheet);
  }

  private async run(action: LibraryAction, row?: SyncLibraryArchiveRow): Promise<void> {
    await this.controller.run(action, row);
  }

  private edit(): void {
    this.controller.edit();
  }

  private async resume(): Promise<void> {
    await this.controller.resume();
  }

  private async abandonPendingConfig(): Promise<void> {
    await this.controller.abandonPendingConfig();
  }

  private saved(): void {
    this.controller.saved();
  }

  private notice(message: string): void {
    const opening = this.opening;
    this.feedback.show(() => this.getUIContext(), { message }, (): boolean => this.admitted(opening));
  }

  private cancelPreview(): void {
    this.controller.cancelPreview();
  }

  private isAbortableOperation(): boolean {
    return this.action === 'export' || this.action === 'exportVerified' || this.action === 'inspect';
  }

  private isNonAbortableMutation(): boolean {
    return (this.formBusy && !this.formBusyAbortable) || this.action === 'apply' || this.action === 'remove' ||
      this.action === 'preferences' || this.action === 'configure';
  }

  private isRequestAbortable(): boolean {
    return !this.isNonAbortableMutation() &&
      (this.isAbortableOperation() || this.action === 'list' || this.loading || (this.formBusy && this.formBusyAbortable));
  }

  private activeOperationTitle(): string {
    if (this.loading) return '正在读取 WebDAV 配置…';
    switch (this.action) {
      case 'list': return '正在读取备份列表…';
      case 'export': return '正在上传备份到 WebDAV…';
      case 'exportVerified': return '正在校验远端原书并备份…';
      case 'inspect': return '正在下载并校验备份…';
      case 'remove': return '正在删除远端备份…';
      case 'apply': return '正在恢复阅读库…';
      case 'configure': return '正在保存服务器配置…';
      case 'preferences': return '正在保存备份设置…';
      default: return '正在处理 WebDAV 操作…';
    }
  }

  private activeOperationHint(): string {
    if (this.isAbortableOperation()) return '正在与服务器传输数据，可取消并刷新状态';
    if (this.action === 'list') return '正在等待备份列表响应，可随时返回';
    if (this.loading) return '正在读取当前配置与备份范围，可随时返回';
    return '正在提交更改，完成前请勿退出';
  }

  private nonAbortableNoticeMessage(): string {
    if (this.action === 'apply') return '正在恢复阅读库，请等待完成';
    if (this.action === 'remove') return '正在删除远端备份，请等待完成';
    if (this.formBusy || this.action === 'configure') return '正在保存服务器配置，请等待完成';
    return '正在保存备份设置，请等待完成';
  }

  private cancelActiveOperation(): void {
    if (!this.mounted) return;
    if (this.isNonAbortableMutation()) {
      this.notice(this.nonAbortableNoticeMessage());
      return;
    }
    if (this.isAbortableOperation()) {
      this.controller.refresh();
      this.syncFromController();
      this.notice('已取消当前 WebDAV 操作，正在刷新配置');
      return;
    }
    if (this.action === 'list') {
      this.controller.refresh();
      this.syncFromController();
      this.notice('已停止等待备份列表，正在刷新配置');
    } else if (this.loading) {
      this.controller.retire();
      this.syncFromController();
    }
  }

  private consumeBack(): boolean {
    if (!this.mounted) return false;
    if (this.isNonAbortableMutation()) {
      this.notice(this.nonAbortableNoticeMessage());
      return true;
    }
    if (this.editing && this.formBusy && this.formBusyAbortable) {
      this.refresh();
      return true;
    }
    if (this.isAbortableOperation() || this.action === 'list') {
      this.cancelActiveOperation();
      return true;
    }
    if (this.loading) {
      this.controller.retire();
      this.syncFromController();
      return false;
    }
    if (this.confirmation) {
      this.alert.retire();
      this.confirmation = false;
      this.controller.confirmation = false;
      this.reportBusy();
    } else if (this.sheetVisible) {
      this.controller.sheetVisible = false;
      this.syncFromController();
    } else if (this.editing) this.refresh();
    else if (this.preview !== undefined) this.cancelPreview();
    else return false;
    return true;
  }

  private confirm(action: 'apply' | 'remove', row?: SyncLibraryArchiveRow): void {
    if (!this.canAct() || (this.preview !== undefined) !== (action === 'apply')) return;
    const opening = this.opening;
    const current = (): boolean => this.admitted(opening) && (action === 'apply' ? this.preview !== undefined :
      this.archives.some((candidate: SyncLibraryArchiveRow): boolean => candidate.canDelete &&
        candidate.fileName === row?.fileName && candidate.providerIdentity === row?.providerIdentity));
    if (!current()) return;
    this.confirmation = true;
    this.controller.confirmation = true;
    const close = (): void => {
      this.confirmation = false;
      this.controller.confirmation = false;
    };
    const recover = (): void => {
      if (!this.current(opening)) return;
      close();
      if (current()) this.notice('暂时无法确认操作，请重试');
    };
    try {
      const paint = resolveReaderButtonMatrixPaint(action === 'apply' ? 'primary' : 'danger', true);
      const dialog = this.alert.present((options: ReaderNativeAlertOptions): void => this.getUIContext().showAlertDialog(options),
        'confirmation-cancelable', {
          title: action === 'apply' ? '从 WebDAV 恢复阅读库' : '删除此备份？',
          message: row === undefined ? '已校验的备份将替换当前阅读库。导入的联网书源和自动更新需重新启用。' :
            formatWebDavBackupDisplayTime(row.fileName),
          primaryButton: { value: '取消', action: (): void => {} },
          secondaryButton: { value: action === 'apply' ? '替换并恢复' : '删除', style: DialogButtonStyle.HIGHLIGHT,
            backgroundColor: readerAppColor(paint.surface, this.scheme), fontColor: readerAppColor(paint.ink, this.scheme),
            action: (): void => { if (current()) { close(); void this.run(action, row); } } },
        }, current);
      void dialog.decision.then((result): void => {
        if (result === 'native-failure') recover();
        else if (this.current(opening)) close();
      });
    } catch (_) { recover(); }
  }

  private serverLabel(): string {
    if (this.config?.backupPasswordMissing === true) return '未设备份密码';
    if (this.config?.configured !== true) return '未配置';
    return this.config.url.trim().replace(/^https?:\/\//i, '').split('/')[0] || '已配置';
  }

  private sheetSurfaceWidth(): number {
    this.metricsRevision;
    const width = readerWindowMetrics().windowRect.width || 390;
    return readerDynamicSurfaceWidth(resolveSheetSpec('bookshelf-book-action').maxWidth, width);
  }

  private sheetHeight(): number {
    this.metricsRevision;
    return Math.round((readerWindowMetrics().windowRect.height || 780) * 0.8);
  }

  private sheetContentLimit(): number {
    return Math.max(140, Math.min(360, this.sheetHeight() - 128));
  }

  @Builder
  private sheetContent() {
    Column() {
      ReaderBoundedSurfaceHeader({
        specId: 'bookshelf-book-action',
        scheme: this.scheme === 'night' ? 'night' : 'day',
        title: this.sheet === 'archives' ? '恢复备份' : '自动备份',
        showCloseButton: true,
        onClose: (): void => { this.controller.sheetVisible = false; this.syncFromController(); },
      });
      if (this.sheet === 'archives') {
        List() {
          if (this.action === 'list') {
            ListItem() {
              Column({ space: TOK_SPACE_SM }) {
                ReaderPageState({ variant: 'inline', padded: true, loading: true, title: this.activeOperationTitle() });
                ReaderButton({ scheme: this.scheme, variant: 'subtle', label: '取消',
                  actionEnabled: this.admitted(this.opening), onAction: (): void => this.cancelActiveOperation() });
              }.width('100%').padding({ bottom: TOK_SPACE_SM });
            }
          } else {
            if (this.archiveRefreshError) {
              ListItem() {
                ReaderPageState({ variant: 'inline', padded: true, title: '备份列表刷新失败',
                  actionLabel: '重试', actionGeneration: this.opening,
                  onAction: (opening: number): void => { if (this.admitted(opening) && this.canAct()) void this.run('list'); } });
              }
            }
            if (this.archives.length === 0) {
              if (!this.archiveRefreshError) {
                ListItem() { ReaderFormRow({ label: '暂无备份' }); }
              }
            } else {
              LazyForEach(this.archiveRows, (row: SyncLibraryArchiveRow): void => {
                ListItem() {
                  Row({ space: TOK_SPACE_SM }) {
                    ReaderButton({ scheme: this.scheme, variant: 'subtle', label: formatWebDavBackupDisplayTime(row.fileName),
                      layout: 'equal', actionEnabled: this.canAct(), onAction: (): void => {
                        this.controller.sheetVisible = false;
                        this.syncFromController();
                        void this.run('inspect', row);
                      } });
                    if (row.canDelete && !this.deletionUnavailable && !this.readOnly) {
                      ReaderButton({ scheme: this.scheme, variant: 'danger', label: '删除',
                        actionEnabled: this.canAct(), onAction: (): void => this.confirm('remove', row) });
                    }
                  }.width('100%').padding(TOK_SPACE_SM);
                }
              }, (row: SyncLibraryArchiveRow): string => this.archiveRows.renderKey(row));
            }
          }
        }.width('100%').constraintSize({ maxHeight: this.sheetContentLimit() });
      } else {
        Scroll() {
          Column() {
            ForEach(['off', 'daily', 'onBackground'] as WebDavAutoBackupFrequency[],
              (option: WebDavAutoBackupFrequency): void => {
                ReaderFormRow({ label: webDavAutoBackupLabel(option), actionEnabled: this.canAct(),
                  secondaryText: this.config?.autoBackupFrequency === option ? '已选择' : '',
                  onAction: (): void => { void this.setAutoBackup(option); } });
              }, (option: WebDavAutoBackupFrequency): string => option);
          }.width('100%');
        }.width('100%').constraintSize({ maxHeight: this.sheetContentLimit() });
      }
    }.width('100%');
  }

  private showMetadataReusedNotice(): boolean {
    return this.config?.lastOriginalVerification === 'metadataReused' &&
      this.config?.includeOriginals === true &&
      !this.preferencesReadError &&
      !this.configReadError;
  }

  private hasRecoveryNotices(): boolean {
    return this.configReadError || this.preferencesReadError ||
      (this.config?.cleanupFailedCount ?? 0) > 0 || this.stagingPending ||
      this.showMetadataReusedNotice();
  }

  private lastBackupOutcomeText(): string {
    const missingCount = this.config?.lastMissingOriginalsCount ?? 0;
    const missingList = this.config?.lastMissingOriginals ?? [];
    const reused = this.config?.lastOriginalVerification === 'metadataReused';
    const parts: string[] = [];
    if (missingCount > 0) {
      const extra = missingCount > missingList.length && missingList.length > 0 ? ` 等 ${missingCount} 项` : '';
      const detail = missingList.length > 0 ? `（缺项：${missingList.join('、')}${extra}）` : '';
      parts.push(`部分完成，缺少 ${missingCount} 本原书${detail}`);
    }
    if (reused) {
      parts.push('原书按元数据/长度复用（未重读分块内容校验）');
    }
    return parts.join('；');
  }

  @Builder
  private summary() {
    ReaderFormRow({ label: '服务器配置', secondaryText: this.serverLabel(), showTopDivider: false, disclosure: true,
      actionEnabled: this.canAct(), onAction: (): void => this.edit() });
    if (this.hasRecoveryNotices()) {
      ReaderRecoveryGroup() {
        if (this.configReadError) {
          ReaderRecoveryNotice({ tag: '配置刷新失败', actionLabel: '重试', grouped: true,
            view: { visible: true, canRetry: true, generation: this.opening, message: '已保留上次读取的 WebDAV 配置，请重试刷新。' },
            onReconcile: (opening: number): void => { if (this.admitted(opening) && this.canAct()) void this.load(opening); } });
        }
        if (this.preferencesReadError) {
          ReaderRecoveryNotice({ tag: '无法核对备份范围', actionLabel: '重试',
            grouped: true, follows: this.configReadError,
            view: { visible: true, canRetry: true, generation: this.opening,
              message: '无法读取自动备份与本地原书范围设置，已暂停发起备份，请重试确认后再操作。' },
            onReconcile: (opening: number): void => { if (this.admitted(opening) && this.canAct()) void this.load(opening); } });
        }
        if ((this.config?.cleanupFailedCount ?? 0) > 0) {
          ReaderRecoveryNotice({ tag: '旧备份清理未完成',
            grouped: true, follows: this.configReadError || this.preferencesReadError,
            view: { visible: true, canRetry: false, generation: this.opening,
              message: `新备份已保留；有 ${this.config?.cleanupFailedCount ?? 0} 项旧备份清理未完成，不会重复发布。` } });
        }
        if (this.stagingPending) {
          ReaderRecoveryNotice({ tag: '本机暂存待清理', actionLabel: '重试清理',
            grouped: true,
            follows: this.configReadError || this.preferencesReadError || (this.config?.cleanupFailedCount ?? 0) > 0,
            view: { visible: true, canRetry: true, generation: this.opening, message: '远端备份仍可读取。' },
            onReconcile: (opening: number): void => { if (this.current(opening) && this.canAct()) void this.sweep(); } });
        }
        if (this.showMetadataReusedNotice()) {
          ReaderRecoveryNotice({ tag: '原书未做内容校验', actionLabel: '校验并重传',
            grouped: true,
            follows: this.configReadError || this.preferencesReadError ||
              (this.config?.cleanupFailedCount ?? 0) > 0 || this.stagingPending,
            view: { visible: true, canRetry: true, generation: this.opening,
              message: '上次备份仅按元数据/长度复用远端原书，未校验分块内容摘要；请执行完整校验并重新上传以确认可恢复。' },
            onReconcile: (opening: number): void => {
              if (this.admitted(opening) && this.canAct()) void this.run('exportVerified');
            } });
        }
      }
    }
    if (this.lastBackupOutcomeText().length > 0) {
      ReaderFormRow({ label: '上次备份结果', secondaryText: this.lastBackupOutcomeText() });
    }
    if (this.deletionUnavailable) {
      ReaderFormRow({ label: '服务端不支持安全删除', secondaryText: '现有备份仍可读取和恢复' });
    }
    ReaderFormRow({ label: '自动备份',
      secondaryText: this.preferencesReadError || this.configReadError ? '无法核对' : webDavAutoBackupLabel(this.config?.autoBackupFrequency ?? 'off'),
      disclosure: true, actionEnabled: this.canAct() && !this.preferencesReadError && !this.configReadError,
      onAction: (): void => this.openSheet('schedule') });
    if (this.preferencesReadError || this.configReadError) {
      ReaderFormRow({ label: '包含本地原书', secondaryText: '无法核对' });
    } else {
      ReaderFormRow({ label: '包含本地原书', actionEnabled: this.canAct(),
        onLabelAction: (): void => { void this.setAutoBackup(this.config?.includeOriginals !== true); } }) {
        ReaderToggle({ value: this.config?.includeOriginals === true, specId: 'standard-toggle',
          inputIdentity: `webdav-include-originals:${this.opening}`,
          accessibilityLabel: '包含本地原书', actionEnabled: this.canAct(),
          onToggle: (value: boolean): void => { void this.setAutoBackup(value); } });
      }
    }
    Column() {
      Blank().width('100%').height(1).backgroundColor(readerAppColor('TOK_LINE', this.scheme));
      Row({ space: TOK_SPACE_SM }) {
        ReaderButton({ scheme: this.scheme, variant: 'tonal', visualSize: 'medium', controlHeight: 36,
          label: '立即备份', layout: 'equal', actionEnabled: !this.readOnly && !this.preferencesReadError && !this.configReadError && this.canAct(),
          onAction: (): void => { void this.run('export'); } });
        ReaderButton({ scheme: this.scheme, variant: 'subtle', visualSize: 'medium', controlHeight: 36,
          label: '恢复备份', layout: 'equal', actionEnabled: this.canAct(),
          onAction: (): void => this.openSheet('archives') });
      }.width('100%').padding(TOK_SPACE_SM);
      if (this.config?.includeOriginals === true && !this.preferencesReadError && !this.configReadError) {
        ReaderFormRow({ label: '完整校验并重新上传原书',
          secondaryText: '逐块校验远端 SHA-256 摘要，损坏分块将重传修复',
          disclosure: true, actionEnabled: !this.readOnly && this.canAct(),
          onAction: (): void => { void this.run('exportVerified'); } });
      }
    }.width('100%');
  }

  @Builder
  private body() {
    if (this.loading || (this.action !== undefined && this.action !== 'list')) {
      Column({ space: TOK_SPACE_SM }) {
        ReaderPageState({ variant: 'inline', padded: true, loading: true, title: this.activeOperationTitle() });
        Text(this.activeOperationHint())
          .width('100%')
          .padding({ left: TOK_SPACE_SM, right: TOK_SPACE_SM })
          .fontSize(12)
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
        if (this.isAbortableOperation() || (this.loading && this.config === undefined)) {
          ReaderButton({ scheme: this.scheme, variant: 'subtle', label: this.loading ? '停止等待' : '取消',
            actionEnabled: this.admitted(this.opening), onAction: (): void => this.cancelActiveOperation() });
        }
      }.width('100%').padding({ bottom: TOK_SPACE_SM });
    } else if (this.editing) {
      WebDavConfigurationForm({ inline: true, formActive: this.admitted(this.opening), editingHost: this.editingHost,
        onBusy: (busy: boolean, abortable?: boolean): void => {
          this.controller.formBusy = busy;
          this.formBusyAbortable = abortable === true;
          this.syncFromController();
        },
        onCancel: (): void => this.refresh(), onSaved: (): void => this.saved() });
    } else if (this.config === undefined) {
      ReaderPageState({ variant: 'inline', padded: true, title: 'WebDAV 配置暂时无法读取', actionLabel: '重试',
        secondaryActionLabel: '服务器配置', actionGeneration: this.opening,
        onAction: (opening: number): void => { if (this.admitted(opening)) void this.load(opening); },
        onSecondaryAction: (opening: number): void => { if (this.admitted(opening)) this.edit(); } });
    } else if (this.config.pendingConfigId !== undefined) {
      ReaderRecoveryNotice({ tag: '配置保存待核对',
        actionLabel: this.config.configNeedsOriginal === true ? '重填原配置' : '续办原配置',
        secondaryActionLabel: this.config.configNeedsOriginal === true ? '放弃原保存' : '',
        secondaryActionEnabled: this.config.configNeedsOriginal === true,
        view: { visible: true, canRetry: true, generation: this.opening,
          message: this.config.configNeedsOriginal === true ?
            '请输入原 HTTPS 地址、目录、账号和密码，或放弃本次未保存的变更。' : '将从已保存配置继续。' },
        onReconcile: (opening: number): void => { if (this.admitted(opening)) void this.resume(); },
        onSecondaryAction: (opening: number): void => {
          if (this.admitted(opening) && this.config?.configNeedsOriginal === true) void this.abandonPendingConfig();
        } });
    } else if (this.preview !== undefined) {
      ReaderFormRow({ label: this.previewTime, showTopDivider: false,
        secondaryText: `包含原书 ${this.preview.included ?? 0} 本，缺少原书 ${this.preview.missing ?? 0} 本` });
      Row({ space: TOK_SPACE_SM }) {
        ReaderButton({ scheme: this.scheme, variant: 'subtle', label: '取消', layout: 'equal',
          actionEnabled: this.canAct(), onAction: (): void => this.cancelPreview() });
        ReaderButton({ scheme: this.scheme, variant: 'primary', label: '恢复…', layout: 'equal',
          actionEnabled: this.canAct(), onAction: (): void => this.confirm('apply') });
      }.width('100%').padding(TOK_SPACE_SM);
    } else {
      this.summary();
    }
  }

  build() {
    Stack() {
      CategorySection({ title: 'WebDAV 备份' }) { this.body(); }
      ReaderBottomSheet({ visible: this.sheetVisible, specId: 'bookshelf-book-action',
        surfaceWidth: this.sheetSurfaceWidth(),
        scheme: this.scheme, reduceMotion: this.reduceMotion, scrollable: false, maxSurfaceHeight: this.sheetHeight(),
        nativeId: this.sheet === 'schedule' ? 'reader-webdav-auto-backup-sheet' : 'reader-webdav-archive-sheet',
        drainPendingClose: true, hostTransientToast: true, content: (): void => { this.sheetContent(); },
        onRequestClose: (): void => { this.controller.sheetVisible = false; this.syncFromController(); } });
    }.width('100%');
  }
}
