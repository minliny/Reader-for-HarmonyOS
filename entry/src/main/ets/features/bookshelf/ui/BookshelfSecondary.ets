import type { ShelfBook } from '@reader/foundation-contracts';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroup';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderDelayedRowPress } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { TOK_SPACE_MD, TOK_SPACE_SM, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import type { SettingsOperationProjection } from '../../settings/application/SettingsGateway';
import type { BookGroup, ShelfReadRecord } from '../application/BookshelfManagementIntentStore';
import { BookshelfViewModeHost, type BookshelfViewModeSnapshot } from '../application/BookshelfFlowGateway';
import { BookshelfManagementPresentation } from '../presentation/BookshelfPresentations';
function selectionKey(book: ShelfBook): string { return book.sourceId + '\u0000' + book.bookId; }

@Component
export struct BookshelfMultiSelectPage {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop @Watch('reconcileSelection') books: ShelfBook[] = [];
  @Prop initialSelectedKey: string = '';
  @Prop headerTopSafeInset: number = 0;
  @Prop busy: boolean = false;
  @Prop ready: boolean = true;
  isInputAllowed?: () => boolean = undefined;
  onCancel: () => void = (): void => {};
  onRemoveSelected: (keys: string[]) => void = (_keys: string[]): void => {};
  onGroupSelected: (keys: string[]) => void = (_keys: string[]): void => {};
  @State private selected: string[] = [];
  @State private pressed: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => { this.pressed = key; });
  private readonly rows = new ReaderArrayDataSource<ShelfBook>();
  private waitingForInitial = true;

  aboutToAppear(): void { this.reconcileSelection(); }
  aboutToDisappear(): void { this.rowPress.cancel(); }
  private enabled(): boolean { return this.ready && !this.busy && (this.isInputAllowed?.() ?? true); }

  private reconcileSelection(): void {
    this.rows.replaceRows(this.books);
    const keys = new Set<string>(this.books.map(selectionKey));
    this.selected = this.selected.filter((key: string): boolean => keys.has(key));
    if (this.waitingForInitial && this.initialSelectedKey !== '' && keys.has(this.initialSelectedKey)) {
      this.selected = [this.initialSelectedKey];
      this.waitingForInitial = false;
    }
  }
  private toggle(key: string): void {
    if (!this.enabled() || !this.books.some((book: ShelfBook): boolean => selectionKey(book) === key)) return;
    this.waitingForInitial = false;
    this.selected = this.selected.includes(key) ? this.selected.filter((item: string): boolean => item !== key) : this.selected.concat(key);
  }

  build() {
    ReaderStandardPage({ variant: 'management', floatingHeader: true, headerTopSafeInset: this.headerTopSafeInset,
      footerMode: 'floatingActionBar', scrollOwner: 'native-list',
      onNativeListScrollStart: (): void => this.rowPress.cancel(),
      header: (): void => {
        PageBackBar({ floating: true, centered: true, title: '已选择 ' + this.selected.length.toString() + ' 本',
          onBack: (): void => { if (this.isInputAllowed?.() ?? true) this.onCancel(); } });
      },
      nativeListItems: (): void => {
        if (!this.ready || this.books.length === 0) {
          ListItem() { ReaderPageState({ title: this.ready ? '没有可管理的书籍' : '', loading: !this.ready }); }
        } else {
          LazyForEach(this.rows, (book: ShelfBook): void => {
            ListItem() {
              Row({ space: TOK_SPACE_SM }) {
                Checkbox({ name: selectionKey(book), group: 'bookshelf-selection' }).select(this.selected.includes(selectionKey(book)))
                  .accessibilityText(book.title).enabled(this.enabled()).onChange((): void => this.toggle(selectionKey(book)));
                Column({ space: TOK_SPACE_XS }) {
                  Text(book.title).fontColor(readerAppColor('TOK_INK', this.scheme)).maxLines(2);
                  if (book.author.length > 0) Text(book.author).fontColor(readerAppColor('TOK_MUTED', this.scheme)).maxLines(1);
                }.alignItems(HorizontalAlign.Start).layoutWeight(1);
              }.width('100%').padding(TOK_SPACE_SM).accessibilityText(book.title).accessibilitySelected(this.selected.includes(selectionKey(book)))
                .backgroundColor(this.pressed === selectionKey(book) ? readerAppColor('TOK_PRIMARY_SOFT', this.scheme) : Color.Transparent)
                .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, selectionKey(book), this.enabled()); })
                .onClick((): void => this.toggle(selectionKey(book)));
            }
          }, selectionKey);
        }
      },
      footer: (): void => {
        Row({ space: TOK_SPACE_SM }) {
          ReaderButton({ specId: 'source-action', scheme: this.scheme,
            label: this.selected.length > 0 && this.selected.length === this.books.length ? '取消全选' : '全选',
            actionEnabled: this.enabled() && this.books.length > 0, onAction: (): void => {
              if (!this.enabled()) return;
              this.waitingForInitial = false;
              this.selected = this.selected.length === this.books.length ? [] : this.books.map(selectionKey);
            } });
          ReaderButton({ specId: 'source-action', scheme: this.scheme, label: '分组',
            actionEnabled: this.enabled() && this.selected.length > 0,
            onAction: (): void => { if (this.enabled()) this.onGroupSelected(this.selected.slice()); } });
          ReaderButton({ specId: 'source-action', scheme: this.scheme, label: `移除 (${this.selected.length})`, variant: 'danger',
            actionEnabled: this.enabled() && this.selected.length > 0,
            onAction: (): void => { if (this.enabled()) this.onRemoveSelected(this.selected.slice()); } });
        }.width('100%').justifyContent(FlexAlign.Center).padding(TOK_SPACE_SM);
      },
    });
  }
}

