import { ReaderTransientFeedback, READER_FEEDBACK_BRIEF_MS } from '../../../ui/feedback/ReaderTransientFeedback';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { BookshelfViewModeHost, type BookshelfViewModeSnapshot } from '../application/BookshelfViewModeHost';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { ReaderRecoveryGroup } from '../../../ui/feedback/ReaderRecoveryGroup';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import type { SettingsOperationProjection } from '../../../app/composition/SettingsOrchestratorBridge';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderVisualChoiceOption, ReaderVisualChoiceStrip } from '../../../ui/controls/ReaderVisualChoiceStrip';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { CategorySection } from '../../../ui/patterns/CategorySection';
import { WebDavCredentialStore } from '../../../app/services/WebDavCredentialStore';

/** Persistent bookshelf preferences, shared by More and the settings route. */
import { DEFAULT_BOOKSHELF_VIEW, type BookshelfViewMode } from '../../../common/BookshelfViewMode';

const BOOKSHELF_VIEW_OPTIONS: ReaderVisualChoiceOption[] = [
  new ReaderVisualChoiceOption('cover', '封面', 'bookshelf-cover'),
  new ReaderVisualChoiceOption('list', '列表', 'bookshelf-list'),
];

@Component
export struct BookshelfSettingsPage {
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @StorageLink('readerAppForeground') private appForeground: boolean = true;
  @State private paneOriginX: number = -1;
  @State private paneWidthVp: number = -1;
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();

  @StorageLink('readerBookshelfViewMode') private mode: string = DEFAULT_BOOKSHELF_VIEW;
  @Prop autoCheckUpdate: boolean = true;
  @Prop @Watch('onOperationChanged') operation: SettingsOperationProjection = { action: 'load' };
  @Prop navigationGeneration: number = 0;
  isInputAllowed: (() => boolean) | undefined = undefined;
  @State private presentationRevision: number = 0;
  onRetryAccepted: (generation: number, navigation?: number) => void = (_generation: number): void => {};
  onReconcile: (generation: number, navigation?: number) => void = (_generation: number): void => {};
  onBack: () => void = (): void => {};
  onAutoCheckUpdate: (enabled: boolean) => void = (_enabled: boolean): void => {};
  @State private error: string = '';
  @State private viewModeSnapshot: BookshelfViewModeSnapshot = { canonical: undefined };
  private readonly viewModeHost: BookshelfViewModeHost = BookshelfViewModeHost.instance;
  private revision: number = 0;
  private confirmed: BookshelfViewMode = DEFAULT_BOOKSHELF_VIEW;
  private requestedMode: BookshelfViewMode = DEFAULT_BOOKSHELF_VIEW;
  private mounted: boolean = false;

  aboutToAppear(): void {
    registerReaderFonts(this.getUIContext().getFont());
    this.mounted = true; this.presentationRevision += 1;
    const canonical = WebDavCredentialStore.instance.currentBookshelfViewMode();
    this.confirmed = canonical ?? (this.mode === 'cover' ? 'cover' : DEFAULT_BOOKSHELF_VIEW);
    this.mode = this.confirmed;
    const snapshot = this.viewModeHost.current();
    // Startup may acknowledge the Store before either feature consumer loads.
    // Reuse that value only for a cold page; existing recovery facts stay intact.
    this.viewModeSnapshot = canonical !== undefined && snapshot.canonical === undefined &&
      snapshot.receipt === undefined && snapshot.readFacts === undefined ? { canonical } : snapshot;
    this.error = this.viewModeRecovery().message;
    if (canonical === undefined) this.loadMode();
    this.onOperationChanged();
  }
  aboutToDisappear(): void {
    this.transientFeedback.reset(); this.mounted = false; this.modeLoadBusy = false; this.modeReconcileBusy = false; this.revision += 1; this.presentationRevision += 1; }

  private settingsRecoveryIdentity(kind: string, generation: number): string {
    return JSON.stringify([this.navigationGeneration, this.presentationRevision, kind, generation]);
  }
  private settingsRecoveryCurrent(identity: string): boolean {
    if (!this.mounted) return false;
    const token = JSON.parse(identity) as (string | number)[];
    if (token[0] !== this.navigationGeneration || token[1] !== this.presentationRevision) return false;
    if (token[2] === 'accepted') return this.operation.canRetryAccepted === true && token[3] === this.operation.receipt?.facts.generation;
    const recovery = readerRecoveryView(this.operation.receipt, this.operation.readFacts);
    return recovery.canRetry && token[3] === recovery.generation;
  }
  private retrySettingsRecovery(identity: string): void {
    if (!this.userInputIsCurrent() || !this.settingsRecoveryCurrent(identity)) return;
    const token = JSON.parse(identity) as (string | number)[];
    if (token[2] === 'accepted') this.onRetryAccepted(token[3] as number, token[0] as number);
    else this.onReconcile(token[3] as number, token[0] as number);
  }

