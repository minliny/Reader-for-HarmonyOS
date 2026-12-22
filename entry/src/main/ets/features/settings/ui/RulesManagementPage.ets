import type { JsonImportFocusTargets } from '../../../app/composition/JsonImportPresentation';
import { parseRulesIntegerDraft, type DictRuleDraft, type ManagedDictRule, type ManagedReplaceRule, type ManagedRuleSubscription,
  type ManagedTxtTocRule, type ReplaceRuleDraft, type RuleSourceChange, type RuleSourceSubscriptionPreview, type RuleSubscriptionDraft,
  type RuleSubscriptionType, type TxtTocRuleDraft } from '../../../common/RulesManagementContracts';
import { diffKeyedList } from '../../../ui/foundation/ReaderKeyedListDiff';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderSecondaryChrome, type ReaderSecondaryAction } from '../../../ui/chrome/ReaderSecondaryChrome';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import type { ReaderButtonLayout } from '../../../ui/controls/ReaderControlSpecs';
import { readerReadableFontScale, shouldStackRulesBundleActions } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderSegmentedControl } from '../../../ui/controls/ReaderSegmentedControl';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderEditingScrollBinding } from '../../../ui/layout/ReaderEditingScrollBinding';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { DialogActionView, ReaderDialogSurface, readerDialogCardTransition, readerDialogScrollableBodyMaxHeight,
  readerDialogScrimTransition } from '../../../ui/surfaces/ReaderDialogSurface';
import { emptyRulesManagementSnapshot, projectRulesPageMessage, projectRulesRecoveryNotice, rulesListWriteBlocked, RulesManagementPresentation,
  type RulesManagementSnapshot } from '../presentation/RulesManagementPresentation';
import { RULES_MANAGEMENT_SETTINGS_ACTION_ID } from '../presentation/SettingsNavigationItems';

type RulesTab = 'replace' | 'txt' | 'dict' | 'subscription';
const TABS: RulesTab[] = ['replace', 'txt', 'dict', 'subscription'];
const LABELS: string[] = ['替换', '目录', '词典', '订阅'];
interface RuleRow {
  key: string;
  name: string;
  detail: string;
  replace?: ManagedReplaceRule;
  txt?: ManagedTxtTocRule;
  dict?: ManagedDictRule;
  sub?: ManagedRuleSubscription;
}

interface RuleRowEntry {
  readonly key: string;
  readonly renderKey: string;
  readonly signature: string;
  readonly row: RuleRow;
  readonly enabled: boolean;
}

function ruleRowEnabled(row: RuleRow): boolean {
  if (row.replace !== undefined) return row.replace.isEnabled;
  if (row.txt !== undefined) return row.txt.enable;
  if (row.dict !== undefined) return row.dict.enabled;
  if (row.sub !== undefined) return row.sub.autoUpdate;
  return false;
}

class RulesRowDataSource extends ReaderArrayDataSource<RuleRowEntry> {
  private revisions: Map<string, number> = new Map<string, number>();

  sync(nextRows: readonly RuleRow[]): void {
    const prevByKey = new Map<string, RuleRowEntry>();
    const oldKeys: string[] = [];
    for (const entry of this.rows) {
      prevByKey.set(entry.key, entry);
      oldKeys.push(entry.key);
    }
    const next: RuleRowEntry[] = [];
    const nextKeys: string[] = [];
    const changedKeys = new Set<string>();
    const nextRevisions = new Map<string, number>();
    const renderKeys = new Map<string, string>();
    for (const row of nextRows) {
      const enabled = ruleRowEnabled(row);
      const signature = JSON.stringify([row.name, row.detail, enabled, row.replace, row.txt, row.dict, row.sub]);
      const prev = prevByKey.get(row.key);
      const changed = prev !== undefined && prev.signature !== signature;
      if (changed) changedKeys.add(row.key);
      const revision = prev === undefined ? 0 : (changed ? (this.revisions.get(row.key) ?? 0) + 1 : (this.revisions.get(row.key) ?? 0));
      nextRevisions.set(row.key, revision);
      const renderKey = `${row.key}#${revision}`;
      renderKeys.set(row.key, renderKey);
      next.push({ key: row.key, renderKey, signature, row, enabled });
      nextKeys.push(row.key);
    }
    const ops = diffKeyedList(oldKeys, nextKeys, changedKeys, renderKeys);
    if (ops.length === 0) return;
    this.revisions = nextRevisions;
    this.rows = next;
    this.notifyDiff(ops);
  }
}

@Component
struct RuleManagementRow {
  @Prop entry: RuleRowEntry;
  @Prop scheme: string = 'day';
  @Prop identity: string = '';
  @Prop busy: boolean = false;
  onEdit: (row: RuleRow) => void = (_row: RuleRow): void => {};
  onToggle: (row: RuleRow, next: boolean) => void = (_row: RuleRow, _next: boolean): void => {};
  onRefreshSub: (row: RuleRow) => void = (_row: RuleRow): void => {};
  onDelete: (row: RuleRow) => void = (_row: RuleRow): void => {};

  build() {
    Column({ space: 6 }) {
      ReaderFormRow({
        label: this.entry.row.name,
        secondaryText: this.entry.row.detail,
        showTopDivider: false,
        disclosure: true,
        actionEnabled: !this.busy,
        onLabelAction: (): void => this.onEdit(this.entry.row),
      }) {
        ReaderToggle({
          value: this.entry.enabled,
          accessibilityLabel: this.entry.row.sub !== undefined ? `${this.entry.row.name} 自动更新` : `${this.entry.row.name} 启用`,
          inputIdentity: `rules-row:${this.identity}:${this.entry.key}`,
          actionEnabled: !this.busy,
          isBusy: this.busy,
          onToggle: (next: boolean): void => this.onToggle(this.entry.row, next),
        });
      }
      Row({ space: 8 }) {
        if (this.entry.row.sub !== undefined && this.entry.row.sub.type !== 1) {
          ReaderButton({ scheme: this.scheme, variant: 'tonal', label: '更新', visualSize: 'small',
            actionEnabled: !this.busy,
            onAction: (): void => this.onRefreshSub(this.entry.row) });
        }
        ReaderButton({ scheme: this.scheme, variant: 'danger', label: '删除', visualSize: 'small',
          actionEnabled: !this.busy,
          onAction: (): void => this.onDelete(this.entry.row) });
      }.width('100%').justifyContent(FlexAlign.End).padding({ left: 16, right: 16, bottom: 10 });
    }
      .width('100%').borderRadius(14)
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
      .margin({ bottom: 8 });
  }
}

