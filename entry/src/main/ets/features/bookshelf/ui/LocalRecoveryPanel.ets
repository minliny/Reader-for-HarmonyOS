import { LocalRecoveryClient, type LocalRecoveryOutcome } from '../../../app/services/LocalRecoveryService';
import { isLocalRecoveryDialogReady, type LocalRecoveryDialogKind } from '../../../common/LocalRecoveryFormat';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { ReaderDialogSurface, DialogActionView } from '../../../ui/surfaces/ReaderDialogSurface';
import type { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
type Action = LocalRecoveryDialogKind | 'inspect' | 'resume';
type Pending = 'restore' | 'rollback' | 'system';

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
  @State private pending?: Pending = undefined;
  @State private needsPassword: boolean = false;
  @State private checking: boolean = true;
  @State private checkFailed: boolean = false;
  @State private running: boolean = false;
  @State private form?: LocalRecoveryDialogKind = undefined;
  @State private formOpen = false;
  private confirmOnClose = false;
  @State private passphrase: string = '';
  @State private repeat: string = '';
  @State private preview?: LocalRecoveryOutcome = undefined;
  private mounted = false;
  private generation = 0;
  private readonly gateway = new LocalRecoveryClient();
  private readonly feedback = new ReaderTransientFeedback();

  aboutToAppear(): void { this.mounted = true; this.refresh(); }
  aboutToDisappear(): void { this.mounted = false; this.retire(); }

  private retire(): void {
    this.generation += 1;
    this.formOpen = false;
    this.confirmOnClose = false;
    this.form = undefined;
    this.passphrase = '';
    this.repeat = '';
    this.preview = undefined;
    this.feedback.reset();
    this.gateway.clearPreview();
    void this.gateway.discardCandidate();
    this.onBusyChange(false);
  }
  private refresh(): void {
    if (!this.mounted || this.running) return;
    this.retire();
    void this.readPending(this.generation);
  }
  private current(generation: number): boolean {
    return this.mounted && this.generation === generation && this.isOpeningCurrent();
  }
  private enabled(generation: number): boolean {
    return this.current(generation) && this.foreground && !this.externalBusy && this.isInputAllowed() && !this.running;
  }
  private async readPending(generation: number): Promise<void> {
    this.checking = true;
    this.checkFailed = false;
    try {
      const status = await this.gateway.pendingAction();
      const password = (status === 'restore' || status === 'rollback') && await this.gateway.pendingNeedsPassphrase();
      if (this.current(generation)) {
        this.pending = status ?? (this.migration === 'interrupted' ? 'system' : undefined);
        this.needsPassword = password;
      }
    } catch (_) {
      if (this.current(generation)) this.checkFailed = true;
    } finally {
      if (this.current(generation)) this.checking = false;
    }
  }

  private openForm(action: LocalRecoveryDialogKind, generation: number): void {
    if (!this.enabled(generation) || this.checking || this.checkFailed) return;
    this.form = action;
    this.formOpen = true;
    this.onBusyChange(true);
    if (action === 'export' || action === 'unlock') this.passphrase = '';
    this.repeat = '';
  }
  private cancelForm(generation: number): void {
    if (!this.enabled(generation)) return;
    if (this.form === 'unlock') void this.gateway.discardCandidate();
    if (this.form === 'apply') { this.gateway.clearPreview(); this.preview = undefined; }
    this.form = undefined;
    this.passphrase = '';
    this.repeat = '';
    this.onBusyChange(false);
  }

  private async perform(action: Action, generation: number): Promise<void> {
    if (!this.enabled(generation) || this.checking || this.checkFailed ||
      ((action === 'resume' || action === 'rollback') && this.needsPassword && this.passphrase === '') ||
      (action === 'apply' && this.preview === undefined)) return;
    if (this.form !== undefined &&
      (action !== this.form || !isLocalRecoveryDialogReady(this.form, this.passphrase, this.repeat, this.needsPassword))) return;
    const expected = ++this.generation;
    const navigation = this.navigationGeneration;
    const current = (): boolean => navigation === this.navigationGeneration && this.current(expected);
    const admit = async (): Promise<void> => {
      if (!current() || !this.foreground || !this.isInputAllowed()) throw new Error('Local recovery opening retired');
    };
    const password = this.passphrase;
    this.form = undefined;
    this.passphrase = '';
    this.repeat = '';
    this.running = true;
    this.onBusyChange(true);
    this.feedback.reset();
    try {
      let result: LocalRecoveryOutcome;
      if (action === 'inspect') result = await this.gateway.inspectLocalFile(current);
      else if (action === 'export') result = await this.gateway.exportPackage(password, current);
      else if (action === 'unlock') result = await this.gateway.unlockCandidatePackage(password, current);
      else if (action === 'apply') result = await this.gateway.applyPackage(password, admit);
      else if (action === 'rollback') result = await this.gateway.rollbackPackage(password, admit);
      else result = await this.gateway.resumePackage(password, admit);
      if (!current()) return;
      this.preview = result.state === 'preview' ? result : undefined;
      if (result.state === 'preview') {
        this.passphrase = password;
      } else if (result.state === 'passphraseRequired') {
        this.form = 'unlock';
        this.formOpen = true;
      }
      else {
        this.report(result, current);
        if (action === 'apply' || action === 'resume' || action === 'rollback' || result.state === 'interrupted')
          await this.readPending(expected);
      }
    } catch (_) {
      if (current()) {
        this.report({ state: 'failed' }, current);
        await this.readPending(expected);
      }
    } finally {
      this.running = false;
      if (current()) this.onBusyChange(this.formOpen);
      else if (this.mounted) this.refresh();
    }
  }
  private report(outcome: LocalRecoveryOutcome, current: () => boolean): void {
    let message = '';
    if (outcome.state === 'exported') message = '恢复包已导出。';
    else if (outcome.state === 'restored') message = '阅读库已恢复。';
    else if (outcome.state === 'rolledBack') message = '已回退到恢复前的阅读库。';
    else if (outcome.state === 'rejected') message = '恢复包未通过校验，请核对口令与文件完整性。';
    else if (outcome.state === 'tooLarge') message = '备份超过恢复包大小限制。';
    else if (outcome.state === 'failed') message = '备份或恢复操作未完成，请重试。';
    if (message.length === 0) return;
    if (outcome.included !== undefined && outcome.missing !== undefined)
      message += `包含原书 ${outcome.included} 本，缺少原书 ${outcome.missing} 本。`;
    this.feedback.show(() => this.getUIContext(), { message }, (): boolean => current() && this.foreground);
  }

  @Builder
  private passwordField(confirmation: boolean, generation: number) {
    ReaderFormField({ editingHost: this.editingHost, scheme: this.scheme, specId: 'sync-credential', password: true,
      text: confirmation ? this.repeat : this.passphrase,
      placeholder: confirmation ? '再次输入恢复包口令' : this.form === 'export' ? '口令（选填，留空不加密）' : '恢复包口令',
      fieldAccessibilityLabel: confirmation ? '再次输入恢复包口令' : '恢复包口令',
      isEditable: this.enabled(generation),
      onTextChange: (value: string): void => {
        if (!this.enabled(generation)) return;
        if (confirmation) this.repeat = value;
        else this.passphrase = value;
      } });
  }

  @Builder
  private actions(generation: number) {
    if (this.preview !== undefined) {
      ReaderRecoveryNotice({ view: { visible: true, canRetry: false, generation,
        message: '恢复包校验完成' } });
      Row({ space: TOK_SPACE_SM }) {
        ReaderButton({ label: '取消', scheme: this.scheme, onAction: (): void => {
          if (!this.enabled(generation)) return;
          this.gateway.clearPreview();
          this.preview = undefined;
          this.passphrase = '';
        } });
        ReaderButton({ label: '恢复…', scheme: this.scheme, primary: true,
          onAction: (): void => this.openForm('apply', generation) });
      }
    } else if (this.pending === 'restore' || this.pending === 'rollback') {
      ReaderRecoveryNotice({ view: { visible: true, canRetry: false, generation,
        message: this.pending === 'restore' ? '本地恢复未完成。' : '本地回退未完成。' } });
      if (this.needsPassword) this.passwordField(false, generation);
      Row({ space: TOK_SPACE_SM }) {
        ReaderButton({ label: this.pending === 'restore' ? '继续恢复' : '继续回退', scheme: this.scheme, primary: true,
          actionEnabled: !this.needsPassword || this.passphrase !== '', onAction: (): void => { void this.perform('resume', generation); } });
        if (this.pending === 'restore') {
          ReaderButton({ label: '回退到恢复前', scheme: this.scheme, actionEnabled: !this.needsPassword || this.passphrase !== '',
            onAction: (): void => this.openForm('rollback', generation) });
        }
      }
    } else {
      if (this.pending === 'system') {
        ReaderRecoveryNotice({ view: { visible: true, canRetry: false, generation,
          message: '系统迁移将在下次启动继续。' } });
      }
      Row({ space: TOK_SPACE_SM }) {
        ReaderButton({ label: '立即备份', scheme: this.scheme, onAction: (): void => this.openForm('export', generation) });
        if (this.pending !== 'system') {
          ReaderButton({ label: '恢复备份', scheme: this.scheme, onAction: (): void => { void this.perform('inspect', generation); } });
        }
      }
    }
  }

  private dismissForm(apply: boolean): void {
    if (this.form === undefined || (apply && !isLocalRecoveryDialogReady(this.form, this.passphrase, this.repeat, this.needsPassword))) return;
    this.confirmOnClose = apply;
    this.formOpen = false;
  }
  private closedForm(): void {
    if (this.form === undefined) return;
    if (this.confirmOnClose) void this.perform(this.form, this.generation);
    else this.cancelForm(this.generation);
    this.confirmOnClose = false;
  }

  @Builder
  private modal() {
    if (this.form !== undefined) {
      ReaderDialogHost({ scheme: this.scheme, overlayChromeToken: 'local-recovery:' + this.generation.toString(),
        overlayChromeOwner: 'local-recovery', overlayChromeRouteGeneration: this.navigationGeneration,
        overlayChromeMountId: this.generation.toString(), overlayChromeAccepts: (): boolean => this.formOpen,
        onDismiss: (): void => this.dismissForm(false),
        content: (width: number, _height: number): void => {
          ReaderDialogSurface({ specId: 'json-import', containerWidthVp: width,
            title: this.form === 'export' ? '立即备份' : this.form === 'apply' ? '恢复本地阅读库' :
              this.form === 'unlock' ? '输入恢复包口令' : '回退未完成的恢复',
            actions: [new DialogActionView('cancel', '取消', 'default', true, true),
              new DialogActionView('confirm', this.form === 'export' ? '确认备份' : this.form === 'apply' ? '确认恢复' :
                this.form === 'rollback' ? '确认回退' : '确认', 'primary',
                this.form !== undefined && isLocalRecoveryDialogReady(this.form, this.passphrase, this.repeat, this.needsPassword))],
            onAction: (action: string): void => this.dismissForm(action === 'confirm'),
            body: (): void => {
              if (this.form === 'export' || this.form === 'unlock') this.passwordField(false, this.generation);
              if (this.form === 'export' && this.passphrase.length > 0) this.passwordField(true, this.generation);
              if (this.form === 'apply') Text('恢复包将替换当前阅读库。导入的联网书源和自动更新需重新启用。');
              if (this.form === 'rollback') Text('将用恢复前的检查点替换当前阅读库。');
            } });
        } });
    }
  }
  private coverOptions(): ContentCoverOptions {
    return { modalTransition: ModalTransition.NONE, backgroundColor: Color.Transparent,
      onWillDismiss: (_action: DismissContentCoverAction): void => this.dismissForm(false),
      onDisappear: (): void => this.closedForm() };
  }

  build() {
    Column({ space: TOK_SPACE_SM }) {
      if (this.showHeading) Text('本地备份');
      if (this.checking || this.running) {
        ReaderPageState({ variant: 'inline', padded: false, message: '正在处理本地备份…', loading: true });
      } else if (this.checkFailed) {
        ReaderPageState({ variant: 'inline', padded: false, title: '恢复状态暂时无法读取', actionLabel: '重试',
          actionGeneration: this.generation, onAction: (generation: number): void => {
            if (this.enabled(generation)) void this.readPending(generation);
          } });
      } else {
        this.actions(this.generation);
      }
      Column().width(0).height(0).accessibilityLevel('no')
        .bindContentCover(this.formOpen, this.modal, this.coverOptions());
    }.width('100%').alignItems(HorizontalAlign.Start);
  }
}