@Component
export struct BookshelfManagementSurface {
  @ObjectLink presentation: BookshelfManagementPresentation;
  @Prop headerTopSafeInset: number = 0;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  onBack: () => void = (): void => {};
  private readonly editing = new ReaderEditingVisibility();

  private enabled(identity: string): boolean {
    return this.presentation.host(identity) !== undefined && !this.presentation.snapshot.busy &&
      this.presentation.snapshot.mutationBlocked !== true;
  }
  private status(): ReaderRecoveryView {
    const state = this.presentation.snapshot;
    const view = readerRecoveryView(state.receipt, state.readFacts);
    const original = state.managementMutation;
    if (original?.blocked === true) return { message: original.message, visible: true,
      canRetry: view.canRetry || state.receipt !== undefined, generation: state.receipt?.facts.generation ?? view.generation };
    return view;
  }
  @Builder
  private main(identity: string) {
    Column({ space: TOK_SPACE_SM }) {
      ReaderRecoveryNotice({ view: this.status(), busy: this.presentation.snapshot.busy,
        secondaryActionLabel: this.presentation.snapshot.managementMutation?.canContinueOriginal === true ? '继续原操作' : '',
        onReconcile: (generation: number): void => this.presentation.host(identity)?.reconcileManagement(generation, identity),
        onSecondaryAction: (generation: number): void => this.presentation.host(identity)?.continueOriginalManagement(generation, identity) });
      if (this.presentation.snapshot.busy) {
        ReaderPageState({ variant: 'inline', loading: true, message: this.presentation.snapshot.statusMessage });
      }
      Text(`${this.presentation.snapshot.data.books.length} 本书 · ${this.presentation.snapshot.data.groups.length} 个分组 · ${this.presentation.snapshot.data.records.length} 条阅读记录`)
        .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      ReaderFormField({ specId: 'shelf-native', scheme: this.scheme, editingHost: this.editing,
        text: this.presentation.snapshot.groupNameDraft, placeholder: '分组名', isEditable: this.enabled(identity),
        onTextChange: (value: string): void => this.presentation.host(identity)?.updateGroupName(value, identity) });
      ReaderFormField({ specId: 'shelf-order', scheme: this.scheme, editingHost: this.editing,
        text: this.presentation.snapshot.groupOrderDraft, placeholder: '顺序', isEditable: this.enabled(identity),
        onTextChange: (value: string): void => this.presentation.host(identity)?.updateGroupOrder(value, identity) });
      Row({ space: TOK_SPACE_XS }) {
        ReaderButton({ label: '新建分组', scheme: this.scheme, actionEnabled: this.enabled(identity),
          onAction: (): void => this.presentation.host(identity)?.clearGroupEditor(identity) });
        ReaderButton({ label: '保存分组', scheme: this.scheme, primary: true, actionEnabled: this.enabled(identity),
          onAction: (): void => this.presentation.host(identity)?.saveGroup(identity) });
      }
      ForEach(this.presentation.snapshot.data.groups, (group: BookGroup): void => {
        Flex({ wrap: FlexWrap.Wrap }) {
          ReaderButton({ label: group.groupName, scheme: this.scheme, actionEnabled: this.enabled(identity),
            primary: this.presentation.snapshot.selectedGroupId === group.groupId,
            onAction: (): void => this.presentation.host(identity)?.selectGroup(group.groupId, identity) });
          ReaderButton({ label: group.show ? '隐藏' : '显示', scheme: this.scheme, actionEnabled: this.enabled(identity),
            onAction: (): void => this.presentation.host(identity)?.toggleGroupShown(group.groupId, identity) });
          ReaderButton({ label: '删除', scheme: this.scheme, variant: 'danger', actionEnabled: this.enabled(identity),
            onAction: (): void => this.presentation.host(identity)?.deleteGroup(group.groupId, identity) });
        }.width('100%');
      }, (group: BookGroup): string => group.groupId.toString());
      if (this.presentation.snapshot.data.books.length > 0) {
        Text('书籍分组').fontColor(readerAppColor('TOK_INK', this.scheme));
        ForEach(this.presentation.snapshot.data.books, (book: ShelfBook): void => {
          ReaderButton({ label: book.title, scheme: this.scheme, actionEnabled: this.enabled(identity), layout: 'full',
            primary: this.presentation.snapshot.selectedSourceId === book.sourceId && this.presentation.snapshot.selectedBookId === book.bookId,
            onAction: (): void => this.presentation.host(identity)?.selectBook(book.sourceId, book.bookId, identity) });
        }, selectionKey);
        ReaderFormField({ specId: 'shelf-native', scheme: this.scheme, editingHost: this.editing,
          text: this.presentation.snapshot.assignmentGroupDraft, placeholder: '分组名（留空则移出分组）', isEditable: this.enabled(identity),
          onTextChange: (value: string): void => this.presentation.host(identity)?.updateAssignmentGroup(value, identity) });
        ReaderButton({ label: '应用分组', scheme: this.scheme, actionEnabled: this.enabled(identity) &&
          this.presentation.snapshot.selectedBookId !== '',
          onAction: (): void => this.presentation.host(identity)?.assignSelectedBook(identity) });
      }
      if (this.presentation.snapshot.data.records.length > 0) {
        Text('阅读记录').fontColor(readerAppColor('TOK_INK', this.scheme));
        ForEach(this.presentation.snapshot.data.records, (record: ShelfReadRecord): void => {
          Text(record.bookName + ' · ' + Math.floor(record.readTime / 60000).toString() + ' 分钟')
            .fontColor(readerAppColor('TOK_MUTED', this.scheme));
        }, (record: ShelfReadRecord): string => JSON.stringify([record.deviceId, record.bookName]));
      }
    }.width('100%').alignItems(HorizontalAlign.Start).padding(TOK_SPACE_MD);
  }

