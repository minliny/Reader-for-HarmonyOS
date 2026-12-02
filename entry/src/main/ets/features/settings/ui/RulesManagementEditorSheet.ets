import { type ReaderNavigationPreferences } from '../../../app/HarmonyCapabilityPolicy';
import { isReaderProductSurfaceEnabled } from '../../../app/ReaderProductScope';
import type { ReaderFormFieldSpecId } from '../../../ui/controls/ReaderControlSpecs';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroup';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_APP_ROW_DETAIL,
  TYPE_APP_ROW_LABEL,
  TYPE_FORM_HINT,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderEditingScrollBinding } from '../../../ui/layout/ReaderEditingScrollBinding';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import {
  DialogActionView,
  ReaderDialogSurface,
  readerDialogCardTransition,
  readerDialogScrimTransition,
} from '../../../ui/surfaces/ReaderDialogSurface';
import { ReaderDialogViewport } from '../../../ui/surfaces/ReaderDialogViewport';
import { defaultNavigationPreferences, ReaderModalScrimModifier } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import type {
  ManagedDictRule,
  ManagedReplaceRule,
  ManagedRuleSubscription,
  ManagedTxtTocRule,
  RulesTabKind,
} from '../presentation/RulesManagementViewModel';

const SUBSCRIPTION_L0_CHOICES: ReaderOptionChoice[] = [
  { id: '0', label: '书源' },
  { id: '2', label: '替换规则' },
];

const SUBSCRIPTION_EXTENDED_CHOICES: ReaderOptionChoice[] = [
  { id: '0', label: '书源' },
  { id: '1', label: 'RSS' },
  { id: '2', label: '替换' },
];

export interface RulesEditorReplaceFormState {
  id: number;
  name: string;
  group: string;
  pattern: string;
  replacement: string;
  scope: string;
  excludeScope: string;
  isEnabled: boolean;
  isRegex: boolean;
  scopeTitle: boolean;
  scopeSource: boolean;
  scopeContent: boolean;
  timeoutMsText: string;
  orderText: string;
}

export interface RulesEditorTxtFormState {
  id: number;
  name: string;
  rule: string;
  example: string;
  enable: boolean;
  orderText: string;
}

export interface RulesEditorDictFormState {
  editingOriginalName: string;
  name: string;
  urlRule: string;
  showRule: string;
  enabled: boolean;
  orderText: string;
}

export interface RulesEditorSubscriptionFormState {
  id: number;
  name: string;
  url: string;
  subType: number;
  autoUpdate: boolean;
  update: number;
  orderText: string;
}

export interface RulesEditorSeed {
  revision: number;
  kind: RulesTabKind;
  replaceRule?: ManagedReplaceRule;
  txtRule?: ManagedTxtTocRule;
  dictRule?: ManagedDictRule;
  subscription?: ManagedRuleSubscription;
}

export const EMPTY_RULES_EDITOR_SEED: RulesEditorSeed = {
  revision: 0,
  kind: 'replace',
};

@Component
export struct RulesManagementEditorSheet {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageLink('readerReduceMotion') private appReduceMotion: boolean = false;
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  @Prop @Watch('onSeedChanged') editorSeed: RulesEditorSeed = EMPTY_RULES_EDITOR_SEED;
  @Prop draftKeyPrefix: string = '';
  @Prop busy: boolean = false;
  @Prop saveEnabled: boolean = true;
  @Prop nonMutationEnabled: boolean = true;
  @Prop inputAllowedFlag: boolean = true;
  @Prop modalMaxHeight: number = 300;
  @Prop hasDialogHost: boolean = false;
  @Prop paneOriginX: number = 0;
  @Prop paneOriginY: number = 0;
  @Prop paneWidth: number = 0;
  @Prop paneHeight: number = 0;

  @State private localDraftRevision: number = 0;
  @State private editorError: string = '';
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
  private mounted: boolean = false;

  dialogEditingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  dialogScrollBinding: ReaderEditingScrollBinding = new ReaderEditingScrollBinding();
  dialogScroller: Scroller = new Scroller();

  isInputAllowed: () => boolean = (): boolean => false;
  isActionAllowed: (mutation: boolean) => boolean = (_mutation: boolean): boolean => false;
  onClose: () => void = (): void => {};
  onSubmitReplace: (form: RulesEditorReplaceFormState) => string = (_form: RulesEditorReplaceFormState): string => '';
  onSubmitTxt: (form: RulesEditorTxtFormState) => string = (_form: RulesEditorTxtFormState): string => '';
  onSubmitDict: (form: RulesEditorDictFormState) => string = (_form: RulesEditorDictFormState): string => '';
  onSubmitSubscription: (form: RulesEditorSubscriptionFormState) => string =
    (_form: RulesEditorSubscriptionFormState): string => '';

