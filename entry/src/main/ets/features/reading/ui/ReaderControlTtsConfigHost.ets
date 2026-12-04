import { READER_SHEET_CLOSE_MS } from '../../../ui/foundation/ProductMotionTiming';
import hilog from '@ohos.hilog';
import inputMethod from '@ohos.inputMethod';
import type { UIContext } from '@ohos.arkui.UIContext';
import { consumeReaderControlKeyboardBack } from '../../../ui/foundation/ReaderKeyboardBack';
import { READER_LAYOUT_DEBUG_BUILD } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
import type { ReaderTtsConfigurationDraft } from '../application/ReaderTtsConfigurationHost';
import type { ReaderTtsVoiceOption } from '../../../common/tts/ReaderTtsPreferencesState';
import {
  readerTtsVoicePickerAuditionCurrent,
  type ReaderTtsVoicePickerAudition,
} from '../application/ReaderTtsConfigAdmission';
import {
  readerTtsConfigChoices,
  readerTtsVoiceId,
  type ReaderTtsConfigChoice,
  type ReaderTtsConfigField,
} from '../presentation/ReaderTtsConfigOptions';
import { ReaderTtsConfigOverlay } from './ReaderTtsConfigOverlay';
import {
  ReaderTtsConfigurationFocusFrame,
  type ReaderTtsConfigurationReturnFocus,
  type ReaderTtsInlineConfigurationGeometry,
} from './ReaderControlTtsModifiers';
import {
  ttsConfigurationMessage,
  ttsConfigurationSelectedId,
} from './ReaderControlTtsFormatting';

export function nativeTtsConfigurationRect(context: UIContext, id: string): ReaderRectVp | undefined {
  try {
    const node = context.getFrameNodeById(id);
    if (node === null) return undefined;
    const position = node.getPositionToWindowWithTransform();
    const size = context.getComponentUtils().getRectangleById(id).size;
    const width = context.px2vp(size.width), height = context.px2vp(size.height);
    if ([position.x, position.y, width, height].every(Number.isFinite) && width > 0 && height > 0) {
      return new ReaderRectVp(position.x, position.y, width, height);
    }
  } catch (_) {
    // The overlay remains bounded by the inline host if a native actor is retiring.
  }
  return undefined;
}

export function captureTtsInlineConfigurationGeometry(
  context: UIContext,
  hostActorId: string,
  configFocusId: string,
  field: ReaderTtsConfigField,
): ReaderTtsInlineConfigurationGeometry {
  const host = nativeTtsConfigurationRect(context, hostActorId);
  return {
    host: host,
    anchor: host === undefined ? undefined : nativeTtsConfigurationRect(context, `${configFocusId}:${field}`),
  };
}

export function scheduleTtsConfigurationFocus(
  context: UIContext,
  configFocusId: string,
  isReady: () => boolean,
  resolveTarget: () => ReaderTtsConfigField | 'manage' | 'close' | undefined,
): void {
  if (!isReady()) return;
  context.postFrameCallback(new ReaderTtsConfigurationFocusFrame((): void => {
    const target = resolveTarget();
    if (target === undefined) return;
    try {
      context.getFocusController().requestFocus(`${configFocusId}:${target}`);
    } catch (_) {
      // The native focus context may already be retiring with the reader.
    }
  }));
}

export function consumeTtsManagerKeyboardBack(
  action: DismissContentCoverAction,
  isCurrent: () => boolean,
): boolean {
  return action.reason === DismissReason.PRESS_BACK &&
    consumeReaderControlKeyboardBack(ReaderWindowCoordinator.metrics(), {
      hideTextInput: (): Promise<void> => inputMethod.getController().hideTextInput(),
      onFailure: (): void => {
        if (isCurrent()) hilog.warn(0x5244, 'Reader', 'TTS manager keyboard dismissal failed');
      },
    });
}

