import { indexedListRows, type IndexedListRow } from '../../../ui/foundation/ReaderKeyedListDiff';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderSecondaryChrome } from '../../../ui/chrome/ReaderSecondaryChrome';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { isReaderProductSurfaceEnabled } from '../../../app/ReaderProductScope';
import { CategorySection } from '../../../ui/patterns/CategorySection';
import { LocalRecoveryPanel } from '../../bookshelf/ui/LocalRecoveryPanel';
import { ReaderWebDavLibraryPanel } from './ReaderWebDavLibraryPanel';
import { DEFAULT_SYNC_SNAPSHOT, type SyncSnapshot, type SyncHistoryEntry, type SyncRestoreConflict } from '../application/SyncWebDavCodec';
import { TOK_SPACE_MD, TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { SyncPresentation } from '../presentation/SyncPresentation';
import { resolveSyncHistoryListMaxHeight } from '../presentation/SyncHistoryBudget';
import { resolveSyncDraftReset, type SyncOrchestrator } from '../application/SyncOrchestrator';

@Component
struct SyncConfigField {
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop value: string = '';
  @Prop secret: boolean = false;
  @Prop isEditable: boolean = true;
  editingHost: ReaderEditingVisibility | undefined = undefined;
  onValueChange: (value: string) => void = (_value: string): void => {};

  build() {
    Column({ space: TOK_SPACE_SM }) {
      Text(this.label).fontColor(readerAppColor('TOK_INK', this.scheme));
      ReaderFormField({ scheme: this.scheme, specId: 'sync-credential', editingHost: this.editingHost,
        text: this.value, password: this.secret, fieldAccessibilityLabel: this.label,
        isEditable: this.isEditable, onTextChange: this.onValueChange });
    }.padding(TOK_SPACE_MD).width('100%').alignItems(HorizontalAlign.Start);
  }
}

@Component
struct SyncCaptionText {
  @Prop scheme: string = 'day';
  @Prop message: string = '';

  build() {
    Text(this.message).fontColor(readerAppColor('TOK_MUTED', this.scheme)).padding(TOK_SPACE_MD).width('100%');
  }
}

@Component
struct SyncActionButton {
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop primary: boolean = false;
  @Prop actionEnabled: boolean = true;
  onAction: () => void = (): void => {};

  build() {
    ReaderButton({ scheme: this.scheme, label: this.label, variant: this.primary ? 'primary' : 'tonal',
      layout: 'equal', actionEnabled: this.actionEnabled, onAction: this.onAction });
  }
}

@Component
export struct SyncSurface {
  @ObjectLink @Watch('capturePaint') presentation: SyncPresentation;
  @Prop expandedLayout: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  @Prop embeddedWide: boolean = false;
  @Prop @Watch('capturePaint') identity: string = '';
  @Prop @Watch('capturePaint') activeRootLane: boolean = false;
  @State private snapshot: SyncSnapshot = DEFAULT_SYNC_SNAPSHOT;
  @State private ready: boolean = false;
  @State private paintIdentity: string = '';
  @State private viewportWidth: number = 0;
  @State private paneOriginX: number = -1;
  private mounted: boolean = false;
  onBack: () => void = (): void => {};

  aboutToAppear(): void {
    this.mounted = true;
    this.paintIdentity = this.identity;
    this.capturePaint();
  }
  aboutToDisappear(): void { this.mounted = false; }

  private capturePaint(): void {
    // A destination keeps its opening through exit. Root tabs can reuse the same surface.
    const identity = this.activeRootLane ? this.identity : this.paintIdentity;
    if (!this.mounted || this.presentation.operations(identity) === undefined) return;
    this.paintIdentity = identity;
    this.snapshot = this.presentation.snapshot;
    this.ready = this.presentation.ready;
  }

  build() {
    if (this.ready) {
      ForEach([this.paintIdentity], (identity: string): void => {
        SyncPage({ headerTopSafeInset: this.headerTopSafeInset, snapshot: this.snapshot,
          secondaryChrome: this.secondaryChrome,
          embeddedWide: this.embeddedWide, operations: (): SyncOrchestrator | undefined => this.presentation.operations(identity),
          onBack: (): void => { if (this.presentation.operations(identity) !== undefined) this.onBack(); } });
      }, (identity: string): string => identity);
    } else {
      ReaderStandardPage({ floatingHeader: true, embeddedWide: this.embeddedWide, secondaryChrome: this.secondaryChrome,
        headerTopSafeInset: this.headerTopSafeInset, variant: 'sync',
        header: (): void => { this.preparingHeader(); },
        content: (): void => { this.preparingContent(); } })
        .onAreaChange((_old: Area, area: Area): void => {
          this.viewportWidth = readerPageAreaLength(area.width);
          this.paneOriginX = readerPageAreaLength(area.globalPosition.x);
        });
    }
  }

  @Builder
  private preparingHeader() {
    PageBackBar({ floating: true, centered: true, title: '备份与同步', secondaryChrome: this.secondaryChrome,
      embeddedWide: this.embeddedWide,
      showBack: !this.embeddedWide, paneOriginX: this.embeddedWide ? this.paneOriginX : -1,
      paneWidthVp: this.embeddedWide ? this.viewportWidth : -1,
      onBack: (): void => { if (this.presentation.operations(this.paintIdentity) !== undefined) this.onBack(); } });
  }

  @Builder
  private preparingContent() {
    Column() {
      ReaderPageState({
        variant: 'inline',
        loading: true,
        title: '正在读取安全配置…',
        padded: false,
      });
    }
    .width('100%').justifyContent(FlexAlign.Center);
  }
}

@Component
struct SyncPage {
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  private readonly editingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;

  @Prop @Watch('onSnapshotChanged') snapshot: SyncSnapshot = DEFAULT_SYNC_SNAPSHOT;
  operations: () => SyncOrchestrator | undefined = (): SyncOrchestrator | undefined => undefined;
  onBack: () => void = (): void => {};
  @State private urlDraft: string | undefined = undefined;
  @State private userDraft: string | undefined = undefined;
  @State private pathDraft: string | undefined = undefined;
  @State private allowInsecureTlsDraft: boolean | undefined = undefined;
  @State private webdavPass: string = '';
  @State private backupPass: string = '';
  @State private viewportWidth: number = 0;
  @State private paneOriginX: number = -1;
  @State private localRecoveryBusy: boolean = false;
  @State private libraryBackupBusy: boolean = false;
  @State private libraryRestoreRevision: number = 0;
  private readonly historyRows = new ReaderArrayDataSource<IndexedListRow<SyncHistoryEntry>>();
  private remoteBack: (() => boolean) | undefined = undefined;
  private appliedSnapshotIdentity: string = '';
  private acknowledgedSaveGeneration: number = 0;

  aboutToAppear(): void { this.onSnapshotChanged(); }

  build() {
    ReaderStandardPage({ floatingHeader: true, embeddedWide: this.embeddedWide, secondaryChrome: this.secondaryChrome,
      headerTopSafeInset: this.headerTopSafeInset, editingHost: this.editingHost, variant: 'sync',
      header: (): void => { this.backBar(); },
      content: (): void => { this.content(); },
      boundedOverlayVisible: !this.localRecoveryBusy && !this.libraryBackupBusy &&
        this.hasOriginalRecovery() && this.snapshot.restoreConflict === undefined,
      boundedOverlayContent: (): void => { this.pendingRecovery(); },
    }).onAreaChange((_old: Area, area: Area): void => {
      this.viewportWidth = readerPageAreaLength(area.width);
      this.paneOriginX = readerPageAreaLength(area.globalPosition.x);
    });
  }

  @Builder
  private backBar() {
    PageBackBar({ floating: true, centered: true, title: '备份与同步', secondaryChrome: this.secondaryChrome,
      embeddedWide: this.embeddedWide,
      showBack: !this.embeddedWide, paneOriginX: this.embeddedWide ? this.paneOriginX : -1,
      paneWidthVp: this.embeddedWide ? this.viewportWidth : -1,
      onBack: (): void => { if (this.remoteBack?.() === true) return; this.onBack(); } });
  }

  @Builder
  private content() {
    LocalRecoveryPanel({ showHeading: true, editingHost: this.editingHost, externalRestoreRevision: this.libraryRestoreRevision,
      externalBusy: this.localRecoveryBlocked(),
      isOpeningCurrent: (): boolean => this.operations() !== undefined,
      isInputAllowed: (): boolean => !this.localRecoveryBlocked(),
      onBusyChange: (busy: boolean): void => { this.localRecoveryBusy = busy; } });
    Column({ space: TOK_SPACE_MD }) {
      CategorySection({ title: 'WebDAV 配置' }) {
        SyncConfigField({ scheme: this.appThemeScheme, label: '服务器地址', value: this.effectiveWebdavUrl(),
          secret: false, isEditable: this.canEdit(), editingHost: this.editingHost,
          onValueChange: (value: string): void => {
            if (value.trim() !== this.effectiveWebdavUrl().trim()) this.allowInsecureTlsDraft = false;
            this.urlDraft = value;
          } });
        SyncConfigField({ scheme: this.appThemeScheme, label: '账号', value: this.effectiveWebdavUser(),
          secret: false, isEditable: this.canEdit(), editingHost: this.editingHost,
          onValueChange: (value: string): void => { this.userDraft = value; } });
        SyncConfigField({ scheme: this.appThemeScheme, label: '密码', value: this.webdavPass,
          secret: true, isEditable: this.canEdit(), editingHost: this.editingHost,
          onValueChange: (value: string): void => { this.webdavPass = value; } });
        SyncConfigField({ scheme: this.appThemeScheme, label: '备份加密密码', value: this.backupPass,
          secret: true, isEditable: this.canEdit(), editingHost: this.editingHost,
          onValueChange: (value: string): void => { this.backupPass = value; } });
        SyncConfigField({ scheme: this.appThemeScheme, label: '备份目录', value: this.effectiveWebdavPath(),
          secret: false, isEditable: this.canEdit(), editingHost: this.editingHost,
          onValueChange: (value: string): void => { this.pathDraft = value; } });
        ReaderFormRow({ label: '信任自签证书', actionEnabled: this.canEdit(),
          onLabelAction: (): void => { if (this.canEdit()) this.allowInsecureTlsDraft = !this.effectiveAllowInsecureTls(); } }) {
          ReaderToggle({ value: this.effectiveAllowInsecureTls(), specId: 'standard-toggle', accessibilityLabel: '信任自签证书',
            inputIdentity: `sync-config-tls:${this.appliedSnapshotIdentity || 'default'}`,
            actionEnabled: this.canEdit(), onToggle: (value: boolean): void => { if (this.canEdit()) this.allowInsecureTlsDraft = value; } });
        }
        Row({ space: TOK_SPACE_SM }) {
          SyncActionButton({ scheme: this.appThemeScheme, label: '测试网络连通性', primary: false,
            actionEnabled: this.canConfigure(), onAction: (): void =>
            this.operations()?.testConnection(this.effectiveWebdavUrl().trim(), this.effectiveWebdavUser().trim(),
              this.webdavPass, this.effectiveWebdavPath().trim(), this.effectiveAllowInsecureTls()) });
          SyncActionButton({ scheme: this.appThemeScheme, label: '保存配置', primary: true,
            actionEnabled: this.canConfigure(), onAction: (): void =>
            this.operations()?.saveConfig(this.effectiveWebdavUrl().trim(), this.effectiveWebdavUser().trim(),
              this.webdavPass, this.backupPass, this.effectiveWebdavPath().trim(), this.effectiveAllowInsecureTls()) });
        }.padding(TOK_SPACE_MD).width('100%');
      }
      CategorySection({ title: 'WebDAV 配置备份与恢复' }) {
        if (!this.hasOriginalRecovery() && this.feedbackView().visible) {
          ReaderPageState({ message: this.feedbackView().message, padded: true,
            loading: this.snapshot.facts?.busy === true,
            actionLabel: this.feedbackView().canRetry ? this.recoveryLabel() : '',
            actionGeneration: this.feedbackView().generation,
            onAction: (generation: number): void => {
              if (!this.hasOriginalRecovery() && generation === this.feedbackView().generation) this.operations()?.reconcile(generation);
            } });
        } else if (this.snapshot.statusMessage.length > 0) {
          SyncCaptionText({ scheme: this.appThemeScheme, message: this.snapshot.statusMessage });
        }
        Row({ space: TOK_SPACE_SM }) {
          SyncActionButton({ scheme: this.appThemeScheme, label: '立即备份', primary: true,
            actionEnabled: this.canMutate() && this.snapshot.restoreConflict === undefined,
            onAction: (): void => this.operations()?.triggerBackup() });
          SyncActionButton({ scheme: this.appThemeScheme, label: '恢复最新备份', primary: false,
            actionEnabled: this.canMutate() && this.snapshot.restoreConflict === undefined,
            onAction: (): void => this.operations()?.restoreLatest() });
        }.padding(TOK_SPACE_MD).width('100%');
        if (this.snapshot.restoreConflict !== undefined) {
          ForEach([this.snapshot.restoreConflict as SyncRestoreConflict], (conflict: SyncRestoreConflict): void => {
            SyncCaptionText({ scheme: this.appThemeScheme,
              message: `备份 ${conflict.backupId} · 本机 ${conflict.localChecksum.slice(0, 8)} · 远端 ${conflict.remoteChecksum.slice(0, 8)}` });
            Row({ space: TOK_SPACE_SM }) {
              SyncActionButton({ scheme: this.appThemeScheme, label: '取消', primary: false,
                actionEnabled: this.canMutate(), onAction: (): void => this.operations()?.resolveRestore(false, conflict.transactionId) });
              SyncActionButton({ scheme: this.appThemeScheme, label: '恢复本机配置', primary: true,
                actionEnabled: this.canMutate(), onAction: (): void => this.operations()?.resolveRestore(true, conflict.transactionId) });
            }.padding(TOK_SPACE_MD).width('100%');
          }, (conflict: SyncRestoreConflict): string => conflict.transactionId);
        }
      }
      CategorySection({ title: 'WebDAV 备份记录' }) {
        if (this.snapshot.history.length === 0) {
          SyncCaptionText({ scheme: this.appThemeScheme, message: '暂无备份记录' });
        } else {
          List() {
            LazyForEach(this.historyRows, (row: IndexedListRow<SyncHistoryEntry>): void => {
              ListItem() {
                ReaderFormRow({ label: row.value.destination, secondaryText: this.historyDetail(row.value) });
              }
            }, (row: IndexedListRow<SyncHistoryEntry>): string => this.historyRows.renderKey(row));
          }.width('100%').constraintSize({ maxHeight: this.historyListMaxHeight() })
            .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
        }
      }
    }.width('100%').enabled(!this.localRecoveryBusy && !this.libraryBackupBusy);
    if (isReaderProductSurfaceEnabled('sync')) {
      ReaderWebDavLibraryPanel({ configurationId: this.snapshot.configSaveOperationId ?? '', editingHost: this.editingHost,
        isInputAllowed: (): boolean => this.operations() !== undefined && !this.localRecoveryBusy && this.canMutate() &&
          this.snapshot.facts?.busy !== true && this.snapshot.restoreConflict === undefined,
        onBusyChange: (busy: boolean): void => { if (this.operations() !== undefined) this.libraryBackupBusy = busy; },
        onBackConsumer: (handler: (() => boolean) | undefined): void => { this.remoteBack = handler; },
        onConfigurationChanged: (): void => { if (this.operations() !== undefined) this.operations()?.open(); },
        onRestoreStateChanged: (): void => { if (this.operations() !== undefined) this.libraryRestoreRevision += 1; } });
    }
  }

  private historyListMaxHeight(): number {
    this.metricsRevision;
    return resolveSyncHistoryListMaxHeight(readerWindowMetrics().windowRect.height);
  }

  private historyDetail(item: SyncHistoryEntry): string {
    return `${item.timestamp} · ${item.ok ? '成功' : '失败'} · ${(item.size / 1048576).toFixed(1)} MB`;
  }

  private hasOriginalRecovery(): boolean {
    const operation = this.snapshot.facts?.operation;
    return operation !== undefined && !operation.completed && !operation.retentionSkipped &&
      operation.projection.receipt.confirmation !== 'undispatched';
  }

  private recoveryIdentity(): string {
    const operation = this.snapshot.facts?.operation;
    return `${operation?.operationId ?? ''}:${operation?.projection.facts.generation ?? 0}:${this.continuation()}`;
  }

  private recoveryCurrent(identity: string): boolean {
    return this.hasOriginalRecovery() && this.snapshot.restoreConflict === undefined &&
      identity === this.recoveryIdentity() && this.snapshot.facts?.busy !== true;
  }

  private continuation(): 'config' | 'retention' | 'none' {
    const operation = this.snapshot.facts?.operation;
    if (operation?.operationId === undefined || operation.completed) return 'none';
    if (operation.action === 'saveConfig' && operation.canContinueOriginal === true) return 'config';
    if (operation.action === 'backup' && operation.uploadQualified && operation.retentionSkipped !== true) return 'retention';
    return 'none';
  }

  @Builder
  private pendingRecovery() {
    ForEach([this.recoveryIdentity()], (identity: string): void => {
      ReaderRecoveryNotice({ view: this.feedbackView(), actionLabel: this.recoveryLabel(),
        retainPrimaryAction: this.snapshot.facts?.busy === true,
        actionEnabled: this.recoveryCurrent(identity) && this.feedbackView().canRetry,
        secondaryActionEnabled: this.recoveryCurrent(identity),
        secondaryActionLabel: this.continuation() === 'config' ? '继续原操作' :
          this.continuation() === 'retention' ? '保留备份，结束清理' : '',
        onReconcile: (generation: number): void => {
          if (this.recoveryCurrent(identity) && this.feedbackView().canRetry) this.operations()?.reconcile(generation);
        },
        onSecondaryAction: (): void => {
          if (!this.recoveryCurrent(identity)) return;
          const generation = this.snapshot.facts?.operation?.projection.facts.generation;
          if (generation === undefined) return;
          if (this.continuation() === 'config') {
            this.operations()?.continueConfigSave(generation, this.effectiveWebdavUrl(), this.effectiveWebdavUser(),
              this.webdavPass, this.backupPass, this.effectiveWebdavPath(), this.effectiveAllowInsecureTls());
          } else if (this.continuation() === 'retention') {
            this.operations()?.skipBackupRetention(generation);
          }
        } });
      if (this.continuation() === 'config' && this.snapshot.configSaveHeadMatchesOriginal !== true &&
        this.snapshot.configSavePayloadAvailable !== true) {
        Row() {
          ReaderButton({ scheme: this.appThemeScheme, label: '放弃原保存', variant: 'subtle',
            layout: 'full', actionEnabled: this.recoveryCurrent(identity),
            onAction: (): void => {
              const generation = this.snapshot.facts?.operation?.projection.facts.generation;
              if (generation !== undefined && this.recoveryCurrent(identity)) {
                this.operations()?.abandonConfigSave(generation);
              }
            } });
        }.padding({ left: TOK_SPACE_MD, right: TOK_SPACE_MD, bottom: TOK_SPACE_SM }).width('100%');
      }
    }, (identity: string): string => identity);
  }

  private localRecoveryBlocked(): boolean {
    return this.libraryBackupBusy || this.snapshot.facts?.busy === true || this.snapshot.restoreConflict !== undefined;
  }

  private canEdit(): boolean { return this.operations() !== undefined && this.snapshot.facts?.busy !== true; }

  private canMutate(): boolean { return this.operations() !== undefined && (this.snapshot.facts?.canMutate ?? true); }

  private canConfigure(): boolean { return this.operations() !== undefined && (this.snapshot.facts?.canConfigure ?? this.canMutate()); }

  private feedbackView(): ReaderRecoveryView {
    const facts = this.snapshot.facts;
    const read = facts?.read.fact === 'failed' || facts?.read.fact === 'refreshFailed' ? facts.read : facts?.request ?? facts?.read;
    return readerRecoveryView(facts?.request !== undefined && !this.hasOriginalRecovery() ? undefined :
      facts?.operation?.projection, read);
  }

  private recoveryLabel(): string {
    const operation = this.snapshot.facts?.operation;
    if (operation?.action === 'saveConfig' && !operation.completed) return '核对原配置保存';
    if (operation?.action === 'backup' && !operation.completed && !operation.retentionSkipped) return '核对本次备份';
    return operation !== undefined && !operation.completed &&
      (operation.action === 'restore' || operation.action === 'resolveRestore') ? '核对已有恢复' : '重新读取配置';
  }

  private effectiveWebdavUrl(): string {
    return this.urlDraft ?? this.snapshot.webdavUrl;
  }

  private effectiveWebdavUser(): string {
    return this.userDraft ?? this.snapshot.webdavUser;
  }

  private effectiveWebdavPath(): string {
    return this.pathDraft ?? this.snapshot.webdavPath;
  }

  private effectiveAllowInsecureTls(): boolean {
    return this.allowInsecureTlsDraft ?? (this.snapshot.allowInsecureTls === true);
  }

  private onSnapshotChanged(): void {
    const history = indexedListRows(this.snapshot.history, (item: SyncHistoryEntry): string =>
      JSON.stringify([item.timestamp, item.destination]));
    this.historyRows.syncRows(history, (row: IndexedListRow<SyncHistoryEntry>): string => row.id,
      (prev: IndexedListRow<SyncHistoryEntry>, next: IndexedListRow<SyncHistoryEntry>): boolean =>
        prev.value.ok !== next.value.ok || prev.value.size !== next.value.size);
    const decision = resolveSyncDraftReset(this.snapshot, this.appliedSnapshotIdentity, this.acknowledgedSaveGeneration);
    if (decision.reset) {
      this.appliedSnapshotIdentity = decision.appliedSnapshotIdentity;
      this.acknowledgedSaveGeneration = decision.acknowledgedSaveGeneration;
      this.urlDraft = undefined;
      this.userDraft = undefined;
      this.pathDraft = undefined;
      this.allowInsecureTlsDraft = undefined;
      this.webdavPass = '';
      this.backupPass = '';
    }
  }
}
