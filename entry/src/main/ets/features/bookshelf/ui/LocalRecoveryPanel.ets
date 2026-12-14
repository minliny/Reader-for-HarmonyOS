import { LengthMetrics } from '@kit.ArkUI';
import {
  LocalRecoveryGateway as LocalRecoveryClient,
  type LocalRecoveryLiveDatabaseProof,
  type LocalRecoveryOutcome,
  type LocalRecoveryRollbackDecision,
} from '../application/LocalRecoveryGateway';
import { isLocalRecoveryDialogReady, type LocalRecoveryDialogKind } from '../../../common/LocalRecoveryFormat';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { READER_FEEDBACK_ACTION_MS, ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import { CategorySection } from '../../../ui/patterns/CategorySection';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { ReaderDialogSurface, DialogActionView } from '../../../ui/surfaces/ReaderDialogSurface';
import type { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';

type Action = LocalRecoveryDialogKind | 'inspect' | 'resume';
type GatewayAction =
  | 'inspect'
  | 'export'
  | 'unlock'
  | 'apply'
  | 'rollback'
  | 'resume'
  | 'confirmDiscardRollback'
  | 'prepareRerollback'
  | 'keepCurrentLibrary';
type Pending = 'restore' | 'rollback' | 'system';
type Phase = 'loading' | 'ready' | 'failed';
type DialogActionChoice = '' | 'cancel' | 'confirm' | 'keep' | 'rerollback';

interface PendingRollbackDecision {
  decision: LocalRecoveryRollbackDecision;
  password: string;
  confirmedProof?: LocalRecoveryLiveDatabaseProof;
}

interface ConfirmationText { title: string; action: string; message: string; }
const EXPORT_CONFIRMATION: ConfirmationText = { title: '立即备份', action: '确认备份', message: '' };
const UNLOCK_CONFIRMATION: ConfirmationText = { title: '输入恢复包口令', action: '确认', message: '' };
const APPLY_CONFIRMATION: ConfirmationText = { title: '恢复本地阅读库', action: '确认恢复',
  message: '恢复包将替换当前阅读库。导入的联网书源和自动更新需重新启用。' };
const ROLLBACK_CONFIRMATION: ConfirmationText = { title: '回退未完成的恢复', action: '确认回退',
  message: '将用恢复前的检查点替换当前阅读库。' };
const CONFIRM_DISCARD_ROLLBACK_CONFIRMATION: ConfirmationText = { title: '确认回退', action: '确认回退',
  message: '备份之后的更改将被丢弃，是否继续回退到恢复前的检查点？' };
const NOT_COMMITTED_DECISION_CONFIRMATION: ConfirmationText = { title: '上次回退未完成', action: '重新回滚',
  message: '上次物理回退尚未提交。您可以重新回滚，或保留当前书库。' };
const UNKNOWN_DECISION_CONFIRMATION: ConfirmationText = { title: '无法确认上次回退状态', action: '重新回滚',
  message: '无法确认上次回退是否完成。您可以重新回滚，或保留当前书库。' };
const DISCARD_SYSTEM_CORRUPT_CONFIRMATION: ConfirmationText = { title: '清除损坏迁移记录', action: '确认清除',
  message: '将清除已隔离的损坏系统迁移记录，之后可手动恢复本地备份。' };

const EMPTY_CONFIRMATION: ConfirmationText = { title: '', action: '', message: '' };

function confirmationText(dialog?: LocalRecoveryDialogKind, decision?: LocalRecoveryRollbackDecision): ConfirmationText {
  switch (dialog) {
    case 'export': return EXPORT_CONFIRMATION;
    case 'unlock': return UNLOCK_CONFIRMATION;
    case 'apply': return APPLY_CONFIRMATION;
    case 'rollback': return ROLLBACK_CONFIRMATION;
    case 'confirmDiscardRollback': return CONFIRM_DISCARD_ROLLBACK_CONFIRMATION;
    case 'rollbackDecision':
      return decision === 'notCommitted' ? NOT_COMMITTED_DECISION_CONFIRMATION : UNKNOWN_DECISION_CONFIRMATION;
    case 'discardSystemCorrupt': return DISCARD_SYSTEM_CORRUPT_CONFIRMATION;
    default: return EMPTY_CONFIRMATION;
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
  @State private systemCorrupt: boolean = false;
  @State private needsPassword: boolean = false;
  @State private preview: boolean = false;
  @State private dialog?: LocalRecoveryDialogKind = undefined;
  @State private dialogVisible: boolean = false;
  @State private password: string = '';
  @State private repeat: string = '';
  private dialogActionChoice: DialogActionChoice = '';
  private pendingDecision?: PendingRollbackDecision = undefined;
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
    this.dialogActionChoice = '';
    this.repeat = '';
    this.clearPendingRollbackDecision();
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
      const pending = status?.action ?? (this.migration === 'interrupted' ? 'system' : undefined);
      const systemCorrupt = pending === 'system' ? await this.gateway.hasQuarantinedSystemMigration() : false;
      if (this.current(generation)) {
        this.pending = pending;
        this.systemCorrupt = systemCorrupt;
        this.needsPassword = status?.needsPassphrase === true;
        this.phase = 'ready';
      }
    } catch (_) { if (this.current(generation)) this.phase = 'failed'; }
  }

  private async discardSystemCorrupt(opening: number): Promise<void> {
    if (!this.input(opening) || !this.systemCorrupt) return;
    const generation = ++this.generation, navigation = this.navigationGeneration;
    const current = (): boolean => this.current(generation) && this.navigationGeneration === navigation;
    this.running = true;
    this.phase = 'loading';
    this.onBusyChange(true);
    this.feedback.reset();
    try {
      await this.gateway.discardQuarantinedSystemMigration();
      if (!current()) return;
      await this.readPending(generation);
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

  private request(action: Action, generation: number): void {
    if (!this.input(generation) || this.phase !== 'ready' || this.dialog !== undefined) return;
    if (action === 'inspect' || (action === 'resume' && this.pending !== 'rollback')) {
      void this.run(action, generation);
      return;
    }
    const targetDialog: LocalRecoveryDialogKind = action === 'resume' ? 'rollback' : action;
    if (targetDialog === 'export' || targetDialog === 'unlock') this.password = '';
    this.generation += 1;
    this.dialog = targetDialog;
    this.dialogVisible = true;
    this.onBusyChange(true);
  }

  private dismissAction(action: DialogActionChoice, generation: number): void {
    if (!this.current(generation) || !this.dialogVisible || this.dialog === undefined) return;
    if (action === 'confirm' && this.input(generation) &&
      isLocalRecoveryDialogReady(this.dialog, this.password, this.repeat, this.needsPassword)) {
      this.dialogActionChoice = 'confirm';
    } else if (this.dialog === 'rollbackDecision' && (action === 'keep' || action === 'rerollback') &&
      this.input(generation)) {
      this.dialogActionChoice = action;
    } else {
      this.dialogActionChoice = 'cancel';
    }
    this.dialogVisible = false;
  }

  private dialogClosed(generation: number): void {
    const dialog = this.dialog;
    if (!this.current(generation) || dialog === undefined || this.dialogVisible) return;
    const choice = this.dialogActionChoice;
    this.dialog = undefined;
    this.dialogActionChoice = '';
    this.repeat = '';
    if (choice === 'confirm' && this.input(generation)) {
      if (dialog === 'discardSystemCorrupt') {
        void this.discardSystemCorrupt(generation);
      } else if (dialog === 'confirmDiscardRollback') {
        this.password = this.pendingDecision?.password ?? '';
        void this.run('confirmDiscardRollback', generation);
      } else {
        void this.run(dialog, generation);
      }
      return;
    }
    if (dialog === 'rollbackDecision' && (choice === 'keep' || choice === 'rerollback') && this.input(generation)) {
      this.password = this.pendingDecision?.password ?? '';
      void this.run(choice === 'keep' ? 'keepCurrentLibrary' : 'prepareRerollback', generation);
      return;
    }
    if (dialog === 'unlock') void this.gateway.discardCandidate();
    if (dialog === 'apply') this.clearPreview();
    if (dialog === 'confirmDiscardRollback' || dialog === 'rollbackDecision') {
      this.clearPendingRollbackDecision();
    }
    this.password = '';
    this.onBusyChange(false);
  }

  private async run(action: GatewayAction, opening: number): Promise<void> {
    if (!this.input(opening) || (action === 'apply' && !this.preview) ||
      ((action === 'rollback' || action === 'resume' || action === 'confirmDiscardRollback' ||
        action === 'prepareRerollback' || action === 'keepCurrentLibrary') &&
        this.needsPassword && this.password === '')) return;
    const generation = ++this.generation, navigation = this.navigationGeneration, password = this.password;
    const confirmedProof = this.pendingDecision?.confirmedProof;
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
      const result = await this.perform(action, password, current, admit, confirmedProof);
      if (!current()) return;
      this.preview = result.state === 'preview';
      if (this.preview) this.password = password;
      else if (result.state === 'passphraseRequired') {
        this.dialog = 'unlock';
        this.dialogVisible = true;
      } else if (result.rollbackDecision === 'liveProofStale') {
        this.pendingDecision = {
          decision: 'liveProofStale',
          password,
          confirmedProof: result.rollbackReobservedProof,
        };
        this.dialog = 'confirmDiscardRollback';
        this.dialogVisible = true;
      } else if (result.rollbackDecision === 'notCommitted' || result.rollbackDecision === 'unknown') {
        this.pendingDecision = { decision: result.rollbackDecision, password };
        this.dialog = 'rollbackDecision';
        this.dialogVisible = true;
      } else {
        this.clearPendingRollbackDecision();
        this.report(result, current);
        if (action === 'apply' || action === 'resume' || action === 'rollback' ||
          action === 'confirmDiscardRollback' || action === 'keepCurrentLibrary' || result.state === 'interrupted') {
          await this.readPending(generation);
        }
      }
    } catch (_) {
      if (current()) {
        this.clearPendingRollbackDecision();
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

  private perform(action: GatewayAction, password: string, current: () => boolean, admit: () => Promise<void>,
    confirmedProof?: LocalRecoveryLiveDatabaseProof): Promise<LocalRecoveryOutcome> {
    switch (action) {
      case 'inspect': return this.gateway.inspectLocalFile(current);
      case 'export': return this.gateway.exportPackage(password, current);
      case 'unlock': return this.gateway.unlockCandidatePackage(password, current);
      case 'apply': return this.gateway.applyPackage(password, admit);
      case 'rollback': return this.gateway.rollbackPackage(password, admit);
      case 'resume': return this.gateway.resumePackage(password, admit);
      case 'confirmDiscardRollback':
        return this.gateway.rollbackPackage(password, admit, { confirmDiscardChanges: true, expectedLiveProof: confirmedProof });
      case 'prepareRerollback': return this.gateway.preparePhysicalRollbackConfirmation(password, admit);
      case 'keepCurrentLibrary': return this.gateway.keepCurrentLibrary(password, admit);
    }
  }

  private clearPendingRollbackDecision(): void {
    this.pendingDecision = undefined;
  }

  private clearPreview(): void {
    this.gateway.clearPreview();
    this.preview = false;
    this.password = '';
  }

  private report(result: LocalRecoveryOutcome, current: () => boolean): void {
    let message = MESSAGES.get(result.state);
    if (result.state === 'rolledBack' && result.rollbackSuperseded === true) {
      message = '已回退到恢复前的阅读库，书库已被之后的恢复操作替换。';
    } else if (result.rollbackKeptCurrent === true) {
      message = '已保留当前阅读库。';
    }
    if (message === undefined) return;
    if (result.included !== undefined && result.missing !== undefined)
      message += `包含原书 ${result.included} 本，缺少原书 ${result.missing} 本。`;
    this.feedback.show(() => this.getUIContext(), { message, duration: READER_FEEDBACK_ACTION_MS },
      (): boolean => current() && this.foreground);
  }

  @Builder private primaryCredentialField() {
    ReaderFormField({
      editingHost: this.editingHost,
      scheme: this.scheme,
      specId: 'sync-credential',
      password: true,
      inputIdentity: 'reader-recovery-passphrase',
      text: this.password,
      isEditable: this.input(this.generation),
      placeholder: this.dialog === 'export' ? '口令（选填，留空不加密）' : '恢复包口令',
      fieldAccessibilityLabel: '恢复包口令',
      onTextChange: (value: string): void => {
        if (this.input(this.generation)) this.password = value;
      },
    });
  }

  @Builder private repeatCredentialField() {
    ReaderFormField({
      editingHost: this.editingHost,
      scheme: this.scheme,
      specId: 'sync-credential',
      password: true,
      inputIdentity: 'reader-recovery-passphrase-confirm',
      text: this.repeat,
      isEditable: this.input(this.generation),
      placeholder: '再次输入恢复包口令',
      fieldAccessibilityLabel: '再次输入恢复包口令',
      onTextChange: (value: string): void => {
        if (this.input(this.generation)) this.repeat = value;
      },
    });
  }

  @Builder private actions() {
    if (this.preview || this.pending !== undefined) {
      ReaderRecoveryNotice({ view: { visible: true, canRetry: false, generation: this.generation,
        message: this.preview ? '恢复包校验完成' : this.pending === 'system' ?
          (this.systemCorrupt ? '检测到已隔离的损坏系统迁移记录。清除后可恢复本地备份。' : '系统迁移将在下次启动继续。') :
          this.pending === 'restore' ? '本地恢复未完成。' : '本地回退未完成。' } });
      if (!this.preview && this.pending === 'system' && this.systemCorrupt) {
        ReaderButton({
          label: '清除损坏迁移记录',
          scheme: this.scheme,
          variant: 'danger',
          actionEnabled: this.input(this.generation),
          onAction: (): void => this.request('discardSystemCorrupt', this.generation),
        });
      }
    }
    if (!this.preview && this.pending !== undefined && this.pending !== 'system' && this.needsPassword) {
      this.primaryCredentialField();
    }
    if (this.preview) {
      Row({ space: TOK_SPACE_SM }) {
        ReaderButton({ label: '取消', scheme: this.scheme, variant: 'subtle', layout: 'equal',
          actionEnabled: this.input(this.generation),
          onAction: (): void => { if (this.input(this.generation)) this.clearPreview(); } });
        ReaderButton({
          label: '恢复…',
          scheme: this.scheme,
          variant: 'danger',
          layout: 'equal',
          actionEnabled: this.input(this.generation),
          onAction: (): void => this.request('apply', this.generation),
        });
      }.width('100%');
    } else if (this.pending === 'restore' || this.pending === 'rollback') {
      Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(TOK_SPACE_SM), cross: LengthMetrics.vp(TOK_SPACE_SM) } }) {
        ReaderButton({
          label: this.pending === 'restore' ? '继续恢复' : '继续回退',
          scheme: this.scheme,
          variant: this.pending === 'rollback' ? 'danger' : 'primary',
          actionEnabled: this.input(this.generation) && (!this.needsPassword || this.password !== ''),
          onAction: (): void => this.request('resume', this.generation),
        });
        if (this.pending === 'restore') {
          ReaderButton({
            label: '回退到恢复前',
            scheme: this.scheme,
            variant: 'danger',
            actionEnabled: this.input(this.generation) && (!this.needsPassword || this.password !== ''),
            onAction: (): void => this.request('rollback', this.generation),
          });
        }
      }.width('100%');
    } else {
      Column() {
        ReaderFormRow({
          label: '立即备份',
          kind: 'standard',
          disclosure: true,
          showTopDivider: false,
          actionEnabled: this.input(this.generation),
          onAction: (): void => this.request('export', this.generation),
        });
        if (this.pending !== 'system') {
          ReaderFormRow({
            label: '恢复备份',
            kind: 'standard',
            disclosure: true,
            showTopDivider: true,
            actionEnabled: this.input(this.generation),
            onAction: (): void => this.request('inspect', this.generation),
          });
        }
      }.width('100%');
    }
  }

  @Builder private dialogBody() {
    if (this.dialog === 'export' || this.dialog === 'unlock') {
      this.primaryCredentialField();
    }
    if (this.dialog === 'export' && this.password !== '') {
      this.repeatCredentialField();
    }
    if (this.dialog !== undefined && confirmationText(this.dialog, this.pendingDecision?.decision).message !== '') {
      Text(confirmationText(this.dialog, this.pendingDecision?.decision).message).fontColor(readerAppColor('TOK_MESSAGE_MUTED', this.scheme));
    }
  }

  @Builder private dialogSurface($$: LocalRecoveryDialogWidth) {
    if (this.dialog !== undefined) {
      ReaderDialogSurface({
        specId: 'json-import',
        containerWidthVp: $$.width,
        title: confirmationText(this.dialog, this.pendingDecision?.decision).title,
        showCloseButton: this.dialog === 'rollbackDecision',
        closeEnabled: this.input(this.generation),
        onClose: (): void => this.dismissAction('cancel', this.generation),
        actions: this.dialog === 'rollbackDecision' ? [
          new DialogActionView('keep', '保留当前书库', 'default', this.input(this.generation), true),
          new DialogActionView('rerollback', '重新回滚', 'danger', this.input(this.generation)),
        ] : [
          new DialogActionView('cancel', '取消', 'default', true, true),
          new DialogActionView('confirm', confirmationText(this.dialog, this.pendingDecision?.decision).action,
            this.dialog === 'apply' || this.dialog === 'rollback' ||
              this.dialog === 'confirmDiscardRollback' || this.dialog === 'discardSystemCorrupt' ? 'danger' : 'primary',
            this.dialog !== undefined && this.input(this.generation) &&
              isLocalRecoveryDialogReady(this.dialog, this.password, this.repeat, this.needsPassword)),
        ],
        onAction: (action: string): void => this.dismissAction(action as DialogActionChoice, this.generation),
        body: (): void => { this.dialogBody(); },
      });
    }
  }

  @Builder private modal() {
    if (this.dialog !== undefined) {
      ReaderDialogHost({
        scheme: this.scheme,
        overlayChromeToken: 'local-recovery:' + String(this.generation),
        overlayChromeOwner: 'local-recovery',
        overlayChromeRouteGeneration: this.navigationGeneration,
        overlayChromeMountId: String(this.generation),
        overlayChromeAccepts: (): boolean => this.current(this.generation) && this.dialogVisible,
        onDismiss: (): void => this.dismissAction('cancel', this.generation),
        content: (width: number, _height: number): void => { this.dialogSurface({ width }); },
      });
    }
  }

  private cover(generation: number): ContentCoverOptions {
    return { modalTransition: ModalTransition.NONE, backgroundColor: Color.Transparent,
      onWillDismiss: (_action: DismissContentCoverAction): void => this.dismissAction('cancel', generation),
      onDisappear: (): void => this.dialogClosed(generation) };
  }

  build() {
    Column({ space: TOK_SPACE_SM }) {
      CategorySection({ title: this.showHeading ? '本地备份' : '' }) {
        if (this.phase === 'ready') this.actions();
        else ReaderPageState({ variant: 'inline', padded: true, loading: this.phase === 'loading',
          message: this.phase === 'loading' ? '正在处理本地备份…' : '',
          title: this.phase === 'failed' ? '恢复状态暂时无法读取' : '', actionLabel: this.phase === 'failed' ? '重试' : '',
          actionGeneration: this.generation, onAction: (generation: number): void => {
            if (this.input(generation)) void this.readPending(generation);
          } });
      }
      Column().width(0).height(0).accessibilityLevel('no')
        .bindContentCover(this.dialogVisible, this.modal, this.cover(this.generation));
    }.id('reader-local-recovery-panel').width('100%').alignItems(HorizontalAlign.Start);
  }
}