export async function previewTtsConfigurationVoice(
  id: string,
  identity: string,
  mounted: boolean,
  pickerIdentity: string,
  voicePicker: boolean,
  editorInputCurrent: boolean,
  voiceOptions: ReaderTtsVoiceOption[],
  onVoiceAudition: (language: string, person: number) => Promise<void>,
): Promise<void> {
  const admission: ReaderTtsVoicePickerAudition = {
    mounted: mounted,
    pickerIdentity: pickerIdentity,
    callbackIdentity: identity,
    voicePicker: voicePicker,
    editorInputCurrent: editorInputCurrent,
  };
  const current = readerTtsVoicePickerAuditionCurrent(admission);
  const observing = READER_LAYOUT_DEBUG_BUILD && AppStorage.get<boolean>('readerLayoutInvariantAutomation') === true;
  if (observing) {
    hilog.info(0x5244, 'Reader', 'READER_VM_TTS_AUDITION_INPUT picker-owner mounted=%{public}d voice=%{public}d identity=%{public}d editor=%{public}d current=%{public}d',
      Number(admission.mounted), Number(admission.voicePicker),
      Number(admission.pickerIdentity.length > 0 && admission.pickerIdentity === admission.callbackIdentity),
      Number(admission.editorInputCurrent), Number(current));
  }
  if (!current) return;
  const voice = voiceOptions.find((item: ReaderTtsVoiceOption): boolean => readerTtsVoiceId(item) === id);
  if (observing) {
    hilog.info(0x5244, 'Reader', 'READER_VM_TTS_AUDITION_INPUT picker-voice-found=%{public}d', Number(voice !== undefined));
  }
  if (voice === undefined) throw new Error('当前音色已不可用，请重新选择');
  await onVoiceAudition(voice.language, voice.person);
}

export async function commitTtsConfiguration(
  id: string,
  identity: string,
  fullInput: boolean,
  overlayVisible: boolean,
  configIdentity: string,
  configField: ReaderTtsConfigField | 'manage' | '',
  choices: ReaderTtsConfigChoice[],
  engine: string,
  failurePolicy: 'skip' | 'stop',
  person: number,
  voiceOptions: ReaderTtsVoiceOption[],
  onEngineChange: (engine: string) => Promise<void>,
  onAllowMixingChange: (enabled: boolean) => void,
  onFailurePolicyChange: (policy: 'skip' | 'stop') => void,
  onVoiceChange: (language: string, person: number) => void,
): Promise<void> {
  if (!fullInput || !overlayVisible || identity !== configIdentity || configField === '' ||
    !choices.some((choice: ReaderTtsConfigChoice): boolean => choice.id === id)) return;
  if (configField === 'engine' || configField === 'manage') {
    if (id !== engine) await onEngineChange(id);
  } else if (configField === 'session') {
    onAllowMixingChange(id === 'mix');
  } else if (configField === 'failure') {
    if (id !== failurePolicy) onFailurePolicyChange(id === 'skip' ? 'skip' : 'stop');
  } else {
    const voice = configField === 'voice' ?
      voiceOptions.find((item: ReaderTtsVoiceOption): boolean => readerTtsVoiceId(item) === id) :
      voiceOptions.find((item: ReaderTtsVoiceOption): boolean => item.language === id && item.person === person) ??
      voiceOptions.find((item: ReaderTtsVoiceOption): boolean => item.language === id);
    if (voice !== undefined) onVoiceChange(voice.language, voice.person);
  }
}

export function buildTtsManagerCoverOptions(
  onCoverAppear: () => void,
  onCoverDisappear: () => void,
  onCheckWillDismiss: (action: DismissContentCoverAction) => void,
): ContentCoverOptions {
  return {
    modalTransition: ModalTransition.NONE,
    backgroundColor: Color.Transparent,
    enableSafeArea: false,
    onAppear: (): void => onCoverAppear(),
    onDisappear: (): void => onCoverDisappear(),
    onWillDismiss: (action: DismissContentCoverAction): void => onCheckWillDismiss(action),
  };
}

export function buildTtsIslandCoverOptions(
  onCheckWillDismiss: (action: DismissContentCoverAction) => void,
  onCoverDisappear: () => void,
): ContentCoverOptions {
  return {
    modalTransition: ModalTransition.NONE,
    backgroundColor: Color.Transparent,
    enableSafeArea: false,
    onWillDismiss: (action: DismissContentCoverAction): void => onCheckWillDismiss(action),
    onDisappear: (): void => onCoverDisappear(),
  };
}

