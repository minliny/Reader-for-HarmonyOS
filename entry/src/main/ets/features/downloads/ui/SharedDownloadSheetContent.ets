import { LengthMetrics } from '@kit.ArkUI';
import { readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressAnimation, readerPressOpacity, readerPressPointer,
  readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { formatDownloadStorageBytes } from '../application/DownloadCore';
import type { SharedDownloadAction } from '../application/SharedDownloadCoordinator';
import type { DownloadStorageSummary } from '../application/SharedDownloadStorageGateway';
import type { SharedDownloadActionCapabilities } from '../presentation/SharedDownloadActionPolicy';
import type { DownloadPolicy } from '../presentation/SharedDownloadPresentation';
import type { SharedDownloadFilterState, SharedDownloadFilterType } from '../presentation/SharedDownloadUiContract';

const MIB = 1024 * 1024;

@Component
export struct SharedDownloadMetricLine {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop label: string = '';
  @Prop value: string = '';

  build() {
    Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween, alignItems: ItemAlign.Center,
      space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(2) } }) {
      Text(this.label).fontSize(13.5).lineHeight('18fp').fontColor(readerAppColor('app.text.secondary', this.scheme));
      Text(this.value).fontSize(13.5).lineHeight('18fp').fontFeature('"tnum" 1').fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('app.text.heading', this.scheme));
    }.width('100%').constraintSize({ minHeight: 38 });
  }
}

@Component
export struct SharedDownloadActionButton {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop label: string = '';
  @Prop controlId: string = '';
  @Prop destructive: boolean = false;
  @Prop neutral: boolean = false;
  @Prop selected: boolean = false;
  @Prop variant: 'normal' | 'book' | 'read' | 'menu' = 'normal';
  @Prop fixed: boolean = false;
  @Prop @Watch('clearPress') actionEnabled: boolean = true;
  @Prop @Watch('clearPress') scrollCancelSeq: number = 0;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressPointer: number = -1;
  @State private rowPressed: boolean = false;
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.rowPressed = key.length > 0; });
  });
  isCurrent: () => boolean = (): boolean => true;
  onAction: () => void = (): void => {};

  aboutToDisappear(): void { this.clearPress(); }

  private clearPress(): void {
    this.rowPress.cancel();
    this.pressPointer = -1;
  }

  private observePress(event: TouchEvent): void {
    if (this.variant === 'book') event.stopPropagation();
    const enabled = this.actionEnabled && this.isCurrent();
    if (this.fixed) this.pressPointer = readerPressPointer(event, this.pressPointer, enabled);
    else this.rowPress.observe(event, 'action', enabled);
  }

  private pressed(): boolean { return this.actionEnabled && (this.fixed ? this.pressPointer >= 0 : this.rowPressed); }

  private surface(): ResourceColor {
    return readerAppColor(this.destructive ? 'app.action.destructiveSoft' : this.selected ? 'TOK_PRIMARY_DARK' :
      this.variant === 'menu' ? 'TOK_SURFACE_FIELD' : 'TOK_PRIMARY_SOFT', this.scheme);
  }

  build() {
    Button(this.label, { type: ButtonType.Capsule, stateEffect: false })
      .id(this.controlId)
      .constraintSize({ minWidth: 44, minHeight: this.systemFontScale >= 1.6 ? readerScaledControlHeight(this.variant === 'normal' ? 34 : 32, 18, this.systemFontScale) : (this.variant === 'normal' ? 34 : 32) })
      .padding(this.variant === 'read' || this.variant === 'menu' ? { left: 12, right: 12 } : { left: 14, right: 14 })
      .responseRegion(readerUnionTouchRegion('100%', this.variant === 'normal' ? 34 : 32))
      .fontSize(this.variant === 'normal' ? 12.5 : 12).fontWeight(FontWeight.Medium)
      .maxFontScale(Math.max(1, this.systemFontScale))
      .enabled(this.actionEnabled)
      .accessibilitySelected(this.variant === 'normal' && this.selected)
      .fontColor(readerAppColor(this.destructive ? 'app.action.destructive' :
        this.selected ? 'TOK_ON_PRIMARY' : 'TOK_PRIMARY_TEXT', this.scheme))
      .attributeModifier(new ReaderPressFeedback(this.surface(), this.scheme, 'native', undefined, this.actionEnabled, this.pressed(), false))
      .scale(readerPressScale(this.pressed(), this.reduceMotion))
      .opacity(readerPressOpacity(this.pressed(), this.reduceMotion, this.actionEnabled ? 1 : 0.55))
      .animation(this.fixed ? readerPressAnimation(this.reduceMotion) : null)
      .onTouch((event: TouchEvent): void => this.observePress(event))
      .onClick((): void => { if (this.actionEnabled && this.isCurrent()) this.onAction(); });
  }
}

