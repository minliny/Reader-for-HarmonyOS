import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { TYPE_APP_SEGMENT_LABEL, TYPE_BOOK_DETAIL_SUMMARY, TYPE_CARD_SECTION_HEADING,
  readerLineHeightFp } from '../../../ui/foundation/ReaderTypography';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { READER_ACTION_MIN_TARGET, readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { DETAIL_SYNOPSIS_COLLAPSED_LINES, resolveDetailSynopsis,
  type DetailSynopsis as DetailSynopsisState } from '../presentation/DetailSynopsisPolicy';

import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerAnimatePress, ReaderDelayedRowPress, readerPressOpacity, readerPressScale }
  from '../../../ui/foundation/ReaderPressMotion';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';

const DETAIL_SYNOPSIS_TOGGLE_HEIGHT = 26;

@Component
export struct DetailSynopsis {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') @Watch('refreshSynopsis') private metricsRevision: number = 0;
  @Prop @Watch('refreshSynopsis') intro: string | undefined = undefined;
  @Prop @Watch('resetExpansion') bookIdentity: string = '';
  canToggle: () => boolean = (): boolean => true;
  @State private synopsis: DetailSynopsisState = { text: '', kind: 'hidden' };
  @State private expanded: boolean = false;
  private textWidth: number = 0;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressed: boolean = false;
  private readonly rowPress: ReaderDelayedRowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key.length > 0; });
  });

  aboutToDisappear(): void { this.rowPress.cancel(); }

  aboutToAppear(): void { this.refreshSynopsis(); }

  private resetExpansion(): void { this.rowPress.cancel(); this.expanded = false; }

  private toggleExpansion(): void {
    if (!this.canToggle() || this.synopsis.kind !== 'long') return;
    const next = !this.expanded;
    if (this.reduceMotion) {
      this.expanded = next;
      return;
    }
    const motion = readerMotionAnimateParam(next ? 'dropdown.menu.expand' : 'dropdown.menu.collapse', false);
    try {
      this.getUIContext().animateTo(motion, (): void => { this.expanded = next; });
    } catch (_) { this.expanded = next; }
  }

  private refreshSynopsis(): void {
    this.rowPress.cancel();
    const fallback = resolveDetailSynopsis(this.intro);
    const lines = fallback.kind === 'hidden' || this.textWidth <= 0 ? undefined : this.measureLines(fallback.text);
    if (lines !== undefined) {
      this.synopsis = resolveDetailSynopsis(this.intro, lines);
      return;
    }
    this.synopsis = fallback;
  }

  private updateTextWidth(width: number): void {
    if (width <= 0 || Math.abs(width - this.textWidth) < 0.5) return;
    this.textWidth = width;
    this.refreshSynopsis();
  }

  private measureLines(text: string): number | undefined {
    try {
      const context = this.getUIContext();
      const size = context.getMeasureUtils().measureTextSize({ textContent: text, constraintWidth: `${this.textWidth}vp`,
        fontFamily: TYPE_BOOK_DETAIL_SUMMARY.fontFamily, fontWeight: TYPE_BOOK_DETAIL_SUMMARY.fontWeight,
        fontSize: `${TYPE_BOOK_DETAIL_SUMMARY.fontSizeFp}fp`, lineHeight: `${TYPE_BOOK_DETAIL_SUMMARY.lineHeightFp ?? 21}fp`,
        maxLines: DETAIL_SYNOPSIS_COLLAPSED_LINES + 1 });
      const lineHeight = context.fp2px(TYPE_BOOK_DETAIL_SUMMARY.lineHeightFp ?? 21);
      const lines = Number(size.height) / lineHeight;
      if (Number.isFinite(lines) && lines > 0) return Math.max(1, Math.round(lines));
    } catch (_) { /* Use the plain-text estimate while no native measurement is available. */ }
    return undefined;
  }

  private collapsed(): boolean { return this.synopsis.kind === 'long' && !this.expanded; }

  private paperFade(): LinearGradientOptions {
    const paper = readerAppColor('TOK_PAPER', this.scheme);
    return { direction: GradientDirection.Bottom, colors: [[`#00${paper.slice(3)}`, 0], [paper, 1]] };
  }

  @Builder
  private summaryText() {
    Row({ space: 10 }) {
      Column()
        .width(2.5).borderRadius(1.25)
        .alignSelf(ItemAlign.Stretch).margin({ top: 3, bottom: 3 })
        .backgroundColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
        .opacity(this.scheme === 'night' ? 0.44 : 0.36)
        .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
      Column() {
        Stack({ alignContent: Alignment.Bottom }) {
          Text(this.synopsis.text)
            .width('100%')
            .fontFamily(TYPE_BOOK_DETAIL_SUMMARY.fontFamily)
            .fontWeight(TYPE_BOOK_DETAIL_SUMMARY.fontWeight)
            .fontSize(TYPE_BOOK_DETAIL_SUMMARY.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_BOOK_DETAIL_SUMMARY.lineHeightFp, TYPE_BOOK_DETAIL_SUMMARY.fontSizeFp))
            .fontColor(readerAppColor('TOK_INK', this.scheme))
            .opacity(0.86)
            .maxLines(this.collapsed() ? DETAIL_SYNOPSIS_COLLAPSED_LINES : 2147483647)
            .textOverflow({ overflow: TextOverflow.Clip });
          if (this.collapsed()) {
            Column().width('100%').height('18fp')
              .linearGradient(this.paperFade())
              .transition(TransitionEffect.OPACITY.animation(readerMotionAnimateParam('dropdown.menu.collapse', this.reduceMotion)))
              .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
          }
        }
        .width('100%')
        .onAreaChange((_oldArea: Area, area: Area): void => this.updateTextWidth(readerPageAreaLength(area.width)));
        if (this.synopsis.kind === 'long') this.toggle();
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start);
    }.width('100%');
  }

  @Builder
  private toggle() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 4 }) {
        Text(this.expanded ? '收起' : '展开全部')
          .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily)
          .fontWeight(FontWeight.Medium).fontSize(12).lineHeight('16fp')
          .fontColor(readerAppColor('TOK_GREEN', this.scheme));
        ReaderSymbolIcon({ symbol: readerUiSymbol('chevronDown'), iconSize: 12,
          iconColor: readerAppColor('TOK_GREEN', this.scheme) })
          .rotate({ angle: this.expanded ? 180 : 0 });
      }.width('100%').justifyContent(FlexAlign.Start).alignItems(VerticalAlign.Center);
    }
    .scale(readerPressScale(this.pressed, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressed, this.reduceMotion))
    .id('reader-detail-summary-toggle')
    .width('100%').constraintSize({ minHeight: DETAIL_SYNOPSIS_TOGGLE_HEIGHT })
    .padding(0).margin({ top: 3 })
    .responseRegion(readerUnionTouchRegion('100%', DETAIL_SYNOPSIS_TOGGLE_HEIGHT))
    .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme,
      DETAIL_SYNOPSIS_TOGGLE_HEIGHT / 2, DETAIL_SYNOPSIS_TOGGLE_HEIGHT / 2, this.canToggle(), this.pressed, false))
    .onTouch((event: TouchEvent): void => {
      this.rowPress.observe(event, 'summary', this.canToggle() && this.synopsis.kind === 'long');
    })
    .accessibilityText(this.expanded ? '收起内容简介' : '展开全部内容简介')
    .onClick((): void => this.toggleExpansion());
  }

  build() {
    if (this.synopsis.kind !== 'hidden') {
      Column() {
        Text('简介')
          .fontFamily(TYPE_CARD_SECTION_HEADING.fontFamily)
          .fontWeight(FontWeight.Bold).fontSize(15)
          .lineHeight(readerLineHeightFp(TYPE_CARD_SECTION_HEADING.lineHeightFp, 15))
          .fontColor(readerAppColor('TOK_INK', this.scheme)).margin({ bottom: 6 });
        this.summaryText();
      }
      .id('reader-detail-synopsis')
      .width('100%').padding({
        top: 2,
        bottom: this.synopsis.kind === 'long' ? (READER_ACTION_MIN_TARGET - DETAIL_SYNOPSIS_TOGGLE_HEIGHT) / 2 : 0,
      })
      .alignItems(HorizontalAlign.Start);
    }
  }
}