export interface ReaderTtsConfigControllerHost {
  configFocusId: string;
  getUIContext: () => UIContext;
  getSourceOnly: () => 'none' | 'quick' | 'full';
  isFixedIsland: () => boolean;
  isFullInput: () => boolean;
  isCurrentInputEnabled: () => boolean;
  isEditorInputCurrent: () => boolean | undefined;
  isOnlineServicePage: () => boolean;
  getHostActorId: () => string;
  getEngine: () => string;
  getHttpEngines: () => ReaderHttpTtsConfig[];
  getVoiceOptions: () => ReaderTtsVoiceOption[];
  getLanguage: () => string;
  getPerson: () => number;
  getAllowMixing: () => boolean;
  getFailurePolicy: () => 'skip' | 'stop';
  getConfigField: () => ReaderTtsConfigField | 'manage' | '';
  setConfigField: (value: ReaderTtsConfigField | 'manage' | '') => void;
  getConfigIdentity: () => string;
  setConfigIdentity: (value: string) => void;
  getConfigOverlayVisible: () => boolean;
  setConfigOverlayVisible: (value: boolean) => void;
  setInlineGeometry: (value: ReaderTtsInlineConfigurationGeometry | undefined) => void;
  getManagerBusy: () => boolean;
  setManagerBusy: (busy: boolean) => void;
  onTemporaryLayerChange: (active: boolean) => void;
  onAuditionStop: () => void;
  onVoiceAudition: (language: string, person: number) => Promise<void>;
  onEngineChange: (engine: string) => Promise<void>;
  onAllowMixingChange: (enabled: boolean) => void;
  onFailurePolicyChange: (policy: 'skip' | 'stop') => void;
  onVoiceChange: (language: string, person: number) => void;
}

export class ReaderTtsConfigController {
  private readonly host: ReaderTtsConfigControllerHost;
  private closeTimer: number | undefined = undefined;
  private generation: number = 0;
  private mounted: boolean = false;
  private managerFocusOrigin: ReaderTtsConfigField | 'manage' = 'manage';
  private islandReturnFocus: ReaderTtsConfigurationReturnFocus | undefined = undefined;

  constructor(host: ReaderTtsConfigControllerHost) {
    this.host = host;
  }

  get configGeneration(): number { return this.generation; }
  get isMounted(): boolean { return this.mounted; }
  setMounted(mounted: boolean): void { this.mounted = mounted; }

  clearCloseTimer(): void {
    if (this.closeTimer !== undefined) {
      clearTimeout(this.closeTimer);
      this.closeTimer = undefined;
    }
  }

  dispose(): void {
    this.mounted = false;
    this.clearCloseTimer();
    if (this.host.getSourceOnly() === 'none') this.dismiss(false, true);
  }

  requestDismiss(): void {
    if (this.host.getConfigField() === 'manage' && this.host.getManagerBusy()) return;
    this.dismiss(true);
  }

  dismiss(returnFocus: boolean = false, immediate: boolean = false): void {
    const origin = this.host.getConfigField();
    if (this.host.getSourceOnly() !== 'none' || origin === '') return;
    const identity = this.host.getConfigIdentity();
    const generation = this.generation;
    const fixedIsland = this.host.isFixedIsland();
    const animatedModal = !immediate && this.mounted && (fixedIsland || origin === 'manage');
    if (animatedModal) {
      if (!this.host.getConfigOverlayVisible()) return;
      if (returnFocus && fixedIsland && this.mounted) {
        this.islandReturnFocus = { identity: identity, generation: generation,
          origin: origin === 'manage' ? this.managerFocusOrigin : origin };
      }
      if (origin === 'voice') this.host.onAuditionStop();
      this.host.setConfigOverlayVisible(false);
      this.clearCloseTimer();
      this.closeTimer = setTimeout((): void => { this.finishDismiss(identity); }, READER_SHEET_CLOSE_MS + 160);
      return;
    }
    this.clearCloseTimer();
    if (returnFocus && fixedIsland && this.mounted) {
      this.islandReturnFocus = { identity: identity, generation: generation,
        origin: origin === 'manage' ? this.managerFocusOrigin : origin };
    }
    this.generation += 1;
    this.host.setConfigOverlayVisible(false);
    this.host.setConfigField('');
    this.host.setConfigIdentity('');
    this.host.setInlineGeometry(undefined);
    this.host.setManagerBusy(false);
    if (origin === 'voice') this.host.onAuditionStop();
    this.host.onTemporaryLayerChange(false);
    if (returnFocus && !fixedIsland && origin !== 'manage') this.scheduleFocus(identity, generation, origin);
  }

