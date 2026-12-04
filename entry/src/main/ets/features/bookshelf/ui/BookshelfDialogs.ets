import type { LocalImportBatch, LocalImportItem } from '../../../common/LocalBookImportContracts';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { ReaderDialogSurface, DialogActionView } from '../../../ui/surfaces/ReaderDialogSurface';
import type { BookGroup } from '../application/BookshelfManagementIntentStore';
import { type BookRemovalDialogPresentation, type BookRemovalDialogHandle, BookshelfGroupPresentation,
  BookshelfMutationPresentation } from '../presentation/BookshelfPresentations';
import type { LocalImportDialogState } from '../application/BookshelfFlowGateway';
export type { LocalImportDialogState } from '../application/BookshelfFlowGateway';

@Component
export struct BookRemovalDialogHost {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  presentation?: BookRemovalDialogPresentation = undefined;
  @State private id = 0;
  @State private message = '';
  private detach?: () => void = undefined;

  aboutToAppear(): void {
    this.detach = this.presentation?.attach((message: string, id: number): BookRemovalDialogHandle => {
      const handle: BookRemovalDialogHandle = {
        open: (): void => { this.id = id; this.message = message; },
        close: (): boolean => {
          if (this.id === id) this.id = 0;
          return true;
        },
      };
      return handle;
    });
  }
  aboutToDisappear(): void { this.detach?.(); this.detach = undefined; }
  @Builder
  private dialog(id: number) {
    ReaderDialogHost({ scheme: this.scheme, overlayChromeToken: `book-removal:${id}`, overlayChromeOwner: 'book-removal',
      overlayChromeMountId: id.toString(), overlayChromeAccepts: (): boolean => this.id === id,
      onDismiss: (): void => { this.presentation?.dismiss(id); },
      content: (width: number, _height: number): void => {
        ReaderDialogSurface({ specId: 'book-removal', containerWidthVp: width, title: '移出书架',
          actions: [new DialogActionView('cancel', '取消', 'default', true, true),
            new DialogActionView('confirm', '移除', 'danger')],
          onAction: (action: string): void => {
            if (action === 'confirm') this.presentation?.confirm(id);
            else this.presentation?.dismiss(id);
          }, body: (): void => { Text(this.message).fontColor(readerAppColor('TOK_MESSAGE_MUTED', this.scheme)); } });
      },
    }).onDisAppear((): void => this.presentation?.nativeDismissed(id));
  }

  build() {
    if (this.id !== 0) {
      ForEach([this.id], (id: number): void => { this.dialog(id); }, (id: number): string => id.toString());
    }
  }
}

@Component
export struct BookshelfGroupDialog {
  @ObjectLink presentation: BookshelfGroupPresentation;
  @Prop recoveryTop: number = 0;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerAppForeground') private foreground: boolean = true;
  isInputAllowed?: () => boolean = undefined;

