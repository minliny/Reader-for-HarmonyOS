import type { JsonImportFocusTargets } from '../../../app/composition/JsonImportPresentation';
import { parseRulesIntegerDraft, type DictRuleDraft, type ManagedDictRule, type ManagedReplaceRule, type ManagedRuleSubscription,
  type ManagedTxtTocRule, type ReplaceRuleDraft, type RuleSourceChange, type RuleSourceSubscriptionPreview, type RuleSubscriptionDraft,
  type RuleSubscriptionType, type TxtTocRuleDraft } from '../../../common/RulesManagementContracts';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderSegmentedControl } from '../../../ui/controls/ReaderSegmentedControl';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderEditingScrollBinding } from '../../../ui/layout/ReaderEditingScrollBinding';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { DialogActionView, ReaderDialogSurface } from '../../../ui/surfaces/ReaderDialogSurface';
import { RulesManagementPresentation, type RulesManagementSnapshot } from '../presentation/RulesManagementPresentation';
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

export function rulesManagementImportFocus(identity: string, embeddedWide: boolean = false): JsonImportFocusTargets {
  return { preferred: `reader-rules-import:${identity}`,
    fallback: embeddedWide ? RULES_MANAGEMENT_SETTINGS_ACTION_ID : `reader-rules-back:${identity}` };
}

@Component
export struct RulesManagementSurface {
  @ObjectLink presentation: RulesManagementPresentation;
  @Prop inputEnabled: boolean = true;
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop identity: string = '';
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string, blocksSettingsSwitch?: () => boolean) => void =
    (_handler: (() => boolean) | undefined, _identity: string, _blocks?: () => boolean): void => {};
  onBack: () => void = (): void => {};
  onImport: () => void = (): void => {};
  build() {
    RulesManagementPage({ snapshot: this.presentation.snapshot, identity: this.identity, embeddedWide: this.embeddedWide,
      headerTopSafeInset: this.headerTopSafeInset, inputEnabled: this.inputEnabled,
      actions: (): RulesManagementPresentation | undefined => this.presentation.inputOperations(this.identity),
      onTemporaryBackBridge: this.onTemporaryBackBridge, onBack: this.onBack, onImport: this.onImport });
  }
}

