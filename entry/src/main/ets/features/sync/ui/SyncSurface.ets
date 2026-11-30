import { ReaderPageScaffold } from '../../../ui/layout/ReaderPageScaffold';
import { readerEmptyPageGeometry } from '../../../ui/layout/ReaderPageGeometry';
import { ReaderFrameStyle, readerFrameStyle } from '../../../ui/layout/ReaderFrameStyle';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { SyncPage } from './SyncPage';
import { SyncPresentation } from '../presentation/SyncPresentation';
import { TYPE_APP_ROW_DETAIL } from '../../../ui/foundation/ReaderTypography';

@Component
export struct SyncSurface {
  @StorageLink('readerAppScheme') private scheme: string = 'day';
  @ObjectLink presentation: SyncPresentation;
  @Prop expandedLayout: boolean = false;
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop identity: string = '';
  onBack: () => void = (): void => {};

  build() {
    if (this.presentation.ready) {
      SyncPage({
        snapshot: this.presentation.snapshot,
        expandedLayout: this.expandedLayout,
        embeddedWide: this.embeddedWide,
        headerTopSafeInset: this.headerTopSafeInset,
        isOpeningCurrent: (): boolean => this.presentation.operations(this.identity) !== undefined,
        onBack: (): void => { if (this.presentation.operations(this.identity) !== undefined) this.onBack(); },
        onReloadConfiguration: (): void => this.presentation.operations(this.identity)?.open(),
        onReconcile: (expected: number): void => this.presentation.operations(this.identity)?.reconcile(expected),
        onSkipBackupRetention: (expected: number): void => this.presentation.operations(this.identity)?.skipBackupRetention(expected),
        onContinueConfigSave: (expected: number, url: string, user: string, pass: string, backupPass: string, directory: string): void =>
          this.presentation.operations(this.identity)?.continueConfigSave(expected, url, user, pass, backupPass, directory),
        onSaveConfig: (url: string, user: string, pass: string, backupPass: string, path: string): void =>
          this.presentation.operations(this.identity)?.saveConfig(url, user, pass, backupPass, path),
        onTestConnection: (url: string, user: string, pass: string, path: string): void =>
          this.presentation.operations(this.identity)?.testConnection(url, user, pass, path),
        onTriggerBackup: (): void => this.presentation.operations(this.identity)?.triggerBackup(),
        onRestoreLatest: (): void => this.presentation.operations(this.identity)?.restoreLatest(),
        onResolveRestore: (overwriteLocal: boolean, transactionId: string): void =>
          this.presentation.operations(this.identity)?.resolveRestore(overwriteLocal, transactionId),
      });
    } else {
      ReaderPageScaffold({ frameStyle: this.preparingFrame(), geometry: readerEmptyPageGeometry(),
        content: (): void => { this.preparingContent(); } });
    }
  }

  private preparingFrame(): ReaderFrameStyle {
    const pageBackground = readerAppColor('TOK_PAPER', this.scheme);
    return readerFrameStyle({ backgroundColor: pageBackground,
      headerBackground: readerAppColor('TOK_SURFACE_SOLID', this.scheme), footerBackground: pageBackground });
  }

  @Builder
  private preparingContent() {
    Column() {
      Text('正在读取安全配置…')
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
        .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(`${TYPE_APP_ROW_DETAIL.lineHeightFp ?? 18}fp`)
        .fontColor(readerAppColor('TOK_MUTED', this.scheme));
    }
    .width('100%').height('100%').justifyContent(FlexAlign.Center);
  }
}