  build() {
    ForEach([this.presentation.identity], (identity: string): void => {
      ReaderStandardPage({ variant: 'management', floatingHeader: true, headerTopSafeInset: this.headerTopSafeInset,
        editingHost: this.editing, header: (): void => {
          PageBackBar({ floating: true, centered: true, title: '书架数据管理',
            onBack: (): void => { if (this.presentation.host(identity) !== undefined) this.onBack(); } });
        }, content: (): void => { this.main(identity); } });
    }, (identity: string): string => identity);
  }
}

const VIEWS: ReaderOptionChoice[] = [{ id: 'list', label: '列表' }, { id: 'cover', label: '封面' }];

@Component
export struct BookshelfSettingsPage {
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop autoCheckUpdate: boolean = true;
  @Prop @Watch('loadMode') navigationGeneration: number = 0;
  @Prop operation: SettingsOperationProjection = { action: 'load' };
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageLink('readerBookshelfViewMode') private mode: string = 'list';
  @State private status: BookshelfViewModeSnapshot = { canonical: undefined };
  isInputAllowed?: () => boolean = undefined;
  onRetryAccepted: (generation: number, navigation?: number) => void = (_generation: number): void => {};
  onReconcile: (generation: number, navigation?: number) => void = (_generation: number): void => {};
  onBack: () => void = (): void => {};
  onAutoCheckUpdate: (enabled: boolean) => void = (_enabled: boolean): void => {};
  private mounted = false;
  private readonly modes = BookshelfViewModeHost.instance;

