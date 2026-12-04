import { LengthMetrics } from '@kit.ArkUI';
import { readerAppScrimmedStatusChrome } from '../../../app/ReaderOverlayChromeHelper';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import { ReaderOverlayChromeLease, ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroup';
import { ReaderSearchField } from '../../../ui/controls/ReaderSearchField';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { READER_FEEDBACK_BRIEF_MS, READER_FEEDBACK_EXTENDED_MS, ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { TOK_CONTENT_MAX_W_TABLET, TOK_SCREEN_INSET, TOK_SPACE_SM, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_RULES_MANAGEMENT_HEADING,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { ReaderEditingScrollBinding } from '../../../ui/layout/ReaderEditingScrollBinding';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import {
  isReplaceRuleDraftChanged,
  parseRulesIntegerDraft,
  type DictRuleDraft,
  type ManagedDictRule,
  type ManagedReplaceRule,
  type ManagedRuleSubscription,
  type ManagedTxtTocRule,
  type ReplaceRuleDraft,
  type RuleSubscriptionDraft,
  type TxtTocRuleDraft,
} from '../../../common/RulesManagementContracts';
import {
  EMPTY_RULES_MANAGEMENT_SNAPSHOT,
  type RulesManagementSnapshot,
} from '../application/RulesManagementOrchestrator';
import {
  filterDictRules,
  filterReplaceRules,
  filterRuleSubscriptions,
  filterTxtTocRules,
  isDictRuleDraftChanged,
  isRuleSubscriptionDraftChanged,
  isTxtTocRuleDraftChanged,
  summarizeSubscriptionPreview,
  type RulesTabKind,
} from '../presentation/RulesManagementViewModel';
import {
  RulesDictRow,
  RulesListDataSource,
  RulesReplaceRow,
  RulesSmallActionButton,
  RulesSubscriptionRow,
  RulesTxtRow,
} from './RulesManagementListRows';
import {
  EMPTY_RULES_EDITOR_SEED,
  RulesManagementEditorSheet,
  type RulesEditorDictFormState,
  type RulesEditorReplaceFormState,
  type RulesEditorSeed,
  type RulesEditorSubscriptionFormState,
  type RulesEditorTxtFormState,
} from './RulesManagementEditorSheet';
import { RulesManagementSubscriptionPreviewSheet } from './RulesManagementSubscriptionPreviewSheet';

let nextRulesDraftOpening: number = 0;
let nextRulesOverlayChromeSeq: number = 0;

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

  @Prop inputEnabled: boolean = true;
  @Prop @Watch('syncOverlayChrome') embeddedWide: boolean = false;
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
  @State private editorSeed: RulesEditorSeed = EMPTY_RULES_EDITOR_SEED;
  @State private editingReplaceId: number = -1;
  @State private editingTxtId: number = -1;
  @State private editingDictOriginalName: string = '';
  @State private editingSubId: number = -1;
  private editorSeedSerial: number = 0;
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
      if (this.editorKind === 'replace' && this.editingReplaceId >= 0 && this.currentReplace(this.editingReplaceId) === undefined) {
        this.closeEditor();
      } else if (this.editorKind === 'txt' && this.editingTxtId >= 0 && this.currentTxt(this.editingTxtId) === undefined) {
        this.closeEditor();
      } else if (this.editorKind === 'dict' && this.editingDictOriginalName.length > 0 &&
        this.currentDict(this.editingDictOriginalName) === undefined) {
        this.closeEditor();
      } else if (this.editorKind === 'subscription' && this.editingSubId >= 0 &&
        this.currentSubscription(this.editingSubId) === undefined) {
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
    } catch (_unavailable) { /* Rules feedback toast is best-effort; UI context may be gone. */ }
  }

  private modalVisible(): boolean {
    return this.editorOpen || this.snapshot.subscriptionPreview !== undefined;
  }

  private hasDialogHost(): boolean {
    return this.paneWidth > 0 && this.paneHeight > 0;
  }

  private contentAvailableWidth(): number {
    const outerWidth = this.paneWidth > 0 ? this.paneWidth : 365.7;
    return Math.min(TOK_CONTENT_MAX_W_TABLET, Math.max(0, outerWidth - TOK_SCREEN_INSET * 2));
  }

  private modalBodyMaxHeight(): number {
    const height = this.paneHeight > 0 ? this.paneHeight : readerWindowMetrics().windowRect.height;
    return Math.max(180, height * 0.55);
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
        RulesManagementEditorSheet({
          editorSeed: this.editorSeed,
          draftKeyPrefix: `rules-draft:${this.draftOpening}`,
          busy: this.snapshot.busy,
          saveEnabled: this.actionBusinessAllowed(true),
          nonMutationEnabled: this.actionBusinessAllowed(false),
          inputAllowedFlag: this.inputAllowed(),
          modalMaxHeight: this.modalBodyMaxHeight(),
          hasDialogHost: this.hasDialogHost(),
          paneOriginX: this.paneOriginX,
          paneOriginY: this.paneOriginY,
          paneWidth: this.paneWidth,
          paneHeight: this.paneHeight,
          dialogEditingHost: this.dialogEditingHost,
          dialogScrollBinding: this.dialogScrollBinding,
          dialogScroller: this.dialogScroller,
          isInputAllowed: (): boolean => this.inputAllowed(),
          isActionAllowed: (mutation: boolean): boolean => this.actionAllowed(mutation),
          onClose: (): void => this.closeEditor(),
          onSubmitReplace: (form: RulesEditorReplaceFormState): string => this.submitReplaceForm(form),
          onSubmitTxt: (form: RulesEditorTxtFormState): string => this.submitTxtForm(form),
          onSubmitDict: (form: RulesEditorDictFormState): string => this.submitDictForm(form),
          onSubmitSubscription: (form: RulesEditorSubscriptionFormState): string => this.submitSubscriptionForm(form),
        });
      } else if (this.snapshot.subscriptionPreview !== undefined) {
        RulesManagementSubscriptionPreviewSheet({
          previewState: this.snapshot.subscriptionPreview,
          selectedPreviewIds: this.selectedPreviewIds,
          busy: this.snapshot.busy,
          applyEnabled: this.actionBusinessAllowed(true),
          nonMutationEnabled: this.actionBusinessAllowed(false),
          modalMaxHeight: this.modalBodyMaxHeight(),
          hasDialogHost: this.hasDialogHost(),
          paneOriginX: this.paneOriginX,
          paneOriginY: this.paneOriginY,
          paneWidth: this.paneWidth,
          paneHeight: this.paneHeight,
          isInputAllowed: (): boolean => this.inputAllowed(),
          isActionAllowed: (mutation: boolean): boolean => this.actionAllowed(mutation),
          onDismiss: (): void => this.onDismissSubscriptionPreview(),
          onApply: (selectedIds: string[]): void => this.onApplySubscriptionPreview(selectedIds),
          onToggleId: (sourceId: string, checked: boolean): void => {
            if (checked && !this.selectedPreviewIds.includes(sourceId)) {
              this.selectedPreviewIds = this.selectedPreviewIds.concat([sourceId]);
            } else if (!checked && this.selectedPreviewIds.includes(sourceId)) {
              this.selectedPreviewIds = this.selectedPreviewIds.filter((id: string): boolean => id !== sourceId);
            }
          },
          onToggleSelectAll: (allIds: string[]): void => {
            this.selectedPreviewIds = this.selectedPreviewIds.length === allIds.length ? [] : allIds.slice();
          },
        });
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
      paneOriginX: this.embeddedWide ? this.paneOriginX : -1,
      paneWidthVp: this.embeddedWide ? this.paneWidth : -1,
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
          RulesReplaceRow({
            rule: this.currentReplace(rule.id) ?? rule,
            existsInSnapshot: this.currentReplace(rule.id) !== undefined,
            mutationAllowed: this.actionBusinessAllowed(true),
            nonMutationAllowed: this.actionBusinessAllowed(false),
            canDispatchMutation: (): boolean => this.actionAllowed(true),
            canDispatchNonMutation: (): boolean => this.actionAllowed(false),
            onToggleSave: (draft: ReplaceRuleDraft): void => this.onSaveReplace(draft),
            onEdit: (id: number): void => {
              const current = this.currentReplace(id);
              if (current !== undefined) this.openEditReplace(current);
            },
            onDelete: (id: number): void => {
              const current = this.currentReplace(id);
              if (current !== undefined) {
                this.confirmDelete('删除替换规则', `确认删除「${current.name || '未命名'}」？删除后不可撤销。`,
                  (): void => this.onDeleteReplace(current.id));
              }
            },
          });
        }.margin({ bottom: TOK_SPACE_XS });
      }, (rule: ManagedReplaceRule): string => this.replaceDataSource.renderKeyFor(rule));
    } else if (this.activeTab === 'txt') {
      LazyForEach(this.txtDataSource, (rule: ManagedTxtTocRule) => {
        ListItem() {
          RulesTxtRow({
            rule: this.currentTxt(rule.id) ?? rule,
            existsInSnapshot: this.currentTxt(rule.id) !== undefined,
            mutationAllowed: this.actionBusinessAllowed(true),
            nonMutationAllowed: this.actionBusinessAllowed(false),
            canDispatchMutation: (): boolean => this.actionAllowed(true),
            canDispatchNonMutation: (): boolean => this.actionAllowed(false),
            onToggleSave: (draft: TxtTocRuleDraft): void => this.onSaveTxtToc(draft),
            onEdit: (id: number): void => {
              const current = this.currentTxt(id);
              if (current !== undefined) this.openEditTxt(current);
            },
            onDelete: (id: number): void => {
              const current = this.currentTxt(id);
              if (current !== undefined) {
                this.confirmDelete('删除 TXT 目录规则', `确认删除「${current.name || '未命名'}」？删除后不可撤销。`,
                  (): void => this.onDeleteTxtToc(current.id));
              }
            },
          });
        }.margin({ bottom: TOK_SPACE_XS });
      }, (rule: ManagedTxtTocRule): string => this.txtDataSource.renderKeyFor(rule));
    } else if (this.activeTab === 'dict') {
      LazyForEach(this.dictDataSource, (rule: ManagedDictRule) => {
        ListItem() {
          RulesDictRow({
            rule: this.currentDict(rule.name) ?? rule,
            existsInSnapshot: this.currentDict(rule.name) !== undefined,
            mutationAllowed: this.actionBusinessAllowed(true),
            nonMutationAllowed: this.actionBusinessAllowed(false),
            canDispatchMutation: (): boolean => this.actionAllowed(true),
            canDispatchNonMutation: (): boolean => this.actionAllowed(false),
            onToggleSave: (draft: DictRuleDraft): void => this.onSaveDict(draft),
            onEdit: (name: string): void => {
              const current = this.currentDict(name);
              if (current !== undefined) this.openEditDict(current);
            },
            onDelete: (name: string): void => {
              const current = this.currentDict(name);
              if (current !== undefined) {
                this.confirmDelete('删除字典规则', `确认删除「${current.name || '未命名'}」？删除后不可撤销。`,
                  (): void => this.onDeleteDict(current.name));
              }
            },
          });
        }.margin({ bottom: TOK_SPACE_XS });
      }, (rule: ManagedDictRule): string => this.dictDataSource.renderKeyFor(rule));
    } else {
      LazyForEach(this.subscriptionDataSource, (rule: ManagedRuleSubscription) => {
        ListItem() {
          RulesSubscriptionRow({
            rule: this.currentSubscription(rule.id) ?? rule,
            existsInSnapshot: this.currentSubscription(rule.id) !== undefined,
            mutationAllowed: this.actionBusinessAllowed(true),
            nonMutationAllowed: this.actionBusinessAllowed(false),
            canDispatchMutation: (): boolean => this.actionAllowed(true),
            canDispatchNonMutation: (): boolean => this.actionAllowed(false),
            onEdit: (id: number): void => {
              const current = this.currentSubscription(id);
              if (current !== undefined) this.openEditSubscription(current);
            },
            onRefresh: (id: number): void => {
              const current = this.currentSubscription(id);
              if (current !== undefined) this.onRefreshSubscription(current);
            },
            onDelete: (id: number): void => {
              const current = this.currentSubscription(id);
              if (current !== undefined) {
                this.confirmDelete('删除规则订阅', `确认删除「${current.name || '未命名'}」？删除后不可撤销。`,
                  (): void => this.onDeleteSubscription(current.id));
              }
            },
          });
        }.margin({ bottom: TOK_SPACE_XS });
      }, (rule: ManagedRuleSubscription): string => this.subscriptionDataSource.renderKeyFor(rule));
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
            try { this.pageScroller.scrollEdge(Edge.Top); } catch (_unbound) { /* Page scroller may not be bound yet; scroll-to-top on tab switch is cosmetic. */ }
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
          RulesSmallActionButton({
            label: '导入规则包',
            variant: 'tonal',
            focusId: this.importFocusId,
            actionEnabled: this.actionBusinessAllowed(true),
            onAction: (): void => { if (this.actionAllowed(true)) this.onImportBundle(); },
          });
          RulesSmallActionButton({
            label: '导出',
            variant: 'subtle',
            actionEnabled: this.actionBusinessAllowed(false),
            onAction: (): void => { if (this.actionAllowed(false)) this.onExportBundle(); },
          });
        };
      }.width('100%');
    }.width('100%');
  }

  private inputAllowed(): boolean {
    return this.mounted && this.appForeground && this.inputEnabled && this.inputCurrent?.() !== false;
  }

  private actionBusinessAllowed(mutation: boolean): boolean {
    return !this.snapshot.busy &&
      (!mutation || (this.snapshot.ruleMutation?.blocked !== true && this.snapshot.receipt?.receipt.confirmation !== 'unknown'));
  }

  private actionAllowed(mutation: boolean): boolean {
    return this.inputAllowed() && this.actionBusinessAllowed(mutation);
  }

  private confirmDelete(title: string, message: string, onConfirm: () => void): void {
    if (!this.actionAllowed(true)) return;
    const opening = this.draftOpening;
    const isCurrent = (): boolean => this.mounted && this.draftOpening === opening && this.actionAllowed(true);
    try {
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
    } catch (_error) { /* Detached UIContext or native alert failure must not crash click handler. */ }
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

  private clearEditingTargets(): void {
    this.editingReplaceId = -1;
    this.editingTxtId = -1;
    this.editingDictOriginalName = '';
    this.editingSubId = -1;
  }

  private openNewEditor(kind: RulesTabKind): void {
    this.clearEditingTargets();
    this.editorKind = kind;
    this.editorSeed = { revision: ++this.editorSeedSerial, kind };
    this.editorOpen = true;
  }

  private closeEditor(): void {
    this.editorOpen = false;
    this.clearEditingTargets();
    this.editorSeed = { revision: ++this.editorSeedSerial, kind: this.editorKind };
  }

  private openEditReplace(rule: ManagedReplaceRule): void {
    this.clearEditingTargets();
    this.editorKind = 'replace';
    this.editingReplaceId = rule.id;
    this.editorSeed = { revision: ++this.editorSeedSerial, kind: 'replace', replaceRule: rule };
    this.editorOpen = true;
  }

  private openEditTxt(rule: ManagedTxtTocRule): void {
    this.clearEditingTargets();
    this.editorKind = 'txt';
    this.editingTxtId = rule.id;
    this.editorSeed = { revision: ++this.editorSeedSerial, kind: 'txt', txtRule: rule };
    this.editorOpen = true;
  }

  private openEditDict(rule: ManagedDictRule): void {
    this.clearEditingTargets();
    this.editorKind = 'dict';
    this.editingDictOriginalName = rule.name;
    this.editorSeed = { revision: ++this.editorSeedSerial, kind: 'dict', dictRule: rule };
    this.editorOpen = true;
  }

  private openEditSubscription(rule: ManagedRuleSubscription): void {
    this.clearEditingTargets();
    this.editorKind = 'subscription';
    this.editingSubId = rule.id;
    this.editorSeed = { revision: ++this.editorSeedSerial, kind: 'subscription', subscription: rule };
    this.editorOpen = true;
  }

  private optionalText(raw: string): string | undefined {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  private submitReplaceForm(form: RulesEditorReplaceFormState): string {
    if (form.name.trim().length === 0) return '请填写替换规则名称';
    if (form.pattern.length === 0) return '请填写查找表达式';
    const order = parseRulesIntegerDraft(form.orderText);
    if (order === undefined) return '排序必须为有效整数';
    const timeoutMs = parseRulesIntegerDraft(form.timeoutMsText);
    if (timeoutMs === undefined || timeoutMs <= 0) return '正则超时必须为大于 0 的整数（毫秒）';
    if (!form.scopeContent && !form.scopeTitle && !form.scopeSource) return '请至少选择一个作用范围';
    const draft: ReplaceRuleDraft = {
      name: form.name,
      pattern: form.pattern,
      replacement: form.replacement,
      scopeTitle: form.scopeTitle,
      scopeSource: form.scopeSource,
      scopeContent: form.scopeContent,
      isEnabled: form.isEnabled,
      isRegex: form.isRegex,
      timeoutMillisecond: timeoutMs,
      order,
    };
    const group = this.optionalText(form.group);
    const scope = this.optionalText(form.scope);
    const excludeScope = this.optionalText(form.excludeScope);
    if (group !== undefined) draft.group = group;
    if (scope !== undefined) draft.scope = scope;
    if (excludeScope !== undefined) draft.excludeScope = excludeScope;
    if (form.id >= 0) {
      draft.id = form.id;
      const existing = this.currentReplace(form.id);
      if (existing !== undefined && !isReplaceRuleDraftChanged(existing, draft)) return '内容未修改';
    }
    this.onSaveReplace(draft);
    return '';
  }

  private submitTxtForm(form: RulesEditorTxtFormState): string {
    if (form.name.trim().length === 0) return '请填写 TXT 规则名称';
    if (form.rule.trim().length === 0) return '请填写章节标题正则';
    const serialNumber = parseRulesIntegerDraft(form.orderText);
    if (serialNumber === undefined) return '序号必须为有效整数';
    const draft: TxtTocRuleDraft = {
      name: form.name,
      rule: form.rule,
      example: form.example,
      enable: form.enable,
      serialNumber,
    };
    if (form.id >= 0) {
      draft.id = form.id;
      const existing = this.currentTxt(form.id);
      if (existing !== undefined && !isTxtTocRuleDraftChanged(existing, draft)) return '内容未修改';
    }
    this.onSaveTxtToc(draft);
    return '';
  }

  private submitDictForm(form: RulesEditorDictFormState): string {
    if (form.name.trim().length === 0) return '字典名称不能为空';
    if (form.urlRule.trim().length === 0) return '请填写字典 URL 规则';
    const sortNumber = parseRulesIntegerDraft(form.orderText);
    if (sortNumber === undefined) return '排序必须为有效整数';
    const draft: DictRuleDraft = {
      name: form.editingOriginalName.length > 0 ? form.editingOriginalName : form.name,
      urlRule: form.urlRule,
      showRule: form.showRule,
      enabled: form.enabled,
      sortNumber,
    };
    if (form.editingOriginalName.length > 0) {
      const existing = this.currentDict(form.editingOriginalName);
      if (existing !== undefined && !isDictRuleDraftChanged(existing, draft)) return '内容未修改';
    }
    this.onSaveDict(draft);
    return '';
  }

  private submitSubscriptionForm(form: RulesEditorSubscriptionFormState): string {
    if (form.name.trim().length === 0) return '规则订阅名称不能为空';
    const trimmedUrl = form.url.trim().toLowerCase();
    if (!trimmedUrl.startsWith('https://') && !trimmedUrl.startsWith('http://')) {
      return '订阅 URL 必须以 http:// 或 https:// 开头';
    }
    const customOrder = parseRulesIntegerDraft(form.orderText);
    if (customOrder === undefined) return '排序必须为有效整数';
    const draft: RuleSubscriptionDraft = {
      name: form.name,
      url: form.url,
      type: this.requireSubscriptionType(form.subType),
      autoUpdate: form.autoUpdate,
      customOrder,
      update: form.update,
    };
    if (form.id >= 0) {
      draft.id = form.id;
      const existing = this.currentSubscription(form.id);
      if (existing !== undefined && !isRuleSubscriptionDraftChanged(existing, draft)) return '内容未修改';
    }
    this.onSaveSubscription(draft);
    return '';
  }

  private requireSubscriptionType(value: number): 0 | 1 | 2 {
    if (value === 0 || value === 1 || value === 2) return value;
    return 0;
  }
}
