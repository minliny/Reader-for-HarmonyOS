import type { LocalImportBatch, LocalImportItem } from '../../../common/LocalBookImportContracts';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { ReaderDialogSurface, DialogActionView } from '../../../ui/surfaces/ReaderDialogSurface';
import type { BookGroup } from '../application/BookshelfManagementIntentStore';
import { BookRemovalDialogPresentation, type BookRemovalOpening, BookshelfManagementPresentation,
  BookshelfMutationPresentation } from '../presentation/BookshelfPresentations';
import type { LocalImportDialogState } from '../application/BookshelfFlowGateway';
export type { LocalImportDialogState } from '../application/BookshelfFlowGateway';

interface BookshelfDialogWidth {
  width: number;
}

@Component
struct BookRemovalDialogItem {
  @Prop scheme: string = 'day';
  @Prop opening: BookRemovalOpening;
  @ObjectLink presentation: BookRemovalDialogPresentation;

  @Builder
  private dialogBody() {
    Text(this.opening.message).fontColor(readerAppColor('TOK_MESSAGE_MUTED', this.scheme));
  }

  @Builder
  private dialogSurface($$: BookshelfDialogWidth) {
    ReaderDialogSurface({
      specId: 'book-removal',
      containerWidthVp: $$.width,
      title: '移出书架',
      actions: [new DialogActionView('cancel', '取消', 'default', true, true), new DialogActionView('confirm', '移除', 'danger')],
      onAction: (action: string): void => {
        if (action === 'confirm') this.presentation.confirm(this.opening.id);
        else this.presentation.dismiss(this.opening.id);
      },
      body: (): void => { this.dialogBody(); },
    });
  }

  build() {
    ReaderDialogHost({
      scheme: this.scheme,
      overlayChromeToken: `book-removal:${this.opening.id}`,
      overlayChromeOwner: 'book-removal',
      overlayChromeMountId: String(this.opening.id),
      overlayChromeAccepts: (): boolean => this.presentation.opening?.id === this.opening.id,
      onDismiss: (): void => { this.presentation.dismiss(this.opening.id); },
      content: (width: number, _height: number): void => { this.dialogSurface({ width }); },
    }).onDisAppear((): void => { this.presentation.dismiss(this.opening.id); });
  }
}

@Component
export struct BookRemovalDialogHost {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @ObjectLink presentation: BookRemovalDialogPresentation;

  build() {
    if (this.presentation.opening !== undefined) {
      ForEach([this.presentation.opening], (opening: BookRemovalOpening): void => {
        BookRemovalDialogItem({ scheme: this.scheme, opening, presentation: this.presentation });
      }, (opening: BookRemovalOpening): string => String(opening.id));
    }
  }
}

@Component
struct BookshelfGroupDialogCard {
  @ObjectLink presentation: BookshelfManagementPresentation;
  @Prop containerWidthVp: number = 0;
  @Prop identity: string = '';
  @Prop scheme: string = 'day';
  @Prop foreground: boolean = true;
  isInputAllowed?: () => boolean = undefined;

  private current(): boolean {
    return this.foreground && this.presentation.groupIdentity === this.identity && (this.isInputAllowed?.() ?? true);
  }

  @Builder
  private choice(name: string) {
    ReaderButton({
      label: name === '' ? '默认' : name,
      layout: 'full',
      scheme: this.scheme,
      selectionSemantic: true,
      focusId: name === '' ? `reader-shelf-group:${this.identity}:default` : '',
      primary: this.presentation.currentGroup() === name,
      actionEnabled: this.current() && !this.presentation.assigning &&
        !this.presentation.snapshot.busy && !this.presentation.snapshot.mutationBlocked,
      onAction: (): void => { if (this.current()) void this.presentation.assignGroup(this.identity, name); },
    });
  }

  @Builder
  private choices() {
    Column({ space: TOK_SPACE_SM }) {
      ReaderRecoveryNotice({
        view: this.presentation.recovery(this.presentation.snapshot.receipt?.facts.generation ?? 0),
        actionLabel: '核对分组',
        busy: this.presentation.snapshot.busy,
        secondaryActionLabel: this.presentation.canContinue(this.presentation.snapshot.receipt?.facts.generation ?? 0) ? '继续原分组操作' : '',
        onReconcile: (generation: number): void => {
          if (this.current()) this.presentation.reconcile(this.identity, generation);
        },
        onSecondaryAction: (generation: number): void => {
          if (this.current()) this.presentation.reconcile(this.identity, generation, true);
        },
      });
      this.choice('');
      ForEach(this.presentation.snapshot.data.groups, (group: BookGroup): void => {
        this.choice(group.groupName);
      }, (group: BookGroup): string => `${group.groupId}:${group.groupName}`);
    }.width('100%');
  }

