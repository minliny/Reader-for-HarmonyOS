import type { BookSource } from '../../../common/SourceContracts';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressOpacity, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';

@Component
export struct SourceSelectionMark {
  @Prop selected: boolean = false;
  @Prop scheme: string = 'day';
  build() {
    Stack({ alignContent: Alignment.Center }) {
      if (this.selected) {
        ReaderSymbolIcon({ symbol: readerUiSymbol('check'), iconSize: 12,
          iconColor: readerAppColor('TOK_ON_PRIMARY', this.scheme) });
      }
    }.width(20).height(20).borderRadius(10).flexShrink(0)
      .backgroundColor(readerAppColor(this.selected ? 'TOK_PRIMARY_DARK' : 'app.surface.transparent', this.scheme))
      .border({ width: this.selected ? 0 : 1.5, color: readerAppColor('TOK_LINE_STRONG', this.scheme) })
      .accessibilityLevel('no');
  }
}

@Component
export struct SourceSelectionRow {
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop selected: boolean = false;
  @Prop supported: boolean = true;
  @Prop @Watch('clearPress') busy: boolean = false;
  @Prop @Watch('clearPress') scrollCancelSeq: number = 0;
  @Prop reduceMotion: boolean = false;
  @State private pressed: boolean = false;
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key.length > 0; });
  });
  acceptsAction: () => boolean = (): boolean => false;
  onSelect: () => void = (): void => {};

  aboutToDisappear(): void { this.clearPress(); }
  private clearPress(): void { this.rowPress.cancel(); }

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 10 }) {
        SourceSelectionMark({ selected: this.selected, scheme: this.scheme });
        Text(this.label).fontSize(14).lineHeight('19fp').layoutWeight(1)
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor(this.supported ? 'TOK_INK' : 'TOK_MUTED', this.scheme));
      }.width('100%').alignItems(VerticalAlign.Center);
    }
      .width('100%').constraintSize({ minHeight: 44 }).padding(12)
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
      .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_CARD_BG', this.scheme),
        this.scheme, 12, 12, this.supported && !this.busy, this.pressed, false))
      .scale(readerPressScale(this.pressed, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressed, this.reduceMotion, this.supported ? 1 : 0.55))
      .accessibilityRole(AccessibilityRoleType.CHECKBOX).accessibilityText(this.label)
      .accessibilityChecked(this.selected).enabled(this.supported && !this.busy)
      .onTouch((event: TouchEvent): void => {
        this.rowPress.observe(event, 'selection', this.supported && !this.busy && this.acceptsAction());
      })
      .onClick((): void => { if (this.supported && !this.busy && this.acceptsAction()) this.onSelect(); });
  }
}

const SOURCE_TOGGLE_INSET = 12;
const SOURCE_CHECK_INSET = SOURCE_TOGGLE_INSET + 44 + 10;
const SOURCE_ROW_ACTION_INSET = SOURCE_CHECK_INSET + 32 + 10;