  finishDismiss(identity: string): void {
    this.clearCloseTimer();
    const origin = this.host.getConfigField();
    if (this.host.getSourceOnly() !== 'none' || origin === '' ||
      this.host.getConfigOverlayVisible() || identity.length === 0 || identity !== this.host.getConfigIdentity()) return;
    const generation = this.generation;
    this.generation += 1;
    this.host.setConfigField('');
    this.host.setConfigIdentity('');
    this.host.setInlineGeometry(undefined);
    this.host.setManagerBusy(false);
    this.host.onTemporaryLayerChange(false);
    if (!this.host.isFixedIsland() && origin !== 'manage') this.scheduleFocus(identity, generation, origin);
  }

  open(field: ReaderTtsConfigField | 'manage'): void {
    if (!this.host.isFullInput() || this.host.getConfigField() === 'manage') return;
    if (this.host.getConfigField() !== '' && !this.host.getConfigOverlayVisible()) return;
    this.clearCloseTimer();
    this.islandReturnFocus = undefined;
    const current = this.host.getConfigField();
    if (field === 'manage') this.managerFocusOrigin = current === '' ? 'manage' : current;
    if (current === 'voice') this.host.onAuditionStop();
    if (!this.host.isFixedIsland() && field !== 'manage') this.captureInlineGeometry(field);
    this.host.setConfigField(field);
    this.host.setConfigIdentity(`${field}:${++this.generation}`);
    this.host.setConfigOverlayVisible(true);
    this.host.onTemporaryLayerChange(true);
  }

  captureInlineGeometry(field: ReaderTtsConfigField): void {
    this.host.setInlineGeometry(captureTtsInlineConfigurationGeometry(
      this.host.getUIContext(), this.host.getHostActorId(), this.host.configFocusId, field));
  }

  choices(): ReaderTtsConfigChoice[] {
    const field = this.host.getConfigField();
    const online = this.host.isOnlineServicePage();
    return readerTtsConfigChoices(field === '' || field === 'manage' ? 'engine' : field,
      online ? 'http-tts:configuration' : this.host.getEngine(), this.host.getHttpEngines(), this.host.getVoiceOptions());
  }

  selectedId(): string {
    return ttsConfigurationSelectedId(this.host.getConfigField(), this.host.getEngine(),
      this.host.getLanguage(), this.host.getPerson(), this.host.getAllowMixing(), this.host.getFailurePolicy());
  }

  message(): string {
    return ttsConfigurationMessage(this.host.getConfigField(), this.host.isOnlineServicePage(), this.host.getVoiceOptions().length);
  }

  managerCurrent(identity: string): boolean {
    return this.host.getConfigField() === 'manage' && identity === this.host.getConfigIdentity();
  }

  managerInputEnabled(identity: string): boolean {
    return this.managerCurrent(identity) && (this.host.isEditorInputCurrent() ?? this.host.isCurrentInputEnabled());
  }

  scheduleFocus(identity: string, generation: number, origin?: ReaderTtsConfigField | 'manage'): void {
    scheduleTtsConfigurationFocus(
      this.host.getUIContext(), this.host.configFocusId,
      (): boolean => this.mounted && identity.length > 0,
      (): ReaderTtsConfigField | 'manage' | 'close' | undefined => {
        if (!this.mounted || !this.host.isFullInput()) return undefined;
        if (origin === undefined) {
          if (this.host.getConfigIdentity() !== identity || this.generation !== generation ||
            this.host.getConfigField() === '' || this.host.getManagerBusy()) return undefined;
          return 'close';
        }
        if (this.host.getConfigField() !== '' || this.generation !== generation + 1) return undefined;
        let target: ReaderTtsConfigField | 'manage' = origin;
        if (this.host.isOnlineServicePage() && (origin === 'engine' || origin === 'language')) target = 'manage';
        if (!this.host.isOnlineServicePage() && origin === 'manage') target = 'engine';
        return target;
      },
    );
  }

