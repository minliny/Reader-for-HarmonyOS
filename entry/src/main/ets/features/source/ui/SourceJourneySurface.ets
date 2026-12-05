import type { ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_CONTENT_MAX_W_TABLET } from '../../../ui/foundation/ReaderLayoutTokens';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderInlineSelect } from '../../../ui/controls/ReaderInlineSelect';
import { readerInteractiveSafeBottom } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { motionAnimateParam } from '../../../ui/foundation/MotionSpec';
import { readerBeginTransition } from '../../../ui/foundation/ReaderTransitionSignals';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { ReaderDelayedRowPress } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { BookSource, SourceCheckOutcome, SourceGroupRecord, SourceGroupAction, SourceGroupMutateParams,
  SourceImportCandidate, SourceImportGroupStrategy, SourceGroupedImportOutcome, SourceLoginField, SourceCheckReportStep, SourceDebugLog } from '../../../common/SourceContracts';
import type { SourceLoginFormState } from '../../../common/SourceLoginSession';
import type { ManagedRuleSubscription, RuleSourceChange, RuleSourceChangeKind, RuleSubscriptionDraft } from '../../../common/RulesManagementContracts';
import { SourceOrchestrator, type SourceV9CheckOptions, type SourceSubscriptionReview,
  type SourceManagementSnapshot } from '../application/SourceOrchestrator';
import { EMPTY_SOURCE_JOURNEY, SourceJourneyPresentation, type SourceJourneySnapshot } from '../presentation/SourceJourneyPresentation';

type SourcePane = 'catalog' | 'groups' | 'group-detail' | 'import' | 'subscriptions' | 'review' | 'editor';
let sourceFocusGeneration: number = 0;

