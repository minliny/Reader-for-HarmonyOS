import type { SourceLoginField } from '../application/SourceGateway';
import type { SourceLoginFormState } from '../application/SourceLoginSession';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderInlineSelect } from '../../../ui/controls/ReaderInlineSelect';
import { ReaderButton } from '../../../ui/controls/ReaderButton';

/** Small dynamic loginUi surface. Core owns the field declaration, while the
 * Host owns values and action routing. Unknown presentation fields degrade to
 * a label so newer Legado metadata cannot break a login entry. */
@Component
export struct SourceLoginOverlay {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop state: SourceLoginFormState;
  @Prop reduceMotion: boolean = false;
  @Prop inputEnabled: boolean = true;
  onValueChange: (name: string, value: string) => void = (_name: string, _value: string): void => {};
  onSubmit: (action?: string) => void = (_action?: string): void => {};
  onCancel: () => void = (): void => {};

  private value(field: SourceLoginField): string {
    return this.state.values[field.name] ?? field.default ?? '';
  }

  private boolValue(field: SourceLoginField): boolean {
    return ['true', '1', 'yes', 'on'].includes(this.value(field).toLowerCase());
  }

  @Builder
  private fieldView(field: SourceLoginField) {
    if (field.type === 'text' || field.type === 'password') {
      Column() {
        Text(field.label ?? field.name).fontSize(14).width('100%');
        TextInput({ text: this.value(field), placeholder: field.hint ?? '' })
          .type(field.type === 'password' ? InputType.Password : InputType.Normal)
          .enabled(this.inputEnabled && !this.state.submitting).width('100%')
          .onChange((value: string): void => this.onValueChange(field.name, value));
      }.width('100%').margin({ bottom: 10 });
    } else if (field.type === 'toggle') {
      Row() {
        Text(field.label ?? field.name).layoutWeight(1);
        ReaderToggle({ value: this.boolValue(field), actionEnabled: this.inputEnabled && !this.state.submitting,
          inputIdentity: `${this.state.sourceId}:${this.state.generation}:${field.name}`, accessibilityLabel: field.label ?? field.name,
          onToggle: (value: boolean): void => this.onValueChange(field.name, value ? 'true' : 'false') });
      }.width('100%').margin({ bottom: 10 });
    } else if (field.type === 'select' && field.options !== undefined && field.options.length > 0) {
      const options = field.options;
      const selected = Math.max(0, options.indexOf(this.value(field)));
      Row() {
        Text(field.label ?? field.name).layoutWeight(1);
        ReaderInlineSelect({ value: options[selected] ?? options[0], options, selectedIndex: selected,
          reduceMotion: this.reduceMotion, actionEnabled: this.inputEnabled && !this.state.submitting,
          onSelect: (_index: number, value: string): void => this.onValueChange(field.name, value) });
      }.width('100%').margin({ bottom: 10 });
    } else if (field.type === 'button') {
      ReaderButton({ label: field.label ?? field.name, variant: 'tonal', layout: 'full', scheme: this.appThemeScheme,
        actionEnabled: this.inputEnabled && !this.state.submitting,
        onAction: (): void => this.onSubmit(field.action) });
    } else {
      // Auxiliary/unknown field types remain visible as a harmless label.
      Text(field.label ?? field.name).fontSize(13).opacity(0.7).width('100%');
    }
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      Column() {
        Row() {
          Text('登录书源').fontSize(18).layoutWeight(1);
          Button('取消', { type: ButtonType.Normal, stateEffect: false }).onClick((): void => this.onCancel());
        }.width('100%').margin({ bottom: 14 });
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
      }.width('92%').padding(18).backgroundColor(Color.White).borderRadius(14);
    }.width('100%').height('100%').backgroundColor(0x66000000);
  }
}
