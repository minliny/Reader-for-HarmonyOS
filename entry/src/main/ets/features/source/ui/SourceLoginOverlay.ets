import type { SourceLoginField } from '../../../common/SourceContracts';
import type { SourceLoginFormState } from '../../../common/SourceLoginSession';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderInlineSelect } from '../../../ui/controls/ReaderInlineSelect';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { DialogActionView, ReaderDialogSurface } from '../../../ui/surfaces/ReaderDialogSurface';

@Component
struct SourceLoginButtonField {
  @Prop field: SourceLoginField;
  @Prop appThemeScheme: string = 'day';
  @Prop inputEnabled: boolean = true;
  @Prop submitting: boolean = false;
  @Link countdowns: Record<string, number>;
  onTrigger: (field: SourceLoginField) => void = (): void => {};

  private remaining(): number {
    return this.countdowns[this.field.name] ?? 0;
  }

  build() {
    ReaderButton({
      label: this.remaining() > 0 ? `${this.field.label ?? this.field.name} (${this.remaining()}s)` : (this.field.label ?? this.field.name),
      variant: 'tonal',
      layout: 'full',
      scheme: this.appThemeScheme,
      actionEnabled: this.inputEnabled && !this.submitting && this.remaining() <= 0,
      onAction: (): void => {
        if (this.remaining() <= 0) this.onTrigger(this.field);
      },
    });
  }
}

@Component
struct SourceLoginFieldRow {
  @StorageProp('readerSystemFontScale') private fontScale: number = 1;
  @Prop field: SourceLoginField;
  @Prop value: string = '';
  @Prop appThemeScheme: string = 'day';
  @Prop inputEnabled: boolean = true;
  @Prop submitting: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop sourceId: string = '';
  @Prop generation: number = 0;
  @Link countdowns: Record<string, number>;
  onValueChange: (name: string, value: string) => void = (_name: string, _value: string): void => {};
  onTriggerButton: (field: SourceLoginField) => void = (_field: SourceLoginField): void => {};

  private boolValue(): boolean {
    return ['true', '1', 'yes', 'on'].includes(this.value.toLowerCase());
  }

  private options(): string[] {
    return this.field.options ?? [];
  }

  private selectedIndex(): number {
    const options = this.options();
    return Math.max(0, options.indexOf(this.value));
  }

  build() {
    if (this.field.type === 'text' || this.field.type === 'password') {
      Column({ space: 6 }) {
        Text(this.field.label ?? this.field.name).fontSize(14).fontColor(readerAppColor('TOK_INK', this.appThemeScheme)).width('100%');
        TextInput({ text: this.value, placeholder: this.field.hint ?? '' })
          .height(readerScaledControlHeight(44, 22, this.fontScale))
          .type(this.field.type === 'password' ? InputType.Password : InputType.Normal)
          .enabled(!this.submitting)
          .hitTestBehavior(this.inputEnabled ? HitTestMode.Default : HitTestMode.None)
          .width('100%')
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .placeholderColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .backgroundColor(readerAppColor('app.sourceUi.field', this.appThemeScheme))
          .onChange((value: string): void => {
            if (this.inputEnabled) {
              this.onValueChange(this.field.name, value);
            }
          });
      }.width('100%').alignItems(HorizontalAlign.Start);
    } else if (this.field.type === 'toggle') {
      Row() {
        Text(this.field.label ?? this.field.name).layoutWeight(1).fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        ReaderToggle({ value: this.boolValue(), actionEnabled: this.inputEnabled && !this.submitting,
          inputIdentity: `${this.sourceId}:${this.generation}:${this.field.name}`, accessibilityLabel: this.field.label ?? this.field.name,
          onToggle: (value: boolean): void => this.onValueChange(this.field.name, value ? 'true' : 'false') });
      }.width('100%').constraintSize({ minHeight: 44 }).alignItems(VerticalAlign.Center);
    } else if (this.field.type === 'select' && this.options().length > 0) {
      Column({ space: 6 }) {
        Text(this.field.label ?? this.field.name).fontSize(14).fontColor(readerAppColor('TOK_INK', this.appThemeScheme)).width('100%');
        Row() {
          ReaderInlineSelect({ value: this.options()[this.selectedIndex()] ?? this.options()[0],
            options: this.options(), selectedIndex: this.selectedIndex(),
            controlWidth: 180, maxTriggerWidthVp: 180,
            reduceMotion: this.reduceMotion, actionEnabled: this.inputEnabled && !this.submitting,
            onSelect: (_index: number, value: string): void => this.onValueChange(this.field.name, value) });
        }.width('100%').justifyContent(FlexAlign.Start);
      }.width('100%').alignItems(HorizontalAlign.Start);
    } else if (this.field.type === 'button') {
      SourceLoginButtonField({
        field: this.field,
        appThemeScheme: this.appThemeScheme,
        inputEnabled: this.inputEnabled,
        submitting: this.submitting,
        countdowns: $countdowns,
        onTrigger: (target: SourceLoginField): void => this.onTriggerButton(target),
      });
    } else {
      // Auxiliary/unknown field types remain visible as a harmless label.
      Text(this.field.label ?? this.field.name).fontSize(13).fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).width('100%');
    }
  }
}

