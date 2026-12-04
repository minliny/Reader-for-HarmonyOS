import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { isReaderProductSurfaceEnabled } from '../../../app/ReaderProductScope';
import { CategorySection } from '../../../ui/patterns/CategorySection';
import { LocalRecoveryPanel } from '../../../app/composition/LocalRecoveryPanelBridge';
import { ReaderWebDavLibraryPanel } from './ReaderWebDavLibraryPanel';
import { DEFAULT_SYNC_SNAPSHOT, type SyncSnapshot, type SyncHistoryEntry, type SyncRestoreConflict } from '../application/SyncWebDavCodec';
import { TOK_SPACE_MD, TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import { ReaderPageScaffold } from '../../../ui/layout/ReaderPageScaffold';
import { readerEmptyPageGeometry } from '../../../ui/layout/ReaderPageGeometry';
import { ReaderFrameStyle, readerFrameStyle } from '../../../ui/layout/ReaderFrameStyle';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { SyncPresentation } from '../presentation/SyncPresentation';
import type { SyncOrchestrator } from '../application/SyncOrchestrator';

@Component
export struct SyncSurface {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @ObjectLink presentation: SyncPresentation;
  @Prop expandedLayout: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop embeddedWide: boolean = false;
  @Prop identity: string = '';
  onBack: () => void = (): void => {};

  build() {
    if (this.presentation.ready) {
      SyncPage({ headerTopSafeInset: this.headerTopSafeInset, snapshot: this.presentation.snapshot,
        embeddedWide: this.embeddedWide, operations: (): SyncOrchestrator | undefined => this.presentation.operations(this.identity),
        onBack: (): void => { if (this.presentation.operations(this.identity) !== undefined) this.onBack(); } });
    } else {
      ReaderPageScaffold({ frameStyle: this.preparingFrame(), geometry: readerEmptyPageGeometry(),
        content: (): void => { this.preparingContent(); } });
    }
  }

  private preparingFrame(): ReaderFrameStyle {
    const pageBackground = readerAppColor('TOK_PAPER', this.scheme);
    return readerFrameStyle({ backgroundColor: pageBackground,
      headerBackground: readerAppColor('TOK_SURFACE_SOLID', this.scheme), footerBackground: pageBackground });
  }

  @Builder
  private preparingContent() {
    Column() {
      ReaderPageState({
        variant: 'inline',
        loading: true,
        title: '正在读取安全配置…',
        padded: true,
      });
    }
    .width('100%').height('100%').justifyContent(FlexAlign.Center);
  }
}

@Component
struct SyncPage {
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  private readonly editingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';

  @Prop @Watch('onSnapshotChanged') snapshot: SyncSnapshot = DEFAULT_SYNC_SNAPSHOT;
  operations: () => SyncOrchestrator | undefined = (): SyncOrchestrator | undefined => undefined;
  onBack: () => void = (): void => {};
  @State webdavUrl: string = '';
  @State webdavUser: string = '';
  @State webdavPass: string = '';
  @State backupPass: string = '';
  @State webdavPath: string = '';
  @State private webdavUrlEdited: boolean = false;
  @State private webdavUserEdited: boolean = false;
  @State private webdavPathEdited: boolean = false;
  @State private viewportWidth: number = 0;
  @State private paneOriginX: number = -1;
  @State private localRecoveryBusy: boolean = false;
  @State private libraryBackupBusy: boolean = false;
  @State private libraryRestoreRevision: number = 0;
  private appliedSnapshotIdentity: string = '';
  private acknowledgedSaveGeneration: number = 0;

  aboutToAppear(): void { this.syncSnapshotInputs(); }

  build() {
    ReaderStandardPage({ floatingHeader: true, embeddedWide: this.embeddedWide,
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
    PageBackBar({ floating: true, centered: true, elevation: 'floating', title: '备份与同步',
      showBack: !this.embeddedWide, paneOriginX: this.embeddedWide ? this.paneOriginX : -1,
      paneWidthVp: this.embeddedWide ? this.viewportWidth : -1, onBack: this.onBack });
  }

  @Builder
  private content() {
    LocalRecoveryPanel({ showHeading: true, editingHost: this.editingHost, externalRestoreRevision: this.libraryRestoreRevision,
      isOpeningCurrent: (): boolean => this.operations() !== undefined,
      isInputAllowed: (): boolean => !this.libraryBackupBusy && this.snapshot.facts?.busy !== true &&
        this.snapshot.restoreConflict === undefined,
      onBusyChange: (busy: boolean): void => { this.localRecoveryBusy = busy; } });
    Column({ space: TOK_SPACE_MD }) {
      CategorySection({ title: 'WebDAV 配置' }) {
        this.field('服务器地址', this.effectiveWebdavUrl(), false, (value: string): void => {
          this.webdavUrlEdited = true; this.webdavUrl = value;
        });
        this.field('账号', this.effectiveWebdavUser(), false, (value: string): void => {
          this.webdavUserEdited = true; this.webdavUser = value;
        });
        this.field('密码', this.webdavPass, true, (value: string): void => { this.webdavPass = value; });
        this.field('备份加密密码', this.backupPass, true, (value: string): void => { this.backupPass = value; });
        this.field('备份目录', this.effectiveWebdavPath(), false, (value: string): void => {
          this.webdavPathEdited = true; this.webdavPath = value;
        });
        Row({ space: TOK_SPACE_SM }) {
          this.action('测试网络连通性', false, this.canConfigure(), (): void =>
            this.operations()?.testConnection(this.effectiveWebdavUrl().trim(), this.effectiveWebdavUser().trim(),
              this.webdavPass, this.effectiveWebdavPath().trim()));
          this.action('保存配置', true, this.canConfigure(), (): void =>
            this.operations()?.saveConfig(this.effectiveWebdavUrl().trim(), this.effectiveWebdavUser().trim(),
              this.webdavPass, this.backupPass, this.effectiveWebdavPath().trim()));
        }.padding(TOK_SPACE_MD).width('100%');
      }
      CategorySection({ title: 'WebDAV 配置备份与恢复' }) {
        if (!this.hasOriginalRecovery() && this.feedbackView().visible) {
          ReaderPageState({ message: this.feedbackView().message, padded: true,
            loading: this.snapshot.facts?.busy === true,
            actionLabel: this.feedbackView().canRetry ? this.recoveryLabel() : '',
            onAction: (): void => { if (!this.hasOriginalRecovery()) this.operations()?.reconcile(this.feedbackView().generation); } });
        } else if (this.snapshot.statusMessage.length > 0) {
          this.caption(this.snapshot.statusMessage);
        }
        Row({ space: TOK_SPACE_SM }) {
          this.action('立即备份', true, this.canMutate() && this.snapshot.restoreConflict === undefined, (): void => this.operations()?.triggerBackup());
          this.action('恢复最新备份', false, this.canMutate() && this.snapshot.restoreConflict === undefined, (): void => this.operations()?.restoreLatest());
        }.padding(TOK_SPACE_MD).width('100%');
        if (this.snapshot.restoreConflict !== undefined) {
          ForEach([this.snapshot.restoreConflict as SyncRestoreConflict], (conflict: SyncRestoreConflict): void => {
            this.caption(`备份 ${conflict.backupId} · 本机 ${conflict.localChecksum.slice(0, 8)} · 远端 ${conflict.remoteChecksum.slice(0, 8)}`);
            Row({ space: TOK_SPACE_SM }) {
              this.action('取消', false, this.canMutate(), (): void => this.operations()?.resolveRestore(false, conflict.transactionId));
              this.action('恢复本机配置', true, this.canMutate(), (): void => this.operations()?.resolveRestore(true, conflict.transactionId));
            }.padding(TOK_SPACE_MD).width('100%');
          }, (conflict: SyncRestoreConflict): string => conflict.transactionId);
        }
      }
      CategorySection({ title: 'WebDAV 备份记录' }) {
        if (this.snapshot.history.length === 0) { this.caption('暂无备份记录'); }
        ForEach(this.snapshot.history, (_entry: SyncHistoryEntry, index: number): void => {
          ReaderFormRow({ label: this.snapshot.history[index]?.destination ?? '',
            secondaryText: this.historyDetail(index) });
        }, (_entry: SyncHistoryEntry, index: number): string => String(index));
      }
    }.width('100%').enabled(!this.localRecoveryBusy && !this.libraryBackupBusy);
    if (isReaderProductSurfaceEnabled('sync')) {
      ReaderWebDavLibraryPanel({ configurationId: this.snapshot.configSaveOperationId ?? '', editingHost: this.editingHost,
        isInputAllowed: (): boolean => this.operations() !== undefined && !this.localRecoveryBusy && this.canMutate() &&
          this.snapshot.facts?.busy !== true && this.snapshot.restoreConflict === undefined,
        onBusyChange: (busy: boolean): void => { if (this.operations() !== undefined) this.libraryBackupBusy = busy; },
        onConfigurationChanged: (): void => { if (this.operations() !== undefined) this.operations()?.open(); },
        onRestoreStateChanged: (): void => { if (this.operations() !== undefined) this.libraryRestoreRevision += 1; } });
    }
  }

  @Builder
  private field(label: string, value: string, secret: boolean, change: (value: string) => void) {
    Column({ space: TOK_SPACE_SM }) {
      Text(label).fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
      ReaderFormField({ scheme: this.appThemeScheme, specId: 'sync-credential', editingHost: this.editingHost,
        text: value, password: secret, fieldAccessibilityLabel: label, isEditable: this.canEdit(), onTextChange: change });
    }.padding(TOK_SPACE_MD).width('100%').alignItems(HorizontalAlign.Start);
  }

  @Builder
  private caption(message: string) {
    Text(message).fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).padding(TOK_SPACE_MD).width('100%');
  }

  @Builder
  private action(label: string, primary: boolean, enabled: boolean, action: () => void) {
    ReaderButton({ scheme: this.appThemeScheme, label, variant: primary ? 'primary' : 'tonal',
      layout: 'equal', actionEnabled: enabled, onAction: action });
  }

  private historyDetail(index: number): string {
    const item = this.snapshot.history[index];
    return item === undefined ? '' :
      `${item.timestamp} · ${item.ok ? '成功' : '失败'} · ${(item.size / 1048576).toFixed(1)} MB`;
  }

  private hasOriginalRecovery(): boolean {
    const operation = this.snapshot.facts?.operation;
    return operation !== undefined && !operation.completed && !operation.retentionSkipped &&
      operation.projection.receipt.confirmation !== 'undispatched';
  }

  private recoveryIdentity(): string {
    const operation = this.snapshot.facts?.operation;
    return JSON.stringify([operation?.operationId ?? '', operation?.projection.facts.generation ?? 0]);
  }

  private recoveryCurrent(identity: string): boolean {
    return this.hasOriginalRecovery() && this.snapshot.restoreConflict === undefined &&
      identity === this.recoveryIdentity() && this.snapshot.facts?.busy !== true;
  }

  @Builder
  private originalRecovery(identity: string) {
    if (this.canContinueConfigSave()) {
      ForEach(this.configSaveContinuationIdentities(), (continuationId: string): void => {
        this.originalRecoveryNotice(identity, continuationId, 'config');
      }, (continuationId: string): string => continuationId);
    } else if (this.canSkipBackupRetention()) {
      ForEach(this.backupRetentionActionIdentities(), (retentionId: string): void => {
        this.originalRecoveryNotice(identity, retentionId, 'retention');
      }, (retentionId: string): string => retentionId);
    } else {
      this.originalRecoveryNotice(identity, '', 'none');
    }
  }

  @Builder
  private originalRecoveryNotice(identity: string, secondaryIdentity: string, kind: 'config' | 'retention' | 'none') {
    ReaderRecoveryNotice({ view: this.feedbackView(), actionLabel: this.recoveryLabel(),
      retainPrimaryAction: this.snapshot.facts?.busy === true,
      actionEnabled: this.recoveryCurrent(identity) && this.feedbackView().canRetry,
      secondaryActionEnabled: this.recoveryCurrent(identity),
      secondaryActionLabel: kind === 'config' ? '继续原操作' : kind === 'retention' ? '保留备份，结束清理' : '',
      onReconcile: (generation: number): void => {
        if (this.recoveryCurrent(identity) && this.feedbackView().canRetry) this.operations()?.reconcile(generation);
      },
      onSecondaryAction: (): void => {
        if (!this.recoveryCurrent(identity)) return;
        if (kind === 'config' && this.canContinueConfigSave() &&
          this.configSaveContinuationIdentities().indexOf(secondaryIdentity) >= 0) {
          this.operations()?.continueConfigSave(this.configSaveGeneration(secondaryIdentity), this.effectiveWebdavUrl(),
            this.effectiveWebdavUser(), this.webdavPass, this.backupPass, this.effectiveWebdavPath());
        }
        if (kind === 'retention' && this.canSkipBackupRetention() &&
          this.backupRetentionActionIdentities().indexOf(secondaryIdentity) >= 0) {
          this.operations()?.skipBackupRetention(this.backupGeneration(secondaryIdentity));
        }
      } });
  }

  @Builder
  private pendingRecovery() {
    ForEach([this.recoveryIdentity()], (identity: string): void => { this.originalRecovery(identity); },
      (identity: string): string => identity);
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

  private canContinueConfigSave(): boolean {
    const operation = this.snapshot.facts?.operation;
    return operation?.action === 'saveConfig' && !operation.completed && operation.canContinueOriginal === true;
  }
  private configSaveContinuationIdentities(): string[] {
    const operation = this.snapshot.facts?.operation;
    return this.canContinueConfigSave() && operation?.operationId !== undefined ?
      [`${operation.operationId}:${operation.projection.facts.generation}`] : [];
  }
  private configSaveGeneration(identity: string): number {
    return Number(identity.substring(identity.lastIndexOf(':') + 1));
  }

  private canSkipBackupRetention(): boolean {
    const operation = this.snapshot.facts?.operation;
    return operation?.action === 'backup' && operation.uploadQualified && !operation.completed &&
      operation.retentionSkipped !== true;
  }

  private backupRetentionActionIdentities(): string[] {
    const operation = this.snapshot.facts?.operation;
    return operation?.operationId === undefined ? [] :
      [`${operation.operationId}:${operation.projection.facts.generation}`];
  }

  private backupGeneration(identity?: string): number {
    return identity === undefined ? this.snapshot.facts?.operation?.projection.facts.generation ?? 0 :
      Number(identity.substring(identity.lastIndexOf(':') + 1));
  }

  private recoveryLabel(): string {
    const operation = this.snapshot.facts?.operation;
    if (operation?.action === 'saveConfig' && !operation.completed) return '核对原配置保存';
    if (operation?.action === 'backup' && !operation.completed && !operation.retentionSkipped) return '核对本次备份';
    return operation !== undefined && !operation.completed &&
      (operation.action === 'restore' || operation.action === 'resolveRestore') ? '核对已有恢复' : '重新读取配置';
  }

  private effectiveWebdavUrl(): string {
    return this.webdavUrlEdited ? this.webdavUrl : this.snapshot.webdavUrl;
  }

  private effectiveWebdavUser(): string {
    return this.webdavUserEdited ? this.webdavUser : this.snapshot.webdavUser;
  }

  private effectiveWebdavPath(): string {
    return this.webdavPathEdited ? this.webdavPath : this.snapshot.webdavPath;
  }

  private onSnapshotChanged(): void {
    const operation = this.snapshot.facts?.operation;
    if (operation?.action === 'saveConfig' && operation.projection.receipt.confirmation === 'confirmed' &&
      operation.writeGeneration > this.acknowledgedSaveGeneration) {
      this.acknowledgedSaveGeneration = operation.writeGeneration;
      this.webdavPass = '';
      this.backupPass = '';
    }
    this.syncSnapshotInputs();
  }

  private syncSnapshotInputs(): void {
    const identity = `${this.snapshot.webdavUrl}\n${this.snapshot.webdavUser}\n${this.snapshot.webdavPath}`;
    if (identity === this.appliedSnapshotIdentity) {
      return;
    }
    this.appliedSnapshotIdentity = identity;
    if (!this.webdavUrlEdited) {
      this.webdavUrl = this.snapshot.webdavUrl;
    }
    if (!this.webdavUserEdited) {
      this.webdavUser = this.snapshot.webdavUser;
    }
    this.webdavPass = '';
    this.backupPass = '';
    if (!this.webdavPathEdited) {
      this.webdavPath = this.snapshot.webdavPath;
    }
  }
}
