import { LengthMetrics } from '@kit.ArkUI';
import type { ShelfBook } from '@reader/foundation-contracts';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderDelayedRowPress } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { TOK_SPACE_MD, TOK_SPACE_SM, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import type { SettingsOperationProjection } from '../../settings/application/SettingsGateway';
import type { BookGroup, ShelfReadRecord } from '../application/BookshelfManagementIntentStore';
import { BookshelfModeControls } from './BookshelfScene';
import { BookshelfManagementPresentation } from '../presentation/BookshelfPresentations';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_INVARIANT_PROPERTY } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
function selectionKey(book: ShelfBook): string { return book.sourceId + '\u0000' + book.bookId; }

@Component
struct BookshelfMultiSelectRow {
  @Prop book: ShelfBook;
  @Prop isSelected: boolean = false;
  @Prop isPressed: boolean = false;
  @Prop scheme: string = 'day';
  onRowTouch: (event: TouchEvent) => void = (_event: TouchEvent): void => {};
  onToggle: () => void = (): void => {};

  build() {
    Row({ space: TOK_SPACE_SM }) {
      Checkbox({ name: selectionKey(this.book), group: 'bookshelf-selection' }).select(this.isSelected)
        .accessibilityText(this.book.title)
        .onChange((checked: boolean): void => {
          if (checked !== this.isSelected) this.onToggle();
        });
      Column({ space: TOK_SPACE_XS }) {
        Text(this.book.title).fontColor(readerAppColor('TOK_INK', this.scheme))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        if (this.book.author.length > 0) Text(this.book.author).fontColor(readerAppColor('TOK_MUTED', this.scheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }.alignItems(HorizontalAlign.Start).layoutWeight(1);
    }.width('100%').padding(TOK_SPACE_SM).accessibilityText(this.book.title).accessibilitySelected(this.isSelected)
      .backgroundColor(this.isPressed ? readerAppColor('TOK_PRIMARY_SOFT', this.scheme) : Color.Transparent)
      .onTouch(this.onRowTouch)
      .onClick(this.onToggle);
  }
}

@Component
struct BookshelfManagementActionButton {
  @Prop label: string = '';
  @Prop scheme: string = 'day';
  @Prop actionEnabled: boolean = false;
  @Prop primary: boolean = false;
  onAction: () => void = (): void => {};

  build() {
    ReaderButton({
      label: this.label,
      scheme: this.scheme,
      actionEnabled: this.actionEnabled,
      primary: this.primary,
      onAction: (): void => { if (this.actionEnabled) this.onAction(); },
    });
  }
}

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
  @State @Watch('reloadRows') private selected: string[] = [];
  @State private pressed: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => { this.pressed = key; });
  private readonly rows = new ReaderArrayDataSource<ShelfBook>();
  private waitingForInitial = true;

  aboutToAppear(): void { this.reconcileSelection(); }
  aboutToDisappear(): void { this.rowPress.cancel(); }
  private inputAllowed(): boolean { return this.ready && !this.busy && (this.isInputAllowed?.() ?? true); }

