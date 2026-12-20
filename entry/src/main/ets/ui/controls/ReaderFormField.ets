import { FrameCallback } from '@kit.ArkUI';
import { ReaderFormFieldSpecId, resolveReaderFormFieldSpec } from './ReaderControlSpecs';
import { ReaderFormFieldTextSync } from '../../common/ReaderFormFieldTextSync';
import { readerActionTouchRegion } from './ReaderActionAccessibility';
import { readerReadableFontScale, readerScaledControlHeight } from '../foundation/ReaderSurfaceResolvers';
import { readerLineHeightFp } from '../foundation/ReaderTypography';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { ReaderEditingVisibility } from '../layout/ReaderEditingVisibility';
import { ReaderEditableTarget, ReaderEditableInputModifier, ReaderEditableAreaModifier } from '../layout/ReaderEditableTarget';
import { ReaderRectVp } from '../foundation/ReaderWindowMetrics';

/** Controlled native field. Draft and keyboard ownership remain with its
 * caller; AUTO omissions and credential masking belong to finite variants. */
class ReaderFormFieldModifier implements AttributeModifier<TextInputAttribute> {
  private id: ReaderFormFieldSpecId;
  private scheme: string;
  private accessibilityLabel: string;
  private fontScale: number;
  constructor(id: ReaderFormFieldSpecId, scheme: string, accessibilityLabel: string, fontScale: number = 1) {
    this.id = id;
    this.scheme = scheme;
    this.accessibilityLabel = accessibilityLabel;
    this.fontScale = fontScale;
  }
  // Shared normal recipe; the two native modifier signatures are thin ArkUI
  // adapters, so input and multiline fields never acquire duplicate recipes.
  applyNormalAttribute(instance: TextInputAttribute | TextAreaAttribute): void {
    if (this.accessibilityLabel.length > 0) instance.accessibilityText(this.accessibilityLabel);
    const spec = resolveReaderFormFieldSpec(this.id);
    const text = spec.text;
    if (spec.width !== undefined) instance.width(spec.width);
    if (spec.nativeLayoutWeight !== undefined) instance.layoutWeight(spec.nativeLayoutWeight);
    instance.height(readerScaledControlHeight(spec.height,
      text === undefined ? 16 : (text.lineHeightFp ?? text.fontSizeFp * 1.5), this.fontScale));
    if (text !== undefined) {
      if (text.fontFamily !== undefined) instance.fontFamily(text.fontFamily);
      if (text.fontWeight !== undefined) instance.fontWeight(text.fontWeight);
      instance.fontSize(text.fontSizeFp);
      if (text.lineHeightFp !== undefined) instance.lineHeight(readerLineHeightFp(text.lineHeightFp, text.fontSizeFp));
      if (text.letterSpacingFp !== undefined) instance.letterSpacing(text.letterSpacingFp);
    }
    if (spec.textRole !== undefined) instance.fontColor(readerAppColor(spec.textRole, this.scheme));
    const background = spec.transparentSurface ? Color.Transparent :
      (spec.surfaceRole === undefined ? undefined : readerAppColor(spec.surfaceRole, this.scheme));
    if (background !== undefined) instance.backgroundColor(background);
    if (spec.hasBorder) instance.border({ width: spec.borderWidth, color: readerAppColor(spec.borderRole, this.scheme) });
    if (spec.radius !== undefined) instance.borderRadius(spec.radius);
    if (spec.nativeInsets !== undefined) instance.padding(spec.nativeInsets);
    else if (spec.allPadding !== undefined) instance.padding(spec.allPadding);
    else if (spec.horizontalPadding !== undefined) instance.padding({ left: spec.horizontalPadding, right: spec.horizontalPadding });
    if (spec.caretRole !== undefined) instance.caretColor(readerAppColor(spec.caretRole, this.scheme));
    if (spec.placeholderStyle !== undefined) instance.placeholderFont({ size: spec.placeholderStyle.fontSizeFp,
      family: spec.placeholderStyle.fontFamily, weight: spec.placeholderStyle.fontWeight });
    if (spec.placeholderRole !== undefined) instance.placeholderColor(readerAppColor(spec.placeholderRole, this.scheme));
  }
}
class ReaderFormAreaModifier implements AttributeModifier<TextAreaAttribute> {
  private id: ReaderFormFieldSpecId;
  private scheme: string;
  private accessibilityLabel: string;
  private fontScale: number;
  constructor(id: ReaderFormFieldSpecId, scheme: string, accessibilityLabel: string, fontScale: number = 1) {
    this.id = id;
    this.scheme = scheme;
    this.accessibilityLabel = accessibilityLabel;
    this.fontScale = fontScale;
  }
  applyNormalAttribute(instance: TextAreaAttribute): void { new ReaderFormFieldModifier(this.id, this.scheme, this.accessibilityLabel, this.fontScale).applyNormalAttribute(instance); }
}
class ReaderContentSearchNaturalFrame implements AttributeModifier<TextInputAttribute> {
  private heightVp: number;
  constructor(heightVp: number) { this.heightVp = heightVp; }
  applyNormalAttribute(instance: TextInputAttribute): void {
    if (Number.isFinite(this.heightVp) && this.heightVp > 0) instance.height(this.heightVp);
  }
}
class ReaderFormFieldCancelButton implements AttributeModifier<TextInputAttribute> {
  private clearable: boolean;
  private isEditable: boolean;
  private scheme: string;
  constructor(clearable: boolean, isEditable: boolean, scheme: string) {
    this.clearable = clearable;
    this.isEditable = isEditable;
    this.scheme = scheme;
  }
  applyNormalAttribute(instance: TextInputAttribute): void {
    if (!this.clearable) return;
    instance.cancelButton(this.isEditable
      ? { style: CancelButtonStyle.INPUT, icon: { size: 16, color: readerAppColor('TOK_MUTED', this.scheme) } }
      : { style: CancelButtonStyle.INVISIBLE });
  }
}
class ReaderFormFieldSyncFrame extends FrameCallback {
  private action: () => void;
  constructor(action: () => void) { super(); this.action = action; }
  onFrame(): void { this.action(); }
  onIdle(): void {}
}

