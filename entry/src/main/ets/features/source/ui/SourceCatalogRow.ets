import type { BookSource } from '../../../common/SourceContracts';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerScaledControlHeight, resolveSourceCatalogRowHeight, SOURCE_CATALOG_DOMAIN_LINE_HEIGHT,
  SOURCE_CATALOG_LARGE_TYPE_SCALE, SOURCE_CATALOG_LINE_GAP, SOURCE_CATALOG_TITLE_LINE_HEIGHT }
  from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerColorWithAlpha } from '../../../ui/foundation/ReaderColorArgb';
import { readerAppColor, type ReaderAppColorRole } from '../../../ui/foundation/ReaderAppColors';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressOpacity, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import type { ReaderUiSymbolKind } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { sourceCheckTone, sourceDisplayDomain, sourceLoginAccessibilityText } from '../application/SourceCatalogPolicy';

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
const SOURCE_CHECK_INSET = SOURCE_TOGGLE_INSET + 44 + 8;
const SOURCE_LOGIN_INSET = SOURCE_CHECK_INSET + 28 + 8;
const SOURCE_ROW_ACTION_INSET = SOURCE_CHECK_INSET + 28 + 10;
const SOURCE_ROW_ACTION_INSET_WITH_LOGIN = SOURCE_LOGIN_INSET + 60 + 8;

@Component
export struct SourceCatalogRow {
  @StorageProp('readerSystemFontScale') private fontScale: number = 1;
  @Prop scheme: string = 'day';
  @Prop source: BookSource;
  @Prop batch: boolean = false;
  @Prop selected: boolean = false;
  @Prop busy: boolean = false;
  @Prop togglePending: boolean = false;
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
  onOpenLogin: () => void = (): void => {};
  onSetEnabled: (enabled: boolean) => void = (): void => {};
  onOpenActions: () => void = (): void => {};

  aboutToDisappear(): void { this.clearPress(); }
  private clearPress(): void { this.rowPress.cancel(); }

  private subtitleText(): string {
    return sourceDisplayDomain(this.source.baseUrl) || this.source.baseUrl;
  }

  private checkSymbol(): ReaderUiSymbolKind {
    return this.source.checkState === 'checking' ? 'refresh' : 'waveform';
  }

  private checkColorRole(): ReaderAppColorRole {
    switch (sourceCheckTone(this.source)) {
      case 'checking': return 'TOK_PRIMARY_DARK';
      case 'good': return 'app.sourceUi.statusContent';
      case 'partial': return 'app.sourceUi.statusPartial';
      case 'deepFail': return 'app.sourceUi.statusDeepFailure';
      case 'earlyFail': return 'app.sourceUi.statusEarlyFailure';
      default: return 'TOK_MUTED';
    }
  }

  private checkStatusLabel(): string {
    switch (sourceCheckTone(this.source)) {
      case 'checking': return '检测中';
      case 'good': return '可用';
      case 'partial': return '部分异常';
      case 'deepFail':
      case 'earlyFail': return '异常';
      default: return '未检测';
    }
  }

  private checkSurfaceColor(): string {
    return readerColorWithAlpha(readerAppColor(this.checkColorRole(), this.scheme), 0.12);
  }

  private hasLogin(): boolean {
    return this.source.loginUrl !== undefined && this.source.loginUrl.trim().length > 0;
  }

  private loginBgRole(): ReaderAppColorRole {
    if (this.source.loginState === 'verified') return 'TOK_PRIMARY_SOFT';
    if (this.source.loginState === 'expired') return 'app.sourceUi.dangerSurface';
    return 'TOK_SURFACE_FIELD';
  }

  private loginTextRole(): ReaderAppColorRole {
    if (this.source.loginState === 'verified') return 'TOK_PRIMARY_DARK';
    if (this.source.loginState === 'expired') return 'TOK_DANGER';
    return 'TOK_MUTED';
  }

  @Builder
  private rowContent() {
    Row({ space: 10 }) {
      if (this.batch) {
        SourceSelectionMark({ selected: this.selected, scheme: this.scheme });
      } else {
        Stack({ alignContent: Alignment.Center }) {
          Text(this.source.category === 'comic' ? '漫' : '文')
            .fontSize(13).lineHeight('18fp').fontWeight(600)
            .fontColor(readerAppColor(this.source.category === 'comic' ? 'TOK_ACCENT' : 'TOK_PRIMARY_DARK', this.scheme));
        }
          .width(32).constraintSize({ minHeight: readerScaledControlHeight(32, 18, this.fontScale) }).borderRadius(8).flexShrink(0)
          .backgroundColor(readerAppColor(this.source.category === 'comic' ? 'TOK_SURFACE_FIELD' : 'TOK_PRIMARY_SOFT', this.scheme))
          .accessibilityLevel('no');
      }
      Column({ space: SOURCE_CATALOG_LINE_GAP }) {
        Text(this.source.name).fontSize(14.5).lineHeight(`${SOURCE_CATALOG_TITLE_LINE_HEIGHT}fp`).fontWeight(FontWeight.Medium)
          .maxLines(this.fontScale >= SOURCE_CATALOG_LARGE_TYPE_SCALE ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('TOK_INK', this.scheme));
        Text(this.subtitleText()).fontSize(11.5).lineHeight(`${SOURCE_CATALOG_DOMAIN_LINE_HEIGHT}fp`)
          .maxLines(this.fontScale >= SOURCE_CATALOG_LARGE_TYPE_SCALE ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }
        .layoutWeight(1).alignItems(HorizontalAlign.Start)
        .hitTestBehavior(HitTestMode.None);
      if (this.batch) {
        Text(this.source.enabled ? '已启用' : '已停用')
          .fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor(this.source.enabled ? 'app.sourceUi.statusContent' : 'TOK_MUTED', this.scheme))
          .flexShrink(0);
      }
    }.width('100%').alignItems(VerticalAlign.Center);
  }