  private reloadRows(): void {
    this.rows.replaceRows(this.books);
  }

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
    if (!this.inputAllowed() || !this.books.some((book: ShelfBook): boolean => selectionKey(book) === key)) return;
    this.waitingForInitial = false;
    this.selected = this.selected.includes(key) ? this.selected.filter((item: string): boolean => item !== key) : this.selected.concat(key);
  }

  @Builder
  private selectionHeader() {
    PageBackBar({ floating: true, centered: true, title: '已选择 ' + this.selected.length.toString() + ' 本',
      onBack: (): void => { if (this.isInputAllowed?.() ?? true) this.onCancel(); } });
  }

  @Builder
  private selectionList() {
    if (!this.ready || this.books.length === 0) {
      ListItem() { ReaderPageState({ title: this.ready ? '没有可管理的书籍' : '', loading: !this.ready }); }
    } else {
      LazyForEach(this.rows, (book: ShelfBook): void => {
        ListItem() {
          BookshelfMultiSelectRow({
            book,
            isSelected: this.selected.includes(selectionKey(book)),
            isPressed: this.pressed === selectionKey(book),
            scheme: this.scheme,
            onRowTouch: (event: TouchEvent): void => { this.rowPress.observe(event, selectionKey(book), this.inputAllowed()); },
            onToggle: (): void => this.toggle(selectionKey(book)),
          });
        }
      }, (book: ShelfBook): string =>
        `${selectionKey(book)}:${this.selected.includes(selectionKey(book)) ? 1 : 0}:${book.title}:${book.author}`);
    }
  }

  @Builder
  private selectionFooter() {
    Flex({
      justifyContent: FlexAlign.Center,
      alignItems: ItemAlign.Center,
      wrap: FlexWrap.Wrap,
      space: { main: LengthMetrics.vp(TOK_SPACE_SM), cross: LengthMetrics.vp(TOK_SPACE_XS) },
    }) {
      ReaderButton({ specId: 'source-action', scheme: this.scheme,
        label: this.selected.length > 0 && this.selected.length === this.books.length ? '取消全选' : '全选',
        actionEnabled: this.inputAllowed() && this.books.length > 0, onAction: (): void => {
          if (!this.inputAllowed()) return;
          this.waitingForInitial = false;
          this.selected = this.selected.length === this.books.length ? [] : this.books.map(selectionKey);
        } });
      ReaderButton({ specId: 'source-action', scheme: this.scheme, label: '分组',
        focusId: 'reader-bookshelf-multiselect-group',
        actionEnabled: this.inputAllowed() && this.selected.length > 0,
        onAction: (): void => { if (this.inputAllowed()) this.onGroupSelected(this.selected.slice()); } });
      ReaderButton({ specId: 'source-action', scheme: this.scheme, label: `移除 (${this.selected.length})`, variant: 'danger',
        actionEnabled: this.inputAllowed() && this.selected.length > 0,
        onAction: (): void => { if (this.inputAllowed()) this.onRemoveSelected(this.selected.slice()); } });
    }.width('100%').padding(TOK_SPACE_SM)
      .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD
        ? { role: 'primary-dock', id: 'bookshelf-multi-select-remove' } as LayoutInvariantTag : undefined);
  }

  build() {
    ReaderStandardPage({ variant: 'management', floatingHeader: true, headerTopSafeInset: this.headerTopSafeInset,
      footerMode: 'floatingActionBar', scrollOwner: 'native-list',
      onNativeListScrollStart: (): void => this.rowPress.cancel(),
      header: (): void => { this.selectionHeader(); },
      nativeListItems: (): void => { this.selectionList(); },
      footer: (): void => { this.selectionFooter(); },
    });
  }
}

@Component
export struct BookshelfManagementSurface {
  @ObjectLink presentation: BookshelfManagementPresentation;
  @Prop headerTopSafeInset: number = 0;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @State private name: string = '';
  @State private order: string = '0';
  @State private groupId: number = 0;
  @State private target: ShelfBook | undefined = undefined;
  @State private assignment: string = '';
  onBack: () => void = (): void => {};
  private readonly editing = new ReaderEditingVisibility();

  private inputAllowed(identity: string): boolean {
    return this.presentation.host(identity) !== undefined && !this.presentation.snapshot.busy &&
      this.presentation.snapshot.mutationBlocked !== true;
  }
  private edit(group?: BookGroup): void {
    this.groupId = group?.groupId ?? 0;
    this.name = group?.groupName ?? '';
    this.order = String(group?.order ?? 0);
  }
  private async save(identity: string): Promise<void> {
    const lane = this.presentation.host(identity);
    if (lane === undefined || !this.inputAllowed(identity)) return;
    const generation = this.presentation.snapshot.receipt?.facts.generation;
    const result = await lane.saveGroup(this.name, this.order, this.groupId, identity);
    if (this.presentation.host(identity) === lane && result.receipt?.facts.generation !== generation &&
      result.receipt?.receipt.confirmation === 'confirmed') this.edit();
  }

  @Builder
  private managementHeader() {
    PageBackBar({ floating: true, centered: true, title: '书架数据管理',
      onBack: (): void => { if (this.presentation.host(this.presentation.identity) !== undefined) this.onBack(); } });
  }

  private readingSummary(): string {
    const data = this.presentation.snapshot.data;
    const minutes = Math.floor(data.totalReadTime / 60000);
    const duration = minutes < 60 ? `${minutes} 分钟` : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
    const latest = data.latestReadAt > 0 ? new Date(data.latestReadAt).toLocaleString() : '暂无';
    return `累计 ${duration} · 最近 ${latest}`;
  }

