import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { MESSAGE_BODY } from '../../../ui/foundation/ReaderMessageStyle';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import type { ReaderButtonVariant } from '../../../ui/controls/ReaderControlSpecs';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderCard } from '../../../ui/surfaces/ReaderCard';
import { ReaderRecoveryAction } from '../../../ui/feedback/ReaderRecoveryAction';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import {
  TYPE_SHELF_MANAGEMENT_BODY,
  TYPE_SHELF_MANAGEMENT_BODY_MUTED,
  TYPE_SHELF_MANAGEMENT_BOOK_TITLE,
  TYPE_SHELF_MANAGEMENT_GROUP_TITLE,
  TYPE_SHELF_MANAGEMENT_HEADING,
  TYPE_SHELF_MANAGEMENT_META,
  TYPE_SHELF_MANAGEMENT_NOTE,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import {
  TOK_BORDER_W,
  TOK_SPACE_SM,
  TOK_SPACE_XS,
} from '../../../ui/foundation/ReaderTokens';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import type { BookGroup, ShelfReadRecord } from '../application/BookshelfManagementGateway';
import {
  EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT,
  type BookshelfManagementSnapshot,
} from '../application/BookshelfManagementOrchestrator';

@Component
export struct BookshelfManagementPage {
  private readonly editingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  private feedbackMounted: boolean = false;
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  @StorageProp('readerWindowMetricsRevision') private readerWindowMetricsRevision: number = 0;
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerAppForeground') private appForeground: boolean = true;
  @StorageProp('readerReduceMotion') private appReduceMotion: boolean = false;

  @Prop @Watch('onSnapshotChanged') snapshot: BookshelfManagementSnapshot = EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT;
  @Prop headerTopSafeInset: number = 0;
  onReconcile: (generation: number) => void = (_generation: number): void => {};
  onContinueOriginal: (generation: number) => void = (_generation: number): void => {};
  onBack: () => void = (): void => {};
  onGroupNameChanged: (value: string) => void = (_value: string): void => {};
  onGroupOrderChanged: (value: string) => void = (_value: string): void => {};
  onSelectGroup: (groupId: number) => void = (_groupId: number): void => {};
  onClearGroupEditor: () => void = (): void => {};
  onSaveGroup: () => void = (): void => {};
  onToggleGroupShown: (groupId: number) => void = (_groupId: number): void => {};
  onDeleteGroup: (groupId: number) => void = (_groupId: number): void => {};
  onSelectBook: (sourceId: string, bookId: string) => void = (_sourceId: string, _bookId: string): void => {};
  onAssignmentGroupChanged: (value: string) => void = (_value: string): void => {};
  onAssignBook: () => void = (): void => {};

  aboutToDisappear(): void { this.feedbackMounted = false; this.transientFeedback.reset(); }

  aboutToAppear(): void { this.feedbackMounted = true;
    registerReaderFonts(this.getUIContext().getFont());
    this.onSnapshotChanged();
  }

  build() {
    ReaderStandardPage({ floatingHeader: true, headerTopSafeInset: this.headerTopSafeInset, editingHost: this.editingHost,
      variant: 'management',
      header: (): void => { this.pageHeader(); },
      content: (): void => { this.pageContent(); },
      boundedOverlayVisible: this.originalPending(),
      boundedOverlayContent: (): void => { this.pendingRecovery(); },
    });
  }

  @Builder
  private pageHeader() {
    PageBackBar({ floating: true, centered: true, elevation: 'floating', title: '书架数据管理', onBack: (): void => this.onBack() });
  }

  @Builder
  private pageContent() {
    if (!this.hasReadData()) {
      ReaderPageState({ title: this.snapshot.busy ? '正在读取书架数据…' : '书架数据读取失败',
        message: this.snapshot.busy ? '' : this.snapshot.readFacts?.message ?? '请重试读取分组、书架与阅读记录。',
        loading: this.snapshot.busy, actionLabel: !this.snapshot.busy && !this.originalPending() ? '重试' : '',
        onAction: (): void => this.onReconcile(this.recovery().generation) }).padding({ top: 40, bottom: 40 });
    } else {
    this.statusCard();
    this.statisticsCard();
    this.groupEditorCard();
    this.groupsCard();
    this.assignmentCard();
    this.recordsCard();
    }
  }


  private hasReadData(): boolean { return this.snapshot.readFacts?.hasValue === true; }
  private originalPending(): boolean {
    return this.snapshot.managementMutation?.blocked === true || this.snapshot.receipt?.receipt.confirmation === 'unknown';
  }
  @Builder
  private pendingRecovery() {
    if (this.originalPending()) {
        ReaderRecoveryNotice({ view: this.recovery(), tag: '分组待处理', actionLabel: '核对操作结果', busy: this.snapshot.busy,
          onReconcile: this.onReconcile,
          secondaryActionLabel: this.snapshot.managementMutation?.canContinueOriginal === true ? '继续原分组操作' : '',
          onSecondaryAction: this.onContinueOriginal });
    }
  }
  private lastFeedback: string = '';
  private onSnapshotChanged(): void {
    if (!this.feedbackMounted) return;
    const view = this.recovery();
    if (this.originalPending() || !this.hasReadData() || this.snapshot.busy) { this.lastFeedback = ''; return; }
    const message = view.visible ? view.message : this.snapshot.statusMessage;
    if (!message || message === this.lastFeedback) return;
    this.lastFeedback = message;
    try { this.transientFeedback.show(() => this.getUIContext(), { message, duration: 2000 }, (): boolean => this.feedbackMounted); } catch (_) { /* Transient toast is best-effort; the status stays in the page snapshot. */ }
  }
  private recovery(): ReaderRecoveryView {
    const view = readerRecoveryView(this.snapshot.receipt, this.snapshot.readFacts);
    const mutation = this.snapshot.managementMutation;
    if (mutation?.blocked === true && mutation.message.length > 0)
      return { message: `${view.message}：${mutation.message}`, visible: true,
        canRetry: view.canRetry || (!this.snapshot.busy && this.snapshot.receipt !== undefined),
        generation: this.snapshot.receipt?.facts.generation ?? view.generation };
    return view;
  }

  @Builder
  private statusCard() {
    if (this.snapshot.busy) {
      Row({ space: 10 }) {
        LoadingProgress().width(18).height(18).color(readerAppColor('TOK_MESSAGE_MUTED', this.appThemeScheme))
          .enableLoading(this.appForeground && !this.appReduceMotion);
        Text(this.snapshot.statusMessage).layoutWeight(1).fontFamily(MESSAGE_BODY.fontFamily)
          .fontWeight(MESSAGE_BODY.fontWeight)
          .fontSize(MESSAGE_BODY.fontSizeFp).lineHeight(readerLineHeightFp(MESSAGE_BODY.lineHeightFp, MESSAGE_BODY.fontSizeFp))
          .fontColor(readerAppColor('TOK_MESSAGE_MUTED', this.appThemeScheme));
      }.width('100%').padding({ top: 12, bottom: 12 });
    } else if (!this.originalPending() && this.recovery().canRetry) {
      ReaderRecoveryAction({ variant: 'text', label: '刷新列表', generation: this.recovery().generation,
        onReconcile: this.onReconcile });
    }
  }

  @Builder
  private statisticsCard() {
    ReaderCard({ specId: 'bordered-list-section' }) {
      this.heading((): string => '阅读统计');
      Text(`书架 ${this.snapshot.data.books.length} 本 · 分组 ${this.snapshot.data.groups.length} 个 · 阅读记录 ${this.snapshot.data.records.length} 条`)
        .fontFamily(TYPE_SHELF_MANAGEMENT_BODY.fontFamily)
        .fontWeight(TYPE_SHELF_MANAGEMENT_BODY.fontWeight)
        .fontSize(TYPE_SHELF_MANAGEMENT_BODY.fontSizeFp).width('100%')
        .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
      Text(`累计 ${this.formatDuration(this.snapshot.data.totalReadTime)} · 最近 ${this.formatTimestamp(this.snapshot.data.latestReadAt)}`)
        .fontFamily(TYPE_SHELF_MANAGEMENT_BODY_MUTED.fontFamily)
        .fontWeight(TYPE_SHELF_MANAGEMENT_BODY_MUTED.fontWeight)
        .fontSize(TYPE_SHELF_MANAGEMENT_BODY_MUTED.fontSizeFp).width('100%')
        .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
    }
  }

  @Builder
  private groupEditorCard() {
    ReaderCard({ specId: 'editor-section' }) {
      this.heading((): string => this.snapshot.selectedGroupId === 0 ? '新建分组' : '编辑分组');
      ReaderFormField({ editingHost: this.editingHost, scheme: this.appThemeScheme, specId: 'shelf-native', text: this.snapshot.groupNameDraft, inputIdentity: `shelf-group:${this.snapshot.selectedGroupId}:groupNameDraft`, isEditable: !this.originalPending() && !this.snapshot.busy, placeholder: '分组名', onTextChange: this.onGroupNameChanged });
      ReaderFormField({ editingHost: this.editingHost, scheme: this.appThemeScheme, specId: 'shelf-order', text: this.snapshot.groupOrderDraft, inputIdentity: `shelf-group:${this.snapshot.selectedGroupId}:groupOrderDraft`, isEditable: !this.originalPending() && !this.snapshot.busy, placeholder: '顺序整数', onTextChange: this.onGroupOrderChanged });
      Row({ space: TOK_SPACE_SM }) {
        Column() {
          this.actionButton((): string => this.snapshot.selectedGroupId === 0 ? '创建' : '保存', true,
            (): void => this.onSaveGroup());
        }.layoutWeight(1).constraintSize({ minWidth: 0 });
        if (this.snapshot.selectedGroupId !== 0) {
          Column() {
            this.actionButton((): string => '取消编辑', false, (): void => this.onClearGroupEditor());
          }.layoutWeight(1).constraintSize({ minWidth: 0 });
        }
      }
      .width('100%');
    }
  }

  @Builder
  private groupsCard() {
    ReaderCard({ specId: 'bordered-list-section' }) {
      this.heading((): string => '分组');
      if (this.snapshot.data.groups.length === 0) {
        ReaderPageState({ title: '暂无分组' }).padding({ top: 24, bottom: 24 });
      } else {
        List({ space: TOK_SPACE_XS }) {
          Repeat(this.snapshot.data.groups)
            .each((repeatItem: RepeatItem<BookGroup>) => {
            ListItem() {
              this.groupRow(repeatItem.item);
            }
          })
          .key((group: BookGroup): string => `book-group-${group.groupId}`)
          .virtualScroll({ reusable: true });
        }
        .width('100%')
        .height(Math.min(320, this.snapshot.data.groups.length * (this.managementTextRowHeight() + 60)))
        .scrollBar(BarState.Off)
        .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
      }
    }
  }

  private currentGroup(group: BookGroup): BookGroup {
    return this.snapshot.data.groups.find((candidate: BookGroup): boolean => candidate.groupId === group.groupId) ?? group;
  }

  @Builder
  private groupRow(group: BookGroup) {
          Column({ space: TOK_SPACE_XS }) {
            Row() {
              Column({ space: 2 }) {
                Text(this.currentGroup(group).groupName)
                  .fontFamily(TYPE_SHELF_MANAGEMENT_GROUP_TITLE.fontFamily)
                  .fontWeight(TYPE_SHELF_MANAGEMENT_GROUP_TITLE.fontWeight)
                  .fontSize(TYPE_SHELF_MANAGEMENT_GROUP_TITLE.fontSizeFp)
                  .lineHeight(`${TYPE_SHELF_MANAGEMENT_GROUP_TITLE.lineHeightFp ?? 21}fp`).width('100%')
                  .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
                  .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
                Text(`顺序 ${this.currentGroup(group).order} · ${this.currentGroup(group).show ? '显示' : '隐藏'}`)
                  .fontFamily(TYPE_SHELF_MANAGEMENT_META.fontFamily)
                  .fontWeight(TYPE_SHELF_MANAGEMENT_META.fontWeight)
                  .fontSize(TYPE_SHELF_MANAGEMENT_META.fontSizeFp).lineHeight(`${TYPE_SHELF_MANAGEMENT_META.lineHeightFp ?? 18}fp`).width('100%')
                  .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
                  .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
              }
              .layoutWeight(1).constraintSize({ minWidth: 0 }).alignItems(HorizontalAlign.Start);
              ReaderButton({ scheme: this.appThemeScheme, variant: 'tonal', visualSize: 'small', label: '编辑', onAction: (): void => this.onSelectGroup(group.groupId) }).flexShrink(0);
            }
            .width('100%');
            Row({ space: TOK_SPACE_XS }) {
              this.smallAction((): string => this.currentGroup(group).show ? '隐藏' : '显示', (): void => this.onToggleGroupShown(group.groupId));
              this.smallAction((): string => '删除', (): void => this.onDeleteGroup(group.groupId), 'danger');
            }
          }
          .width('100%').padding(TOK_SPACE_SM)
          .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_ROW_DIVIDER', this.appThemeScheme) });
  }

  @Builder
  private assignmentCard() {
    ReaderCard({ specId: 'editor-section' }) {
      this.heading((): string => '书籍分组');
      ReaderFormField({ editingHost: this.editingHost, scheme: this.appThemeScheme, specId: 'shelf-native', text: this.snapshot.assignmentGroupDraft, inputIdentity: `shelf-assign:${this.snapshot.selectedGroupId}`, isEditable: !this.originalPending() && !this.snapshot.busy, placeholder: '分组名；留空清除', onTextChange: this.onAssignmentGroupChanged });
      Scroll() {
        Row({ space: TOK_SPACE_XS }) {
          ForEach(this.snapshot.data.groups, (group: BookGroup) => {
            this.smallAction((): string => this.currentGroup(group).groupName,
              (): void => this.onAssignmentGroupChanged(this.currentGroup(group).groupName));
          }, (group: BookGroup): string => `assign-group-${group.groupId}`);
        }
      }
      .width('100%')
      .scrollable(ScrollDirection.Horizontal)
      .scrollBar(BarState.Off);
      List({ space: TOK_SPACE_XS }) {
        Repeat(this.snapshot.data.books)
          .each((repeatItem: RepeatItem<ShelfBook>) => {
          ListItem() {
            this.assignmentBookRow(repeatItem.item);
          }
        })
        .key((book: ShelfBook): string => `assign-book-${book.sourceId}\u0000${book.bookId}\u0000${book.group ?? '未分组'}`)
        .virtualScroll({ reusable: true });
      }
      .width('100%')
      .height(Math.min(360, Math.max(this.managementTextRowHeight(), this.snapshot.data.books.length * this.managementTextRowHeight())))
      .scrollBar(BarState.Off)
      .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
      this.actionButton((): string => '应用到所选书籍', true, (): void => this.onAssignBook());
    }
  }

  @Builder
  private assignmentBookRow(book: ShelfBook) {
        Row() {
          Column({ space: 2 }) {
            Text(book.title)
              .fontFamily(TYPE_SHELF_MANAGEMENT_BOOK_TITLE.fontFamily)
              .fontWeight(TYPE_SHELF_MANAGEMENT_BOOK_TITLE.fontWeight)
              .fontSize(TYPE_SHELF_MANAGEMENT_BOOK_TITLE.fontSizeFp)
              .lineHeight(readerLineHeightFp(TYPE_SHELF_MANAGEMENT_BOOK_TITLE.lineHeightFp, TYPE_SHELF_MANAGEMENT_BOOK_TITLE.fontSizeFp)).width('100%')
              .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
            Text(`${book.author} · ${book.group ?? '未分组'}`)
              .fontFamily(TYPE_SHELF_MANAGEMENT_META.fontFamily)
              .fontWeight(TYPE_SHELF_MANAGEMENT_META.fontWeight)
              .fontSize(TYPE_SHELF_MANAGEMENT_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_SHELF_MANAGEMENT_META.lineHeightFp, TYPE_SHELF_MANAGEMENT_META.fontSizeFp)).width('100%')
              .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
          }
          .layoutWeight(1).constraintSize({ minWidth: 0 }).alignItems(HorizontalAlign.Start);
          ReaderButton({ scheme: this.appThemeScheme, visualSize: 'small', variant: this.isSelectedBook(book) ? 'primary' : 'tonal',
            label: this.isSelectedBook(book) ? '已选择' : '选择',
            onAction: (): void => this.onSelectBook(book.sourceId, book.bookId) }).flexShrink(0);
        }
        .width('100%').padding(TOK_SPACE_SM)
        .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_ROW_DIVIDER', this.appThemeScheme) });
  }

  @Builder
  private recordsCard() {
    ReaderCard({ specId: 'bordered-list-section' }) {
      this.heading((): string => '阅读记录');
      if (this.snapshot.data.records.length === 0) {
        ReaderPageState({ title: '暂无阅读记录' }).padding({ top: 24, bottom: 24 });
      } else {
        List() {
          Repeat(this.snapshot.data.records)
            .each((repeatItem: RepeatItem<ShelfReadRecord>) => {
            ListItem() {
              this.recordRow(repeatItem.item);
            }
          })
          .key((record: ShelfReadRecord): string =>
            `read-record-${record.deviceId}:${record.bookName}:${record.lastRead}`)
          .virtualScroll({ reusable: true });
        }
        .width('100%')
        .height(Math.min(320, this.snapshot.data.records.length * this.managementTextRowHeight()))
        .scrollBar(BarState.Off)
        .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
      }
    }
  }

  @Builder
  private recordRow(record: ShelfReadRecord) {
    Column({ space: 2 }) {
      Text(record.bookName).width('100%')
        .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontFamily(TYPE_SHELF_MANAGEMENT_BOOK_TITLE.fontFamily)
        .fontWeight(TYPE_SHELF_MANAGEMENT_BOOK_TITLE.fontWeight)
        .fontSize(TYPE_SHELF_MANAGEMENT_BOOK_TITLE.fontSizeFp)
        .lineHeight(`${TYPE_SHELF_MANAGEMENT_BOOK_TITLE.lineHeightFp ?? 18}fp`)
        .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
      Text(`${this.formatDuration(record.readTime)} · ${this.formatTimestamp(record.lastRead)}`).width('100%')
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontFamily(TYPE_SHELF_MANAGEMENT_META.fontFamily)
        .fontWeight(TYPE_SHELF_MANAGEMENT_META.fontWeight)
        .fontSize(TYPE_SHELF_MANAGEMENT_META.fontSizeFp).lineHeight(`${TYPE_SHELF_MANAGEMENT_META.lineHeightFp ?? 18}fp`)
        .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
    }.width('100%').constraintSize({ minHeight: 44 }).padding({ top: 8, bottom: 8 })
      .alignItems(HorizontalAlign.Start);
  }

  private managementTextRowHeight(): number {
    if (this.readerWindowMetricsRevision < 0) return 76;
    const scale = ReaderWindowCoordinator.metrics().systemFontScale;
    const titleLine = TYPE_SHELF_MANAGEMENT_BOOK_TITLE.lineHeightFp ?? 18;
    const textHeight = Math.max(TYPE_SHELF_MANAGEMENT_GROUP_TITLE.lineHeightFp ?? 21, titleLine * 2) +
      (TYPE_SHELF_MANAGEMENT_META.lineHeightFp ?? 18);
    return Math.max(76, Math.ceil(textHeight * (Number.isFinite(scale) && scale > 0 ? scale : 1) + 26));
  }

  @Builder
  private heading(label: () => string) {
    Text(label()).width('100%')
      .fontFamily(TYPE_SHELF_MANAGEMENT_HEADING.fontFamily)
      .fontWeight(TYPE_SHELF_MANAGEMENT_HEADING.fontWeight)
      .fontSize(TYPE_SHELF_MANAGEMENT_HEADING.fontSizeFp)
      .lineHeight(readerLineHeightFp(TYPE_SHELF_MANAGEMENT_HEADING.lineHeightFp, TYPE_SHELF_MANAGEMENT_HEADING.fontSizeFp))
      .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
  }

  @Builder
  private actionButton(label: () => string, primary: boolean, action: () => void) {
    ReaderButton({ scheme: this.appThemeScheme, variant: primary ? 'primary' : 'tonal', label: label(), layout: 'full',
      actionEnabled: !this.snapshot.busy && this.snapshot.mutationBlocked !== true,
      onAction: (): void => { if (!this.snapshot.busy && this.snapshot.mutationBlocked !== true) action(); } }).width('100%');
  }

  @Builder
  private smallAction(label: () => string, action: () => void, variant: ReaderButtonVariant = 'tonal') {
    ReaderButton({ scheme: this.appThemeScheme, variant, visualSize: 'small', label: label(),
      actionEnabled: !this.snapshot.busy && this.snapshot.mutationBlocked !== true,
      onAction: (): void => { if (!this.snapshot.busy && this.snapshot.mutationBlocked !== true) action(); } });
  }

  private isSelectedBook(book: ShelfBook): boolean {
    return book.sourceId === this.snapshot.selectedSourceId && book.bookId === this.snapshot.selectedBookId;
  }


  private formatDuration(milliseconds: number): string {
    if (milliseconds <= 0) return '0 分钟';
    const minutes = Math.floor(milliseconds / 60000);
    if (minutes < 60) return `${minutes} 分钟`;
    return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
  }

  private formatTimestamp(milliseconds: number): string {
    if (milliseconds <= 0) return '暂无';
    return new Date(milliseconds).toLocaleString();
  }
}
