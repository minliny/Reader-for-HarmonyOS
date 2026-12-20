import { LengthMetrics } from '@kit.ArkUI';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroup';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { ReaderActionMenuSurface, ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { formatDownloadStorageBytes } from '../application/DownloadCore';
import type { SharedDownloadAction } from '../application/SharedDownloadCoordinator';
import type { DownloadStorageSummary } from '../application/SharedDownloadStorageGateway';
import type { SharedDownloadActionCapabilities } from '../presentation/SharedDownloadActionPolicy';
import type { DownloadPolicy } from '../presentation/SharedDownloadPresentation';
import type { SharedDownloadFilterState, SharedDownloadFilterType } from '../presentation/SharedDownloadUiContract';

const MIB = 1024 * 1024;
type DownloadSheetMenuActionId = 'download' | 'pause' | 'resume' | 'cancel' | 'releaseRetention' | 'deleteLocal';

const FILTER_STATE_CHOICES: ReaderOptionChoice[] = [
  { id: 'all', label: '全部状态', controlId: 'reader-download:filter-all' },
  { id: 'active', label: '下载中', controlId: 'reader-download:filter-active' },
  { id: 'saved', label: '已下载', controlId: 'reader-download:filter-saved' },
  { id: 'missing', label: '未下载', controlId: 'reader-download:filter-missing' },
];

const FILTER_TYPE_CHOICES: ReaderOptionChoice[] = [
  { id: 'all', label: '全部类型', controlId: 'reader-download:type-all' },
  { id: 'text', label: '小说', controlId: 'reader-download:type-text' },
  { id: 'manga', label: '漫画', controlId: 'reader-download:type-manga' },
];

const STORAGE_LIMIT_CHOICES: ReaderOptionChoice[] = [256, 512, 1024, 2048].map((size: number): ReaderOptionChoice => ({
  id: size.toString(),
  label: size === 2048 ? '2 GB' : `${size} MB`,
  controlId: `reader-download:limit:${size}`,
}));

const STORAGE_EXPIRY_CHOICES: ReaderOptionChoice[] = [7, 30, 90].map((days: number): ReaderOptionChoice => ({
  id: days.toString(),
  label: `${days} 天`,
  controlId: `reader-download:expiry:${days}`,
}));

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
struct SharedDownloadMenuGroup {
  @Prop title: string = '';
  @Prop scheme: string = 'day';
  @Prop actions: ReaderMenuActionView[] = [];
  onAction: (id: string) => void = (_id: string): void => {};

  build() {
    Column({ space: 4 }) {
      Text(this.title)
        .fontSize(12)
        .lineHeight('16fp')
        .fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      ReaderActionMenuSurface({
        variant: 'grouped',
        scheme: this.scheme,
        actionIdPrefix: 'reader-download:sheet-action:',
        actions: this.actions,
        onAction: this.onAction,
      });
    }.width('100%').alignItems(HorizontalAlign.Start);
  }
}

@Component
struct SharedDownloadRangeField {
  @Prop label: string = '';
  @Prop text: string = '';
  @Prop placeholder: string = '';
  @Prop inputIdentity: string = '';
  @Prop scheme: string = 'day';
  onTextChange: (value: string) => void = (_value: string): void => {};
  onSubmit: () => void = (): void => {};

  build() {
    Column({ space: 6 }) {
      Text(this.label)
        .fontSize(12.5)
        .lineHeight('17fp')
        .fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      ReaderFormField({
        specId: 'shelf-order',
        scheme: this.scheme,
        text: this.text,
        placeholder: this.placeholder,
        fieldAccessibilityLabel: this.label,
        inputIdentity: this.inputIdentity,
        onTextChange: this.onTextChange,
        onSubmit: this.onSubmit,
      });
    }.width('100%').alignItems(HorizontalAlign.Start);
  }
}

@Component
export struct SharedDownloadSheetContent {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop sheet: string = '';
  @Prop availableWidth: number = 0;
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
  @Prop canReleaseRetention: boolean = false;
  @Prop hasMangaSelection: boolean = false;
  isCurrent: () => boolean = (): boolean => true;
  onClose: () => void = (): void => {};
  onSelectState: (state: SharedDownloadFilterState) => void = (_state): void => {};
  onSelectType: (type: SharedDownloadFilterType) => void = (_type): void => {};
  onDoneFilter: () => void = (): void => {};
  onConfigurePolicy: (policy: DownloadPolicy) => void = (_policy): void => {};
  onRequestCleanup: () => void = (): void => {};
  onPerformAction: (action: SharedDownloadAction) => void = (_action): void => {};
  onRequestReleaseRetention: () => void = (): void => {};
  onRequestDelete: () => void = (): void => {};
  onChangeRangeFirst: (value: string) => void = (_value): void => {};
  onChangeRangeLast: (value: string) => void = (_value): void => {};
  onConfirmRange: () => void = (): void => {};

