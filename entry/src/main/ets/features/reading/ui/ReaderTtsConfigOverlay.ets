import { readerOnlineTtsProfile, type ReaderTtsAudioFormat } from '@reader/foundation-contracts';
import type { ReaderTtsConfigurationDraft } from '../application/ReaderTtsConfigurationHost';
import type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
import type { ReaderTtsVoiceOption } from '../../../common/tts/ReaderTtsPreferencesState';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';

export type ReaderTtsPanelField = '' | 'voice' | 'engine' | 'language' | 'session' | 'failure' | 'manage';

function readerTtsVoiceId(voice: ReaderTtsVoiceOption): string {
  return `voice:${voice.language}:${voice.person}`;
}

function readerTtsLanguageLabel(language: string): string {
  const normalized = language.replace(/_/g, '-').toLowerCase();
  if (normalized === 'zh-cn') return '普通话';
  if (normalized === 'zh-hk') return '粤语';
  if (normalized === 'zh-tw') return '中文（台湾）';
  if (normalized === 'en-us') return '英语（美国）';
  if (normalized === 'en-gb') return '英语（英国）';
  return language;
}

@Component
export struct ReaderTtsConfigOverlay {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop @Watch('retireField') field: ReaderTtsPanelField = 'engine';
  @Prop focusPrefix: string = '';
  @Prop voices: ReaderTtsVoiceOption[] = [];
  @Prop engines: ReaderHttpTtsConfig[] = [];
  @Prop selectedEngine: string = 'system';
  @Prop language: string = 'zh-CN';
  @Prop person: number = 0;
  @Prop allowMixing: boolean = false;
  @Prop failurePolicy: 'skip' | 'stop' = 'stop';
  @Prop loading: boolean = false;
  @Prop loadFailed: boolean = false;
  @Prop recovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  isCurrent: () => boolean = (): boolean => true;
  onClose: () => void = (): void => {};
  onOpenManager: () => void = (): void => {};
  onVoice: (language: string, person: number) => void = (_language: string, _person: number): void => {};
  onAudition: (language: string, person: number) => Promise<void> = async (_language: string, _person: number): Promise<void> => {};
  onAuditionStop: () => void = (): void => {};
  onMixing: (enabled: boolean) => void = (_value: boolean): void => {};
  onFailurePolicy: (value: 'skip' | 'stop') => void = (_value: 'skip' | 'stop'): void => {};
  onEngine: (id: string) => Promise<void> = async (_id: string): Promise<void> => {};
  onPut: (draft: ReaderTtsConfigurationDraft) => Promise<void> = async (_draft: ReaderTtsConfigurationDraft): Promise<void> => {};
  onDelete: (id: number) => Promise<void> = async (_id: number): Promise<void> => {};
  onBusyChange: (busy: boolean) => void = (_value: boolean): void => {};
  @State private busy = false;
  @State private message = '';
  @State private preview = '';
  @State private draftId = -1;
  @State private name = '';
  @State private url = '';
  @State private apiKey = '';
  @State private voice = '';
  @State private format: ReaderTtsAudioFormat = 'mp3';
  @State private clearKey = false;
  private operation = 0;
  private previewIntent = 0;
  private mounted = false;

  aboutToAppear(): void { this.mounted = true; this.focusClose(); }

  aboutToDisappear(): void {
    this.mounted = false;
    this.retireField();
  }

  private retireField(): void {
    ++this.operation;
    ++this.previewIntent;
    this.onAuditionStop();
    this.preview = '';
    this.busy = false;
    this.onBusyChange(false);
    this.clearDraft();
    this.focusClose();
  }

