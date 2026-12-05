import { errorMessageOf } from '../../../common/ErrorMessage';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderEditingScrollBinding } from '../../../ui/layout/ReaderEditingScrollBinding';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import type { ReaderReplacePreview } from '../application/ReaderReplaceContracts';
import type { ReaderControlReplaceDraft, ReaderReplaceRule } from '../application/ReaderReplaceQuickState';
import { createReaderControlReplaceDraft, createReaderControlReplaceState, type ReaderControlReplaceState } from '../presentation/ReaderControlReplaceState';
import { readerControlReplaceEndpoint } from './ReaderControlDirectoryGeometry';
import { parseReaderReplaceDraftInt } from './ReaderControlTtsFormatting';

@Component
export struct ReaderControlReplaceContent {
  private readonly editingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  private readonly editorScroll: ReaderEditingScrollBinding = new ReaderEditingScrollBinding();
  private readonly editorScroller: Scroller = new Scroller();
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop @Watch('onSourceChanged') state: ReaderControlReplaceState = createReaderControlReplaceState();
  @Prop @Watch('onMotionChanged') motionProgress: number = 0;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop fullContentHeight: number = 666;
  @Prop quickContentHeight: number = 190;
  @Prop @Watch('onMotionChanged') interactionEnabled: boolean = true;
  inputCurrent?: () => boolean;
  @Prop @Watch('cancelTemporaryLayer') dismissTemporaryRevision: number = 0;
  @Prop @Watch('retireTemporaryLayer') retireTemporaryRevision: number = 0;
  onBack: () => void = (): void => {};
  onExpand: () => void = (): void => {};
  onReload: (operationId?: string) => Promise<void> = async (): Promise<void> => {};
  onToggle: (rule: ReaderReplaceRule, enabled: boolean) => Promise<void> =
    async (_rule: ReaderReplaceRule, _enabled: boolean): Promise<void> => {};
  onSave: (draft: ReaderControlReplaceDraft) => Promise<void> =
    async (_draft: ReaderControlReplaceDraft): Promise<void> => {};
  onDelete: (rule: ReaderReplaceRule) => Promise<void> = async (_rule: ReaderReplaceRule): Promise<void> => {};
  onPreview: () => Promise<ReaderReplacePreview> = async (): Promise<ReaderReplacePreview> => {
    throw new Error('当前章节预览尚未就绪');
  };
  onImport: () => Promise<void> = async (): Promise<void> => {};
  onExport: () => Promise<void> = async (): Promise<void> => {};
  onTemporaryLayerChange: (active: boolean) => void = (_active: boolean): void => {};
  @State private layer: string = '';
  @State private draft: ReaderControlReplaceDraft = createReaderControlReplaceDraft();
  @State private orderDraftText: string = '0';
  @State private timeoutDraftText: string = '2000';
  @State private deleteCandidate: ReaderReplaceRule | undefined = undefined;
  @State private previewResult: ReaderReplacePreview | undefined = undefined;
  @State private localError: string = '';
  @State private localPending: boolean = false;
  private presentationRevision: number = 0;
  private mounted: boolean = false;
  private lastSessionKey: string = '';

  aboutToAppear(): void {
    this.lastSessionKey = this.state.sessionKey;
    this.mounted = true;
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.dismissTemporaryLayer();
  }

  private onSourceChanged(): void {
    if (this.state.sessionKey !== this.lastSessionKey) {
      this.lastSessionKey = this.state.sessionKey;
      this.dismissTemporaryLayer();
      this.localError = '';
    }
  }

  private onMotionChanged(): void {
    if (this.motionProgress > 0 && this.motionProgress < 1) this.dismissTemporaryLayer();
  }

  private currentInputEnabled(): boolean {
    return this.mounted && this.interactionEnabled && (this.inputCurrent?.() ?? true);
  }

  private fullView(): boolean { return this.motionProgress >= 1; }
  private fullInput(): boolean { return readerControlReplaceEndpoint(this.motionProgress, this.currentInputEnabled()) === 'full'; }
  private quickInput(): boolean { return readerControlReplaceEndpoint(this.motionProgress, this.currentInputEnabled()) === 'quick'; }

  private status(): string {
    return this.localError || this.state.errorMessage || (this.state.status === 'loading' || this.state.status === 'idle'
      ? '规则载入中…'
      : this.state.rules.length === 0 ? '暂无替换规则' : '');
  }