@Component
struct RulesDraftField {
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop text: string = '';
  @Prop locked: boolean = false;
  @Prop draftTicket: number = 0;
  @Prop editorOpen: boolean = false;
  editingHost: ReaderEditingVisibility | undefined = undefined;
  canWrite: () => boolean = (): boolean => false;
  onValueChange: (value: string) => void = (_value: string): void => {};

  build() {
    ReaderFormField({ scheme: this.scheme, editingHost: this.editingHost, text: this.text, placeholder: this.label,
      fieldAccessibilityLabel: this.label, isEditable: !this.locked, inputIdentity: `rules-draft:${this.draftTicket}:${this.label}`,
      onTextChange: (value: string): void => { if (!this.locked && this.editorOpen && this.canWrite()) this.onValueChange(value); } });
  }
}

@Component
struct RulesDraftToggleRow {
  @Prop label: string = '';
  @Prop value: boolean = false;
  @Prop draftTicket: number = 0;
  canWrite: () => boolean = (): boolean => false;
  onValueChange: (value: boolean) => void = (_value: boolean): void => {};

  build() {
    ReaderFormRow({ label: this.label, actionEnabled: this.canWrite(),
      onLabelAction: (): void => { if (this.canWrite()) this.onValueChange(!this.value); } }) {
      ReaderToggle({ value: this.value, actionEnabled: this.canWrite(), accessibilityLabel: this.label, inputIdentity: `rules-draft:${this.draftTicket}:${this.label}`,
        onToggle: (next: boolean): void => { if (this.canWrite()) this.onValueChange(next); } });
    };
  }
}

@Component
struct RulesEditorDialogShell {
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @Prop containerWidthVp: number = 0;
  @Prop containerHeightVp: number = 0;
  @Prop title: string = '';
  @Prop busy: boolean = false;
  @Prop blocked: boolean = false;
  @Prop scrollNativeId: string = '';
  scroller: Scroller = new Scroller();
  onClose: () => void = (): void => {};
  onSave: () => void = (): void => {};
  onScrollAppeared: () => void = (): void => {};
  onScrollDisappeared: () => void = (): void => {};
  onScrollChanged: () => void = (): void => {};
  @BuilderParam body: () => void = this.emptyBody;
  @Builder private emptyBody() {}

  private bodyMaxHeight(): number | undefined {
    if (this.metricsRevision < 0 || this.containerHeightVp <= 0) return undefined;
    return readerDialogScrollableBodyMaxHeight('json-import', this.containerHeightVp,
      readerReadableFontScale(readerWindowMetrics().systemFontScale), 2, this.containerWidthVp);
  }

  @Builder private scrollableBody() {
    Scroll(this.scroller) {
      this.body();
    }
    .id(this.scrollNativeId.length > 0 ? this.scrollNativeId : undefined)
    .width('100%')
    .constraintSize({ maxHeight: this.bodyMaxHeight() })
    .scrollBar(BarState.Auto)
    .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST })
    .onAppear((): void => this.onScrollAppeared())
    .onDisAppear((): void => this.onScrollDisappeared())
    .onAreaChange((): void => this.onScrollChanged());
  }

  build() {
    ReaderDialogSurface({ specId: 'json-import', containerWidthVp: this.containerWidthVp, title: this.title,
      showCloseButton: true, closeEnabled: !this.busy, onClose: this.onClose,
      actions: [new DialogActionView('cancel', '取消', 'default', !this.busy, true),
        new DialogActionView('save', '保存', 'primary', !this.busy && !this.blocked)],
      onAction: (id: string): void => { if (id === 'save') this.onSave(); else this.onClose(); },
      body: (): void => { this.scrollableBody(); } });
  }
}

@Component
struct RulesPreviewDialog {
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @Prop containerWidthVp: number = 0;
  @Prop containerHeightVp: number = 0;
  @Prop @Watch('syncChanges') preview: RuleSourceSubscriptionPreview;
  private readonly changes = new ReaderArrayDataSource<RuleSourceChange>();
  @Prop selected: string[] = [];
  @Prop busy: boolean = false;
  @Prop applyEnabled: boolean = true;
  @Prop message: string = '';
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop identity: string = '';
  canWrite: () => boolean = (): boolean => false;
  onClose: () => void = (): void => {};
  onApply: () => void = (): void => {};
  onSelectSource: (id: string, enabled: boolean) => void = (_id: string, _enabled: boolean): void => {};

  aboutToAppear(): void { this.syncChanges(); }

  private syncChanges(): void {
    this.changes.syncRows(this.preview.changes, (change: RuleSourceChange): string => change.sourceId,
      (prev: RuleSourceChange, next: RuleSourceChange): boolean => prev.name !== next.name || prev.kind !== next.kind);
  }

  build() {
    ReaderDialogSurface({ specId: 'rules-subscription-preview', containerWidthVp: this.containerWidthVp,
      title: this.preview.targetKind === 'replaceRule' ? '确认替换规则订阅更新' : '确认书源订阅更新',
      showCloseButton: true, closeEnabled: !this.busy, onClose: this.onClose,
      actions: [new DialogActionView('cancel', '取消', 'default', !this.busy, true),
        new DialogActionView('apply', this.selected.length > 0 ? `应用（${this.selected.length} 项）` : '仅同步时间戳', 'primary', !this.busy && this.applyEnabled)],
      onAction: (id: string): void => {
        if (id === 'apply' && this.applyEnabled && this.canWrite()) this.onApply();
        else if (id === 'cancel') this.onClose();
      }, body: (): void => { this.previewRows(); } });
  }