  aboutToAppear(): void {
    this.mounted = true;
    this.applySeed(this.editorSeed);
  }

  aboutToDisappear(): void {
    this.mounted = false;
  }

  private onSeedChanged(): void {
    this.applySeed(this.editorSeed);
  }

  private applySeed(seed: RulesEditorSeed): void {
    this.editorError = '';
    this.localDraftRevision += 1;
    if (seed.kind === 'replace') {
      const rule = seed.replaceRule;
      this.replaceId = rule?.id ?? -1;
      this.replaceName = rule?.name ?? '';
      this.replaceGroup = rule?.group ?? '';
      this.replacePattern = rule?.pattern ?? '';
      this.replaceValue = rule?.replacement ?? '';
      this.replaceScope = rule?.scope ?? '';
      this.replaceExcludeScope = rule?.excludeScope ?? '';
      this.replaceEnabled = rule?.isEnabled ?? true;
      this.replaceRegex = rule?.isRegex ?? true;
      this.replaceScopeTitle = rule?.scopeTitle ?? false;
      this.replaceScopeContent = rule?.scopeContent ?? true;
      this.replaceScopeSource = rule?.scopeSource ?? false;
      this.replaceTimeoutMsText = rule !== undefined ? `${rule.timeoutMillisecond}` : '3000';
      this.replaceOrder = rule !== undefined ? `${rule.order}` : '0';
    } else if (seed.kind === 'txt') {
      const rule = seed.txtRule;
      this.txtId = rule?.id ?? -1;
      this.txtName = rule?.name ?? '';
      this.txtRule = rule?.rule ?? '';
      this.txtExample = rule?.example ?? '';
      this.txtEnabled = rule?.enable ?? true;
      this.txtOrder = rule !== undefined ? `${rule.serialNumber}` : '-1';
    } else if (seed.kind === 'dict') {
      const rule = seed.dictRule;
      this.dictEditingOriginalName = rule?.name ?? '';
      this.dictName = rule?.name ?? '';
      this.dictUrl = rule?.urlRule ?? '';
      this.dictShow = rule?.showRule ?? '';
      this.dictEnabled = rule?.enabled ?? true;
      this.dictOrder = rule !== undefined ? `${rule.sortNumber}` : '0';
    } else {
      const rule = seed.subscription;
      this.subId = rule?.id ?? -1;
      this.subName = rule?.name ?? '';
      this.subUrl = rule?.url ?? '';
      this.subType = rule?.type ?? 0;
      this.subAutoUpdate = rule?.autoUpdate ?? false;
      this.subOrder = rule !== undefined ? `${rule.customOrder}` : '0';
      this.subUpdate = rule?.update ?? 0;
    }
  }

  private currentDraftKey(): string {
    return `${this.draftKeyPrefix}:${this.editorSeed.kind}:${this.editorSeed.revision}:${this.localDraftRevision}`;
  }

  private draftIsCurrent(key: string): boolean {
    return this.mounted && this.isInputAllowed() && key === this.currentDraftKey();
  }

  private restoreNativeDraft(key: string): void {
    if (this.mounted && key === this.currentDraftKey()) {
      this.localDraftRevision += 1;
    }
  }

  private editorTitle(): string {
    if (this.editorSeed.kind === 'replace') return this.replaceId < 0 ? '新增替换规则' : '编辑替换规则';
    if (this.editorSeed.kind === 'txt') return this.txtId < 0 ? '新增 TXT 规则' : '编辑 TXT 规则';
    if (this.editorSeed.kind === 'dict') return this.dictEditingOriginalName.length === 0 ? '新增字典规则' : '编辑字典规则';
    return this.subId < 0 ? '新增规则订阅' : '编辑规则订阅';
  }

  private editorSaveLabel(): string {
    if (this.editorSeed.kind === 'replace') return this.replaceId < 0 ? '新增' : '保存';
    if (this.editorSeed.kind === 'txt') return this.txtId < 0 ? '新增' : '保存';
    if (this.editorSeed.kind === 'dict') return this.dictEditingOriginalName.length === 0 ? '新增' : '保存';
    return this.subId < 0 ? '新增' : '保存';
  }