  build() {
    // The full-width native button owns the row. Login, check, and toggle are
    // sibling targets, so none of those taps fall through into the row sheet.
    Stack({ alignContent: Alignment.End }) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        this.rowContent();
      }
        .id(this.batch ? 'reader-source-batch-row:' + this.source.sourceId : undefined)
        .width('100%').height('100%')
        .padding({ left: 12, right: this.batch ? 12 : (this.hasLogin() ? SOURCE_ROW_ACTION_INSET_WITH_LOGIN : SOURCE_ROW_ACTION_INSET) })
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
        if (this.hasLogin()) {
          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Row({ space: 4 }) {
              Stack({ alignContent: Alignment.Center }) {
                if (this.source.loginState === 'verified') {
                  ReaderSymbolIcon({
                    symbol: readerUiSymbol('check'),
                    iconSize: 9,
                    iconColor: readerAppColor(this.loginTextRole(), this.scheme),
                    iconWeight: FontWeight.Bold,
                  });
                } else if (this.source.loginState === 'expired') {
                  Column({ space: 1.5 }) {
                    Row().width(1.6).height(4.8).borderRadius(0.8)
                      .backgroundColor(readerAppColor(this.loginTextRole(), this.scheme));
                    Row().width(1.6).height(1.6).borderRadius(0.8)
                      .backgroundColor(readerAppColor(this.loginTextRole(), this.scheme));
                  }.alignItems(HorizontalAlign.Center);
                } else {
                  Row().width(3).height(3).borderRadius(1.5)
                    .backgroundColor(readerAppColor(this.loginTextRole(), this.scheme));
                }
              }
                .width(14).height(14)
                .border({ width: 1, color: readerAppColor(this.loginTextRole(), this.scheme), radius: 7 })
                .accessibilityLevel('no');
              Text('登录')
                .fontSize(11.5).lineHeight('15fp').fontWeight(600)
                .minFontScale(1).maxFontScale(1.15).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
                .fontColor(readerAppColor(this.loginTextRole(), this.scheme));
            }.width('100%').height('100%').justifyContent(FlexAlign.Center).alignItems(VerticalAlign.Center);
          }
            .id('reader-source-login:' + this.source.sourceId)
            .controlSize(ControlSize.SMALL)
            .width(60).height(28).padding(0).margin({ right: SOURCE_LOGIN_INSET }).zIndex(1)
            .responseRegion(readerUnionTouchRegion(60, 28))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE_STRONG', this.scheme), radius: 14 })
            .attributeModifier(new ReaderPressFeedback(readerAppColor(this.loginBgRole(), this.scheme), this.scheme,
              14, 14, this.pressEnabled, this.pressed === 'login', false))
            .scale(readerPressScale(this.pressed === 'login', this.reduceMotion))
            .opacity(readerPressOpacity(this.pressed === 'login', this.reduceMotion))
            .enabled(!this.busy)
            .accessibilityText(sourceLoginAccessibilityText(this.source.name, this.source.loginState))
            .onTouch((event: TouchEvent): void => {
              event.stopPropagation();
              this.rowPress.observe(event, 'login', this.pressEnabled && this.acceptsAction());
            })
            .onClick((): void => {
              if (!this.busy && this.acceptsAction()) this.onOpenLogin();
            });
        }
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol(this.checkSymbol()), iconSize: 15,
            iconColor: readerAppColor(this.checkColorRole(), this.scheme),
          });
        }
          .id('reader-source-check:' + this.source.sourceId)
          .controlSize(ControlSize.SMALL)
          .width(28).height(28).padding(0).margin({ right: SOURCE_CHECK_INSET }).zIndex(1)
          .responseRegion(readerUnionTouchRegion(28, 28))
          .attributeModifier(new ReaderPressFeedback(this.checkSurfaceColor(), this.scheme,
            14, 14, this.pressEnabled, this.pressed === 'check', false))
          .scale(readerPressScale(this.pressed === 'check', this.reduceMotion))
          .opacity(readerPressOpacity(this.pressed === 'check', this.reduceMotion))
          .enabled(!this.busy)
          .accessibilityText(`${this.checkStatusLabel()}，检测 ${this.source.name}`)
          .onTouch((event: TouchEvent): void => {
            event.stopPropagation();
            this.rowPress.observe(event, 'check', this.pressEnabled && this.acceptsAction());
          })
          .onClick((): void => {
            if (!this.busy && this.acceptsAction()) this.onOpenCheck();
          });
        Stack() {
          if (this.togglePending) {
            LoadingProgress().width(20).height(20)
              .color(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
              .accessibilityText(`${this.source.name}，正在更新`);
          } else {
            ReaderToggle({ value: this.source.enabled, accessibilityLabel: this.source.name,
              inputIdentity: `${this.focusPrefix}:${this.source.sourceId}`,
              actionEnabled: !this.busy && !this.blocked, isBusy: this.busy,
              onToggle: (value: boolean): void => {
                if (!this.acceptsAction() || this.blocked) return;
                this.onSetEnabled(value);
              } });
          }
        }.width(44).height(44).margin({ right: SOURCE_TOGGLE_INSET }).zIndex(1)
          .onTouch((event: TouchEvent): void => event.stopPropagation());
      }
    }.width('100%').height(resolveSourceCatalogRowHeight(this.fontScale, TOK_BORDER_W));
  }
}