  private settingsPending(): boolean {
    return this.operation.receipt?.receipt.confirmation === 'unknown' || this.operation.receipt?.facts.blocked === true ||
      this.operation.canRetryAccepted === true;
  }
  private modePending(): boolean {
    return this.viewModeSnapshot.receipt?.receipt.confirmation === 'unknown' || this.viewModeSnapshot.receipt?.facts.blocked === true;
  }
  private preferenceControlIdentity(): string {
    return `${this.navigationGeneration}:${this.presentationRevision}`;
  }

  private userInputIsCurrent(): boolean {
    return this.mounted && (this.isInputAllowed?.() ?? true);
  }

  private updateAutoCheck(value: boolean, identity: string): void {
    if (this.userInputIsCurrent() && identity === this.preferenceControlIdentity() && !this.settingsPending() &&
      this.operation.receipt?.facts.fact !== 'refreshing') this.onAutoCheckUpdate(value);
  }
  @Builder
  private pendingRecovery() {
    ReaderRecoveryGroup({ content: (): void => { this.pendingRecoveryItems(); } });
  }

  @Builder
  private pendingRecoveryItems() {
      this.settingsRecovery();
      if (this.modePending()) {
        ReaderRecoveryNotice({ grouped: true, follows: this.settingsPending(), view: this.viewModeRecovery(), tag: '显示方式待确认', actionLabel: '核对显示方式',
          busy: this.modeLoadBusy || this.modeReconcileBusy || this.viewModeSnapshot.receipt?.facts.fact === 'refreshing' || this.viewModeSnapshot.readFacts?.fact === 'refreshing',
          onReconcile: (generation: number): void => this.retryMode(generation) });
      }
  }

  @Builder
  private settingsRecovery() {
      if (this.settingsPending()) {
        ForEach([this.settingsRecoveryIdentity('read', readerRecoveryView(this.operation.receipt, this.operation.readFacts).generation)], (identity: string) => {
          ReaderRecoveryNotice({ grouped: true, view: readerRecoveryView(this.operation.receipt, this.operation.readFacts), tag: '设置待处理',
            actionLabel: '核对设置', busy: this.operation.receipt?.receipt.readback === 'reading',
            onReconcile: (): void => this.retrySettingsRecovery(identity),
            secondaryActionLabel: this.operation.canRetryAccepted === true ? '重试保存当前设置' : '',
            onSecondaryAction: (): void => this.retrySettingsAccepted(identity) });
        }, (identity: string): string => identity);
      }
  }
  private retrySettingsAccepted(identity: string): void {
    const token = JSON.parse(identity) as (string | number)[];
    this.retrySettingsRecovery(JSON.stringify([token[0], token[1], 'accepted', token[3]]));
  }
  private lastSettingsFeedback: string = '';
  private onOperationChanged(): void {
    if (!this.appForeground || !this.userInputIsCurrent() || this.settingsPending()) return;
    const view = readerRecoveryView(this.operation.receipt, this.operation.readFacts);
    if (!view.visible || !view.canRetry) { this.lastSettingsFeedback = ''; return; }
    if (view.message === this.lastSettingsFeedback) return;
    this.lastSettingsFeedback = view.message;
    try {
      this.transientFeedback.show(() => this.getUIContext(), { message: view.message, duration: READER_FEEDBACK_BRIEF_MS },
        this.currentFeedbackGuard());
    } catch (_) { /* Settings recovery toast is best-effort; the page may have lost its UI context. */ }
  }
  private lastModeFeedback: string = '';
  @State private modeLoadBusy: boolean = false;
  @State private modeReconcileBusy: boolean = false;
  private modeFeedback(): void {
    if (!this.appForeground || !this.userInputIsCurrent()) return;
    const view = this.viewModeRecovery();
    if (!view.visible || this.modePending()) { this.lastModeFeedback = ''; return; }
    if (this.viewModeSnapshot.canonical === undefined || view.message === this.lastModeFeedback) return;
    this.lastModeFeedback = view.message;
    try {
      this.transientFeedback.show(() => this.getUIContext(), { message: view.message, duration: READER_FEEDBACK_BRIEF_MS },
        this.currentFeedbackGuard());
    } catch (_) { /* View-mode recovery toast is best-effort; the page may have lost its UI context. */ }
  }

