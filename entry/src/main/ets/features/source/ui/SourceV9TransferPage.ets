import type { ReaderNavigationPreferences } from '../../../app/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderOverlayChromeLease, ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { readerAppScrimmedStatusChrome } from '../../../app/ReaderOverlayChromeHelper';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { READER_FONT_NOTO_SANS_SC_UI_BOLD, READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../../../ui/foundation/ReaderFontFamilies';
import { readerActionIcon } from '../../../ui/foundation/ReaderActionIconResources';
import { APP_FLOATING_HEADER_BAR_HEIGHT } from '../../../ui/foundation/ReaderHeaderMetrics';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerReadableFontScale, readerScaledWidth } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { TOK_CONTENT_MAX_W_TABLET, TOK_SCREEN_INSET } from '../../../ui/foundation/ReaderTokens';
import { ReaderPasteButton } from '../../../ui/controls/ReaderPasteButton';
import { readerAppColor, type ReaderAppColorRole } from '../../../ui/foundation/ReaderAppColors';
import { readerSvgTint } from '../../../ui/foundation/ReaderSvgTint';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { type ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerFloatingBarBottomInset } from '../../../ui/layout/ReaderFloatingBarMetrics';
import { type ReaderFrameStyle } from '../../../ui/layout/ReaderFrameStyle';
import { ReaderPageGeometry, ReaderPageGeometryInput,
  resolveReaderPageGeometry } from '../../../ui/layout/ReaderPageGeometry';
import { applyReaderPageChromeFooter, applyReaderPageChromeHeader, resolveReaderPageChromeFrameStyle, type ReaderFooterMode } from '../../../ui/layout/ReaderPageChromeFrame';
import { ReaderPageScaffold } from '../../../ui/layout/ReaderPageScaffold';
import { readerPageAreaLength, READER_STANDARD_PAGE_CONTENT_GAP } from '../../../ui/layout/ReaderPageShell';
import { readerDialogCardTransition, readerDialogScrimTransition } from '../../../ui/surfaces/ReaderDialogSurface';
import { ReaderDialogViewport } from '../../../ui/surfaces/ReaderDialogViewport';
import { validateSourceV9GroupName } from '../presentation/SourceManagementV9';
import { SourceV9ReportSteps } from './SourceV9CheckDialog';
import { SourceV9AddAction, SourceV9SegmentedTrack, type SourceV9SegmentChoice } from './SourceV9Chrome';
import { ReaderClipboardDraftPaste, readerClipboardPasteMessage,
  type ReaderClipboardPasteProblem } from '../application/SourcePlatformBridge';
import { httpUrlHostname } from '../../../common/network/HttpUrlSanitizer';
import type { ManagedRuleSubscription, RuleSubscriptionDraft, RuleSubscriptionType } from '../../../common/RulesManagementContracts';
import type { SourceCheckOutcome, SourceGroupRecord, SourceImportGroupTarget } from '../../../common/SourceContracts';
import { EMPTY_SOURCE_V9_TRANSFER, SourceV9TransferOwner, type SourceV9CheckOptions, type SourceV9SubscriptionReview,
  type SourceV9ConfirmedImport, type SourceV9TransferItemResult,
  type SourceV9TransferSnapshot } from '../application/SourceV9TransferOwner';
import { sourceV9ChangesToApply, sourceV9SelectedImportRows, type SourceV9Change,
  type SourceV9Depth, type SourceV9GroupStrategy, type SourceV9ImportedReport, type SourceV9ImportOrigin,
  type SourceV9ImportRow, type SourceV9Mode, type SourceV9TransferPane } from '../application/SourceV9TransferState';
import {
  formatTransferSubscriptionUpdate,
  ImportReviewRows,
  shouldUseTwoColTransferCheckSettings,
  SourceV9TransferActionButton,
  SourceV9TransferField,
  transferCheckContentWidth,
  transferFooterButtonHeight,
  TransferLazyDataSource,
  transferModalBodyHeight,
  transferVisiblePaneHeight,
  type TransferDialog,
  type TransferFlatReviewEntry,
  type TransferGroupOption,
  type TransferPasteField,
  type TransferSubscriptionEntry,
} from './SourceV9TransferModels';
import {
  buildTransferFlatReviewEntries,
  SourceV9CheckPanelCard,
  SourceV9ImportFooterBar,
  SourceV9ImportGroupPanel,
  SourceV9ImportOriginBody,
  SourceV9ImportResultPanel,
  SourceV9ImportRowView,
  SourceV9ImportSelectionBar,
  SourceV9ImportStaticSummary,
  SourceV9SubscriptionsBody,
} from './SourceV9TransferPanels';
import {
  SourceV9ReportDialogModal,
  SourceV9SubscriptionDialogModal,
  SourceV9SubscriptionReviewModal,
  SourceV9TransferModalScrim,
  SourceV9TransferPendingRecovery,
} from './SourceV9TransferModals';

const TRANSFER_FOOTER_TOP = 8;
const TRANSFER_BODY_TAIL = 12;
const TRANSFER_MAX_WIDTH = TOK_CONTENT_MAX_W_TABLET;
const TRANSFER_HEADER_ACTION_WIDTH = 80;
const IMPORT_STEP_LABELS: string[] = ['选择来源', '校验与检测', '完成'];
const IMPORT_ORIGINS: SourceV9SegmentChoice[] = [
  { id: 'file', label: '本地文件' }, { id: 'url', label: '在线链接' }, { id: 'paste', label: '粘贴 JSON' },
];
const CHECK_MODES: SourceV9SegmentChoice[] = [{ id: 'search', label: '搜索' }, { id: 'explore', label: '发现' }];
const IMPORT_DEPTHS: SourceV9SegmentChoice[] = [
  { id: 'L2', label: 'L2 快速' }, { id: 'L4', label: 'L4 目录' }, { id: 'L5', label: 'L5 正文' },
];
const SUBSCRIPTION_DEPTHS: SourceV9SegmentChoice[] = [{ id: 'L2', label: 'L2 快速' }, { id: 'L5', label: 'L5 正文' }];
const KEYWORDS: string[] = ['我的', '斗破', '海贼'];
let sourceV9TransferChromeSeq: number = 0;