  private submitEditor(): void {
    if (this.editorSeed.kind === 'replace') {
      this.editorError = this.onSubmitReplace({
        id: this.replaceId,
        name: this.replaceName,
        group: this.replaceGroup,
        pattern: this.replacePattern,
        replacement: this.replaceValue,
        scope: this.replaceScope,
        excludeScope: this.replaceExcludeScope,
        isEnabled: this.replaceEnabled,
        isRegex: this.replaceRegex,
        scopeTitle: this.replaceScopeTitle,
        scopeSource: this.replaceScopeSource,
        scopeContent: this.replaceScopeContent,
        timeoutMsText: this.replaceTimeoutMsText,
        orderText: this.replaceOrder,
      });
      return;
    }
    if (this.editorSeed.kind === 'txt') {
      this.editorError = this.onSubmitTxt({
        id: this.txtId,
        name: this.txtName,
        rule: this.txtRule,
        example: this.txtExample,
        enable: this.txtEnabled,
        orderText: this.txtOrder,
      });
      return;
    }
    if (this.editorSeed.kind === 'dict') {
      this.editorError = this.onSubmitDict({
        editingOriginalName: this.dictEditingOriginalName,
        name: this.dictName,
        urlRule: this.dictUrl,
        showRule: this.dictShow,
        enabled: this.dictEnabled,
        orderText: this.dictOrder,
      });
      return;
    }
    this.editorError = this.onSubmitSubscription({
      id: this.subId,
      name: this.subName,
      url: this.subUrl,
      subType: this.subType,
      autoUpdate: this.subAutoUpdate,
      update: this.subUpdate,
      orderText: this.subOrder,
    });
  }

  private dialogHost(): ReaderRectVp | undefined {
    return this.hasDialogHost ?
      new ReaderRectVp(this.paneOriginX, this.paneOriginY, this.paneWidth, this.paneHeight) : undefined;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack().width('100%').height('100%')
        .attributeModifier(new ReaderModalScrimModifier(this.navigationPreferences, this.appThemeScheme,
          readerAppColor('app.scrim.modal', this.appThemeScheme)))
        .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
          [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
        .accessibilityLevel('no')
        .onClick((): void => {
          if (this.isInputAllowed() && !this.busy) this.onClose();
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
      closeEnabled: !this.busy,
      onClose: (): void => {
        if (this.isInputAllowed() && !this.busy) this.onClose();
      },
      actions: [
        new DialogActionView('cancel', '取消', 'default', !this.busy, true),
        new DialogActionView('save', this.editorSaveLabel(), 'primary', this.saveEnabled),
      ],
      onAction: (id: string): void => {
        if (!this.isInputAllowed()) return;
        if (id === 'cancel' && !this.busy) this.onClose();
        else if (id === 'save' && this.isActionAllowed(true)) this.submitEditor();
      },
      body: (): void => { this.editorBody(); },
    })
      .hitTestBehavior(HitTestMode.Default)
      .transition(readerDialogCardTransition(this.appReduceMotion));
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
        if (this.editorSeed.kind === 'replace') {
          this.replaceFields();
        } else if (this.editorSeed.kind === 'txt') {
          this.txtFields();
        } else if (this.editorSeed.kind === 'dict') {
          this.dictFields();
        } else {
          this.subscriptionFields();
        }
      }.width('100%').alignItems(HorizontalAlign.Start);
    }.width('100%').constraintSize({ maxHeight: this.modalMaxHeight })
      .scrollBar(BarState.Auto)
      .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
  }

  @Builder
  private replaceFields() {
    ForEach([this.currentDraftKey()], (draftKey: string): void => {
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
  }

  @Builder
  private txtFields() {
    ForEach([this.currentDraftKey()], (draftKey: string): void => {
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
  }

  @Builder
  private dictFields() {
    ForEach([this.currentDraftKey()], (draftKey: string): void => {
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
  }

  @Builder
  private subscriptionFields() {
    ForEach([this.currentDraftKey()], (draftKey: string): void => {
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
        actionEnabled: this.nonMutationEnabled &&
          !(this.subId >= 0 && this.subType === 1 && !isReaderProductSurfaceEnabled('rss')),
        onSelect: (id: string): void => {
          if (!this.isActionAllowed(false) || !this.draftIsCurrent(draftKey)) return;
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
        isEditable: this.inputAllowedFlag && fieldEditable,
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
}