@Component
export struct SharedDownloadSheetContent {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop sheet: string = '';
  @Prop filterState: SharedDownloadFilterState = 'all';
  @Prop filterType: SharedDownloadFilterType = 'all';
  @Prop storage: DownloadStorageSummary = {};
  @Prop policy: DownloadPolicy | undefined = undefined;
  @Prop storageBusy: boolean = false;
  @Prop selectedCount: number = 0;
  @Prop selecting: boolean = false;
  @Prop selectedBookCount: number = 0;
  @Prop rangeFirst: string = '';
  @Prop rangeLast: string = '';
  @Prop capabilities: SharedDownloadActionCapabilities = {
    canDownload: false, canPause: false, canResume: false, canCancel: false, canDelete: false,
  };
  isCurrent: () => boolean = (): boolean => true;
  onSelectState: (state: SharedDownloadFilterState) => void = (_state): void => {};
  onSelectType: (type: SharedDownloadFilterType) => void = (_type): void => {};
  onDoneFilter: () => void = (): void => {};
  onConfigurePolicy: (policy: DownloadPolicy) => void = (_policy): void => {};
  onRequestCleanup: () => void = (): void => {};
  onPerformAction: (action: SharedDownloadAction) => void = (_action): void => {};
  onRequestDelete: () => void = (): void => {};
  onChangeRangeFirst: (value: string) => void = (_value): void => {};
  onChangeRangeLast: (value: string) => void = (_value): void => {};
  onConfirmRange: () => void = (): void => {};