  private sheetTitle(): string {
    if (this.sheet === 'filter') return '筛选';
    if (this.sheet === 'storage') return '存储管理';
    if (this.sheet === 'actions') {
      if (this.selectedCount > 0) return `章节操作 · 已选 ${this.selectedCount}`;
      return this.selecting ? `书籍操作 · 已选 ${this.selectedBookCount}` : '书籍操作';
    }
    if (this.sheet === 'range') return '下载区间';
    return '';
  }

  private selectedLimitId(): string {
    const bytes = this.policy?.capacityBytes;
    if (bytes === undefined || !Number.isFinite(bytes)) return '';
    return String(Math.round(bytes / MIB));
  }

  private selectedExpiryId(): string {
    const days = this.policy?.expiryDays;
    return days === undefined ? '' : String(days);
  }

  private taskMenuActions(): ReaderMenuActionView[] {
    return [
      new ReaderMenuActionView('download', '下载', this.capabilities.canDownload, readerUiSymbol('download'),
        '下载', '', this.capabilities.canDownload ? '' : '当前不可下载'),
      new ReaderMenuActionView('pause', '暂停', this.capabilities.canPause, readerUiSymbol('pause'),
        '暂停', '', this.capabilities.canPause ? '' : '当前无进行中任务'),
      new ReaderMenuActionView('resume', '继续', this.capabilities.canResume, readerUiSymbol('play'),
        '继续', '', this.capabilities.canResume ? '' : '当前无可继续任务'),
      new ReaderMenuActionView('cancel', '取消任务', this.capabilities.canCancel, readerUiSymbol('stop'),
        '取消任务', '', this.capabilities.canCancel ? '' : '当前无待处理任务'),
    ];
  }

  private storageMenuActions(): ReaderMenuActionView[] {
    const retentionHint = this.canReleaseRetention
      ? '转为普通缓存，不删文件'
      : (this.hasMangaSelection ? '暂无长期保留的下载' : '小说保留策略不受此项控制');
    return [
      new ReaderMenuActionView('releaseRetention', '解除长期保留', this.canReleaseRetention, readerUiSymbol('storage'),
        '解除长期保留', '', retentionHint, '', 'default'),
      new ReaderMenuActionView('deleteLocal', '删除下载内容', this.capabilities.canDelete, readerUiSymbol('trash'),
        '删除下载内容', '', this.capabilities.canDelete ? '' : '暂无本地缓存', '', 'danger'),
    ];
  }

  private parseSheetMenuAction(id: string): DownloadSheetMenuActionId | undefined {
    switch (id) {
      case 'download':
      case 'pause':
      case 'resume':
      case 'cancel':
      case 'releaseRetention':
      case 'deleteLocal':
        return id;
      default:
        return undefined;
    }
  }

  private dispatchSheetAction(rawId: string): void {
    if (!this.isCurrent()) return;
    const actionId = this.parseSheetMenuAction(rawId);
    if (actionId === undefined) return;
    if (actionId === 'releaseRetention') {
      this.onRequestReleaseRetention();
      return;
    }
    if (actionId === 'deleteLocal') {
      this.onRequestDelete();
      return;
    }
    this.onPerformAction(actionId);
  }

