import { LengthMetrics } from '@kit.ArkUI';
import type { ShelfBook } from '@reader/foundation-contracts';
import { bookCoverDisplayUrl, bookCoverKindLabel, rememberBookCoverFailure } from '../../../app/library/BookCoverDisplay';
import { resolveEffectiveCover } from '../../../common/reading/CoverChangePolicy';
import { BookCoverFailureCache } from '../../../app/library/BookCoverFailureCache';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import { BookshelfViewModeHost, type BookshelfViewModeSnapshot } from '../application/BookshelfFlowGateway';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import type { ReaderPageChromeMode } from '../../../ui/layout/ReaderPageChromeFrame';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderSecondaryActionGroup, type ReaderSecondaryAction, type ReaderSecondaryChrome } from '../../../ui/chrome/ReaderSecondaryChrome';
import { CategorySection } from '../../../ui/patterns/CategorySection';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderVisualChoiceOption, ReaderVisualChoiceStrip } from '../../../ui/controls/ReaderVisualChoiceStrip';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressOpacity, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { TOK_BORDER_W, TOK_SPACE_MD, TOK_SPACE_SM, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_SHELF_LIST_AUTHOR,
  TYPE_SHELF_LIST_STATUS,
  TYPE_SHELF_LIST_TITLE,
  TYPE_SHELF_MANAGEMENT_BODY,
  TYPE_SHELF_MANAGEMENT_BOOK_TITLE,
  TYPE_SHELF_MANAGEMENT_GROUP_TITLE,
  TYPE_SHELF_MANAGEMENT_HEADING,
  TYPE_SHELF_MANAGEMENT_META,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { NoCoverCover } from '../../../ui/patterns/NoCoverCover';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import { ReaderCard } from '../../../ui/surfaces/ReaderCard';
import { readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import type { ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import type { SettingsOperationProjection } from '../../settings/application/SettingsGateway';
import type { BookGroup, BookshelfManagementData, ShelfReadRecord } from '../application/BookshelfManagementGateway';
import type { BookshelfManagementSnapshot } from '../application/BookshelfManagementOrchestrator';
import { BookshelfManagementPresentation, BookshelfMutationPresentation, type BookshelfSelection } from '../presentation/BookshelfPresentations';
import { ShelfBookPresentation } from '../presentation/ShelfBookPresentation';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_INVARIANT_PROPERTY } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
function selectionKey(book: ShelfBook): string { return book.sourceId + '\u0000' + book.bookId; }

function shelfRowKey(book: ShelfBook): string { return JSON.stringify([book.sourceId, book.bookId]); }

interface ShelfSelectionRow {
  book: ShelfBook;
  selected: boolean;
  progress: string;
}

function shelfEffectiveCoverUrl(book: ShelfBook): string | undefined {
  return bookCoverDisplayUrl(resolveEffectiveCover(
    book.sourceId, book.coverUrl, book.customCoverUrl, book.customCoverSourceId,
    book.effectiveCoverUrl, book.effectiveCoverSourceId,
  ).effectiveCoverUrl);
}

function selectionRowChanged(previous: ShelfSelectionRow, next: ShelfSelectionRow): boolean {
  return previous.selected !== next.selected || previous.progress !== next.progress ||
    previous.book.title !== next.book.title || previous.book.author !== next.book.author ||
    shelfEffectiveCoverUrl(previous.book) !== shelfEffectiveCoverUrl(next.book) || previous.book.kind !== next.book.kind ||
    previous.book.contentKind !== next.book.contentKind;
}

const MANAGEMENT_LIST_MAX_HEIGHT_VP = 360;
const BOOKSHELF_VIEW_OPTIONS: ReaderVisualChoiceOption[] = [
  new ReaderVisualChoiceOption('cover', '封面', 'bookshelf-cover'),
  new ReaderVisualChoiceOption('list', '列表', 'bookshelf-list'),
];

@Component
struct BookshelfMultiSelectRow {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @Prop book: ShelfBook;
  @Prop isSelected: boolean = false;
  @Prop progress: string = '';
  @Prop reduceMotion: boolean = false;
  @Prop isPressed: boolean = false;
  @Prop scheme: string = 'day';
  @Prop coverFailed: boolean = false;
  onCoverError: (coverUrl: string) => void = (_coverUrl: string): void => {};
  onRowTouch: (event: TouchEvent) => void = (_event: TouchEvent): void => {};
  onToggle: () => void = (): void => {};

  private hasCover(): boolean {
    return shelfEffectiveCoverUrl(this.book) !== undefined && !this.coverFailed;
  }

  build() {
    Row({ space: 12 }) {
      Stack({ alignContent: Alignment.BottomEnd }) {
        Stack() {
          if (this.hasCover()) {
            Image(shelfEffectiveCoverUrl(this.book) ?? '')
              .width(54).height(76).objectFit(ImageFit.Cover).borderRadius(6)
              .autoResize(true)
              .sourceSize({ width: 54, height: 76 })
              .onError((): void => { this.onCoverError(shelfEffectiveCoverUrl(this.book) ?? ''); });
          } else {
            NoCoverCover({
              coverWidth: 54, coverHeight: 76, glyph: this.book.title,
              kindLabel: bookCoverKindLabel(this.book.sourceId, this.book.contentKind, this.book.kind),
              author: this.book.author, cornerRadius: 6,
            });
          }
        }
        .width(54).height(76)
        .backgroundColor(readerAppColor(this.hasCover() ? 'app.cover.placeholder' :
          (this.book.contentKind === 'manga' ? 'app.cover.comicSurfaceStart' : 'app.cover.novelSurfaceStart'), this.scheme))
        .borderRadius(6).clip(true);

        Stack({ alignContent: Alignment.Center }) {
          if (this.isSelected) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('check'),
              iconSize: 12,
              iconColor: readerAppColor('TOK_ON_PRIMARY', this.scheme),
            });
          }
        }
        .width(20).height(20).margin({ right: 3, bottom: 3 })
        .backgroundColor(readerAppColor(this.isSelected ? 'TOK_PRIMARY_DARK' : 'TOK_SURFACE_TRANSLUCENT', this.scheme))
        .border({ width: this.isSelected ? 0 : 1.5, color: readerAppColor('TOK_LINE_STRONG', this.scheme) })
        .borderRadius(10).shadow(readerSurfaceElevation('control', this.scheme))
        .accessibilityLevel('no');
      }.width(54).height(76);

      Column({ space: 3 }) {
        Text(this.book.title)
          .width('100%')
          .fontFamily(TYPE_SHELF_LIST_TITLE.fontFamily).fontWeight(FontWeight.Bold)
          .fontSize(TYPE_SHELF_LIST_TITLE.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_SHELF_LIST_TITLE.lineHeightFp, TYPE_SHELF_LIST_TITLE.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.scheme))
          .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
        Text(this.book.author.trim().length > 0 ? this.book.author : '未知作者')
          .width('100%')
          .fontFamily(TYPE_SHELF_LIST_AUTHOR.fontFamily).fontWeight(FontWeight.Regular)
          .fontSize(TYPE_SHELF_LIST_AUTHOR.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_SHELF_LIST_AUTHOR.lineHeightFp, TYPE_SHELF_LIST_AUTHOR.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.scheme))
          .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
        Text(this.progress)
          .width('100%')
          .fontFamily(TYPE_SHELF_LIST_STATUS.fontFamily).fontWeight(FontWeight.Medium)
          .fontSize(TYPE_SHELF_LIST_STATUS.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_SHELF_LIST_STATUS.lineHeightFp, TYPE_SHELF_LIST_STATUS.fontSizeFp))
          .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
          .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }.alignItems(HorizontalAlign.Start).layoutWeight(1);
    }.width('100%').padding(12).borderRadius(14)
      .border({
        width: this.isSelected ? 1 : TOK_BORDER_W,
        color: readerAppColor(this.isSelected ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.scheme),
      })
      .attributeModifier(new ReaderPressFeedback(
        readerAppColor(this.isSelected ? 'TOK_PRIMARY_SOFT' : 'TOK_CARD_BG', this.scheme),
        this.scheme, 14, 14, true, this.isPressed, false))
      .scale(readerPressScale(this.isPressed, this.reduceMotion))
      .opacity(readerPressOpacity(this.isPressed, this.reduceMotion))
      .accessibilityText(this.book.title).accessibilitySelected(this.isSelected)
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
  @Prop variant: 'primary' | 'tonal' | 'subtle' | 'danger' | undefined = undefined;
  onAction: () => void = (): void => {};

  build() {
    ReaderButton({
      label: this.label,
      scheme: this.scheme,
      visualSize: 'small',
      variant: this.variant ?? (this.primary ? 'primary' : 'tonal'),
      actionEnabled: this.actionEnabled,
      primary: this.primary,
      onAction: (): void => { if (this.actionEnabled) this.onAction(); },
    });
  }
}