@Component
export struct SourceJourneySurface {
  @StorageLink('readerAppScheme') private scheme: string = 'day';
  @Prop expandedLayout: boolean = false;
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop reduceMotion: boolean = false;
  @Prop inputEnabled: boolean = true;
  presentation: SourceJourneyPresentation = new SourceJourneyPresentation();
  identity: string = '';
  showingTools: boolean = false;
  isInputAllowed: (() => boolean) | undefined = undefined;
  onBack: () => void = (): void => {};
  onBackPreviewBlocked: (blocked: boolean) => void = (_blocked: boolean): void => {};
  captureImportSearchAction: (() => (() => void) | undefined) | undefined = undefined;
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string) => void =
    (_handler: (() => boolean) | undefined, _identity: string): void => {};
  onToolsTemporaryBackBridge: ((handler: (() => boolean) | undefined, identity: string) => void) | undefined = undefined;
  onShowDeleteAlert: (options: ReaderNativeAlertOptions, current: () => boolean) => void =
    (_options: ReaderNativeAlertOptions, _current: () => boolean): void => {};

  @State private view: SourceJourneySnapshot = EMPTY_SOURCE_JOURNEY;
  @State private pane: SourcePane = 'catalog';
  @State private paneCoverage: number = 1;
  private paneRevision: number = 0;
  private paneMoving: boolean = false;
  @State private query: string = '';
  @State private statusIndex: number = 0;
  @State private typeIndex: number = 0;
  @State private group: string = '';
  @State private addingGroupMembers: boolean = false;
  @State private selection: string[] = [];
  @State private groupPanel: boolean = false;
  @State private more: boolean = false;
  @State private groupQuery: string = '';
  @State private pressed: string = '';
  @State private importResult: SourceGroupedImportOutcome | undefined = undefined;
  @State private batch: boolean = false;
  @State private visibleCount: number = 0;
  @State private focused: BookSource | undefined = undefined;
  @State private groupDraft: string = '';
  @State private editingGroup: string | undefined = undefined;
  @State private url: string = '';
  @State private draft: string = '';
  @State private candidates: SourceImportCandidate[] = [];
  @State private includedRows: number[] = [];
  @State private importMode: number = 0;
  @State private subscribeImport: boolean = false;
  private importedUrl: string = '';
  @State private importStrategy: number = 0;
  @State private importGroup: string = '';
  @State private name: string = '';
  @State private replacementSubscription: boolean = false;
  @State private subscription: ManagedRuleSubscription | undefined = undefined;
  @State private reviews: SourceSubscriptionReview[] = [];
  @State private reviewIndex: number = 0;
  @State private reviewIds: string[] = [];
  @State private error: string = '';
  @State private busy: boolean = false;
  @State private checkIds: string[] = [];
  @State private checking: boolean = false;
  @State private checkStage: string = '';
  @State private checkDepth: number = 1;
  @State private checkMode: number = 0;
  @State private checkKeyword: string = '';
  @State private reports: SourceCheckOutcome[] = [];
  @State private login: SourceLoginFormState | undefined = undefined;
  private checkGeneration: number = 0;
  private mounted: boolean = false;
  private unsubscribe: (() => void) | undefined;
  private readonly rows = new ReaderArrayDataSource<BookSource>();
  private readonly focus = `source-back:${++sourceFocusGeneration}`;
  private readonly rowPress = new ReaderDelayedRowPress((id: string): void => { this.pressed = id; });

  aboutToAppear(): void {
    this.mounted = true;
    this.unsubscribe = this.presentation.observe((view: SourceJourneySnapshot): void => {
      if (this.host() === undefined) return;
      this.view = view;
      this.projectRows();
    });
    const back = (): boolean => this.consumeBack();
    if (this.showingTools) this.onToolsTemporaryBackBridge?.(back, this.identity);
    else this.onTemporaryBackBridge(back, this.identity);
  }

  aboutToDisappear(): void {
    this.mounted = false;
    ++this.checkGeneration;
    ++this.paneRevision;
    this.unsubscribe?.();
    this.rowPress.cancel();
    if (this.showingTools) this.onToolsTemporaryBackBridge?.(undefined, this.identity);
    else {
      this.onTemporaryBackBridge(undefined, this.identity);
      this.onBackPreviewBlocked(false);
    }
  }

  private host(): SourceOrchestrator | undefined {
    return this.showingTools ? this.presentation.tools(this.identity) : this.presentation.management(this.identity);
  }

  private current(): boolean {
    return this.mounted && this.inputEnabled && this.isInputAllowed?.() !== false && this.host() !== undefined;
  }

  private acceptsAction(): boolean { return this.current() && !this.paneMoving && !this.busy; }

  private snapshot(): SourceManagementSnapshot { return this.showingTools ? this.view.tools : this.view.management; }

  private projectRows(): void {
    const state = this.snapshot(), query = this.query.trim().toLocaleLowerCase();
    const groupIds = new Set(state.catalog?.memberships.filter((row): boolean => row.groupId === this.group)
      .map((row): string => row.sourceId) ?? []);
    const visible = state.sources.filter((row: BookSource): boolean =>
      (query.length === 0 || [row.name, row.baseUrl, row.group ?? ''].some((value: string): boolean => value.toLocaleLowerCase().includes(query))) &&
      (this.statusIndex === 0 || this.statusIndex === 1 && row.enabled || this.statusIndex === 2 && !row.enabled ||
        this.statusIndex === 3 && row.checkState === 'failed' || this.statusIndex === 4 && (row.checkState ?? 'unchecked') === 'unchecked') &&
      (this.typeIndex === 0 || this.typeIndex === 1 && row.category === 'novel' || this.typeIndex === 2 && row.category === 'comic') &&
      (this.addingGroupMembers ? !groupIds.has(row.sourceId) : this.group === '' || this.group === 'ungrouped' &&
        state.catalog?.memberships.some((member): boolean => member.sourceId === row.sourceId && member.groupId.length > 0) !== true ||
        groupIds.has(row.sourceId)));
    const accepted = new Set(visible.map((row: BookSource): string => row.sourceId));
    this.selection = this.selection.filter((id: string): boolean => accepted.has(id));
    this.visibleCount = visible.length;
    this.rows.replaceRows(visible);
  }

  private open(next: SourcePane): void {
    if (!this.current() || this.busy || this.paneMoving || this.pane === next) return;
    this.more = false;
    this.error = '';
    const previous = this.pane;
    const popping = next === 'catalog' || previous === 'group-detail' && next === 'groups' ||
      previous === 'review' && next === 'subscriptions';
    const actor = popping ? previous : next;
    if (actor !== 'groups' && actor !== 'group-detail' && actor !== 'import') { this.setPane(next); return; }
    const revision = ++this.paneRevision;
    const active = (): boolean => this.mounted && revision === this.paneRevision;
    const finish = (): void => {
      if (!active() || !this.paneMoving) return;
      this.paneMoving = false;
      this.paneCoverage = 1;
      if (popping) this.setPane(next);
    };
    this.paneMoving = true;
    this.paneCoverage = popping ? 1 : 0;
    if (!popping) this.setPane(next);
    const ui = this.getUIContext();
    setTimeout(finish, 700);
    try {
      ui.postFrameCallback(new ReaderPostLayoutFrame(ui, (): void => {
        if (!active() || !this.paneMoving) return;
        readerBeginTransition({ kind: 'route', action: popping ? 'pop' : 'push', subject: `source-${actor}`,
          scope: `source-${this.identity}`, nodes: [`reader-source-v9-${actor}-motion`], staticMotion: this.reduceMotion });
        try {
          ui.animateTo(motionAnimateParam(this.reduceMotion ? 'app.motion.reduced.fade' :
            popping ? 'app.navigation.pop' : 'app.navigation.push', finish), (): void => { this.paneCoverage = popping ? 0 : 1; });
        } catch (_) { finish(); }
      }));
    } catch (_) { finish(); }
  }

  private setPane(next: SourcePane): void {
    if (this.pane === 'import' && next !== 'import') this.clearImport();
    if (this.pane === 'groups' && next !== 'groups') this.editingGroup = undefined;
    if (this.addingGroupMembers && next !== 'group-detail') this.editGroupMembers(false);
    if (this.pane === 'review' && next !== 'review') this.reviews = [];
    this.pane = next;
    this.publishBack();
    if (next === 'subscriptions') void this.host()?.loadSubscriptions(this.identity);
  }

  private publishBack(): void {
    if (!this.showingTools) this.onBackPreviewBlocked(this.pane !== 'catalog' || this.groupPanel || this.more || this.batch || this.checkIds.length > 0 || this.login !== undefined);
  }

  private consumeBack(): boolean {
    if (!this.current()) return false;
    if (this.login !== undefined) { this.closeLogin(); return true; }
    if (this.checkIds.length > 0) { this.closeCheck(); return true; }
    if (this.groupPanel || this.more) {
      this.groupPanel = false;
      this.more = false;
      this.publishBack();
      return true;
    }
    if (this.busy || this.paneMoving) return true;
    if (this.editingGroup !== undefined) { this.editingGroup = undefined; return true; }
    if (this.addingGroupMembers) { this.editGroupMembers(false); return true; }
    if (this.pane !== 'catalog') {
      this.open(this.pane === 'review' ? 'subscriptions' : this.pane === 'group-detail' ? 'groups' : 'catalog');
      return true;
    }
    if (this.batch) {
      this.batch = false;
      this.selection = [];
      this.publishBack();
      return true;
    }
    return false;
  }

  private title(): string {
    switch (this.pane) {
      case 'groups': return '分组管理';
      case 'group-detail': return this.group === 'ungrouped' ? '未分组' :
        this.snapshot().catalog?.groups.find((row: SourceGroupRecord): boolean => row.groupId === this.group)?.name ?? '分组书源';
      case 'import': return '导入书源';
      case 'subscriptions': return '规则订阅';
      case 'review': return '订阅差异';
      case 'editor': return '编辑书源';
      default: return this.showingTools ? '书源工具' : '书源管理';
    }
  }

  private async run(action: (host: SourceOrchestrator) => Promise<void>): Promise<void> {
    const host = this.host();
    if (!this.current() || host === undefined || this.busy) return;
    this.busy = true;
    this.error = '';
    try { await action(host); }
    catch (error) { if (this.mounted && this.host() === host) this.error = errorMessageOf(error); }
    finally { if (this.mounted) this.busy = false; }
  }

  private ids(): string[] { return this.selection.slice(); }

  private toggleSelected(id: string): void {
    const next = new Set(this.selection);
    if (next.has(id)) next.delete(id); else next.add(id);
    this.selection = Array.from(next);
  }

  private deleteSources(ids: string[]): void {
    if (!this.current() || ids.length === 0) return;
    const revision = this.snapshot().revision;
    const selected = ids.slice();
    const current = (): boolean => this.current() && revision === this.snapshot().revision;
    this.onShowDeleteAlert({
      title: '删除书源', message: `确定删除所选 ${selected.length} 个书源及其登录会话？`,
      primaryButton: { value: '取消', action: (): void => {} },
      secondaryButton: { value: '删除', fontColor: readerAppColor('app.action.nativeDestructive', this.scheme),
        action: (): void => { if (current()) void this.run((host): Promise<void> => host.deleteSources(this.identity, selected)); } },
    }, current);
  }

  private openEditor(source: BookSource): void {
    void this.run(async (host): Promise<void> => {
      const draft = await host.loadEditor(this.identity, source.sourceId);
      if (this.host() !== host) return;
      this.focused = source;
      this.draft = draft;
      this.pane = 'editor';
      this.publishBack();
    });
  }

  private loginSource(source: BookSource): void {
    void this.run(async (host): Promise<void> => {
      const login = await host.login(this.identity, source);
      if (login?.mode === 'form') {
        this.login = login;
        this.publishBack();
      } else if (login?.mode === 'webview') {
        await host.openLoginPage(this.identity, source, login.loginUrl ?? source.loginUrl ?? '');
      }
    });
  }

  private closeLogin(): void {
    this.host()?.cancelLogin();
    this.login = undefined;
    this.publishBack();
  }

  private openCheck(ids: string[]): void {
    if (!this.current() || ids.length === 0) return;
    this.checkIds = ids.slice();
    this.reports = [];
    this.publishBack();
  }

  private closeCheck(): void {
    ++this.checkGeneration;
    this.checking = false;
    this.checkIds = [];
    this.publishBack();
  }

  private async runChecks(importing: boolean = false): Promise<void> {
    const host = this.host();
    if (!this.current() || host === undefined || this.checking) return;
    const generation = ++this.checkGeneration;
    const active = (): boolean => this.mounted && this.host() === host && this.checkGeneration === generation;
    const options: SourceV9CheckOptions = { mode: this.checkMode === 0 ? 'search' : 'explore',
      levels: ['L1', 'L2', 'L3', 'L4', 'L5'].slice(0, this.checkDepth + 1), keyword: this.checkKeyword };
    this.checking = true;
    this.error = '';
    this.reports = [];
    const ids = importing ? this.candidates.filter((candidate: SourceImportCandidate): boolean =>
      candidate.supported && this.includedRows.includes(candidate.index)).map((candidate: SourceImportCandidate): string =>
      candidate.sourceId) : this.checkIds.slice();
    try {
      for (const id of ids) {
        if (!active()) break;
        try {
          const candidate = importing ? this.candidates.find((row: SourceImportCandidate): boolean => row.sourceId === id) : undefined;
          const result = await host.check(this.identity, id, options, active,
            (stage: string): void => { if (active()) this.checkStage = `${this.reports.length + 1}/${ids.length} · ${stage}`; },
            candidate?.bookSource);
          if (result !== undefined && active()) this.reports = this.reports.concat([result]);
        } catch (error) {
          if (active()) this.error = `${id} · ${errorMessageOf(error)}`;
        }
      }
      if (active() && !importing) await host.reload(this.identity);
    } finally {
      if (active()) { this.checking = false; this.checkStage = ''; }
    }
  }

  private editGroupMembers(adding: boolean): void {
    this.addingGroupMembers = adding;
    this.batch = adding;
    this.selection = [];
    this.projectRows();
  }

  private moveGroupMembers(sourceIds: string[]): void {
    if (!this.current() || this.busy) return;
    this.selection = sourceIds;
    this.open('groups');
  }

  private groupMutation(action: SourceGroupAction, groupId?: string, sourceIds: string[] = this.ids()): void {
    const catalog = this.snapshot().catalog;
    if (catalog === undefined) return;
    const input: SourceGroupMutateParams = { action, expectedRevision: catalog.revision,
      groupId: action === 'rename' || action === 'delete' ? groupId : undefined,
      name: action === 'create' || action === 'rename' ? this.groupDraft.trim() : undefined,
      targetGroupId: action === 'assign' ? groupId : undefined, sourceIds: action === 'assign' ? sourceIds : undefined };
    void this.run(async (host): Promise<void> => {
      if (await host.editGroup(this.identity, input) && this.host() === host && action === 'assign') {
        if (this.addingGroupMembers) this.editGroupMembers(false);
        else this.selection = [];
      }
    });
  }

  private async previewImport(host: SourceOrchestrator): Promise<void> {
    const provider = this.importMode === 1 ? this.url.trim() : '';
    const text = this.importMode === 2 ? this.draft : await host.fetchDocument(this.identity, provider);
    if (text === undefined || host !== this.host()) return;
    this.candidates = host.sourceDocument(text);
    this.importedUrl = provider;
    this.includedRows = this.candidates.filter((row: SourceImportCandidate): boolean => row.supported)
      .map((row: SourceImportCandidate): number => row.index);
  }

  private async finishImport(host: SourceOrchestrator): Promise<void> {
    const catalog = this.snapshot().catalog;
    if (catalog === undefined) throw new Error('请先读取分组目录');
    const strategy: SourceImportGroupStrategy = this.importStrategy === 0 ? 'preserve' : this.importStrategy === 1 ? 'fill' : 'all';
    const rows = this.candidates.filter((row: SourceImportCandidate): boolean => row.supported && this.includedRows.includes(row.index));
    const search = this.captureImportSearchAction?.();
    const result = await host.saveImport(this.identity, rows, catalog.revision, strategy,
      strategy === 'preserve' ? undefined : { groupId: this.importGroup.length > 0 ? this.importGroup : undefined,
        groupName: this.importGroup.length === 0 ? this.groupDraft.trim() : undefined });
    if (result === undefined || host !== this.host()) return;
    this.importResult = result;
    this.presentation.offerSearchAction(this.identity, result.sourceIds.length > 0 ? search : undefined);
    if (this.subscribeImport && this.importedUrl !== '' && result.sourceIds.length > 0 &&
      !await host.saveSubscription(this.identity, { name: this.name.trim() || '在线书源订阅',
        url: this.importedUrl, type: 0, autoUpdate: true, customOrder: 0 },
        rows.filter((row: SourceImportCandidate): boolean => result.sourceIds.includes(row.sourceId))) && this.host() === host)
      this.error = '书源已导入，订阅保存未确认';
  }

  private clearImport(): void {
    this.subscribeImport = false;
    this.importedUrl = '';
    this.name = '';
    this.candidates = [];
    this.includedRows = [];
    this.importResult = undefined;
    this.reports = [];
    this.checking = false;
    ++this.checkGeneration;
  }

  private async saveSubscription(host: SourceOrchestrator): Promise<void> {
    const original = this.subscription;
    const draft: RuleSubscriptionDraft = { name: this.name.trim(), url: this.url.trim(),
      type: original?.type ?? (this.replacementSubscription ? 2 : 0), id: original?.id, autoUpdate: original?.autoUpdate ?? false, customOrder: original?.customOrder ?? 0 };
    if (!await host.saveSubscription(this.identity, draft) || host !== this.host()) return;
    this.subscription = undefined;
    this.name = '';
    this.url = '';
  }

  private checkSubscriptions(rows: ManagedRuleSubscription[]): void {
    void this.run(async (host): Promise<void> => {
      const reviews: SourceSubscriptionReview[] = [], failed: string[] = [];
      for (const row of rows) {
        if (!this.current() || this.host() !== host) return;
        try { reviews.push(await host.previewSubscription(this.identity, row)); }
        catch (error) { failed.push(`${row.name}：${errorMessageOf(error)}`); }
      }
      if (!this.current() || this.host() !== host) return;
      this.error = failed.join('；');
      if (reviews.length === 0) return;
      this.reviews = reviews;
      this.selectReview(0);
      this.setPane('review');
    });
  }

  private selectReview(index: number): void {
    const review = this.reviews[index];
    if (review === undefined) return;
    this.reviewIndex = index;
    this.reviewIds = review.changes.filter((row: RuleSourceChange): boolean => row.kind === 'added' || row.kind === 'update')
      .map((row: RuleSourceChange): string => row.sourceId);
  }

  @Builder
  private action(label: string, act: () => void, enabled: boolean = true, id: string = '') {
    ReaderButton({ label, focusId: id, variant: 'tonal', scheme: this.scheme, actionEnabled: enabled && !this.busy,
      onAction: (): void => { if (enabled && this.acceptsAction()) act(); } });
  }

  @Builder
  private row(source: BookSource) {
    Column({ space: 7 }) {
      Row({ space: 10 }) {
        if (this.batch) {
          ReaderButton({ label: source.name, focusId: 'reader-source-batch-row:' + source.sourceId, variant: 'tonal',
            layout: 'full', selectionSemantic: true, primary: this.selection.includes(source.sourceId),
            actionEnabled: !this.busy,
            onAction: (): void => { if (this.acceptsAction()) this.toggleSelected(source.sourceId); } });
        } else {
          Text(source.name).fontSize(16).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor('TOK_INK', this.scheme)).layoutWeight(1);
          this.action('检测', (): void => this.openCheck([source.sourceId]));
          ReaderToggle({ value: source.enabled, accessibilityLabel: source.name, inputIdentity: `${this.focus}:${source.sourceId}`,
            actionEnabled: !this.busy && this.snapshot().original?.blocked !== true,
            onToggle: (value: boolean): void => {
              if (!this.acceptsAction() || this.snapshot().original?.blocked === true) return;
              void this.run((host): Promise<void> => host.setEnabled(this.identity, [source.sourceId], value));
            } });
        }
      }.width('100%');
      Text(source.lastCheckSummary ?? source.group ?? source.baseUrl).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis }).fontSize(12)
        .fontColor(readerAppColor('TOK_MUTED', this.scheme)).width('100%');
      if (!this.batch) {
        Row({ space: 8 }) {
          if (this.pane === 'group-detail') {
            this.action(this.group === 'ungrouped' ? '归组' : '移动', (): void => this.moveGroupMembers([source.sourceId]),
              true, `reader-source-v9-group-source-move-${source.sourceId}`);
            if (this.group !== 'ungrouped') this.action('移出', (): void => this.groupMutation('assign', '', [source.sourceId]),
              true, `reader-source-v9-group-source-remove-${source.sourceId}`);
          }
          this.action('编辑', (): void => this.openEditor(source));
          if (source.loginUrl !== undefined) this.action('登录', (): void => this.loginSource(source));
          this.action('删除', (): void => this.deleteSources([source.sourceId]));
        }.width('100%');
      }
    }.width('100%').padding(12).backgroundColor(readerAppColor(this.pressed === source.sourceId ? 'app.sourceUi.selected' : 'TOK_CARD_BG', this.scheme))
      .borderRadius(12).onTouch((event: TouchEvent): void => {
        this.rowPress.observe(event, source.sourceId, this.current() && !this.busy);
      });
  }

  @Builder
  private catalog() {
    Column({ space: 8 }) {
      TextInput({ text: this.query, placeholder: '搜索书源' }).id('reader-source-search').onChange((value: string): void => {
        this.query = value;
        this.projectRows();
      });
      Row({ space: 8 }) {
        ReaderInlineSelect({ options: ['全部状态', '已启用', '已停用', '异常', '未检测'], selectedIndex: this.statusIndex,
          onSelect: (index: number): void => { this.statusIndex = index; this.projectRows(); } });
        ReaderInlineSelect({ options: ['全部类型', '小说', '漫画'], selectedIndex: this.typeIndex,
          onSelect: (index: number): void => { this.typeIndex = index; this.projectRows(); } });
        if (this.pane !== 'group-detail') this.action('分组', (): void => { this.groupPanel = !this.groupPanel; this.publishBack(); }, true, 'reader-source-group-trigger');
        else if (this.group !== 'ungrouped') this.action(this.addingGroupMembers ? '取消添加' : '添加',
          (): void => this.editGroupMembers(!this.addingGroupMembers), true, 'reader-source-v9-group-add');
      }.width('100%');
      Row({ space: 8 }) {
        this.action('导入', (): void => { this.url = ''; this.importMode = 0; this.clearImport(); this.open('import'); }, true, `${this.focus}:import:footer`);
        this.action('导出', (): void => { void this.run((host): Promise<void> => host.exportSources(this.identity, this.batch ? this.ids() : undefined)); },
          !this.batch || this.selection.length > 0);
        this.action('订阅', (): void => { this.url = ''; this.open('subscriptions'); });
        if (!this.addingGroupMembers) this.action(this.batch ? '取消选择' : this.pane === 'group-detail' && this.group === 'ungrouped' ? '批量归组' : '批量',
          (): void => { this.batch = !this.batch; this.selection = []; this.publishBack(); }, true,
          this.pane === 'group-detail' && this.group === 'ungrouped' ? 'reader-source-v9-group-batch-ungrouped' : `${this.focus}:tools:footer`);
        this.action('更多', (): void => { this.more = !this.more; this.publishBack(); }, true, `${this.focus}:tools:header`);
      }.id('reader-source-header-tools').width('100%');
      if (this.more) this.action('分组管理', (): void => this.open('groups'), true, 'reader-source-v9-open-groups');
      if (this.groupPanel) this.groupSelector();
      if (this.pane !== 'group-detail' && this.group.length > 0) this.action('清除分组筛选', (): void => { this.group = ''; this.projectRows(); });
      if (this.batch) {
        Row({ space: 8 }) {
          this.action(`全选 ${this.visibleCount}`, (): void => {
            const ids: string[] = [];
            for (let index = 0; index < this.rows.totalCount(); index++) ids.push(this.rows.getData(index).sourceId);
            this.selection = ids;
          });
          if (this.addingGroupMembers) this.action('添加所选', (): void => this.groupMutation('assign', this.group), this.selection.length > 0);
          else if (this.pane === 'group-detail') {
            this.action('归组所选', (): void => this.moveGroupMembers(this.ids()), this.selection.length > 0);
            if (this.group !== 'ungrouped') this.action('移出所选', (): void => this.groupMutation('assign', ''), this.selection.length > 0);
          } else {
            this.action('启用', (): void => { void this.run((host): Promise<void> => host.setEnabled(this.identity, this.ids(), true)); }, this.selection.length > 0);
            this.action('停用', (): void => { void this.run((host): Promise<void> => host.setEnabled(this.identity, this.ids(), false)); }, this.selection.length > 0);
            this.action('检测', (): void => this.openCheck(this.ids()), this.selection.length > 0);
            this.action('删除', (): void => this.deleteSources(this.ids()), this.selection.length > 0, 'reader-source-batch-delete');
          }
        }.id('reader-source-footer').width('100%');
      }
      if (this.visibleCount > 0) {
        List({ space: 8 }) {
          LazyForEach(this.rows, (source: BookSource): void => {
            ListItem() { this.row(source); }
          }, (source: BookSource): string => source.sourceId);
        }.id('reader-source-content').layoutWeight(1).width('100%');
      } else {
        ReaderPageState({ variant: 'inline', loading: this.snapshot().statusKind === 'loading',
          title: this.snapshot().statusKind === 'error' ? '书源读取失败' : '没有符合条件的书源',
          actionLabel: this.snapshot().statusKind === 'error' ? '重新读取' : '',
          onAction: (): void => { void this.host()?.reload(this.identity); } });
      }
    }.width('100%').layoutWeight(1);
  }

  @Builder
  private groupSelector() {
    Column({ space: 6 }) {
      TextInput({ text: this.groupQuery, placeholder: '搜索分组' }).id('reader-source-group-search')
        .onChange((value: string): void => { this.groupQuery = value; });
      this.action('全部分组', (): void => { this.group = ''; this.groupPanel = false; this.projectRows(); this.publishBack(); });
      this.action('未分组', (): void => { this.group = 'ungrouped'; this.groupPanel = false; this.projectRows(); this.publishBack(); });
      ForEach(this.snapshot().catalog?.groups.filter((row: SourceGroupRecord): boolean => row.name.toLowerCase().includes(this.groupQuery.toLowerCase())) ?? [],
        (row: SourceGroupRecord): void => {
          this.action(row.name, (): void => { this.group = row.groupId; this.groupPanel = false; this.projectRows(); this.publishBack(); });
        }, (row: SourceGroupRecord): string => row.groupId);
    }.id('reader-source-group-panel').width('100%');
  }

  @Builder
  private groups() {
    if (this.editingGroup === undefined) {
      this.action('新建分组', (): void => {
        this.groupDraft = '';
        this.editingGroup = '';
      }, true, 'reader-source-v9-group-create');
    } else {
      TextInput({ text: this.groupDraft, placeholder: '分组名称' }).id('reader-source-v9-group-name')
        .onChange((value: string): void => { this.groupDraft = value; });
      Row({ space: 8 }) {
        this.action('取消', (): void => { this.editingGroup = undefined; });
        this.action(this.editingGroup === '' ? '创建分组' : '保存新名称', (): void => {
          const groupId = this.editingGroup;
          if (groupId === undefined) return;
          this.groupMutation(groupId === '' ? 'create' : 'rename', groupId || undefined);
          this.editingGroup = undefined;
        }, this.groupDraft.trim().length > 0, 'reader-source-v9-group-save');
      }
    }
    this.action('未分组', (): void => { this.group = 'ungrouped'; this.projectRows(); this.open('group-detail'); },
      true, 'reader-source-v9-group-row-ungrouped');
    ForEach(this.snapshot().catalog?.groups ?? [], (group: SourceGroupRecord): void => {
      Row({ space: 8 }) {
        Text(group.name).layoutWeight(1).fontColor(readerAppColor('TOK_INK', this.scheme));
        this.action('查看', (): void => { this.group = group.groupId; this.projectRows(); this.open('group-detail'); });
        this.action('重命名', (): void => { this.editingGroup = group.groupId; this.groupDraft = group.name; });
        this.action('移入', (): void => this.groupMutation('assign', group.groupId), this.selection.length > 0);
        this.action('删除', (): void => this.groupMutation('delete', group.groupId));
      }.width('100%');
    }, (group: SourceGroupRecord): string => group.groupId);
    this.action('移到未分组', (): void => this.groupMutation('assign', ''), this.selection.length > 0);
  }

  @Builder
  private importForm() {
    if (this.importResult !== undefined) {
      Column() {
        ReaderPageState({ variant: 'inline', title: '导入完成',
          message: `新增 ${this.importResult.addedCount} · 更新 ${this.importResult.updatedCount} · 失败 ${this.importResult.failedCount}` });
        this.action('返回书源列表', (): void => this.open('catalog'), true, 'reader-source-v9-import-return');
      }.id('reader-source-v9-import-result').width('100%');
    } else if (this.candidates.length === 0) {
      Row({ space: 8 }) {
        this.origin('本地文件', 'file', 0);
        this.origin('在线链接', 'url', 1);
        this.origin('粘贴 JSON', 'paste', 2);
      }.width('100%');
      if (this.importMode === 1) {
        TextInput({ text: this.url, placeholder: 'https://…' }).enabled(!this.busy).onChange((value: string): void => { this.url = value; });
        Row() {
          Text('保存为订阅').layoutWeight(1);
          ReaderToggle({ value: this.subscribeImport, accessibilityLabel: '保存为订阅',
            inputIdentity: `${this.focus}:subscription:import`, actionEnabled: !this.busy,
            onToggle: (value: boolean): void => { if (this.acceptsAction()) this.subscribeImport = value; } });
        }.width('100%');
        if (this.subscribeImport) TextInput({ text: this.name, placeholder: '订阅名称（选填）' })
          .onChange((value: string): void => { this.name = value; });
      } else if (this.importMode === 2) {
        TextArea({ text: this.draft, placeholder: '书源 JSON' }).height(180).onChange((value: string): void => { this.draft = value; });
      }
      if (this.importMode === 0 || (this.importMode === 1 ? this.url.trim().length > 0 : this.draft.trim().length > 0)) this.action(this.importMode === 0 ? '选择文件' : '预览书源', (): void => {
        void this.run((host): Promise<void> => this.previewImport(host));
      }, true, this.importMode === 0 ? 'reader-source-v9-import-file' : 'reader-source-v9-import-parse');
    } else {
      Text(`静态校验 · 共 ${this.candidates.length} 项`).id('reader-source-v9-import-review')
        .fontColor(readerAppColor('TOK_INK', this.scheme));
      ForEach(this.candidates, (row: SourceImportCandidate): void => {
        Row() {
          Checkbox({ name: row.index.toString(), group: 'source-import' }).enabled(row.supported)
            .select(this.includedRows.includes(row.index)).onChange((checked: boolean): void => {
              this.includedRows = checked ? this.includedRows.concat([row.index]) :
                this.includedRows.filter((index: number): boolean => index !== row.index);
            });
          Text(row.supported ? row.name : `${row.name} · 不支持`).fontColor(readerAppColor('TOK_INK', this.scheme));
        }.width('100%');
      }, (row: SourceImportCandidate): string => row.index.toString());
      ReaderInlineSelect({ options: ['保留原分组', '补齐空分组', '全部移入分组'], selectedIndex: this.importStrategy,
        onSelect: (index: number): void => { this.importStrategy = index; } });
      if (this.importStrategy > 0) {
        TextInput({ text: this.groupDraft, placeholder: '新分组名称' }).onChange((value: string): void => { this.groupDraft = value; });
        ForEach(this.snapshot().catalog?.groups ?? [], (group: SourceGroupRecord): void => {
          this.action(this.importGroup === group.groupId ? `已选 · ${group.name}` : group.name,
            (): void => { this.importGroup = this.importGroup === group.groupId ? '' : group.groupId; });
        }, (group: SourceGroupRecord): string => group.groupId);
      }
      this.action('导入前检测', (): void => { void this.runChecks(true); }, this.includedRows.length > 0 && !this.checking);
      this.checkReports();
      this.action('导入所选', (): void => { void this.run((host): Promise<void> => this.finishImport(host)); },
        this.includedRows.length > 0 && !this.checking, 'reader-source-v9-import-commit');
      this.action('返回预览入口', (): void => { this.candidates = []; this.includedRows = []; });
    }
  }

  @Builder
  private origin(label: string, id: string, index: number) {
    ReaderButton({ label, focusId: `reader-source-v9-import-origin-${id}`, variant: 'tonal',
      selectionSemantic: true, primary: this.importMode === index, actionEnabled: !this.busy,
      onAction: (): void => { if (this.acceptsAction()) this.importMode = index; } });
  }

  @Builder
  private subscriptions() {
    this.action('检查启用的订阅', (): void => {
      this.checkSubscriptions(this.snapshot().subscriptions.filter((sub: ManagedRuleSubscription): boolean => sub.autoUpdate));
    }, this.snapshot().subscriptions.some((sub: ManagedRuleSubscription): boolean => sub.autoUpdate), 'reader-source-v9-subscription-check-all');
    ForEach(this.snapshot().subscriptions, (sub: ManagedRuleSubscription): void => {
      Row({ space: 8 }) {
        Text(sub.name).layoutWeight(1).fontColor(readerAppColor('TOK_INK', this.scheme));
        ReaderToggle({ value: sub.autoUpdate, accessibilityLabel: `启用订阅 ${sub.name}`, inputIdentity: `${this.focus}:subscription:${sub.id}`,
          actionEnabled: !this.busy && this.snapshot().original?.blocked !== true,
          onToggle: (autoUpdate: boolean): void => {
            if (!this.acceptsAction() || this.snapshot().original?.blocked === true) return;
            void this.run(async (host): Promise<void> => {
              await host.saveSubscription(this.identity, { id: sub.id, name: sub.name, url: sub.url, type: sub.type,
                customOrder: sub.customOrder, autoUpdate });
            });
          } });
        this.action('查看更新', (): void => this.checkSubscriptions([sub]));
        this.action('编辑', (): void => { this.subscription = sub; this.name = sub.name; this.url = sub.url; });
        this.action('删除', (): void => { void this.run((host): Promise<void> => host.deleteSubscription(this.identity, sub.id)); });
      }.width('100%');
    }, (sub: ManagedRuleSubscription): string => sub.id.toString());
    if (this.subscription === undefined) ReaderInlineSelect({ options: ['书源', '替换规则'],
      selectedIndex: this.replacementSubscription ? 1 : 0, onSelect: (index: number): void => { this.replacementSubscription = index === 1; } });
    TextInput({ text: this.name, placeholder: '订阅名称' }).onChange((value: string): void => { this.name = value; });
    TextInput({ text: this.url, placeholder: '订阅链接' }).onChange((value: string): void => { this.url = value; });
    this.action(this.subscription === undefined ? '添加订阅' : '保存订阅', (): void => {
      void this.run((host): Promise<void> => this.saveSubscription(host));
    }, this.name.trim().length > 0 && this.url.trim().length > 0);
  }

  @Builder
  private reviewRows(review: SourceSubscriptionReview) {
    if (this.reviews.length > 1) ReaderInlineSelect({
      options: this.reviews.map((row: SourceSubscriptionReview): string => row.subscription.name), selectedIndex: this.reviewIndex,
      onSelect: (index: number): void => { if (this.current() && !this.busy) this.selectReview(index); } });
    if (review.replacementDocument !== undefined) {
      Text(review.replacementDocument).maxLines(10).textOverflow({ overflow: TextOverflow.Ellipsis })
        .textSelectable(TextSelectableMode.SELECTABLE_UNFOCUSABLE)
        .fontColor(readerAppColor('TOK_INK', this.scheme));
    }
    ForEach(review.changes, (row: RuleSourceChange): void => {
      Row() {
        if (row.kind === 'added' || row.kind === 'update' ||
          review.conflicts.some((conflict): boolean => conflict.sourceId === row.sourceId)) {
          Checkbox({ name: row.sourceId, group: 'source-subscription-review' }).select(this.reviewIds.includes(row.sourceId))
            .onChange((checked: boolean): void => { this.reviewIds = checked ? this.reviewIds.concat([row.sourceId]) :
              this.reviewIds.filter((id: string): boolean => id !== row.sourceId); });
        }
        Text(`${row.name} · ${this.reviewLabel(row.kind)}`).fontColor(readerAppColor('TOK_INK', this.scheme));
      }.width('100%');
    }, (row: RuleSourceChange): string => row.sourceId);
    this.action('应用所选更新', (): void => { void this.run(async (host): Promise<void> => {
      const id = review.subscription.id;
      if (this.reviews[this.reviewIndex]?.subscription.id !== id ||
        !await host.applySubscription(this.identity, review, this.reviewIds.slice()) || this.host() !== host) return;
      this.reviews = this.reviews.filter((row: SourceSubscriptionReview): boolean => row.subscription.id !== id);
      if (this.reviews.length === 0) this.setPane('subscriptions');
      else this.selectReview(Math.min(this.reviewIndex, this.reviews.length - 1));
    }); }, this.reviewIds.length > 0 || review.replacementDocument !== undefined);
  }

  private reviewLabel(kind: RuleSourceChangeKind): string {
    switch (kind) {
      case 'added': return '新增';
      case 'update': return '可更新';
      case 'conflict': return '冲突';
      case 'removedRemote': return '远端已移除';
      case 'localOnly': return '仅本地';
      default: return '无变化';
    }
  }

  @Builder
  private checkReports() {
    if (this.checkStage.length > 0) ReaderPageState({ variant: 'inline', loading: true, message: this.checkStage, padded: false });
    ForEach(this.reports, (result: SourceCheckOutcome): void => {
      Column() {
        Text(`${result.sourceId} · ${result.available ? '通过' : result.failureReason ?? '失败'}`).width('100%');
        ForEach(result.report?.steps ?? [], (step: SourceCheckReportStep): void => {
          Text(`${step.level} · ${step.status} ${step.reason ?? ''}`).fontSize(12).width('100%');
        }, (step: SourceCheckReportStep): string => step.level);
        ForEach(result.logs, (log: SourceDebugLog): void => {
          Text(log.message).fontSize(12).width('100%').textSelectable(TextSelectableMode.SELECTABLE_UNFOCUSABLE);
        }, (log: SourceDebugLog, index: number): string => `${log.timestampMs}:${index}`);
      }.width('100%').padding(8);
    }, (result: SourceCheckOutcome): string => `${result.sourceId}:${result.traceId}`);
  }

  @Builder
  private checkDialog(_width: number, _height: number) {
    Column({ space: 12 }) {
      Text('书源检测报告').fontSize(18).fontColor(readerAppColor('TOK_INK', this.scheme));
      ReaderInlineSelect({ options: ['搜索', '发现'], selectedIndex: this.checkMode,
        onSelect: (index: number): void => { if (!this.checking) this.checkMode = index; } });
      ReaderInlineSelect({ options: ['L1', 'L1–L2', 'L1–L3', 'L1–L4', 'L1–L5'], selectedIndex: this.checkDepth,
        onSelect: (index: number): void => { if (!this.checking) this.checkDepth = index; } });
      TextInput({ text: this.checkKeyword, placeholder: '检测关键字（可选）' }).enabled(!this.checking && this.checkMode === 0)
        .onChange((value: string): void => { this.checkKeyword = value; });
      ForEach(this.snapshot().sources.filter((row: BookSource): boolean => this.checkIds.includes(row.sourceId)),
        (row: BookSource): void => { Text(row.name).fontColor(readerAppColor('TOK_INK', this.scheme)); },
        (row: BookSource): string => row.sourceId);
      this.checkReports();
      if (this.error.length > 0) ReaderPageState({ variant: 'inline', message: this.error, padded: false });
      Row({ space: 12 }) {
        this.action(this.checking ? '停止并关闭' : '关闭', (): void => this.closeCheck());
        this.action(this.reports.length > 0 ? '重新检测' : '开始检测', (): void => { void this.runChecks(); },
          !this.checking, 'reader-source-v9-check-run');
      }
    }.width('100%').constraintSize({ maxWidth: 680 }).padding(18).borderRadius(16)
      .backgroundColor(readerAppColor('TOK_SURFACE_ELEVATED', this.scheme));
  }

  @Builder
  private details() {
    Scroll() {
      Column({ space: 10 }) {
        if (this.pane === 'groups') this.groups();
        else if (this.pane === 'import') this.importForm();
        else if (this.pane === 'subscriptions') this.subscriptions();
        else if (this.pane === 'review' && this.reviews.length > 0) this.reviewRows(this.reviews[this.reviewIndex]);
        else if (this.pane === 'editor' && this.focused !== undefined) {
          TextArea({ text: this.draft, placeholder: '原始书源 JSON' }).height(340)
            .onChange((value: string): void => { this.draft = value; });
          this.action('保存', (): void => { void this.run(async (host): Promise<void> => {
            if (this.focused !== undefined && await host.saveEditor(this.identity, this.focused.sourceId, this.draft) &&
              this.host() === host) { this.pane = 'catalog'; this.publishBack(); }
          }); });
        }
      }.width('100%').padding({ bottom: 16 });
    }.id(this.pane === 'groups' ? 'reader-source-v9-groups' : this.pane === 'import' ? 'reader-source-v9-import' : '')
      .width('100%').layoutWeight(1);
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      Column({ space: 10 }) {
        PageBackBar({ title: this.title(), showBack: !this.embeddedWide || this.pane !== 'catalog',
          backFocusId: 'reader-source-back', balancedCenteredSlots: true,
          onBack: (): void => { if (this.current() && !this.consumeBack()) this.onBack(); } });
        if (this.snapshot().original?.blocked === true) {
          ReaderPageState({ variant: 'inline', title: '核对上次操作', message: this.snapshot().original?.message ?? '',
            actionLabel: '核对结果', secondaryActionLabel: this.snapshot().original?.canRetryOriginal === true ? '继续原操作' : '',
            actionEnabled: !this.busy, secondaryActionEnabled: !this.busy,
            onAction: (): void => { void this.run((host): Promise<void> => host.loadOriginal(this.identity, false)); },
            onSecondaryAction: (): void => { void this.run((host): Promise<void> => host.loadOriginal(this.identity, true)); } });
        } else if (this.error.length > 0 || this.snapshot().statusMessage.length > 0) {
          ReaderPageState({ variant: 'inline', message: this.error || this.snapshot().statusMessage, padded: false,
            actionLabel: this.view.searchActionLabel, actionGeneration: this.view.searchActionRevision,
            onAction: (revision: number): void => this.presentation.runSearchAction(this.identity, revision) });
        } else if (this.view.searchActionLabel.length > 0) {
          this.action(this.view.searchActionLabel, (): void => this.presentation.runSearchAction(this.identity, this.view.searchActionRevision));
        }
        if (this.pane === 'catalog') this.catalog();
        else {
          Column() {
            if (this.pane === 'group-detail') {
              Column() { this.catalog(); }.id('reader-source-v9-groups').width('100%').layoutWeight(1);
            } else {
              this.details();
            }
          }.id(`reader-source-v9-${this.pane}-motion`).width('100%').layoutWeight(1)
            .translate({ x: this.reduceMotion ? 0 : (1 - this.paneCoverage) *
              (this.pane === 'group-detail' ? 12 : ReaderWindowCoordinator.metrics().windowRect.width) })
            .opacity(this.reduceMotion ? this.paneCoverage : 1)
            .hitTestBehavior(this.paneMoving ? HitTestMode.None : HitTestMode.Default);
        }
      }.width('100%').height('100%').constraintSize({ maxWidth: this.expandedLayout ? TOK_CONTENT_MAX_W_TABLET : 640 })
        .padding({ left: 14, right: 14, top: this.headerTopSafeInset, bottom: readerInteractiveSafeBottom(ReaderWindowCoordinator.metrics()) })
        .accessibilityLevel(this.checkIds.length > 0 || this.login !== undefined ? 'no-hide-descendants' : 'auto')
        .hitTestBehavior(!this.inputEnabled || this.checkIds.length > 0 || this.login !== undefined ? HitTestMode.None : HitTestMode.Default);
      if (this.checkIds.length > 0) {
        ReaderDialogHost({ transitionSubject: 'source-check', dismissible: !this.checking,
          overlayChromeToken: `source-check:${this.identity}`, overlayChromeOwner: 'source-journey',
          onDismiss: (): void => this.closeCheck(), content: (width: number, height: number): void => this.checkDialog(width, height) });
      }
      if (this.login !== undefined) {
        SourceLoginOverlay({ state: this.login, reduceMotion: this.reduceMotion, inputEnabled: this.current() && !this.busy,
          errorMessage: this.error, onCancel: (): void => this.closeLogin(),
          onValueChange: (name: string, value: string): void => {
            const snapshot = this.login, host = this.host();
            if (this.current() && snapshot !== undefined && host !== undefined) this.login = host.loginValue(snapshot, name, value);
          },
          onSubmit: (action?: string): void => { void this.run(async (host): Promise<void> => {
            const snapshot = this.login;
            if (snapshot !== undefined && await host.submitLogin(this.identity, snapshot, action) !== undefined &&
              this.host() === host) this.closeLogin();
          }); } });
      }
    }.width('100%').height('100%').backgroundColor(readerAppColor('TOK_PAPER', this.scheme));
  }
}

