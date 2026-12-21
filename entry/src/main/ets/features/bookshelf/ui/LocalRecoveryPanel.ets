import { LengthMetrics } from '@kit.ArkUI';
import {
  LocalRecoveryGateway as LocalRecoveryClient,
  LocalRecoveryJournalCorruptError,
  type LocalRecoveryLiveDatabaseProof,
  type LocalRecoveryOutcome,
} from '../application/LocalRecoveryGateway';
import {
  formatLocalRecoveryOutcomeMessage,
  isLocalRecoveryDialogReady,
  localRecoveryConfirmationText,
  type LocalRecoveryConfirmationText,
  type LocalRecoveryDialogKind,
  type LocalRecoveryRollbackDecision,
} from '../../../common/LocalRecoveryFormat';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryGroup } from '../../../ui/feedback/ReaderRecoveryGroup';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { READER_FEEDBACK_ACTION_MS, ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import { CategorySection } from '../../../ui/patterns/CategorySection';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { ReaderDialogSurface, DialogActionView } from '../../../ui/surfaces/ReaderDialogSurface';
import { ReaderEditingScrollBinding } from '../../../ui/layout/ReaderEditingScrollBinding';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';

type PanelDialogKind = LocalRecoveryDialogKind | 'discardJournalCorrupt' | 'keepCurrentLibrary';
type Action = PanelDialogKind | 'inspect' | 'resume';

const JOURNAL_CORRUPT_NOTICE_MESSAGE =
  '检测到已隔离的损坏恢复记录，当前书库与本地原书已保留，损坏证据仍留存待确认。清除后可继续使用本地备份与恢复。';
const DISCARD_JOURNAL_CORRUPT_CONFIRMATION: LocalRecoveryConfirmationText = {
  title: '清除损坏恢复记录',
  action: '确认清除',
  message: '将清除已隔离的损坏恢复记录及未完成的临时恢复文件；当前阅读库与本地原书不会被删除。清除后可继续使用本地备份与恢复。',
};
const KEEP_CURRENT_LIBRARY_CONFIRMATION: LocalRecoveryConfirmationText = {
  title: '保留当前书库',
  action: '确认保留',
  message: '将放弃未完成的物理回退并保留当前阅读库与本地原书。',
};

function panelDialogText(
  dialog?: PanelDialogKind,
  decision?: LocalRecoveryRollbackDecision,
): LocalRecoveryConfirmationText {
  if (dialog === 'discardJournalCorrupt') return DISCARD_JOURNAL_CORRUPT_CONFIRMATION;
  if (dialog === 'keepCurrentLibrary') return KEEP_CURRENT_LIBRARY_CONFIRMATION;
  return localRecoveryConfirmationText(dialog, decision);
}

function isPanelDialogReady(
  kind: PanelDialogKind,
  passphrase: string,
  confirmation: string,
  pendingNeedsPassphrase: boolean,
): boolean {
  if (kind === 'discardJournalCorrupt') return true;
  if (kind === 'keepCurrentLibrary') return !pendingNeedsPassphrase || passphrase.length > 0;
  return isLocalRecoveryDialogReady(kind, passphrase, confirmation, pendingNeedsPassphrase);
}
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

interface LocalRecoveryDialogWidth {
  width: number;
}

interface LocalRecoveryCredentialHost {
  editingHost: ReaderEditingVisibility | undefined;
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
  @State private journalCorrupt: boolean = false;
  @State private systemCorrupt: boolean = false;
  @State private canKeepCurrent: boolean = false;
  @State private needsPassword: boolean = false;
  @State private preview: boolean = false;
  @State private dialog?: PanelDialogKind = undefined;
  @State private dialogVisible: boolean = false;
  @State private password: string = '';
  @State private repeat: string = '';
  private dialogActionChoice: DialogActionChoice = '';
  private pendingDecision?: PendingRollbackDecision = undefined;
  @State private running: boolean = false;
  private mounted: boolean = false;
  private generation: number = 0;
  private readonly gateway = new LocalRecoveryClient();
  private readonly feedback = new ReaderTransientFeedback();
  private readonly dialogScroller: Scroller = new Scroller();
  private readonly dialogEditing: ReaderEditingVisibility = new ReaderEditingVisibility();
  private readonly dialogEditingScroll: ReaderEditingScrollBinding = new ReaderEditingScrollBinding();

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

  private failPendingRead(generation: number): boolean {
    if (this.current(generation)) {
      this.journalCorrupt = false;
      this.canKeepCurrent = false;
      this.phase = 'failed';
    }
    return false;
  }

  private async readPending(generation: number): Promise<boolean> {
    this.phase = 'loading';
    try {
      const status = await this.gateway.pendingRecovery();
      const pending = status?.action ?? (this.migration === 'interrupted' ? 'system' : undefined);
      const systemCorrupt = pending === 'system' ? await this.gateway.hasQuarantinedSystemMigration() : false;
      const canKeepCurrent = pending === 'rollback' ? await this.gateway.canKeepCurrentLibrary() : false;
      if (this.current(generation)) {
        this.pending = pending;
        this.journalCorrupt = false;
        this.systemCorrupt = systemCorrupt;
        this.canKeepCurrent = canKeepCurrent;
        this.needsPassword = status?.needsPassphrase === true;
        this.phase = 'ready';
        return true;
      }
      return false;
    } catch (error) {
      if (error instanceof LocalRecoveryJournalCorruptError) {
        try {
          const hasQuarantined = await this.gateway.hasQuarantinedRecoveryJournal();
          const systemCorrupt = this.migration === 'interrupted' ? await this.gateway.hasQuarantinedSystemMigration() : false;
          if (this.current(generation) && hasQuarantined) {
            this.pending = this.migration === 'interrupted' ? 'system' : undefined;
            this.journalCorrupt = true;
            this.systemCorrupt = systemCorrupt;
            this.canKeepCurrent = false;
            this.needsPassword = false;
            this.phase = 'ready';
            return true;
          }
          return this.failPendingRead(generation);
        } catch (_) {
          return this.failPendingRead(generation);
        }
      }
      return this.failPendingRead(generation);
    }
  }

  private async discardQuarantined(opening: number, kind: 'system' | 'journal'): Promise<void> {
    const allowed = kind === 'system' ? this.systemCorrupt : this.journalCorrupt;
    if (!this.input(opening) || !allowed) return;
    const generation = ++this.generation, navigation = this.navigationGeneration;
    const current = (): boolean => this.current(generation) && this.navigationGeneration === navigation;
    this.running = true;
    this.phase = 'loading';
    this.onBusyChange(true);
    this.feedback.reset();
    try {
      if (kind === 'system') await this.gateway.discardQuarantinedSystemMigration();
      else await this.gateway.discardQuarantinedRecoveryJournal();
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
    const targetDialog: PanelDialogKind = action === 'resume' ? 'rollback' : action;
    if (targetDialog === 'export' || targetDialog === 'unlock') this.password = '';
    this.generation += 1;
    this.dialog = targetDialog;
    this.dialogVisible = true;
    this.onBusyChange(true);
  }

  private dismissAction(action: DialogActionChoice, generation: number): void {
    if (!this.current(generation) || !this.dialogVisible || this.dialog === undefined || this.running) return;
    if (action === 'confirm' && this.input(generation) &&
      isPanelDialogReady(this.dialog, this.password, this.repeat, this.needsPassword)) {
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
        void this.discardQuarantined(generation, 'system');
      } else if (dialog === 'discardJournalCorrupt') {
        void this.discardQuarantined(generation, 'journal');
      } else if (dialog === 'confirmDiscardRollback') {
        this.password = this.pendingDecision?.password ?? '';
        void this.run('confirmDiscardRollback', generation);
      } else if (dialog !== 'rollbackDecision') {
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
      } else if (result.rollbackDecision === 'liveProofStale' ||
        result.rollbackDecision === 'notCommitted' ||
        result.rollbackDecision === 'unknown') {
        const decision: LocalRecoveryRollbackDecision = result.rollbackDecision;
        const ready = await this.readPending(generation);
        if (!current() || !ready) {
          this.clearPendingRollbackDecision();
          return;
        }
        this.pendingDecision = decision === 'liveProofStale'
          ? { decision, password, confirmedProof: result.rollbackReobservedProof }
          : { decision, password };
        this.dialog = decision === 'liveProofStale' ? 'confirmDiscardRollback' : 'rollbackDecision';
        this.dialogVisible = true;
      } else {
        this.clearPendingRollbackDecision();
        this.report(result, current);
        if (action === 'apply' || action === 'resume' || action === 'rollback' ||
          action === 'confirmDiscardRollback' || action === 'prepareRerollback' ||
          action === 'keepCurrentLibrary' || result.state === 'interrupted') {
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
    const message = formatLocalRecoveryOutcomeMessage(result);
    if (message === undefined) return;
    this.feedback.show(() => this.getUIContext(), { message, duration: READER_FEEDBACK_ACTION_MS },
      (): boolean => current() && this.foreground);
  }

  @Builder private primaryCredentialField($$: LocalRecoveryCredentialHost) {
    ReaderFormField({
      editingHost: $$.editingHost,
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
      editingHost: this.dialogEditing,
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

  private pendingNoticeMessage(): string {
    if (this.preview) return '恢复包校验完成';
    if (this.pending === 'system') {
      return this.systemCorrupt ? '检测到已隔离的损坏系统迁移记录。清除后可恢复本地备份。' : '系统迁移将在下次启动继续。';
    }
    return this.pending === 'restore' ? '本地恢复未完成。' : '本地回退未完成。';
  }

  @Builder private actions() {
    if (!this.preview && this.journalCorrupt && this.pending !== undefined) {
      ReaderRecoveryGroup() {
        ReaderRecoveryNotice({ grouped: true, view: { visible: true, canRetry: false, generation: this.generation,
          message: JOURNAL_CORRUPT_NOTICE_MESSAGE } });
        ReaderRecoveryNotice({ grouped: true, follows: true, view: { visible: true, canRetry: false, generation: this.generation,
          message: this.pendingNoticeMessage() } });
      }
    } else if (!this.preview && this.journalCorrupt) {
      ReaderRecoveryNotice({ view: { visible: true, canRetry: false, generation: this.generation,
        message: JOURNAL_CORRUPT_NOTICE_MESSAGE } });
    } else if (this.preview || this.pending !== undefined) {
      ReaderRecoveryNotice({ view: { visible: true, canRetry: false, generation: this.generation,
        message: this.pendingNoticeMessage() } });
    }
    if (!this.preview && this.journalCorrupt) {
      ReaderButton({
        label: '清除损坏恢复记录',
        scheme: this.scheme,
        variant: 'danger',
        actionEnabled: this.input(this.generation),
        onAction: (): void => this.request('discardJournalCorrupt', this.generation),
      });
    }
    if (!this.preview && this.pending === 'system' && this.systemCorrupt) {
      ReaderButton({
        label: '清除损坏迁移记录',
        scheme: this.scheme,
        variant: 'danger',
        actionEnabled: this.input(this.generation),
        onAction: (): void => this.request('discardSystemCorrupt', this.generation),
      });
    }
    if (!this.preview && this.pending !== undefined && this.pending !== 'system' && this.needsPassword) {
      this.primaryCredentialField({ editingHost: this.editingHost });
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
        } else if (this.canKeepCurrent) {
          ReaderButton({
            label: '保留当前书库',
            scheme: this.scheme,
            variant: 'subtle',
            actionEnabled: this.input(this.generation) && (!this.needsPassword || this.password !== ''),
            onAction: (): void => this.request('keepCurrentLibrary', this.generation),
          });
        }
      }.width('100%');
    } else if (!this.journalCorrupt) {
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
    Column({ space: TOK_SPACE_SM }) {
      if (this.dialog === 'export' || this.dialog === 'unlock') {
        this.primaryCredentialField({ editingHost: this.dialogEditing });
      }
      if (this.dialog === 'export' && this.password !== '') {
        this.repeatCredentialField();
      }
      if (this.dialog !== undefined && panelDialogText(this.dialog, this.pendingDecision?.decision).message !== '') {
        Text(panelDialogText(this.dialog, this.pendingDecision?.decision).message).fontColor(readerAppColor('TOK_MESSAGE_MUTED', this.scheme));
      }
    }.width('100%').alignItems(HorizontalAlign.Start);
  }

  @Builder private dialogSurface($$: LocalRecoveryDialogWidth) {
    if (this.dialog !== undefined) {
      ReaderDialogSurface({
        specId: 'json-import',
        containerWidthVp: $$.width,
        title: panelDialogText(this.dialog, this.pendingDecision?.decision).title,
        showCloseButton: this.dialog === 'rollbackDecision',
        closeEnabled: this.input(this.generation),
        onClose: (): void => this.dismissAction('cancel', this.generation),
        actions: this.dialog === 'rollbackDecision' ? [
          new DialogActionView('keep', '保留当前书库', 'default', this.input(this.generation), true),
          new DialogActionView('rerollback', '重新回滚', 'danger', this.input(this.generation)),
        ] : [
          new DialogActionView('cancel', '取消', 'default', !this.running, true),
          new DialogActionView('confirm', panelDialogText(this.dialog, this.pendingDecision?.decision).action,
            this.dialog === 'apply' || this.dialog === 'rollback' ||
              this.dialog === 'confirmDiscardRollback' || this.dialog === 'discardSystemCorrupt' ||
              this.dialog === 'discardJournalCorrupt' || this.dialog === 'keepCurrentLibrary' ? 'danger' : 'primary',
            this.dialog !== undefined && this.input(this.generation) &&
              isPanelDialogReady(this.dialog, this.password, this.repeat, this.needsPassword)),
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
        dismissible: !this.running,
        scroller: this.dialogScroller,
        viewportNativeId: this.dialogEditingScroll.idFor('modal'),
        overlayChromeToken: 'local-recovery:' + String(this.generation),
        overlayChromeOwner: 'local-recovery',
        overlayChromeRouteGeneration: this.navigationGeneration,
        overlayChromeMountId: String(this.generation),
        overlayChromeAccepts: (): boolean => this.current(this.generation) && this.dialogVisible,
        onScrollAppeared: (): void => this.dialogEditingScroll.mount(this.getUIContext(), this.dialogEditing, this.dialogScroller, (): number => 0, 'modal'),
        onScrollDisappeared: (): void => this.dialogEditingScroll.unmount('modal'),
        onScrollChanged: (): void => this.dialogEditing.refresh(),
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