@Component
struct BookshelfMultiSelectPage {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop @Watch('reconcileSelection') books: ShelfBook[] = [];
  @Prop initialSelectedKey: string = '';
  @Prop headerTopSafeInset: number = 0;
  @Prop chromeMode: ReaderPageChromeMode = 'auto';
  @Prop busy: boolean = false;
  @Prop ready: boolean = true;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  isInputAllowed?: () => boolean = undefined;
  onCancel: () => void = (): void => {};
  onRemoveSelected: (keys: string[]) => void = (_keys: string[]): void => {};
  onGroupSelected: (keys: string[]) => void = (_keys: string[]): void => {};
  @State private selected: string[] = [];
  @State private pressed: string = '';
  @State private coverFailures: string[] = BookCoverFailureCache.snapshotUrls();
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key; });
  });
  private readonly rows = new ReaderArrayDataSource<ShelfSelectionRow>();
  private waitingForInitial = true;

  aboutToAppear(): void { this.coverFailures = BookCoverFailureCache.snapshotUrls(); this.reconcileSelection(); }
  aboutToDisappear(): void { this.rowPress.cancel(); }
  private inputAllowed(): boolean { return this.ready && !this.busy && (this.isInputAllowed?.() ?? true); }

  private applySelection(keys: string[]): void {
    this.selected = keys;
    const selected = new Set<string>(keys);
    const rows = this.books.map((book: ShelfBook): ShelfSelectionRow => ({
      book, selected: selected.has(selectionKey(book)), progress: ShelfBookPresentation.listProgress(book),
    }));
    this.rows.syncRows(rows, (row: ShelfSelectionRow): string => shelfRowKey(row.book), selectionRowChanged);
  }

  private reconcileSelection(): void {
    const keys = new Set<string>(this.books.map(selectionKey));
    if (this.waitingForInitial && this.initialSelectedKey !== '' && keys.has(this.initialSelectedKey)) {
      this.waitingForInitial = false;
      this.applySelection([this.initialSelectedKey]);
    } else {
      this.applySelection(this.selected.filter((key: string): boolean => keys.has(key)));
    }
  }
  private toggle(key: string): void {
    if (!this.inputAllowed() || !this.books.some((book: ShelfBook): boolean => selectionKey(book) === key)) return;
    this.waitingForInitial = false;
    this.applySelection(this.selected.includes(key) ?
      this.selected.filter((item: string): boolean => item !== key) : this.selected.concat(key));
  }

  private selectAllLabel(): string {
    return this.books.length > 0 && this.selected.length === this.books.length ? '取消全选' : '全选';
  }

  private toggleAll(): void {
    if (!this.inputAllowed() || this.books.length === 0) return;
    this.waitingForInitial = false;
    this.applySelection(this.selected.length === this.books.length ? [] : this.books.map(selectionKey));
  }

  private cancelAllowed(): boolean { return !this.busy && (this.isInputAllowed?.() ?? true); }

  private cancelSelection(): void {
    if (this.cancelAllowed()) this.onCancel();
  }

  private selectionActions(): ReaderSecondaryAction[] {
    return [{
      id: 'reader-bookshelf-multiselect-select-all', label: this.selectAllLabel(),
      symbol: readerUiSymbol(this.books.length > 0 && this.selected.length === this.books.length ? 'minus' : 'check'),
      enabled: this.inputAllowed() && this.books.length > 0,
      onAction: (): void => this.toggleAll(),
    }];
  }

  @Builder
  private selectionTrailing() {
    ReaderSecondaryActionGroup({ actions: this.selectionActions(), active: this.inputAllowed(), nativeTitle: false });
  }

  @Builder
  private selectionHeader() {
    PageBackBar({ floating: true, centered: true, chromeMode: this.chromeMode,
      secondaryChrome: this.secondaryChrome,
      title: '已选择 ' + this.selected.length.toString() + ' 本',
      backSymbol: 'close', backLabel: '退出多选', backFocusId: 'reader-bookshelf-multiselect-cancel',
      backEnabled: this.cancelAllowed(), balancedCenteredSlots: true,
      secondaryActions: this.selectionActions(),
      onBack: (): void => this.cancelSelection(),
      trailing: (): void => { this.selectionTrailing(); },
    });
  }

  @Builder
  private selectionList() {
    if (!this.ready || this.books.length === 0) {
      ListItem() { ReaderPageState({ padded: false, title: this.ready ? '没有可管理的书籍' : '', loading: !this.ready }).padding({ top: 24, bottom: 24 }); }
    } else {
      LazyForEach(this.rows, (row: ShelfSelectionRow): void => {
        this.selectionItem(row.book, row.selected, row.progress);
      }, (row: ShelfSelectionRow): string => this.rows.renderKey(row));
    }
  }

  @Builder
  private selectionItem(book: ShelfBook, isSelected: boolean, progress: string) {
    ListItem() {
      Column() {
        BookshelfMultiSelectRow({
          book, isSelected, progress,
          isPressed: this.inputAllowed() && this.pressed === selectionKey(book),
          reduceMotion: this.reduceMotion,
          scheme: this.scheme,
          coverFailed: this.coverFailures.includes(shelfEffectiveCoverUrl(book) ?? ''),
          onCoverError: (coverUrl: string): void => {
            if (coverUrl.length === 0) return;
            BookCoverFailureCache.recordFailure(coverUrl);
            this.coverFailures = rememberBookCoverFailure(this.coverFailures, coverUrl);
          },
          onRowTouch: (event: TouchEvent): void => { this.rowPress.observe(event, selectionKey(book), this.inputAllowed()); },
          onToggle: (): void => this.toggle(selectionKey(book)),
        });
      }.width('100%').padding({ bottom: 8 });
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
      ReaderButton({ scheme: this.scheme, variant: 'subtle', label: this.selectAllLabel(),
        actionEnabled: this.inputAllowed() && this.books.length > 0, onAction: (): void => this.toggleAll() });
      ReaderButton({ scheme: this.scheme, variant: 'tonal', label: '分组',
        focusId: 'reader-bookshelf-multiselect-group',
        actionEnabled: this.inputAllowed() && this.selected.length > 0,
        onAction: (): void => { if (this.inputAllowed()) this.onGroupSelected(this.selected.slice()); } });
      ReaderButton({ scheme: this.scheme, label: `移除 (${this.selected.length})`, variant: 'danger',
        actionEnabled: this.inputAllowed() && this.selected.length > 0,
        onAction: (): void => { if (this.inputAllowed()) this.onRemoveSelected(this.selected.slice()); } });
    }.width('100%').padding(TOK_SPACE_SM)
      .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD
        ? { role: 'primary-dock', id: 'bookshelf-multi-select-remove' } as LayoutInvariantTag : undefined);
  }

  build() {
    ReaderStandardPage({ variant: 'management', floatingHeader: true, chromeMode: this.chromeMode,
      secondaryChrome: this.secondaryChrome,
      headerTopSafeInset: this.headerTopSafeInset,
      footerMode: 'floatingActionBar', scrollOwner: 'native-list',
      onNativeListScrollStart: (): void => this.rowPress.cancel(),
      header: (): void => { this.selectionHeader(); },
      nativeListItems: (): void => { this.selectionList(); },
      footer: (): void => { this.selectionFooter(); },
    });
  }
}

