import {
  READER_FONT_NOTO_SANS_SC_UI_BOLD,
  READER_FONT_NOTO_SANS_SC_UI_REGULAR,
} from '../../../ui/foundation/ReaderFontFamilies';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import {
  readerReadableFontScale,
  readerScaledControlHeight,
  readerScaledWidth,
} from '../../../ui/foundation/ReaderSurfaceResolvers';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import type { SourceCheckReport, SourceCheckReportStep } from '../../../common/SourceContracts';
import { sourceV9CheckStepText } from '../presentation/SourceManagementV9';
import { SOURCE_V9_CHECK_STAGES, type SourceV9CheckChoice } from '../presentation/SourceV9CheckPresentation';

@Component
export struct SourceV9ReportSteps {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private windowRevision: number = 0;
  @Prop report: SourceCheckReport | undefined = undefined;
  @Prop currentFailure: string | undefined = undefined;
  @Prop activeStage: string = '';

  private stepFor(level: string): SourceCheckReportStep | undefined {
    return this.report?.steps.find((step: SourceCheckReportStep): boolean => step.level === level);
  }

  private stageFontScale(): number {
    this.windowRevision;
    return readerReadableFontScale(readerWindowMetrics().systemFontScale);
  }

  build() {
    Column() {
      ForEach(SOURCE_V9_CHECK_STAGES, (stage: SourceV9CheckChoice): void => {
        this.step(stage, this.stepFor(stage.value));
      }, (stage: SourceV9CheckChoice): string => JSON.stringify([stage.value, this.stepFor(stage.value)]));
    }.width('100%').backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
      .borderRadius(14).border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme) });
  }

  @Builder
  private step(stage: SourceV9CheckChoice, step: SourceCheckReportStep | undefined) {
    Row({ space: 8 }) {
      Text(stage.value)
        .constraintSize({
          minWidth: readerScaledWidth(29, this.stageFontScale(), 48),
          minHeight: readerScaledControlHeight(24, 14, this.stageFontScale()),
        })
        .padding({ left: 4, right: 4, top: 2, bottom: 2 }).borderRadius(6).textAlign(TextAlign.Center)
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD).fontSize(11)
        .fontColor(readerAppColor(step?.status === 'fail' ? 'app.sourceUi.danger' :
          step?.status === 'pass' ? 'TOK_PRIMARY_TEXT' : 'TOK_MUTED', this.scheme))
        .backgroundColor(readerAppColor(step?.status === 'fail' ? 'app.sourceUi.dangerSurface' :
          step?.status === 'pass' ? 'TOK_PRIMARY_SOFT' : 'app.sourceUi.field', this.scheme));
      Column({ space: 2 }) {
        Text(stage.title).width('100%').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(13)
          .fontColor(readerAppColor('TOK_INK', this.scheme));
        Text(this.activeStage === stage.value ? '正在检测…' : sourceV9CheckStepText(step, this.currentFailure))
          .width('100%').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(11)
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }.layoutWeight(1);
      if (step?.executed) {
        Text(`${step.durationMs} ms`).fontSize(11).fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }
    }.width('100%').padding({ left: 10, right: 10, top: 7, bottom: 7 })
      .border({ width: { top: stage.value === 'L1' ? 0 : 1 }, color: readerAppColor('TOK_LINE', this.scheme) });
  }
}
