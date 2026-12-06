import { LengthMetrics } from '@kit.ArkUI';
import { LocalRecoveryGateway as LocalRecoveryClient, type LocalRecoveryOutcome } from '../application/LocalRecoveryGateway';
import { isLocalRecoveryDialogReady, type LocalRecoveryDialogKind } from '../../../common/LocalRecoveryFormat';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { ReaderDialogSurface, DialogActionView } from '../../../ui/surfaces/ReaderDialogSurface';
import type { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';

type Action = LocalRecoveryDialogKind | 'inspect' | 'resume';
type Pending = 'restore' | 'rollback' | 'system';
type Phase = 'loading' | 'ready' | 'failed';

interface ConfirmationText { title: string; action: string; message: string; }
const EXPORT_CONFIRMATION: ConfirmationText = { title: '立即备份', action: '确认备份', message: '' };
const UNLOCK_CONFIRMATION: ConfirmationText = { title: '输入恢复包口令', action: '确认', message: '' };
const APPLY_CONFIRMATION: ConfirmationText = { title: '恢复本地阅读库', action: '确认恢复',
  message: '恢复包将替换当前阅读库。导入的联网书源和自动更新需重新启用。' };
const ROLLBACK_CONFIRMATION: ConfirmationText = { title: '回退未完成的恢复', action: '确认回退',
  message: '将用恢复前的检查点替换当前阅读库。' };

function confirmationText(dialog: LocalRecoveryDialogKind): ConfirmationText {
  switch (dialog) {
    case 'export': return EXPORT_CONFIRMATION;
    case 'unlock': return UNLOCK_CONFIRMATION;
    case 'apply': return APPLY_CONFIRMATION;
    case 'rollback': return ROLLBACK_CONFIRMATION;
  }
}

const MESSAGES: ReadonlyMap<string, string> = new Map<string, string>([
  ['exported', '恢复包已导出。'],
  ['restored', '阅读库已恢复。'],
  ['rolledBack', '已回退到恢复前的阅读库。'],
  ['rejected', '恢复包未通过校验，请核对口令与文件完整性。'],
  ['tooLarge', '备份超过恢复包大小限制。'],
  ['failed', '备份或恢复操作未完成，请重试。'],
]);

interface LocalRecoveryDialogWidth {
  width: number;
}

@Component
struct LocalRecoveryCredentialField {
  @Prop repeated: boolean = false;
  @Prop dialog: LocalRecoveryDialogKind | undefined = undefined;
  @Prop scheme: string = 'day';
  @Prop value: string = '';
  @Prop isEditable: boolean = false;
  editingHost?: ReaderEditingVisibility = undefined;
  onTextChange: (value: string) => void = (_value: string): void => {};

  build() {
    ReaderFormField({
      editingHost: this.editingHost,
      scheme: this.scheme,
      specId: 'sync-credential',
      password: true,
      inputIdentity: this.repeated ? 'reader-recovery-passphrase-confirm' : 'reader-recovery-passphrase',
      text: this.value,
      isEditable: this.isEditable,
      placeholder: this.repeated ? '再次输入恢复包口令' : this.dialog === 'export' ? '口令（选填，留空不加密）' : '恢复包口令',
      fieldAccessibilityLabel: this.repeated ? '再次输入恢复包口令' : '恢复包口令',
      onTextChange: this.onTextChange,
    });
  }
}

@Component
struct LocalRecoveryActionButton {
  @Prop label: string = '';
  @Prop scheme: string = 'day';
  @Prop primary: boolean = false;
  @Prop actionEnabled: boolean = false;
  onAction: () => void = (): void => {};

  build() {
    ReaderButton({
      label: this.label,
      scheme: this.scheme,
      primary: this.primary,
      actionEnabled: this.actionEnabled,
      onAction: this.onAction,
    });
  }
}

@Component
struct LocalRecoveryConfirmationHost {
  @Prop scheme: string = 'day';
  @Prop dialog: LocalRecoveryDialogKind;
  @Prop generation: number = 0;
  @Prop navigationGeneration: number = 0;
  @Prop dialogVisible: boolean = false;
  @Prop password: string = '';
  @Prop repeat: string = '';
  @Prop needsPassword: boolean = false;
  @Prop canConfirm: boolean = false;
  @Prop isEditable: boolean = false;
  editingHost?: ReaderEditingVisibility = undefined;
  isCurrent: (generation: number) => boolean = (_generation: number): boolean => false;
  onPasswordChange: (value: string, generation: number) => void = (_value: string, _generation: number): void => {};
  onRepeatChange: (value: string, generation: number) => void = (_value: string, _generation: number): void => {};
  onDismiss: (approved: boolean, generation: number) => void = (_approved: boolean, _generation: number): void => {};

  @Builder
  private dialogBody() {
    if (this.dialog === 'export' || this.dialog === 'unlock') {
      LocalRecoveryCredentialField({
        repeated: false,
        dialog: this.dialog,
        scheme: this.scheme,
        value: this.password,
        isEditable: this.isEditable,
        editingHost: this.editingHost,
        onTextChange: (value: string): void => this.onPasswordChange(value, this.generation),
      });
    }
    if (this.dialog === 'export' && this.password !== '') {
      LocalRecoveryCredentialField({
        repeated: true,
        dialog: this.dialog,
        scheme: this.scheme,
        value: this.repeat,
        isEditable: this.isEditable,
        editingHost: this.editingHost,
        onTextChange: (value: string): void => this.onRepeatChange(value, this.generation),
      });
    }
    if (confirmationText(this.dialog).message !== '') {
      Text(confirmationText(this.dialog).message).fontColor(readerAppColor('TOK_MESSAGE_MUTED', this.scheme));
    }
  }

  @Builder
  private dialogSurface($$: LocalRecoveryDialogWidth) {
    ReaderDialogSurface({
      specId: 'json-import',
      containerWidthVp: $$.width,
      title: confirmationText(this.dialog).title,
      actions: [
        new DialogActionView('cancel', '取消', 'default', true, true),
        new DialogActionView('confirm', confirmationText(this.dialog).action, 'primary', this.canConfirm),
      ],
      onAction: (action: string): void => this.onDismiss(action === 'confirm', this.generation),
      body: (): void => { this.dialogBody(); },
    });
  }

  build() {
    ReaderDialogHost({
      scheme: this.scheme,
      overlayChromeToken: 'local-recovery:' + String(this.generation),
      overlayChromeOwner: 'local-recovery',
      overlayChromeRouteGeneration: this.navigationGeneration,
      overlayChromeMountId: String(this.generation),
      overlayChromeAccepts: (): boolean => this.isCurrent(this.generation) && this.dialogVisible,
      onDismiss: (): void => this.onDismiss(false, this.generation),
      content: (width: number, _height: number): void => { this.dialogSurface({ width }); },
    });
  }
}

@Component
export struct LocalRecoveryPanel {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerAppForeground') private foreground: boolean = true;
  @StorageProp('readerSystemMigrationState') @Watch('refresh') private migration: string = 'none';
  @Prop @Watch('refresh') navigationGeneration: number = 0;
  @Prop @Watch('refresh') externalRestoreRevision: number = 0;
  @Prop showHeading: boolean = false;
  @Prop externalBusy: boolean = false;
  editingHost?: ReaderEditingVisibility = undefined;
  isInputAllowed: () => boolean = (): boolean => true;
  isOpeningCurrent: () => boolean = (): boolean => true;
  onBusyChange: (busy: boolean) => void = (_busy: boolean): void => {};

  @State private phase: Phase = 'loading';
  @State private pending?: Pending = undefined;
  @State private needsPassword: boolean = false;
  @State private preview: boolean = false;
  @State private dialog?: LocalRecoveryDialogKind = undefined;
  @State private dialogVisible: boolean = false;
  @State private password: string = '';
  @State private repeat: string = '';
  private approved: boolean = false;
  private running: boolean = false;
  private mounted: boolean = false;
  private generation: number = 0;
  private readonly gateway = new LocalRecoveryClient();
  private readonly feedback = new ReaderTransientFeedback();

  aboutToAppear(): void { this.mounted = true; this.refresh(); }
  aboutToDisappear(): void { this.mounted = false; this.refresh(); }

  private refresh(): void {
    if (this.mounted && this.running) return;
    const generation = ++this.generation;
    this.dialogVisible = false;
    this.dialog = undefined;
    this.approved = false;
    this.repeat = '';
    this.clearPreview();
    void this.gateway.discardCandidate();
    this.feedback.reset();
    this.onBusyChange(false);
    if (this.mounted) void this.readPending(generation);
  }

  private current(generation: number): boolean {
    return this.mounted && generation === this.generation && this.isOpeningCurrent();
  }

  private input(generation: number): boolean {
    return this.current(generation) && this.foreground && !this.externalBusy && !this.running && this.isInputAllowed();
  }

  private async readPending(generation: number): Promise<void> {
    this.phase = 'loading';
    try {
      const status = await this.gateway.pendingRecovery();
      if (this.current(generation)) {
        this.pending = status?.action ?? (this.migration === 'interrupted' ? 'system' : undefined);
        this.needsPassword = status?.needsPassphrase === true;
        this.phase = 'ready';
      }
    } catch (_) { if (this.current(generation)) this.phase = 'failed'; }
  }

  private request(action: Action, generation: number): void {
    if (!this.input(generation) || this.phase !== 'ready' || this.dialog !== undefined) return;
    if (action === 'inspect' || action === 'resume') { void this.run(action, generation); return; }
    if (action === 'export' || action === 'unlock') this.password = '';
    this.generation += 1;
    this.dialog = action;
    this.dialogVisible = true;
    this.onBusyChange(true);
  }

  private dismiss(approved: boolean, generation: number): void {
    if (!this.current(generation) || !this.dialogVisible || this.dialog === undefined) return;
    this.approved = approved && this.input(generation) &&
      isLocalRecoveryDialogReady(this.dialog, this.password, this.repeat, this.needsPassword);
    this.dialogVisible = false;
  }

  private dialogClosed(generation: number): void {
    const dialog = this.dialog;
    if (!this.current(generation) || dialog === undefined || this.dialogVisible) return;
    const approved = this.approved;
    this.dialog = undefined;
    this.approved = false;
    this.repeat = '';
    if (approved && this.input(generation)) { void this.run(dialog, generation); return; }
    if (dialog === 'unlock') void this.gateway.discardCandidate();
    if (dialog === 'apply') this.clearPreview();
    this.password = '';
    this.onBusyChange(false);
  }

  private async run(action: Action, opening: number): Promise<void> {
    if (!this.input(opening) || (action === 'apply' && !this.preview) ||
      ((action === 'rollback' || action === 'resume') && this.needsPassword && this.password === '')) return;
    const generation = ++this.generation, navigation = this.navigationGeneration, password = this.password;
    const current = (): boolean => this.current(generation) && this.navigationGeneration === navigation;
    const admit = async (): Promise<void> => {
      if (!current() || !this.foreground || !this.isInputAllowed()) throw new Error('Local recovery opening retired');
    };
    this.password = '';
    this.running = true;
    this.phase = 'loading';
    this.onBusyChange(true);
    this.feedback.reset();
    try {
      const result = await this.perform(action, password, current, admit);
      if (!current()) return;
      this.preview = result.state === 'preview';
      if (this.preview) this.password = password;
      else if (result.state === 'passphraseRequired') {
        this.dialog = 'unlock';
        this.dialogVisible = true;
      } else {
        this.report(result, current);
        if (action === 'apply' || action === 'resume' || action === 'rollback' || result.state === 'interrupted')
          await this.readPending(generation);
      }
    } catch (_) {
      if (current()) {
        this.report({ state: 'failed' }, current);
        await this.readPending(generation);
      }
    } finally {
      this.running = false;
      if (current()) {
        if (this.phase === 'loading') this.phase = 'ready';
        this.onBusyChange(this.dialogVisible);
      } else if (this.mounted) this.refresh();
    }
  }

  private perform(action: Action, password: string, current: () => boolean, admit: () => Promise<void>): Promise<LocalRecoveryOutcome> {
    switch (action) {
      case 'inspect': return this.gateway.inspectLocalFile(current);
      case 'export': return this.gateway.exportPackage(password, current);
      case 'unlock': return this.gateway.unlockCandidatePackage(password, current);
      case 'apply': return this.gateway.applyPackage(password, admit);
      case 'rollback': return this.gateway.rollbackPackage(password, admit);
      case 'resume': return this.gateway.resumePackage(password, admit);
    }
  }

  private clearPreview(): void {
    this.gateway.clearPreview();
    this.preview = false;
    this.password = '';
  }

  private report(result: LocalRecoveryOutcome, current: () => boolean): void {
    let message = MESSAGES.get(result.state);
    if (message === undefined) return;
    if (result.included !== undefined && result.missing !== undefined)
      message += `包含原书 ${result.included} 本，缺少原书 ${result.missing} 本。`;
    this.feedback.show(() => this.getUIContext(), { message }, (): boolean => current() && this.foreground);
  }

  @Builder private actions() {
    if (this.preview || this.pending !== undefined) {
      ReaderRecoveryNotice({ view: { visible: true, canRetry: false, generation: this.generation,
        message: this.preview ? '恢复包校验完成' : this.pending === 'system' ? '系统迁移将在下次启动继续。' :
          this.pending === 'restore' ? '本地恢复未完成。' : '本地回退未完成。' } });
    }
    if (!this.preview && this.pending !== undefined && this.pending !== 'system' && this.needsPassword) {
      LocalRecoveryCredentialField({
        repeated: false,
        dialog: this.dialog,
        scheme: this.scheme,
        value: this.password,
        isEditable: this.input(this.generation),
        editingHost: this.editingHost,
        onTextChange: (value: string): void => {
          if (this.input(this.generation)) this.password = value;
        },
      });
    }
    Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(TOK_SPACE_SM), cross: LengthMetrics.vp(TOK_SPACE_SM) } }) {
      if (this.preview) {
        ReaderButton({ label: '取消', scheme: this.scheme, actionEnabled: this.input(this.generation),
          onAction: (): void => { if (this.input(this.generation)) this.clearPreview(); } });
        LocalRecoveryActionButton({
          label: '恢复…',
          scheme: this.scheme,
          primary: true,
          actionEnabled: this.input(this.generation),
          onAction: (): void => this.request('apply', this.generation),
        });
      } else if (this.pending === 'restore' || this.pending === 'rollback') {
        LocalRecoveryActionButton({
          label: this.pending === 'restore' ? '继续恢复' : '继续回退',
          scheme: this.scheme,
          primary: true,
          actionEnabled: this.input(this.generation) && (!this.needsPassword || this.password !== ''),
          onAction: (): void => this.request('resume', this.generation),
        });
        if (this.pending === 'restore') {
          LocalRecoveryActionButton({
            label: '回退到恢复前',
            scheme: this.scheme,
            primary: false,
            actionEnabled: this.input(this.generation) && (!this.needsPassword || this.password !== ''),
            onAction: (): void => this.request('rollback', this.generation),
          });
        }
      } else {
        LocalRecoveryActionButton({
          label: '立即备份',
          scheme: this.scheme,
          primary: false,
          actionEnabled: this.input(this.generation),
          onAction: (): void => this.request('export', this.generation),
        });
        if (this.pending !== 'system') {
          LocalRecoveryActionButton({
            label: '恢复备份',
            scheme: this.scheme,
            primary: false,
            actionEnabled: this.input(this.generation),
            onAction: (): void => this.request('inspect', this.generation),
          });
        }
      }
    }.width('100%');
  }

  @Builder private modal() {
    if (this.dialog !== undefined) {
      LocalRecoveryConfirmationHost({
        scheme: this.scheme,
        dialog: this.dialog,
        generation: this.generation,
        navigationGeneration: this.navigationGeneration,
        dialogVisible: this.dialogVisible,
        password: this.password,
        repeat: this.repeat,
        needsPassword: this.needsPassword,
        canConfirm: this.input(this.generation) &&
          isLocalRecoveryDialogReady(this.dialog, this.password, this.repeat, this.needsPassword),
        isEditable: this.input(this.generation),
        editingHost: this.editingHost,
        isCurrent: (generation: number): boolean => this.current(generation),
        onPasswordChange: (value: string, generation: number): void => {
          if (this.input(generation)) this.password = value;
        },
        onRepeatChange: (value: string, generation: number): void => {
          if (this.input(generation)) this.repeat = value;
        },
        onDismiss: (approved: boolean, generation: number): void => this.dismiss(approved, generation),
      });
    }
  }

  private cover(generation: number): ContentCoverOptions {
    return { modalTransition: ModalTransition.NONE, backgroundColor: Color.Transparent,
      onWillDismiss: (_action: DismissContentCoverAction): void => this.dismiss(false, generation),
      onDisappear: (): void => this.dialogClosed(generation) };
  }

  build() {
    Column({ space: TOK_SPACE_SM }) {
      if (this.showHeading) Text('本地备份').fontColor(readerAppColor('TOK_INK', this.scheme));
      if (this.phase === 'ready') this.actions();
      else ReaderPageState({ variant: 'inline', padded: false, loading: this.phase === 'loading',
        message: this.phase === 'loading' ? '正在处理本地备份…' : '',
        title: this.phase === 'failed' ? '恢复状态暂时无法读取' : '', actionLabel: this.phase === 'failed' ? '重试' : '',
        actionGeneration: this.generation, onAction: (generation: number): void => {
          if (this.input(generation)) void this.readPending(generation);
        } });
      Column().width(0).height(0).accessibilityLevel('no')
        .bindContentCover(this.dialogVisible, this.modal, this.cover(this.generation));
    }.id('reader-local-recovery-panel').width('100%').alignItems(HorizontalAlign.Start);
  }
}