  private ruleCurrent(rule: ReaderReplaceRule): ReaderReplaceRule | undefined {
    if (!this.readyInput() || this.layer !== '') return undefined;
    const index = this.state.rules.findIndex((item: ReaderReplaceRule): boolean => item.id === rule.id);
    return index >= 0 && (this.fullInput() || index < 3) ? this.state.rules[index] : undefined;
  }

  private openEditor(rule?: ReaderReplaceRule): void {
    if (this.layer !== '' || !this.fullInput() || !this.readyInput()) return;
    const order = this.state.rules.length > 0
      ? Math.min(2147483647, this.state.rules[this.state.rules.length - 1].order + 1)
      : 0;
    this.draft = createReaderControlReplaceDraft(rule, order, this.state.defaultScope);
    this.orderDraftText = String(this.draft.order);
    this.timeoutDraftText = String(this.draft.timeoutMillisecond);
    this.setLayer('editor');
  }

  private dismissTemporaryLayer(): void {
    if (this.layer === '' && !this.localPending) return;
    this.presentationRevision += 1;
    this.localPending = false;
    if (this.layer !== '') this.onTemporaryLayerChange(false);
    this.layer = '';
    this.deleteCandidate = undefined;
    this.previewResult = undefined;
  }

  private viewRules(): ReaderReplaceRule[] {
    return this.fullView() ? this.state.rules : this.state.rules.slice(0, 3);
  }

  @Builder
  private controls() {
    Row({ space: 4 }) {
      ReaderButton({
        label: '返回',
        scheme: this.appThemeScheme,
        onAction: (): void => { if (this.fullInput() || this.quickInput()) this.onBack(); },
      });
      if (this.fullView()) {
        ReaderButton({
          label: '新增规则',
          scheme: this.appThemeScheme,
          actionEnabled: this.readyInput(),
          focusId: `${this.state.sessionKey}:replace-editor:add`,
          onAction: (): void => this.openEditor(),
        });
        ReaderButton({
          label: '导入',
          scheme: this.appThemeScheme,
          actionEnabled: this.readyInput(),
          onAction: (): void => this.openImport(),
        });
        ReaderButton({
          label: '导出',
          scheme: this.appThemeScheme,
          actionEnabled: this.readyInput(),
          onAction: (): void => { if (this.readyInput()) void this.perform(this.onExport); },
        });
      } else {
        ReaderButton({
          label: '完整管理',
          scheme: this.appThemeScheme,
          focusId: 'reader-control-replace-expand',
          onAction: (): void => { if (this.quickInput()) this.onExpand(); },
        });
      }
      ReaderButton({
        label: '预览效果',
        scheme: this.appThemeScheme,
        actionEnabled: this.readyInput(),
        onAction: (): void => { void this.preview(); },
      });
    }.width('100%').justifyContent(FlexAlign.Center);
  }

  @Builder
  private row(rule: ReaderReplaceRule) {
    Row({ space: 8 }) {
      Column({ space: 3 }) {
        Text(rule.name).fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        if (this.fullView()) {
          Text(`${rule.pattern} → ${rule.replacement}`).fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          Text(this.scopeSummary(rule)).fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        }
      }.layoutWeight(1).alignItems(HorizontalAlign.Start);
      ReaderToggle({
        value: rule.isEnabled,
        actionEnabled: this.readyInput(),
        inputIdentity: `replace-rule:${rule.id}`,
        onToggle: (enabled: boolean): void => {
          const current = this.ruleCurrent(rule);
          if (current !== undefined) void this.perform((): Promise<void> => this.onToggle(current, enabled));
        },
      });
      if (this.fullView()) {
        ReaderButton({
          label: '编辑',
          scheme: this.appThemeScheme,
          actionEnabled: this.readyInput(),
          focusId: `${this.state.sessionKey}:replace-editor:edit:${rule.id}`,
          onAction: (): void => {
            const current = this.ruleCurrent(rule);
            if (current !== undefined) this.openEditor(current);
          },
        });
        ReaderButton({
          label: '删除',
          scheme: this.appThemeScheme,
          variant: 'danger',
          actionEnabled: this.readyInput(),
          onAction: (): void => {
            const current = this.ruleCurrent(rule);
            if (current !== undefined) this.askDelete(current);
          },
        });
      }
    }.width('100%').constraintSize({ minHeight: 36 }).padding({ left: 6, right: 6 });
  }