  @Builder
  private main(identity: string) {
    Column({ space: TOK_SPACE_SM }) {
      ReaderRecoveryNotice({ view: this.presentation.recovery(),
        busy: this.presentation.snapshot.busy,
        secondaryActionLabel: this.presentation.snapshot.managementMutation?.canContinueOriginal === true ? '继续原操作' : '',
        onReconcile: (generation: number): void => this.presentation.host(identity)?.reconcile(generation, identity),
        onSecondaryAction: (generation: number): void => this.presentation.host(identity)?.continueOriginal(generation, identity) });
      if (this.presentation.snapshot.busy) {
        ReaderPageState({ variant: 'inline', loading: true, message: this.presentation.snapshot.statusMessage });
      }
      Text(`${this.presentation.snapshot.data.books.length} 本书 · ${this.presentation.snapshot.data.groups.length} 个分组 · ${this.presentation.snapshot.data.records.length} 条阅读记录`)
        .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      Text(this.readingSummary()).fontColor(readerAppColor('TOK_MUTED', this.scheme));
      ReaderFormField({ specId: 'shelf-native', scheme: this.scheme, editingHost: this.editing,
        text: this.name, placeholder: '分组名', isEditable: this.inputAllowed(identity),
        onTextChange: (value: string): void => { this.name = value; } });
      ReaderFormField({ specId: 'shelf-order', scheme: this.scheme, editingHost: this.editing,
        text: this.order, placeholder: '顺序', isEditable: this.inputAllowed(identity),
        onTextChange: (value: string): void => { this.order = value; } });
      Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(TOK_SPACE_XS), cross: LengthMetrics.vp(TOK_SPACE_XS) } }) {
        BookshelfManagementActionButton({
          label: '新建分组',
          scheme: this.scheme,
          actionEnabled: this.inputAllowed(identity),
          onAction: (): void => this.edit(),
        });
        BookshelfManagementActionButton({
          label: '保存分组',
          scheme: this.scheme,
          actionEnabled: this.inputAllowed(identity),
          primary: true,
          onAction: (): void => { void this.save(identity); },
        });
      }.width('100%');
      ForEach(this.presentation.snapshot.data.groups, (group: BookGroup): void => {
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(TOK_SPACE_XS), cross: LengthMetrics.vp(TOK_SPACE_XS) } }) {
          BookshelfManagementActionButton({
            label: group.groupName,
            scheme: this.scheme,
            actionEnabled: this.inputAllowed(identity),
            primary: this.groupId === group.groupId,
            onAction: (): void => this.edit(group),
          });
          BookshelfManagementActionButton({
            label: group.show ? '隐藏' : '显示',
            scheme: this.scheme,
            actionEnabled: this.inputAllowed(identity),
            onAction: (): void => { void this.presentation.host(identity)?.toggleGroupShown(group.groupId, identity); },
          });
          ReaderButton({ label: '删除', scheme: this.scheme, variant: 'danger', actionEnabled: this.inputAllowed(identity),
            onAction: (): void => {
              if (this.inputAllowed(identity)) void this.presentation.host(identity)?.deleteGroup(group.groupId, identity);
            } });
        }.width('100%');
      }, (group: BookGroup): string => JSON.stringify([group.groupId, group.groupName, group.order, group.show]));
      if (this.presentation.snapshot.data.books.length > 0) {
        Text('书籍分组').fontColor(readerAppColor('TOK_INK', this.scheme));
        ForEach(this.presentation.snapshot.data.books, (book: ShelfBook): void => {
          ReaderButton({ label: book.title, scheme: this.scheme, layout: 'full', actionEnabled: this.inputAllowed(identity),
            primary: this.target !== undefined && selectionKey(this.target) === selectionKey(book),
            onAction: (): void => {
              if (this.inputAllowed(identity)) { this.target = book; this.assignment = book.group ?? ''; }
            } });
        }, (book: ShelfBook): string => JSON.stringify([selectionKey(book), book.title, book.group ?? '']));
        if (this.target !== undefined) {
          ReaderFormField({ specId: 'shelf-native', scheme: this.scheme, editingHost: this.editing, text: this.assignment,
            placeholder: '分组名（留空则移出分组）', isEditable: this.inputAllowed(identity),
            onTextChange: (value: string): void => { this.assignment = value; } });
          BookshelfManagementActionButton({
            label: '应用分组',
            scheme: this.scheme,
            actionEnabled: this.inputAllowed(identity),
            onAction: (): void => {
              if (this.target !== undefined) void this.presentation.host(identity)?.assignBookGroup(this.target, this.assignment.trim(), identity);
            },
          });
        }
      }
      if (this.presentation.snapshot.data.records.length > 0) Text('阅读记录').fontColor(readerAppColor('TOK_INK', this.scheme));
      ForEach(this.presentation.snapshot.data.records, (record: ShelfReadRecord): void => {
        Text(`${record.bookName} · ${Math.floor(record.readTime / 60000)} 分钟`).fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }, (record: ShelfReadRecord): string => JSON.stringify([record.deviceId, record.bookName, record.readTime, record.lastRead]));
    }.width('100%').alignItems(HorizontalAlign.Start).padding(TOK_SPACE_MD);
  }

  build() {
    ForEach([this.presentation.identity], (identity: string): void => {
      ReaderStandardPage({ variant: 'management', floatingHeader: true, headerTopSafeInset: this.headerTopSafeInset,
        editingHost: this.editing, header: (): void => { this.managementHeader(); },
        content: (): void => { this.main(identity); } });
    }, (identity: string): string => identity);
  }
}

