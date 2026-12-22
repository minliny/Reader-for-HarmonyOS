import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressOpacity, readerPressScale, readerPressAnimation, readerPressTarget, ReaderPressTarget }
  from '../../../ui/foundation/ReaderPressMotion';
import { LengthMetrics } from '@kit.ArkUI';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerScaledBarHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { READER_FONT_NOTO_SANS_SC_UI_BOLD, READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../../../ui/foundation/ReaderFontFamilies';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { ReaderEditingScrollBinding } from '../../../ui/layout/ReaderEditingScrollBinding';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import type { ReaderReplacePreview } from '../application/ReaderReplaceContracts';
import type { ReaderControlReplaceDraft, ReaderReplaceRule } from '../application/ReaderReplaceQuickState';
import {
  assignReaderControlReplaceScopedError,
  clearReaderControlReplaceScopedErrors,
  createReaderControlReplaceDraft,
  createReaderControlReplaceState,
  createReaderControlReplaceScopedErrors,
  resolveReaderControlReplaceLayerStatus,
  ruleRowErrorMessage,
  type ReaderControlReplaceLayer,
  type ReaderControlReplaceLayerStatusView,
  type ReaderControlReplaceScopedErrors,
  type ReaderControlReplaceState,
} from '../presentation/ReaderControlReplaceState';
import { readerControlReplaceEndpoint } from './ReaderControlDirectoryGeometry';
import { parseReaderReplaceDraftInt } from '../presentation/ReaderControlState';

interface ReaderReplaceRuleRowItem {
  readonly rule: ReaderReplaceRule;
  readonly errorMessage: string;
}

function copyReplaceDraft(draft: ReaderControlReplaceDraft): ReaderControlReplaceDraft {
  return {
    original: draft.original,
    name: draft.name,
    pattern: draft.pattern,
    replacement: draft.replacement,
    group: draft.group,
    scope: draft.scope,
    excludeScope: draft.excludeScope,
    scopeTitle: draft.scopeTitle,
    scopeSource: draft.scopeSource,
    scopeContent: draft.scopeContent,
    isEnabled: draft.isEnabled,
    isRegex: draft.isRegex,
    timeoutMillisecond: draft.timeoutMillisecond,
    order: draft.order,
  };
}

@Component
struct ReaderReplaceEditorTextField {
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop text: string = '';
  @Prop inputIdentity: string = '';
  @Prop isEditable: boolean = true;
  editingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  onTextChange: (value: string) => void = (_value: string): void => {};

  build() {
    Column({ space: 3 }) {
      Text(this.label).fontSize(12).lineHeight('16fp').fontColor(readerAppColor('TOK_READ_MUTED', this.scheme));
      ReaderFormField({
        editingHost: this.editingHost,
        inputIdentity: this.inputIdentity,
        specId: 'reader-replace-text',
        scheme: this.scheme,
        text: this.text,
        fieldAccessibilityLabel: this.label,
        isEditable: this.isEditable,
        onTextChange: (text: string): void => {
          if (this.isEditable) this.onTextChange(text);
        },
      });
    }.width('100%').alignItems(HorizontalAlign.Start);
  }
}

@Component
struct ReaderReplaceEditorFlagRow {
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop value: boolean = false;
  @Prop actionEnabled: boolean = true;
  @Prop inputIdentity: string = '';
  onToggle: (enabled: boolean) => void = (_enabled: boolean): void => {};

  build() {
    Row({ space: 8 }) {
      Text(this.label).fontSize(13.5).lineHeight('18fp').layoutWeight(1).fontColor(readerAppColor('TOK_READ_INK', this.scheme));
      Stack({ alignContent: Alignment.Center }) {
        ReaderToggle({
          value: this.value,
          actionEnabled: this.actionEnabled,
          inputIdentity: this.inputIdentity,
          accessibilityLabel: this.label,
          onToggle: (enabled: boolean): void => {
            if (this.actionEnabled) this.onToggle(enabled);
          },
        });
      }.width(44).height(44).flexShrink(0);
    }.width('100%').constraintSize({ minHeight: 44 }).alignItems(VerticalAlign.Center);
  }
}

@Component
export struct ReaderControlReplaceContent {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  private readonly editingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  private readonly editorScroll: ReaderEditingScrollBinding = new ReaderEditingScrollBinding();
  private readonly editorScroller: Scroller = new Scroller();
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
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
  onOpenRulesManagement?: () => void = undefined;
  onTemporaryLayerChange: (active: boolean) => void = (_active: boolean): void => {};
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressTarget: ReaderPressTarget | undefined = undefined;
  @State private layer: ReaderControlReplaceLayer = '';
  @State private draft: ReaderControlReplaceDraft = createReaderControlReplaceDraft();
  @State private orderDraftText: string = '0';
  @State private timeoutDraftText: string = '2000';
  @State private deleteCandidate: ReaderReplaceRule | undefined = undefined;
  @State private previewResult: ReaderReplacePreview | undefined = undefined;
  @State private previewLoading: boolean = false;
  @State private scopedErrors: ReaderControlReplaceScopedErrors = createReaderControlReplaceScopedErrors();
  @State private localPending: boolean = false;
  private presentationRevision: number = 0;
  private mounted: boolean = false;
  private lastSessionKey: string = '';
  private readonly ruleRows = new ReaderArrayDataSource<ReaderReplaceRuleRowItem>();
  private showingFullRules: boolean = false;

  aboutToAppear(): void {
    this.lastSessionKey = this.state.sessionKey;
    this.mounted = true;
    this.syncRules();
  }

  aboutToDisappear(): void {
    this.pressTarget = undefined;
    this.mounted = false;
    this.dismissTemporaryLayer();
  }

  private onSourceChanged(): void {
    if (this.state.sessionKey !== this.lastSessionKey) {
      this.lastSessionKey = this.state.sessionKey;
      this.dismissTemporaryLayer();
      this.scopedErrors = createReaderControlReplaceScopedErrors();
      this.previewLoading = false;
    }
    if (this.layer === 'delete' && !this.localPending && !this.state.mutationPending &&
      (this.deleteCandidate === undefined ||
        !this.state.rules.some((item: ReaderReplaceRule): boolean => item.id === this.deleteCandidate?.id))) {
      this.dismissTemporaryLayer();
    }
    if (this.layer === 'editor' && this.state.errorMessage.length > 0) {
      this.scrollEditorStatusIntoView();
    }
    this.syncRules();
  }

  private onMotionChanged(): void {
    if (!this.currentInputEnabled()) this.pressTarget = undefined;
    if (this.showingFullRules !== this.fullView()) this.syncRules();
    if (this.motionProgress > 0 && this.motionProgress < 1) this.dismissTemporaryLayer();
  }

  private currentInputEnabled(): boolean {
    return this.mounted && this.interactionEnabled && (this.inputCurrent?.() ?? true);
  }

  private fullView(): boolean { return this.motionProgress >= 1; }
  private fullInput(): boolean { return readerControlReplaceEndpoint(this.motionProgress, this.currentInputEnabled()) === 'full'; }
  private quickInput(): boolean { return readerControlReplaceEndpoint(this.motionProgress, this.currentInputEnabled()) === 'quick'; }

  private statusViewState(): ReaderControlReplaceLayerStatusView {
    return resolveReaderControlReplaceLayerStatus(
      this.layer,
      this.state,
      this.scopedErrors,
      this.localPending,
      this.previewLoading,
      this.previewResult !== undefined,
    );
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
    this.editingHost.dismiss();
    if (this.layer === '' && !this.localPending && !this.previewLoading) return;
    const previousLayer = this.layer;
    this.presentationRevision += 1;
    this.localPending = false;
    this.previewLoading = false;
    if (previousLayer !== '') {
      const suppressState = previousLayer !== 'preview' &&
        this.state.errorMessage.length > 0 &&
        this.state.writeBlocked !== true &&
        !this.state.writeUncertain &&
        !this.state.canonicalReloadRequired
        ? this.state.revision
        : -1;
      this.scopedErrors = clearReaderControlReplaceScopedErrors(this.scopedErrors, previousLayer, suppressState);
      this.onTemporaryLayerChange(false);
    }
    this.layer = '';
    this.deleteCandidate = undefined;
    this.previewResult = undefined;
  }

  private syncRules(): void {
    this.showingFullRules = this.fullView();
    const visibleRules = this.showingFullRules ? this.state.rules : this.state.rules.slice(0, 3);
    const rows: ReaderReplaceRuleRowItem[] = visibleRules.map((rule: ReaderReplaceRule): ReaderReplaceRuleRowItem => ({
      rule,
      errorMessage: ruleRowErrorMessage(this.scopedErrors, rule.id),
    }));
    this.ruleRows.syncRows(rows,
      (item: ReaderReplaceRuleRowItem): string => String(item.rule.id),
      (prev: ReaderReplaceRuleRowItem, next: ReaderReplaceRuleRowItem): boolean =>
        prev.rule.name !== next.rule.name || prev.rule.pattern !== next.rule.pattern ||
        prev.rule.replacement !== next.rule.replacement || prev.rule.isEnabled !== next.rule.isEnabled ||
        this.scopeSummary(prev.rule) !== this.scopeSummary(next.rule) || prev.errorMessage !== next.errorMessage);
  }

  private compactSegments(): boolean {
    // Back control (quick mode only) + gap, segment insets and gap, then two four-glyph labels at 12.5fp.
    return this.systemFontScale >= 1.6 && this.availableWidth < (this.fullView() ? 16 : 56) + 100 * this.systemFontScale;
  }

  private ruleCurrent(rule: ReaderReplaceRule): ReaderReplaceRule | undefined {
    if (!this.readyInput() || this.layer !== '') return undefined;
    const index = this.state.rules.findIndex((item: ReaderReplaceRule): boolean => item.id === rule.id);
    return index >= 0 && (this.fullInput() || index < 3) ? this.state.rules[index] : undefined;
  }

  private segmentHeight(): number {
    return readerScaledBarHeight(30, 18, this.systemFontScale, 4);
  }

  @Builder
  private controls() {
    Column({ space: 6 }) {
      Row({ space: 8 }) {
        if (!this.fullView()) {
          Button({ type: ButtonType.Circle, stateEffect: false }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('back'), iconSize: 16,
              iconColor: readerAppColor('TOK_READ_INK', this.appThemeScheme),
            });
          }
            .width(36).height(36).margin(4).padding(0)
            .responseRegion({ x: -4, y: -4, width: 44, height: 44 })
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
            .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_READ_STRIP', this.appThemeScheme),
              this.appThemeScheme, 18, 18, this.quickInput(), this.pressTarget?.key === 'back', false))
            .scale(readerPressScale(this.pressTarget?.key === 'back', this.reduceMotion))
            .opacity(readerPressOpacity(this.pressTarget?.key === 'back', this.reduceMotion))
            .animation(readerPressAnimation(this.reduceMotion))
            .onTouch((event: TouchEvent): void => { this.pressTarget = readerPressTarget(event, this.pressTarget, 'back', this.quickInput()); })
            .accessibilityText('返回')
            .hitTestBehavior(this.quickInput() ? HitTestMode.Default : HitTestMode.None)
            .onClick((): void => { if (this.quickInput()) this.onBack(); });
        }

        Row({ space: 4 }) {
          Button(this.compactSegments() ? '规则' : '规则列表', { type: ButtonType.Normal, stateEffect: false })
            .accessibilityText('规则列表')
            .layoutWeight(1).height(this.segmentHeight()).padding(0).borderRadius(8)
            .fontFamily(this.layer !== 'preview' ? READER_FONT_NOTO_SANS_SC_UI_BOLD : READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
            .fontSize(12.5).fontWeight(this.layer !== 'preview' ? FontWeight.Bold : FontWeight.Medium)
            .fontColor(readerAppColor(this.layer !== 'preview' ? 'TOK_READ_PRIMARY' : 'TOK_READ_MUTED', this.appThemeScheme))
            .attributeModifier(new ReaderPressFeedback(readerAppColor(this.layer !== 'preview' ? 'TOK_READ_ELEVATED' : 'app.surface.transparent', this.appThemeScheme),
              this.appThemeScheme, 8, 8, this.fullInput() || this.quickInput(), this.pressTarget?.key === 'list', false))
            .scale(readerPressScale(this.pressTarget?.key === 'list', this.reduceMotion))
            .opacity(readerPressOpacity(this.pressTarget?.key === 'list', this.reduceMotion))
            .animation(readerPressAnimation(this.reduceMotion))
            .onTouch((event: TouchEvent): void => { this.pressTarget = readerPressTarget(event, this.pressTarget, 'list', this.fullInput() || this.quickInput()); })
            .accessibilitySelected(this.layer !== 'preview')
            .responseRegion(readerActionTouchRegion('100%', this.segmentHeight()))
            .hitTestBehavior(this.currentInputEnabled() ? HitTestMode.Default : HitTestMode.None)
            .onClick((): void => { if (this.layer === 'preview' && (this.fullInput() || this.quickInput())) this.cancelTemporaryLayer(); });
          Button(this.compactSegments() ? '预览' : '预览效果', { type: ButtonType.Normal, stateEffect: false })
            .accessibilityText('预览效果')
            .layoutWeight(1).height(this.segmentHeight()).padding(0).borderRadius(8)
            .fontFamily(this.layer === 'preview' ? READER_FONT_NOTO_SANS_SC_UI_BOLD : READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
            .fontSize(12.5).fontWeight(this.layer === 'preview' ? FontWeight.Bold : FontWeight.Medium)
            .fontColor(readerAppColor(this.layer === 'preview' ? 'TOK_READ_PRIMARY' : 'TOK_READ_MUTED', this.appThemeScheme))
            .attributeModifier(new ReaderPressFeedback(readerAppColor(this.layer === 'preview' ? 'TOK_READ_ELEVATED' : 'app.surface.transparent', this.appThemeScheme),
              this.appThemeScheme, 8, 8, this.readyInput(), this.pressTarget?.key === 'preview', false))
            .scale(readerPressScale(this.pressTarget?.key === 'preview', this.reduceMotion))
            .opacity(readerPressOpacity(this.pressTarget?.key === 'preview', this.reduceMotion,
              this.readyBusinessState() ? 1 : 0.45))
            .animation(readerPressAnimation(this.reduceMotion))
            .onTouch((event: TouchEvent): void => { this.pressTarget = readerPressTarget(event, this.pressTarget, 'preview', this.readyInput()); })
            .accessibilitySelected(this.layer === 'preview')
            .accessibilityDescription(this.readyBusinessState() ? '' : '当前不可预览')
            .responseRegion(readerActionTouchRegion('100%', this.segmentHeight()))
            .enabled(this.readyBusinessState())
            .hitTestBehavior(this.readyInput() ? HitTestMode.Default : HitTestMode.None)
            .onClick((): void => { if (this.readyInput()) void this.preview(); });
        }
          .layoutWeight(1).height(this.segmentHeight() + 6).padding(3)
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
          .borderRadius(10)
          .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.appThemeScheme));

        if (!this.fullView() && this.systemFontScale < 1.6) this.managementActions();
      }.width('100%').constraintSize({ minHeight: 44 }).alignItems(VerticalAlign.Center);

      if (this.fullView() && this.systemFontScale < 1.6) this.managementActions();
    }.width('100%').padding({ bottom: 4 });
  }

  @Builder
  private managementActions() {
    if (!this.fullView()) {
      ReaderButton({
        label: '完整管理',
        variant: 'tonal',
        visualSize: 'small',
        scheme: this.appThemeScheme,
        focusId: 'reader-control-replace-expand',
        onAction: (): void => { if (this.quickInput()) this.onExpand(); },
      }).hitTestBehavior(this.quickInput() ? HitTestMode.Default : HitTestMode.None);
    } else {
      Flex({
        wrap: FlexWrap.Wrap,
        justifyContent: FlexAlign.Start,
        alignItems: ItemAlign.Center,
        space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(6) },
      }) {
        ReaderButton({
          label: '新增规则',
          variant: 'primary',
          visualSize: 'small',
          scheme: this.appThemeScheme,
          actionEnabled: this.readyBusinessState(),
          focusId: `${this.state.sessionKey}:replace-editor:add`,
          onAction: (): void => this.openEditor(),
        }).hitTestBehavior(this.readyInput() ? HitTestMode.Default : HitTestMode.None);
        ReaderButton({
          label: '导入',
          variant: 'tonal',
          visualSize: 'small',
          scheme: this.appThemeScheme,
          actionEnabled: this.readyBusinessState(),
          onAction: (): void => this.openImport(),
        }).hitTestBehavior(this.readyInput() ? HitTestMode.Default : HitTestMode.None);
        ReaderButton({
          label: '导出',
          variant: 'tonal',
          visualSize: 'small',
          scheme: this.appThemeScheme,
          actionEnabled: this.readyBusinessState(),
          onAction: (): void => { if (this.readyInput()) void this.perform(this.onExport); },
        }).hitTestBehavior(this.readyInput() ? HitTestMode.Default : HitTestMode.None);
        if (this.onOpenRulesManagement !== undefined) {
          ReaderButton({
            label: '规则管理',
            variant: 'tonal',
            visualSize: 'small',
            scheme: this.appThemeScheme,
            actionEnabled: this.readyBusinessState(),
            focusId: `${this.state.sessionKey}:replace-editor:rules-management`,
            onAction: (): void => { if (this.readyInput()) this.onOpenRulesManagement?.(); },
          }).hitTestBehavior(this.readyInput() ? HitTestMode.Default : HitTestMode.None);
        }
      }.width('100%');
    }
  }

  @Builder
  private row(item: ReaderReplaceRuleRowItem) {
    Column({ space: 4 }) {
      Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(6) } }) {
        Column({ space: 3 }) {
          Text(item.rule.name)
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontWeight(FontWeight.Medium)
            .fontSize(13.5).lineHeight('18fp')
            .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
            .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
          if (this.fullView()) {
            Text(`${item.rule.pattern} → ${item.rule.replacement}`)
              .fontSize(12).lineHeight('16fp')
              .fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme))
              .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
            Text(this.scopeSummary(item.rule))
              .fontSize(11).lineHeight('15fp')
              .fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme))
              .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }
        }.width(this.fullView() && this.systemFontScale >= 1.6 ? '100%' : 70)
          .flexGrow(1).alignItems(HorizontalAlign.Start);
        Stack({ alignContent: Alignment.Center }) {
          ReaderToggle({
            value: item.rule.isEnabled,
            actionEnabled: this.readyBusinessState(),
            inputIdentity: `replace-rule:${item.rule.id}`,
            accessibilityLabel: `${item.rule.name} 启用`,
            onToggle: (enabled: boolean): void => {
              const current = this.ruleCurrent(item.rule);
              if (current !== undefined) {
                void this.perform((): Promise<void> => this.onToggle(current, enabled), undefined, current.id);
              }
            },
          }).hitTestBehavior(this.readyInput() ? HitTestMode.Default : HitTestMode.None);
        }.width(44).height(44).flexShrink(0)
          .hitTestBehavior(this.readyInput() ? HitTestMode.Default : HitTestMode.None);
        if (this.fullView()) {
          ReaderButton({
            label: '编辑',
            variant: 'subtle',
            visualSize: 'medium',
            scheme: this.appThemeScheme,
            actionEnabled: this.readyBusinessState(),
            focusId: `${this.state.sessionKey}:replace-editor:edit:${item.rule.id}`,
            onAction: (): void => {
              const current = this.ruleCurrent(item.rule);
              if (current !== undefined) this.openEditor(current);
            },
          }).hitTestBehavior(this.readyInput() ? HitTestMode.Default : HitTestMode.None);
          ReaderButton({
            label: '删除',
            scheme: this.appThemeScheme,
            variant: 'danger',
            actionEnabled: this.readyBusinessState(),
            onAction: (): void => {
              const current = this.ruleCurrent(item.rule);
              if (current !== undefined) this.askDelete(current);
            },
          }).hitTestBehavior(this.readyInput() ? HitTestMode.Default : HitTestMode.None);
        }
      }.width('100%');
      if (item.errorMessage.length > 0) {
        Text(item.errorMessage)
          .width('100%')
          .fontSize(12).lineHeight('16fp')
          .fontColor(readerAppColor('TOK_DANGER', this.appThemeScheme));
      }
    }
      .width('100%').constraintSize({ minHeight: this.fullView() ? 64 : 60 })
      .padding({ left: 12, right: 12, top: 8, bottom: 8 })
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appThemeScheme) })
      .borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appThemeScheme))
      .margin({ bottom: 6 });
  }

  @Builder
  private statusView() {
    if (this.statusViewState().visible) {
      ForEach([`${this.layer}:${this.presentationRevision}:${this.state.writeOperationId ?? ''}`],
        (statusKey: string): void => {
          ReaderPageState({
            variant: 'inline',
            padded: false,
            loading: this.statusViewState().loading,
            message: this.statusViewState().message,
            actionLabel: this.statusViewState().actionKind === 'reload'
              ? (this.state.writeBlocked || this.state.writeUncertain
                ? this.state.recoveryLabel || '核对原规则操作'
                : '重试')
              : this.statusViewState().actionKind === 'preview-retry' ? '重试预览' : '',
            actionEnabled: this.statusViewState().actionKind === 'preview-retry'
              ? this.readyBusinessState()
              : !this.state.mutationPending && !this.localPending,
            onAction: (): void => {
              if (this.statusViewState().actionKind === 'preview-retry') {
                if (this.temporaryInputCurrent(this.presentationRevision)) void this.loadPreview(this.presentationRevision);
                return;
              }
              if (!this.currentInputEnabled()) return;
              const operationId = this.state.writeOperationId ?? '';
              if (statusKey === `${this.layer}:${this.presentationRevision}:${operationId}`) {
                this.reload(operationId.length > 0 ? operationId : undefined);
              }
            },
          }).hitTestBehavior(this.currentInputEnabled() ? HitTestMode.Default : HitTestMode.None);
        }, (statusKey: string): string => statusKey);
    }
  }

  @Builder
  private editorHeaderLeading(opening: number) {
    ReaderButton({
      label: '返回',
      variant: 'subtle',
      visualSize: 'small',
      scheme: this.appThemeScheme,
      focusId: `${this.state.sessionKey}:replace-editor:back`,
      actionEnabled: this.canCancelTemporaryLayer(),
      onAction: (): void => { if (this.temporaryInputCurrent(opening)) this.cancelTemporaryLayer(); },
    }).hitTestBehavior(this.temporaryInputCurrent(opening) ? HitTestMode.Default : HitTestMode.None);
  }

  @Builder
  private editorHeader(opening: number) {
    ReaderBoundedSurfaceHeader({
      specId: 'reader-replace-editor',
      scheme: this.appThemeScheme === 'night' ? 'night' : 'day',
      title: this.temporaryTitle(),
      leading: (): void => { this.editorHeaderLeading(opening); },
    });
  }

  @Builder
  private editBody(opening: number) {
    Column({ space: 6 }) {
      if (this.layer === 'editor') {
        this.editorFields(opening);
        ReaderButton({
          label: '保存',
          variant: 'primary',
          visualSize: 'medium',
          scheme: this.appThemeScheme,
          actionEnabled: this.readyBusinessState(),
          onAction: (): void => { if (this.temporaryInputCurrent(opening)) void this.saveEditor(); },
        }).hitTestBehavior(this.temporaryInputCurrent(opening) ? HitTestMode.Default : HitTestMode.None);
      } else if (this.layer === 'delete') {
        Text(`确定删除“${this.deleteCandidate?.name ?? ''}”吗？`).fontSize(14).lineHeight('20fp')
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
        ReaderButton({
          label: '确认删除',
          variant: 'danger',
          scheme: this.appThemeScheme,
          actionEnabled: this.readyBusinessState(),
          onAction: (): void => {
            const candidate = this.deleteCandidate;
            const current = this.state.rules.find((item: ReaderReplaceRule): boolean => item.id === candidate?.id);
            if (candidate !== undefined && current !== undefined && this.temporaryInputCurrent(opening) && this.readyInput()) {
              void this.perform((): Promise<void> => this.onDelete(candidate), (): void => this.dismissTemporaryLayer());
            }
          },
        }).hitTestBehavior(this.temporaryInputCurrent(opening) ? HitTestMode.Default : HitTestMode.None);
      } else if (this.layer === 'import-confirm') {
        Text('导入将合并替换规则，相同规则将被覆盖。').fontSize(14).lineHeight('20fp')
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
        ReaderButton({
          label: '选择文件并导入',
          variant: 'primary',
          visualSize: 'medium',
          scheme: this.appThemeScheme,
          actionEnabled: this.readyBusinessState(),
          onAction: (): void => { if (this.temporaryInputCurrent(opening)) void this.confirmImport(); },
        }).hitTestBehavior(this.temporaryInputCurrent(opening) ? HitTestMode.Default : HitTestMode.None);
      } else if (this.previewResult !== undefined) {
        Text(this.previewResult.chapterTitle).fontSize(14.5).lineHeight('20fp').fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
        Text(`已保存 ${this.previewResult.storedRuleCount} 条，启用 ${this.previewResult.enabledRuleCount} 条${this.previewResult.truncated ? '；仅展示截取片段' : ''}`)
          .fontSize(12).lineHeight('17fp')
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme));
        Text('替换前').fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
        Text(this.previewResult.before).fontSize(13).lineHeight('19fp')
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme));
        Text('替换后').fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
        Text(this.previewResult.after).fontSize(13).lineHeight('19fp')
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
      }
      this.statusView();
    }.width('100%').alignItems(HorizontalAlign.Start)
      .hitTestBehavior(this.temporaryInputCurrent(opening) ? HitTestMode.Default : HitTestMode.None);
  }

  @Builder
  private editor(opening: number) {
    ReaderBoundedSurface({
      specId: 'reader-replace-editor',
      scheme: this.appThemeScheme === 'night' ? 'night' : 'day',
      surfaceWidth: this.availableWidth,
      surfaceHeight: this.availableHeight,
      header: (): void => { this.editorHeader(opening); },
      body: (): void => this.editorScrollBody(opening),
    }).transition(TransitionEffect.OPACITY.animation(readerMotionAnimateParam('reader.module.layer', this.reduceMotion)));
  }

  @Builder
  private editorScrollBody(opening: number) {
    Scroll(this.editorScroller) { this.editBody(opening); }.width('100%').layoutWeight(1)
      .align(Alignment.TopStart)
      .id(this.editorScroll.idFor(String(opening))).scrollBar(BarState.Auto)
      .onAppear((): void => {
        this.editorScroll.mount(this.getUIContext(), this.editingHost, this.editorScroller, (): number => 0, String(opening));
      })
      .onDisAppear((): void => this.editorScroll.unmount(String(opening)))
      .onAreaChange((): void => this.editingHost.refresh())
      .hitTestBehavior(this.temporaryInputCurrent(opening) ? HitTestMode.Default : HitTestMode.None);
  }

  build() {
    Stack() {
      Column({ space: 4 }) {
        this.controls();
        List({ space: 2 }) {
          // Let management actions wrap and scroll without displacing the entire rule list.
          if (this.systemFontScale >= 1.6) {
            ListItem() { this.managementActions(); }
          }
          if (this.layer === '' && this.statusViewState().visible) {
            ListItem() {
              Column() { this.statusView(); }.width('100%');
            }
          }
          LazyForEach(this.ruleRows, (item: ReaderReplaceRuleRowItem): void => {
            ListItem() { this.row(item); }
          }, (item: ReaderReplaceRuleRowItem): string => this.ruleRows.renderKey(item));
        }.width('100%').layoutWeight(1).scrollBar(BarState.Auto);
      }.width('100%').height('100%').accessibilityLevel(this.layer === '' ? 'auto' : 'no-hide-descendants')
        .hitTestBehavior(this.layer === '' && this.currentInputEnabled() ? HitTestMode.Default : HitTestMode.None);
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

  private editorDomainEnabled(): boolean {
    return this.layer === 'editor' && !this.localPending &&
      !this.state.mutationPending && !this.state.writeBlocked && !this.state.writeUncertain;
  }

  private editorTextEnabled(opening: number): boolean {
    return this.temporaryInputCurrent(opening) && this.editorDomainEnabled();
  }

  private setLayer(layer: ReaderControlReplaceLayer): void {
    this.presentationRevision += 1;
    this.layer = layer;
    this.scopedErrors = clearReaderControlReplaceScopedErrors(
      clearReaderControlReplaceScopedErrors(this.scopedErrors, layer),
      'rule',
    );
    this.syncRules();
    this.localPending = false;
    this.previewLoading = false;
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

  private async perform<Result>(action: () => Promise<Result>, admit?: (result: Result) => void, ruleId?: number): Promise<void> {
    if (this.localPending || this.state.mutationPending || !this.currentInputEnabled()) return;
    const revision = this.presentationRevision;
    const targetLayer = this.layer;
    const key = this.state.sessionKey;
    const current = (): boolean => revision === this.presentationRevision && key === this.state.sessionKey;
    this.localPending = true;
    this.scopedErrors = clearReaderControlReplaceScopedErrors(this.scopedErrors, targetLayer);
    this.syncRules();
    try {
      const result = await action();
      if (current()) admit?.(result);
    } catch (error) {
      if (current()) {
        const suppress = ruleId !== undefined &&
          this.state.writeBlocked !== true &&
          !this.state.writeUncertain &&
          !this.state.canonicalReloadRequired
          ? this.state.revision
          : -1;
        this.scopedErrors = assignReaderControlReplaceScopedError(
          this.scopedErrors, targetLayer, errorMessageOf(error), ruleId, suppress);
        this.syncRules();
        if (targetLayer === 'editor') this.scrollEditorStatusIntoView();
      }
    } finally {
      if (current()) this.localPending = false;
    }
  }

  private async preview(): Promise<void> {
    if (this.layer !== '' || !this.readyInput()) return;
    this.previewResult = undefined;
    this.setLayer('preview');
    await this.loadPreview(this.presentationRevision);
  }

  private async loadPreview(revision: number): Promise<void> {
    if (this.layer !== 'preview' || revision !== this.presentationRevision ||
      this.previewResult !== undefined || !this.readyInput()) return;
    this.previewLoading = true;
    try {
      await this.perform(this.onPreview, (preview: ReaderReplacePreview): void => { this.previewResult = preview; });
    } finally {
      if (revision === this.presentationRevision) this.previewLoading = false;
    }
  }

  private reload(operationId?: string): void {
    if (this.state.mutationPending || this.localPending) return;
    if (operationId !== undefined && this.state.writeOperationId !== operationId) return;
    void this.perform(async (): Promise<void> => this.onReload(operationId), (): void => {
      if (this.layer !== '' && this.layer !== 'preview' && this.state.status === 'ready' &&
        !this.state.mutationPending && !this.state.writeBlocked &&
        !this.state.writeUncertain && !this.state.canonicalReloadRequired) {
        this.dismissTemporaryLayer();
      }
    });
  }

  private scopeSummary(rule: ReaderReplaceRule): string {
    return `${rule.scope || '全部书籍'} · ${rule.scopeTitle ? '标题 ' : ''}${rule.scopeContent ? '正文 ' : ''}${rule.scopeSource ? '书源 ' : ''}${rule.isRegex ? '正则' : '纯文本'}`;
  }

  private canCancelTemporaryLayer(): boolean {
    return !this.state.mutationPending && (!this.localPending || (this.layer === 'preview' && this.previewLoading));
  }

  private cancelTemporaryLayer(): void {
    if (!this.canCancelTemporaryLayer()) return;
    this.dismissTemporaryLayer();
  }

  private scrollEditorStatusIntoView(): void {
    if (this.layer !== 'editor') return;
    try {
      const context = this.getUIContext();
      context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
        if (!this.mounted || this.layer !== 'editor') return;
        try { this.editorScroller.scrollEdge(Edge.Bottom); } catch (_) { /* Scroller may detach before layout settles. */ }
      }));
    } catch (_) { /* Detached test hosts have no UIContext frame callback. */ }
  }

  private async saveEditor(): Promise<void> {
    if (this.layer !== 'editor' || !this.fullInput() || !this.readyInput()) return;
    const orderParsed = parseReaderReplaceDraftInt(this.orderDraftText, -2147483648, 2147483647);
    if (!orderParsed.valid) {
      this.scopedErrors = assignReaderControlReplaceScopedError(this.scopedErrors, 'editor', '排序必须为有效整数');
      this.scrollEditorStatusIntoView();
      return;
    }
    const timeoutParsed = parseReaderReplaceDraftInt(this.timeoutDraftText, 1);
    if (!timeoutParsed.valid) {
      this.scopedErrors = assignReaderControlReplaceScopedError(this.scopedErrors, 'editor', '执行超时必须为大于 0 的整数');
      this.scrollEditorStatusIntoView();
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

  private clearEditorError(): void {
    if (this.scopedErrors.editorError.length > 0) {
      this.scopedErrors = clearReaderControlReplaceScopedErrors(this.scopedErrors, 'editor');
    }
  }

  private updateDraft(apply: (draft: ReaderControlReplaceDraft) => void): void {
    const next = copyReplaceDraft(this.draft);
    apply(next);
    this.draft = next;
    this.clearEditorError();
  }

  @Builder
  private editorFields(opening: number) {
    ReaderReplaceEditorTextField({
      scheme: this.appThemeScheme,
      label: '名称',
      text: this.draft.name,
      inputIdentity: `${this.state.sessionKey}:${opening}:名称`,
      isEditable: this.editorDomainEnabled(),
      editingHost: this.editingHost,
      onTextChange: (value: string): void => {
        if (this.editorTextEnabled(opening)) this.updateDraft((d: ReaderControlReplaceDraft): void => { d.name = value; });
      },
    });
    ReaderReplaceEditorTextField({
      scheme: this.appThemeScheme,
      label: '匹配内容',
      text: this.draft.pattern,
      inputIdentity: `${this.state.sessionKey}:${opening}:匹配内容`,
      isEditable: this.editorDomainEnabled(),
      editingHost: this.editingHost,
      onTextChange: (value: string): void => {
        if (this.editorTextEnabled(opening)) this.updateDraft((d: ReaderControlReplaceDraft): void => { d.pattern = value; });
      },
    });
    ReaderReplaceEditorTextField({
      scheme: this.appThemeScheme,
      label: '替换为（可留空）',
      text: this.draft.replacement,
      inputIdentity: `${this.state.sessionKey}:${opening}:替换为（可留空）`,
      isEditable: this.editorDomainEnabled(),
      editingHost: this.editingHost,
      onTextChange: (value: string): void => {
        if (this.editorTextEnabled(opening)) this.updateDraft((d: ReaderControlReplaceDraft): void => { d.replacement = value; });
      },
    });
    ReaderReplaceEditorTextField({
      scheme: this.appThemeScheme,
      label: '分组',
      text: this.draft.group,
      inputIdentity: `${this.state.sessionKey}:${opening}:分组`,
      isEditable: this.editorDomainEnabled(),
      editingHost: this.editingHost,
      onTextChange: (value: string): void => {
        if (this.editorTextEnabled(opening)) this.updateDraft((d: ReaderControlReplaceDraft): void => { d.group = value; });
      },
    });
    ReaderReplaceEditorTextField({
      scheme: this.appThemeScheme,
      label: '包含书名／书源范围（留空为全部）',
      text: this.draft.scope,
      inputIdentity: `${this.state.sessionKey}:${opening}:包含书名／书源范围（留空为全部）`,
      isEditable: this.editorDomainEnabled(),
      editingHost: this.editingHost,
      onTextChange: (value: string): void => {
        if (this.editorTextEnabled(opening)) this.updateDraft((d: ReaderControlReplaceDraft): void => { d.scope = value; });
      },
    });
    ReaderReplaceEditorTextField({
      scheme: this.appThemeScheme,
      label: '排除范围',
      text: this.draft.excludeScope,
      inputIdentity: `${this.state.sessionKey}:${opening}:排除范围`,
      isEditable: this.editorDomainEnabled(),
      editingHost: this.editingHost,
      onTextChange: (value: string): void => {
        if (this.editorTextEnabled(opening)) this.updateDraft((d: ReaderControlReplaceDraft): void => { d.excludeScope = value; });
      },
    });
    ReaderReplaceEditorTextField({
      scheme: this.appThemeScheme,
      label: '排序（整数）',
      text: this.orderDraftText,
      inputIdentity: `${this.state.sessionKey}:${opening}:排序（整数）`,
      isEditable: this.editorDomainEnabled(),
      editingHost: this.editingHost,
      onTextChange: (value: string): void => {
        if (this.editorTextEnabled(opening)) { this.orderDraftText = value; this.clearEditorError(); }
      },
    });
    ReaderReplaceEditorTextField({
      scheme: this.appThemeScheme,
      label: '执行超时（毫秒）',
      text: this.timeoutDraftText,
      inputIdentity: `${this.state.sessionKey}:${opening}:执行超时（毫秒）`,
      isEditable: this.editorDomainEnabled(),
      editingHost: this.editingHost,
      onTextChange: (value: string): void => {
        if (this.editorTextEnabled(opening)) { this.timeoutDraftText = value; this.clearEditorError(); }
      },
    });
    ReaderReplaceEditorFlagRow({
      scheme: this.appThemeScheme,
      label: '启用规则',
      value: this.draft.isEnabled,
      actionEnabled: this.editorDomainEnabled(),
      inputIdentity: `replace-flag:${opening}:启用规则`,
      onToggle: (value: boolean): void => {
        if (this.editorTextEnabled(opening)) this.updateDraft((d: ReaderControlReplaceDraft): void => { d.isEnabled = value; });
      },
    }).hitTestBehavior(this.temporaryInputCurrent(opening) ? HitTestMode.Default : HitTestMode.None);
    ReaderReplaceEditorFlagRow({
      scheme: this.appThemeScheme,
      label: '正则表达式',
      value: this.draft.isRegex,
      actionEnabled: this.editorDomainEnabled(),
      inputIdentity: `replace-flag:${opening}:正则表达式`,
      onToggle: (value: boolean): void => {
        if (this.editorTextEnabled(opening)) this.updateDraft((d: ReaderControlReplaceDraft): void => { d.isRegex = value; });
      },
    }).hitTestBehavior(this.temporaryInputCurrent(opening) ? HitTestMode.Default : HitTestMode.None);
    ReaderReplaceEditorFlagRow({
      scheme: this.appThemeScheme,
      label: '作用于标题',
      value: this.draft.scopeTitle,
      actionEnabled: this.editorDomainEnabled(),
      inputIdentity: `replace-flag:${opening}:作用于标题`,
      onToggle: (value: boolean): void => {
        if (this.editorTextEnabled(opening)) this.updateDraft((d: ReaderControlReplaceDraft): void => { d.scopeTitle = value; });
      },
    }).hitTestBehavior(this.temporaryInputCurrent(opening) ? HitTestMode.Default : HitTestMode.None);
    ReaderReplaceEditorFlagRow({
      scheme: this.appThemeScheme,
      label: '作用于正文',
      value: this.draft.scopeContent,
      actionEnabled: this.editorDomainEnabled(),
      inputIdentity: `replace-flag:${opening}:作用于正文`,
      onToggle: (value: boolean): void => {
        if (this.editorTextEnabled(opening)) this.updateDraft((d: ReaderControlReplaceDraft): void => { d.scopeContent = value; });
      },
    }).hitTestBehavior(this.temporaryInputCurrent(opening) ? HitTestMode.Default : HitTestMode.None);
    ReaderReplaceEditorFlagRow({
      scheme: this.appThemeScheme,
      label: '作用于书源导入',
      value: this.draft.scopeSource,
      actionEnabled: this.editorDomainEnabled(),
      inputIdentity: `replace-flag:${opening}:作用于书源导入`,
      onToggle: (value: boolean): void => {
        if (this.editorTextEnabled(opening)) this.updateDraft((d: ReaderControlReplaceDraft): void => { d.scopeSource = value; });
      },
    }).hitTestBehavior(this.temporaryInputCurrent(opening) ? HitTestMode.Default : HitTestMode.None);
  }
}