interface BookshelfMultiSelectPaint {
  selection: BookshelfSelection;
  busy: boolean;
}

@Component
export struct BookshelfMultiSelectSurface {
  @ObjectLink @Watch('capturePaint') presentation: BookshelfMutationPresentation;
  @Prop headerTopSafeInset: number = 0;
  @Prop chromeMode: ReaderPageChromeMode = 'auto';
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  isInputAllowed: (identity: number) => boolean = (_identity: number): boolean => false;
  onCancel: (identity: number) => void = (_identity: number): void => {};
  onRemoveSelected: (identity: number, keys: string[]) => void = (_identity: number, _keys: string[]): void => {};
  onGroupSelected: (identity: number, keys: string[]) => void = (_identity: number, _keys: string[]): void => {};
  @State private painted: BookshelfMultiSelectPaint | undefined = undefined;

  aboutToAppear(): void { this.capturePaint(); }

  private capturePaint(): void {
    const selection = this.presentation.selection;
    // A list refresh replaces the selection inside its current route opening.
    if (!this.presentation.isSelectionCurrent(selection.identity) ||
      (this.painted !== undefined && this.painted.selection.navigation !== selection.navigation)) return;
    this.painted = { selection, busy: this.presentation.selectionBusy() };
  }

  build() {
    if (this.painted !== undefined) {
      ForEach([this.painted.selection.identity], (identity: number): void => {
        BookshelfMultiSelectPage({
          books: this.painted!.selection.books, initialSelectedKey: this.painted!.selection.initialKey,
          ready: this.painted!.selection.ready, busy: this.painted!.busy,
          headerTopSafeInset: this.headerTopSafeInset, secondaryChrome: this.secondaryChrome, chromeMode: this.chromeMode,
          isInputAllowed: (): boolean => this.isInputAllowed(identity),
          onCancel: (): void => this.onCancel(identity),
          onRemoveSelected: (keys: string[]): void => this.onRemoveSelected(identity, keys),
          onGroupSelected: (keys: string[]): void => this.onGroupSelected(identity, keys),
        });
      }, (identity: number): string => identity.toString());
    }
  }
}