@Component
export struct SourceV9TransferPage {
  @StorageProp('readerNavigationAppearancePreferences')
  private appearancePreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @StorageLink('readerAppScheme') @Watch('syncOverlayChrome') private scheme: string = 'day';
  @StorageLink('readerSystemScheme') private systemScheme: string = 'day';
  @StorageLink('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageLink('readerAppForeground') @Watch('retireClipboardPaste') private foreground: boolean = true;
  @StorageLink('readerWindowMetricsRevision') @Watch('refreshLayout') private windowRevision: number = 0;
  @Prop @Watch('changePane') pane: SourceV9TransferPane = 'import';
  @Prop initialUrl: string = '';
  @Prop initialJson: string = '';
  @Prop @Watch('refreshLayout') embeddedWide: boolean = false;
  @Prop @Watch('refreshLayout') headerTopSafeInset: number = 0;
  @Prop modalHost: ReaderRectVp | undefined = undefined;
  owner: ReaderRuntimeOwner | undefined = undefined;
  onBack: () => void = (): void => {};
  onReadBack: (reports: SourceV9ImportedReport[], imported?: SourceV9ConfirmedImport) => void =
    (_reports: SourceV9ImportedReport[], _imported?: SourceV9ConfirmedImport): void => {};
  onTemporaryBackBridge?: (handler: (() => boolean) | undefined) => void;
  isInputAllowed?: () => boolean;
  @State @Watch('syncOverlayChrome') private state: SourceV9TransferSnapshot = EMPTY_SOURCE_V9_TRANSFER;
  @State private origin: SourceV9ImportOrigin = 'file';
  @State private url: string = '';
  @State private paste: string = '';
  @State private saveAsSubscription: boolean = false;
  @State private subscriptionName: string = '';
  @State private checkEnabled: boolean = true;
  @State private detailExpanded: boolean = false;
  @State private checkMode: SourceV9Mode = 'search';
  @State private checkDepth: SourceV9Depth = 'L2';
  @State private checkKeyword: string = '';
  @State private strategy: SourceV9GroupStrategy = 'preserve';
  @State private groupId: string = '';
  @State private createGroup: boolean = false;
  @State private groupName: string = '';
  @State private createGroupNameDirty: boolean = false;
  @State @Watch('syncOverlayChrome') private dialog: TransferDialog = 'none';
  @State private edited: ManagedRuleSubscription | undefined = undefined;
  @State private formName: string = '';
  @State private formUrl: string = '';
  @State private formType: RuleSubscriptionType = 0;
  @State private formEnabled: boolean = true;
  @State @Watch('syncOverlayChrome') private visibleReport: SourceCheckOutcome | undefined = undefined;
  @State private reportName: string = '';
  @State private geometry: ReaderPageGeometry = new ReaderPageGeometry();
  @State private paneWidth: number = 0;
  @State private paneHeight: number = 0;
  @State private paneX: number = 0;
  @State private paneY: number = 0;
  @State private headerScrolled: boolean = false;
  @State private measuredFooterHeight: number = -1;
  private headerHeight: number = APP_FLOATING_HEADER_BAR_HEIGHT;
  private readonly importScroller: Scroller = new Scroller();
  private readonly subscriptionsScroller: Scroller = new Scroller();
  private flow: SourceV9TransferOwner | undefined = undefined;
  private mounted: boolean = false;
  private readonly importRows = new ImportReviewRows();
  private readonly importDetailRows: TransferLazyDataSource<SourceV9TransferItemResult> =
    new TransferLazyDataSource<SourceV9TransferItemResult>((detail: SourceV9TransferItemResult): string =>
      `${detail.index}:${detail.outcome}:${detail.preflightReport?.traceId ?? ''}`);
  private readonly flattenedReviewRows: TransferLazyDataSource<TransferFlatReviewEntry> =
    new TransferLazyDataSource<TransferFlatReviewEntry>((entry: TransferFlatReviewEntry): string => entry.key);
  private knownSourceIds = new Set<string>();
  private readonly draftPaste: ReaderClipboardDraftPaste = new ReaderClipboardDraftPaste();
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  private readonly chromeClaimToken: string = `source-v9-transfer:${++sourceV9TransferChromeSeq}`;

  aboutToAppear(): void {
    this.mounted = true;
    this.refreshLayout();
    this.url = this.initialUrl ?? '';
    this.paste = this.initialJson ?? '';
    this.origin = this.url.length > 0 ? 'url' : this.paste.length > 0 ? 'paste' : 'file';
    if (this.owner !== undefined) {
      this.flow = new SourceV9TransferOwner(this.owner,
        (state: SourceV9TransferSnapshot): void => this.acceptState(state),
        (): boolean => this.inputCurrent(),
        (reports: SourceV9ImportedReport[], imported?: SourceV9ConfirmedImport): void => {
          if (this.mounted) this.onReadBack(reports, imported);
        });
      if (this.pane === 'subscriptions') void this.flow.loadSubscriptions();
    }
    this.syncOverlayChrome();
    this.onTemporaryBackBridge?.((): boolean => this.consumeBack());
  }

  private chromeClaimLease: ReaderOverlayChromeLease | undefined = undefined;

  aboutToDisappear(): void {
    this.mounted = false;
    this.releaseOverlayLease();
    this.retireClipboardPaste();
    this.transientFeedback.reset();
    this.flow?.retire();
    this.flow = undefined;
    this.onTemporaryBackBridge?.(undefined);
  }

  private releaseOverlayLease(): void {
    const lease = this.chromeClaimLease;
    this.chromeClaimLease = undefined;
    lease?.release();
  }

  private syncOverlayChrome(): void {
    if (this.mounted && (this.showsReview() || this.dialog !== 'none' || this.visibleReport !== undefined)) {
      const nextLease = ReaderWindowCoordinator.acquireAppOverlayChrome(this.chromeClaimToken,
        readerAppScrimmedStatusChrome(this.scheme, this.color('app.scrim.warmModal')), {
          owner: 'source-v9-transfer',
          mountId: this.chromeClaimToken,
          accepts: (): boolean => this.mounted && (this.showsReview() || this.dialog !== 'none' || this.visibleReport !== undefined),
        });
      const previousLease = this.chromeClaimLease;
      this.chromeClaimLease = nextLease;
      previousLease?.release();
    } else {
      this.releaseOverlayLease();
    }
  }

  private acceptState(next: SourceV9TransferSnapshot): void {
    if (!this.mounted) return;
    const previous = this.state;
    const oldKnown = this.knownSourceIds;
    if (next.knownSourceIds !== previous.knownSourceIds) this.knownSourceIds = new Set<string>(next.knownSourceIds);
    this.state = next;
    this.importRows.replace(next.rows, oldKnown, this.knownSourceIds);
    this.importDetailRows.replace(next.importResult?.details ?? []);
    this.flattenedReviewRows.replace(buildTransferFlatReviewEntries(next.reviews));
    if (next.busy || next.writePending || previous.importStep !== next.importStep) this.retireClipboardPaste();
    if (next.busy || next.writePending || !this.inputCurrent()) return;
    const finishing = previous.busy;
    const reportableError = this.dialog === 'none' && next.reviews.length === 0 &&
      (this.pane === 'subscriptions' ? next.subscriptions.length > 0 : next.importStep > 1);
    if (finishing && (next.status.length > 0 || (reportableError && next.error.length > 0))) {
      const message = next.status && next.error ? next.status + '。' + next.error : next.error || next.status;
      this.transientFeedback.show((): UIContext => this.getUIContext(), { message,
        tone: next.error ? 'error' : 'success' }, (): boolean => this.inputCurrent());
    }
  }

  private inputCurrent(): boolean { return this.mounted && (this.isInputAllowed?.() ?? true); }

  private businessEditable(): boolean {
    return !this.state.busy && !this.state.runningCheck && !this.state.writePending;
  }

  private editable(): boolean {
    return this.inputCurrent() && this.businessEditable();
  }

  private changePane(): void {
    this.retireClipboardPaste();
    this.headerScrolled = false;
    this.refreshLayout();
  }

  private retireClipboardPaste(): void { this.draftPaste.retire(); }

  private canPasteDraftBusiness(field: TransferPasteField): boolean {
    if (!this.businessEditable() || this.visibleReport !== undefined) return false;
    if (field === 'subscriptionUrl') return this.pane === 'subscriptions' && this.dialog === 'form';
    return this.pane === 'import' && this.dialog === 'none' && this.state.importStep === 1 && this.origin === field;
  }

  private canPasteDraft(field: TransferPasteField): boolean {
    return this.foreground && this.inputCurrent() && this.canPasteDraftBusiness(field);
  }

  private setPasteDraft(field: TransferPasteField, text: string): void {
    if (!this.canPasteDraft(field)) return;
    switch (field) {
      case 'url':
        if (text === this.url) return;
        this.url = text;
        break;
      case 'paste':
        if (text === this.paste) return;
        this.paste = text;
        break;
      case 'subscriptionUrl':
        if (text === this.formUrl) return;
        this.formUrl = text;
        break;
    }
    this.retireClipboardPaste();
  }

  private onPasteDraft(field: TransferPasteField, result: PasteButtonOnClickResult): void {
    const isCurrent = (): boolean => this.canPasteDraft(field);
    void this.draftPaste.paste(result === PasteButtonOnClickResult.SUCCESS, isCurrent,
      (text: string): void => this.setPasteDraft(field, text), (problem: ReaderClipboardPasteProblem): void => {
        this.transientFeedback.show((): UIContext => this.getUIContext(),
          { message: readerClipboardPasteMessage(problem), tone: 'error' }, isCurrent);
      });
  }

  private canDismissDialog(): boolean {
    return this.inputCurrent() && !this.state.busy && this.dialog !== 'none';
  }

  private consumeBack(): boolean {
    if (!this.mounted) return false;
    if (this.visibleReport !== undefined) {
      this.visibleReport = undefined;
      return true;
    }
    if (this.state.busy) return true;
    if (this.canDismissDialog()) {
      this.retireClipboardPaste();
      this.dialog = 'none';
      return true;
    }
    if (this.showsReview()) {
      this.flow?.closeReviews();
      return true;
    }
    return this.pane === 'import' && (this.flow?.backToImportSource() ?? false);
  }

  private back(): void {
    if (this.inputCurrent() && !this.consumeBack()) this.onBack();
  }

  private resetImport(): void {
    if (!this.editable()) return;
    this.retireClipboardPaste();
    this.flow?.resetImport();
    this.origin = 'file';
    this.url = '';
    this.paste = '';
    this.saveAsSubscription = false;
    this.subscriptionName = '';
    this.checkEnabled = true;
    this.detailExpanded = false;
    this.resetCheckSettings();
    this.strategy = 'preserve';
    this.groupId = '';
    this.groupName = '';
    this.createGroup = false;
    this.createGroupNameDirty = false;
  }

  private resetCheckSettings(): void {
    this.checkMode = 'search';
    this.checkDepth = 'L2';
    this.checkKeyword = '';
  }

  private selectedImportCount(): number { return sourceV9SelectedImportRows(this.state.rows).length; }

  private supportedImportCount(): number {
    return this.state.rows.filter((row: SourceV9ImportRow): boolean => row.candidate?.supported === true).length;
  }

  private unsupportedImportCount(): number {
    return this.state.rows.filter((row: SourceV9ImportRow): boolean => row.candidate?.supported === false).length;
  }

  private canParseVisual(): boolean {
    return this.businessEditable() && (this.origin === 'file' ? this.state.fileName.length > 0 :
      this.origin === 'url' ? this.url.trim().length > 0 : this.paste.trim().length > 0);
  }

  private canParse(): boolean {
    return this.editable() && this.canParseVisual();
  }

  private newGroupNameError(): string {
    return validateSourceV9GroupName(this.groupName, this.state.groups.map((group: SourceGroupRecord): string => group.name));
  }

  private targetReady(): boolean {
    return this.strategy === 'preserve' || (this.createGroup ? this.newGroupNameError() === '' :
      this.state.groups.some((group: SourceGroupRecord): boolean => group.groupId === this.groupId));
  }

  private importSelected(): void {
    if (!this.editable() || !this.targetReady()) return;
    let target: SourceImportGroupTarget | undefined = undefined;
    if (this.strategy !== 'preserve') {
      target = this.createGroup ? { groupName: this.groupName.trim() } : { groupId: this.groupId };
    }
    void this.flow?.importSelected({ strategy: this.strategy, target, subscriptionName: this.subscriptionName,
      subscriptionUrl: this.origin === 'url' && this.saveAsSubscription ? this.url.trim() : undefined });
  }

  private checkOptions(): SourceV9CheckOptions {
    return { mode: this.checkMode, depth: this.checkDepth, keyword: this.checkKeyword };
  }

  private startCheck(subscription: boolean): void {
    if (this.state.runningCheck) {
      this.flow?.stopChecks();
    } else if (this.editable() && this.state.checkSupported) {
      if (subscription) void this.flow?.checkReviews(this.checkOptions());
      else void this.flow?.checkImport(this.checkOptions());
    }
  }

  private checkSubscriptions(ids: number[]): void {
    if (!this.editable() || ids.length === 0) return;
    this.resetCheckSettings();
    void this.flow?.previewSubscriptions(ids);
  }

  private activeSubscriptions(): number[] {
    return this.state.subscriptions.filter((sub: ManagedRuleSubscription): boolean => sub.autoUpdate)
      .map((sub: ManagedRuleSubscription): number => sub.id);
  }

  private applyCount(): number {
    let count = 0;
    for (const review of this.state.reviews) {
      if (review.requiresFreshPreview !== true) count += sourceV9ChangesToApply(review.rows).length;
    }
    return count;
  }

  private showsReview(): boolean {
    // Keep the retained review rows while original-write recovery owns input.
    return this.state.reviews.length > 0 && !this.state.writePending;
  }

  private reviewHasSources(): boolean {
    return this.state.reviews.some((review: SourceV9SubscriptionReview): boolean =>
      review.rows.some((row: SourceV9Change): boolean => row.candidate !== undefined &&
        (row.kind === 'added' || row.kind === 'update' || row.kind === 'conflict')));
  }

  private openForm(subscription?: ManagedRuleSubscription): void {
    if (!this.editable()) return;
    this.retireClipboardPaste();
    this.edited = subscription;
    this.formName = subscription?.name ?? '';
    this.formUrl = subscription?.url ?? '';
    this.formType = subscription?.type ?? 0;
    this.formEnabled = subscription?.autoUpdate ?? true;
    this.dialog = 'form';
  }

  private async confirmDialog(action: string): Promise<void> {
    if (action === 'cancel') {
      if (this.canDismissDialog()) {
        this.retireClipboardPaste();
        this.dialog = 'none';
      }
      return;
    }
    if (action !== 'confirm' || !this.editable() || this.dialog === 'none') return;
    this.retireClipboardPaste();
    if (this.dialog === 'form') {
      const draft: RuleSubscriptionDraft = { id: this.edited?.id, name: this.formName, url: this.formUrl,
        type: this.formType, autoUpdate: this.formEnabled, customOrder: this.edited?.customOrder ?? 0,
        update: this.edited?.update };
      await this.flow?.saveSubscription(draft);
    } else if (this.edited !== undefined) {
      await this.flow?.deleteSubscription(this.edited.id);
    }
    if (this.mounted && (!this.state.error || this.state.writePending)) this.dialog = 'none';
  }

  private showReport(name: string, report: SourceCheckOutcome | undefined): void {
    if (!this.inputCurrent() || report === undefined) return;
    this.reportName = name;
    this.visibleReport = report;
  }

  private openImportRowReport(row: SourceV9ImportRow, isHistory: boolean): void {
    const name = row.candidate?.name ?? '';
    const report = isHistory ? row.previousReport?.report : row.report;
    this.showReport(isHistory ? name + ' · 历史报告' : name, report);
  }

  private openReviewRowReport(row: SourceV9Change, isHistory: boolean): void {
    const report = isHistory ? row.previousReport?.report : row.report;
    this.showReport(isHistory ? row.name + ' · 历史报告' : row.name, report);
  }

  private openPreflightReport(detail: SourceV9TransferItemResult): void {
    this.showReport(detail.name, detail.preflightReport);
  }

  private groupOptions(): TransferGroupOption[] {
    return this.state.groups.map((group: SourceGroupRecord): TransferGroupOption => ({
      groupId: group.groupId,
      name: group.name,
    }));
  }

  private buildSubscriptionSubtitle(sub: ManagedRuleSubscription): string {
    return (httpUrlHostname(sub.url) ?? '订阅链接不可用') + ' · ' + formatTransferSubscriptionUpdate(sub.update);
  }

  private subscriptionEntries(): TransferSubscriptionEntry[] {
    return this.state.subscriptions.map((sub: ManagedRuleSubscription): TransferSubscriptionEntry => ({
      id: sub.id,
      name: sub.name,
      isSourceType: sub.type === 0,
      subtitle: this.buildSubscriptionSubtitle(sub),
      autoUpdate: sub.autoUpdate,
      key: [sub.id, sub.name, sub.url, sub.type, sub.update, sub.autoUpdate].join(':'),
    }));
  }

  private findSubscription(id: number): ManagedRuleSubscription | undefined {
    return this.state.subscriptions.find((sub: ManagedRuleSubscription): boolean => sub.id === id);
  }

  private color(role: ReaderAppColorRole): string { return readerAppColor(role, this.scheme); }

  private primary(): string { return this.color('app.sourceUi.primary'); }

  private fontScale(): number {
    return readerReadableFontScale(this.windowRevision < 0 ? 1 : readerWindowMetrics().systemFontScale);
  }

  private stepTransition(): TransitionEffect {
    const effect = this.reduceMotion ? TransitionEffect.OPACITY :
      TransitionEffect.OPACITY.combine(TransitionEffect.translate({ y: 6 }));
    return effect.animation(readerMotionAnimateParam('app.navigation.tab', this.reduceMotion));
  }

  private resolvedHeaderTopSafeInset(): number {
    if (this.embeddedWide) return 0;
    return Number.isFinite(this.headerTopSafeInset) && this.headerTopSafeInset > 0 ? this.headerTopSafeInset : 0;
  }

  private updateTransferScroll(active: boolean, scroller: Scroller): void {
    if (!this.mounted || !active) return;
    let offset = 0;
    try {
      offset = scroller.currentOffset()?.yOffset ?? 0;
    } catch (_unbound) { /* Scroller may be unbound before layout; offset stays 0. */ }
    const scrolled = offset > 4;
    if (this.headerScrolled !== scrolled) this.headerScrolled = scrolled;
  }

  private refreshLayout(): void {
    if (!this.mounted) return;
    const metrics = readerWindowMetrics();
    const input = new ReaderPageGeometryInput(metrics);
    input.originX = this.embeddedWide ? this.paneX : undefined;
    input.viewportWidth = this.paneWidth;
    input.viewportHeight = this.paneHeight;
    input.headerHeight = this.headerHeight;
    applyReaderPageChromeHeader(input, {
      floatingHeader: true,
      navigationPreferences: this.appearancePreferences,
      topSafeInset: this.resolvedHeaderTopSafeInset(),
      measuredHeaderHeight: this.headerHeight,
    });
    input.contentGap = READER_STANDARD_PAGE_CONTENT_GAP;
    input.contentMaxWidth = TRANSFER_MAX_WIDTH;
    input.contentHorizontalPadding = TOK_SCREEN_INSET;
    input.contentHorizontalSafeArea = 'interactive';
    input.footerBottom = readerFloatingBarBottomInset(metrics, TRANSFER_BODY_TAIL);
    if (this.paneHeight > 0) {
      const visibleH = transferVisiblePaneHeight(metrics, this.paneWidth, this.paneHeight, this.paneX, this.paneY);
      input.footerBottom = Math.max(input.footerBottom, this.paneHeight - visibleH);
    }
    const fallbackFooter = transferFooterButtonHeight() + TRANSFER_FOOTER_TOP + 1;
    const footerHeight = this.pane === 'import' ?
      (this.measuredFooterHeight > 0 ? this.measuredFooterHeight : fallbackFooter) : 0;
    applyReaderPageChromeFooter(input, this.footerMode(), footerHeight, 0);
    this.geometry = resolveReaderPageGeometry(input);
  }

  private footerMode(): ReaderFooterMode {
    return this.pane === 'import' ? 'solid' : 'floating';
  }

  private frameStyle(): ReaderFrameStyle {
    const background = this.color('TOK_PAPER');
    return resolveReaderPageChromeFrameStyle({
      appThemeScheme: this.scheme,
      navigationPreferences: this.appearancePreferences,
      backgroundColor: background,
      floatingHeader: true,
      embeddedWide: this.embeddedWide,
      scrolled: this.headerScrolled,
      topSafeInset: this.resolvedHeaderTopSafeInset(),
      footerBackground: background,
      footerMode: this.footerMode(),
    });
  }

  private recordPaneArea(area: Area): void {
    const width = readerPageAreaLength(area.width);
    const height = readerPageAreaLength(area.height);
    const x = readerPageAreaLength(area.globalPosition.x);
    const y = readerPageAreaLength(area.globalPosition.y);
    if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0 ||
      !Number.isFinite(x) || !Number.isFinite(y) ||
      (width === this.paneWidth && height === this.paneHeight && x === this.paneX && y === this.paneY)) return;
    this.paneX = x;
    this.paneY = y;
    this.paneWidth = width;
    this.paneHeight = height;
    this.refreshLayout();
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
      Column() {
        ReaderPageScaffold({ frameStyle: this.frameStyle(), geometry: this.geometry,
          header: (): void => { this.header(); },
          content: (): void => { this.body(); },
          footer: (): void => { if (this.pane === 'import') this.importFooter(); },
          onHeaderHeightChange: (height: number): void => {
            if (height <= 0 || height === this.headerHeight) return;
            this.headerHeight = height;
            this.refreshLayout();
          },
          onFooterHeightChange: (height: number): void => {
            if (this.mounted && height > 0 && Math.abs(height - this.measuredFooterHeight) > 0.5) {
              this.measuredFooterHeight = height;
              this.refreshLayout();
            }
          },
        });
      }.width('100%').height('100%')
        .accessibilityLevel(this.dialog !== 'none' || this.showsReview() || this.visibleReport !== undefined ?
          'no-hide-descendants' : 'auto');
      this.pendingRecovery();
      if (this.showsReview()) this.modalFrame('review');
      if (this.dialog !== 'none') this.modalFrame('edit');
      if (this.visibleReport !== undefined) this.modalFrame('report');
    }.id(this.pane === 'import' ? 'reader-source-v9-import' : 'reader-source-v9-subscriptions')
      .width('100%').height('100%').clip(true)
      .onAreaChange((_old: Area, next: Area): void => this.recordPaneArea(next));
  }

  @Builder
  private header() {
    if (this.pane === 'subscriptions') {
      PageBackBar({ floating: true, centered: true, elevation: 'floating', title: '书源订阅',
        paneOriginX: this.embeddedWide ? this.paneX : -1, paneWidthVp: this.embeddedWide ? this.paneWidth : -1,
        trailingWidthVp: readerScaledWidth(TRANSFER_HEADER_ACTION_WIDTH, this.fontScale(), 120), balancedCenteredSlots: true,
        backFocusId: 'reader-source-v9-transfer-back', onBack: (): void => this.back(),
        trailing: (): void => { this.subscriptionsCreateAction(); },
      });
    } else {
      PageBackBar({ floating: true, centered: true, elevation: 'floating', title: '导入书源',
        paneOriginX: this.embeddedWide ? this.paneX : -1, paneWidthVp: this.embeddedWide ? this.paneWidth : -1,
        backFocusId: 'reader-source-v9-transfer-back', onBack: (): void => this.back() });
    }
  }

  @Builder
  private subscriptionsCreateAction() {
    SourceV9AddAction({ label: '新建', actionEnabled: this.businessEditable(),
      controlId: 'reader-source-v9-subscription-create', onTap: (): void => { if (this.editable()) this.openForm(); } });
  }

  @Builder
  private body() {
    Column() {
      if (this.pane === 'import') this.importPage();
      else this.subscriptionsPage();
    }.width('100%').height('100%').padding({ left: this.geometry.content.frame.left,
      right: this.geometry.content.frame.right });
  }

  @Builder
  private segments(choices: SourceV9SegmentChoice[], active: string, emit: (id: string) => void,
    accessibilityLabel: string, idPrefix: string, availableWidth: number = 0) {
    SourceV9SegmentedTrack({ choices: choices, selected: active, idPrefix, accessibilityLabel,
      actionEnabled: this.businessEditable(), availableWidth, onSelect: (id: string): void => { if (this.editable()) emit(id); } });
  }

  @Builder
  private pendingRecovery() {
    if (this.state.writePending && this.dialog === 'none' && this.visibleReport === undefined) {
      SourceV9TransferPendingRecovery({
        message: this.state.error || this.state.status || '原操作需要核对',
        generation: this.state.pendingGeneration,
        canContinueOriginal: this.state.canContinueOriginal,
        busy: this.state.busy,
        maxHeightVp: Math.min(
          transferModalBodyHeight(transferVisiblePaneHeight(
            readerWindowMetrics(), this.paneWidth, this.paneHeight, this.paneX, this.paneY,
          )),
          Math.max(0, this.geometry.footer.top - this.geometry.content.startInset),
        ),
        frameLeft: this.geometry.content.frame.left,
        frameRight: this.geometry.content.frame.right,
        startInset: this.geometry.content.startInset,
        onReconcile: (generation: number): void => { if (this.inputCurrent()) void this.flow?.recoverPending(generation, false); },
        onSecondaryAction: (generation: number): void => { if (this.inputCurrent()) void this.flow?.recoverPending(generation, true); },
      });
    }
  }

  @Builder
  private importPage() {
    List({ space: 10, scroller: this.importScroller }) {
      ListItem() {
        this.importStepper();
      }
      ListItem() {
        Column({ space: 10 }) {
          if (!this.state.writePending && this.state.error.length > 0 && this.state.importStep < 3) {
            ReaderPageState({ variant: 'inline', padded: false, message: this.state.error });
          }
          if (this.state.busy) {
            ReaderPageState({ variant: 'inline', loading: true, padded: false,
              message: this.state.importStep === 1 ? '正在读取书源' : '正在确认导入' });
          }
          ForEach([this.state.importStep], (step: number): void => {
            Column({ space: 10 }) {
              if (step === 1) this.importSource();
              else if (step === 2) this.importReview();
              else {
                SourceV9ImportResultPanel({
                  scheme: this.scheme,
                  fontScale: this.fontScale(),
                  reduceMotion: this.reduceMotion,
                  importResult: this.state.importResult,
                  detailExpanded: this.detailExpanded,
                  pressActive: this.inputCurrent(),
                  importDetailRows: this.importDetailRows,
                  onToggleExpanded: (): void => {
                    if (!this.inputCurrent()) return;
                    try {
                      this.getUIContext().animateTo(readerMotionAnimateParam('app.control.press', this.reduceMotion), (): void => {
                        this.detailExpanded = !this.detailExpanded;
                      });
                    } catch (_) {
                      this.detailExpanded = !this.detailExpanded;
                    }
                  },
                  onOpenPreflightReport: (detail: SourceV9TransferItemResult): void => this.openPreflightReport(detail),
                });
              }
            }.width('100%').alignItems(HorizontalAlign.Start).transition(this.stepTransition());
          }, (step: number): string => String(step));
        }.width('100%').alignItems(HorizontalAlign.Start);
      }
      if (this.state.importStep === 2) {
        ListItemGroup() {
          LazyForEach(this.importRows, (row: SourceV9ImportRow, index: number): void => {
            ListItem() {
              SourceV9ImportRowView({
                scheme: this.scheme,
                fontScale: this.fontScale(),
                row,
                index,
                isKnown: this.isKnownImportRow(row),
                businessEditable: this.businessEditable(),
                interactive: this.editable(),
                pressActive: this.inputCurrent(),
                onChoose: (rowIndex: number, checked: boolean): void => { this.flow?.chooseImportRow(rowIndex, checked); },
                onOpenReport: (target: SourceV9ImportRow, isHistory: boolean): void => this.openImportRowReport(target, isHistory),
              });
            }.width('100%');
          }, (row: SourceV9ImportRow): string => this.importRowKey(row));
        }.width('100%').backgroundColor(this.color('TOK_CARD_BG')).borderRadius(14)
          .border({ width: 1, color: this.color('TOK_LINE') }).clip(true);
      }
    }.width('100%').layoutWeight(1).scrollBar(BarState.Off).cachedCount(4)
      .contentStartOffset(this.geometry.content.startInset)
      .contentEndOffset(this.geometry.content.endInset + 18)
      .onDidScroll((_dx: number, _dy: number): void => this.updateTransferScroll(this.pane === 'import', this.importScroller));
  }

  @Builder
  private importStepper() {
    Row({ space: 6 }) {
      ForEach(IMPORT_STEP_LABELS, (label: string, index: number): void => {
        Row({ space: 6 }) {
          Stack({ alignContent: Alignment.Center }) {
            if (this.state.importStep > index + 1) {
              Image(readerActionIcon('check', this.scheme)).width(11).height(11)
                .attributeModifier(readerSvgTint(this.color('app.sourceUi.onPrimary'))).accessibilityLevel('no');
            } else {
              Text(String(index + 1)).fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD).fontSize(11).maxFontScale(1.2)
                .fontColor(this.state.importStep === index + 1 ? this.color('app.sourceUi.onPrimary') : this.color('TOK_MUTED'));
            }
          }.width(20).height(20).borderRadius(10).flexShrink(0)
            .backgroundColor(this.state.importStep >= index + 1 ? this.primary() : this.color('app.sourceUi.field'));
          Text(label).fontSize(11.5).fontColor(this.color(this.state.importStep === index + 1 ? 'TOK_INK' : 'TOK_MUTED'))
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          if (index < 2) {
            Blank().layoutWeight(1).height(1)
              .color(this.state.importStep > index + 1 ? this.primary() : this.color('TOK_LINE_STRONG'));
          }
        }.layoutWeight(index < 2 ? 1 : undefined)
          .accessibilityText(label).accessibilitySelected(this.state.importStep === index + 1);
      }, (label: string): string => label);
    }.width('100%').padding({ top: 4, bottom: 12 });
  }

  @Builder
  private pasteDraftButton(field: TransferPasteField) {
    ReaderPasteButton({
      scheme: this.scheme,
      actionEnabled: this.canPasteDraftBusiness(field),
      onPaste: (result: PasteButtonOnClickResult): void => this.onPasteDraft(field, result),
    });
  }

  @Builder
  private urlPasteButton() {
    this.pasteDraftButton('url');
  }

  @Builder
  private jsonPasteButton() {
    this.pasteDraftButton('paste');
  }

  @Builder
  private importSource() {
    SourceV9SegmentedTrack({ choices: IMPORT_ORIGINS, selected: this.origin,
      idPrefix: 'reader-source-v9-import-origin', accessibilityLabel: '导入来源', actionEnabled: this.businessEditable(),
      onSelect: (id: string): void => {
        if (!this.editable() || id === this.origin) return;
        this.retireClipboardPaste();
        this.origin = id as SourceV9ImportOrigin;
      },
    });
    SourceV9ImportOriginBody({
      scheme: this.scheme,
      fontScale: this.fontScale(),
      origin: this.origin,
      fileName: this.state.fileName,
      urlValue: this.url,
      pasteValue: this.paste,
      saveAsSubscription: this.saveAsSubscription,
      subscriptionName: this.subscriptionName,
      businessEditable: this.businessEditable(),
      interactive: this.editable(),
      renderUrlPasteButton: (): void => { this.urlPasteButton(); },
      renderJsonPasteButton: (): void => { this.jsonPasteButton(); },
      onChooseFile: (): void => { void this.flow?.chooseFile(); },
      onUrlChange: (value: string): void => this.setPasteDraft('url', value),
      onToggleSaveSub: (next: boolean): void => { this.saveAsSubscription = next; },
      onSubscriptionNameChange: (value: string): void => { this.subscriptionName = value; },
      onPasteChange: (value: string): void => this.setPasteDraft('paste', value),
    });
  }

  @Builder
  private checkSettings(subscription: boolean) {
    if (!subscription && shouldUseTwoColTransferCheckSettings(
      this.geometry.content.frame.width, this.paneWidth, this.fontScale(), CHECK_MODES, IMPORT_DEPTHS,
    )) {
      Row({ space: 14 }) {
        Column() {
          this.segments(CHECK_MODES, this.checkMode, (id: string): void => { this.checkMode = id as SourceV9Mode; },
            '检测模式', 'reader-source-v9-import-mode',
            Math.max(0, transferCheckContentWidth(this.geometry.content.frame.width, this.paneWidth) - 14) * 0.4);
        }.layoutWeight(2);
        Column() {
          this.segments(IMPORT_DEPTHS, this.checkDepth,
            (id: string): void => { this.checkDepth = id as SourceV9Depth; }, '检测深度',
            'reader-source-v9-import-depth',
            Math.max(0, transferCheckContentWidth(this.geometry.content.frame.width, this.paneWidth) - 14) * 0.6);
        }.layoutWeight(3);
      }.width('100%').alignItems(VerticalAlign.Center);
    } else {
      if (!subscription) {
        this.segments(CHECK_MODES, this.checkMode, (id: string): void => { this.checkMode = id as SourceV9Mode; },
          '检测模式', 'reader-source-v9-import-mode');
      }
      this.segments(subscription ? SUBSCRIPTION_DEPTHS : IMPORT_DEPTHS, this.checkDepth,
        (id: string): void => { this.checkDepth = id as SourceV9Depth; }, '检测深度',
        subscription ? 'reader-source-v9-subscription-depth' : 'reader-source-v9-import-depth');
    }
    if (this.checkMode === 'search') {
      SourceV9TransferField({
        scheme: this.scheme,
        fontScale: this.fontScale(),
        title: '自定义测试词',
        value: this.checkKeyword,
        placeholder: '默认使用书源自带测试词或“我的”',
        editable: this.businessEditable(),
        onValueChange: (value: string): void => { if (this.editable()) this.checkKeyword = value; },
      });
      Row({ space: 6 }) {
        ForEach(KEYWORDS, (word: string): void => {
          SourceV9TransferActionButton({
            scheme: this.scheme,
            fontScale: this.fontScale(),
            label: word,
            tone: this.checkKeyword === word ? 'primary' : 'neutral',
            actionEnabled: this.businessEditable(),
            interactive: this.editable(),
            controlHeight: 32,
            onTap: (): void => {
              if (this.inputCurrent()) this.checkKeyword = this.checkKeyword === word ? '' : word;
            },
          });
        }, (word: string): string => word);
      }.width('100%');
    }
  }

  @Builder
  private importCheckSettings() {
    this.checkSettings(false);
  }

  @Builder
  private subscriptionCheckSettings() {
    this.checkSettings(true);
  }

  @Builder
  private checkPanel(subscription: boolean) {
    SourceV9CheckPanelCard({
      scheme: this.scheme,
      fontScale: this.fontScale(),
      subscription,
      checkSupported: this.state.checkSupported,
      checkEnabled: this.checkEnabled,
      runningCheck: this.state.runningCheck,
      totalChecks: this.state.totalChecks,
      completedChecks: this.state.completedChecks,
      activeChecks: this.state.activeChecks,
      checkingName: this.state.checkingName,
      checkingStage: this.state.checkingStage,
      checkFailures: this.state.checkFailures,
      unavailableChecks: this.state.unavailableChecks,
      statusText: this.state.status,
      checkIssue: this.state.checkIssue,
      selectedImportCount: this.selectedImportCount(),
      businessEditable: this.businessEditable(),
      interactive: this.editable(),
      renderSettings: (): void => {
        if (subscription) this.subscriptionCheckSettings();
        else this.importCheckSettings();
      },
      onToggleCheck: (next: boolean): void => {
        this.checkEnabled = next;
        if (!next) this.flow?.skipImportChecks();
      },
      onStartStop: (): void => this.startCheck(subscription),
      onChoosePassing: (): void => {
        if (subscription) this.flow?.choosePassingReviewRows();
        else this.flow?.chooseImportRows(true, true);
      },
    });
  }

  @Builder
  private importReview() {
    SourceV9ImportStaticSummary({
      scheme: this.scheme,
      totalCount: this.state.rows.length,
      supportedCount: this.supportedImportCount(),
      unsupportedCount: this.unsupportedImportCount(),
    });
    this.checkPanel(false);
    SourceV9ImportGroupPanel({
      scheme: this.scheme,
      fontScale: this.fontScale(),
      strategy: this.strategy,
      groups: this.groupOptions(),
      groupId: this.groupId,
      createGroup: this.createGroup,
      groupName: this.groupName,
      createGroupNameDirty: this.createGroupNameDirty,
      newGroupNameError: this.newGroupNameError(),
      businessEditable: this.businessEditable(),
      interactive: this.editable(),
      onSelectStrategy: (nextStrategy: SourceV9GroupStrategy): void => { this.strategy = nextStrategy; },
      onSelectGroup: (nextGroupId: string): void => {
        this.groupId = nextGroupId;
        this.createGroup = false;
        this.createGroupNameDirty = false;
      },
      onChooseNewGroup: (): void => {
        this.createGroup = true;
        this.groupId = '';
        this.createGroupNameDirty = false;
      },
      onGroupNameChange: (value: string): void => {
        this.groupName = value;
        this.createGroupNameDirty = true;
      },
    });
    SourceV9ImportSelectionBar({
      scheme: this.scheme,
      fontScale: this.fontScale(),
      selectedCount: this.selectedImportCount(),
      supportedCount: this.supportedImportCount(),
      businessEditable: this.businessEditable(),
      interactive: this.editable(),
      onSelectAll: (): void => { this.flow?.chooseImportRows(true); },
      onClearAll: (): void => { this.flow?.chooseImportRows(false); },
    });
  }

  private importRowKey(row: SourceV9ImportRow): string {
    return String(row.index) + ':' + String(row.selected) + ':' + String(this.isKnownImportRow(row)) + ':' +
      (row.report?.traceId ?? 'history:' + (row.previousReport?.report.traceId ?? ''));
  }

  private isKnownImportRow(row: SourceV9ImportRow): boolean {
    return row.candidate?.supported === true && this.knownSourceIds.has(row.candidate.sourceId);
  }

  @Builder
  private importFooter() {
    SourceV9ImportFooterBar({
      scheme: this.scheme,
      fontScale: this.fontScale(),
      importStep: this.state.importStep,
      busy: this.state.busy,
      businessEditable: this.businessEditable(),
      interactive: this.editable(),
      canParseVisual: this.canParseVisual(),
      canParseAction: this.canParse(),
      checkEnabled: this.checkEnabled,
      completedChecks: this.state.completedChecks,
      selectedImportCount: this.selectedImportCount(),
      targetReady: this.targetReady(),
      frameLeft: this.geometry.content.frame.left,
      frameRight: this.geometry.content.frame.right,
      buttonHeight: transferFooterButtonHeight(),
      onParse: (): void => {
        if (this.canParse()) {
          void this.flow?.parseImport({ origin: this.origin, url: this.url, paste: this.paste });
        }
      },
      onImportSelected: (): void => this.importSelected(),
      onReset: (): void => this.resetImport(),
      onBack: (): void => this.back(),
    });
  }

  @Builder
  private subscriptionsPage() {
    List({ space: 10, scroller: this.subscriptionsScroller }) {
      ListItem() {
        SourceV9SubscriptionsBody({
          scheme: this.scheme,
          fontScale: this.fontScale(),
          subscriptions: this.subscriptionEntries(),
          activeCount: this.activeSubscriptions().length,
          partialApply: this.state.partialSubscriptionApply,
          writePending: this.state.writePending,
          errorMessage: this.state.error,
          busy: this.state.busy,
          businessEditable: this.businessEditable(),
          interactive: this.editable(),
          onCheckAll: (): void => this.checkSubscriptions(this.activeSubscriptions()),
          onReload: (): void => { void this.flow?.loadSubscriptions(); },
          onToggle: (id: number, next: boolean): void => {
            const sub = this.findSubscription(id);
            if (sub === undefined) return;
            void this.flow?.saveSubscription({
              id: sub.id, name: sub.name, url: sub.url, type: sub.type,
              customOrder: sub.customOrder, update: sub.update, autoUpdate: next,
            });
          },
          onCheckOne: (id: number): void => this.checkSubscriptions([id]),
          onEditOne: (id: number): void => {
            const sub = this.findSubscription(id);
            if (sub !== undefined) this.openForm(sub);
          },
          onDeleteOne: (id: number): void => {
            const sub = this.findSubscription(id);
            if (sub === undefined) return;
            this.edited = sub;
            this.dialog = 'delete';
          },
        });
      }.width('100%');
    }.width('100%').layoutWeight(1).align(Alignment.Top).scrollBar(BarState.Off)
      .contentStartOffset(this.geometry.content.startInset)
      .contentEndOffset(this.geometry.content.endInset + 18)
      .onDidScroll((_dx: number, _dy: number): void =>
        this.updateTransferScroll(this.pane === 'subscriptions', this.subscriptionsScroller));
  }

  @Builder
  private subscriptionCheckPanel() {
    this.checkPanel(true);
  }

  @Builder
  private subscriptionPasteButton() {
    this.pasteDraftButton('subscriptionUrl');
  }

  @Builder
  private reportStepsSection() {
    SourceV9ReportSteps({ report: this.visibleReport?.report, currentFailure: this.visibleReport?.failureReason });
  }

  @Builder
  private modalFrame(layer: 'review' | 'edit' | 'report') {
    Stack({ alignContent: Alignment.TopStart }) {
      SourceV9TransferModalScrim({
        scheme: this.scheme,
        onDismiss: (): void => { if (this.inputCurrent()) this.consumeBack(); },
      });
      ReaderDialogViewport({ host: this.modalHost, content: (width: number, height: number): void => {
        if (layer === 'review') {
          SourceV9SubscriptionReviewModal({
            scheme: this.scheme,
            fontScale: this.fontScale(),
            containerWidthVp: width,
            bodyHeight: transferModalBodyHeight(height),
            busy: this.state.busy,
            businessEditable: this.businessEditable(),
            interactive: this.editable(),
            pressActive: this.inputCurrent(),
            errorMessage: this.state.error,
            checkIssue: this.state.checkIssue,
            totalChecks: this.state.totalChecks,
            checkSupported: this.state.checkSupported,
            applyCount: this.applyCount(),
            showCheckPanel: this.reviewHasSources(),
            reviewRows: this.flattenedReviewRows,
            renderCheckPanel: (): void => { this.subscriptionCheckPanel(); },
            onClose: (): void => { if (this.inputCurrent()) this.flow?.closeReviews(); },
            onApply: (): void => { if (this.editable()) void this.flow?.applyReviews(); },
            onSelectRow: (key: string, checked: boolean): void => { this.flow?.selectReviewRow(key, checked); },
            onResolveConflict: (key: string, overwrite: boolean): void => { this.flow?.resolveReviewConflict(key, overwrite); },
            onOpenReport: (row: SourceV9Change, isHistory: boolean): void => this.openReviewRowReport(row, isHistory),
          });
        } else if (layer === 'edit') {
          SourceV9SubscriptionDialogModal({
            scheme: this.scheme,
            fontScale: this.fontScale(),
            containerWidthVp: width,
            bodyHeight: transferModalBodyHeight(height),
            isDelete: this.dialog === 'delete',
            isEditing: this.edited !== undefined,
            busy: this.state.busy || this.dialog === 'none',
            businessEditable: this.businessEditable(),
            interactive: this.editable(),
            deletedName: this.edited?.name ?? '',
            deletedIsReplaceRule: this.edited?.type === 2,
            formName: this.formName,
            formUrl: this.formUrl,
            formTypeValue: String(this.formType),
            formEnabled: this.formEnabled,
            errorMessage: this.state.error,
            writePending: this.state.writePending,
            renderPasteButton: (): void => { this.subscriptionPasteButton(); },
            onAction: (action: string): void => { if (this.inputCurrent()) void this.confirmDialog(action); },
            onFormNameChange: (value: string): void => { this.formName = value; },
            onFormUrlChange: (value: string): void => this.setPasteDraft('subscriptionUrl', value),
            onFormTypeChange: (id: string): void => { this.formType = id === '0' ? 0 : 2; },
            onFormEnabledChange: (next: boolean): void => { this.formEnabled = next; },
          });
        } else {
          SourceV9ReportDialogModal({
            scheme: this.scheme,
            containerWidthVp: width,
            bodyHeight: transferModalBodyHeight(height),
            reportName: this.reportName,
            available: this.visibleReport?.available === true,
            durationMs: this.visibleReport?.durationMs ?? 0,
            failureReason: this.visibleReport?.failureReason ?? '',
            renderSteps: (): void => { this.reportStepsSection(); },
            onClose: (): void => { if (this.inputCurrent()) this.visibleReport = undefined; },
          });
        }
      } }).transition(readerDialogCardTransition(this.reduceMotion));
    }.width('100%').height('100%')
      .accessibilityLevel(layer !== 'report' && this.visibleReport !== undefined ? 'no-hide-descendants' : 'auto')
      .transition(readerDialogScrimTransition(this.reduceMotion));
  }
}