  private focusClose(): void {
    if (!this.mounted) return;
    const field = this.field;
    this.getUIContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
      if (this.mounted && this.field === field) this.getUIContext().getFocusController().requestFocus(this.focusPrefix + ':close');
    }));
  }

  private accepts(): boolean { return this.mounted && this.isCurrent() && !this.busy; }

  private title(): string {
    switch (this.field) {
      case 'engine': return '语音引擎';
      case 'language': return '朗读语言';
      case 'voice': return '音色选项';
      case 'session': return '音频会话';
      case 'failure': return '不可用处理';
      default: return '管理在线 TTS';
    }
  }

  private surfaceId(): string {
    return this.field === 'manage' ? 'reader-control-tts-manager-overlay' : 'reader-control-tts-overlay';
  }

  private languages(): string[] {
    const seen = new Set<string>();
    this.voices.forEach((voice: ReaderTtsVoiceOption): void => { seen.add(voice.language); });
    return Array.from(seen);
  }

  private chooseLanguage(language: string): void {
    const preferred = this.voices.find((voice: ReaderTtsVoiceOption): boolean => voice.language === language && voice.person === this.person) ??
      this.voices.find((voice: ReaderTtsVoiceOption): boolean => voice.language === language);
    if (preferred !== undefined) this.applyVoice(preferred);
  }

  private applyVoice(voice: ReaderTtsVoiceOption): void {
    this.onAuditionStop();
    this.onVoice(voice.language, voice.person);
    this.onClose();
  }

  private audition(voice: ReaderTtsVoiceOption): void {
    if (!this.accepts()) return;
    const generation = ++this.previewIntent;
    const key = readerTtsVoiceId(voice);
    this.onAuditionStop();
    if (this.preview === key) { this.preview = ''; return; }
    this.preview = key;
    this.message = '';
    void this.onAudition(voice.language, voice.person).catch((error: Error): void => {
      if (this.mounted && generation === this.previewIntent) this.message = error.message;
    }).finally((): void => {
      if (this.mounted && generation === this.previewIntent) this.preview = '';
    });
  }

  private run(action: () => Promise<void>, completed?: () => void): void {
    if (!this.accepts()) return;
    const operation = ++this.operation;
    this.message = '';
    this.busy = true;
    this.onBusyChange(true);
    void action().then((): void => {
      if (this.mounted && operation === this.operation && this.isCurrent()) completed?.();
    }).catch((error: Error): void => {
      if (this.mounted && operation === this.operation) this.message = error.message;
    }).finally((): void => {
      if (this.mounted && operation === this.operation) {
        this.busy = false;
        this.onBusyChange(false);
      }
    });
  }

  private clearDraft(): void {
    this.draftId = -1;
    this.name = '';
    this.url = '';
    this.apiKey = '';
    this.voice = '';
    this.format = 'mp3';
    this.clearKey = false;
    this.message = '';
  }

  private edit(engine: ReaderHttpTtsConfig): void {
    this.clearDraft();
    this.draftId = engine.id;
    this.name = engine.name;
    this.url = engine.url;
    try {
      const profile = readerOnlineTtsProfile(engine.readerProfile);
      this.voice = profile.voice;
      this.format = profile.format;
    } catch (error) {
      // Only show the structured error. A stored profile may contain credential references.
      this.message = error instanceof Error ? error.message : '在线 TTS 配置格式无效';
    }
  }

  private canSave(): boolean { return this.name.trim().length > 0 && this.url.trim().length > 0; }

  private save(): void {
    if (!this.accepts() || !this.canSave()) return;
    const now = Date.now();
    if (this.draftId < 0) this.draftId = now;
    const draft: ReaderTtsConfigurationDraft = { id: this.draftId, name: this.name.trim(), url: this.url.trim(),
      apiKey: this.apiKey, voice: this.voice.trim(), format: this.format, clearApiKey: this.clearKey, lastUpdateTime: now };
    this.run((): Promise<void> => this.onPut(draft), (): void => { this.clearDraft(); this.onClose(); });
  }

  @Builder
  private choice(label: string, selected: boolean, choose: () => void) {
    Button(label).width('100%').height(44).accessibilitySelected(selected).enabled(!this.busy)
      .fontColor(readerAppColor(selected ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.scheme))
      .backgroundColor(readerAppColor(selected ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_SURFACE', this.scheme))
      .onClick((): void => { if (this.accepts()) choose(); });
  }

  @Builder
  private choices() {
    if (this.field === 'engine') {
      this.choice('系统 TTS', this.selectedEngine === 'system', (): void =>
        this.run((): Promise<void> => this.onEngine('system'), this.onClose));
      ForEach(this.engines, (engine: ReaderHttpTtsConfig): void => {
        this.choice(engine.name, this.selectedEngine === 'http-tts:' + String(engine.id), (): void =>
          this.run((): Promise<void> => this.onEngine('http-tts:' + String(engine.id)), this.onClose));
      }, (engine: ReaderHttpTtsConfig): string => String(engine.id));
      this.choice('管理在线 TTS', false, this.onOpenManager);
    } else if (this.field === 'language') {
      ForEach(this.languages(), (language: string): void => {
        this.choice(readerTtsLanguageLabel(language), this.language === language, (): void => this.chooseLanguage(language));
      }, (language: string): string => language);
    } else if (this.field === 'voice') {
      ForEach(this.voices, (voice: ReaderTtsVoiceOption): void => {
        Row({ space: 8 }) {
          Button(voice.label).height(44).layoutWeight(1)
            .accessibilitySelected(this.language === voice.language && this.person === voice.person)
            .onClick((): void => { if (this.accepts()) this.applyVoice(voice); });
          Button(this.preview === readerTtsVoiceId(voice) ? '停止试听' : '试听').height(44)
            .onClick((): void => this.audition(voice));
        }.width('100%');
      }, (voice: ReaderTtsVoiceOption): string => readerTtsVoiceId(voice));
    } else if (this.field === 'session') {
      this.choice('语音播放', !this.allowMixing, (): void => { this.onMixing(false); this.onClose(); });
      this.choice('混音播放', this.allowMixing, (): void => { this.onMixing(true); this.onClose(); });
    } else if (this.field === 'failure') {
      this.choice('停止并提示', this.failurePolicy === 'stop', (): void => { this.onFailurePolicy('stop'); this.onClose(); });
      this.choice('跳过不可用内容', this.failurePolicy === 'skip', (): void => { this.onFailurePolicy('skip'); this.onClose(); });
    }
    if ((this.field === 'voice' || this.field === 'language') && this.voices.length === 0) {
      ReaderPageState({ variant: 'inline', message: '当前没有可用的系统音色', padded: false });
    }
  }

  @Builder
  private manager() {
    ForEach(this.engines, (engine: ReaderHttpTtsConfig): void => {
      Row({ space: 4 }) {
        Text(engine.name).layoutWeight(1).fontColor(readerAppColor('TOK_INK', this.scheme))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        Button('编辑').enabled(!this.busy).onClick((): void => { if (this.accepts()) this.edit(engine); });
        Button('删除').enabled(!this.busy).onClick((): void =>
          this.run((): Promise<void> => this.onDelete(engine.id), (): void => {
            if (this.draftId === engine.id) this.clearDraft();
          }));
      }.width('100%');
    }, (engine: ReaderHttpTtsConfig): string => String(engine.id));
    Column({ space: 8 }) {
      TextInput({ text: this.name, placeholder: '服务名称' }).enabled(!this.busy)
        .onChange((value: string): void => { if (this.accepts()) this.name = value; });
      TextInput({ text: this.url, placeholder: 'HTTPS 请求地址' }).enabled(!this.busy)
        .onChange((value: string): void => { if (this.accepts()) this.url = value; });
      TextInput({ text: this.voice, placeholder: '服务音色' }).enabled(!this.busy)
        .onChange((value: string): void => { if (this.accepts()) this.voice = value; });
      TextInput({ text: this.apiKey, placeholder: 'API 密钥（可选）' }).type(InputType.Password).enabled(!this.busy)
        .onChange((value: string): void => { if (this.accepts()) { this.apiKey = value; this.clearKey = false; } });
      Row({ space: 4 }) {
        Button('MP3').layoutWeight(1).accessibilitySelected(this.format === 'mp3')
          .onClick((): void => { if (this.accepts()) this.format = 'mp3'; });
        Button('WAV').layoutWeight(1).accessibilitySelected(this.format === 'wav')
          .onClick((): void => { if (this.accepts()) this.format = 'wav'; });
      }.width('100%');
      if (this.draftId >= 0 && this.apiKey.length === 0) {
        this.choice('清除已保存的 API 密钥', this.clearKey, (): void => { this.clearKey = !this.clearKey; });
      }
      Row({ space: 8 }) {
        if (this.draftId >= 0) Button('新增').onClick((): void => { if (this.accepts()) this.clearDraft(); });
        Button('保存').enabled(this.canSave() && !this.busy).onClick((): void => this.save());
      }.width('100%').justifyContent(FlexAlign.End);
    }.id('reader-tts-manager-form').width('100%');
  }

  @Builder
  private card(width: number) {
    Column({ space: 10 }) {
      Row({ space: 8 }) {
        Text(this.title()).fontSize(18).fontWeight(FontWeight.Medium).layoutWeight(1)
          .fontColor(readerAppColor('TOK_INK', this.scheme));
        Button('关闭').id(this.focusPrefix + ':close').enabled(!this.busy)
          .onClick((): void => { if (this.accepts()) this.onClose(); });
      }.width('100%');
      if (this.recovery.visible) ReaderRecoveryNotice({ view: this.recovery, tag: '朗读配置', actionLabel: '' });
      else if (this.message.length > 0 || this.loading || this.loadFailed) {
        ReaderPageState({ variant: 'inline', padded: false, loading: this.loading,
          message: this.message || (this.loadFailed ? '无法读取在线 TTS 配置' : '') });
      }
      if (this.field === 'manage') this.manager();
      else this.choices();
    }.id(this.surfaceId()).width(Math.max(1, Math.min(width - 24, 460))).padding(14).borderRadius(16)
      .backgroundColor(readerAppColor('TOK_PAPER', this.scheme)).hitTestBehavior(HitTestMode.Default);
  }

  build() {
    ReaderDialogHost({ scheme: this.scheme, dismissible: !this.busy, overlayChromeToken: this.focusPrefix,
      overlayChromeOwner: 'tts-config', transitionSubject: this.surfaceId(),
      onDismiss: (): void => { if (this.accepts()) this.onClose(); },
      content: (width: number, _height: number): void => { this.card(width); },
    });
  }
}