interface BookshelfManagementPaint {
  identity: string;
  snapshot: BookshelfManagementSnapshot;
  recovery: ReaderRecoveryView;
}

@Component
export struct BookshelfManagementSurface {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @ObjectLink @Watch('onPresentationChanged') presentation: BookshelfManagementPresentation;
  @Prop headerTopSafeInset: number = 0;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private navigation: ReaderNavigationPreferences = defaultNavigationPreferences();
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @State private name: string = '';
  @State private order: string = '0';
  @State private groupId: number = 0;
  @State private target: ShelfBook | undefined = undefined;
  @State private assignment: string = '';
  @State private painted: BookshelfManagementPaint | undefined = undefined;
  onBack: () => void = (): void => {};
  private readonly editing = new ReaderEditingVisibility();
  private readonly alertOwner = new ReaderNativeAlertOwner();
  private readonly groups = new ReaderArrayDataSource<BookGroup>();
  private readonly books = new ReaderArrayDataSource<ShelfBook>();
  private readonly records = new ReaderArrayDataSource<ShelfReadRecord>();
  private lastData: BookshelfManagementData | undefined = undefined;

  aboutToAppear(): void { this.onPresentationChanged(); }

  private onPresentationChanged(): void {
    this.capturePaint();
    this.syncManagementRows();
  }