  @Builder
  private sheetHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'download-sheet',
      title: this.sheetTitle(),
      showCloseButton: true,
      scheme: this.scheme === 'night' ? 'night' : 'day',
      actionEnabled: true,
      onClose: (): void => { if (this.isCurrent()) this.onClose(); },
    });
  }

  @Builder
  private sheetBody() {
    Column({ space: 12 }) {
      if (this.sheet === 'filter') {
        Text('下载状态').fontSize(12.5).lineHeight('17fp').fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
        ReaderOptionGroup({
          variant: 'chips',
          compact: true,
          surfaceContext: 'paper',
          choices: FILTER_STATE_CHOICES,
          selectedId: this.filterState,
          availableWidth: this.availableWidth,
          groupAccessibilityLabel: '下载状态',
          actionEnabled: true,
          onSelect: (state: string): void => {
            if (this.isCurrent()) this.onSelectState(state as SharedDownloadFilterState);
          },
        });
        Text('书籍类型').fontSize(12.5).lineHeight('17fp').fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
        ReaderOptionGroup({
          variant: 'chips',
          compact: true,
          surfaceContext: 'paper',
          choices: FILTER_TYPE_CHOICES,
          selectedId: this.filterType,
          availableWidth: this.availableWidth,
          groupAccessibilityLabel: '书籍类型',
          actionEnabled: true,
          onSelect: (type: string): void => {
            if (this.isCurrent()) this.onSelectType(type as SharedDownloadFilterType);
          },
        });
        ReaderButton({
          label: '完成',
          focusId: 'reader-download:filter-done',
          variant: 'primary',
          visualSize: 'large',
          layout: 'full',
          scheme: this.scheme,
          actionEnabled: true,
          onAction: (): void => { if (this.isCurrent()) this.onDoneFilter(); },
        }).margin({ top: 4 });
      } else if (this.sheet === 'storage') {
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
          ReaderOptionGroup({
            variant: 'chips',
            compact: true,
            surfaceContext: 'paper',
            choices: STORAGE_LIMIT_CHOICES,
            selectedId: this.selectedLimitId(),
            availableWidth: this.availableWidth,
            groupAccessibilityLabel: '缓存上限',
            actionEnabled: !this.storageBusy,
            onSelect: (size: string): void => {
              const days = this.policy?.expiryDays;
              if (this.isCurrent() && days !== undefined) {
                this.onConfigurePolicy({ capacityBytes: Number(size) * MIB, expiryDays: days });
              }
            },
          });
          SharedDownloadMetricLine({ label: '自动清理', value: this.policy?.expiryDays + ' 天' });
          ReaderOptionGroup({
            variant: 'chips',
            compact: true,
            surfaceContext: 'paper',
            choices: STORAGE_EXPIRY_CHOICES,
            selectedId: this.selectedExpiryId(),
            availableWidth: this.availableWidth,
            groupAccessibilityLabel: '自动清理周期',
            actionEnabled: !this.storageBusy,
            onSelect: (days: string): void => {
              const bytes = this.policy?.capacityBytes;
              if (this.isCurrent() && bytes !== undefined) {
                this.onConfigurePolicy({ capacityBytes: bytes, expiryDays: Number(days) });
              }
            },
          });
        }
        ReaderButton({
          label: '清理缓存',
          focusId: 'reader-download:storage-clean',
          variant: 'danger',
          visualSize: 'large',
          layout: 'full',
          scheme: this.scheme,
          actionEnabled: !this.storageBusy && (this.storage.cleanableBytes ?? 0) > 0,
          onAction: (): void => { if (this.isCurrent()) this.onRequestCleanup(); },
        }).margin({ top: 4 });
      } else if (this.sheet === 'actions') {
        Column({ space: 12 }) {
          SharedDownloadMenuGroup({
            title: '下载任务',
            scheme: this.scheme,
            actions: this.taskMenuActions(),
            onAction: (id: string): void => this.dispatchSheetAction(id),
          });
          Row().width('100%').height(TOK_BORDER_W).backgroundColor(readerAppColor('TOK_LINE', this.scheme));
          SharedDownloadMenuGroup({
            title: '本地内容',
            scheme: this.scheme,
            actions: this.storageMenuActions(),
            onAction: (id: string): void => this.dispatchSheetAction(id),
          });
        }.width('100%').alignItems(HorizontalAlign.Start);
      } else if (this.sheet === 'range') {
        SharedDownloadRangeField({
          label: '起始章',
          text: this.rangeFirst,
          placeholder: '输入起始章序号',
          inputIdentity: 'reader-download:range-first',
          scheme: this.scheme,
          onTextChange: (value: string): void => this.onChangeRangeFirst(value),
          onSubmit: (): void => { if (this.isCurrent()) this.onConfirmRange(); },
        });
        SharedDownloadRangeField({
          label: '结束章',
          text: this.rangeLast,
          placeholder: '输入结束章序号',
          inputIdentity: 'reader-download:range-last',
          scheme: this.scheme,
          onTextChange: (value: string): void => this.onChangeRangeLast(value),
          onSubmit: (): void => { if (this.isCurrent()) this.onConfirmRange(); },
        });
        ReaderButton({
          label: '开始下载',
          focusId: 'reader-download:range-confirm',
          variant: 'primary',
          visualSize: 'large',
          layout: 'full',
          scheme: this.scheme,
          actionEnabled: true,
          onAction: (): void => { if (this.isCurrent()) this.onConfirmRange(); },
        }).margin({ top: 4 });
      }
    }
      .alignItems(HorizontalAlign.Start)
      .width('100%')
      .padding({
        left: resolveSheetSpec('download-sheet').horizontalInset,
        right: resolveSheetSpec('download-sheet').horizontalInset,
        bottom: resolveSheetSpec('download-sheet').contentBottom,
      });
  }

  build() {
    ReaderBoundedSurface({
      specId: 'download-sheet',
      scheme: this.scheme === 'night' ? 'night' : 'day',
      header: (): void => { this.sheetHeader(); },
      body: (): void => { this.sheetBody(); },
    });
  }
}
