import { MESSAGE_ACTION } from '../foundation/ReaderMessageStyle';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { readerLineHeightFp } from '../foundation/ReaderTypography';
import { ReaderPressFeedback } from '../foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale } from '../foundation/ReaderPressMotion';
import { readerReadableFontScale, readerScaledControlHeight } from '../foundation/ReaderSurfaceResolvers';
import { readerUnionTouchRegion } from '../controls/ReaderActionAccessibility';

/** Presentation only. Generation and admission remain owned by the caller. */
@Component
export struct ReaderRecoveryAction {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerAppForeground') @Watch('resetPress') private appForeground: boolean = true;
  @StorageProp('readerReduceMotion') private appReduceMotion: boolean = false;
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @State private pressPointer: number = -1;
  @Prop variant: 'compact' | 'notice' | 'text' | 'readingState' = 'compact';
  @Prop label: string = '刷新列表';
  @Prop @Watch('resetPress') generation: number = 0;
  @Prop @Watch('resetPress') actionEnabled: boolean = true;
  @Prop @Watch('resetPress') isBusy: boolean = false;
  @Prop minimumWidth: number = 44;
  @Prop focusId: string = '';
  textLayoutOptions: TextOptions | undefined = undefined;
  onReconcile: (generation: number) => void = (_generation: number): void => {};

  private resetPress(): void { this.pressPointer = -1; }
  aboutToDisappear(): void { this.resetPress(); }

  private visualHeight(): number {
    const scale = readerReadableFontScale(this.systemFontScale);
    const lineHeight = typeof MESSAGE_ACTION.lineHeightFp === 'number' ? MESSAGE_ACTION.lineHeightFp : 20;
    const baseHeight = this.variant === 'readingState' ? 40 :
      this.variant === 'notice' || this.variant === 'text' ? 22 : 32;
    return readerScaledControlHeight(baseHeight, lineHeight, scale);
  }

  private pressFeedback(): ReaderPressFeedback {
    const radius = this.variant === 'notice' ? 4 : 12;
    const surface = this.variant === 'notice' || this.variant === 'text' ?
      Color.Transparent : readerAppColor('TOK_MESSAGE_SOFT', this.appThemeScheme);
    return new ReaderPressFeedback(surface, this.appThemeScheme, radius, radius,
      this.actionEnabled && !this.isBusy, this.pressPointer >= 0, false);
  }

  build() {
    ForEach([this.generation], (expected: number): void => {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
    Stack({ alignContent: Alignment.Center }) {
      Text(this.label, this.textLayoutOptions)
        .fontFamily(MESSAGE_ACTION.fontFamily).fontWeight(MESSAGE_ACTION.fontWeight)
        .fontSize(MESSAGE_ACTION.fontSizeFp).lineHeight(readerLineHeightFp(MESSAGE_ACTION.lineHeightFp, MESSAGE_ACTION.fontSizeFp))
        .fontColor(readerAppColor(this.variant === 'notice' ? 'TOK_PRIMARY_DARK' : 'TOK_MESSAGE_SOFT_INK', this.appThemeScheme))
        .textAlign(TextAlign.Center)
        .decoration({ type: this.variant === 'notice' && !this.isBusy ? TextDecorationType.Underline : TextDecorationType.None })
        .opacity(this.isBusy && this.appForeground && !this.appReduceMotion ? 0 : 1);
      if (this.isBusy && this.appForeground && !this.appReduceMotion) {
        LoadingProgress().width(18).height(18)
          .color(readerAppColor(this.variant === 'notice' ? 'TOK_PRIMARY_DARK' : 'TOK_MESSAGE_SOFT_INK', this.appThemeScheme))
          .enableLoading(true);
      }
    }
      .constraintSize({ minHeight: this.visualHeight(), minWidth: this.minimumWidth, maxWidth: '100%' })
      .padding({ top: this.variant === 'readingState' ? 10 : 0, bottom: this.variant === 'readingState' ? 10 : 0,
        left: this.variant === 'readingState' ? 17 : this.variant === 'notice' || this.variant === 'text' ? 2 : 16,
        right: this.variant === 'readingState' ? 17 : this.variant === 'notice' || this.variant === 'text' ? 2 : 16 })
      .scale(readerPressScale(this.pressPointer >= 0, this.appReduceMotion))
      .opacity(readerPressOpacity(this.pressPointer >= 0, this.appReduceMotion))
      .animation(readerPressAnimation(this.appReduceMotion))
      .attributeModifier(this.pressFeedback())
      .accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
    }
      .controlSize(this.visualHeight() < 44 ? ControlSize.SMALL : ControlSize.NORMAL)
      .padding(0).backgroundColor(Color.Transparent).borderRadius(0)
      .constraintSize({ minHeight: this.visualHeight(), minWidth: this.minimumWidth, maxWidth: '100%' })
      .responseRegion(readerUnionTouchRegion('100%', this.visualHeight()))
      .id(this.focusId)
      .enabled(this.actionEnabled && !this.isBusy)
      .accessibilityRole(AccessibilityRoleType.BUTTON)
      .accessibilityText(this.isBusy ? `${this.label}，正在处理` : this.label)
      .onTouch((event: TouchEvent): void => {
        if (expected !== this.generation) return;
        this.pressPointer = readerPressPointer(event, this.pressPointer, this.actionEnabled && !this.isBusy);
      })
      .onClick((): void => { if (expected === this.generation && this.actionEnabled && !this.isBusy) this.onReconcile(expected); });
    }, (expected: number): string => expected.toString());
  }
}