  private syncManagementRows(): void {
    const data = this.painted?.snapshot.data;
    if (data === undefined || data === this.lastData) return;
    this.lastData = data;
    this.groups.syncRows(data.groups, (group: BookGroup): string => String(group.groupId),
      (prev: BookGroup, next: BookGroup): boolean =>
        prev.groupName !== next.groupName || prev.order !== next.order || prev.show !== next.show);
    this.books.syncRows(data.books, shelfRowKey, (prev: ShelfBook, next: ShelfBook): boolean =>
      prev.title !== next.title || prev.author !== next.author || prev.group !== next.group);
    this.records.syncRows(data.records, (record: ShelfReadRecord): string => JSON.stringify([record.deviceId, record.bookName]),
      (prev: ShelfReadRecord, next: ShelfReadRecord): boolean => prev.readTime !== next.readTime);
  }

  private capturePaint(): void {
    const identity = this.presentation.identity;
    if (this.presentation.host(identity) === undefined ||
      (this.painted !== undefined && this.painted.identity !== identity)) return;
    this.painted = { identity, snapshot: this.presentation.snapshot, recovery: this.presentation.recovery() };
  }

  aboutToDisappear(): void {
    this.alertOwner.retire();
  }

  private confirmDeleteGroup(identity: string, group: BookGroup): void {
    const isCurrent = (): boolean => this.inputAllowed(identity);
    if (!isCurrent()) return;
    try {
      this.alertOwner.present(
        (options: ReaderNativeAlertOptions): void => this.getUIContext().showAlertDialog(options),
        'confirmation-cancelable',
        {
          title: '删除分组',
          message: `确认删除“${group.groupName}”？组内书籍不会被删除。`,
          primaryButton: { value: '取消', action: (): void => {} },
          secondaryButton: {
            value: '删除',
            style: DialogButtonStyle.HIGHLIGHT,
            action: (): void => {
              if (this.inputAllowed(identity)) void this.presentation.host(identity)?.deleteGroup(group.groupId, identity);
            },
          },
        },
        isCurrent,
      );
    } catch (_) {
      /* UIContext may already be retired. */
    }
  }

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
  private managementHeader(identity: string) {
    PageBackBar({ floating: true, centered: true, title: '书架数据管理', secondaryChrome: this.secondaryChrome,
      onBack: (): void => { if (this.presentation.host(identity) !== undefined) this.onBack(); } });
  }

  private readingSummary(): string {
    const data = this.painted!.snapshot.data;
    const minutes = Math.floor(data.totalReadTime / 60000);
    const duration = minutes < 60 ? `${minutes} 分钟` : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
    const latest = data.latestReadAt > 0 ? new Date(data.latestReadAt).toLocaleString() : '暂无';
    return `累计 ${duration} · 最近 ${latest}`;
  }

  @Builder
  private cardHeading(label: string) {
    Text(label).width('100%')
      .fontFamily(TYPE_SHELF_MANAGEMENT_HEADING.fontFamily)
      .fontWeight(TYPE_SHELF_MANAGEMENT_HEADING.fontWeight)
      .fontSize(TYPE_SHELF_MANAGEMENT_HEADING.fontSizeFp)
      .lineHeight(readerLineHeightFp(TYPE_SHELF_MANAGEMENT_HEADING.lineHeightFp, TYPE_SHELF_MANAGEMENT_HEADING.fontSizeFp))
      .fontColor(readerAppColor('TOK_INK', this.scheme));
  }

  private contentTopPadding(): number {
    this.metricsRevision;
    return this.secondaryChrome?.nativeTitle(this.navigation) === true ? 0 : TOK_SPACE_MD;
  }

  @Builder
  private main(identity: string) {
    Column({ space: TOK_SPACE_MD }) {
      ReaderRecoveryNotice({ view: this.painted!.recovery,
        busy: this.painted!.snapshot.busy,
        secondaryActionLabel: this.painted!.snapshot.managementMutation?.canContinueOriginal === true ? '继续原操作' : '',
        onReconcile: (generation: number): void => this.presentation.host(identity)?.reconcile(generation, identity),
        onSecondaryAction: (generation: number): void => this.presentation.host(identity)?.continueOriginal(generation, identity) });
      if (this.painted!.snapshot.busy) {
        ReaderPageState({ variant: 'inline', padded: false, loading: true, message: this.painted!.snapshot.statusMessage });
      }

      ReaderCard({ specId: 'bordered-list-section' }) {
        Column({ space: TOK_SPACE_XS }) {
          this.cardHeading('书架概览');
          Text(`${this.painted!.snapshot.data.books.length} 本书 · ${this.painted!.snapshot.data.groups.length} 个分组 · ${this.painted!.snapshot.data.records.length} 条阅读记录`)
            .fontFamily(TYPE_SHELF_MANAGEMENT_BODY.fontFamily)
            .fontSize(TYPE_SHELF_MANAGEMENT_BODY.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SHELF_MANAGEMENT_BODY.lineHeightFp, TYPE_SHELF_MANAGEMENT_BODY.fontSizeFp))
            .fontColor(readerAppColor('TOK_INK', this.scheme));
          Text(this.readingSummary())
            .fontFamily(TYPE_SHELF_MANAGEMENT_META.fontFamily)
            .fontSize(TYPE_SHELF_MANAGEMENT_META.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SHELF_MANAGEMENT_META.lineHeightFp, TYPE_SHELF_MANAGEMENT_META.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.scheme));
        }.width('100%').padding(TOK_SPACE_SM).alignItems(HorizontalAlign.Start);
      }