  managerCoverOptions(identity: string): ContentCoverOptions {
    const generation = this.generation, origin = this.managerFocusOrigin;
    return buildTtsManagerCoverOptions(
      (): void => this.scheduleFocus(identity, generation),
      (): void => {
        if (this.managerCurrent(identity)) this.dismiss(false, true);
        this.scheduleFocus(identity, generation, origin);
      },
      (action: DismissContentCoverAction): void => {
        if (!this.managerCurrent(identity)) return;
        if (consumeTtsManagerKeyboardBack(action, (): boolean => this.managerCurrent(identity)) ||
          this.host.getManagerBusy()) return;
        if (this.managerCurrent(identity)) this.dismiss(this.host.isFixedIsland());
      },
    );
  }

  islandCoverOptions(): ContentCoverOptions {
    return buildTtsIslandCoverOptions(
      (action: DismissContentCoverAction): void => {
        if (!this.mounted || this.host.getConfigField() === '') return;
        if (this.host.getConfigField() === 'manage' &&
          (consumeTtsManagerKeyboardBack(action, (): boolean => this.managerCurrent(this.host.getConfigIdentity())) ||
            this.host.getManagerBusy())) return;
        this.dismiss(true);
      },
      (): void => {
        if (this.host.getConfigField() !== '') this.dismiss(false, true);
        const focus = this.islandReturnFocus;
        this.islandReturnFocus = undefined;
        if (focus !== undefined) this.scheduleFocus(focus.identity, focus.generation, focus.origin);
      },
    );
  }

  previewVoice(id: string, identity: string): Promise<void> {
    return previewTtsConfigurationVoice(id, identity, this.mounted, this.host.getConfigIdentity(),
      this.host.getConfigField() === 'voice', this.host.isEditorInputCurrent() ?? this.host.isFullInput(),
      this.host.getVoiceOptions(), this.host.onVoiceAudition);
  }

  commit(id: string, identity: string): Promise<void> {
    return commitTtsConfiguration(id, identity, this.host.isFullInput(), this.host.getConfigOverlayVisible(),
      this.host.getConfigIdentity(), this.host.getConfigField(), this.choices(), this.host.getEngine(),
      this.host.getFailurePolicy(), this.host.getPerson(), this.host.getVoiceOptions(),
      this.host.onEngineChange, this.host.onAllowMixingChange, this.host.onFailurePolicyChange, this.host.onVoiceChange);
  }
}

@Component
export struct ReaderControlTtsManagerOverlay {
  @Prop overlayVisible: boolean = false;
  @Prop engines: ReaderHttpTtsConfig[] = [];
  @Prop engine: string = '';
  @Prop selectionId: string = '';
  @Prop configFocusId: string = '';
  @Prop recoveryView: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  @Prop listLoading: boolean = false;
  @Prop listLoadFailed: boolean = false;
  @Prop fixedIsland: boolean = false;
  inputCurrent: () => boolean = (): boolean => false;
  onChoose: (id: string, selectedIdentity: string) => Promise<void> =
    (_id: string, _selectedIdentity: string): Promise<void> => Promise.resolve();
  onPut: (config: ReaderTtsConfigurationDraft) => Promise<void> =
    (_config: ReaderTtsConfigurationDraft): Promise<void> => Promise.resolve();
  onDelete: (id: number) => Promise<void> = (_id: number): Promise<void> => Promise.resolve();
  onBusyChange: (busy: boolean) => void = (_busy: boolean): void => {};
  onClose: (selectedIdentity: string) => void = (_selectedIdentity: string): void => {};
  onDismissed: (selectedIdentity: string) => void = (_selectedIdentity: string): void => {};
  onManagerAppear: (identity: string) => void = (_identity: string): void => {};

