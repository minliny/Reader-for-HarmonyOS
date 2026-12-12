import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { TYPE_APP_PRIMARY_ACTION, readerLineHeightFp } from '../../../ui/foundation/ReaderTypography';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_INVARIANT_PROPERTY } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import { LibrarySearchPresentation, type LibrarySearchMode } from '../presentation/LibrarySearchPresentation';

@Component
export struct LibrarySearchSubmitButton {
  @Prop reduceMotion: boolean = false;
  @State private pressPointer: number = -1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @ObjectLink presentation: LibrarySearchPresentation;
  @Prop @Watch('resetPress') mode: LibrarySearchMode = 'idle';
  @Prop @Watch('resetPress') interactive: boolean = true;
  @Prop @Watch('resetPress') hasDraft: boolean = false;
  onSubmit: () => void = (): void => {};

  aboutToDisappear(): void { this.resetPress(); }
  private resetPress(): void { this.pressPointer = -1; }
  private pressed(): boolean { return this.pressPointer >= 0 && this.enabledState(); }

  private isRunning(): boolean {
    this.presentation.publicationRevision;
    return this.mode === 'results' && this.presentation.host.presentation().running;
  }

  private enabledState(): boolean {
    return this.interactive && (this.isRunning() || this.hasDraft);
  }

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row() {
        Stack() {
          ForEach([this.isRunning() ? '停止' : '搜索'], (label: string): void => {
            Text(label)
              .fontFamily(TYPE_APP_PRIMARY_ACTION.fontFamily)
              .fontWeight(TYPE_APP_PRIMARY_ACTION.fontWeight)
              .fontSize(TYPE_APP_PRIMARY_ACTION.fontSizeFp)
              .lineHeight(readerLineHeightFp(TYPE_APP_PRIMARY_ACTION.lineHeightFp, TYPE_APP_PRIMARY_ACTION.fontSizeFp))
              .fontColor(readerAppColor('TOK_ON_PRIMARY', this.scheme))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              .transition(TransitionEffect.OPACITY.animation(readerMotionAnimateParam('search.surface.submit', this.reduceMotion)));
          }, (label: string): string => label);
        }
      }
      .height(36)
      .constraintSize({ minWidth: 56 })
      .padding({ left: 14, right: 14 })
      .borderRadius(18)
      .alignItems(VerticalAlign.Center)
      .justifyContent(FlexAlign.Center)
      .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_DARK', this.scheme), this.scheme,
        18, 18, this.enabledState(), this.pressed(), false))
      .scale(readerPressScale(this.pressed(), this.reduceMotion))
      .opacity(readerPressOpacity(this.pressed(), this.reduceMotion, this.enabledState() ? 1 : 0.45))
      .animation(readerPressAnimation(this.reduceMotion))
      .hitTestBehavior(HitTestMode.None);
    }
    .height(44)
    .constraintSize({ minWidth: 56 })
    .padding(0)
    .backgroundColor(Color.Transparent)
    .borderRadius(0)
    .id('reader-bookshelf-search-submit')
    .enabled(this.enabledState())
    .accessibilityText(this.isRunning() ? '停止' : '搜索')
    .onTouch((event: TouchEvent): void => {
      this.pressPointer = readerPressPointer(event, this.pressPointer, this.enabledState());
    })
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
      ? { role: 'key-control', id: 'library-search-submit', unavailable: !this.enabledState() } as LayoutInvariantTag
      : undefined)
    .onClick((): void => { if (this.enabledState()) this.onSubmit(); });
  }
}