  build() {
    Column({ space: 12 }) {
      if (this.sheet === 'filter') {
        Text('筛选').fontSize(20).fontColor(readerAppColor('app.text.heading', this.scheme));
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(10) } }) {
          SharedDownloadActionButton({ label: '全部状态', controlId: 'reader-download:filter-all',
            selected: this.filterState === 'all', isCurrent: this.isCurrent,
            onAction: (): void => this.onSelectState('all') });
          SharedDownloadActionButton({ label: '下载中', controlId: 'reader-download:filter-active',
            selected: this.filterState === 'active', isCurrent: this.isCurrent,
            onAction: (): void => this.onSelectState('active') });
          SharedDownloadActionButton({ label: '已下载', controlId: 'reader-download:filter-saved',
            selected: this.filterState === 'saved', isCurrent: this.isCurrent,
            onAction: (): void => this.onSelectState('saved') });
          SharedDownloadActionButton({ label: '未下载', controlId: 'reader-download:filter-missing',
            selected: this.filterState === 'missing', isCurrent: this.isCurrent,
            onAction: (): void => this.onSelectState('missing') });
          SharedDownloadActionButton({ label: '全部类型', controlId: 'reader-download:type-all',
            selected: this.filterType === 'all', isCurrent: this.isCurrent,
            onAction: (): void => this.onSelectType('all') });
          SharedDownloadActionButton({ label: '小说', controlId: 'reader-download:type-text',
            selected: this.filterType === 'text', isCurrent: this.isCurrent,
            onAction: (): void => this.onSelectType('text') });
          SharedDownloadActionButton({ label: '漫画', controlId: 'reader-download:type-manga',
            selected: this.filterType === 'manga', isCurrent: this.isCurrent,
            onAction: (): void => this.onSelectType('manga') });
        }.width('100%');
        SharedDownloadActionButton({ label: '完成', controlId: 'reader-download:filter-done',
          isCurrent: this.isCurrent, onAction: (): void => this.onDoneFilter() });
      } else if (this.sheet === 'storage') {
        Text('存储管理').fontSize(18).lineHeight('24fp').fontWeight(FontWeight.Bold)
          .fontColor(readerAppColor('app.text.heading', this.scheme));
        Row() {
          Row()
            .layoutWeight(Math.max(1, Math.round((this.storage.retainedBytes ?? 0) / 1024)))
            .height(8).backgroundColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme));
          Row()
            .layoutWeight(Math.max(0, Math.round((this.storage.cleanableBytes ?? 0) / 1024)))
            .height(8).backgroundColor(readerAppColor('TOK_ACCENT', this.scheme));
        }
          .width('100%').height(8).borderRadius(4).clip(true)
          .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme));
        SharedDownloadMetricLine({ label: '已用', value: formatDownloadStorageBytes(this.storage.totalBytes) });
        SharedDownloadMetricLine({ label: '保留下载', value: formatDownloadStorageBytes(this.storage.retainedBytes) });
        SharedDownloadMetricLine({ label: '可清理缓存', value: formatDownloadStorageBytes(this.storage.cleanableBytes) });
        SharedDownloadMetricLine({ label: '可用空间', value: formatDownloadStorageBytes(this.storage.availableBytes) });
        if (this.policy !== undefined) {
          SharedDownloadMetricLine({ label: '缓存上限', value: formatDownloadStorageBytes(this.policy?.capacityBytes) });
          Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(10) } }) {
            ForEach([256, 512, 1024], (size: number): void => {
              SharedDownloadActionButton({
                label: size + ' MB',
                controlId: 'reader-download:limit:' + size,
                selected: this.policy?.capacityBytes === size * MIB,
                actionEnabled: !this.storageBusy,
                isCurrent: this.isCurrent,
                onAction: (): void => {
                  const days = this.policy?.expiryDays;
                  if (days !== undefined) this.onConfigurePolicy({ capacityBytes: size * MIB, expiryDays: days });
                },
              });
            }, (size: number): string => size.toString());
          }.width('100%');
          SharedDownloadMetricLine({ label: '自动清理', value: this.policy?.expiryDays + ' 天' });
          Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(10) } }) {
            ForEach([7, 30, 90], (days: number): void => {
              SharedDownloadActionButton({
                label: days + ' 天',
                controlId: 'reader-download:expiry:' + days,
                selected: this.policy?.expiryDays === days,
                actionEnabled: !this.storageBusy,
                isCurrent: this.isCurrent,
                onAction: (): void => {
                  const bytes = this.policy?.capacityBytes;
                  if (bytes !== undefined) this.onConfigurePolicy({ capacityBytes: bytes, expiryDays: days });
                },
              });
            }, (days: number): string => days.toString());
          }.width('100%');
        }
        SharedDownloadActionButton({
          label: '清理缓存',
          controlId: 'reader-download:storage-clean',
          destructive: true,
          actionEnabled: !this.storageBusy && (this.storage.cleanableBytes ?? 0) > 0,
          isCurrent: this.isCurrent,
          onAction: (): void => this.onRequestCleanup(),
        });
      } else if (this.sheet === 'actions') {
        Text(this.selectedCount > 0 ? `章节操作 · 已选 ${this.selectedCount}` :
          this.selecting ? `书籍操作 · 已选 ${this.selectedBookCount}` : '书籍操作')
          .fontSize(20)
          .fontColor(readerAppColor('app.text.heading', this.scheme));
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(10) } }) {
          SharedDownloadActionButton({ label: '下载', controlId: 'reader-download:sheet-action:download',
            actionEnabled: this.capabilities.canDownload, isCurrent: this.isCurrent,
            onAction: (): void => this.onPerformAction('download') });
          SharedDownloadActionButton({ label: '暂停', controlId: 'reader-download:sheet-action:pause',
            actionEnabled: this.capabilities.canPause, isCurrent: this.isCurrent,
            onAction: (): void => this.onPerformAction('pause') });
          SharedDownloadActionButton({ label: '继续', controlId: 'reader-download:sheet-action:resume',
            actionEnabled: this.capabilities.canResume, isCurrent: this.isCurrent,
            onAction: (): void => this.onPerformAction('resume') });
          SharedDownloadActionButton({ label: '取消任务', controlId: 'reader-download:sheet-action:cancel',
            actionEnabled: this.capabilities.canCancel, isCurrent: this.isCurrent,
            onAction: (): void => this.onPerformAction('cancel') });
          SharedDownloadActionButton({ label: '删除本地内容', controlId: 'reader-download:sheet-action:deleteLocal',
            destructive: true, actionEnabled: this.capabilities.canDelete, isCurrent: this.isCurrent,
            onAction: (): void => this.onRequestDelete() });
        }.width('100%');
      } else if (this.sheet === 'range') {
        Text('下载区间').fontSize(20).fontColor(readerAppColor('app.text.heading', this.scheme));
        TextInput({ text: this.rangeFirst, placeholder: '起始章' })
          .type(InputType.Number)
          .height(readerScaledControlHeight(44, 22, this.systemFontScale))
          .fontColor(readerAppColor('app.text.heading', this.scheme))
          .onChange((value: string): void => this.onChangeRangeFirst(value));
        TextInput({ text: this.rangeLast, placeholder: '结束章' })
          .type(InputType.Number)
          .height(readerScaledControlHeight(44, 22, this.systemFontScale))
          .fontColor(readerAppColor('app.text.heading', this.scheme))
          .onChange((value: string): void => this.onChangeRangeLast(value));
        SharedDownloadActionButton({ label: '开始下载', controlId: 'reader-download:range-confirm',
          isCurrent: this.isCurrent, onAction: (): void => this.onConfirmRange() });
      }
    }.alignItems(HorizontalAlign.Start).width('100%').padding(20);
  }
}