  aboutToAppear(): void { this.mounted = true; this.loadMode(); }
  aboutToDisappear(): void { this.mounted = false; }
  private current(navigation: number): boolean { return this.mounted && navigation === this.navigationGeneration; }
  private enabled(navigation: number): boolean { return this.current(navigation) && (this.isInputAllowed?.() ?? true); }
  private loadMode(): void {
    if (!this.mounted) return;
    const navigation = this.navigationGeneration;
    void this.modes.load((): boolean => this.current(navigation))
      .then((value?: BookshelfViewModeSnapshot): void => this.accept(value, navigation));
  }
  private accept(value: BookshelfViewModeSnapshot | undefined, navigation: number): void {
    if (this.current(navigation) && value !== undefined) {
      this.status = value;
      if (value.canonical !== undefined) this.mode = value.canonical;
    }
  }
  private updating(): boolean {
    return this.operation.canRetryAccepted === true || this.operation.receipt?.receipt.confirmation === 'unknown' ||
      this.operation.receipt?.facts.blocked === true || this.operation.receipt?.facts.fact === 'refreshing';
  }
  @Builder
  private preferences(navigation: number) {
    Column({ space: TOK_SPACE_MD }) {
      ReaderOptionGroup({ choices: VIEWS, selectedId: this.mode, groupAccessibilityLabel: '书架视图', onSelect: (value: string): void => {
        if (this.enabled(navigation) && (value === 'cover' || value === 'list'))
          void this.modes.save(value, (): boolean => this.enabled(navigation))
            .then((result?: BookshelfViewModeSnapshot): void => this.accept(result, navigation));
      } });
      ReaderRecoveryNotice({ view: readerRecoveryView(this.status.receipt, this.status.readFacts), actionLabel: '核对',
        onReconcile: (generation: number): void => {
          void this.modes.reconcile(generation, (): boolean => this.enabled(navigation))
            .then((result?: BookshelfViewModeSnapshot): void => this.accept(result, navigation));
        } });
      ReaderFormRow({ label: '自动检查书架更新', kind: 'standard', actionEnabled: !this.updating() }) {
        ReaderToggle({ specId: 'bookshelf-update-toggle', value: this.autoCheckUpdate, actionEnabled: !this.updating(),
          accessibilityLabel: '自动检查书架更新', onToggle: (value: boolean): void => {
            if (this.enabled(navigation) && !this.updating()) this.onAutoCheckUpdate(value);
          } });
      }
      ReaderRecoveryNotice({ view: readerRecoveryView(this.operation.receipt, this.operation.readFacts), actionLabel: '核对',
        secondaryActionLabel: this.operation.canRetryAccepted === true ? '重试原操作' : '',
        onReconcile: (generation: number): void => { if (this.enabled(navigation)) this.onReconcile(generation, navigation); },
        onSecondaryAction: (generation: number): void => { if (this.enabled(navigation)) this.onRetryAccepted(generation, navigation); } });
    }.width('100%').padding(TOK_SPACE_MD);
  }
  build() {
    ReaderStandardPage({ variant: 'settings', embeddedWide: this.embeddedWide, floatingHeader: true,
      headerTopSafeInset: this.headerTopSafeInset,
      header: (): void => {
        PageBackBar({ floating: true, centered: true, showBack: !this.embeddedWide, title: '书架设置',
          onBack: (): void => { if (this.enabled(this.navigationGeneration)) this.onBack(); } });
      }, content: (): void => { this.preferences(this.navigationGeneration); } });
  }
}