  build() {
    ReaderTtsConfigOverlay({
      title: '第三方 TTS 配置',
      manager: true,
      windowModal: true,
      overlayVisible: this.overlayVisible,
      engines: this.engines,
      engine: this.engine,
      selectionId: this.selectionId,
      closeFocusId: `${this.configFocusId}:close`,
      recoveryView: this.recoveryView,
      listLoading: this.listLoading,
      listLoadFailed: this.listLoadFailed,
      inputCurrent: (): boolean => this.inputCurrent(),
      onChoose: (id: string, selectedIdentity: string): Promise<void> => this.onChoose(id, selectedIdentity),
      onPut: (config: ReaderTtsConfigurationDraft): Promise<void> => this.onPut(config),
      onDelete: (id: number): Promise<void> => this.onDelete(id),
      onBusyChange: (busy: boolean): void => this.onBusyChange(busy),
      onClose: (selectedIdentity: string): void => this.onClose(selectedIdentity),
      onDismissed: (selectedIdentity: string): void => this.onDismissed(selectedIdentity),
    }).onAppear((): void => this.onManagerAppear(this.selectionId));
  }
}

@Component
export struct ReaderControlTtsInlineOverlay {
  @Prop title: string = '';
  @Prop choices: ReaderTtsConfigChoice[] = [];
  @Prop selectedId: string = '';
  @Prop message: string = '';
  @Prop windowModal: boolean = false;
  @Prop overlayVisible: boolean = false;
  @Prop showManage: boolean = false;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop inlineHost: ReaderRectVp | undefined = undefined;
  @Prop inlineAnchor: ReaderRectVp | undefined = undefined;
  @Prop voicePicker: boolean = false;
  @Prop engines: ReaderHttpTtsConfig[] = [];
  @Prop engine: string = 'system';
  @Prop selectionId: string = '';
  @Prop configFocusId: string = '';
  @Prop recoveryView: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  @Prop listLoading: boolean = false;
  @Prop listLoadFailed: boolean = false;
  onChoose: (id: string, identity: string) => Promise<void> =
    (_id: string, _identity: string): Promise<void> => Promise.resolve();
  onPreview: (id: string, identity: string) => Promise<void> =
    (_id: string, _identity: string): Promise<void> => Promise.resolve();
  onPreviewStop: (identity: string) => void = (_identity: string): void => {};
  onPut: (config: ReaderTtsConfigurationDraft) => Promise<void> =
    (_config: ReaderTtsConfigurationDraft): Promise<void> => Promise.resolve();
  onDelete: (id: number) => Promise<void> = (_id: number): Promise<void> => Promise.resolve();
  onManage: (identity: string) => void = (_identity: string): void => {};
  onClose: (identity: string) => void = (_identity: string): void => {};
  onDismissed: (identity: string) => void = (_identity: string): void => {};
  onOverlayAppear: (opening: string) => void = (_opening: string): void => {};

  build() {
    ForEach([this.selectionId], (opening: string): void => {
      ReaderTtsConfigOverlay({
        title: this.title,
        choices: this.choices,
        selectedId: this.selectedId,
        message: this.message,
        manager: false,
        windowModal: this.windowModal,
        overlayVisible: this.overlayVisible,
        showManage: this.showManage,
        availableWidth: this.availableWidth,
        availableHeight: this.availableHeight,
        inlineHost: this.inlineHost,
        inlineAnchor: this.inlineAnchor,
        voicePicker: this.voicePicker,
        engines: this.engines,
        engine: this.engine,
        selectionId: opening,
        closeFocusId: `${this.configFocusId}:close`,
        recoveryView: this.recoveryView,
        listLoading: this.listLoading,
        listLoadFailed: this.listLoadFailed,
        onChoose: (id: string, identity: string): Promise<void> => this.onChoose(id, identity),
        onPreview: (id: string, identity: string): Promise<void> => this.onPreview(id, identity),
        onPreviewStop: (identity: string): void => this.onPreviewStop(identity),
        onPut: this.onPut,
        onDelete: this.onDelete,
        onManage: (identity: string): void => this.onManage(identity),
        onClose: (identity: string): void => this.onClose(identity),
        onDismissed: (identity: string): void => this.onDismissed(identity),
      }).onAppear((): void => this.onOverlayAppear(opening));
    }, (opening: string): string => opening);
  }
}