@Component
export struct RulesManagementPage {
  @Prop @Watch('onSnapshot') snapshot: RulesManagementSnapshot;
  @Prop @Watch('identityChanged') identity: string = '';
  @Prop embeddedWide: boolean = false;
  @Prop inputEnabled: boolean = true;
  @Prop headerTopSafeInset: number = 0;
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
  @State private originX: number = -1;
  @State private originY: number = -1;
  private mounted: boolean = false;
  private registeredBridgeIdentity: string = '';
  private original: RuleRow | undefined;
  private previewPlan: string = '';
  private readonly rows: ReaderArrayDataSource<RuleRow> = new ReaderArrayDataSource<RuleRow>();
  private readonly alerts: ReaderNativeAlertOwner = new ReaderNativeAlertOwner();
  private readonly listScroller: Scroller = new Scroller();
  private readonly editorScroller: Scroller = new Scroller();
  private readonly editing: ReaderEditingVisibility = new ReaderEditingVisibility();
  private readonly editorScroll: ReaderEditingScrollBinding = new ReaderEditingScrollBinding();
  actions: () => RulesManagementPresentation | undefined = (): RulesManagementPresentation | undefined => undefined;
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string, blocksSettingsSwitch?: () => boolean) => void =
    (_handler: (() => boolean) | undefined, _identity: string, _blocks?: () => boolean): void => {};
  onBack: () => void = (): void => {};
  onImport: () => void = (): void => {};

  aboutToAppear(): void { this.mounted = true; this.registerBackBridge(); this.onSnapshot(); }
  aboutToDisappear(): void { this.unregisterBackBridge(); this.mounted = false; this.alerts.retire(); }
  private identityChanged(): void { if (this.mounted) this.registerBackBridge(); }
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
      (!writing || !this.snapshot.busy && !this.submitting && this.snapshot.mutation?.blocked !== true);
  }
  private onSnapshot(): void {
    if (!this.mounted) return;
    this.refreshRows();
    const preview = this.snapshot.preview;
    if (preview !== undefined && preview.planId !== this.previewPlan) {
      this.previewPlan = preview.planId;
      this.selected = preview.changes.filter((change: RuleSourceChange): boolean => change.kind === 'added' || change.kind === 'update')
        .map((change: RuleSourceChange): string => change.sourceId);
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
    this.rows.replaceRows(rows);
  }
  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderStandardPage({ variant: 'management', floatingHeader: true, embeddedWide: this.embeddedWide,
        headerTopSafeInset: this.headerTopSafeInset, scrollOwner: 'native-list', scroller: this.listScroller,
        boundedOverlayVisible: !this.editor && this.snapshot.preview === undefined && this.hasRecovery(),
        boundedOverlayContent: (): void => { this.recoveryNotice(); },
        header: (): void => { this.pageHeader(); }, nativeListItems: (): void => { this.pageListItems(); } })
        .hitTestBehavior(this.editor || this.snapshot.preview !== undefined ? HitTestMode.None : HitTestMode.Default)
        .accessibilityLevel(this.editor || this.snapshot.preview !== undefined ? 'no-hide-descendants' : 'auto');
      if (this.editor || this.snapshot.preview !== undefined) {
        ReaderDialogHost({ scrimRole: 'modal', host: this.dialogBounds(), scroller: this.editorScroller,
          viewportNativeId: this.editorScroll.id, onDismiss: (): void => this.closeDialog(),
          onScrollAppeared: (): void => this.editorScroll.mount(this.getUIContext(), this.editing, this.editorScroller),
          onScrollDisappeared: (): void => this.editorScroll.unmount(), onScrollChanged: (): void => this.editing.refresh(),
          content: (width: number, _height: number): void => { this.dialog(width); } });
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
    PageBackBar({ title: '规则与订阅', floating: true, centered: true, elevation: 'floating', showBack: !this.embeddedWide,
      balancedCenteredSlots: !this.embeddedWide, paneOriginX: this.embeddedWide ? this.originX : -1,
      paneWidthVp: this.embeddedWide ? this.widthVp : -1, backFocusId: rulesManagementImportFocus(this.identity).fallback,
      trailingWidthVp: 56, onBack: (): void => { if (this.current() && !this.consumeTemporaryBack()) this.onBack(); },
      trailing: (): void => {
        ReaderButton({ scheme: this.scheme, variant: 'primary', visualSize: 'small', label: '新增',
          actionEnabled: !this.snapshot.busy && this.snapshot.mutation?.blocked !== true,
          onAction: (): void => this.openEditor() });
      } });
  }
  @Builder private pageListItems() {
    ListItem() {
      Column({ space: 10 }) {
        ReaderSegmentedControl({ options: LABELS, selectedIndex: TABS.indexOf(this.tab), accessibilityLabel: '规则类型',
          onSelect: (index: number): void => {
            if (!this.current() || TABS[index] === undefined) return;
            this.tab = TABS[index];
            this.refreshRows();
          } });
        ReaderFormField({ scheme: this.scheme, text: this.query, placeholder: '搜索规则和订阅',
          onTextChange: (query: string): void => { if (this.current()) { this.query = query; this.refreshRows(); } } });
        Row({ space: 8 }) {
          ReaderButton({ scheme: this.scheme, label: '导入规则包', focusId: rulesManagementImportFocus(this.identity).preferred,
            actionEnabled: !this.snapshot.busy && this.snapshot.mutation?.blocked !== true,
            onAction: (): void => { if (this.current(true)) this.onImport(); } });
          ReaderButton({ scheme: this.scheme, label: '导出规则包', actionEnabled: !this.snapshot.busy,
            onAction: (): void => { if (this.current()) this.actions()?.exportBundle(this.identity); } });
        }.width('100%');
      }.width('100%');
    };
    if (!this.hasRecovery() && this.snapshot.message.length > 0 && this.snapshot.preview === undefined) {
      ListItem() { Text(this.snapshot.message).fontColor(readerAppColor('TOK_MUTED', this.scheme)).width('100%'); };
    }
    if (this.rowCount === 0) {
      ListItem() {
        ReaderPageState({ loading: this.snapshot.busy, message: this.snapshot.busy ? '正在读取规则' : '暂无匹配的规则或订阅' });
      };
    }
    LazyForEach(this.rows, (row: RuleRow): void => {
      ListItem() { this.ruleRow(row); };
    }, (row: RuleRow): string => `${row.key}:${JSON.stringify(row)}`);
  }
  private hasRecovery(): boolean { return this.snapshot.failed || this.snapshot.mutation?.blocked === true; }
  @Builder private recoveryNotice() {
    ReaderRecoveryNotice({ view: this.recoveryView(), tag: '规则待处理', actionLabel: '核对与刷新', busy: this.snapshot.busy,
      secondaryActionLabel: this.snapshot.mutation?.canRetryOriginal === true ? '继续原操作' : '',
      onReconcile: (): void => { if (this.current()) this.actions()?.reconcile(this.identity); },
      onSecondaryAction: (): void => { if (this.current()) this.actions()?.reconcile(this.identity, true); } });
  }
  private recoveryView(): ReaderRecoveryView {
    return { visible: true, canRetry: true, generation: this.snapshot.mutation?.generation ?? 0,
      message: this.snapshot.mutation?.message || this.snapshot.message };
  }
  @Builder private ruleRow(row: RuleRow) {
    ReaderFormRow({ label: row.name, secondaryText: row.detail, disclosure: true,
      actionEnabled: !this.snapshot.busy && !this.submitting && this.snapshot.mutation?.blocked !== true,
      onLabelAction: (): void => this.openEditor(row) }) {
      Row({ space: 4 }) {
        ReaderToggle({
          value: this.rowEnabled(row),
          accessibilityLabel: row.sub !== undefined ? `${row.name} 自动更新` : `${row.name} 启用`,
          inputIdentity: `rules-row:${this.identity}:${row.key}`,
          actionEnabled: !this.snapshot.busy && !this.submitting && this.snapshot.mutation?.blocked !== true,
          onToggle: (next: boolean): void => this.toggleRow(row, next),
        });
        if (row.sub !== undefined && row.sub.type !== 1) {
          ReaderButton({ scheme: this.scheme, label: '更新', visualSize: 'small',
            actionEnabled: !this.snapshot.busy && !this.submitting && this.snapshot.mutation?.blocked !== true,
            onAction: (): void => this.refreshSubscription(row) });
        }
        ReaderButton({ scheme: this.scheme, label: '删除', visualSize: 'small',
          actionEnabled: !this.snapshot.busy && !this.submitting && this.snapshot.mutation?.blocked !== true,
          onAction: (): void => this.confirmDelete(row) });
      };
    };
  }
  private rowEnabled(row: RuleRow): boolean {
    if (row.replace !== undefined) return row.replace.isEnabled;
    if (row.txt !== undefined) return row.txt.enable;
    if (row.dict !== undefined) return row.dict.enabled;
    if (row.sub !== undefined) return row.sub.autoUpdate;
    return false;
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
    if (this.editor) { this.editor = false; this.draftTicket += 1; }
    else this.actions()?.dismissSubscriptionPreview(this.identity);
  }
  @Builder private dialog(width: number) {
    if (this.editor) { this.editorDialog(width); }
    else if (this.snapshot.preview !== undefined) { this.previewDialog(width, this.snapshot.preview); }
  }
  @Builder private editorDialog(width: number) {
    ReaderDialogSurface({ specId: 'json-import', containerWidthVp: width, title: this.original === undefined ? '新增规则' : '编辑规则',
      showCloseButton: true, closeEnabled: !this.snapshot.busy && !this.submitting, onClose: (): void => this.closeDialog(),
      actions: [new DialogActionView('cancel', '取消', 'default', !this.snapshot.busy && !this.submitting, true),
        new DialogActionView('save', '保存', 'primary', !this.snapshot.busy && !this.submitting && this.snapshot.mutation?.blocked !== true)],
      onAction: (id: string): void => { if (id === 'save') void this.submit(); else this.closeDialog(); },
      body: (): void => { this.editorFields(); } });
  }
  @Builder private editorFields() {
    Column({ space: 8 }) {
      if (this.draftError.length > 0) {
        Text(this.draftError).fontColor(readerAppColor('app.action.destructive', this.scheme)).width('100%');
      }
      this.input('名称', this.name, (value: string): void => { this.name = value; }, this.tab === 'dict' && this.original !== undefined);
      if (this.tab === 'replace') {
        this.input('匹配表达式', this.detail, (value: string): void => { this.detail = value; });
        this.input('替换内容', this.output, (value: string): void => { this.output = value; });
        this.input('分组', this.group, (value: string): void => { this.group = value; });
        this.input('匹配范围', this.scope, (value: string): void => { this.scope = value; });
        this.input('排除范围', this.exclude, (value: string): void => { this.exclude = value; });
        this.input('超时（毫秒）', this.timeout, (value: string): void => { this.timeout = value; });
        this.toggle('使用正则表达式', this.regex, (value: boolean): void => { this.regex = value; });
        this.toggle('正文', this.chapterScope, (value: boolean): void => { this.chapterScope = value; });
        this.toggle('标题', this.titleScope, (value: boolean): void => { this.titleScope = value; });
        this.toggle('书源', this.sourceScope, (value: boolean): void => { this.sourceScope = value; });
      } else if (this.tab === 'txt') {
        this.input('目录表达式', this.detail, (value: string): void => { this.detail = value; });
        this.input('示例', this.output, (value: string): void => { this.output = value; });
      } else if (this.tab === 'dict') {
        this.input('查询地址规则', this.detail, (value: string): void => { this.detail = value; });
        this.input('结果展示规则', this.output, (value: string): void => { this.output = value; });
      } else {
        this.input('订阅地址', this.detail, (value: string): void => { this.detail = value; });
        if (this.subType !== 1) {
          ReaderSegmentedControl({ options: ['书源', '替换规则'], selectedIndex: this.subType === 2 ? 1 : 0,
            accessibilityLabel: '订阅类型', onSelect: (index: number): void => { if (this.current(true)) this.subType = index === 1 ? 2 : 0; } });
        }
      }
      this.input('排序', this.order, (value: string): void => { this.order = value; });
      this.toggle(this.tab === 'subscription' ? '自动更新' : '启用', this.draftEnabled, (value: boolean): void => { this.draftEnabled = value; });
    }.width('100%');
  }
  @Builder private input(label: string, text: string, changed: (value: string) => void, locked: boolean = false) {
    ReaderFormField({ scheme: this.scheme, editingHost: this.editing, text, placeholder: label,
      fieldAccessibilityLabel: label, isEditable: !locked, inputIdentity: `rules-draft:${this.draftTicket}:${label}`,
      onTextChange: (value: string): void => { if (!locked && this.editor && this.current(true)) changed(value); } });
  }
  @Builder private toggle(label: string, value: boolean, changed: (value: boolean) => void) {
    ReaderFormRow({ label }) {
      ReaderToggle({ value, accessibilityLabel: label, inputIdentity: `rules-draft:${this.draftTicket}:${label}`,
        onToggle: (next: boolean): void => { if (this.current(true)) changed(next); } });
    };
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
        const draft: ReplaceRuleDraft = { id: this.original?.replace?.id, name, pattern: this.detail, replacement: this.output,
          isRegex: this.regex, isEnabled: this.draftEnabled, order, timeoutMillisecond: timeout, group: this.group.trim() || undefined,
          scope: this.scope.trim() || undefined, excludeScope: this.exclude.trim() || undefined, scopeTitle: this.titleScope,
          scopeSource: this.sourceScope, scopeContent: this.chapterScope };
        failure = await actions.saveReplaceRule(draft, this.identity);
      } else if (this.tab === 'txt') {
        const draft: TxtTocRuleDraft = { id: this.original?.txt?.id, name, rule: this.detail, example: this.output, serialNumber: order, enable: this.draftEnabled };
        failure = await actions.saveTxtTocRule(draft, this.identity);
      } else if (this.tab === 'dict') {
        const draft: DictRuleDraft = { name, urlRule: this.detail, showRule: this.output, enabled: this.draftEnabled, sortNumber: order };
        failure = await actions.saveDictRule(draft, this.identity);
      } else {
        const draft: RuleSubscriptionDraft = { id: this.original?.sub?.id, name, url: this.detail, type: this.subType,
          customOrder: order, autoUpdate: this.draftEnabled, update: this.original?.sub?.update };
        failure = await actions.saveRuleSubscription(draft, this.identity);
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
  @Builder private previewDialog(width: number, preview: RuleSourceSubscriptionPreview) {
    ReaderDialogSurface({ specId: 'rules-subscription-preview', containerWidthVp: width, title: '确认书源订阅更新',
      showCloseButton: true, onClose: (): void => this.closeDialog(),
      actions: [new DialogActionView('cancel', '取消', 'default', true, true),
        new DialogActionView('apply', this.selected.length > 0 ? `应用（${this.selected.length} 项）` : '仅同步时间戳', 'primary', !this.snapshot.busy)],
      onAction: (id: string): void => {
        if (id === 'apply' && this.current(true)) this.actions()?.applySubscriptionPreview(this.selected.slice(), this.identity);
        else if (id === 'cancel') this.closeDialog();
      }, body: (): void => { this.previewRows(preview); } });
  }
  @Builder private previewRows(preview: RuleSourceSubscriptionPreview) {
    ForEach(preview.changes, (change: RuleSourceChange): void => {
      ReaderFormRow({ label: change.name, secondaryText: this.changeLabel(change.kind) }) {
        if (change.kind === 'added' || change.kind === 'update') {
          ReaderToggle({ value: this.selected.includes(change.sourceId), accessibilityLabel: change.name,
            inputIdentity: `rules-preview:${this.identity}:${preview.planId}:${change.sourceId}`,
            onToggle: (value: boolean): void => this.selectSource(change.sourceId, value) });
        }
      };
    }, (change: RuleSourceChange): string => change.sourceId);
  }
  private selectSource(id: string, enabled: boolean): void {
    if (!this.current(true)) return;
    const remaining = this.selected.filter((key: string): boolean => key !== id);
    this.selected = enabled ? remaining.concat([id]) : remaining;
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
