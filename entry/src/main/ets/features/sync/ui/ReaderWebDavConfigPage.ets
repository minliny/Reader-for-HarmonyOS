import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderSecondaryChrome } from '../../../ui/chrome/ReaderSecondaryChrome';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerLineHeightFp, TYPE_SYNC_ROW_LABEL } from '../../../ui/foundation/ReaderTypography';
import { TOK_BORDER_W, TOK_SPACE_MD, TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import type { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { CategorySection } from '../../../ui/patterns/CategorySection';
import { SyncGateway } from '../application/SyncGateway';
import { canReuseSavedWebDavBackupPassword, type SyncTestResult } from '../application/SyncWebDavCodec';

interface TestConnectionRaceResult {
  cancelled: boolean;
  notify: boolean;
  cancelledRevision?: number;
  result?: SyncTestResult;
}

@Component
export struct ReaderWebDavConfigPage {
  @Prop current: boolean = false;
  // Immutable per destination instance so rapid re-entry never overwrites a retiring page's identity.
  opening: number = 0;
  isOpeningCurrent: (opening: number) => boolean = (_opening: number): boolean => this.current;
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  editingHost: ReaderEditingVisibility | undefined;
  onBack: () => void = (): void => {};
  onSaved: () => void = (): void => {};
  onBusy: (busy: boolean, abortable?: boolean, opening?: number) => void =
    (_busy: boolean, _abortable?: boolean, _opening?: number): void => {};
  @State private busy: boolean = false;
  @State private busyAbortable: boolean = false;
  private busyOwned: boolean = false;
  @State private paneOriginX: number = -1;
  @State private paneWidthVp: number = -1;

  aboutToDisappear(): void {
    const shouldRelease = this.isOpeningCurrent(this.opening) && this.busyOwned;
    this.busy = false;
    this.busyAbortable = false;
    this.busyOwned = false;
    if (shouldRelease) {
      this.onBusy(false, false, this.opening);
    }
  }

  @Builder
  private header() {
    PageBackBar({ floating: true, centered: true, showBack: true, title: 'WebDAV 配置',
      secondaryChrome: this.secondaryChrome, embeddedWide: this.embeddedWide,
      paneOriginX: this.embeddedWide ? this.paneOriginX : -1,
      paneWidthVp: this.embeddedWide ? this.paneWidthVp : -1,
      onBack: (): void => {
        if (this.current && this.isOpeningCurrent(this.opening) && (!this.busy || this.busyAbortable)) this.onBack();
      } });
  }

  @Builder
  private content() {
    CategorySection({ title: 'WebDAV 配置' }) {
      WebDavConfigurationForm({ formActive: this.current && this.isOpeningCurrent(this.opening), editingHost: this.editingHost,
        onBusy: (busy: boolean, abortable?: boolean): void => {
          this.busy = busy;
          this.busyAbortable = abortable === true;
          this.busyOwned = busy;
          this.onBusy(busy, abortable, this.opening);
        },
        onSaved: (): void => { if (this.isOpeningCurrent(this.opening)) this.onSaved(); } });
    }
  }

  build() {
    ReaderStandardPage({ floatingHeader: true, embeddedWide: this.embeddedWide, secondaryChrome: this.secondaryChrome,
      headerTopSafeInset: this.headerTopSafeInset, editingHost: this.editingHost, variant: 'settingsGeneral',
      header: (): void => { this.header(); }, content: (): void => { this.content(); },
    }).onAreaChange((_old: Area, next: Area): void => {
      this.paneOriginX = readerPageAreaLength(next.globalPosition.x);
      this.paneWidthVp = readerPageAreaLength(next.width);
    });
  }
}

@Component
struct WebDavConfigFieldRow {
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop placeholder: string = '';
  @Prop value: string = '';
  @Prop secret: boolean = false;
  @Prop isEditable: boolean = true;
  @Prop showTopDivider: boolean = true;
  editingHost: ReaderEditingVisibility | undefined = undefined;
  onValueChange: (value: string) => void = (_value: string): void => {};

  build() {
    Column({ space: TOK_SPACE_SM }) {
      Text(this.label)
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .fontFamily(TYPE_SYNC_ROW_LABEL.fontFamily)
        .fontWeight(TYPE_SYNC_ROW_LABEL.fontWeight)
        .fontSize(TYPE_SYNC_ROW_LABEL.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_SYNC_ROW_LABEL.lineHeightFp, TYPE_SYNC_ROW_LABEL.fontSizeFp))
        .halfLeading(true);
      ReaderFormField({ scheme: this.scheme, specId: 'sync-credential', editingHost: this.editingHost,
        text: this.value, placeholder: this.placeholder, password: this.secret,
        fieldAccessibilityLabel: this.label, isEditable: this.isEditable,
        onTextChange: (text: string): void => { if (this.isEditable) this.onValueChange(text); } });
    }
    .padding(TOK_SPACE_MD).width('100%').alignItems(HorizontalAlign.Start)
    .border({
      width: { top: this.showTopDivider ? TOK_BORDER_W : 0 },
      color: readerAppColor('TOK_ROW_DIVIDER', this.scheme),
    });
  }
}

@Component
export struct WebDavConfigurationForm {
  @Prop @Watch('retire') formActive: boolean = true;
  @Prop inline: boolean = false;
  editingHost: ReaderEditingVisibility | undefined;
  onSaved: () => void = (): void => {};
  onCancel: () => void = (): void => {};
  onBusy: (busy: boolean, abortable?: boolean) => void = (_busy: boolean, _abortable?: boolean): void => {};
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @State private url: string = '';
  @State private user: string = '';
  @State private savedUrl: string = '';
  @State private savedUser: string = '';
  @State private hasSavedBackupPassword: boolean = false;
  @State private password: string = '';
  @State private backupPassword: string = '';
  @State private directory: string = '';
  @State private allowInsecureTls: boolean = false;
  @State private pendingId: string = '';
  @State private originalRequired: boolean = false;
  @State private loading: boolean = true;
  @State private action: 'test' | 'save' | undefined = undefined;
  private mounted: boolean = false;
  private revision: number = 0;
  private busyOwned: boolean = false;
  private cancelPendingTest: ((notify: boolean, cancelledRevision?: number) => void) | undefined = undefined;
  private readonly gateway: SyncGateway = new SyncGateway();
  private readonly feedback: ReaderTransientFeedback = new ReaderTransientFeedback();

  aboutToAppear(): void { this.mounted = true; if (this.formActive) void this.load(++this.revision); }
  aboutToDisappear(): void { this.mounted = false; this.retire(); }

  private publishBusy(busy: boolean, abortable: boolean = false): void {
    this.busyOwned = busy;
    this.onBusy(busy, abortable);
  }

  private retire(): void {
    if (this.mounted && this.formActive) { void this.load(++this.revision); return; }
    this.revision++;
    this.cancelPendingTest?.(false);
    this.cancelPendingTest = undefined;
    this.loading = false;
    this.action = undefined;
    this.savedUrl = '';
    this.savedUser = '';
    this.hasSavedBackupPassword = false;
    this.password = '';
    this.backupPassword = '';
    this.feedback.reset();
    if (this.busyOwned) {
      this.publishBusy(false, false);
    }
  }

  private current(revision: number): boolean { return this.mounted && this.formActive && this.revision === revision; }

  private async load(revision: number): Promise<void> {
    this.loading = true;
    this.publishBusy(true, false);
    this.savedUrl = '';
    this.savedUser = '';
    this.hasSavedBackupPassword = false;
    try {
      const config = await this.gateway.library.libraryBackupConfiguration();
      if (this.current(revision)) {
        this.url = config.url;
        this.user = config.user;
        this.savedUrl = config.url;
        this.savedUser = config.user;
        this.hasSavedBackupPassword = config.url.length > 0 && !config.backupPasswordMissing;
        this.directory = config.directory;
        this.allowInsecureTls = config.allowInsecureTls;
        this.pendingId = config.pendingConfigId ?? '';
        this.originalRequired = config.configNeedsOriginal === true;
      }
    } catch (_) {
      // Empty credentials remain editable when the configured values cannot be read.
    } finally {
      if (this.current(revision)) {
        this.loading = false;
        this.publishBusy(false, false);
      }
    }
  }

  private ready(): boolean { return this.current(this.revision) && !this.loading && this.action === undefined; }

  private backupPasswordPlaceholder(): string {
    return canReuseSavedWebDavBackupPassword(
      this.url,
      this.user,
      this.savedUrl,
      this.savedUser,
      this.hasSavedBackupPassword,
    )
      ? '留空保持原备份密码'
      : '必填，用于加密备份';
  }

  cancelTest(): void {
    if (!this.mounted || this.action !== 'test') return;
    const cancelledRevision = ++this.revision;
    this.action = undefined;
    const notify = this.cancelPendingTest;
    this.cancelPendingTest = undefined;
    this.publishBusy(false, false);
    notify?.(true, cancelledRevision);
  }

  private async submit(action: 'test' | 'save'): Promise<void> {
    if (!this.ready() || (this.url.trim().length === 0 &&
      (action === 'test' || this.pendingId.length === 0 || this.originalRequired))) return;
    const revision = ++this.revision;
    const current = (): boolean => this.current(revision);
    this.action = action;
    this.publishBusy(true, action === 'test');
    this.feedback.reset();
    let saved = false;
    let message = '操作未完成，请重试';
    let testCancelled = false;
    let cancelFn: ((notify: boolean, cancelledRevision?: number) => void) | undefined = undefined;
    try {
      if (action === 'test') {
        const cancelGate = new Promise<TestConnectionRaceResult>((resolve: (value: TestConnectionRaceResult) => void): void => {
          cancelFn = (notify: boolean, cancelledRevision?: number): void => resolve({ cancelled: true, notify, cancelledRevision });
          this.cancelPendingTest = cancelFn;
        });
        const work: Promise<TestConnectionRaceResult> = this.gateway.testConnection(
          this.url, this.user, this.password, this.directory, current, this.allowInsecureTls,
        ).then(
          (result: SyncTestResult): TestConnectionRaceResult => ({ cancelled: false, notify: false, result }),
          (): TestConnectionRaceResult => ({ cancelled: false, notify: false, result: { ok: false, error: '操作未完成，请重试' } }),
        );
        const settled = await Promise.race<TestConnectionRaceResult>([work, cancelGate]);
        if (this.cancelPendingTest === cancelFn) this.cancelPendingTest = undefined;
        if (settled.cancelled) {
          testCancelled = true;
          const cancelledRevision = settled.cancelledRevision;
          if (settled.notify && cancelledRevision !== undefined && this.current(cancelledRevision)) {
            this.feedback.show(() => this.getUIContext(), { message: '已取消连接测试' },
              (): boolean => this.current(cancelledRevision));
          }
          return;
        }
        message = settled.result?.note ?? settled.result?.error ?? message;
      } else if (this.pendingId.length > 0) {
        saved = await this.gateway.resumeLibraryConfiguration(this.pendingId, current, this.url, this.user,
          this.password, this.backupPassword, this.directory, this.allowInsecureTls);
        message = '原配置尚未恢复，请核对原服务器信息';
      } else {
        const result = await this.gateway.saveConfig(this.url, this.user, this.password, this.backupPassword,
          this.directory, undefined, current, this.allowInsecureTls);
        saved = result.ok;
        message = result.error ?? message;
      }
    } catch (_) {
      if (cancelFn !== undefined && this.cancelPendingTest === cancelFn) this.cancelPendingTest = undefined;
      // Only the current form is allowed to report this result.
    }
    if (testCancelled || !current()) return;
    this.action = undefined;
    this.publishBusy(false, false);
    if (saved) {
      this.password = '';
      this.backupPassword = '';
      this.pendingId = '';
      this.onSaved();
    } else this.feedback.show(() => this.getUIContext(), { message }, current);
  }

  build() {
    Column() {
      if (this.loading) {
        ReaderPageState({ variant: 'inline', loading: true, padded: true, title: '正在读取安全配置…' });
      } else {
        WebDavConfigFieldRow({ scheme: this.scheme, label: '服务器地址', placeholder: 'https://dav.example.com',
          value: this.url, secret: false, isEditable: this.ready(), showTopDivider: false, editingHost: this.editingHost,
          onValueChange: (value: string): void => {
            if (value.trim() !== this.url.trim()) this.allowInsecureTls = false;
            this.url = value;
          } });
        WebDavConfigFieldRow({ scheme: this.scheme, label: '账号', placeholder: '请输入账号',
          value: this.user, secret: false, isEditable: this.ready(), editingHost: this.editingHost,
          onValueChange: (value: string): void => { this.user = value; } });
        WebDavConfigFieldRow({ scheme: this.scheme, label: '密码', placeholder: '请输入密码',
          value: this.password, secret: true, isEditable: this.ready(), editingHost: this.editingHost,
          onValueChange: (value: string): void => { this.password = value; } });
        WebDavConfigFieldRow({ scheme: this.scheme, label: '备份密码', placeholder: this.backupPasswordPlaceholder(),
          value: this.backupPassword, secret: true, isEditable: this.ready(), editingHost: this.editingHost,
          onValueChange: (value: string): void => { this.backupPassword = value; } });
        WebDavConfigFieldRow({ scheme: this.scheme, label: '备份目录', placeholder: '例如 /Reader',
          value: this.directory, secret: false, isEditable: this.ready(), editingHost: this.editingHost,
          onValueChange: (value: string): void => { this.directory = value; } });
        ReaderFormRow({ label: '信任自签证书', actionEnabled: this.ready(),
          onLabelAction: (): void => { if (this.ready()) this.allowInsecureTls = !this.allowInsecureTls; } }) {
          ReaderToggle({ value: this.allowInsecureTls, specId: 'standard-toggle', accessibilityLabel: '信任自签证书',
            inputIdentity: `webdav-config-tls:${this.revision}`,
            actionEnabled: this.ready(), onToggle: (value: boolean): void => { if (this.ready()) this.allowInsecureTls = value; } });
        }
        Row({ space: TOK_SPACE_SM }) {
          if (this.inline) {
            ReaderButton({ scheme: this.scheme, variant: 'subtle', label: '取消',
              actionEnabled: this.ready() || this.action === 'test',
              onAction: (): void => { if (this.action === 'test') this.cancelTest(); this.onCancel(); } });
          }
          ReaderButton({ scheme: this.scheme, variant: 'tonal', layout: 'equal',
            label: this.action === 'test' ? '取消测试' : '测试连接',
            actionEnabled: this.action === 'test' || (this.ready() && this.url.trim().length > 0),
            onAction: (): void => { if (this.action === 'test') this.cancelTest(); else void this.submit('test'); } });
          ReaderButton({ scheme: this.scheme, variant: 'primary', layout: 'equal',
            label: this.action === 'save' ? '保存中…' : this.pendingId.length > 0 ? '续办原配置' : '保存',
            actionEnabled: this.ready() && (this.url.trim().length > 0 || (this.pendingId.length > 0 && !this.originalRequired)),
            onAction: (): void => { void this.submit('save'); } });
        }.width('100%').padding(TOK_SPACE_MD);
      }
    }.width('100%');
  }
}