      ReaderCard({ specId: 'bordered-list-section' }) {
        Column({ space: TOK_SPACE_SM }) {
          this.cardHeading('分组管理');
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
          if (this.painted!.snapshot.data.groups.length > 0) {
            List({ space: TOK_SPACE_SM }) {
              LazyForEach(this.groups, (group: BookGroup): void => {
                ListItem() {
                  Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center,
                    space: { main: LengthMetrics.vp(TOK_SPACE_XS), cross: LengthMetrics.vp(TOK_SPACE_XS) } }) {
                    Text(group.groupName)
                      .width(this.systemFontScale >= 1.6 ? '100%' : undefined).flexGrow(1)
                      .fontFamily(TYPE_SHELF_MANAGEMENT_GROUP_TITLE.fontFamily)
                      .fontWeight(FontWeight.Medium)
                      .fontSize(TYPE_SHELF_MANAGEMENT_GROUP_TITLE.fontSizeFp)
                      .lineHeight(readerLineHeightFp(TYPE_SHELF_MANAGEMENT_GROUP_TITLE.lineHeightFp, TYPE_SHELF_MANAGEMENT_GROUP_TITLE.fontSizeFp))
                      .fontColor(readerAppColor('TOK_INK', this.scheme))
                      .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
                    BookshelfManagementActionButton({
                      label: '编辑',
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
                    ReaderButton({ label: '删除', scheme: this.scheme, visualSize: 'small', variant: 'danger', actionEnabled: this.inputAllowed(identity),
                      onAction: (): void => {
                        this.confirmDeleteGroup(identity, group);
                      } });
                  }.width('100%').constraintSize({ minHeight: 52 }).padding({ top: 6, bottom: 6 })
                    .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) });
                }
              }, (group: BookGroup): string => this.groups.renderKey(group));
            }.width('100%').constraintSize({ maxHeight: MANAGEMENT_LIST_MAX_HEIGHT_VP })
              .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
          }
        }.width('100%').padding(TOK_SPACE_SM).alignItems(HorizontalAlign.Start);
      }

      if (this.painted!.snapshot.data.books.length > 0) {
        ReaderCard({ specId: 'bordered-list-section' }) {
          Column({ space: TOK_SPACE_SM }) {
            this.cardHeading('书籍分组');
            List({ space: TOK_SPACE_SM }) {
              LazyForEach(this.books, (book: ShelfBook): void => {
                ListItem() {
                  Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center,
                    space: { main: LengthMetrics.vp(TOK_SPACE_SM), cross: LengthMetrics.vp(TOK_SPACE_SM) } }) {
                    Column({ space: 2 }) {
                      Text(book.title)
                        .fontFamily(TYPE_SHELF_MANAGEMENT_BOOK_TITLE.fontFamily)
                        .fontWeight(FontWeight.Medium)
                        .fontSize(TYPE_SHELF_MANAGEMENT_BOOK_TITLE.fontSizeFp)
                        .lineHeight(readerLineHeightFp(TYPE_SHELF_MANAGEMENT_BOOK_TITLE.lineHeightFp, TYPE_SHELF_MANAGEMENT_BOOK_TITLE.fontSizeFp))
                        .fontColor(readerAppColor('TOK_INK', this.scheme))
                        .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
                      Text(`${book.author} · ${book.group ?? '未分组'}`)
                        .fontFamily(TYPE_SHELF_MANAGEMENT_META.fontFamily)
                        .fontSize(TYPE_SHELF_MANAGEMENT_META.fontSizeFp)
                        .lineHeight(readerLineHeightFp(TYPE_SHELF_MANAGEMENT_META.lineHeightFp, TYPE_SHELF_MANAGEMENT_META.fontSizeFp))
                        .fontColor(readerAppColor('TOK_MUTED', this.scheme))
                        .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
                    }.width(this.systemFontScale >= 1.6 ? '100%' : undefined).flexGrow(1).alignItems(HorizontalAlign.Start);
                    ReaderButton({
                      scheme: this.scheme, visualSize: 'small',
                      variant: this.target !== undefined && selectionKey(this.target) === selectionKey(book) ? 'primary' : 'tonal',
                      label: this.target !== undefined && selectionKey(this.target) === selectionKey(book) ? '已选择' : '选择',
                      actionEnabled: this.inputAllowed(identity),
                      onAction: (): void => {
                        if (this.inputAllowed(identity)) { this.target = book; this.assignment = book.group ?? ''; }
                      },
                    });
                  }.width('100%').padding({ top: 8, bottom: 8 })
                    .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) });
                }
              }, (book: ShelfBook): string => this.books.renderKey(book));
            }.width('100%').constraintSize({ maxHeight: MANAGEMENT_LIST_MAX_HEIGHT_VP })
              .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
            if (this.target !== undefined) {
              ReaderFormField({ specId: 'shelf-native', scheme: this.scheme, editingHost: this.editing, text: this.assignment,
                placeholder: '分组名（留空则移出分组）', isEditable: this.inputAllowed(identity),
                onTextChange: (value: string): void => { this.assignment = value; } });
              BookshelfManagementActionButton({
                label: '应用分组',
                scheme: this.scheme,
                primary: true,
                actionEnabled: this.inputAllowed(identity),
                onAction: (): void => {
                  if (this.target !== undefined) void this.presentation.host(identity)?.assignBookGroup(this.target, this.assignment.trim(), identity);
                },
              });
            }
          }.width('100%').padding(TOK_SPACE_SM).alignItems(HorizontalAlign.Start);
        }
      }

      if (this.painted!.snapshot.data.records.length > 0) {
        ReaderCard({ specId: 'bordered-list-section' }) {
          Column({ space: TOK_SPACE_XS }) {
            this.cardHeading('阅读记录');
            List({ space: TOK_SPACE_XS }) {
              LazyForEach(this.records, (record: ShelfReadRecord): void => {
                ListItem() {
                  Column({ space: 2 }) {
                    Text(record.bookName)
                      .fontFamily(TYPE_SHELF_MANAGEMENT_BOOK_TITLE.fontFamily)
                      .fontWeight(FontWeight.Medium)
                      .fontSize(TYPE_SHELF_MANAGEMENT_BOOK_TITLE.fontSizeFp)
                      .lineHeight(readerLineHeightFp(TYPE_SHELF_MANAGEMENT_BOOK_TITLE.lineHeightFp, TYPE_SHELF_MANAGEMENT_BOOK_TITLE.fontSizeFp))
                      .fontColor(readerAppColor('TOK_INK', this.scheme))
                      .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
                    Text(`${Math.floor(record.readTime / 60000)} 分钟`)
                      .fontFamily(TYPE_SHELF_MANAGEMENT_META.fontFamily)
                      .fontSize(TYPE_SHELF_MANAGEMENT_META.fontSizeFp)
                      .lineHeight(readerLineHeightFp(TYPE_SHELF_MANAGEMENT_META.lineHeightFp, TYPE_SHELF_MANAGEMENT_META.fontSizeFp))
                      .fontColor(readerAppColor('TOK_MUTED', this.scheme))
                      .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
                  }.width('100%').padding({ top: 6, bottom: 6 }).alignItems(HorizontalAlign.Start)
                    .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) });
                }
              }, (record: ShelfReadRecord): string => this.records.renderKey(record));
            }.width('100%').constraintSize({ maxHeight: MANAGEMENT_LIST_MAX_HEIGHT_VP })
              .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
          }.width('100%').padding(TOK_SPACE_SM).alignItems(HorizontalAlign.Start);
        }
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
      .padding({ top: this.contentTopPadding(), bottom: TOK_SPACE_MD });
  }

  build() {
    if (this.painted !== undefined) {
      ForEach([this.painted.identity], (identity: string): void => {
        ReaderStandardPage({ variant: 'management', floatingHeader: true, headerTopSafeInset: this.headerTopSafeInset,
          secondaryChrome: this.secondaryChrome,
          editingHost: this.editing, header: (): void => { this.managementHeader(identity); },
          content: (): void => { this.main(identity); } });
      }, (identity: string): string => identity);
    }
  }
}