  private currentFeedbackGuard(): () => boolean {
    const identity = this.preferenceControlIdentity();
    return (): boolean => this.appForeground && this.userInputIsCurrent() && identity === this.preferenceControlIdentity();
  }

  build() {
    ReaderStandardPage({
      embeddedWide: this.embeddedWide,
      headerTopSafeInset: this.headerTopSafeInset,
      floatingHeader: true,
      variant: 'settings',
      header: (): void => { this.pageHeader(); },
      content: (): void => { this.pageContent(); },
      boundedOverlayVisible: this.settingsPending() || this.modePending(),
      boundedOverlayContent: (): void => { this.pendingRecovery(); },
    }).onAreaChange((_old: Area, next: Area): void => {
      const originX = readerPageAreaLength(next.globalPosition.x);
      const width = readerPageAreaLength(next.width);
      if (Number.isFinite(originX)) this.paneOriginX = originX;
      if (Number.isFinite(width) && width > 0) this.paneWidthVp = width;
    });
  }

  @Builder
  private pageHeader() {
    PageBackBar({ floating: true, centered: true, elevation: 'floating', showBack: !this.embeddedWide,
      paneOriginX: this.embeddedWide ? this.paneOriginX : -1, paneWidthVp: this.embeddedWide ? this.paneWidthVp : -1,
      title: '书架设置', onBack: (): void => { if (this.userInputIsCurrent()) this.onBack(); } });
  }

  @Builder
  private pageContent() {
    CategorySection({ title: '书架偏好' }) {
      if (this.viewModeSnapshot.canonical !== undefined || this.modePending()) {
        ForEach([this.preferenceControlIdentity()], (identity: string): void => {
          ReaderVisualChoiceStrip({
            label: '显示方式',
            options: BOOKSHELF_VIEW_OPTIONS,
            selectedId: this.mode === 'list' ? 'list' : 'cover',
            inputIdentity: identity,
            actionEnabled: this.viewModeHost.canSave(),
            onSelect: (index: number): void => {
              if (identity === this.preferenceControlIdentity()) this.selectMode(index === 0 ? 'cover' : 'list');
            },
          });
        }, (identity: string): string => identity);
      } else {
        ReaderPageState({ title: this.modeLoadBusy || this.modeReconcileBusy || this.viewModeSnapshot.readFacts?.fact === 'loading' || this.viewModeSnapshot.readFacts?.fact === 'refreshing' ? '正在读取显示方式…' :
            this.viewModeSnapshot.readFacts?.fact === 'failed' || this.viewModeSnapshot.readFacts?.fact === 'refreshFailed' || this.viewModeSnapshot.receipt?.facts.fact === 'refreshFailed' ? '显示方式读取失败' :
            this.viewModeSnapshot.readFacts?.fact === 'cancelled' ? '显示方式读取已取消' :
            this.viewModeSnapshot.readFacts?.fact === 'blocked' ? '显示方式暂不可用' : '显示方式尚未读取',
          message: this.modeLoadBusy || this.modeReconcileBusy || this.viewModeSnapshot.readFacts?.fact === 'loading' || this.viewModeSnapshot.readFacts?.fact === 'refreshing' ? '' :
            this.viewModeSnapshot.readFacts?.message ?? (this.viewModeSnapshot.receipt !== undefined ? this.viewModeRecovery().message : ''),
          loading: this.modeLoadBusy || this.modeReconcileBusy || this.viewModeSnapshot.readFacts?.fact === 'loading' || this.viewModeSnapshot.readFacts?.fact === 'refreshing',
          actionLabel: this.viewModeRecovery().canRetry ? '重试' : '',
          onAction: (): void => this.retryMode(this.viewModeRecovery().generation) });
      }
      if (this.operation.readFacts?.hasValue === false && !this.settingsPending()) {
        ReaderPageState({ title: this.operation.readFacts?.fact === 'loading' || this.operation.readFacts?.fact === 'refreshing' ? '正在读取书架设置…' :
            this.operation.readFacts?.fact === 'failed' || this.operation.readFacts?.fact === 'refreshFailed' ? '书架设置读取失败' :
            this.operation.readFacts?.fact === 'cancelled' ? '书架设置读取已取消' :
            this.operation.readFacts?.fact === 'blocked' ? '书架设置暂不可用' : '书架设置尚未读取',
          message: this.operation.readFacts?.fact === 'loading' || this.operation.readFacts?.fact === 'refreshing' ? '' : this.operation.readFacts?.message ?? '',
          loading: this.operation.readFacts?.fact === 'loading' || this.operation.readFacts?.fact === 'refreshing',
          actionLabel: this.operation.readFacts?.canRetry === true ? '重试' : '',
          onAction: (): void => {
            if (this.userInputIsCurrent()) this.onReconcile(this.operation.readFacts?.generation ?? 0, this.navigationGeneration);
          } });
      } else {
        ForEach([this.preferenceControlIdentity()], (identity: string): void => {
          ReaderFormRow({ label: '自动检查书架更新', kind: 'standard',
            actionEnabled: !this.settingsPending(),
            isBusy: this.operation.receipt?.facts.fact === 'refreshing',
            onLabelAction: (): void => this.updateAutoCheck(!this.autoCheckUpdate, identity) }) {
            ReaderToggle({ specId: 'bookshelf-update-toggle', value: this.autoCheckUpdate,
              inputIdentity: identity, accessibilityLabel: '自动检查书架更新', actionEnabled: !this.settingsPending(),
              isBusy: this.operation.receipt?.facts.fact === 'refreshing',
              onToggle: (enabled: boolean): void => this.updateAutoCheck(enabled, identity),
            });
          }
        }, (identity: string): string => identity);
      }
    }
  }

