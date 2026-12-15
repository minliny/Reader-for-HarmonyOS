import { LocalRecoveryGateway as LocalRecoveryClient } from '../../bookshelf/application/LocalRecoveryGateway';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { resolveReaderButtonMatrixPaint } from '../../../ui/controls/ReaderControlSpecs';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { readerDynamicSurfaceWidth } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import type { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { CategorySection } from '../../../ui/patterns/CategorySection';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { SyncGateway } from '../application/SyncGateway';
import type { SyncLibraryArchiveRow, SyncLibraryBackupConfiguration, SyncLibraryBackupResult,
  SyncLibraryBackupState } from '../application/SyncWebDavCodec';
import { formatWebDavBackupDisplayTime, webDavAutoBackupLabel, type WebDavAutoBackupFrequency } from '../application/WebDavAutoBackupPolicy';
import { WebDavConfigurationForm } from './ReaderWebDavConfigPage';

type LibraryAction = 'export' | 'list' | 'inspect' | 'apply' | 'remove';
type LibrarySheet = 'archives' | 'schedule';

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
  readonly onEditInline: () => void;
  readonly onOpenConfig?: () => void;
}

export class WebDavLibraryPanelController {
  config: SyncLibraryBackupConfiguration | undefined = undefined;
  archives: SyncLibraryArchiveRow[] = [];
  loading: boolean = false;
  readOnly: boolean = false;
  deletionUnavailable: boolean = false;
  stagingPending: boolean = false;
  sheet: LibrarySheet = 'archives';
  sheetVisible: boolean = false;
  editing: boolean = false;
  action: LibraryAction | 'configure' | 'preferences' | undefined = undefined;
  preview: SyncLibraryBackupResult | undefined = undefined;
  confirmation: boolean = false;
  previewTime: string = '';
  configReadError: boolean = false;
  archiveRefreshError: boolean = false;
  mounted: boolean = false;
  formBusy: boolean = false;
  opening: number = 0;