@Component
export struct SourceLoginOverlay {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop @Watch('onStateChanged') state: SourceLoginFormState;
  @Prop containerWidthVp: number = 0;
  @Prop reduceMotion: boolean = false;
  @Prop inputEnabled: boolean = true;
  @Prop errorMessage: string = '';
  onValueChange: (name: string, value: string) => void = (_name: string, _value: string): void => {};
  onSubmit: (action?: string, hasCountdown?: boolean) => void = (_action?: string, _hasCountdown?: boolean): void => {};
  onCancel: () => void = (): void => {};
  @State private countdowns: Record<string, number> = {};
  private countdownTimers: Map<string, number> = new Map<string, number>();
  private lastGeneration: number = -1;

  aboutToAppear(): void { this.lastGeneration = this.state.generation; }
  aboutToDisappear(): void { this.clearCountdowns(); }

  private onStateChanged(): void {
    if (this.state.generation !== this.lastGeneration) {
      this.lastGeneration = this.state.generation;
      this.clearCountdowns();
    }
  }

  private clearCountdowns(): void {
    this.countdownTimers.forEach((timerId: number): void => { clearInterval(timerId); });
    this.countdownTimers.clear();
    this.countdowns = {};
  }

  private startCountdown(name: string, seconds: number): void {
    const total = Math.floor(seconds);
    if (!Number.isFinite(total) || total <= 0) return;
    const prev = this.countdownTimers.get(name);
    if (prev !== undefined) clearInterval(prev);
    const next: Record<string, number> = {};
    for (const key of Object.keys(this.countdowns)) next[key] = this.countdowns[key];
    next[name] = total;
    this.countdowns = next;
    const generation = this.state.generation;
    const timer = setInterval((): void => {
      if (generation !== this.state.generation) {
        clearInterval(timer);
        if (this.countdownTimers.get(name) === timer) this.countdownTimers.delete(name);
        return;
      }
      const current = this.countdowns[name] ?? 0;
      const updated: Record<string, number> = {};
      for (const key of Object.keys(this.countdowns)) {
        if (key !== name) updated[key] = this.countdowns[key];
      }
      if (current <= 1) {
        clearInterval(timer);
        this.countdownTimers.delete(name);
      } else {
        updated[name] = current - 1;
      }
      this.countdowns = updated;
    }, 1000);
    this.countdownTimers.set(name, timer);
  }

  private value(field: SourceLoginField): string {
    return this.state.values[field.name] ?? field.default ?? '';
  }

  private hasButtonField(): boolean {
    return this.state.fields.some((field: SourceLoginField): boolean => field.type === 'button');
  }

  private fieldKey(field: SourceLoginField, index: number): string {
    // Text/password inputs keep a stable key so typing never recreates the
    // native TextInput; controlled controls include their current value so
    // ForEach refreshes them when the host pushes a new form state.
    const controlled = field.type === 'text' || field.type === 'password' ? '' : this.value(field);
    return `${this.state.sourceId}:${this.state.generation}:${index}:${field.name}:${field.type}:${this.inputEnabled ? '1' : '0'}:${this.state.submitting ? '1' : '0'}:${this.appThemeScheme}:${controlled}:${this.countdowns[field.name] ?? 0}`;
  }

  private dialogActions(): DialogActionView[] {
    const enabled = this.inputEnabled && !this.state.submitting;
    const actions: DialogActionView[] = [new DialogActionView('cancel', '取消', 'default', enabled, true)];
    if (!this.hasButtonField()) {
      actions.push(new DialogActionView('submit', '提交', 'primary', enabled));
    }
    return actions;
  }

  @Builder
  private loginFormBody() {
    Column({ space: 10 }) {
      if (this.errorMessage.trim().length > 0) {
        Text(this.errorMessage).fontSize(13).fontColor(readerAppColor('TOK_DANGER', this.appThemeScheme))
          .width('100%');
      }
      ForEach(this.state.fields, (field: SourceLoginField, index: number): void => {
        SourceLoginFieldRow({
          field: field,
          value: this.value(field),
          appThemeScheme: this.appThemeScheme,
          inputEnabled: this.inputEnabled,
          submitting: this.state.submitting,
          reduceMotion: this.reduceMotion,
          sourceId: this.state.sourceId,
          generation: this.state.generation,
          countdowns: $countdowns,
          onValueChange: (name: string, value: string): void => this.onValueChange(name, value),
          onTriggerButton: (target: SourceLoginField): void => {
            const hasCountdown = target.countdown !== undefined && target.countdown > 0;
            if (hasCountdown) {
              this.startCountdown(target.name, target.countdown!);
            }
            this.onSubmit(target.action, hasCountdown);
          },
        });
      }, (field: SourceLoginField, index: number): string => this.fieldKey(field, index));
    }.width('100%').alignItems(HorizontalAlign.Start);
  }

  build() {
    ReaderDialogSurface({
      specId: 'json-import',
      containerWidthVp: this.containerWidthVp,
      title: '登录书源',
      showCloseButton: true,
      closeEnabled: this.inputEnabled && !this.state.submitting,
      actions: this.dialogActions(),
      onClose: (): void => { if (this.inputEnabled && !this.state.submitting) this.onCancel(); },
      onAction: (id: string): void => {
        if (id === 'submit') this.onSubmit(undefined, false);
        else if (id === 'cancel') this.onCancel();
      },
      body: (): void => { this.loginFormBody(); },
    });
  }
}