  private current(identity: string): boolean {
    return this.foreground && this.presentation.identity === identity && (this.isInputAllowed?.() ?? true);
  }
  private assign(identity: string, name: string): void {
    if (this.current(identity) && !this.presentation.assigning && !this.presentation.snapshot.busy &&
      this.presentation.snapshot.mutationBlocked !== true) void this.presentation.assignGroup(identity, name);
  }
  @Builder
  private choices(identity: string, expected: number) {
    Column({ space: TOK_SPACE_SM }) {
      ReaderRecoveryNotice({ view: this.presentation.recovery(expected), actionLabel: '核对分组',
        busy: this.presentation.snapshot.busy,
        secondaryActionLabel: this.presentation.canContinue(expected) ? '继续原分组操作' : '',
        onReconcile: (generation: number): void => {
          if (this.current(identity)) this.presentation.reconcile(identity, generation);
        }, onSecondaryAction: (generation: number): void => {
          if (this.current(identity)) this.presentation.reconcile(identity, generation, true);
        } });
      ReaderButton({ label: '默认', layout: 'full', scheme: this.scheme, selectionSemantic: true,
        focusId: `reader-shelf-group:${identity}:default`, primary: this.presentation.currentGroup() === '',
        actionEnabled: !this.presentation.assigning && !this.presentation.snapshot.busy && !this.presentation.snapshot.mutationBlocked,
        onAction: (): void => this.assign(identity, '') });
      ForEach(this.presentation.snapshot.data.groups, (group: BookGroup): void => {
        ReaderButton({ label: group.groupName, layout: 'full', scheme: this.scheme, primary: this.presentation.currentGroup() === group.groupName,
          actionEnabled: !this.presentation.assigning && !this.presentation.snapshot.busy && !this.presentation.snapshot.mutationBlocked,
          onAction: (): void => this.assign(identity, group.groupName) });
      }, (group: BookGroup): string => group.groupId.toString());
    }.width('100%');
  }
  build() {
    if (this.presentation.identity.length > 0) {
      ForEach([this.presentation.identity], (identity: string): void => {
        ReaderDialogHost({ scheme: this.scheme, overlayChromeToken: `bookshelf-group:${identity}`,
          overlayChromeOwner: 'bookshelf-group', overlayChromeMountId: identity,
          overlayChromeAccepts: (): boolean => this.presentation.identity === identity,
          onDismiss: (): void => { if (this.current(identity)) this.presentation.dismiss(identity); },
          content: (width: number, _height: number): void => {
            ReaderDialogSurface({ specId: 'shelf-group', containerWidthVp: width, title: '编辑分组', showCloseButton: true,
              nativeId: `reader-shelf-group:${identity}:card`, closeNativeId: `reader-shelf-group:${identity}:close`,
              onClose: (): void => { if (this.current(identity)) this.presentation.dismiss(identity); },
              body: (): void => { this.choices(identity, this.presentation.snapshot.receipt?.facts.generation ?? 0); } });
          } });
      }, (identity: string): string => identity);
    }
  }
}

@Component
export struct LocalImportDialog {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerAppForeground') private foreground: boolean = true;
  @Prop state: LocalImportDialogState;
  @Prop batch?: LocalImportBatch = undefined;
  @Prop reduceMotion: boolean = false;
  @Prop failureMessage: string = '';
  @Prop selectionEnabled: boolean = true;
  @Prop embeddedPreview: boolean = false;
  @Prop selectionBlockedMessage: string = '';
  @Prop originalPending: boolean = false;
  @Prop recovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  onReconcile: (generation: number) => void = (_generation: number): void => {};
  onSelectFiles: (mayOpenPicker: () => boolean) => void = (_mayOpenPicker: () => boolean): void => {};
  onClose: () => void = (): void => {};
  private mounted = false;
  private selected = false;

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void { this.mounted = false; }
  private canClose(): boolean { return this.state === 'fileSelection' || this.state === 'result'; }
  private actions(): DialogActionView[] {
    if (this.state === 'fileSelection') return [new DialogActionView('close', '取消'), new DialogActionView('choose', '选择文件', 'primary',
      this.selectionEnabled && this.foreground, true, 'reader-local-import-file-selection')];
    if (this.state === 'result') return [new DialogActionView('close', '完成', 'primary', true, true)];
    return [];
  }
  private action(id: string): void {
    if (!this.mounted || !this.foreground) return;
    if (id === 'close' && this.canClose()) this.onClose();
    if (id !== 'choose' || this.state !== 'fileSelection' || !this.selectionEnabled || this.selected) return;
    this.selected = true;
    try {
      this.onSelectFiles((): boolean => this.mounted && this.foreground && this.selectionEnabled &&
        (this.state === 'fileSelection' || this.state === 'pickerOpening'));
    } finally { this.selected = false; }
  }