@Component
export struct BookshelfSettingsPage {
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop autoCheckUpdate: boolean = true;
  @Prop navigationGeneration: number = 0;
  @Prop operation: SettingsOperationProjection = { action: 'load' };
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  isInputAllowed?: () => boolean = undefined;
  onRetryAccepted: (generation: number, navigation?: number) => void = (_generation: number): void => {};
  onReconcile: (generation: number, navigation?: number) => void = (_generation: number): void => {};
  onBack: () => void = (): void => {};
  onAutoCheckUpdate: (enabled: boolean) => void = (_enabled: boolean): void => {};
  private inputAllowed(navigation: number): boolean {
    return navigation === this.navigationGeneration && (this.isInputAllowed?.() ?? true);
  }
  private updating(): boolean {
    return this.operation.canRetryAccepted === true || this.operation.receipt?.receipt.confirmation === 'unknown' ||
      this.operation.receipt?.facts.blocked === true || this.operation.receipt?.facts.fact === 'refreshing';
  }
  @Builder
  private settingsHeader() {
    PageBackBar({ floating: true, centered: true, showBack: !this.embeddedWide, title: '书架设置',
      onBack: (): void => { if (this.inputAllowed(this.navigationGeneration)) this.onBack(); } });
  }
  @Builder
  private preferences() {
    Column({ space: TOK_SPACE_MD }) {
      BookshelfModeControls({ navigation: this.navigationGeneration, allowed: (generation: number): boolean => this.inputAllowed(generation) });
      ReaderFormRow({ label: '自动检查书架更新', kind: 'standard', actionEnabled: !this.updating() }) {
        ReaderToggle({ specId: 'bookshelf-update-toggle', value: this.autoCheckUpdate, actionEnabled: !this.updating(),
          inputIdentity: `bookshelf-auto-update:${this.navigationGeneration}`,
          accessibilityLabel: '自动检查书架更新', onToggle: (value: boolean): void => {
            if (this.inputAllowed(this.navigationGeneration) && !this.updating()) this.onAutoCheckUpdate(value);
          } });
      }
      ReaderRecoveryNotice({ view: readerRecoveryView(this.operation.receipt, this.operation.readFacts), actionLabel: '核对',
        secondaryActionLabel: this.operation.canRetryAccepted === true ? '重试原操作' : '',
        onReconcile: (generation: number): void => {
          if (this.inputAllowed(this.navigationGeneration)) this.onReconcile(generation, this.navigationGeneration);
        },
        onSecondaryAction: (generation: number): void => {
          if (this.inputAllowed(this.navigationGeneration)) this.onRetryAccepted(generation, this.navigationGeneration);
        } });
    }.width('100%').padding(TOK_SPACE_MD);
  }
  build() {
    ReaderStandardPage({ variant: 'settings', embeddedWide: this.embeddedWide, floatingHeader: true,
      headerTopSafeInset: this.headerTopSafeInset,
      header: (): void => { this.settingsHeader(); },
      content: (): void => { this.preferences(); } });
  }
}