  build() {
    ReaderDialogSurface({
      specId: 'shelf-group',
      containerWidthVp: this.containerWidthVp,
      title: '编辑分组',
      showCloseButton: true,
      nativeId: `reader-shelf-group:${this.identity}:card`,
      closeNativeId: `reader-shelf-group:${this.identity}:close`,
      onClose: (): void => { if (this.current()) this.presentation.dismiss(this.identity); },
      body: (): void => { this.choices(); },
    });
  }
}

@Component
struct BookshelfGroupDialogItem {
  @ObjectLink presentation: BookshelfManagementPresentation;
  @Prop identity: string = '';
  @Prop scheme: string = 'day';
  @Prop foreground: boolean = true;
  isInputAllowed?: () => boolean = undefined;

  private current(): boolean {
    return this.foreground && this.presentation.groupIdentity === this.identity && (this.isInputAllowed?.() ?? true);
  }

  @Builder
  private dialogSurface($$: BookshelfDialogWidth) {
    BookshelfGroupDialogCard({
      presentation: this.presentation,
      containerWidthVp: $$.width,
      identity: this.identity,
      scheme: this.scheme,
      foreground: this.foreground,
      isInputAllowed: this.isInputAllowed,
    });
  }

  build() {
    ReaderDialogHost({
      scheme: this.scheme,
      overlayChromeToken: `bookshelf-group:${this.identity}`,
      overlayChromeOwner: 'bookshelf-group',
      overlayChromeMountId: this.identity,
      overlayChromeAccepts: (): boolean => this.presentation.groupIdentity === this.identity,
      onDismiss: (): void => { if (this.current()) this.presentation.dismiss(this.identity); },
      content: (width: number, _height: number): void => { this.dialogSurface({ width }); },
    });
  }
}

@Component
export struct BookshelfGroupDialog {
  @ObjectLink presentation: BookshelfManagementPresentation;
  @Prop recoveryTop: number = 0;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerAppForeground') private foreground: boolean = true;
  isInputAllowed?: () => boolean = undefined;

  build() {
    if (this.presentation.groupIdentity.length > 0) {
      ForEach([this.presentation.groupIdentity], (identity: string): void => {
        BookshelfGroupDialogItem({
          presentation: this.presentation,
          identity,
          scheme: this.scheme,
          foreground: this.foreground,
          isInputAllowed: this.isInputAllowed,
        });
      }, (identity: string): string => identity);
    }
  }
}

@Component
struct BookshelfImportDialogCard {
  @ObjectLink presentation: BookshelfMutationPresentation;
  @Prop containerWidthVp: number = 0;
  @Prop identity: number = 0;
  @Prop navigation: number = 0;
  @Prop scheme: string = 'day';
  @Prop foreground: boolean = true;
  private mounted: boolean = false;

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void { this.mounted = false; }

  private currentState(): LocalImportDialogState {
    return this.presentation.snapshot.importPresentation?.state ?? 'fileSelection';
  }

  private currentBatch(): LocalImportBatch | undefined {
    return this.presentation.snapshot.importPresentation?.batch;
  }

  private closeable(): boolean {
    const state = this.currentState();
    return state === 'fileSelection' || state === 'result';
  }

  private actions(state: LocalImportDialogState): DialogActionView[] {
    if (state === 'fileSelection') return [new DialogActionView('close', '取消'),
      new DialogActionView('choose', '选择文件', 'primary', this.foreground && this.presentation.importBlockMessage() === '',
        true, 'reader-local-import-file-selection')];
    return state === 'result' ? [new DialogActionView('close', '完成', 'primary', true, true)] : [];
  }