  @Builder
  private message() {
    Column({ space: TOK_SPACE_SM }) {
      if (this.state === 'pickerOpening' || this.state === 'importing') {
        ReaderPageState({ variant: 'inline', padded: false, loading: true,
          message: this.state === 'pickerOpening' ? '正在打开文件选择器…' : '正在导入书籍…' });
      } else if (this.state === 'result' && this.batch !== undefined) {
        Text(`已导入 ${this.batch.imported} 本 · 未导入 ${this.batch.failed} 本`).fontColor(readerAppColor('TOK_INK', this.scheme));
        ForEach(this.batch.items, (item: LocalImportItem): void => {
          Column() {
            Text(item.fileName).fontColor(readerAppColor('TOK_MUTED', this.scheme));
            Text(item.failure?.message ?? (item.disposition === 'existing' ? '已在书架' : '新增成功'))
              .fontColor(readerAppColor('TOK_MUTED', this.scheme));
          }.width('100%').alignItems(HorizontalAlign.Start);
        });
      } else Text('选择 TXT 或 EPUB 文件，每次最多 50 个。').fontColor(readerAppColor('TOK_MUTED', this.scheme));
      if (this.failureMessage.length > 0 || this.selectionBlockedMessage.length > 0) {
        ReaderPageState({ variant: 'inline', padded: false,
          message: this.failureMessage.length > 0 ? this.failureMessage : this.selectionBlockedMessage });
      }
      ReaderRecoveryNotice({ view: this.recovery, actionLabel: '核对导入', onReconcile: this.onReconcile });
    }.width('100%').alignItems(HorizontalAlign.Start);
  }

  @Builder
  private card(width: number) {
    ReaderDialogSurface({ specId: 'local-import', containerWidthVp: width, title: this.state === 'result' ? '导入完成' : '导入本地书籍',
      closeNativeId: 'reader-local-import-close',
      actions: this.actions(), showCloseButton: this.canClose(), onClose: this.onClose,
      onAction: (id: string): void => this.action(id), body: (): void => { this.message(); } });
  }
  build() {
    if (this.embeddedPreview) this.card(360);
    else {
      ReaderDialogHost({ scheme: this.scheme, dismissible: this.canClose(), overlayChromeToken: 'local-import',
        overlayChromeOwner: 'local-import', overlayChromeMountId: 'local-import', overlayChromeAccepts: (): boolean => this.mounted,
        onDismiss: (): void => { if (this.canClose()) this.onClose(); },
        content: (width: number, _height: number): void => { this.card(width); } });
    }
  }
}

@Component
export struct BookshelfImportScene {
  @ObjectLink presentation: BookshelfMutationPresentation;
  @Prop navigation: number = 0;
  @Prop reduceMotion: boolean = false;
  canRestoreFocus: () => boolean = (): boolean => false;

  build() {
    if (this.presentation.snapshot.importPresentation !== undefined) {
      ForEach([this.presentation.snapshot.importIdentity], (identity: number): void => {
        this.dialog(identity, this.navigation);
      }, (identity: number): string => identity.toString());
    }
  }
  @Builder
  private dialog(identity: number, navigation: number) {
    LocalImportDialog({ state: this.presentation.snapshot.importPresentation?.state ?? 'fileSelection',
      batch: this.presentation.snapshot.importPresentation?.batch, reduceMotion: this.reduceMotion,
      failureMessage: this.presentation.snapshot.importFailureMessage, selectionEnabled: this.presentation.importBlockMessage() === '',
      selectionBlockedMessage: this.presentation.importBlockMessage(), recovery: this.presentation.importRecovery(),
      originalPending: this.presentation.snapshot.action === 'import' && this.presentation.hasUnknownWrite(),
      onReconcile: (generation: number): void => { void this.presentation.reconcile(generation, identity, navigation); },
      onSelectFiles: (mayOpenPicker: () => boolean): void => { void this.presentation.selectImport(identity, navigation, mayOpenPicker); },
      onClose: (): void => this.presentation.dismissImport(identity, navigation) });
  }
}