  @Builder
  private statusView() {
    if (this.status().length > 0 || this.state.writeBlocked || this.state.writeUncertain || this.state.canonicalReloadRequired) {
      ForEach([this.state.writeOperationId ?? ''], (operationId: string): void => {
        ReaderPageState({
          variant: 'inline',
          padded: false,
          loading: this.state.status === 'loading' || this.localPending,
          message: this.status(),
          actionLabel: this.state.writeBlocked || this.state.writeUncertain
            ? this.state.recoveryLabel || '核对原规则操作'
            : this.state.status === 'error' || this.state.canonicalReloadRequired ? '重试' : '',
          actionEnabled: this.currentInputEnabled() && !this.state.mutationPending && !this.localPending,
          onAction: (): void => {
            if ((this.state.writeOperationId ?? '') === operationId) this.reload(operationId.length > 0 ? operationId : undefined);
          },
        });
      }, (operationId: string): string => operationId);
    }
  }

  @Builder
  private editorText(label: string, value: () => string, change: (value: string) => void, opening: number) {
    Column({ space: 3 }) {
      Text(label).fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme));
      ReaderFormField({
        editingHost: this.editingHost,
        inputIdentity: `${this.state.sessionKey}:${opening}:${label}`,
        specId: 'reader-replace-text',
        scheme: this.appThemeScheme,
        text: value(),
        fieldAccessibilityLabel: label,
        isEditable: this.editorTextEnabled(opening),
        onTextChange: (text: string): void => {
          if (this.editorTextEnabled(opening)) change(text);
        },
      });
    }.width('100%').alignItems(HorizontalAlign.Start);
  }

  @Builder
  private editorFlag(label: string, value: () => boolean, change: (value: boolean) => void, opening: number) {
    Row({ space: 8 }) {
      Text(label).layoutWeight(1).fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
      ReaderToggle({
        value: value(),
        actionEnabled: this.editorTextEnabled(opening),
        inputIdentity: `replace-flag:${opening}:${label}`,
        onToggle: (enabled: boolean): void => { if (this.editorTextEnabled(opening)) change(enabled); },
      });
    }.width('100%');
  }

  @Builder
  private editBody(opening: number) {
    Column({ space: 6 }) {
      if (this.layer === 'editor') {
        this.editorFields(opening);
        ReaderButton({
          label: '保存',
          scheme: this.appThemeScheme,
          primary: true,
          actionEnabled: this.readyInput(),
          onAction: (): void => { if (this.temporaryInputCurrent(opening)) void this.saveEditor(); },
        });
      } else if (this.layer === 'delete') {
        Text(`确定删除“${this.deleteCandidate?.name ?? ''}”吗？`).fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
        ReaderButton({
          label: '确认删除',
          variant: 'danger',
          scheme: this.appThemeScheme,
          actionEnabled: this.readyInput(),
          onAction: (): void => {
            const candidate = this.deleteCandidate;
            const current = this.state.rules.find((item: ReaderReplaceRule): boolean => item.id === candidate?.id);
            if (candidate !== undefined && current !== undefined && this.temporaryInputCurrent(opening) && this.readyInput()) {
              void this.perform((): Promise<void> => this.onDelete(candidate), (): void => this.dismissTemporaryLayer());
            }
          },
        });
      } else if (this.layer === 'import-confirm') {
        Text('导入将合并替换规则，相同规则将被覆盖。').fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
        ReaderButton({
          label: '选择文件并导入',
          scheme: this.appThemeScheme,
          actionEnabled: this.readyInput(),
          onAction: (): void => { if (this.temporaryInputCurrent(opening)) void this.confirmImport(); },
        });
      } else if (this.previewResult !== undefined) {
        Text(this.previewResult.chapterTitle).fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
        Text(`已保存 ${this.previewResult.storedRuleCount} 条，启用 ${this.previewResult.enabledRuleCount} 条${this.previewResult.truncated ? '；仅展示截取片段' : ''}`)
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme));
        Text('替换前').fontWeight(FontWeight.Medium).fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
        Text(this.previewResult.before).fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme));
        Text('替换后').fontWeight(FontWeight.Medium).fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
        Text(this.previewResult.after).fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
      } else if (!this.localPending) {
        ReaderButton({
          label: '重试预览',
          scheme: this.appThemeScheme,
          onAction: (): void => { if (this.temporaryInputCurrent(opening)) void this.loadPreview(opening); },
        });
      }
      this.statusView();
    }.width('100%').alignItems(HorizontalAlign.Start);
  }

  @Builder
  private editor(opening: number) {
    ReaderBoundedSurface({
      specId: 'reader-replace-editor',
      scheme: this.appThemeScheme === 'night' ? 'night' : 'day',
      surfaceWidth: this.availableWidth,
      surfaceHeight: this.availableHeight,
      header: (): void => {
        ReaderBoundedSurfaceHeader({
          specId: 'reader-replace-editor',
          scheme: this.appThemeScheme === 'night' ? 'night' : 'day',
          title: this.temporaryTitle(),
          leading: (): void => {
            ReaderButton({
              label: '返回',
              scheme: this.appThemeScheme,
              focusId: `${this.state.sessionKey}:replace-editor:back`,
              actionEnabled: !this.localPending && !this.state.mutationPending,
              onAction: (): void => { if (this.temporaryInputCurrent(opening)) this.cancelTemporaryLayer(); },
            });
          },
        });
      },
      body: (): void => this.editorScrollBody(opening),
    });
  }

  @Builder
  private editorScrollBody(opening: number) {
    Scroll(this.editorScroller) { this.editBody(opening); }.width('100%').layoutWeight(1)
      .id(this.editorScroll.idFor(String(opening))).scrollBar(BarState.Auto)
      .onAppear((): void => {
        if (this.temporaryInputCurrent(opening)) {
          this.editorScroll.mount(this.getUIContext(), this.editingHost, this.editorScroller, (): number => 0, String(opening));
        }
      })
      .onDisAppear((): void => this.editorScroll.unmount(String(opening)))
      .onAreaChange((): void => this.editingHost.refresh());
  }

  build() {
    Stack() {
      Column({ space: 4 }) {
        this.controls();
        Scroll() {
          Column({ space: 2 }) {
            this.statusView();
            ForEach(
              this.viewRules(),
              (rule: ReaderReplaceRule): void => this.row(rule),
              (rule: ReaderReplaceRule): string =>
                JSON.stringify([rule.id, rule.name, rule.pattern, rule.replacement, rule.isEnabled, this.scopeSummary(rule)]),
            );
          }.width('100%');
        }.width('100%').layoutWeight(1).scrollBar(BarState.Auto);
      }.width('100%').height('100%').accessibilityLevel(this.layer === '' ? 'auto' : 'no-hide-descendants')
        .hitTestBehavior(this.layer === '' ? HitTestMode.Default : HitTestMode.None);
      if (this.layer !== '') {
        ForEach([this.presentationRevision], (opening: number): void => this.editor(opening),
          (opening: number): string => String(opening));
      }
    }.id('reader-control-module-replace').width(this.availableWidth).height(this.availableHeight).clip(true);
  }

  private readyBusinessState(): boolean {
    return this.state.status === 'ready' && !this.state.mutationPending && !this.localPending &&
      !this.state.writeBlocked && !this.state.writeUncertain && !this.state.canonicalReloadRequired;
  }

  private readyInput(): boolean {
    return (this.fullInput() || this.quickInput()) && this.readyBusinessState();
  }

  private temporaryInputCurrent(opening: number): boolean {
    return this.mounted && this.layer !== '' && opening === this.presentationRevision &&
      this.lastSessionKey === this.state.sessionKey && (this.fullInput() || (this.layer === 'preview' && this.quickInput()));
  }

  private editorTextEnabled(opening: number): boolean {
    return this.temporaryInputCurrent(opening) && this.layer === 'editor' && !this.localPending &&
      !this.state.mutationPending && !this.state.writeBlocked && !this.state.writeUncertain;
  }

  private setLayer(layer: string): void {
    this.presentationRevision += 1;
    this.layer = layer;
    this.localError = '';
    this.localPending = false;
    this.onTemporaryLayerChange(layer.length > 0);
  }

  private retireTemporaryLayer(): void { this.dismissTemporaryLayer(); }

  private askDelete(rule: ReaderReplaceRule): void {
    if (this.layer !== '' || !this.fullInput() || !this.readyInput()) return;
    this.deleteCandidate = rule;
    this.setLayer('delete');
  }

  private openImport(): void {
    if (this.layer !== '' || !this.fullInput() || !this.readyInput()) return;
    this.setLayer('import-confirm');
  }

  private async confirmImport(): Promise<void> {
    if (this.layer !== 'import-confirm' || !this.fullInput() || !this.readyInput()) return;
    await this.perform(this.onImport, (): void => this.dismissTemporaryLayer());
  }

  private async perform<Result>(action: () => Promise<Result>, admit?: (result: Result) => void): Promise<void> {
    if (this.localPending || this.state.mutationPending || !this.currentInputEnabled()) return;
    const revision = this.presentationRevision;
    const key = this.state.sessionKey;
    const current = (): boolean => revision === this.presentationRevision && key === this.state.sessionKey;
    this.localPending = true;
    this.localError = '';
    try {
      const result = await action();
      if (current()) admit?.(result);
    } catch (error) {
      if (current()) this.localError = errorMessageOf(error);
    } finally {
      if (current()) this.localPending = false;
    }
  }

  private async preview(): Promise<void> {
    if (this.layer !== '' || !this.readyInput()) return;
    this.setLayer('preview');
    this.previewResult = undefined;
    await this.loadPreview(this.presentationRevision);
  }

  private async loadPreview(revision: number): Promise<void> {
    if (this.layer !== 'preview' || revision !== this.presentationRevision ||
      this.previewResult !== undefined || !this.readyInput()) return;
    await this.perform(this.onPreview, (preview: ReaderReplacePreview): void => { this.previewResult = preview; });
  }

  private reload(operationId?: string): void {
    if (this.state.mutationPending || this.localPending) return;
    if (operationId !== undefined && this.state.writeOperationId !== operationId) return;
    this.perform(async (): Promise<void> => this.onReload(operationId));
  }

  private scopeSummary(rule: ReaderReplaceRule): string {
    return `${rule.scope || '全部书籍'} · ${rule.scopeTitle ? '标题 ' : ''}${rule.scopeContent ? '正文 ' : ''}${rule.scopeSource ? '书源 ' : ''}${rule.isRegex ? '正则' : '纯文本'}`;
  }

  private cancelTemporaryLayer(): void {
    if (this.localPending || this.state.mutationPending) return;
    this.dismissTemporaryLayer();
  }

  private async saveEditor(): Promise<void> {
    if (this.layer !== 'editor' || !this.fullInput() || !this.readyInput()) return;
    const orderParsed = parseReaderReplaceDraftInt(this.orderDraftText, -2147483648, 2147483647);
    if (!orderParsed.valid) {
      this.localError = '排序必须为有效整数';
      return;
    }
    const timeoutParsed = parseReaderReplaceDraftInt(this.timeoutDraftText, 1);
    if (!timeoutParsed.valid) {
      this.localError = '执行超时必须为大于 0 的整数';
      return;
    }
    this.draft.order = orderParsed.value;
    this.draft.timeoutMillisecond = timeoutParsed.value;
    await this.perform((): Promise<void> => this.onSave(this.draft), (): void => this.dismissTemporaryLayer());
  }

  private temporaryTitle(): string {
    return this.layer === 'editor'
      ? (this.draft.original === undefined ? '新增替换规则' : '编辑替换规则')
      : this.layer === 'delete' ? '确认删除规则' : this.layer === 'import-confirm' ? '确认导入替换规则' : '当前章节预览';
  }

  @Builder
  private editorFields(opening: number) {
    this.editorText('名称', (): string => this.draft.name, (value: string): void => { this.draft.name = value; }, opening);
    this.editorText('匹配内容', (): string => this.draft.pattern, (value: string): void => { this.draft.pattern = value; }, opening);
    this.editorText('替换为（可留空）', (): string => this.draft.replacement, (value: string): void => { this.draft.replacement = value; }, opening);
    this.editorText('分组', (): string => this.draft.group, (value: string): void => { this.draft.group = value; }, opening);
    this.editorText('包含书名／书源范围（留空为全部）', (): string => this.draft.scope, (value: string): void => { this.draft.scope = value; }, opening);
    this.editorText('排除范围', (): string => this.draft.excludeScope, (value: string): void => { this.draft.excludeScope = value; }, opening);
    this.editorText('排序（整数）', (): string => this.orderDraftText, (value: string): void => { this.orderDraftText = value; }, opening);
    this.editorText('执行超时（毫秒）', (): string => this.timeoutDraftText, (value: string): void => { this.timeoutDraftText = value; }, opening);
    this.editorFlag('启用规则', (): boolean => this.draft.isEnabled, (value: boolean): void => { this.draft.isEnabled = value; }, opening);
    this.editorFlag('正则表达式', (): boolean => this.draft.isRegex, (value: boolean): void => { this.draft.isRegex = value; }, opening);
    this.editorFlag('作用于标题', (): boolean => this.draft.scopeTitle, (value: boolean): void => { this.draft.scopeTitle = value; }, opening);
    this.editorFlag('作用于正文', (): boolean => this.draft.scopeContent, (value: boolean): void => { this.draft.scopeContent = value; }, opening);
    this.editorFlag('作用于书源导入', (): boolean => this.draft.scopeSource, (value: boolean): void => { this.draft.scopeSource = value; }, opening);
  }
}