  @Builder
  private message() {
    Column({ space: TOK_SPACE_SM }) {
      if (this.currentState() === 'pickerOpening' || this.currentState() === 'importing') {
        ReaderPageState({ variant: 'inline', padded: false, loading: true,
          message: this.currentState() === 'pickerOpening' ? '正在打开文件选择器…' : '正在导入书籍…' });
      } else if (this.currentState() === 'result' && this.currentBatch() !== undefined) {
        Text(`已导入 ${this.currentBatch()!.imported} 本 · 未导入 ${this.currentBatch()!.failed} 本`).fontColor(readerAppColor('TOK_INK', this.scheme));
        ForEach(this.currentBatch()!.items, (item: LocalImportItem): void => {
          Column() {
            Text(item.fileName).fontColor(readerAppColor('TOK_MUTED', this.scheme));
            Text(item.failure?.message ?? (item.disposition === 'existing' ? '已在书架' : '新增成功'))
              .fontColor(readerAppColor('TOK_MUTED', this.scheme));
          }.width('100%').alignItems(HorizontalAlign.Start);
        }, (item: LocalImportItem, index: number): string =>
          `${index}:${item.fileName}:${item.state}:${item.disposition ?? ''}:${item.failure?.code ?? ''}`);
      } else {
        Text('选择 TXT 或 EPUB 文件，每次最多 50 个。').fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }
      if (this.presentation.snapshot.importFailureMessage !== '' || this.presentation.importBlockMessage() !== '') {
        ReaderPageState({ variant: 'inline', padded: false,
          message: this.presentation.snapshot.importFailureMessage || this.presentation.importBlockMessage() });
      }
      ReaderRecoveryNotice({ view: this.presentation.importRecovery(), actionLabel: '核对导入',
        onReconcile: (generation: number): void => { void this.presentation.reconcile(generation, this.identity, this.navigation); } });
    }.width('100%').alignItems(HorizontalAlign.Start);
  }

  build() {
    ReaderDialogSurface({ specId: 'local-import', containerWidthVp: this.containerWidthVp,
      title: this.currentState() === 'result' ? '导入完成' : '导入本地书籍',
      closeNativeId: 'reader-local-import-close', actions: this.actions(this.currentState()), showCloseButton: this.closeable(),
      onClose: (): void => this.presentation.dismissImport(this.identity, this.navigation),
      onAction: (action: string): void => {
        if (!this.foreground || this.presentation.snapshot.importIdentity !== this.identity) return;
        if (action === 'close' && this.closeable()) this.presentation.dismissImport(this.identity, this.navigation);
        else if (action === 'choose' && this.presentation.snapshot.importPresentation?.state === 'fileSelection' &&
          this.presentation.importBlockMessage() === '')
          void this.presentation.selectImport(this.identity, this.navigation, (): boolean => this.mounted && this.foreground &&
            this.presentation.snapshot.importIdentity === this.identity);
      }, body: (): void => { this.message(); } });
  }
}

@Component
struct BookshelfImportDialogItem {
  @ObjectLink presentation: BookshelfMutationPresentation;
  @Prop identity: number = 0;
  @Prop navigation: number = 0;
  @Prop scheme: string = 'day';
  @Prop foreground: boolean = true;

  private closeable(): boolean {
    const state = this.presentation.snapshot.importPresentation?.state ?? 'fileSelection';
    return state === 'fileSelection' || state === 'result';
  }

  @Builder
  private card($$: BookshelfDialogWidth) {
    BookshelfImportDialogCard({
      presentation: this.presentation,
      containerWidthVp: $$.width,
      identity: this.identity,
      navigation: this.navigation,
      scheme: this.scheme,
      foreground: this.foreground,
    });
  }

  build() {
    ReaderDialogHost({ scheme: this.scheme, dismissible: this.closeable(),
      overlayChromeToken: `local-import:${this.identity}`,
      overlayChromeOwner: 'local-import', overlayChromeMountId: String(this.identity),
      overlayChromeAccepts: (): boolean => this.presentation.snapshot.importIdentity === this.identity,
      onDismiss: (): void => { if (this.closeable()) this.presentation.dismissImport(this.identity, this.navigation); },
      content: (width: number, _height: number): void => { this.card({ width }); } });
  }
}

@Component
export struct BookshelfImportScene {
  @ObjectLink presentation: BookshelfMutationPresentation;
  @Prop navigation: number = 0;
  @Prop reduceMotion: boolean = false;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerAppForeground') private foreground: boolean = true;
  canRestoreFocus: () => boolean = (): boolean => false;

  build() {
    if (this.presentation.snapshot.importPresentation !== undefined) {
      ForEach([this.presentation.snapshot.importIdentity], (identity: number): void => {
        BookshelfImportDialogItem({
          presentation: this.presentation,
          identity,
          navigation: this.navigation,
          scheme: this.scheme,
          foreground: this.foreground,
        });
      }, (identity: number): string => String(identity));
    }
  }
}
