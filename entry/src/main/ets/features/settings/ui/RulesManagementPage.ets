import { LengthMetrics } from '@kit.ArkUI';
import { diffKeyedList } from '../../../ui/foundation/ReaderKeyedListDiff';
import { notifyKeyedListDiff } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { type ReaderNavigationPreferences } from '../../../app/HarmonyCapabilityPolicy';
import { isReaderProductSurfaceEnabled } from '../../../app/ReaderProductScope';
import { readerAppScrimmedStatusChrome } from '../../../app/ReaderOverlayChromeHelper';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import { ReaderOverlayChromeLease, ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import type { ReaderButtonVariant, ReaderFormFieldSpecId } from '../../../ui/controls/ReaderControlSpecs';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroup';
import { ReaderSearchField } from '../../../ui/controls/ReaderSearchField';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { READER_FEEDBACK_BRIEF_MS, READER_FEEDBACK_EXTENDED_MS, ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { MESSAGE_BODY } from '../../../ui/foundation/ReaderMessageStyle';
import { TOK_BORDER_W, TOK_CONTENT_MAX_W_TABLET, TOK_SCREEN_INSET, TOK_SPACE_SM, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_APP_ROW_DETAIL,
  TYPE_APP_ROW_LABEL,
  TYPE_FORM_HINT,
  TYPE_RULES_MANAGEMENT_HEADING,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderEditingScrollBinding } from '../../../ui/layout/ReaderEditingScrollBinding';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import {
  DialogActionView,
  ReaderDialogSurface,
  readerDialogCardTransition,
  readerDialogScrimTransition,
} from '../../../ui/surfaces/ReaderDialogSurface';
import { ReaderDialogViewport } from '../../../ui/surfaces/ReaderDialogViewport';
import { defaultNavigationPreferences, ReaderModalScrimModifier } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import {
  isReplaceRuleDraftChanged,
  parseRulesIntegerDraft,
  type DictRuleDraft,
  type ManagedDictRule,
  type ManagedReplaceRule,
  type ManagedRuleSubscription,
  type ManagedTxtTocRule,
  type ReplaceRuleDraft,
  type RuleSourceChange,
  type RuleSubscriptionDraft,
  type TxtTocRuleDraft,
} from '../application/RulesManagementGateway';
import {
  EMPTY_RULES_MANAGEMENT_SNAPSHOT,
  type RulesManagementSnapshot,
  type RuleSubscriptionPreviewState,
} from '../application/RulesManagementOrchestrator';
import {
  buildToggleDictDraft,
  buildToggleReplaceDraft,
  buildToggleTxtTocDraft,
  describeSubscriptionChangeKind,
  filterDictRules,
  filterReplaceRules,
  filterRuleSubscriptions,
  filterTxtTocRules,
  formatSubscriptionUpdateTime,
  isDictRuleDraftChanged,
  isRuleSubscriptionDraftChanged,
  isTxtTocRuleDraftChanged,
  summarizeSubscriptionPreview,
  type RulesTabKind,
} from '../presentation/RulesManagementViewModel';

let nextRulesDraftOpening: number = 0;
let nextRulesOverlayChromeSeq: number = 0;

const SUBSCRIPTION_L0_CHOICES: ReaderOptionChoice[] = [
  { id: '0', label: '书源' },
  { id: '2', label: '替换规则' },
];

const SUBSCRIPTION_EXTENDED_CHOICES: ReaderOptionChoice[] = [
  { id: '0', label: '书源' },
  { id: '1', label: 'RSS' },
  { id: '2', label: '替换' },
];

class RulesListDataSource<T> implements IDataSource {
  private rows: T[] = [];
  private listeners: DataChangeListener[] = [];
  private readonly keyOf: (item: T) => string;

  constructor(keyOf: (item: T) => string) {
    this.keyOf = keyOf;
  }

  totalCount(): number { return this.rows.length; }

  getData(index: number): T { return this.rows[index]; }

  registerDataChangeListener(listener: DataChangeListener): void {
    if (!this.listeners.includes(listener)) this.listeners.push(listener);
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    this.listeners = this.listeners.filter((item: DataChangeListener): boolean => item !== listener);
  }

  replace(next: T[]): void {
    const previous = this.rows;
    if (previous === next) return;
    const oldKeys = previous.map((row: T): string => this.keyOf(row));
    const prevByKey = new Map<string, T>();
    for (const row of previous) prevByKey.set(this.keyOf(row), row);
    const nextKeys: string[] = [];
    const changedKeys = new Set<string>();
    for (const row of next) {
      const key = this.keyOf(row);
      nextKeys.push(key);
      const prev = prevByKey.get(key);
      if (prev !== undefined && prev !== row) changedKeys.add(key);
    }
    const ops = diffKeyedList(oldKeys, nextKeys, changedKeys);
    this.rows = next;
    notifyKeyedListDiff(this.listeners, ops);
  }
}

@Component
export struct RulesManagementPage {
  private readonly editingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  private readonly dialogEditingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  private readonly dialogScrollBinding: ReaderEditingScrollBinding = new ReaderEditingScrollBinding();
  private readonly pageScroller: Scroller = new Scroller();
  private readonly dialogScroller: Scroller = new Scroller();
  private readonly replaceDataSource = new RulesListDataSource<ManagedReplaceRule>(
    (rule: ManagedReplaceRule): string => `managed-replace-${rule.id}`);
  private readonly txtDataSource = new RulesListDataSource<ManagedTxtTocRule>(
    (rule: ManagedTxtTocRule): string => `managed-txt-${rule.id}`);
  private readonly dictDataSource = new RulesListDataSource<ManagedDictRule>(
    (rule: ManagedDictRule): string => `managed-dict-${rule.name}`);
  private readonly subscriptionDataSource = new RulesListDataSource<ManagedRuleSubscription>(
    (rule: ManagedRuleSubscription): string => `managed-sub-${rule.id}`);
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  private readonly nativeAlertOwner: ReaderNativeAlertOwner = new ReaderNativeAlertOwner();
  private readonly overlayChromeToken: string = `rules-management:${++nextRulesOverlayChromeSeq}`;
  private overlayChromeLease: ReaderOverlayChromeLease | undefined = undefined;

  @StorageLink('readerAppScheme') @Watch('syncOverlayChrome') private appThemeScheme: string = 'day';
  @StorageLink('readerAppForeground') private appForeground: boolean = true;
  @StorageLink('readerReduceMotion') private appReduceMotion: boolean = false;
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  @Prop inputEnabled: boolean = true;
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop presentationIdentity: string = '';
  @Prop importFocusId: string = '';
  @Prop backFocusId: string = '';
  inputCurrent: (() => boolean) | undefined = undefined;
  private mounted: boolean = false;

  @State private draftOpening: number = 0;
  @State @Watch('onActiveTabOrSearchChanged') private activeTab: RulesTabKind = 'replace';
  @State @Watch('onActiveTabOrSearchChanged') private searchQuery: string = '';
  @State @Watch('syncOverlayChrome') private editorOpen: boolean = false;
  @State private editorKind: RulesTabKind = 'replace';
  @State private editorError: string = '';
  @State private replaceDraftRevision: number = 0;
  @State private txtDraftRevision: number = 0;
  @State private dictDraftRevision: number = 0;
  @State private subscriptionDraftRevision: number = 0;
  @State private previewPlanId: string = '';
  @State private selectedPreviewIds: string[] = [];

  @State private paneOriginX: number = 0;
  @State private paneOriginY: number = 0;
  @State private paneWidth: number = 0;
  @State private paneHeight: number = 0;

  @Prop @Watch('onSnapshotChanged') snapshot: RulesManagementSnapshot = EMPTY_RULES_MANAGEMENT_SNAPSHOT;
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string, blocksSettingsSwitch?: () => boolean) => void =
    (_handler: (() => boolean) | undefined, _identity: string): void => {};
  onReconcile: (generation: number) => void = (_generation: number): void => {};
  onBack: () => void = (): void => {};
  onSaveReplace: (draft: ReplaceRuleDraft) => void = (_draft: ReplaceRuleDraft): void => {};
  onDeleteReplace: (id: number) => void = (_id: number): void => {};
  onSaveTxtToc: (draft: TxtTocRuleDraft) => void = (_draft: TxtTocRuleDraft): void => {};
  onDeleteTxtToc: (id: number) => void = (_id: number): void => {};
  onSaveDict: (draft: DictRuleDraft) => void = (_draft: DictRuleDraft): void => {};
  onDeleteDict: (name: string) => void = (_name: string): void => {};
  onSaveSubscription: (draft: RuleSubscriptionDraft) => void = (_draft: RuleSubscriptionDraft): void => {};
  onDeleteSubscription: (id: number) => void = (_id: number): void => {};
  onRefreshSubscription: (subscription: ManagedRuleSubscription) => void =
    (_subscription: ManagedRuleSubscription): void => {};
  onApplySubscriptionPreview: (selectedSourceIds: string[]) => void = (_ids: string[]): void => {};
  onDismissSubscriptionPreview: () => void = (): void => {};
  onExportBundle: () => void = (): void => {};
  onImportBundle: () => void = (): void => {};

  @State private replaceId: number = -1;
  @State private replaceName: string = '';
  @State private replaceGroup: string = '';
  @State private replacePattern: string = '';
  @State private replaceValue: string = '';
  @State private replaceScope: string = '';
  @State private replaceExcludeScope: string = '';
  @State private replaceEnabled: boolean = true;
  @State private replaceRegex: boolean = true;
  @State private replaceScopeTitle: boolean = false;
  @State private replaceScopeSource: boolean = false;
  @State private replaceScopeContent: boolean = true;
  @State private replaceTimeoutMsText: string = '3000';
  @State private replaceOrder: string = '0';

  @State private txtId: number = -1;
  @State private txtName: string = '';
  @State private txtRule: string = '';
  @State private txtExample: string = '';
  @State private txtEnabled: boolean = true;
  @State private txtOrder: string = '-1';

  @State private dictEditingOriginalName: string = '';
  @State private dictName: string = '';
  @State private dictUrl: string = '';
  @State private dictShow: string = '';
  @State private dictEnabled: boolean = true;
  @State private dictOrder: string = '0';

  @State private subId: number = -1;
  @State private subName: string = '';
  @State private subUrl: string = '';
  @State private subType: number = 0;
  private subAutoUpdate: boolean = false;
  @State private subOrder: string = '0';
  @State private subUpdate: number = 0;

  private lastFeedbackRevision: number = 0;
  private lastCompletedMutationRevision: number = 0;

  aboutToAppear(): void {
    this.mounted = true;
    this.draftOpening = ++nextRulesDraftOpening;
    this.lastFeedbackRevision = this.snapshot.feedback?.revision ?? 0;
    this.lastCompletedMutationRevision = this.snapshot.completedMutation?.revision ?? 0;
    this.syncPreviewSelection();
    this.syncOverlayChrome();
    this.syncRuleDataSources();
    if (this.presentationIdentity.length > 0) {
      this.onTemporaryBackBridge((): boolean => this.consumeModalBack(), this.presentationIdentity,
        (): boolean => this.modalVisible());
    }
    registerReaderFonts(this.getUIContext().getFont());
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.transientFeedback.reset();
    this.nativeAlertOwner.retire();
    this.releaseOverlayLease();
    if (this.presentationIdentity.length > 0) {
      this.onTemporaryBackBridge(undefined, this.presentationIdentity);
    }
  }

  private releaseOverlayLease(): void {
    const lease = this.overlayChromeLease;
    this.overlayChromeLease = undefined;
    lease?.release();
  }

  private syncOverlayChrome(): void {
    if (this.mounted && this.modalVisible() && !this.embeddedWide) {
      const nextLease = ReaderWindowCoordinator.acquireAppOverlayChrome(this.overlayChromeToken,
        readerAppScrimmedStatusChrome(this.appThemeScheme, readerAppColor('app.scrim.modal', this.appThemeScheme)), {
          owner: 'rules-management',
          mountId: this.overlayChromeToken,
          accepts: (): boolean => this.mounted && this.modalVisible() && !this.embeddedWide,
        });
      const previousLease = this.overlayChromeLease;
      this.overlayChromeLease = nextLease;
      previousLease?.release();
    } else {
      this.releaseOverlayLease();
    }
  }

  private consumeModalBack(): boolean {
    if (!this.mounted || !this.modalVisible()) return false;
    if (!this.inputAllowed() || this.snapshot.busy) return true;
    if (this.editorOpen) {
      this.closeEditor();
      return true;
    }
    if (this.snapshot.subscriptionPreview !== undefined) {
      this.onDismissSubscriptionPreview();
      return true;
    }
    return false;
  }

  private syncPreviewSelection(): void {
    const preview = this.snapshot.subscriptionPreview?.preview;
    if (preview === undefined) {
      if (this.previewPlanId.length > 0) {
        this.previewPlanId = '';
        this.selectedPreviewIds = [];
      }
      return;
    }
    if (preview.planId !== this.previewPlanId) {
      this.previewPlanId = preview.planId;
      this.selectedPreviewIds = summarizeSubscriptionPreview(preview).applicableIds.slice();
    }
  }

  private syncRuleDataSources(): void {
    this.replaceDataSource.replace(this.filteredReplaceRules());
    this.txtDataSource.replace(this.filteredTxtRules());
    this.dictDataSource.replace(this.filteredDictRules());
    this.subscriptionDataSource.replace(this.filteredSubscriptions());
  }

  private onActiveTabOrSearchChanged(): void {
    if (!this.mounted) return;
    this.syncRuleDataSources();
  }

  private onSnapshotChanged(): void {
    if (!this.mounted) return;
    this.syncPreviewSelection();
    this.syncOverlayChrome();
    this.syncRuleDataSources();
    const feedback = this.snapshot.feedback;
    if (feedback !== undefined && feedback.revision !== this.lastFeedbackRevision) {
      this.lastFeedbackRevision = feedback.revision;
      this.showFeedback(feedback.message, feedback.kind === 'error');
    }
    const completed = this.snapshot.completedMutation;
    if (completed !== undefined && completed.revision !== this.lastCompletedMutationRevision) {
      this.lastCompletedMutationRevision = completed.revision;
      if (this.editorOpen && this.editorKind === completed.kind) {
        this.closeEditor();
      }
    }
    if (this.editorOpen && (this.snapshot.readFacts?.fact === 'current' || this.snapshot.readFacts?.fact === 'empty')) {
      if (this.editorKind === 'replace' && this.replaceId >= 0 && this.currentReplace(this.replaceId) === undefined) {
        this.closeEditor();
      } else if (this.editorKind === 'txt' && this.txtId >= 0 && this.currentTxt(this.txtId) === undefined) {
        this.closeEditor();
      } else if (this.editorKind === 'dict' && this.dictEditingOriginalName.length > 0 &&
        this.currentDict(this.dictEditingOriginalName) === undefined) {
        this.closeEditor();
      } else if (this.editorKind === 'subscription' && this.subId >= 0 && this.currentSubscription(this.subId) === undefined) {
        this.closeEditor();
      }
    }
  }

  private showFeedback(message: string, extended: boolean = false): void {
    if (message.length === 0) return;
    try {
      this.transientFeedback.show(
        () => this.getUIContext(),
        { message, duration: extended ? READER_FEEDBACK_EXTENDED_MS : READER_FEEDBACK_BRIEF_MS },
        (): boolean => this.inputAllowed(),
      );
    } catch (_unavailable) {}
  }

  private draftKey(kind: RulesTabKind): string {
    let revision: number;
    switch (kind) {
      case 'replace': revision = this.replaceDraftRevision; break;
      case 'txt': revision = this.txtDraftRevision; break;
      case 'dict': revision = this.dictDraftRevision; break;
      case 'subscription': revision = this.subscriptionDraftRevision; break;
    }
    return `rules-draft:${this.draftOpening}:${kind}:${revision}`;
  }

  private draftIsCurrent(key: string): boolean {
    return this.inputAllowed() && this.ownsDraftKey(key);
  }

  private ownsDraftKey(key: string): boolean {
    return this.mounted && [this.draftKey('replace'), this.draftKey('txt'),
      this.draftKey('dict'), this.draftKey('subscription')].includes(key);
  }

  private restoreNativeDraft(key: string): void {
    if (!this.ownsDraftKey(key)) return;
    if (key === this.draftKey('replace')) this.replaceDraftRevision += 1;
    else if (key === this.draftKey('txt')) this.txtDraftRevision += 1;
    else if (key === this.draftKey('dict')) this.dictDraftRevision += 1;
    else if (key === this.draftKey('subscription')) this.subscriptionDraftRevision += 1;
  }

  private modalVisible(): boolean {
    return this.editorOpen || this.snapshot.subscriptionPreview !== undefined;
  }

  private dialogHost(): ReaderRectVp | undefined {
    return this.paneWidth > 0 && this.paneHeight > 0 ?
      new ReaderRectVp(this.paneOriginX, this.paneOriginY, this.paneWidth, this.paneHeight) : undefined;
  }

  private contentAvailableWidth(): number {
    const outerWidth = this.paneWidth > 0 ? this.paneWidth : 365.7;
    return Math.min(TOK_CONTENT_MAX_W_TABLET, Math.max(0, outerWidth - TOK_SCREEN_INSET * 2));
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderStandardPage({
        floatingHeader: true,
        editingHost: this.editingHost,
        scroller: this.pageScroller,
        variant: 'management',
        embeddedWide: this.embeddedWide,
        headerTopSafeInset: this.headerTopSafeInset,
        scrollOwner: 'native-list',
        boundedOverlayVisible: this.shouldShowRecovery() && this.recovery().visible && !this.modalVisible(),
        boundedOverlayContent: (): void => { this.recoveryNotice(); },
        header: (): void => { this.pageHeader(); },
        nativeListItems: (): void => { this.pageListItems(); },
      })
        .hitTestBehavior(this.inputAllowed() && !this.modalVisible() ? HitTestMode.Default : HitTestMode.None)
        .accessibilityLevel(this.inputAllowed() && !this.modalVisible() ? 'auto' : 'no-hide-descendants');

      if (this.editorOpen) {
        this.editorOverlay();
      } else if (this.snapshot.subscriptionPreview !== undefined) {
        this.subscriptionPreviewOverlay(this.snapshot.subscriptionPreview);
      }
    }
    .width('100%')
    .height('100%')
    .onAreaChange((_old: Area, next: Area): void => {
      const width = readerPageAreaLength(next.width);
      const height = readerPageAreaLength(next.height);
      const originX = readerPageAreaLength(next.globalPosition.x);
      const originY = readerPageAreaLength(next.globalPosition.y);
      if (Number.isFinite(width) && width > 0 && Math.abs(width - this.paneWidth) > 0.5) this.paneWidth = width;
      if (Number.isFinite(height) && height > 0 && Math.abs(height - this.paneHeight) > 0.5) this.paneHeight = height;
      if (Number.isFinite(originX) && Math.abs(originX - this.paneOriginX) > 0.1) this.paneOriginX = originX;
      if (Number.isFinite(originY) && Math.abs(originY - this.paneOriginY) > 0.1) this.paneOriginY = originY;
    });
  }

  @Builder
  private pageHeader() {
    PageBackBar({
      floating: true,
      centered: true,
      elevation: 'floating',
      title: '规则与订阅',
      showBack: !this.embeddedWide,
      balancedCenteredSlots: !this.embeddedWide,
      trailingWidthVp: 56,
      backFocusId: this.backFocusId,
      onBack: (): void => {
        if (this.inputAllowed()) this.onBack();
      },
      trailing: (): void => { this.headerTrailingAction(); },
    });
  }

  @Builder
  private headerTrailingAction() {
    Row() {
      ReaderButton({
        scheme: this.appThemeScheme,
        variant: 'primary',
        visualSize: 'small',
        label: '新增',
        actionAccessibilityLabel: `新增${this.tabItemName(this.activeTab)}`,
        actionEnabled: this.actionBusinessAllowed(true),
        onAction: (): void => {
          if (this.actionAllowed(true)) this.openNewEditor(this.activeTab);
        },
      });
    }.constraintSize({ minWidth: 56 }).justifyContent(FlexAlign.End);
  }

  private shouldShowRecovery(): boolean {
    const receipt = this.snapshot.receipt;
    if (receipt !== undefined) {
      return receipt.receipt.confirmation === 'unknown' ||
        receipt.receipt.fact === 'confirmedRefreshFailed';
    }
    const facts = this.snapshot.readFacts;
    return facts !== undefined &&
      (facts.fact === 'failed' || facts.fact === 'partial' || facts.fact === 'refreshFailed');
  }

  @Builder
  private recoveryNotice() {
    ReaderRecoveryNotice({
      view: this.recovery(),
      tag: '规则待处理',
      actionLabel: this.snapshot.ruleMutation?.canRetryOriginal === true ? '重试原规则操作' :
        this.snapshot.ruleMutation?.blocked === true ? '核对原规则操作' : '刷新列表',
      busy: this.snapshot.busy,
      onReconcile: (expected: number): void => {
        if (this.inputAllowed()) this.onReconcile(expected);
      },
    });
  }

  private recovery(): ReaderRecoveryView {
    return readerRecoveryView(this.snapshot.receipt, this.snapshot.readFacts, this.snapshot.confirmedParts ?? 0);
  }

  @Builder
  private pageListItems() {
    ListItem() {
      this.categoryControls();
    }.padding({ bottom: TOK_SPACE_SM });

    if (this.isInitialLoading()) {
      ListItem() {
        ReaderPageState({ title: '正在读取规则…', loading: true });
      }
    } else if (this.activeFilteredCount() === 0) {
      ListItem() {
        ReaderPageState({
          title: this.searchQuery.trim().length > 0 ? '没有匹配的规则' : `暂无${this.tabTitle(this.activeTab)}`,
          message: this.searchQuery.trim().length > 0 ? '尝试调整搜索关键词，或清空筛选。' :
            '点击右上角「新增」，或导入规则包。',
          actionLabel: this.searchQuery.trim().length > 0 ? '清除搜索' : `新增${this.tabItemName(this.activeTab)}`,
          actionEnabled: this.searchQuery.trim().length > 0 || this.actionBusinessAllowed(true),
          onAction: (): void => {
            if (!this.inputAllowed()) return;
            if (this.searchQuery.trim().length > 0) this.searchQuery = '';
            else this.openNewEditor(this.activeTab);
          },
        });
      }
    } else if (this.activeTab === 'replace') {
      LazyForEach(this.replaceDataSource, (rule: ManagedReplaceRule) => {
        ListItem() {
          this.replaceRow(rule);
        }.margin({ bottom: TOK_SPACE_XS });
      }, (rule: ManagedReplaceRule): string => `managed-replace-${rule.id}`);
    } else if (this.activeTab === 'txt') {
      LazyForEach(this.txtDataSource, (rule: ManagedTxtTocRule) => {
        ListItem() {
          this.txtRow(rule);
        }.margin({ bottom: TOK_SPACE_XS });
      }, (rule: ManagedTxtTocRule): string => `managed-txt-${rule.id}`);
    } else if (this.activeTab === 'dict') {
      LazyForEach(this.dictDataSource, (rule: ManagedDictRule) => {
        ListItem() {
          this.dictRow(rule);
        }.margin({ bottom: TOK_SPACE_XS });
      }, (rule: ManagedDictRule): string => `managed-dict-${rule.name}`);
    } else {
      LazyForEach(this.subscriptionDataSource, (rule: ManagedRuleSubscription) => {
        ListItem() {
          this.subscriptionRow(rule);
        }.margin({ bottom: TOK_SPACE_XS });
      }, (rule: ManagedRuleSubscription): string => `managed-sub-${rule.id}`);
    }
  }

  @Builder
  private categoryControls() {
    Column({ space: TOK_SPACE_XS }) {
      ReaderOptionGroup({
        variant: 'groove',
        radiusKind: 'rect',
        surfaceContext: 'paper',
        choices: this.tabChoices(),
        selectedId: this.activeTab,
        availableWidth: this.contentAvailableWidth(),
        actionEnabled: true,
        onSelect: (id: string): void => {
          if (!this.inputAllowed()) return;
          if (id === 'replace' || id === 'txt' || id === 'dict' || id === 'subscription') {
            this.activeTab = id;
            try { this.pageScroller.scrollEdge(Edge.Top); } catch (_unbound) {}
          }
        },
      });
      ReaderSearchField({
        editingHost: this.editingHost,
        variant: 'pageForm',
        surfaceRole: 'card',
        mode: 'live',
        text: this.searchQuery,
        editingCurrent: (): boolean => this.inputAllowed() && !this.modalVisible(),
        placeholder: `搜索${this.tabTitle(this.activeTab)}`,
        accessibilityLabel: `按名称或内容搜索${this.tabTitle(this.activeTab)}`,
        clearAccessibilityLabel: '清除搜索',
        onTextChange: (value: string): void => {
          if (this.inputAllowed()) this.searchQuery = value;
        },
        onClear: (): void => {
          if (this.inputAllowed()) this.searchQuery = '';
        },
      });
      Flex({
        wrap: FlexWrap.Wrap,
        justifyContent: FlexAlign.SpaceBetween,
        alignItems: ItemAlign.Center,
        space: { main: LengthMetrics.vp(TOK_SPACE_XS), cross: LengthMetrics.vp(TOK_SPACE_XS) },
      }) {
        Text(`${this.tabTitle(this.activeTab)}（${this.activeTabTotalCount()}）`)
          .fontFamily(TYPE_RULES_MANAGEMENT_HEADING.fontFamily)
          .fontWeight(TYPE_RULES_MANAGEMENT_HEADING.fontWeight)
          .fontSize(TYPE_RULES_MANAGEMENT_HEADING.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_RULES_MANAGEMENT_HEADING.lineHeightFp, TYPE_RULES_MANAGEMENT_HEADING.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        Row({ space: TOK_SPACE_XS }) {
          this.smallButton('导入规则包', (): void => this.onImportBundle(), true, (): boolean => true, 'tonal', this.importFocusId);
          this.smallButton('导出', (): void => this.onExportBundle(), false, (): boolean => true, 'subtle');
        };
      }.width('100%');
    }.width('100%');
  }

  private replaceMetaLine(rule: ManagedReplaceRule): string {
    const parts: string[] = [rule.isRegex ? '正则' : '文本', `排序 ${rule.order}`];
    if (rule.group !== undefined && rule.group.length > 0) parts.push(rule.group);
    if (rule.scopeTitle) parts.push('含标题');
    if (rule.scopeSource) parts.push('含书源');
    if (rule.scope !== undefined && rule.scope.length > 0) parts.push(`作用：${rule.scope}`);
    if (rule.excludeScope !== undefined && rule.excludeScope.length > 0) parts.push(`排除：${rule.excludeScope}`);
    return parts.join(' · ');
  }

  @Builder
  private replaceRow(rule: ManagedReplaceRule) {
    Column({ space: TOK_SPACE_XS }) {
      Row({ space: TOK_SPACE_XS }) {
        Column({ space: 3 }) {
          Text(((this.currentReplace(rule.id)?.name ?? rule.name) || '未命名'))
            .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
            .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp))
            .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
          Text(this.replaceMetaLine(this.currentReplace(rule.id) ?? rule))
            .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
            .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
        }.layoutWeight(1).alignItems(HorizontalAlign.Start);
        ReaderToggle({
          value: this.currentReplace(rule.id)?.isEnabled ?? rule.isEnabled,
          specId: 'standard-toggle',
          accessibilityLabel: `启用替换规则 ${this.currentReplace(rule.id)?.name ?? rule.name}`,
          actionEnabled: this.actionBusinessAllowed(true),
          onToggle: (next: boolean): void => {
            const current = this.currentReplace(rule.id);
            if (current !== undefined && this.actionAllowed(true)) {
              this.onSaveReplace(buildToggleReplaceDraft(current, next));
            }
          },
        });
      }.width('100%').alignItems(VerticalAlign.Center);
      Text(`${this.currentReplace(rule.id)?.pattern ?? rule.pattern} → ${(this.currentReplace(rule.id)?.replacement ?? rule.replacement).length > 0 ? (this.currentReplace(rule.id)?.replacement ?? rule.replacement) : '（删除匹配）'}`)
        .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
        .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
        .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).wordBreak(WordBreak.BREAK_WORD);
      this.rowActionPair(
        (): void => {
          const current = this.currentReplace(rule.id);
          if (current !== undefined) this.openEditReplace(current);
        },
        (): void => {
          const current = this.currentReplace(rule.id);
          if (current !== undefined) {
            this.confirmDelete('删除替换规则', `确认删除「${current.name || '未命名'}」？删除后不可撤销。`,
              (): void => this.onDeleteReplace(current.id));
          }
        },
        (): boolean => this.currentReplace(rule.id) !== undefined,
      );
    }
    .width('100%').padding(TOK_SPACE_SM).borderRadius(14)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('app.border.contentCard', this.appThemeScheme) })
    .shadow(readerSurfaceElevation('card', this.appThemeScheme));
  }

  @Builder
  private txtRow(rule: ManagedTxtTocRule) {
    Column({ space: TOK_SPACE_XS }) {
      Row({ space: TOK_SPACE_XS }) {
        Column({ space: 3 }) {
          Text(((this.currentTxt(rule.id)?.name ?? rule.name) || '未命名'))
            .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
            .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp))
            .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
          Text(`序号 ${(this.currentTxt(rule.id)?.serialNumber ?? rule.serialNumber)}${(this.currentTxt(rule.id)?.example ?? rule.example).length > 0 ? ` · 示例：${this.currentTxt(rule.id)?.example ?? rule.example}` : ''}`)
            .width('100%').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
            .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
        }.layoutWeight(1).alignItems(HorizontalAlign.Start);
        ReaderToggle({
          value: this.currentTxt(rule.id)?.enable ?? rule.enable,
          specId: 'standard-toggle',
          accessibilityLabel: `启用 TXT 规则 ${this.currentTxt(rule.id)?.name ?? rule.name}`,
          actionEnabled: this.actionBusinessAllowed(true),
          onToggle: (next: boolean): void => {
            const current = this.currentTxt(rule.id);
            if (current !== undefined && this.actionAllowed(true)) {
              this.onSaveTxtToc(buildToggleTxtTocDraft(current, next));
            }
          },
        });
      }.width('100%').alignItems(VerticalAlign.Center);
      Text(this.currentTxt(rule.id)?.rule ?? rule.rule)
        .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
        .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
        .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).wordBreak(WordBreak.BREAK_WORD);
      this.rowActionPair(
        (): void => {
          const current = this.currentTxt(rule.id);
          if (current !== undefined) this.openEditTxt(current);
        },
        (): void => {
          const current = this.currentTxt(rule.id);
          if (current !== undefined) {
            this.confirmDelete('删除 TXT 目录规则', `确认删除「${current.name || '未命名'}」？删除后不可撤销。`,
              (): void => this.onDeleteTxtToc(current.id));
          }
        },
        (): boolean => this.currentTxt(rule.id) !== undefined,
      );
    }
    .width('100%').padding(TOK_SPACE_SM).borderRadius(14)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('app.border.contentCard', this.appThemeScheme) })
    .shadow(readerSurfaceElevation('card', this.appThemeScheme));
  }

  @Builder
  private dictRow(rule: ManagedDictRule) {
    Column({ space: TOK_SPACE_XS }) {
      Row({ space: TOK_SPACE_XS }) {
        Column({ space: 3 }) {
          Text(((this.currentDict(rule.name)?.name ?? rule.name) || '未命名'))
            .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
            .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp))
            .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
          Text(`排序 ${this.currentDict(rule.name)?.sortNumber ?? rule.sortNumber}`)
            .width('100%').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
            .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
        }.layoutWeight(1).alignItems(HorizontalAlign.Start);
        ReaderToggle({
          value: this.currentDict(rule.name)?.enabled ?? rule.enabled,
          specId: 'standard-toggle',
          accessibilityLabel: `启用字典规则 ${this.currentDict(rule.name)?.name ?? rule.name}`,
          actionEnabled: this.actionBusinessAllowed(true),
          onToggle: (next: boolean): void => {
            const current = this.currentDict(rule.name);
            if (current !== undefined && this.actionAllowed(true)) {
              this.onSaveDict(buildToggleDictDraft(current, next));
            }
          },
        });
      }.width('100%').alignItems(VerticalAlign.Center);
      Text(this.currentDict(rule.name)?.urlRule ?? rule.urlRule)
        .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
        .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
        .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).wordBreak(WordBreak.BREAK_WORD);
      this.rowActionPair(
        (): void => {
          const current = this.currentDict(rule.name);
          if (current !== undefined) this.openEditDict(current);
        },
        (): void => {
          const current = this.currentDict(rule.name);
          if (current !== undefined) {
            this.confirmDelete('删除字典规则', `确认删除「${current.name || '未命名'}」？删除后不可撤销。`,
              (): void => this.onDeleteDict(current.name));
          }
        },
        (): boolean => this.currentDict(rule.name) !== undefined,
      );
    }
    .width('100%').padding(TOK_SPACE_SM).borderRadius(14)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('app.border.contentCard', this.appThemeScheme) })
    .shadow(readerSurfaceElevation('card', this.appThemeScheme));
  }

  @Builder
  private subscriptionRow(rule: ManagedRuleSubscription) {
    Column({ space: TOK_SPACE_XS }) {
      Column({ space: 3 }) {
        Text((this.currentSubscription(rule.id)?.name ?? rule.name) || '未命名')
          .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
          .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        Text(`${this.subscriptionTypeLabel(this.currentSubscription(rule.id)?.type ?? rule.type)} · ${formatSubscriptionUpdateTime(this.currentSubscription(rule.id)?.update ?? rule.update)} · 排序 ${this.currentSubscription(rule.id)?.customOrder ?? rule.customOrder}` +
          `${(this.currentSubscription(rule.id)?.type ?? rule.type) === 1 && !isReaderProductSurfaceEnabled('rss') ? ' · 当前版本暂未开放 RSS' : ''}`)
          .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
          .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
        Text(this.currentSubscription(rule.id)?.url ?? rule.url)
          .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
          .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).wordBreak(WordBreak.BREAK_WORD);
      }.width('100%').alignItems(HorizontalAlign.Start);
      Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(TOK_SPACE_XS), cross: LengthMetrics.vp(TOK_SPACE_XS) } }) {
        this.smallButton('编辑', (): void => {
          const current = this.currentSubscription(rule.id);
          if (current !== undefined) this.openEditSubscription(current);
        }, false, (): boolean => this.currentSubscription(rule.id) !== undefined);
        this.smallButton('拉取', (): void => {
          const current = this.currentSubscription(rule.id);
          if (current !== undefined) this.onRefreshSubscription(current);
        }, true, (): boolean => {
          const current = this.currentSubscription(rule.id);
          return current !== undefined && (current.type !== 1 || isReaderProductSurfaceEnabled('rss'));
        });
        this.smallButton('删除', (): void => {
          const current = this.currentSubscription(rule.id);
          if (current !== undefined) {
            this.confirmDelete('删除规则订阅', `确认删除「${current.name || '未命名'}」？删除后不可撤销。`,
              (): void => this.onDeleteSubscription(current.id));
          }
        }, true, (): boolean => this.currentSubscription(rule.id) !== undefined, 'danger');
      }.width('100%');
    }
    .width('100%').padding(TOK_SPACE_SM).borderRadius(14)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('app.border.contentCard', this.appThemeScheme) })
    .shadow(readerSurfaceElevation('card', this.appThemeScheme));
  }

  @Builder
  private rowActionPair(edit: () => void, remove: () => void, exists: () => boolean) {
    Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(TOK_SPACE_XS), cross: LengthMetrics.vp(TOK_SPACE_XS) } }) {
      this.smallButton('编辑', edit, false, exists);
      this.smallButton('删除', remove, true, exists, 'danger');
    }.width('100%');
  }

  @Builder
  private editorOverlay() {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack().width('100%').height('100%')
        .attributeModifier(new ReaderModalScrimModifier(this.navigationPreferences, this.appThemeScheme,
          readerAppColor('app.scrim.modal', this.appThemeScheme)))
        .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
          [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
        .accessibilityLevel('no')
        .onClick((): void => {
          if (this.inputAllowed() && !this.snapshot.busy) this.closeEditor();
        })
        .transition(readerDialogScrimTransition(this.appReduceMotion));
      ReaderDialogViewport({
        host: this.dialogHost(),
        scroller: this.dialogScroller,
        nativeId: this.dialogScrollBinding.id,
        onScrollAppeared: (): void => this.dialogScrollBinding.mount(this.getUIContext(), this.dialogEditingHost, this.dialogScroller),
        onScrollDisappeared: (): void => this.dialogScrollBinding.unmount(),
        onScrollChanged: (): void => this.dialogEditingHost.refresh(),
        content: (widthVp: number, _heightVp: number): void => {
          this.editorDialogSurface(widthVp);
        },
      });
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.Default)
      .transition(readerDialogScrimTransition(this.appReduceMotion));
  }

  @Builder
  private editorDialogSurface(widthVp: number) {
    ReaderDialogSurface({
      specId: 'json-import',
      containerWidthVp: widthVp,
      title: this.editorTitle(),
      showCloseButton: true,
      closeEnabled: !this.snapshot.busy,
      onClose: (): void => {
        if (this.inputAllowed() && !this.snapshot.busy) this.closeEditor();
      },
      actions: [
        new DialogActionView('cancel', '取消', 'default', !this.snapshot.busy, true),
        new DialogActionView('save', this.editorSaveLabel(), 'primary', this.actionBusinessAllowed(true)),
      ],
      onAction: (id: string): void => {
        if (!this.inputAllowed()) return;
        if (id === 'cancel' && !this.snapshot.busy) this.closeEditor();
        else if (id === 'save' && this.actionAllowed(true)) this.submitEditor();
      },
      body: (): void => { this.editorBody(); },
    })
      .hitTestBehavior(HitTestMode.Default)
      .transition(readerDialogCardTransition(this.appReduceMotion));
  }

  private modalBodyMaxHeight(): number {
    const height = this.paneHeight > 0 ? this.paneHeight : readerWindowMetrics().windowRect.height;
    return Math.max(180, height * 0.55);
  }

  @Builder
  private editorBody() {
    Scroll() {
      Column({ space: TOK_SPACE_XS }) {
      if (this.editorError.length > 0) {
        Text(this.editorError)
          .width('100%').fontFamily(TYPE_FORM_HINT.fontFamily).fontWeight(TYPE_FORM_HINT.fontWeight)
          .fontSize(TYPE_FORM_HINT.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_FORM_HINT.lineHeightFp, TYPE_FORM_HINT.fontSizeFp))
          .fontColor(readerAppColor('app.action.destructive', this.appThemeScheme));
      }
      if (this.editorKind === 'replace') {
        ForEach([this.draftKey('replace')], (draftKey: string): void => {
          this.labeledInput('名称', (): string => this.replaceName, '输入替换规则名称',
            (value: string): void => { this.replaceName = value; this.editorError = ''; }, draftKey);
          this.labeledInput('分组（选填）', (): string => this.replaceGroup, '用于规则分类筛选',
            (value: string): void => { this.replaceGroup = value; this.editorError = ''; }, draftKey);
          this.labeledInput('查找表达式', (): string => this.replacePattern, '输入匹配文本或正则表达式',
            (value: string): void => { this.replacePattern = value; this.editorError = ''; }, draftKey);
          this.labeledInput('替换为', (): string => this.replaceValue, '输入替换内容（留空表示删除）',
            (value: string): void => { this.replaceValue = value; this.editorError = ''; }, draftKey);
          this.labeledInput('作用范围（选填）', (): string => this.replaceScope, '书名或书源 URL，逗号分隔',
            (value: string): void => { this.replaceScope = value; this.editorError = ''; }, draftKey);
          this.labeledInput('排除范围（选填）', (): string => this.replaceExcludeScope, '排除书名或书源，逗号分隔',
            (value: string): void => { this.replaceExcludeScope = value; this.editorError = ''; }, draftKey);
          this.booleanField('启用', (): boolean => this.replaceEnabled,
            (next: boolean): void => { this.replaceEnabled = next; this.editorError = ''; }, draftKey);
          this.booleanField('使用正则表达式', (): boolean => this.replaceRegex,
            (next: boolean): void => { this.replaceRegex = next; this.editorError = ''; }, draftKey);
          this.booleanField('作用正文', (): boolean => this.replaceScopeContent,
            (next: boolean): void => { this.replaceScopeContent = next; this.editorError = ''; }, draftKey);
          this.booleanField('作用标题', (): boolean => this.replaceScopeTitle,
            (next: boolean): void => { this.replaceScopeTitle = next; this.editorError = ''; }, draftKey);
          this.booleanField('作用书源名称', (): boolean => this.replaceScopeSource,
            (next: boolean): void => { this.replaceScopeSource = next; this.editorError = ''; }, draftKey);
          this.labeledInput('正则超时（毫秒）', (): string => this.replaceTimeoutMsText, '默认 3000',
            (value: string): void => { this.replaceTimeoutMsText = value; this.editorError = ''; }, draftKey, 'rules-number');
          this.labeledInput('排序', (): string => this.replaceOrder, '输入整数（默认 0）',
            (value: string): void => { this.replaceOrder = value; this.editorError = ''; }, draftKey, 'rules-input');
        }, (key: string): string => key);
      } else if (this.editorKind === 'txt') {
        ForEach([this.draftKey('txt')], (draftKey: string): void => {
          this.labeledInput('名称', (): string => this.txtName, '输入 TXT 目录规则名称',
            (value: string): void => { this.txtName = value; this.editorError = ''; }, draftKey);
          this.labeledInput('章节标题正则', (): string => this.txtRule, '输入章节切分正则表达式',
            (value: string): void => { this.txtRule = value; this.editorError = ''; }, draftKey);
          this.labeledInput('示例标题（选填）', (): string => this.txtExample, '输入示例章节名',
            (value: string): void => { this.txtExample = value; this.editorError = ''; }, draftKey);
          this.booleanField('启用', (): boolean => this.txtEnabled,
            (next: boolean): void => { this.txtEnabled = next; this.editorError = ''; }, draftKey);
          this.labeledInput('序号', (): string => this.txtOrder, '输入整数（默认 -1）',
            (value: string): void => { this.txtOrder = value; this.editorError = ''; }, draftKey, 'rules-input');
        }, (key: string): string => key);
      } else if (this.editorKind === 'dict') {
        ForEach([this.draftKey('dict')], (draftKey: string): void => {
          this.labeledInput('名称', (): string => this.dictName, '输入字典规则名称',
            (value: string): void => { this.dictName = value; this.editorError = ''; }, draftKey, 'rules-input',
            this.dictEditingOriginalName.length === 0);
          if (this.dictEditingOriginalName.length > 0) {
            Text('字典名称为主键，不支持直接改名；如需改名请新建后删除原规则。')
              .width('100%').fontFamily(TYPE_FORM_HINT.fontFamily).fontWeight(TYPE_FORM_HINT.fontWeight)
              .fontSize(TYPE_FORM_HINT.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_FORM_HINT.lineHeightFp, TYPE_FORM_HINT.fontSizeFp))
              .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
          }
          this.labeledInput('URL 规则', (): string => this.dictUrl, '使用 {{key}} 表示查询词',
            (value: string): void => { this.dictUrl = value; this.editorError = ''; }, draftKey);
          this.labeledInput('展示规则（选填）', (): string => this.dictShow, '留空返回原文',
            (value: string): void => { this.dictShow = value; this.editorError = ''; }, draftKey);
          this.booleanField('启用', (): boolean => this.dictEnabled,
            (next: boolean): void => { this.dictEnabled = next; this.editorError = ''; }, draftKey);
          this.labeledInput('排序', (): string => this.dictOrder, '输入整数（默认 0）',
            (value: string): void => { this.dictOrder = value; this.editorError = ''; }, draftKey, 'rules-input');
        }, (key: string): string => key);
      } else {
        ForEach([this.draftKey('subscription')], (draftKey: string): void => {
          this.labeledInput('名称', (): string => this.subName, '输入规则订阅名称',
            (value: string): void => { this.subName = value; this.editorError = ''; }, draftKey);
          this.labeledInput('订阅 URL', (): string => this.subUrl, '输入 HTTP / HTTPS 订阅地址',
            (value: string): void => { this.subUrl = value; this.editorError = ''; }, draftKey);
          Text('订阅类型')
            .width('100%').fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
            .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
          ReaderOptionGroup({
            variant: 'groove',
            radiusKind: 'rect',
            surfaceContext: 'card',
            choices: isReaderProductSurfaceEnabled('rss') ? SUBSCRIPTION_EXTENDED_CHOICES : SUBSCRIPTION_L0_CHOICES,
            selectedId: `${this.subType}`,
            actionEnabled: this.actionBusinessAllowed(false) &&
              !(this.subId >= 0 && this.subType === 1 && !isReaderProductSurfaceEnabled('rss')),
            onSelect: (id: string): void => {
              if (!this.actionAllowed(false, draftKey)) return;
              this.editorError = '';
              if (id === '0') this.subType = 0;
              else if (id === '1' && isReaderProductSurfaceEnabled('rss')) this.subType = 1;
              else if (id === '2') this.subType = 2;
            },
          });
          this.labeledInput('排序', (): string => this.subOrder, '输入整数（默认 0）',
            (value: string): void => { this.subOrder = value; this.editorError = ''; }, draftKey, 'rules-input');
        }, (key: string): string => key);
      }
      }.width('100%').alignItems(HorizontalAlign.Start);
    }.width('100%').constraintSize({ maxHeight: this.modalBodyMaxHeight() })
      .scrollBar(BarState.Auto)
      .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
  }

  @Builder
  private subscriptionPreviewOverlay(previewState: RuleSubscriptionPreviewState) {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack().width('100%').height('100%')
        .attributeModifier(new ReaderModalScrimModifier(this.navigationPreferences, this.appThemeScheme,
          readerAppColor('app.scrim.modal', this.appThemeScheme)))
        .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
          [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
        .accessibilityLevel('no')
        .onClick((): void => {
          if (this.inputAllowed() && !this.snapshot.busy) this.onDismissSubscriptionPreview();
        })
        .transition(readerDialogScrimTransition(this.appReduceMotion));
      ReaderDialogViewport({
        host: this.dialogHost(),
        content: (widthVp: number, _heightVp: number): void => {
          this.subscriptionPreviewDialog(widthVp, previewState);
        },
      });
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.Default)
      .transition(readerDialogScrimTransition(this.appReduceMotion));
  }

  @Builder
  private subscriptionPreviewDialog(widthVp: number, previewState: RuleSubscriptionPreviewState) {
    ReaderDialogSurface({
      specId: 'source-v9-check',
      containerWidthVp: widthVp,
      title: `确认书源订阅更新 · ${previewState.subscription.name}`,
      showCloseButton: true,
      closeEnabled: !this.snapshot.busy,
      onClose: (): void => {
        if (this.inputAllowed() && !this.snapshot.busy) this.onDismissSubscriptionPreview();
      },
      actions: [
        new DialogActionView('cancel', '取消', 'default', !this.snapshot.busy, true),
        new DialogActionView(
          'apply',
          summarizeSubscriptionPreview(previewState.preview).applicableIds.length === 0 ? '确认已同步' :
            this.selectedPreviewIds.length > 0 ? `应用（${this.selectedPreviewIds.length} 项）` : '仅同步时间戳',
          'primary',
          this.actionBusinessAllowed(true),
        ),
      ],
      onAction: (id: string): void => {
        if (!this.inputAllowed()) return;
        if (id === 'cancel' && !this.snapshot.busy) {
          this.onDismissSubscriptionPreview();
        } else if (id === 'apply' && this.actionAllowed(true)) {
          this.onApplySubscriptionPreview(this.selectedPreviewIds.slice());
        }
      },
      body: (): void => { this.subscriptionPreviewBody(previewState); },
    })
      .hitTestBehavior(HitTestMode.Default)
      .transition(readerDialogCardTransition(this.appReduceMotion));
  }

  @Builder
  private subscriptionPreviewBody(previewState: RuleSubscriptionPreviewState) {
    Scroll() {
      Column({ space: TOK_SPACE_XS }) {
      Text(this.previewSummaryLine(previewState))
        .width('100%').fontFamily(MESSAGE_BODY.fontFamily).fontWeight(MESSAGE_BODY.fontWeight)
        .fontSize(MESSAGE_BODY.fontSizeFp).lineHeight(readerLineHeightFp(MESSAGE_BODY.lineHeightFp, MESSAGE_BODY.fontSizeFp))
        .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
      if (summarizeSubscriptionPreview(previewState.preview).conflict > 0 ||
        summarizeSubscriptionPreview(previewState.preview).removedRemote > 0) {
        Text('冲突项与本地独立书源会保留本地修改；仅可应用「新增」和「更新」条目，并保留本地分组与启停状态。')
          .width('100%').fontFamily(TYPE_FORM_HINT.fontFamily).fontWeight(TYPE_FORM_HINT.fontWeight)
          .fontSize(TYPE_FORM_HINT.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_FORM_HINT.lineHeightFp, TYPE_FORM_HINT.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
      }
      if (summarizeSubscriptionPreview(previewState.preview).applicableIds.length > 1) {
        Row() {
          Text(`已选 ${this.selectedPreviewIds.length} / ${summarizeSubscriptionPreview(previewState.preview).applicableIds.length} 项`)
            .layoutWeight(1)
            .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
            .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
          this.smallButton(
            this.selectedPreviewIds.length === summarizeSubscriptionPreview(previewState.preview).applicableIds.length ?
              '取消全选' : '全选新增/更新',
            (): void => {
              const allIds = summarizeSubscriptionPreview(previewState.preview).applicableIds;
              this.selectedPreviewIds = this.selectedPreviewIds.length === allIds.length ? [] : allIds.slice();
            },
            false,
            (): boolean => true,
            'subtle',
          );
        }.width('100%').alignItems(VerticalAlign.Center);
      }
      ForEach(previewState.preview.changes, (change: RuleSourceChange): void => {
        Row({ space: TOK_SPACE_XS }) {
          if (change.kind === 'added' || change.kind === 'update') {
            Checkbox()
              .select(this.selectedPreviewIds.includes(change.sourceId))
              .width(18)
              .height(18)
              .responseRegion({ x: -13, y: -13, width: 44, height: 44 })
              .selectedColor(readerAppColor('TOK_GREEN', this.appThemeScheme))
              .unselectedColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
              .onChange((checked: boolean): void => {
                if (!this.actionAllowed(true)) return;
                if (checked && !this.selectedPreviewIds.includes(change.sourceId)) {
                  this.selectedPreviewIds = this.selectedPreviewIds.concat([change.sourceId]);
                } else if (!checked && this.selectedPreviewIds.includes(change.sourceId)) {
                  this.selectedPreviewIds = this.selectedPreviewIds.filter((id: string): boolean => id !== change.sourceId);
                }
              });
          }
          Text(describeSubscriptionChangeKind(change.kind))
            .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
            .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
            .fontColor(readerAppColor(change.kind === 'conflict' ? 'app.action.destructive' : 'TOK_GREEN', this.appThemeScheme));
          Text(change.name.length > 0 ? change.name : change.sourceId)
            .layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
            .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
            .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        }.width('100%').alignItems(VerticalAlign.Center);
      }, (change: RuleSourceChange): string => `${change.kind}:${change.sourceId}`);
      }.width('100%').alignItems(HorizontalAlign.Start);
    }.width('100%').constraintSize({ maxHeight: this.modalBodyMaxHeight() })
      .scrollBar(BarState.Auto)
      .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
  }

  private previewSummaryLine(previewState: RuleSubscriptionPreviewState): string {
    const summary = summarizeSubscriptionPreview(previewState.preview);
    return `新增 ${summary.added} · 更新 ${summary.update} · 冲突 ${summary.conflict} · 远端移除 ${summary.removedRemote} · 未变化 ${summary.unchanged}`;
  }

  @Builder
  private labeledInput(label: string, value: () => string, placeholder: string, changed: (value: string) => void,
    draftKey: string, specId: ReaderFormFieldSpecId = 'rules-input', fieldEditable: boolean = true) {
    Column({ space: 4 }) {
      Text(label)
        .width('100%')
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
        .fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
        .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
        .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
      ReaderFormField({
        editingHost: this.dialogEditingHost,
        scheme: this.appThemeScheme,
        specId,
        text: value(),
        placeholder,
        fieldAccessibilityLabel: label,
        inputIdentity: `${draftKey}:${label}`,
        isEditable: this.inputAllowed() && fieldEditable,
        onTextChange: (next: string): void => {
          if (!fieldEditable) return;
          if (this.draftIsCurrent(draftKey)) changed(next);
          else if (next !== value()) this.restoreNativeDraft(draftKey);
        },
      });
    }.width('100%').alignItems(HorizontalAlign.Start);
  }

  @Builder
  private booleanField(label: string, value: () => boolean, action: (next: boolean) => void, draftKey: string) {
    Row() {
      Text(label).layoutWeight(1).fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
        .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp))
        .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
      ReaderToggle({
        value: value(),
        specId: 'standard-toggle',
        accessibilityLabel: label,
        inputIdentity: `${draftKey}:${label}`,
        actionEnabled: true,
        onToggle: (next: boolean): void => { if (this.draftIsCurrent(draftKey)) action(next); },
      });
    }.width('100%')
      .constraintSize({ minHeight: 44 });
  }

  @Builder
  private smallButton(label: string, action: () => void, mutation: boolean = true,
    exists: () => boolean = (): boolean => true, variant: ReaderButtonVariant = 'tonal', focusId: string = '') {
    ReaderButton({
      scheme: this.appThemeScheme,
      variant,
      visualSize: 'small',
      label,
      focusId,
      actionEnabled: exists() && this.actionBusinessAllowed(mutation),
      onAction: (): void => { if (exists() && this.actionAllowed(mutation)) action(); },
    });
  }

  private inputAllowed(): boolean {
    return this.mounted && this.appForeground && this.inputEnabled && this.inputCurrent?.() !== false;
  }

  private actionBusinessAllowed(mutation: boolean): boolean {
    return !this.snapshot.busy &&
      (!mutation || (this.snapshot.ruleMutation?.blocked !== true && this.snapshot.receipt?.receipt.confirmation !== 'unknown'));
  }

  private actionAllowed(mutation: boolean, draftKey: string = ''): boolean {
    return this.inputAllowed() && (draftKey.length === 0 || this.draftIsCurrent(draftKey)) &&
      this.actionBusinessAllowed(mutation);
  }

  private confirmDelete(title: string, message: string, onConfirm: () => void): void {
    if (!this.actionAllowed(true)) return;
    const opening = this.draftOpening;
    const isCurrent = (): boolean => this.mounted && this.draftOpening === opening && this.actionAllowed(true);
    this.nativeAlertOwner.present(
      (native: ReaderNativeAlertOptions): void => this.getUIContext().showAlertDialog(native),
      'confirmation-cancelable',
      {
        title,
        message,
        primaryButton: {
          value: '取消',
          fontColor: readerAppColor('TOK_INK', this.appThemeScheme),
          action: (): void => {},
        },
        secondaryButton: {
          value: '删除',
          fontColor: readerAppColor('app.action.destructive', this.appThemeScheme),
          action: (): void => { if (isCurrent()) onConfirm(); },
        },
      },
      isCurrent,
    );
  }

  private tabChoices(): ReaderOptionChoice[] {
    return [
      { id: 'replace', label: '替换', accessibilityLabel: '替换规则' },
      { id: 'txt', label: '目录', accessibilityLabel: 'TXT 目录规则' },
      { id: 'dict', label: '字典', accessibilityLabel: '字典规则' },
      { id: 'subscription', label: '订阅', accessibilityLabel: '规则订阅' },
    ];
  }

  private tabTitle(tab: RulesTabKind): string {
    if (tab === 'replace') return '替换规则';
    if (tab === 'txt') return 'TXT 目录规则';
    if (tab === 'dict') return '字典规则';
    return '规则订阅';
  }

  private tabItemName(tab: RulesTabKind): string {
    if (tab === 'replace') return '替换规则';
    if (tab === 'txt') return 'TXT 规则';
    if (tab === 'dict') return '字典规则';
    return '订阅';
  }

  private activeTabTotalCount(): number {
    if (this.activeTab === 'replace') return this.snapshot.replaceRules.length;
    if (this.activeTab === 'txt') return this.snapshot.txtTocRules.length;
    if (this.activeTab === 'dict') return this.snapshot.dictRules.length;
    return this.snapshot.subscriptions.length;
  }

  private filteredReplaceRules(): ManagedReplaceRule[] {
    return filterReplaceRules(this.snapshot.replaceRules, this.searchQuery);
  }

  private filteredTxtRules(): ManagedTxtTocRule[] {
    return filterTxtTocRules(this.snapshot.txtTocRules, this.searchQuery);
  }

  private filteredDictRules(): ManagedDictRule[] {
    return filterDictRules(this.snapshot.dictRules, this.searchQuery);
  }

  private filteredSubscriptions(): ManagedRuleSubscription[] {
    return filterRuleSubscriptions(this.snapshot.subscriptions, this.searchQuery);
  }

  private activeFilteredCount(): number {
    if (this.activeTab === 'replace') return this.filteredReplaceRules().length;
    if (this.activeTab === 'txt') return this.filteredTxtRules().length;
    if (this.activeTab === 'dict') return this.filteredDictRules().length;
    return this.filteredSubscriptions().length;
  }

  private isInitialLoading(): boolean {
    return this.snapshot.busy && this.snapshot.readFacts?.fact === 'loading' && this.activeTabTotalCount() === 0;
  }

  private currentReplace(id: number): ManagedReplaceRule | undefined {
    return this.snapshot.replaceRules.find((rule: ManagedReplaceRule): boolean => rule.id === id);
  }

  private currentTxt(id: number): ManagedTxtTocRule | undefined {
    return this.snapshot.txtTocRules.find((rule: ManagedTxtTocRule): boolean => rule.id === id);
  }

  private currentDict(name: string): ManagedDictRule | undefined {
    return this.snapshot.dictRules.find((rule: ManagedDictRule): boolean => rule.name === name);
  }

  private currentSubscription(id: number): ManagedRuleSubscription | undefined {
    return this.snapshot.subscriptions.find((rule: ManagedRuleSubscription): boolean => rule.id === id);
  }

  private openNewEditor(kind: RulesTabKind): void {
    this.editorKind = kind;
    this.resetDraft(kind);
    this.editorOpen = true;
  }

  private closeEditor(): void {
    this.editorOpen = false;
    this.resetDraft(this.editorKind);
  }

  private optionalText(raw: string): string | undefined {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  private resetDraft(kind: RulesTabKind): void {
    this.editorError = '';
    if (kind === 'replace') {
      this.replaceId = -1;
      this.replaceName = '';
      this.replaceGroup = '';
      this.replacePattern = '';
      this.replaceValue = '';
      this.replaceScope = '';
      this.replaceExcludeScope = '';
      this.replaceEnabled = true;
      this.replaceRegex = true;
      this.replaceScopeTitle = false;
      this.replaceScopeContent = true;
      this.replaceScopeSource = false;
      this.replaceTimeoutMsText = '3000';
      this.replaceOrder = '0';
      this.replaceDraftRevision += 1;
    } else if (kind === 'txt') {
      this.txtId = -1;
      this.txtName = '';
      this.txtRule = '';
      this.txtExample = '';
      this.txtEnabled = true;
      this.txtOrder = '-1';
      this.txtDraftRevision += 1;
    } else if (kind === 'dict') {
      this.dictEditingOriginalName = '';
      this.dictName = '';
      this.dictUrl = '';
      this.dictShow = '';
      this.dictEnabled = true;
      this.dictOrder = '0';
      this.dictDraftRevision += 1;
    } else {
      this.subId = -1;
      this.subName = '';
      this.subUrl = '';
      this.subType = 0;
      this.subAutoUpdate = false;
      this.subOrder = '0';
      this.subUpdate = 0;
      this.subscriptionDraftRevision += 1;
    }
  }

  private openEditReplace(rule: ManagedReplaceRule): void {
    this.editorError = '';
    this.editorKind = 'replace';
    this.replaceId = rule.id;
    this.replaceName = rule.name;
    this.replaceGroup = rule.group ?? '';
    this.replacePattern = rule.pattern;
    this.replaceValue = rule.replacement;
    this.replaceScope = rule.scope ?? '';
    this.replaceExcludeScope = rule.excludeScope ?? '';
    this.replaceEnabled = rule.isEnabled;
    this.replaceRegex = rule.isRegex;
    this.replaceScopeTitle = rule.scopeTitle;
    this.replaceScopeContent = rule.scopeContent;
    this.replaceScopeSource = rule.scopeSource;
    this.replaceTimeoutMsText = `${rule.timeoutMillisecond}`;
    this.replaceOrder = `${rule.order}`;
    this.replaceDraftRevision += 1;
    this.editorOpen = true;
  }

  private openEditTxt(rule: ManagedTxtTocRule): void {
    this.editorError = '';
    this.editorKind = 'txt';
    this.txtId = rule.id;
    this.txtName = rule.name;
    this.txtRule = rule.rule;
    this.txtExample = rule.example;
    this.txtEnabled = rule.enable;
    this.txtOrder = `${rule.serialNumber}`;
    this.txtDraftRevision += 1;
    this.editorOpen = true;
  }

  private openEditDict(rule: ManagedDictRule): void {
    this.editorError = '';
    this.editorKind = 'dict';
    this.dictEditingOriginalName = rule.name;
    this.dictName = rule.name;
    this.dictUrl = rule.urlRule;
    this.dictShow = rule.showRule;
    this.dictEnabled = rule.enabled;
    this.dictOrder = `${rule.sortNumber}`;
    this.dictDraftRevision += 1;
    this.editorOpen = true;
  }

  private openEditSubscription(rule: ManagedRuleSubscription): void {
    this.editorError = '';
    this.editorKind = 'subscription';
    this.subId = rule.id;
    this.subName = rule.name;
    this.subUrl = rule.url;
    this.subType = rule.type;
    this.subAutoUpdate = rule.autoUpdate;
    this.subOrder = `${rule.customOrder}`;
    this.subUpdate = rule.update;
    this.subscriptionDraftRevision += 1;
    this.editorOpen = true;
  }

  private editorTitle(): string {
    if (this.editorKind === 'replace') return this.replaceId < 0 ? '新增替换规则' : '编辑替换规则';
    if (this.editorKind === 'txt') return this.txtId < 0 ? '新增 TXT 规则' : '编辑 TXT 规则';
    if (this.editorKind === 'dict') return this.dictEditingOriginalName.length === 0 ? '新增字典规则' : '编辑字典规则';
    return this.subId < 0 ? '新增规则订阅' : '编辑规则订阅';
  }

  private editorSaveLabel(): string {
    if (this.editorKind === 'replace') return this.replaceId < 0 ? '新增' : '保存';
    if (this.editorKind === 'txt') return this.txtId < 0 ? '新增' : '保存';
    if (this.editorKind === 'dict') return this.dictEditingOriginalName.length === 0 ? '新增' : '保存';
    return this.subId < 0 ? '新增' : '保存';
  }

  private submitEditor(): void {
    this.editorError = '';
    if (this.editorKind === 'replace') {
      if (this.replaceName.trim().length === 0) {
        this.editorError = '请填写替换规则名称';
        return;
      }
      if (this.replacePattern.length === 0) {
        this.editorError = '请填写查找表达式';
        return;
      }
      const order = parseRulesIntegerDraft(this.replaceOrder);
      if (order === undefined) {
        this.editorError = '排序必须为有效整数';
        return;
      }
      const timeoutMs = parseRulesIntegerDraft(this.replaceTimeoutMsText);
      if (timeoutMs === undefined || timeoutMs <= 0) {
        this.editorError = '正则超时必须为大于 0 的整数（毫秒）';
        return;
      }
      if (!this.replaceScopeContent && !this.replaceScopeTitle && !this.replaceScopeSource) {
        this.editorError = '请至少选择一个作用范围';
        return;
      }
      const draft: ReplaceRuleDraft = {
        name: this.replaceName,
        pattern: this.replacePattern,
        replacement: this.replaceValue,
        scopeTitle: this.replaceScopeTitle,
        scopeSource: this.replaceScopeSource,
        scopeContent: this.replaceScopeContent,
        isEnabled: this.replaceEnabled,
        isRegex: this.replaceRegex,
        timeoutMillisecond: timeoutMs,
        order,
      };
      const group = this.optionalText(this.replaceGroup);
      const scope = this.optionalText(this.replaceScope);
      const excludeScope = this.optionalText(this.replaceExcludeScope);
      if (group !== undefined) draft.group = group;
      if (scope !== undefined) draft.scope = scope;
      if (excludeScope !== undefined) draft.excludeScope = excludeScope;
      if (this.replaceId >= 0) {
        draft.id = this.replaceId;
        const existing = this.currentReplace(this.replaceId);
        if (existing !== undefined && !isReplaceRuleDraftChanged(existing, draft)) {
          this.editorError = '内容未修改';
          return;
        }
      }
      this.onSaveReplace(draft);
      return;
    }
    if (this.editorKind === 'txt') {
      if (this.txtName.trim().length === 0) {
        this.editorError = '请填写 TXT 规则名称';
        return;
      }
      if (this.txtRule.trim().length === 0) {
        this.editorError = '请填写章节标题正则';
        return;
      }
      const serialNumber = parseRulesIntegerDraft(this.txtOrder);
      if (serialNumber === undefined) {
        this.editorError = '序号必须为有效整数';
        return;
      }
      const draft: TxtTocRuleDraft = {
        name: this.txtName,
        rule: this.txtRule,
        example: this.txtExample,
        enable: this.txtEnabled,
        serialNumber,
      };
      if (this.txtId >= 0) {
        draft.id = this.txtId;
        const existing = this.currentTxt(this.txtId);
        if (existing !== undefined && !isTxtTocRuleDraftChanged(existing, draft)) {
          this.editorError = '内容未修改';
          return;
        }
      }
      this.onSaveTxtToc(draft);
      return;
    }
    if (this.editorKind === 'dict') {
      if (this.dictName.trim().length === 0) {
        this.editorError = '字典名称不能为空';
        return;
      }
      if (this.dictUrl.trim().length === 0) {
        this.editorError = '请填写字典 URL 规则';
        return;
      }
      const sortNumber = parseRulesIntegerDraft(this.dictOrder);
      if (sortNumber === undefined) {
        this.editorError = '排序必须为有效整数';
        return;
      }
      const draft: DictRuleDraft = {
        name: this.dictEditingOriginalName.length > 0 ? this.dictEditingOriginalName : this.dictName,
        urlRule: this.dictUrl,
        showRule: this.dictShow,
        enabled: this.dictEnabled,
        sortNumber,
      };
      if (this.dictEditingOriginalName.length > 0) {
        const existing = this.currentDict(this.dictEditingOriginalName);
        if (existing !== undefined && !isDictRuleDraftChanged(existing, draft)) {
          this.editorError = '内容未修改';
          return;
        }
      }
      this.onSaveDict(draft);
      return;
    }
    if (this.subName.trim().length === 0) {
      this.editorError = '规则订阅名称不能为空';
      return;
    }
    const trimmedUrl = this.subUrl.trim().toLowerCase();
    if (!trimmedUrl.startsWith('https://') && !trimmedUrl.startsWith('http://')) {
      this.editorError = '订阅 URL 必须以 http:// 或 https:// 开头';
      return;
    }
    const customOrder = parseRulesIntegerDraft(this.subOrder);
    if (customOrder === undefined) {
      this.editorError = '排序必须为有效整数';
      return;
    }
    const draft: RuleSubscriptionDraft = {
      name: this.subName,
      url: this.subUrl,
      type: this.requireSubscriptionType(this.subType),
      autoUpdate: this.subAutoUpdate,
      customOrder,
      update: this.subUpdate,
    };
    if (this.subId >= 0) {
      draft.id = this.subId;
      const existing = this.currentSubscription(this.subId);
      if (existing !== undefined && !isRuleSubscriptionDraftChanged(existing, draft)) {
        this.editorError = '内容未修改';
        return;
      }
    }
    this.onSaveSubscription(draft);
  }

  private requireSubscriptionType(value: number): 0 | 1 | 2 {
    if (value === 0 || value === 1 || value === 2) return value;
    return 0;
  }

  private subscriptionTypeLabel(value: number): string {
    if (value === 0) return '书源';
    if (value === 1) return 'RSS 源';
    return '替换规则';
  }
}