@Component
export struct SourceCatalogRow {
  @StorageProp('readerSystemFontScale') private fontScale: number = 1;
  @Prop scheme: string = 'day';
  @Prop source: BookSource;
  @Prop batch: boolean = false;
  @Prop selected: boolean = false;
  @Prop busy: boolean = false;
  @Prop blocked: boolean = false;
  @Prop focusPrefix: string = '';
  @Prop @Watch('clearPress') pressEnabled: boolean = true;
  @Prop @Watch('clearPress') scrollCancelSeq: number = 0;
  @Prop reduceMotion: boolean = false;
  @State private pressed: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key; });
  });
  acceptsAction: () => boolean = (): boolean => false;
  onToggleSelected: () => void = (): void => {};
  onOpenCheck: () => void = (): void => {};
  onSetEnabled: (enabled: boolean) => void = (): void => {};
  onOpenActions: () => void = (): void => {};

  aboutToDisappear(): void { this.clearPress(); }
  private clearPress(): void { this.rowPress.cancel(); }

  private subtitleText(): string {
    return this.source.lastCheckSummary ?? this.source.group ?? this.source.baseUrl;
  }

  private rowHeight(): number {
    return this.fontScale >= 1.6
      ? readerScaledControlHeight(88, 56, this.fontScale)
      : readerScaledControlHeight(58, 34, this.fontScale);
  }

  @Builder
  private rowContent() {
    Row({ space: 10 }) {
      if (this.batch) {
        SourceSelectionMark({ selected: this.selected, scheme: this.scheme });
      }
      Stack({ alignContent: Alignment.Center }) {
        Text(this.source.category === 'comic' ? '漫' : '文')
          .fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor(this.source.category === 'comic' ? 'TOK_ACCENT' : 'TOK_PRIMARY_DARK', this.scheme));
      }
        .width(34).constraintSize({ minHeight: readerScaledControlHeight(34, 18, this.fontScale) }).borderRadius(9).flexShrink(0)
        .backgroundColor(readerAppColor(this.source.category === 'comic' ? 'TOK_SURFACE_FIELD' : 'TOK_PRIMARY_SOFT', this.scheme))
        .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme) })
        .accessibilityLevel('no');
      Column({ space: 2 }) {
        Text(this.source.name).fontSize(14.5).lineHeight('19fp').fontWeight(FontWeight.Medium)
          .maxLines(this.fontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('TOK_INK', this.scheme));
        Text(this.subtitleText()).fontSize(11.5).lineHeight('15fp')
          .maxLines(this.fontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }
        .layoutWeight(1).alignItems(HorizontalAlign.Start)
        .hitTestBehavior(HitTestMode.None);
    }.width('100%').alignItems(VerticalAlign.Center);
  }

  build() {
    // The full-width native button owns the row. Check and toggle are sibling
    // targets, so neither gesture can open the menu or press its background.
    Stack({ alignContent: Alignment.End }) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        this.rowContent();
      }
        .id(this.batch ? 'reader-source-batch-row:' + this.source.sourceId : undefined)
        .width('100%').height('100%')
        .padding({ left: 12, right: this.batch ? 12 : SOURCE_ROW_ACTION_INSET })
        .border({ width: TOK_BORDER_W, color: readerAppColor(this.batch && this.selected ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.scheme) })
        .attributeModifier(new ReaderPressFeedback(readerAppColor(this.batch && this.selected ?
          'app.sourceUi.selected' : 'TOK_CARD_BG', this.scheme), this.scheme, 14, 14, this.pressEnabled,
          this.pressed === 'row', false))
        .scale(readerPressScale(this.pressed === 'row', this.reduceMotion))
        .opacity(readerPressOpacity(this.pressed === 'row', this.reduceMotion))
        .accessibilityRole(this.batch ? AccessibilityRoleType.CHECKBOX : AccessibilityRoleType.BUTTON)
        .accessibilityText(this.source.name).accessibilityDescription(this.subtitleText())
        .accessibilityChecked(this.batch ? this.selected : undefined)
        .enabled(!this.busy)
        .onTouch((event: TouchEvent): void => {
          this.rowPress.observe(event, 'row', this.pressEnabled && this.acceptsAction());
        })
        .onClick((): void => {
          if (this.busy || !this.acceptsAction()) return;
          if (this.batch) this.onToggleSelected();
          else this.onOpenActions();
        });
      if (!this.batch) {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('check'), iconSize: 15,
            iconColor: readerAppColor('TOK_PRIMARY_DARK', this.scheme),
          });
        }
          .id('reader-source-check:' + this.source.sourceId)
          .width(32).height(32).padding(0).margin({ right: SOURCE_CHECK_INSET }).zIndex(1)
          .responseRegion(readerUnionTouchRegion(32, 32))
          .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_SOFT', this.scheme), this.scheme,
            16, 16, this.pressEnabled, this.pressed === 'check', false))
          .scale(readerPressScale(this.pressed === 'check', this.reduceMotion))
          .opacity(readerPressOpacity(this.pressed === 'check', this.reduceMotion))
          .enabled(!this.busy)
          .accessibilityText(`检测 ${this.source.name}`)
          .onTouch((event: TouchEvent): void => {
            event.stopPropagation();
            this.rowPress.observe(event, 'check', this.pressEnabled && this.acceptsAction());
          })
          .onClick((): void => {
            if (!this.busy && this.acceptsAction()) this.onOpenCheck();
          });
        Stack() {
          ReaderToggle({ value: this.source.enabled, accessibilityLabel: this.source.name,
            inputIdentity: `${this.focusPrefix}:${this.source.sourceId}`,
            actionEnabled: !this.busy && !this.blocked,
            onToggle: (value: boolean): void => {
              if (!this.acceptsAction() || this.blocked) return;
              this.onSetEnabled(value);
            } });
        }.width(44).height(44).margin({ right: SOURCE_TOGGLE_INSET }).zIndex(1)
          .onTouch((event: TouchEvent): void => event.stopPropagation());
      }
    }.width('100%').height(this.rowHeight());
  }
}