@Component
export struct BookshelfSettingsPage {
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  @Prop autoCheckUpdate: boolean = true;
  @Prop navigationGeneration: number = 0;
  @Prop operation: SettingsOperationProjection = { action: 'load' };
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private navigation: ReaderNavigationPreferences = defaultNavigationPreferences();
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @StorageLink('readerBookshelfViewMode') private mode: string = 'list';
  @State private viewModeStatus: BookshelfViewModeSnapshot = { canonical: undefined };
  private mounted: boolean = false;
  private readonly modes = BookshelfViewModeHost.instance;
  isInputAllowed?: () => boolean = undefined;
  onRetryAccepted: (generation: number, navigation?: number) => void = (_generation: number): void => {};
  onReconcile: (generation: number, navigation?: number) => void = (_generation: number): void => {};
  onBack: () => void = (): void => {};
  onAutoCheckUpdate: (enabled: boolean) => void = (_enabled: boolean): void => {};
  aboutToAppear(): void {
    this.mounted = true;
    const gen = this.navigationGeneration;
    void this.modes.load((): boolean => this.mounted && gen === this.navigationGeneration)
      .then((res: BookshelfViewModeSnapshot | undefined): void => {
        if (!this.mounted || gen !== this.navigationGeneration || res === undefined) return;
        this.viewModeStatus = res;
        if (res.canonical !== undefined) this.mode = res.canonical;
      }).catch((): void => { /* View-mode load failure is surfaced via status receipt. */ });
  }
  aboutToDisappear(): void { this.mounted = false; }
  private selectViewMode(value: string, generation: number): void {
    const allowed = (): boolean => this.mounted && this.inputAllowed(generation);
    if (!allowed() || (value !== 'cover' && value !== 'list')) return;
    void this.modes.save(value, allowed).then((res: BookshelfViewModeSnapshot | undefined): void => {
      if (!this.mounted || generation !== this.navigationGeneration || res === undefined) return;
      this.viewModeStatus = res;
      if (res.canonical !== undefined) this.mode = res.canonical;
    }).catch((): void => { /* View-mode save failure is surfaced via status receipt. */ });
  }
  private inputAllowed(navigation: number): boolean {
    return navigation === this.navigationGeneration && (this.isInputAllowed?.() ?? true);
  }
  private updating(): boolean {
    return this.operation.canRetryAccepted === true || this.operation.receipt?.receipt.confirmation === 'unknown' ||
      this.operation.receipt?.facts.blocked === true || this.operation.receipt?.facts.fact === 'refreshing';
  }
  private contentTopPadding(): number {
    this.metricsRevision;
    return !this.embeddedWide && this.secondaryChrome?.nativeTitle(this.navigation) === true ? 0 : TOK_SPACE_MD;
  }
  @Builder
  private settingsHeader() {
    PageBackBar({ floating: true, centered: true, showBack: !this.embeddedWide, title: '书架设置',
      secondaryChrome: this.secondaryChrome,
      onBack: (): void => { if (this.inputAllowed(this.navigationGeneration)) this.onBack(); } });
  }
  @Builder
  private preferences() {
    Column({ space: TOK_SPACE_MD }) {
      CategorySection({ title: '书架偏好' }) {
        ReaderVisualChoiceStrip({
          label: '显示方式',
          options: BOOKSHELF_VIEW_OPTIONS,
          selectedId: this.mode === 'list' ? 'list' : 'cover',
          inputIdentity: `bookshelf-view-mode:${this.navigationGeneration}`,
          actionEnabled: this.inputAllowed(this.navigationGeneration),
          onSelect: (_index: number, id: string): void => this.selectViewMode(id, this.navigationGeneration),
        });
        ReaderFormRow({ label: '自动检查书架更新', kind: 'standard', showTopDivider: true, actionEnabled: !this.updating() }) {
          ReaderToggle({ specId: 'bookshelf-update-toggle', value: this.autoCheckUpdate, actionEnabled: !this.updating(),
            inputIdentity: `bookshelf-auto-update:${this.navigationGeneration}`,
            accessibilityLabel: '自动检查书架更新', onToggle: (value: boolean): void => {
              if (this.inputAllowed(this.navigationGeneration) && !this.updating()) this.onAutoCheckUpdate(value);
            } });
        }
      }
    }.width('100%')
      .padding({ top: this.contentTopPadding(), bottom: TOK_SPACE_MD });
  }
  private hasRecovery(): boolean {
    return readerRecoveryView(this.viewModeStatus.receipt, this.viewModeStatus.readFacts).visible ||
      readerRecoveryView(this.operation.receipt, this.operation.readFacts).visible;
  }
  @Builder
  private recoveryNotices() {
    ReaderRecoveryNotice({ view: readerRecoveryView(this.viewModeStatus.receipt, this.viewModeStatus.readFacts), actionLabel: '核对',
      onReconcile: (generation: number): void => {
        const navGen = this.navigationGeneration;
        const allowed = (): boolean => this.mounted && this.inputAllowed(navGen);
        void this.modes.reconcile(generation, allowed).then((res: BookshelfViewModeSnapshot | undefined): void => {
          if (!this.mounted || navGen !== this.navigationGeneration || res === undefined) return;
          this.viewModeStatus = res;
          if (res.canonical !== undefined) this.mode = res.canonical;
        }).catch((): void => { /* View-mode reconcile failure updates status receipt. */ });
      } });
    ReaderRecoveryNotice({ view: readerRecoveryView(this.operation.receipt, this.operation.readFacts), actionLabel: '核对',
      secondaryActionLabel: this.operation.canRetryAccepted === true ? '重试原操作' : '',
      onReconcile: (generation: number): void => {
        if (this.inputAllowed(this.navigationGeneration)) this.onReconcile(generation, this.navigationGeneration);
      },
      onSecondaryAction: (generation: number): void => {
        if (this.inputAllowed(this.navigationGeneration)) this.onRetryAccepted(generation, this.navigationGeneration);
      } });
  }
  build() {
    ReaderStandardPage({ variant: 'settings', embeddedWide: this.embeddedWide, floatingHeader: true,
      secondaryChrome: this.secondaryChrome,
      headerTopSafeInset: this.headerTopSafeInset,
      boundedOverlayVisible: this.hasRecovery(),
      boundedOverlayContent: (): void => { this.recoveryNotices(); },
      header: (): void => { this.settingsHeader(); },
      content: (): void => { this.preferences(); } });
  }
}
