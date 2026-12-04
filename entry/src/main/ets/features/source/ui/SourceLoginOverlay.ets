import type { SourceLoginField } from '../../../common/SourceContracts';
import type { SourceLoginFormState } from '../../../common/SourceLoginSession';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderInlineSelect } from '../../../ui/controls/ReaderInlineSelect';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';

/** Small dynamic loginUi surface. Core owns the field declaration, while the
 * Host owns values and action routing. Unknown presentation fields degrade to
 * a label so newer Legado metadata cannot break a login entry. */
@Component
export struct SourceLoginOverlay {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop state: SourceLoginFormState;
  @Prop reduceMotion: boolean = false;
  @Prop inputEnabled: boolean = true;
  @Prop errorMessage: string = '';
  onValueChange: (name: string, value: string) => void = (_name: string, _value: string): void => {};
  onSubmit: (action?: string) => void = (_action?: string): void => {};
  onCancel: () => void = (): void => {};

  private value(field: SourceLoginField): string {
    return this.state.values[field.name] ?? field.default ?? '';
  }

  private boolValue(field: SourceLoginField): boolean {
    return ['true', '1', 'yes', 'on'].includes(this.value(field).toLowerCase());
  }

  private options(field: SourceLoginField): string[] {
    return field.options ?? [];
  }

  private selectedIndex(field: SourceLoginField): number {
    const options = this.options(field);
    return Math.max(0, options.indexOf(this.value(field)));
  }

  @Builder
  private fieldView(field: SourceLoginField) {
    if (field.type === 'text' || field.type === 'password') {
      Column() {
        Text(field.label ?? field.name).fontSize(14).fontColor(readerAppColor('TOK_INK', this.appThemeScheme)).width('100%');
        TextInput({ text: this.value(field), placeholder: field.hint ?? '' })
          .type(field.type === 'password' ? InputType.Password : InputType.Normal)
          .enabled(!this.state.submitting)
          .hitTestBehavior(this.inputEnabled ? HitTestMode.Default : HitTestMode.None)
          .width('100%')
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .placeholderColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .backgroundColor(readerAppColor('app.sourceUi.field', this.appThemeScheme))
          .onChange((value: string): void => {
            if (this.inputEnabled) {
              this.onValueChange(field.name, value);
            }
          });
      }.width('100%').margin({ bottom: 10 });
    } else if (field.type === 'toggle') {
      Row() {
        Text(field.label ?? field.name).layoutWeight(1).fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        ReaderToggle({ value: this.boolValue(field), actionEnabled: this.inputEnabled && !this.state.submitting,
          inputIdentity: `${this.state.sourceId}:${this.state.generation}:${field.name}`, accessibilityLabel: field.label ?? field.name,
          onToggle: (value: boolean): void => this.onValueChange(field.name, value ? 'true' : 'false') });
      }.width('100%').margin({ bottom: 10 });
    } else if (field.type === 'select' && this.options(field).length > 0) {
      Row() {
        Text(field.label ?? field.name).layoutWeight(1).fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        ReaderInlineSelect({ value: this.options(field)[this.selectedIndex(field)] ?? this.options(field)[0],
          options: this.options(field), selectedIndex: this.selectedIndex(field),
          reduceMotion: this.reduceMotion, actionEnabled: this.inputEnabled && !this.state.submitting,
          onSelect: (_index: number, value: string): void => this.onValueChange(field.name, value) });
      }.width('100%').margin({ bottom: 10 });
    } else if (field.type === 'button') {
      ReaderButton({ label: field.label ?? field.name, variant: 'tonal', layout: 'full', scheme: this.appThemeScheme,
        actionEnabled: this.inputEnabled && !this.state.submitting,
        onAction: (): void => this.onSubmit(field.action) });
    } else {
      // Auxiliary/unknown field types remain visible as a harmless label.
      Text(field.label ?? field.name).fontSize(13).fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).width('100%');
    }
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      Column() {
        Row() {
          Text('登录书源').fontSize(18).fontColor(readerAppColor('TOK_INK', this.appThemeScheme)).layoutWeight(1);
          Button('取消', { type: ButtonType.Normal, stateEffect: false }).onClick((): void => this.onCancel());
        }.width('100%').margin({ bottom: 14 });
        if (this.errorMessage.trim().length > 0) {
          Text(this.errorMessage).fontSize(13).fontColor(readerAppColor('TOK_DANGER', this.appThemeScheme))
            .width('100%').margin({ bottom: 10 });
        }
        Scroll() {
          Column() {
            ForEach(this.state.fields, (field: SourceLoginField): void => this.fieldView(field),
              (field: SourceLoginField): string => `${field.name}:${field.type}`);
          }.width('100%');
        }.width('100%').constraintSize({ maxHeight: '70%' }).scrollBar(BarState.Auto);
        if (!this.state.fields.some((field: SourceLoginField): boolean => field.type === 'button')) {
          ReaderButton({ label: '提交', variant: 'tonal', layout: 'full', scheme: this.appThemeScheme,
            actionEnabled: this.inputEnabled && !this.state.submitting,
            onAction: (): void => this.onSubmit(undefined) });
        }
      }.width('92%').padding(18).backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
        .border({ width: 1, color: readerAppColor('TOK_LINE_STRONG', this.appThemeScheme) }).borderRadius(14);
    }.width('100%').height('100%').backgroundColor(readerAppColor('TOK_SURFACE_TRANSLUCENT', this.appThemeScheme));
  }
}
