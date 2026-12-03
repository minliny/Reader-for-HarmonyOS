import { hilog } from '@kit.PerformanceAnalysisKit';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { TOK_BORDER_W, TOK_SPACE_MD, TOK_SPACE_SM, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import { TYPE_APP_ROW_LABEL,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { CategorySection } from '../../../ui/patterns/CategorySection';
import { WebDavSyncClient as SyncGateway } from '../../../app/services/SyncService';

type ConfigAction = 'test' | 'save';

@Component
export struct ReaderWebDavConfigPage {
  @Prop @Watch('onCurrentChanged') current: boolean = false;
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  editingHost: ReaderEditingVisibility | undefined = undefined;
  onBack: () => void = (): void => {};
  onSaved: () => void = (): void => {};
  @StorageLink('readerAppScheme') private scheme: string = 'day';
  @State private url: string = '';
  @State private user: string = '';
  @State private password: string = '';
  @State private backupPassword: string = '';
  @State private directory: string = '';
  @State private allowInsecureTls: boolean = false;
  @State private pendingConfigId: string = '';
  @State private loading: boolean = true;
  @State private active: ConfigAction | undefined = undefined;
  @State private paneOriginX: number = -1;
  @State private paneWidthVp: number = -1;
  private mounted: boolean = false;
  private revision: number = 0;
  private readonly gateway: SyncGateway = new SyncGateway();
  private readonly feedback: ReaderTransientFeedback = new ReaderTransientFeedback();

  aboutToAppear(): void {
    this.mounted = true;
    void this.loadCurrentConfig(++this.revision);
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.revision += 1;
    this.feedback.reset();
    this.password = '';
    this.backupPassword = '';
  }

  private onCurrentChanged(): void {
    if (!this.current) {
      this.feedback.reset();
    }
  }

  private isCurrent(revision: number): boolean {
    return this.mounted && this.current && this.revision === revision;
  }

  private canEdit(): boolean {
    return this.mounted && this.current && !this.loading && this.active === undefined;
  }

  private async loadCurrentConfig(revision: number): Promise<void> {
    this.loading = true;
    try {
      const state = await this.gateway.libraryBackupConfiguration();
      if (!this.mounted || this.revision !== revision) return;
      this.url = state.url;
      this.user = state.user;
      this.directory = state.directory;
      this.allowInsecureTls = state.allowInsecureTls;
      this.pendingConfigId = state.pendingConfigId ?? '';
    } catch (_) {
      // Keep default editable empty fields if config store cannot be read yet.
      hilog.warn(0x5244, 'Reader', 'WebDAV config page load failed; starting with editable form');
    } finally {
      if (this.mounted && this.revision === revision) this.loading = false;
    }
  }

  private showMessage(message: string, current: () => boolean): void {
    this.feedback.show(() => this.getUIContext(), { message }, current);
  }

  private handleBack(): void {
    if (this.active !== undefined) return;
    this.onBack();
  }

  private async runAction(action: ConfigAction): Promise<void> {
    if (!this.canEdit() || this.url.trim().length === 0) return;
    const revision = ++this.revision;
    const current = (): boolean => this.isCurrent(revision);
    this.active = action;
    this.feedback.reset();
    try {
      if (action === 'test') {
        const tested = await this.gateway.testConnection(
          this.url.trim(), this.user.trim(), this.password, this.directory.trim(), current, this.allowInsecureTls);
        if (!current()) return;
        this.active = undefined;
        this.showMessage(tested.ok ? (tested.note ?? 'WebDAV 连接成功') :
          (tested.error ?? 'WebDAV 连接测试失败，请核对地址、账号与密码'), current);
        return;
      }
      const recovering = this.pendingConfigId.length > 0;
      let saved = false;
      let saveError: string | undefined = undefined;
      if (recovering) {
        saved = await this.gateway.resumeLibraryConfiguration(
          this.pendingConfigId, current, this.url, this.user, this.password, this.backupPassword, this.directory);
      } else {
        const result = await this.gateway.saveConfig(
          this.url, this.user, this.password, this.backupPassword, this.directory,
          undefined, current, this.allowInsecureTls);
        saved = result.ok;
        saveError = result.error;
      }
      if (!current()) return;
      this.active = undefined;
      if (saved) {
        this.password = '';
        this.backupPassword = '';
        this.pendingConfigId = '';
        this.onSaved();
      } else {
        this.showMessage(recovering ? '原配置尚未恢复，请核对原服务器信息' : (saveError ?? '保存失败，请核对服务器信息与备份密码'), current);
      }
    } catch (_) {
      if (current()) {
        this.active = undefined;
        this.showMessage('操作未完成，请重试', current);
      }
    }
  }

  @Builder
  private pageHeader() {
    PageBackBar({
      floating: true,
      centered: true,
      elevation: 'floating',
      paneOriginX: this.embeddedWide ? this.paneOriginX : -1,
      paneWidthVp: this.embeddedWide ? this.paneWidthVp : -1,
      showBack: true,
      title: 'WebDAV 配置',
      onBack: (): void => this.handleBack(),
    });
  }

  @Builder
  private stackedField(label: string, text: string, placeholder: string, secret: boolean,
    first: boolean, onChange: (value: string) => void) {
    Column({ space: 6 }) {
      Text(label)
        .width('100%')
        .fontFamily(TYPE_APP_ROW_LABEL.fontFamily)
        .fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
        .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp))
        .fontColor(readerAppColor('TOK_INK', this.scheme));
      ReaderFormField({
        scheme: this.scheme,
        specId: 'sync-credential',
        text,
        placeholder,
        password: secret,
        editingHost: this.editingHost,
        fieldAccessibilityLabel: label,
        isEditable: this.canEdit(),
        onTextChange: onChange,
      });
    }
      .width('100%')
      .padding({ top: TOK_SPACE_SM, bottom: TOK_SPACE_SM, left: TOK_SPACE_MD, right: TOK_SPACE_MD })
      .alignItems(HorizontalAlign.Start)
      .border({ width: { top: first ? 0 : TOK_BORDER_W }, color: readerAppColor('TOK_ROW_DIVIDER', this.scheme) });
  }

  @Builder
  private loadingState() {
    ReaderPageState({
      variant: 'inline',
      padded: false,
      loading: true,
      title: '正在读取…',
    });
  }

  @Builder
  private pageContent() {
    Column({ space: TOK_SPACE_MD }) {
      CategorySection({ title: '' }) {
        if (this.loading) {
          Column() { this.loadingState(); }.width('100%').padding(TOK_SPACE_MD);
        } else {
          this.stackedField('服务器地址', this.url, 'https://dav.example.com/dav', false, true,
            (value: string): void => { if (this.canEdit()) this.url = value; });
          this.stackedField('账号', this.user, 'name@example.com', false, false,
            (value: string): void => { if (this.canEdit()) this.user = value; });
          this.stackedField('密码', this.password, '应用密码或登录密码', true, false,
            (value: string): void => { if (this.canEdit()) this.password = value; });
          this.stackedField('备份密码', this.backupPassword, '用于加密书库与原书', true, false,
            (value: string): void => { if (this.canEdit()) this.backupPassword = value; });
          this.stackedField('备份目录', this.directory, '/Reader', false, false,
            (value: string): void => { if (this.canEdit()) this.directory = value; });
          ReaderFormRow({
            label: '信任自签证书',
            actionEnabled: this.canEdit(),
            onLabelAction: (): void => { if (this.canEdit()) this.allowInsecureTls = !this.allowInsecureTls; },
          }) {
            ReaderToggle({
              value: this.allowInsecureTls,
              specId: 'standard-toggle',
              accessibilityLabel: '信任自签证书',
              actionEnabled: this.canEdit(),
              onToggle: (value: boolean): void => {
                if (this.canEdit()) this.allowInsecureTls = value;
              },
            });
          }
          Row({ space: TOK_SPACE_XS }) {
            ReaderButton({
              scheme: this.scheme,
              variant: 'tonal',
              label: this.active === 'test' ? '测试中…' : '测试连接',
              layout: 'equal',
              actionEnabled: this.canEdit() && this.url.trim().length > 0,
              onAction: (): void => { void this.runAction('test'); },
            });
            ReaderButton({
              scheme: this.scheme,
              variant: 'primary',
              label: this.active === 'save' ? '保存中…' : '保存',
              layout: 'equal',
              actionEnabled: this.canEdit() && this.url.trim().length > 0,
              onAction: (): void => { void this.runAction('save'); },
            });
          }
            .width('100%')
            .padding(TOK_SPACE_MD)
            .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_ROW_DIVIDER', this.scheme) });
        }
      }
    }.width('100%');
  }

  build() {
    ReaderStandardPage({
      floatingHeader: true,
      embeddedWide: this.embeddedWide,
      headerTopSafeInset: this.headerTopSafeInset,
      editingHost: this.editingHost,
      variant: 'settingsGeneral',
      header: (): void => { this.pageHeader(); },
      content: (): void => { this.pageContent(); },
    }).onAreaChange((_old: Area, next: Area): void => {
      const originX = readerPageAreaLength(next.globalPosition.x);
      const width = readerPageAreaLength(next.width);
      if (Number.isFinite(originX)) this.paneOriginX = originX;
      if (Number.isFinite(width) && width > 0) this.paneWidthVp = width;
    });
  }
}
