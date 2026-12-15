import { LengthMetrics } from '@kit.ArkUI';
import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderIconButton } from '../../../ui/controls/ReaderIconButton';
import { readerMoreSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressOpacity, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { readerMorePresentation } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { DownloadChapterRowModel } from '../presentation/SharedDownloadRowModels';
import type { SharedDownloadReadingControl } from '../presentation/SharedDownloadUiContract';

@Component
export struct SharedDownloadChapterRow {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private appearance: ReaderNavigationPreferences = defaultNavigationPreferences();
  @ObjectLink model: DownloadChapterRowModel;
  @Prop sourceId: string = '';
  @Prop titleControlId: string = '';
  @Prop actionControlId: string = '';
  @Prop menuControlId: string = '';
  @Prop menuEnabled: boolean = true;
  @Prop reduceMotion: boolean = false;
  @Prop @Watch('clearPress') scrollCancelSeq: number = 0;
  @State private pressed: boolean = false;
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key.length > 0; });
  });
  isCurrent: () => boolean = (): boolean => true;
  onRead: (control: SharedDownloadReadingControl) => void = (_control: SharedDownloadReadingControl): void => {};
  onActions: () => void = (): void => {};

  aboutToDisappear(): void { this.clearPress(); }
  private clearPress(): void { this.rowPress.cancel(); }

  build() {
    Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center,
      space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) } }) {
      Column({ space: 3 }) {
        Text(this.model.title)
          .fontSize(14).lineHeight('20fp').fontWeight(FontWeight.Medium)
          .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('app.text.heading', this.scheme));
        if (this.model.navigable) {
          Text(this.model.statusLabel)
            .fontSize(12).lineHeight('16fp')
            .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor('app.text.secondary', this.scheme));
        }
      }
      .alignItems(HorizontalAlign.Start)
      .width(this.systemFontScale >= 1.6 ? '100%' : undefined)
      .flexGrow(1)
      .constraintSize({ minHeight: 44 })
      .padding({ top: 10, bottom: 10 })
      .id(this.titleControlId)
      .constraintSize({ minHeight: 44 })
      .focusable(this.model.readable)
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 10, 10,
        this.model.readable && this.model.navigable, this.pressed, false))
      .scale(readerPressScale(this.pressed, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressed, this.reduceMotion))
      .onTouch((event: TouchEvent): void => {
        this.rowPress.observe(event, this.titleControlId, this.isCurrent() && this.model.readable && this.model.navigable);
      })
      .onClick((): void => { if (this.isCurrent()) this.onRead('title'); });
      if (this.model.readable) {
        ReaderButton({
          label: '阅读',
          focusId: this.actionControlId,
          variant: 'tonal',
          visualSize: 'small',
          scheme: this.scheme,
          actionEnabled: this.model.navigable,
          onAction: (): void => { if (this.isCurrent()) this.onRead('action'); },
        });
      }
      if (this.model.navigable && this.sourceId !== 'local') {
        ReaderIconButton({
          specId: 'toolbar-compact',
          symbol: readerMoreSymbol(isReaderNativeChromeStyle(this.appearance)),
          presentation: readerMorePresentation(isReaderNativeChromeStyle(this.appearance)),
          symbolColor: readerAppColor('TOK_MUTED', this.scheme),
          focusId: this.menuControlId,
          accessibilityLabel: this.menuEnabled ? `${this.model.title}操作` : `${this.model.title}操作，目录未确认`,
          actionEnabled: this.menuEnabled,
          scheme: this.scheme,
          onTap: (): void => { if (this.isCurrent()) this.onActions(); },
        });
      }
    }
    .padding({ left: 14, right: 14, bottom: this.systemFontScale >= 1.6 ? 8 : 0 })
    .width('100%')
    .border({ width: { bottom: 1 }, color: readerAppColor('TOK_ROW_DIVIDER', this.scheme) });
  }
}
