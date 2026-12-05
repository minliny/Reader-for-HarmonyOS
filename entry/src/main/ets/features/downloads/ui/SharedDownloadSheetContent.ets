import { LengthMetrics } from '@kit.ArkUI';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { formatDownloadStorageBytes } from '../application/DownloadCore';
import type { SharedDownloadAction } from '../application/SharedDownloadCoordinator';
import type { DownloadStorageSummary } from '../application/SharedDownloadStorageGateway';
import type { SharedDownloadActionCapabilities } from '../presentation/SharedDownloadActionPolicy';
import type { DownloadPolicy } from '../presentation/SharedDownloadPresentation';
import type { SharedDownloadFilterState, SharedDownloadFilterType } from '../presentation/SharedDownloadUiContract';

const MIB = 1024 * 1024;

@Component
export struct SharedDownloadSheetContent {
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
  @Prop current: boolean = true;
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

  @Builder
  private line(label: string, value: string) {
    Row() {
      Text(label).fontSize(14).fontColor(readerAppColor('app.text.secondary', this.scheme));
      Blank();
      Text(value).fontSize(14).fontColor(readerAppColor('app.text.heading', this.scheme));
    }.width('100%').height(38);
  }

  @Builder
  private button(label: string, id: string, invoke: () => void, destructive: boolean = false, enabled: boolean = true) {
    Button(label, { type: ButtonType.Normal })
      .id(id)
      .constraintSize({ minHeight: 40 })
      .borderRadius(10)
      .fontSize(14)
      .enabled(enabled)
      .fontColor(readerAppColor(destructive ? 'app.action.destructive' : 'TOK_PRIMARY_TEXT', this.scheme))
      .backgroundColor(readerAppColor(destructive ? 'app.action.destructiveSoft' : 'TOK_PRIMARY_SOFT', this.scheme))
      .onClick((): void => { if (this.current) invoke(); });
  }

  @Builder
  private filterButton(label: string, id: string, selected: boolean, invoke: () => void) {
    Button(label, { type: ButtonType.Normal })
      .id(id)
      .constraintSize({ minHeight: 40 })
      .borderRadius(10)
      .fontSize(14)
      .fontColor(readerAppColor(selected ? 'TOK_ON_PRIMARY' : 'TOK_PRIMARY_TEXT', this.scheme))
      .backgroundColor(readerAppColor(selected ? 'TOK_PRIMARY_DARK' : 'TOK_PRIMARY_SOFT', this.scheme))
      .accessibilitySelected(selected)
      .onClick((): void => { if (this.current) invoke(); });
  }

  build() {
    Column({ space: 12 }) {
      if (this.sheet === 'filter') {
        Text('筛选').fontSize(20).fontColor(readerAppColor('app.text.heading', this.scheme));
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
          this.filterButton('全部状态', 'reader-download:filter-all', this.filterState === 'all', (): void => this.onSelectState('all'));
          this.filterButton('下载中', 'reader-download:filter-active', this.filterState === 'active', (): void => this.onSelectState('active'));
          this.filterButton('已下载', 'reader-download:filter-saved', this.filterState === 'saved', (): void => this.onSelectState('saved'));
          this.filterButton('未下载', 'reader-download:filter-missing', this.filterState === 'missing', (): void => this.onSelectState('missing'));
          this.filterButton('全部类型', 'reader-download:type-all', this.filterType === 'all', (): void => this.onSelectType('all'));
          this.filterButton('小说', 'reader-download:type-text', this.filterType === 'text', (): void => this.onSelectType('text'));
          this.filterButton('漫画', 'reader-download:type-manga', this.filterType === 'manga', (): void => this.onSelectType('manga'));
        }.width('100%');
        this.button('完成', 'reader-download:filter-done', (): void => this.onDoneFilter());
      } else if (this.sheet === 'storage') {
        Text('存储管理').fontSize(20).fontColor(readerAppColor('app.text.heading', this.scheme));
        this.line('已用', formatDownloadStorageBytes(this.storage.totalBytes));
        this.line('保留下载', formatDownloadStorageBytes(this.storage.retainedBytes));
        this.line('可清理缓存', formatDownloadStorageBytes(this.storage.cleanableBytes));
        this.line('可用空间', formatDownloadStorageBytes(this.storage.availableBytes));
        if (this.policy !== undefined) {
          this.line('缓存上限', formatDownloadStorageBytes(this.policy?.capacityBytes));
          Row({ space: 8 }) {
            ForEach([256, 512, 1024], (size: number): void => {
              this.button(size + ' MB', 'reader-download:limit:' + size, (): void => {
                const days = this.policy?.expiryDays;
                if (days !== undefined) this.onConfigurePolicy({ capacityBytes: size * MIB, expiryDays: days });
              }, false, !this.storageBusy);
            }, (size: number): string => size.toString());
          }
          this.line('自动清理', this.policy?.expiryDays + ' 天');
          Row({ space: 8 }) {
            ForEach([7, 30, 90], (days: number): void => {
              this.button(days + ' 天', 'reader-download:expiry:' + days, (): void => {
                const bytes = this.policy?.capacityBytes;
                if (bytes !== undefined) this.onConfigurePolicy({ capacityBytes: bytes, expiryDays: days });
              }, false, !this.storageBusy);
            }, (days: number): string => days.toString());
          }
        }
        this.button('清理缓存', 'reader-download:storage-clean', (): void => this.onRequestCleanup(),
          true, !this.storageBusy && (this.storage.cleanableBytes ?? 0) > 0);
      } else if (this.sheet === 'actions') {
        Text(this.selectedCount > 0 ? `章节操作 · 已选 ${this.selectedCount}` :
          this.selecting ? `书籍操作 · 已选 ${this.selectedBookCount}` : '书籍操作')
          .fontSize(20)
          .fontColor(readerAppColor('app.text.heading', this.scheme));
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
          this.button('下载', 'reader-download:sheet-action:download',
            (): void => this.onPerformAction('download'), false, this.capabilities.canDownload);
          this.button('暂停', 'reader-download:sheet-action:pause',
            (): void => this.onPerformAction('pause'), false, this.capabilities.canPause);
          this.button('继续', 'reader-download:sheet-action:resume',
            (): void => this.onPerformAction('resume'), false, this.capabilities.canResume);
          this.button('取消任务', 'reader-download:sheet-action:cancel',
            (): void => this.onPerformAction('cancel'), false, this.capabilities.canCancel);
          this.button('删除本地内容', 'reader-download:sheet-action:deleteLocal',
            (): void => this.onRequestDelete(), true, this.capabilities.canDelete);
        }.width('100%');
      } else if (this.sheet === 'range') {
        Text('下载区间').fontSize(20).fontColor(readerAppColor('app.text.heading', this.scheme));
        TextInput({ text: this.rangeFirst, placeholder: '起始章' })
          .type(InputType.Number)
          .fontColor(readerAppColor('app.text.heading', this.scheme))
          .onChange((value: string): void => this.onChangeRangeFirst(value));
        TextInput({ text: this.rangeLast, placeholder: '结束章' })
          .type(InputType.Number)
          .fontColor(readerAppColor('app.text.heading', this.scheme))
          .onChange((value: string): void => this.onChangeRangeLast(value));
        this.button('开始下载', 'reader-download:range-confirm', (): void => this.onConfirmRange());
      }
    }.alignItems(HorizontalAlign.Start).width('100%').padding(20);
  }
}