  private viewModeRecovery(): ReaderRecoveryView {
    const view = readerRecoveryView(this.viewModeSnapshot.receipt, this.viewModeSnapshot.readFacts);
    if (this.viewModeSnapshot.receipt?.facts.blockedReason === 'BOOKSHELF_RESTORE_PENDING') {
      return { message: '请先继续未完成的恢复', visible: true, canRetry: false, generation: view.generation };
    }
    return view;
  }

  private applyModeSnapshot(snapshot: BookshelfViewModeSnapshot): void {
    this.viewModeSnapshot = snapshot;
    this.error = this.viewModeRecovery().message;
    this.modeFeedback();
    if (snapshot.canonical !== undefined) { this.confirmed = snapshot.canonical; this.mode = snapshot.canonical; }
  }

  private loadMode(): void {
    const revision = ++this.revision;
    this.modeLoadBusy = true;
    void this.viewModeHost.load((): boolean => this.mounted && revision === this.revision).then((snapshot): void => {
      if (snapshot !== undefined && this.mounted && revision === this.revision) this.applyModeSnapshot(snapshot);
    }).finally((): void => {
      if (this.mounted && revision === this.revision) this.modeLoadBusy = false;
    });
  }

  private retryMode(generation: number): void {
    if (!this.userInputIsCurrent() || this.modeReconcileBusy || generation !== this.viewModeRecovery().generation) return;
    this.lastModeFeedback = '';
    const revision = this.revision;
    this.modeReconcileBusy = true;
    void this.viewModeHost.reconcile(generation, (): boolean => this.mounted && revision === this.revision).then((snapshot): void => {
      if (snapshot !== undefined && this.mounted && revision === this.revision) this.applyModeSnapshot(snapshot);
    }).finally((): void => {
      if (this.mounted && revision === this.revision) this.modeReconcileBusy = false;
    });
  }

  private async persistRequestedMode(mode: 'cover' | 'list', revision: number): Promise<boolean> {
    const identity = this.preferenceControlIdentity();
    const snapshot = await this.viewModeHost.save(mode, (): boolean => this.userInputIsCurrent() &&
      identity === this.preferenceControlIdentity() && revision === this.revision);
    if (snapshot === undefined) {
      if (this.mounted && identity === this.preferenceControlIdentity() && revision === this.revision) this.mode = this.confirmed;
      return false;
    }
    if (snapshot.canonical !== undefined) this.confirmed = snapshot.canonical;
    if (this.mounted && revision === this.revision) this.applyModeSnapshot(snapshot);
    return snapshot.receipt?.receipt.confirmation === 'confirmed';
  }

  private selectMode(mode: 'cover' | 'list'): void {
    if (!this.userInputIsCurrent() || !this.viewModeHost.canSave()) return;
    this.modeLoadBusy = false;
    this.modeReconcileBusy = false;
    const revision = ++this.revision;
    this.requestedMode = mode;
    this.mode = mode;
    this.error = '';
    void this.persistRequestedMode(mode, revision).catch((error: Error): void => {
      if (!this.mounted || revision !== this.revision) return;
      this.mode = this.confirmed;
      this.error = error.message === 'BOOKSHELF_RESTORE_PENDING' ?
        '请先继续未完成的恢复' : '显示方式保存失败，点击重试';
    });
  }
}