@Component
export struct ReaderFormField {
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerWindowAvoidanceRevision') @Watch('editingGeometryChanged') private editingGeometryRevision: number = 0;
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @Prop scheme: string = 'auto';
  @Prop specId: ReaderFormFieldSpecId = 'rules-input';
  @Prop @Watch('onExternalTextChange') text: string = '';
  @Prop placeholder: string = '';
  @Prop isEditable: boolean = true;
  @Prop clearable: boolean = false;
  @Prop password: boolean = false;
  @Prop @Watch('bindEditingTarget') inputIdentity: string = '';
  @Prop fieldAccessibilityLabel: string = '';
  @Prop naturalInputHeightVp: number = 0;
  inputController: TextInputController | undefined = undefined;
  editingHost: ReaderEditingVisibility | undefined = undefined;
  editingContext: ((field: ReaderRectVp) => ReaderRectVp | undefined) | undefined = undefined;
  private readonly nativeInputController: TextInputController = new TextInputController();
  private readonly nativeAreaController: TextAreaController = new TextAreaController();
  private readonly editingTarget: ReaderEditableTarget = new ReaderEditableTarget();
  onEditingChange: (editing: boolean) => void = (_editing: boolean): void => {};
  onSubmit: () => void = (): void => {};
  onTextChange: (value: string) => void = (_value: string): void => {};
  private latestText: string = '';
  @State private externalSyncRevision: number = 0;
  private readonly textSync: ReaderFormFieldTextSync = new ReaderFormFieldTextSync();
  private mounted: boolean = false;
  private syncTicket: number = 0;
  aboutToAppear(): void {
    this.mounted = true;
    this.latestText = this.textSync.reset(this.text);
    this.bindEditingTarget();
  }
  aboutToDisappear(): void { this.mounted = false; this.syncTicket += 1; this.editingTarget.unmount(); }
  private nativeInputId(): string {
    // Only content search has an existing external native-focus API. Other
    // draft identities were never native IDs and may repeat in retained pages.
    return this.specId === 'reader-content-search' && this.inputIdentity.length > 0 ? this.inputIdentity :
      this.inputIdentity.length > 0 ? `${this.editingTarget.id}:${this.inputIdentity}` : this.editingTarget.id;
  }
  private bindEditingTarget(): void {
    if (!this.mounted) return;
    const spec = resolveReaderFormFieldSpec(this.specId);
    const id = this.nativeInputId();
    this.editingTarget.mount(this.getUIContext(), this.editingHost,
      spec.multiline ? this.nativeAreaController : this.inputController ?? this.nativeInputController,
      (): boolean => this.mounted && this.isEditable && id === this.nativeInputId(),
      (): number => (spec.text?.lineHeightFp ?? (spec.text?.fontSizeFp ?? 16) * 1.5) * this.fontScale(), id,
      this.editingContext === undefined ? undefined : (field: ReaderRectVp): ReaderRectVp | undefined => this.editingContext?.(field));
  }
  private editingGeometryChanged(): void { this.editingTarget.changed(); }
  private onExternalTextChange(): void {
    this.syncTicket += 1;
    if (!this.textSync.reconcileExternalText(this.text)) return;
    this.latestText = this.text;
    this.externalSyncRevision += 1;
  }
  private scheduleSettledExternalSync(): void {
    if (!this.mounted || !this.textSync.hasPendingEchoes()) return;
    const ticket = ++this.syncTicket;
    try {
      this.getUIContext().postFrameCallback(new ReaderFormFieldSyncFrame((): void => {
        if (!this.mounted || ticket !== this.syncTicket || !this.textSync.hasPendingEchoes()) return;
        this.getUIContext().postFrameCallback(new ReaderFormFieldSyncFrame((): void => {
          if (!this.mounted || ticket !== this.syncTicket) return;
          if (this.textSync.reconcileSettledExternalText(this.text)) {
            this.latestText = this.text;
            this.externalSyncRevision += 1;
          }
        }));
      }));
    } catch (_) { /* Unattached test hosts settle synchronously via @Watch. */ }
  }
  private effectiveScheme(): string {
    return this.scheme === 'auto' || this.scheme.length === 0 ? this.appScheme : this.scheme;
  }
  private boundText(): string {
    return this.externalSyncRevision >= 0 ? this.latestText : '';
  }
  private textChangeHandler(): (value: string) => void {
    const id = this.nativeInputId();
    return (value: string): void => { if (this.editingTarget.nativeCurrent(id)) this.change(value); };
  }
  private submitHandler(): () => void {
    const id = this.nativeInputId();
    return (): void => { if (this.editingTarget.nativeCurrent(id)) this.submit(); };
  }
  build() {
    if (resolveReaderFormFieldSpec(this.specId).multiline) {
      TextArea({ text: this.boundText(), placeholder: this.placeholder, controller: this.nativeAreaController })
        .attributeModifier(new ReaderEditableAreaModifier(this.editingTarget, this.nativeInputId(), (editing: boolean): void => this.editChanged(editing)))
        .attributeModifier(new ReaderFormAreaModifier(this.specId, this.effectiveScheme(), this.fieldAccessibilityLabel, this.fontScale()))
        .enabled(this.isEditable).onChange(this.textChangeHandler());
    } else if (this.specId === 'reader-content-search') {
      TextInput({ text: this.boundText(), placeholder: this.placeholder, controller: this.inputController ?? this.nativeInputController })
        .attributeModifier(new ReaderEditableInputModifier(this.editingTarget, this.nativeInputId(), (editing: boolean): void => this.editChanged(editing)))
        .enableKeyboardOnFocus(true).maxLines(1).enterKeyType(EnterKeyType.Search).halfLeading(true)
        .attributeModifier(new ReaderFormFieldModifier(this.specId, this.effectiveScheme(), this.fieldAccessibilityLabel, this.fontScale()))
        .attributeModifier(new ReaderContentSearchNaturalFrame(this.naturalInputHeightVp))
        .responseRegion(readerActionTouchRegion('100%', this.naturalInputHeightVp > 0 ? this.naturalInputHeightVp : 14))
        .enabled(this.isEditable).onChange(this.textChangeHandler())
        .onSubmit(this.submitHandler());
    } else if (this.specId === 'directory-rule-level') {
      TextInput({ text: this.boundText(), controller: this.inputController ?? this.nativeInputController })
        .attributeModifier(new ReaderEditableInputModifier(this.editingTarget, this.nativeInputId(), (editing: boolean): void => this.editChanged(editing))).attributeModifier(new ReaderFormFieldModifier(this.specId, this.effectiveScheme(), this.fieldAccessibilityLabel, this.fontScale()))
        .enabled(this.isEditable).onChange(this.textChangeHandler())
        .onSubmit(this.submitHandler());
    } else if (resolveReaderFormFieldSpec(this.specId).numberInput) {
      TextInput({ text: this.boundText(), placeholder: this.placeholder, controller: this.inputController ?? this.nativeInputController })
        .attributeModifier(new ReaderEditableInputModifier(this.editingTarget, this.nativeInputId(), (editing: boolean): void => this.editChanged(editing))).type(InputType.Number)
        .attributeModifier(new ReaderFormFieldModifier(this.specId, this.effectiveScheme(), this.fieldAccessibilityLabel, this.fontScale()))
        .enabled(this.isEditable).onChange(this.textChangeHandler())
        .onSubmit(this.submitHandler());
    } else if (this.password) {
      TextInput({ text: this.boundText(), placeholder: this.placeholder, controller: this.inputController ?? this.nativeInputController })
        .attributeModifier(new ReaderEditableInputModifier(this.editingTarget, this.nativeInputId(), (editing: boolean): void => this.editChanged(editing))).type(InputType.Password)
        .attributeModifier(new ReaderFormFieldModifier(this.specId, this.effectiveScheme(), this.fieldAccessibilityLabel, this.fontScale()))
        .enabled(this.isEditable).onChange(this.textChangeHandler())
        .onSubmit(this.submitHandler());
    } else {
      TextInput({ text: this.boundText(), placeholder: this.placeholder, controller: this.inputController ?? this.nativeInputController })
        .attributeModifier(new ReaderEditableInputModifier(this.editingTarget, this.nativeInputId(), (editing: boolean): void => this.editChanged(editing)))
        .attributeModifier(new ReaderFormFieldModifier(this.specId, this.effectiveScheme(), this.fieldAccessibilityLabel, this.fontScale()))
        .attributeModifier(new ReaderFormFieldCancelButton(this.clearable, this.isEditable, this.effectiveScheme()))
        .enabled(this.isEditable).onChange(this.textChangeHandler())
        .onSubmit(this.submitHandler());
    }
  }
  private fontScale(): number {
    return readerReadableFontScale(this.systemFontScale);
  }
  private editChanged(editing: boolean): void {
    this.editingTarget.edit(editing);
    if (this.mounted && this.isEditable) this.onEditingChange(editing);
  }
  private submit(): void { if (this.mounted && this.isEditable) this.onSubmit(); }
  private change(value: string): void {
    if (this.mounted && this.isEditable && this.textSync.acceptNativeChange(value)) {
      this.latestText = value;
      this.onTextChange(value);
      this.scheduleSettledExternalSync();
    }
  }
}