  @Builder
  private previewRows() {
    List() {
      if (this.message.length > 0) {
        ListItem() { Text(this.message).fontColor(readerAppColor('TOK_MUTED', this.scheme)).width('100%'); }
      }
      LazyForEach(this.changes, (change: RuleSourceChange): void => {
        ListItem() {
          ReaderFormRow({ label: change.name, secondaryText: this.changeLabel(change.kind) }) {
            if (change.kind === 'added' || change.kind === 'update') {
              ReaderToggle({ value: this.selected.includes(change.sourceId), accessibilityLabel: change.name,
                actionEnabled: !this.busy,
                inputIdentity: `rules-preview:${this.identity}:${this.preview.planId}:${change.sourceId}`,
                onToggle: (value: boolean): void => this.onSelectSource(change.sourceId, value) });
            }
          };
        }
      }, (change: RuleSourceChange): string => this.changes.renderKey(change));
    }.width('100%').constraintSize({ maxHeight: this.previewMaxHeight() })
      .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
  }

  private previewMaxHeight(): number | undefined {
    if (this.metricsRevision < 0 || this.containerHeightVp <= 0) return undefined;
    return readerDialogScrollableBodyMaxHeight('rules-subscription-preview', this.containerHeightVp,
      readerReadableFontScale(readerWindowMetrics().systemFontScale), 2, this.containerWidthVp);
  }

  private changeLabel(kind: string): string {
    switch (kind) {
      case 'added': return '新增';
      case 'update': return '可更新';
      case 'conflict': return '有本地冲突';
      case 'removedRemote': return '远端已移除';
      case 'localOnly': return '仅本地';
      default: return '未变化';
    }
  }
}

export function rulesManagementImportFocus(identity: string, embeddedWide: boolean = false): JsonImportFocusTargets {
  return { preferred: `reader-rules-import:${identity}`,
    fallback: embeddedWide ? RULES_MANAGEMENT_SETTINGS_ACTION_ID : `reader-rules-back:${identity}` };
}

@Component
export struct RulesManagementSurface {
  @ObjectLink @Watch('capturePaint') presentation: RulesManagementPresentation;
  @Prop inputEnabled: boolean = true;
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  @Prop @Watch('capturePaint') identity: string = '';
  @Prop @Watch('capturePaint') activeRootLane: boolean = false;
  @State private snapshot: RulesManagementSnapshot = emptyRulesManagementSnapshot();
  @State private paintIdentity: string = '';
  private mounted: boolean = false;
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string, blocksSettingsSwitch?: () => boolean) => void =
    (_handler: (() => boolean) | undefined, _identity: string, _blocks?: () => boolean): void => {};
  onBack: () => void = (): void => {};
  onImport: (identity: string) => void = (_identity: string): void => {};

  aboutToAppear(): void {
    this.mounted = true;
    this.paintIdentity = this.identity;
    this.capturePaint();
  }
  aboutToDisappear(): void { this.mounted = false; }

  private capturePaint(): void {
    // Only the foreground root tab may reuse this surface for a new opening.
    const identity = this.activeRootLane ? this.identity : this.paintIdentity;
    if (!this.mounted || this.presentation.identity !== identity || this.presentation.operations(identity) === undefined) return;
    this.paintIdentity = identity;
    this.snapshot = this.presentation.snapshot;
  }

  build() {
    ForEach([this.paintIdentity], (identity: string): void => {
      RulesManagementPage({ snapshot: this.snapshot, identity, embeddedWide: this.embeddedWide,
        headerTopSafeInset: this.headerTopSafeInset, secondaryChrome: this.secondaryChrome, inputEnabled: this.inputEnabled,
        actions: (): RulesManagementPresentation | undefined => this.presentation.inputOperations(identity),
        onTemporaryBackBridge: this.onTemporaryBackBridge, onBack: this.onBack, onImport: this.onImport });
    }, (identity: string): string => identity);
  }
}