  private readonly ports: WebDavLibraryPanelPorts;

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
    this.archiveRefreshError = false;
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
      this.configReadError = false;
      loaded = true;
    } catch (_) {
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
    const opening = this.opening;
    this.action = 'preferences';
    this.sheetVisible = false;
    this.ports.onSyncState();
    try {
      const saved = typeof value === 'boolean' ?
        await this.ports.gateway.library.setLibraryIncludeOriginals(value) :
        await this.ports.gateway.library.setLibraryAutoBackupFrequency(value);
      if (!this.admitted(opening)) return;
      if (saved) await this.load(opening);
      else this.ports.onNotice('自动备份设置保存失败');
    } finally {
      if (this.current(opening)) {
        this.action = undefined;
        this.ports.onSyncState();
      }
    }
  }

  canUseServer(): boolean {
    if (!this.canAct() || this.config?.pendingConfigId !== undefined || this.editing) return false;
    if (this.config?.configured === true) return true;
    this.ports.onNotice(this.config?.backupPasswordMissing === true ? '请先在服务器配置中补充备份密码' : '请先配置 WebDAV 服务器');
    return false;
  }

  openSheet(sheet: LibrarySheet): void {
    if (!this.canUseServer()) return;
    this.sheet = sheet;
    this.sheetVisible = true;
    if (sheet === 'archives') this.archiveRefreshError = false;
    this.ports.onSyncState();
    if (sheet === 'archives') void this.run('list');
  }

  async run(action: LibraryAction, row?: SyncLibraryArchiveRow): Promise<void> {
    if (!this.canUseServer() || (this.preview !== undefined) !== (action === 'apply')) return;
    if (action === 'remove' && (row?.canDelete !== true || this.readOnly || this.deletionUnavailable)) return;
    const opening = this.opening;
    const current = (): boolean => this.admitted(opening);
    this.action = action;
    this.ports.onResetFeedback();
    this.ports.onSyncState();
    const library = this.ports.gateway.library;
    let shouldReloadConfig = false;
    let shouldRefreshArchives = false;
    try {
      let outcome: SyncLibraryBackupResult;
      switch (action) {
        case 'export': outcome = await library.backupLibrary(this.ports.recovery, this.config?.includeOriginals === true, current); break;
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
      if (outcome.state !== 'listed') this.ports.onNotice(MESSAGES.get(outcome.state) ?? 'WebDAV 操作未完成，请重试');
      shouldReloadConfig = (action === 'export' && outcome.state === 'exported') ||
        (action === 'remove' && outcome.state === 'retirementCompleted');
      shouldRefreshArchives = action === 'remove' && outcome.state === 'retirementCompleted';
    } catch (_) {
      if (current()) this.ports.onNotice('WebDAV 操作未完成，请重试');
    }
    try {
      if (shouldReloadConfig && current()) await this.load(opening);
      if (shouldRefreshArchives && current()) {
        try {
          const list = await library.listLibraryArchives(current);
          if (current()) {
            if (list.state === 'listed' || list.state === 'empty') {
              this.archives = list.archives ?? [];
              this.archiveRefreshError = false;
            } else {
              this.archiveRefreshError = true;
            }
          }
        } catch (_) {
          if (current()) this.archiveRefreshError = true;
        }
      }
    } finally {
      if (this.current(opening)) {
        this.action = undefined;
        this.ports.onSyncState();
      }
    }
  }

  edit(): void {
    if (!this.canAct()) return;
    if (this.ports.onOpenConfig !== undefined) this.ports.onOpenConfig();
    else {
      this.editing = true;
      this.ports.onEditInline();
    }
  }

  async resume(): Promise<void> {
    const pending = this.config?.pendingConfigId;
    if (!this.canAct() || pending === undefined) return;
    if (this.config?.configNeedsOriginal === true) {
      this.editing = true;
      this.ports.onEditInline();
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

const MESSAGES: ReadonlyMap<SyncLibraryBackupState, string> = new Map<SyncLibraryBackupState, string>([
  ['exported', '新备份已上传并完成校验，旧备份已保留'],
  ['retirementCompleted', '所选旧备份已清理'],
  ['cleanupFailed', '远端旧包清理未完成，请重试'],
  ['restored', '阅读库已恢复'],
  ['cancelled', '已取消 WebDAV 操作'],
  ['notConfigured', '请先保存 WebDAV 配置'],
  ['authentication', 'WebDAV 认证失效，请更新账号和密码'],
  ['readOnly', 'WebDAV 缺少可靠的安全写入，仍可读取已有备份'],
  ['empty', '该 WebDAV 目录暂无可恢复的 Reader 书库备份'],
  ['missingDirectory', 'WebDAV 目录无法创建，请在已有共享目录下设置路径（如 /Backup/Reader）'],
  ['providerChanged', 'WebDAV 配置已变更，请重新选择备份'],
  ['conflict', '远端内容与本次操作冲突，已有文件已保留'],
  ['unconfirmed', '远端写入尚未确认，请核对此次备份'],
  ['tooLarge', '元数据压缩包超过 1 MB 上限'],
  ['rejected', '备份校验未通过，请核对密码和文件完整性'],
  ['interrupted', '请在本地备份中核对未完成的恢复'],
]);

@Component
export struct ReaderWebDavLibraryPanel {
  @Prop @Watch('refresh') navigationGeneration: number = 0;
  @Prop @Watch('refresh') configurationId: string = '';
  @Prop externalBusy: boolean = false;
  editingHost: ReaderEditingVisibility | undefined;
  isInputAllowed: () => boolean = (): boolean => false;
  onBusyChange: (busy: boolean, requestPending: boolean) => void = (_busy: boolean, _requestPending: boolean): void => {};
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
  @State private containerWidth: number = 0;
  private mounted: boolean = false;
  private formBusy: boolean = false;
  private reportedBusy: boolean = false;
  private reportedRequestPending: boolean = false;
  private opening: number = 0;
  private readonly gateway: SyncGateway = new SyncGateway();
  private readonly recovery: LocalRecoveryClient = new LocalRecoveryClient();
  private readonly alert: ReaderNativeAlertOwner = new ReaderNativeAlertOwner();
  private readonly feedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  @State private configReadError: boolean = false;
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
    onEditInline: (): void => this.syncFromController(),
    onOpenConfig: (): void => { this.onOpenConfig?.(); },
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
    this.archiveRefreshError = this.controller.archiveRefreshError;
    this.formBusy = this.controller.formBusy;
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
    const busy = this.mounted && (requestPending || this.confirmation || this.sheetVisible || this.editing || this.preview !== undefined);
    if (busy === this.reportedBusy && requestPending === this.reportedRequestPending) return;
    this.reportedBusy = busy;
    this.reportedRequestPending = requestPending;
    this.onBusyChange(busy, requestPending);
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
    if (!this.canAct()) return;
    if (this.onOpenConfig !== undefined) this.onOpenConfig();
    else {
      this.controller.editing = true;
      this.syncFromController();
    }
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

  private consumeBack(): boolean {
    if (!this.mounted) return false;
    if (this.requestInFlight()) return true;
    if (this.confirmation) {
      this.alert.retire();
      this.controller.confirmation = false;
      this.syncFromController();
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
    this.controller.confirmation = true;
    this.syncFromController();
    const close = (): void => {
      this.controller.confirmation = false;
      this.syncFromController();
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
    const width = this.containerWidth > 0 ? this.containerWidth : (readerWindowMetrics().windowRect.width || 390);
    return readerDynamicSurfaceWidth(420, width);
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
            ListItem() { ReaderPageState({ variant: 'inline', padded: true, loading: true, title: '正在读取备份…' }); }
          } else {
            if (this.archiveRefreshError) {
              ListItem() {
                ReaderPageState({ variant: 'inline', padded: true, title: '备份列表刷新失败',
                  actionLabel: '重试', actionGeneration: this.opening,
                  onAction: (opening: number): void => { if (this.admitted(opening) && this.canAct()) void this.run('list'); } });
              }
            }
            if (this.archives.length === 0) {
              ListItem() { ReaderFormRow({ label: '暂无备份' }); }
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

  @Builder
  private summary() {
    ReaderFormRow({ label: '服务器配置', secondaryText: this.serverLabel(), showTopDivider: false, disclosure: true,
      actionEnabled: this.canAct(), onAction: (): void => this.edit() });
    if (this.configReadError) {
      ReaderRecoveryNotice({ tag: '配置刷新失败', actionLabel: '重试',
        view: { visible: true, canRetry: true, generation: this.opening, message: '已保留上次读取的 WebDAV 配置，请重试刷新。' },
        onReconcile: (opening: number): void => { if (this.admitted(opening) && this.canAct()) void this.load(opening); } });
    }
    if (this.stagingPending) {
      ReaderRecoveryNotice({ tag: '本机暂存待清理', actionLabel: '重试清理',
        view: { visible: true, canRetry: true, generation: this.opening, message: '远端备份仍可读取。' },
        onReconcile: (opening: number): void => { if (this.current(opening) && this.canAct()) void this.sweep(); } });
    }
    if (this.deletionUnavailable) {
      ReaderFormRow({ label: '服务端不支持安全删除', secondaryText: '现有备份仍可读取和恢复' });
    }
    ReaderFormRow({ label: '自动备份', secondaryText: webDavAutoBackupLabel(this.config?.autoBackupFrequency ?? 'off'),
      disclosure: true, actionEnabled: this.canAct(), onAction: (): void => this.openSheet('schedule') });
    ReaderFormRow({ label: '包含本地原书', actionEnabled: this.canAct(),
      onLabelAction: (): void => { void this.setAutoBackup(this.config?.includeOriginals !== true); } }) {
      ReaderToggle({ value: this.config?.includeOriginals === true, specId: 'standard-toggle',
        inputIdentity: `webdav-include-originals:${this.opening}`,
        accessibilityLabel: '包含本地原书', actionEnabled: this.canAct(),
        onToggle: (value: boolean): void => { void this.setAutoBackup(value); } });
    }
    ReaderFormRow({ label: '恢复备份', disclosure: true, actionEnabled: this.canAct(),
      onAction: (): void => this.openSheet('archives') });
    if (!this.readOnly) {
      Column() {
        ReaderButton({ scheme: this.scheme, variant: 'primary', visualSize: 'large', label: '立即备份', layout: 'full',
          actionEnabled: this.canAct(), onAction: (): void => { void this.run('export'); } });
      }.width('100%').padding(TOK_SPACE_SM);
    }
  }

  @Builder
  private body() {
    if (this.loading || (this.action !== undefined && this.action !== 'list')) {
      ReaderPageState({ variant: 'inline', padded: true, loading: true,
        title: this.loading ? '正在读取…' : '正在处理 WebDAV 操作…' });
    } else if (this.editing) {
      WebDavConfigurationForm({ inline: true, formActive: this.admitted(this.opening), editingHost: this.editingHost,
        onBusy: (busy: boolean): void => { this.controller.formBusy = busy; this.syncFromController(); },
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
        drainPendingClose: true, content: (): void => { this.sheetContent(); },
        onRequestClose: (): void => { this.controller.sheetVisible = false; this.syncFromController(); } });
    }.width('100%')
      .onAreaChange((_old: Area, area: Area): void => {
        const width = readerPageAreaLength(area.width);
        if (this.mounted && Number.isFinite(width) && width > 0 && Math.abs(width - this.containerWidth) > 0.1) {
          this.containerWidth = width;
        }
      });
  }
}