@Component
struct SourceLoginOverlay {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop state: SourceLoginFormState;
  @Prop reduceMotion: boolean = false;
  @Prop inputEnabled: boolean = true;
  @Prop errorMessage: string = '';
  onValueChange: (name: string, value: string) => void = (_name: string, _value: string): void => {};
  onSubmit: (action?: string) => void = (_action?: string): void => {};
  onCancel: () => void = (): void => {};

  private value(field: SourceLoginField): string {
    return this.state.values[field.name] ?? field.default ?? '';
  }

  private boolValue(field: SourceLoginField): boolean {
    return ['true', '1', 'yes', 'on'].includes(this.value(field).toLowerCase());
  }

  private options(field: SourceLoginField): string[] {
    return field.options ?? [];
  }

  private selectedIndex(field: SourceLoginField): number {
    const options = this.options(field);
    return Math.max(0, options.indexOf(this.value(field)));
  }

  @Builder
  private fieldView(field: SourceLoginField) {
    if (field.type === 'text' || field.type === 'password') {
      Column() {
        Text(field.label ?? field.name).fontSize(14).fontColor(readerAppColor('TOK_INK', this.appThemeScheme)).width('100%');
        TextInput({ text: this.value(field), placeholder: field.hint ?? '' })
          .type(field.type === 'password' ? InputType.Password : InputType.Normal)
          .enabled(!this.state.submitting)
          .hitTestBehavior(this.inputEnabled ? HitTestMode.Default : HitTestMode.None)
          .width('100%')
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .placeholderColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .backgroundColor(readerAppColor('app.sourceUi.field', this.appThemeScheme))
          .onChange((value: string): void => {
            if (this.inputEnabled) {
              this.onValueChange(field.name, value);
            }
          });
      }.width('100%').margin({ bottom: 10 });
    } else if (field.type === 'toggle') {
      Row() {
        Text(field.label ?? field.name).layoutWeight(1).fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        ReaderToggle({ value: this.boolValue(field), actionEnabled: this.inputEnabled && !this.state.submitting,
          inputIdentity: `${this.state.sourceId}:${this.state.generation}:${field.name}`, accessibilityLabel: field.label ?? field.name,
          onToggle: (value: boolean): void => this.onValueChange(field.name, value ? 'true' : 'false') });
      }.width('100%').margin({ bottom: 10 });
    } else if (field.type === 'select' && this.options(field).length > 0) {
      Row() {
        Text(field.label ?? field.name).layoutWeight(1).fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        ReaderInlineSelect({ value: this.options(field)[this.selectedIndex(field)] ?? this.options(field)[0],
          options: this.options(field), selectedIndex: this.selectedIndex(field),
          reduceMotion: this.reduceMotion, actionEnabled: this.inputEnabled && !this.state.submitting,
          onSelect: (_index: number, value: string): void => this.onValueChange(field.name, value) });
      }.width('100%').margin({ bottom: 10 });
    } else if (field.type === 'button') {
      ReaderButton({ label: field.label ?? field.name, variant: 'tonal', layout: 'full', scheme: this.appThemeScheme,
        actionEnabled: this.inputEnabled && !this.state.submitting,
        onAction: (): void => this.onSubmit(field.action) });
    } else {
      // Auxiliary/unknown field types remain visible as a harmless label.
      Text(field.label ?? field.name).fontSize(13).fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).width('100%');
    }
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      Column() {
        Row() {
          Text('登录书源').fontSize(18).fontColor(readerAppColor('TOK_INK', this.appThemeScheme)).layoutWeight(1);
          Button('取消', { type: ButtonType.Normal, stateEffect: false }).onClick((): void => this.onCancel());
        }.width('100%').margin({ bottom: 14 });
        if (this.errorMessage.trim().length > 0) {
          Text(this.errorMessage).fontSize(13).fontColor(readerAppColor('TOK_DANGER', this.appThemeScheme))
            .width('100%').margin({ bottom: 10 });
        }
        Scroll() {
          Column() {
            ForEach(this.state.fields, (field: SourceLoginField): void => this.fieldView(field),
              (field: SourceLoginField): string => `${field.name}:${field.type}`);
          }.width('100%');
        }.width('100%').constraintSize({ maxHeight: '70%' }).scrollBar(BarState.Auto);
        if (!this.state.fields.some((field: SourceLoginField): boolean => field.type === 'button')) {
          ReaderButton({ label: '提交', variant: 'tonal', layout: 'full', scheme: this.appThemeScheme,
            actionEnabled: this.inputEnabled && !this.state.submitting,
            onAction: (): void => this.onSubmit(undefined) });
        }
      }.width('92%').padding(18).backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
        .border({ width: 1, color: readerAppColor('TOK_LINE_STRONG', this.appThemeScheme) }).borderRadius(14);
    }.width('100%').height('100%').backgroundColor(readerAppColor('TOK_SURFACE_TRANSLUCENT', this.appThemeScheme));
  }
}