@Component
export struct RulesManagementPage {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @Prop @Watch('onSnapshot') snapshot: RulesManagementSnapshot;
  @Prop @Watch('identityChanged') identity: string = '';
  @Prop embeddedWide: boolean = false;
  @Prop inputEnabled: boolean = true;
  @Prop headerTopSafeInset: number = 0;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @State private tab: RulesTab = 'replace';
  @State private query: string = '';
  @State private rowCount: number = 0;
  @State private editor: boolean = false;
  @State private submitting: boolean = false;
  @State private draftTicket: number = 0;
  @State private draftError: string = '';
  @State private name: string = '';
  @State private detail: string = '';
  @State private output: string = '';
  @State private order: string = '0';
  @State private group: string = '';
  @State private scope: string = '';
  @State private exclude: string = '';
  @State private timeout: string = '3000';
  @State private draftEnabled: boolean = true;
  @State private regex: boolean = false;
  @State private titleScope: boolean = false;
  @State private sourceScope: boolean = false;
  @State private chapterScope: boolean = true;
  @State private subType: RuleSubscriptionType = 0;
  @State private selected: string[] = [];
  @State private widthVp: number = 0;
  @State private heightVp: number = 0;
  @State private dialogWidthVp: number = 0;
  @State private dialogHeightVp: number = 0;
  @State private originX: number = -1;
  @State private originY: number = -1;
  private mounted: boolean = false;
  private registeredBridgeIdentity: string = '';
  private original: RuleRow | undefined;
  private previewPlan: string = '';
  private previewSubscriptionId: number = -1;
  private previewReadGeneration: number = -1;
  private readonly rows: RulesRowDataSource = new RulesRowDataSource();
  private readonly alerts: ReaderNativeAlertOwner = new ReaderNativeAlertOwner();
  private readonly listScroller: Scroller = new Scroller();
  private scrollResetRequest: number = 0;
  private readonly viewportScroller: Scroller = new Scroller();
  private readonly editorScroller: Scroller = new Scroller();
  private readonly editing: ReaderEditingVisibility = new ReaderEditingVisibility();
  private readonly editorScroll: ReaderEditingScrollBinding = new ReaderEditingScrollBinding();
  actions: () => RulesManagementPresentation | undefined = (): RulesManagementPresentation | undefined => undefined;
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string, blocksSettingsSwitch?: () => boolean) => void =
    (_handler: (() => boolean) | undefined, _identity: string, _blocks?: () => boolean): void => {};
  onBack: () => void = (): void => {};
  onImport: (identity: string) => void = (_identity: string): void => {};

  aboutToAppear(): void { this.mounted = true; this.registerBackBridge(); this.onSnapshot(); }
  aboutToDisappear(): void {
    this.unregisterBackBridge();
    this.mounted = false;
    this.scrollResetRequest += 1;
    this.alerts.retire();
  }
  private identityChanged(): void {
    this.scrollResetRequest += 1;
    if (this.mounted) this.registerBackBridge();
  }
  private registerBackBridge(): void {
    const next = this.identity;
    if (this.registeredBridgeIdentity === next) return;
    this.unregisterBackBridge();
    if (next.length === 0) return;
    this.registeredBridgeIdentity = next;
    this.onTemporaryBackBridge((): boolean => this.consumeTemporaryBack(), next,
      (): boolean => this.editor || this.snapshot.preview !== undefined || this.snapshot.busy || this.submitting);
  }
  private unregisterBackBridge(): void {
    if (this.registeredBridgeIdentity.length === 0) return;
    this.onTemporaryBackBridge(undefined, this.registeredBridgeIdentity);
    this.registeredBridgeIdentity = '';
  }
  private consumeTemporaryBack(): boolean {
    if (!this.current()) return false;
    if (this.snapshot.busy || this.submitting) return true;
    if (this.editor || this.snapshot.preview !== undefined) {
      this.closeDialog();
      return true;
    }
    return false;
  }
  private current(writing: boolean = false): boolean {
    return this.mounted && this.inputEnabled && this.actions() !== undefined &&
      (!writing || !this.snapshot.busy && !this.submitting && !rulesListWriteBlocked(this.snapshot));
  }
  private onSnapshot(): void {
    if (!this.mounted) return;
    this.refreshRows();
    const preview = this.snapshot.preview;
    if (preview === undefined) {
      if (this.previewPlan.length > 0 || this.selected.length > 0) {
        this.previewPlan = '';
        this.previewSubscriptionId = -1;
        this.previewReadGeneration = -1;
        this.selected = [];
      }
      return;
    }
    if (preview.planId !== this.previewPlan) {
      this.previewPlan = preview.planId;
      this.previewSubscriptionId = preview.subscriptionId;
      this.previewReadGeneration = this.snapshot.readGeneration ?? 0;
      this.selected = preview.changes.filter((change: RuleSourceChange): boolean => change.kind === 'added' || change.kind === 'update')
        .map((change: RuleSourceChange): string => change.sourceId);
    } else {
      const eligible = new Set<string>(
        preview.changes
          .filter((change: RuleSourceChange): boolean => change.kind === 'added' || change.kind === 'update')
          .map((change: RuleSourceChange): string => change.sourceId),
      );
      const filtered = this.selected.filter((id: string): boolean => eligible.has(id));
      if (filtered.length !== this.selected.length) {
        this.selected = filtered;
      }
    }
  }
  private refreshRows(): void {
    let rows: RuleRow[] = [];
    if (this.tab === 'replace') rows = this.snapshot.replaceRules.map((rule: ManagedReplaceRule): RuleRow =>
      ({ key: `replace:${rule.id}`, name: rule.name, detail: rule.pattern, replace: rule }));
    else if (this.tab === 'txt') rows = this.snapshot.txtTocRules.map((rule: ManagedTxtTocRule): RuleRow =>
      ({ key: `txt:${rule.id}`, name: rule.name, detail: rule.rule, txt: rule }));
    else if (this.tab === 'dict') rows = this.snapshot.dictRules.map((rule: ManagedDictRule): RuleRow =>
      ({ key: `dict:${rule.name}`, name: rule.name, detail: rule.urlRule, dict: rule }));
    else rows = this.snapshot.subscriptions.map((sub: ManagedRuleSubscription): RuleRow =>
      ({ key: `sub:${sub.id}`, name: sub.name, detail: sub.url, sub }));
    const query = this.query.trim().toLowerCase();
    if (query.length > 0) rows = rows.filter((row: RuleRow): boolean =>
      `${row.name} ${row.detail} ${row.replace?.group ?? ''} ${row.txt?.example ?? ''}`.toLowerCase().includes(query));
    this.rowCount = rows.length;
    this.rows.sync(rows);
  }
  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderStandardPage({ variant: 'management', floatingHeader: true, embeddedWide: this.embeddedWide,
        secondaryChrome: this.secondaryChrome,
        headerTopSafeInset: this.headerTopSafeInset, scrollOwner: 'native-list', scroller: this.listScroller,
        scrollResetKey: this.tab,
        onNativeListUserScroll: (): void => { this.scrollResetRequest += 1; },
        boundedOverlayVisible: !this.editor && this.snapshot.preview === undefined && this.hasRecovery(),
        boundedOverlayContent: (): void => { this.recoveryNotice(); },
        header: (): void => { this.pageHeader(); }, nativeListItems: (): void => { this.pageListItems(); } })
        .hitTestBehavior(this.editor || this.snapshot.preview !== undefined ? HitTestMode.None : HitTestMode.Default)
        .accessibilityLevel(this.editor || this.snapshot.preview !== undefined ? 'no-hide-descendants' : 'auto');
      if (this.editor || this.snapshot.preview !== undefined) {
        ReaderDialogHost({ scrimRole: 'modal', host: this.dialogBounds(), scroller: this.viewportScroller,
          dismissible: !this.snapshot.busy && !this.submitting,
          overlayChromeToken: `rules-dialog:${this.identity}`, overlayChromeOwner: 'rules-management',
          scrimTransition: readerDialogScrimTransition(this.reduceMotion),
          cardTransition: readerDialogCardTransition(this.reduceMotion),
          viewportNativeId: this.editor ? '' : this.editorScroll.id, onDismiss: (): void => this.closeDialog(),
          onViewportChange: (widthVp: number, heightVp: number): void => {
            if (Math.abs(widthVp - this.dialogWidthVp) > 0.1 || Math.abs(heightVp - this.dialogHeightVp) > 0.1) {
              this.dialogWidthVp = widthVp;
              this.dialogHeightVp = heightVp;
            }
          },
          onScrollAppeared: (): void => { if (!this.editor) this.editorScroll.mount(this.getUIContext(), this.editing, this.viewportScroller); },
          onScrollDisappeared: (): void => { if (!this.editor) this.editorScroll.unmount(); },
          onScrollChanged: (): void => { if (!this.editor) this.editing.refresh(); },
          content: (width: number, height: number): void => { this.dialog(width, height); } });
      }
    }.width('100%').height('100%').onAreaChange((_old: Area, next: Area): void => {
      this.widthVp = readerPageAreaLength(next.width);
      this.heightVp = readerPageAreaLength(next.height);
      this.originX = readerPageAreaLength(next.globalPosition.x);
      this.originY = readerPageAreaLength(next.globalPosition.y);
    });
  }
  private dialogBounds(): ReaderRectVp | undefined {
    if (!(this.widthVp > 0 && this.heightVp > 0)) return undefined;
    return new ReaderRectVp(this.originX, this.originY, this.widthVp, this.heightVp);
  }
  @Builder private pageHeader() {
    PageBackBar({ title: '规则与订阅', floating: true, centered: true, showBack: !this.embeddedWide,
      secondaryChrome: this.secondaryChrome, secondaryActions: this.headerActions(), embeddedWide: this.embeddedWide,
      secondaryHeaderCovered: this.editor || this.snapshot.preview !== undefined,
      balancedCenteredSlots: !this.embeddedWide, paneOriginX: this.embeddedWide ? this.originX : -1,
      paneWidthVp: this.embeddedWide ? this.widthVp : -1, backFocusId: rulesManagementImportFocus(this.identity).fallback,
      trailingWidthVp: 56, onBack: (): void => { if (this.current() && !this.consumeTemporaryBack()) this.onBack(); },
      trailing: (): void => { this.trailingAction(); } });
  }
  private canAddRule(): boolean {
    return this.inputEnabled && !this.snapshot.busy && !this.submitting &&
      !rulesListWriteBlocked(this.snapshot) && !this.editor && this.snapshot.preview === undefined;
  }
  private headerActions(): ReaderSecondaryAction[] {
    return [{ label: '新增', id: 'reader-rules-add', symbol: readerUiSymbol('plus'),
      enabled: this.canAddRule(),
      onAction: (): void => { if (this.canAddRule()) this.openEditor(); } }];
  }
  @Builder private trailingAction() {
    ReaderButton({ scheme: this.scheme, variant: 'primary', visualSize: 'small', label: '新增',
      actionEnabled: this.canAddRule(),
      onAction: (): void => this.openEditor() });
  }
  @Builder private ruleBundleActions(layout: ReaderButtonLayout) {
    ReaderButton({ scheme: this.scheme, variant: 'tonal', visualSize: 'medium', layout: layout, label: '导入规则包',
      focusId: rulesManagementImportFocus(this.identity).preferred,
      actionEnabled: !this.snapshot.busy && !rulesListWriteBlocked(this.snapshot),
      onAction: (): void => { if (this.current(true)) this.onImport(this.identity); } });
    ReaderButton({ scheme: this.scheme, variant: 'tonal', visualSize: 'medium', layout: layout, label: '导出规则包',
      actionEnabled: !this.snapshot.busy,
      onAction: (): void => { if (this.current()) this.actions()?.exportBundle(this.identity); } });
  }
  @Builder private pageListItems() {
    ListItem() {
      Column({ space: 10 }) {
        ReaderSegmentedControl({ options: LABELS, optionIds: TABS, controlWidth: -1,
          selectedIndex: TABS.indexOf(this.tab), inputIdentity: `rules-tab:${this.identity || 'default'}`,
          accessibilityLabel: '规则类型',
          onSelect: (index: number): void => {
            const tab = TABS[index];
            if (!this.current() || tab === undefined || tab === this.tab) return;
            this.tab = tab;
            this.refreshRows();
            const request = ++this.scrollResetRequest;
            const identity = this.identity;
            const ui = this.getUIContext();
            ui.postFrameCallback(new ReaderPostLayoutFrame(ui, (): void => {
              if (this.current() && this.scrollResetRequest === request && this.identity === identity && this.tab === tab) {
                this.listScroller.scrollEdge(Edge.Top);
              }
            }));
          } });
        ReaderFormField({ scheme: this.scheme, text: this.query, placeholder: '搜索规则和订阅',
          onTextChange: (query: string): void => { if (this.current()) { this.query = query; this.refreshRows(); } } });
        if (shouldStackRulesBundleActions(this.widthVp, readerReadableFontScale(this.systemFontScale))) {
          Column({ space: 8 }) {
            this.ruleBundleActions('full');
          }.width('100%');
        } else {
          Row({ space: 8 }) {
            this.ruleBundleActions('equal');
          }.width('100%');
        }
      }.width('100%');
    };
    if (projectRulesPageMessage(this.snapshot).length > 0) {
      ListItem() { Text(projectRulesPageMessage(this.snapshot)).fontColor(readerAppColor('TOK_MUTED', this.scheme)).width('100%'); };
    }
    if (this.rowCount === 0) {
      ListItem() {
        ReaderPageState({ padded: false, loading: this.snapshot.busy, message: this.snapshot.busy ? '正在读取规则' : '暂无匹配的规则或订阅' })
          .padding({ top: 16, bottom: 16 });
      };
    }
    LazyForEach(this.rows, (entry: RuleRowEntry): void => {
      ListItem() {
        RuleManagementRow({
          entry,
          scheme: this.scheme,
          identity: this.identity,
          busy: this.snapshot.busy || this.submitting || rulesListWriteBlocked(this.snapshot),
          onEdit: (target: RuleRow): void => this.openEditor(target),
          onToggle: (target: RuleRow, next: boolean): void => this.toggleRow(target, next),
          onRefreshSub: (target: RuleRow): void => this.refreshSubscription(target),
          onDelete: (target: RuleRow): void => this.confirmDelete(target),
        });
      };
    }, (entry: RuleRowEntry): string => entry.renderKey);
  }
  private hasRecovery(): boolean { return this.snapshot.failed || this.snapshot.mutation?.blocked === true; }
  @Builder private recoveryNotice() {
    ReaderRecoveryNotice({
      view: projectRulesRecoveryNotice(this.snapshot).view,
      tag: projectRulesRecoveryNotice(this.snapshot).tag,
      actionLabel: projectRulesRecoveryNotice(this.snapshot).actionLabel,
      busy: projectRulesRecoveryNotice(this.snapshot).primaryBusy,
      secondaryBusy: projectRulesRecoveryNotice(this.snapshot).secondaryBusy,
      actionEnabled: projectRulesRecoveryNotice(this.snapshot).actionEnabled,
      secondaryActionEnabled: projectRulesRecoveryNotice(this.snapshot).secondaryActionEnabled,
      secondaryActionLabel: projectRulesRecoveryNotice(this.snapshot).secondaryActionLabel,
      onReconcile: (generation: number): void => {
        if (!this.current()) return;
        if (projectRulesRecoveryNotice(this.snapshot).refreshOnly) void this.actions()?.refreshLists(this.identity, generation);
        else this.actions()?.reconcile(this.identity, false, generation);
      },
      onSecondaryAction: (generation: number): void => {
        if (this.current() && !projectRulesRecoveryNotice(this.snapshot).refreshOnly) {
          this.actions()?.reconcile(this.identity, true, generation);
        }
      },
    });
  }
  private toggleRow(row: RuleRow, next: boolean): void {
    const actions = this.actions();
    if (!this.current(true) || actions === undefined) return;
    if (row.replace !== undefined) {
      const rule = row.replace;
      void actions.saveReplaceRule({
        id: rule.id, name: rule.name, group: rule.group, pattern: rule.pattern, replacement: rule.replacement,
        scope: rule.scope, excludeScope: rule.excludeScope, scopeTitle: rule.scopeTitle, scopeSource: rule.scopeSource,
        scopeContent: rule.scopeContent, timeoutMillisecond: rule.timeoutMillisecond, isEnabled: next,
        isRegex: rule.isRegex, order: rule.order,
      }, this.identity);
    } else if (row.txt !== undefined) {
      const rule = row.txt;
      void actions.saveTxtTocRule({
        id: rule.id, name: rule.name, rule: rule.rule, example: rule.example, enable: next, serialNumber: rule.serialNumber,
      }, this.identity);
    } else if (row.dict !== undefined) {
      const rule = row.dict;
      void actions.saveDictRule({
        name: rule.name, urlRule: rule.urlRule, showRule: rule.showRule, enabled: next, sortNumber: rule.sortNumber,
      }, this.identity);
    } else if (row.sub !== undefined) {
      const sub = row.sub;
      void actions.saveRuleSubscription({
        id: sub.id, name: sub.name, url: sub.url, type: sub.type, autoUpdate: next, customOrder: sub.customOrder, update: sub.update,
      }, this.identity);
    }
  }
  private refreshSubscription(row: RuleRow): void {
    const sub = row.sub;
    if (this.current(true) && sub !== undefined) this.actions()?.refreshRuleSubscription(sub, this.identity);
  }
  private confirmDelete(row: RuleRow): void {
    if (!this.current(true)) return;
    try {
      this.alerts.present((options: ReaderNativeAlertOptions): void => this.getUIContext().showAlertDialog(options), 'confirmation', {
        title: '删除规则', message: `删除「${row.name}」？`, primaryButton: { value: '取消', action: (): void => {} },
        secondaryButton: { value: '删除', action: (): void => this.deleteRow(row), fontColor: readerAppColor('TOK_MESSAGE_DANGER', this.scheme) },
      }, (): boolean => this.current(true));
    } catch (_) { /* An expired route cannot perform the mutation. */ }
  }
  private deleteRow(row: RuleRow): void {
    const actions = this.actions();
    if (!this.current(true) || actions === undefined) return;
    if (row.replace !== undefined) actions.deleteReplaceRule(row.replace.id, this.identity);
    if (row.txt !== undefined) actions.deleteTxtTocRule(row.txt.id, this.identity);
    if (row.dict !== undefined) actions.deleteDictRule(row.dict.name, this.identity);
    if (row.sub !== undefined) actions.deleteRuleSubscription(row.sub.id, this.identity);
  }
  private openEditor(row?: RuleRow): void {
    if (!this.current(true)) return;
    const replace = row?.replace;
    const txt = row?.txt;
    const dict = row?.dict;
    const sub = row?.sub;
    this.original = row;
    this.draftError = '';
    this.name = row?.name ?? '';
    this.detail = row?.detail ?? '';
    this.output = replace?.replacement ?? txt?.example ?? dict?.showRule ?? '';
    this.order = String(replace?.order ?? txt?.serialNumber ?? dict?.sortNumber ?? sub?.customOrder ?? 0);
    this.draftEnabled = replace?.isEnabled ?? txt?.enable ?? dict?.enabled ?? sub?.autoUpdate ?? (this.tab !== 'subscription');
    this.group = replace?.group ?? '';
    this.scope = replace?.scope ?? '';
    this.exclude = replace?.excludeScope ?? '';
    this.timeout = String(replace?.timeoutMillisecond ?? 3000);
    this.regex = replace?.isRegex ?? false;
    this.titleScope = replace?.scopeTitle ?? false;
    this.sourceScope = replace?.scopeSource ?? false;
    this.chapterScope = replace?.scopeContent ?? true;
    this.subType = sub?.type ?? 0;
    this.draftTicket += 1;
    this.editor = true;
  }
  private closeDialog(): void {
    if (!this.current() || this.snapshot.busy || this.submitting) return;
    if (this.editor) { this.editor = false; this.draftError = ''; this.draftTicket += 1; }
    else this.actions()?.dismissSubscriptionPreview(this.identity);
  }
  @Builder private dialog(width: number, height: number) {
    if (this.editor) { this.editorDialog(width, height); }
    else if (this.snapshot.preview !== undefined) {
      RulesPreviewDialog({
        containerWidthVp: this.dialogWidthVp > 0 ? this.dialogWidthVp : width,
        containerHeightVp: this.dialogHeightVp > 0 ? this.dialogHeightVp : height,
        preview: this.snapshot.preview,
        message: this.snapshot.message,
        selected: this.selected,
        busy: this.snapshot.busy || this.submitting,
        applyEnabled: this.current(true),
        identity: this.identity,
        canWrite: (): boolean => this.current(true),
        onClose: (): void => this.closeDialog(),
        onApply: (): void => {
          this.actions()?.applySubscriptionPreview(this.selected.slice(), this.identity, {
            expectedPlanId: this.previewPlan,
            expectedReadGeneration: this.previewReadGeneration,
            expectedSubscriptionId: this.previewSubscriptionId,
          });
        },
        onSelectSource: (id: string, enabled: boolean): void => this.selectSource(id, enabled),
      });
    }
  }
  @Builder private editorDialog(width: number, height: number) {
    RulesEditorDialogShell({
      containerWidthVp: this.dialogWidthVp > 0 ? this.dialogWidthVp : width,
      containerHeightVp: this.dialogHeightVp > 0 ? this.dialogHeightVp : height,
      title: this.original === undefined ? '新增规则' : '编辑规则',
      busy: this.snapshot.busy || this.submitting,
      blocked: rulesListWriteBlocked(this.snapshot),
      scrollNativeId: this.editorScroll.id,
      scroller: this.editorScroller,
      onClose: (): void => this.closeDialog(),
      onSave: (): void => { void this.submit(); },
      onScrollAppeared: (): void => this.editorScroll.mount(this.getUIContext(), this.editing, this.editorScroller),
      onScrollDisappeared: (): void => this.editorScroll.unmount(),
      onScrollChanged: (): void => this.editing.refresh(),
      body: (): void => { this.editorFields(); },
    });
  }
  @Builder private editorFields() {
    Column({ space: 8 }) {
      if (this.draftError.length > 0) {
        Text(this.draftError).fontColor(readerAppColor('app.action.destructive', this.scheme)).width('100%');
      }
      RulesDraftField({ scheme: this.scheme, label: '名称', text: this.name,
        locked: this.tab === 'dict' && this.original !== undefined, draftTicket: this.draftTicket,
        editorOpen: this.editor, editingHost: this.editing, canWrite: (): boolean => this.current(true),
        onValueChange: (value: string): void => { this.name = value; this.draftError = ''; } });
      if (this.tab === 'replace') {
        RulesDraftField({ scheme: this.scheme, label: '匹配表达式', text: this.detail,
          draftTicket: this.draftTicket, editorOpen: this.editor, editingHost: this.editing,
          canWrite: (): boolean => this.current(true), onValueChange: (value: string): void => { this.detail = value; this.draftError = ''; } });
        RulesDraftField({ scheme: this.scheme, label: '替换内容', text: this.output,
          draftTicket: this.draftTicket, editorOpen: this.editor, editingHost: this.editing,
          canWrite: (): boolean => this.current(true), onValueChange: (value: string): void => { this.output = value; this.draftError = ''; } });
        RulesDraftField({ scheme: this.scheme, label: '分组', text: this.group,
          draftTicket: this.draftTicket, editorOpen: this.editor, editingHost: this.editing,
          canWrite: (): boolean => this.current(true), onValueChange: (value: string): void => { this.group = value; } });
        RulesDraftField({ scheme: this.scheme, label: '匹配范围', text: this.scope,
          draftTicket: this.draftTicket, editorOpen: this.editor, editingHost: this.editing,
          canWrite: (): boolean => this.current(true), onValueChange: (value: string): void => { this.scope = value; } });
        RulesDraftField({ scheme: this.scheme, label: '排除范围', text: this.exclude,
          draftTicket: this.draftTicket, editorOpen: this.editor, editingHost: this.editing,
          canWrite: (): boolean => this.current(true), onValueChange: (value: string): void => { this.exclude = value; } });
        RulesDraftField({ scheme: this.scheme, label: '超时（毫秒）', text: this.timeout,
          draftTicket: this.draftTicket, editorOpen: this.editor, editingHost: this.editing,
          canWrite: (): boolean => this.current(true), onValueChange: (value: string): void => { this.timeout = value; } });
        RulesDraftToggleRow({ label: '使用正则表达式', value: this.regex, draftTicket: this.draftTicket,
          canWrite: (): boolean => this.current(true), onValueChange: (value: boolean): void => { this.regex = value; } });
        RulesDraftToggleRow({ label: '正文', value: this.chapterScope, draftTicket: this.draftTicket,
          canWrite: (): boolean => this.current(true), onValueChange: (value: boolean): void => { this.chapterScope = value; } });
        RulesDraftToggleRow({ label: '标题', value: this.titleScope, draftTicket: this.draftTicket,
          canWrite: (): boolean => this.current(true), onValueChange: (value: boolean): void => { this.titleScope = value; } });
        RulesDraftToggleRow({ label: '书源', value: this.sourceScope, draftTicket: this.draftTicket,
          canWrite: (): boolean => this.current(true), onValueChange: (value: boolean): void => { this.sourceScope = value; } });
      } else if (this.tab === 'txt') {
        RulesDraftField({ scheme: this.scheme, label: '目录表达式', text: this.detail,
          draftTicket: this.draftTicket, editorOpen: this.editor, editingHost: this.editing,
          canWrite: (): boolean => this.current(true), onValueChange: (value: string): void => { this.detail = value; } });
        RulesDraftField({ scheme: this.scheme, label: '示例', text: this.output,
          draftTicket: this.draftTicket, editorOpen: this.editor, editingHost: this.editing,
          canWrite: (): boolean => this.current(true), onValueChange: (value: string): void => { this.output = value; } });
      } else if (this.tab === 'dict') {
        RulesDraftField({ scheme: this.scheme, label: '查询地址规则', text: this.detail,
          draftTicket: this.draftTicket, editorOpen: this.editor, editingHost: this.editing,
          canWrite: (): boolean => this.current(true), onValueChange: (value: string): void => { this.detail = value; } });
        RulesDraftField({ scheme: this.scheme, label: '结果展示规则', text: this.output,
          draftTicket: this.draftTicket, editorOpen: this.editor, editingHost: this.editing,
          canWrite: (): boolean => this.current(true), onValueChange: (value: string): void => { this.output = value; } });
      } else {
        RulesDraftField({ scheme: this.scheme, label: '订阅地址', text: this.detail,
          draftTicket: this.draftTicket, editorOpen: this.editor, editingHost: this.editing,
          canWrite: (): boolean => this.current(true), onValueChange: (value: string): void => { this.detail = value; } });
        if (this.subType !== 1) {
          ReaderSegmentedControl({ options: ['书源', '替换规则'], optionIds: ['source', 'replace'],
            controlWidth: -1, selectedIndex: this.subType === 2 ? 1 : 0,
            inputIdentity: `rules-sub-type:${this.draftTicket}`,
            accessibilityLabel: '订阅类型', onSelect: (index: number): void => { if (this.current(true)) this.subType = index === 1 ? 2 : 0; } });
        }
      }
      RulesDraftField({ scheme: this.scheme, label: '排序', text: this.order,
        draftTicket: this.draftTicket, editorOpen: this.editor, editingHost: this.editing,
        canWrite: (): boolean => this.current(true), onValueChange: (value: string): void => { this.order = value; } });
      RulesDraftToggleRow({ label: this.tab === 'subscription' ? '自动更新' : '启用', value: this.draftEnabled,
        draftTicket: this.draftTicket, canWrite: (): boolean => this.current(true),
        onValueChange: (value: boolean): void => { this.draftEnabled = value; } });
    }.width('100%');
  }
  private async submit(): Promise<void> {
    const actions = this.actions();
    if (actions === undefined || this.submitting || !this.current(true)) return;
    const name = this.name.trim();
    const order = parseRulesIntegerDraft(this.order);
    const timeout = parseRulesIntegerDraft(this.timeout);
    if (!name || order === undefined || (this.tab === 'replace' && (timeout === undefined || timeout <= 0)) ||
      !this.detail.trim()) { this.draftError = '请核对名称、规则内容和整数设置'; return; }
    this.draftError = '';
    this.submitting = true;
    let failure: string | undefined;
    try {
      if (this.tab === 'replace') {
        const emptyClear = this.original?.replace?.id !== undefined ? '' : undefined;
        const draft: ReplaceRuleDraft = { id: this.original?.replace?.id, name, pattern: this.detail, replacement: this.output,
          isRegex: this.regex, isEnabled: this.draftEnabled, order, timeoutMillisecond: timeout, group: this.group.trim() || emptyClear,
          scope: this.scope.trim() || emptyClear, excludeScope: this.exclude.trim() || emptyClear, scopeTitle: this.titleScope,
          scopeSource: this.sourceScope, scopeContent: this.chapterScope };
        failure = await actions.saveReplaceRule(draft, this.identity, 'editor');
      } else if (this.tab === 'txt') {
        const draft: TxtTocRuleDraft = { id: this.original?.txt?.id, name, rule: this.detail, example: this.output, serialNumber: order, enable: this.draftEnabled };
        failure = await actions.saveTxtTocRule(draft, this.identity, 'editor');
      } else if (this.tab === 'dict') {
        const draft: DictRuleDraft = { name, urlRule: this.detail, showRule: this.output, enabled: this.draftEnabled, sortNumber: order };
        failure = await actions.saveDictRule(draft, this.identity, 'editor');
      } else {
        const draft: RuleSubscriptionDraft = { id: this.original?.sub?.id, name, url: this.detail, type: this.subType,
          customOrder: order, autoUpdate: this.draftEnabled, update: this.original?.sub?.update };
        failure = await actions.saveRuleSubscription(draft, this.identity, 'editor');
      }
    } finally {
      this.submitting = false;
    }
    if (!this.mounted) return;
    if (failure === undefined) {
      this.editor = false;
      this.draftTicket += 1;
    } else {
      this.draftError = failure;
    }
  }
  private selectSource(id: string, enabled: boolean): void {
    if (!this.current(true)) return;
    const remaining = this.selected.filter((key: string): boolean => key !== id);
    this.selected = enabled ? remaining.concat([id]) : remaining;
  }
}
