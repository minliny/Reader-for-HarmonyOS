import { LengthMetrics } from '@kit.ArkUI';
import type { LocalImportBatch, LocalImportItem } from '../../../common/LocalBookImportContracts';
import { ReaderActionAccessibility } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { indexedListRows, type IndexedListRow } from '../../../ui/foundation/ReaderKeyedListDiff';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressAnimation, readerPressOpacity,
  readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W, TOK_SPACE_SM, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_APP_ROW_DETAIL,
  TYPE_APP_ROW_LABEL,
  TYPE_FILE_IMPORT_BADGE,
  TYPE_FILE_IMPORT_HINT,
  TYPE_FILE_IMPORT_LABEL,
  TYPE_FILE_IMPORT_NAME,
  TYPE_FILE_IMPORT_PROGRESS,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { ReaderDialogSurface, DialogActionView } from '../../../ui/surfaces/ReaderDialogSurface';
import type { BookGroup } from '../application/BookshelfManagementGateway';
import { BookRemovalDialogPresentation, type BookRemovalOpening, BookshelfManagementPresentation,
  BookshelfMutationPresentation } from '../presentation/BookshelfPresentations';
import type { LocalImportDialogState } from '../application/BookshelfFlowGateway';
export type { LocalImportDialogState } from '../application/BookshelfFlowGateway';

const DIALOG_LIST_MAX_HEIGHT_VP = 280;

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
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressed: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key; });
  });
  @ObjectLink @Watch('syncGroups') presentation: BookshelfManagementPresentation;
  private readonly groups = new ReaderArrayDataSource<BookGroup>();
  @Prop containerWidthVp: number = 0;
  @Prop identity: string = '';
  @Prop scheme: string = 'day';
  @Prop @Watch('clearPress') foreground: boolean = true;
  isInputAllowed?: () => boolean = undefined;

  aboutToAppear(): void { this.syncGroups(); }

  private syncGroups(): void {
    this.groups.syncRows(this.presentation.snapshot.data.groups, (group: BookGroup): string => String(group.groupId),
      (prev: BookGroup, next: BookGroup): boolean => prev.groupName !== next.groupName);
  }

  private current(): boolean {
    return this.foreground && this.presentation.groupIdentity === this.identity && (this.isInputAllowed?.() ?? true);
  }

  aboutToDisappear(): void { this.clearPress(); }
  private clearPress(): void { this.rowPress.cancel(); }

  private canAssignBusiness(): boolean {
    return !this.presentation.assigning && !this.presentation.snapshot.busy &&
      !this.presentation.snapshot.mutationBlocked;
  }

  private canAssign(): boolean {
    return this.current() && this.canAssignBusiness();
  }

  private choicePressed(name: string): boolean {
    return this.canAssign() && this.pressed === `group:${name}`;
  }

  @Builder
  private choice(name: string) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: TOK_SPACE_SM }) {
        Text(name === '' ? '默认' : name)
          .layoutWeight(1)
          .fontFamily(TYPE_APP_ROW_LABEL.fontFamily)
          .fontWeight(this.presentation.currentGroup() === name ? FontWeight.Medium : TYPE_APP_ROW_LABEL.fontWeight)
          .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp))
          .fontColor(readerAppColor(this.presentation.currentGroup() === name ? 'TOK_PRIMARY_TEXT' : 'TOK_INK', this.scheme))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        Stack({ alignContent: Alignment.Center }) {
          if (this.presentation.currentGroup() === name) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('check'),
              iconSize: 12,
              iconColor: readerAppColor('TOK_ON_PRIMARY', this.scheme),
            });
          }
        }
        .width(20).height(20).borderRadius(10)
        .backgroundColor(readerAppColor(this.presentation.currentGroup() === name ? 'TOK_PRIMARY_DARK' : 'app.surface.transparent', this.scheme))
        .border({
          width: this.presentation.currentGroup() === name ? 0 : 1.5,
          color: readerAppColor('TOK_LINE_STRONG', this.scheme),
        })
        .accessibilityLevel('no');
      }
      .width('100%')
      .constraintSize({ minHeight: 44 })
      .padding({ left: 14, right: 14, top: 10, bottom: 10 })
      .alignItems(VerticalAlign.Center)
      .border({
        width: this.presentation.currentGroup() === name ? 1 : TOK_BORDER_W,
        color: readerAppColor(this.presentation.currentGroup() === name ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.scheme),
      })
      .borderRadius(12)
      .accessibilityLevel('no-hide-descendants')
      .hitTestBehavior(HitTestMode.None);
    }
    .width('100%')
    .padding(0)
    .backgroundColor(Color.Transparent)
    .borderRadius(12)
    .id(name === '' ? `reader-shelf-group:${this.identity}:default` : '')
    .accessibilityRole(AccessibilityRoleType.RADIO)
    .accessibilitySelected(this.presentation.currentGroup() === name)
    .attributeModifier(new ReaderActionAccessibility(
      name === '' ? '默认分组' : name,
      this.canAssignBusiness(),
      this.presentation.currentGroup() === name,
      true,
      new ReaderPressFeedback(
        readerAppColor(this.presentation.currentGroup() === name ? 'TOK_PRIMARY_SOFT' : 'TOK_SURFACE_FIELD', this.scheme),
        this.scheme, 12, 12, this.canAssign(), this.choicePressed(name), false
      ),
      'nativeButton',
    ))
    .hitTestBehavior(this.canAssign() ? HitTestMode.Default : HitTestMode.None)
    .accessibilityLevel(this.current() ? 'auto' : 'no-hide-descendants')
    .scale(readerPressScale(this.choicePressed(name), this.reduceMotion))
    .opacity(readerPressOpacity(this.choicePressed(name), this.reduceMotion))
    .animation(readerPressAnimation(this.reduceMotion))
    .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, `group:${name}`, this.canAssign()); })
    .onClick((): void => { if (this.canAssign()) void this.presentation.assignGroup(this.identity, name); });
  }

  @Builder
  private choices() {
    Column({ space: TOK_SPACE_SM }) {
      Text('选择所属书架分组')
        .width('100%')
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
        .fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
        .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
        .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      ReaderRecoveryNotice({
        view: this.presentation.recoveryNoticeProps().view,
        tag: this.presentation.recoveryNoticeProps().tag,
        actionLabel: this.presentation.recoveryNoticeProps().actionLabel,
        busy: false,
        secondaryBusy: false,
        actionEnabled: !this.presentation.snapshot.busy,
        secondaryActionEnabled: !this.presentation.snapshot.busy,
        secondaryActionLabel: this.presentation.recoveryNoticeProps().secondaryActionLabel,
        onReconcile: (generation: number): void => {
          if (this.current()) this.presentation.reconcile(this.identity, generation);
        },
        onSecondaryAction: (generation: number): void => {
          if (this.current()) this.presentation.reconcile(this.identity, generation, true);
        },
      });
      this.choice('');
      if (this.presentation.snapshot.data.groups.length > 0) {
        List({ space: TOK_SPACE_SM }) {
          LazyForEach(this.groups, (group: BookGroup): void => {
            ListItem() { this.choice(group.groupName); }
          }, (group: BookGroup): string => this.groups.renderKey(group));
        }.width('100%').constraintSize({ maxHeight: DIALOG_LIST_MAX_HEIGHT_VP })
          .onScrollStart((): void => this.clearPress())
          .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
      }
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
  @ObjectLink @Watch('syncImport') presentation: BookshelfMutationPresentation;
  private readonly results = new ReaderArrayDataSource<IndexedListRow<LocalImportItem>>();
  @Prop reduceMotion: boolean = false;
  @State private pressed: boolean = false;
  @State private renderedPhase: LocalImportDialogState = 'fileSelection';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key.length > 0; });
  });
  @Prop containerWidthVp: number = 0;
  @Prop identity: number = 0;
  @Prop navigation: number = 0;
  @Prop scheme: string = 'day';
  @Prop @Watch('clearPress') foreground: boolean = true;
  private mounted: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    this.renderedPhase = this.currentState();
    this.syncResults();
  }
  aboutToDisappear(): void { this.mounted = false; this.clearPress(); }
  private clearPress(): void { this.rowPress.cancel(); }

  private syncImport(): void {
    this.syncResults();
    this.syncPhase();
  }

  // The projection changes synchronously. File selection, close and retry still use the live import owner.
  private syncPhase(): void {
    if (!this.mounted || this.presentation.snapshot.importIdentity !== this.identity) return;
    const next = this.currentState();
    if (this.renderedPhase === next) return;
    this.clearPress();
    if (this.reduceMotion) { this.renderedPhase = next; return; }
    try {
      this.getUIContext().animateTo(readerMotionAnimateParam('bookshelf.import.handoff.resize', false),
        (): void => { this.renderedPhase = next; });
    } catch (_) { this.renderedPhase = next; }
  }

  private phaseTransition(): TransitionEffect {
    return TransitionEffect.asymmetric(
      TransitionEffect.OPACITY.animation(readerMotionAnimateParam('bookshelf.import.handoff.reveal', this.reduceMotion)),
      TransitionEffect.OPACITY.animation(readerMotionAnimateParam('bookshelf.import.handoff.fade', this.reduceMotion)));
  }

  private syncResults(): void {
    // The batch preserves picker order, but exposes no path or id for same-name files.
    const items: LocalImportItem[] = this.currentBatch()?.items ?? [];
    this.results.syncRows(indexedListRows(items, (item: LocalImportItem): string => item.fileName),
      (row: IndexedListRow<LocalImportItem>): string => row.id,
      (prev: IndexedListRow<LocalImportItem>, next: IndexedListRow<LocalImportItem>): boolean =>
        prev.value.state !== next.value.state || prev.value.disposition !== next.value.disposition ||
        prev.value.failure?.message !== next.value.failure?.message);
  }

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
    if (state === 'fileSelection') return [
      new DialogActionView('choose', '选择文件', 'primary', this.foreground && this.presentation.importBlockMessage() === '',
        true, 'reader-local-import-file-selection'),
      new DialogActionView('close', '取消'),
    ];
    return state === 'result' ? [new DialogActionView('close', '完成', 'primary', true, true)] : [];
  }

  private canDropSelect(): boolean {
    return this.foreground && this.presentation.snapshot.importIdentity === this.identity &&
      this.currentState() === 'fileSelection' && this.presentation.importBlockMessage() === '';
  }

  @Builder
  private formatBadge(label: string, supported: boolean) {
    Text(label)
      .fontFamily(TYPE_FILE_IMPORT_BADGE.fontFamily)
      .fontWeight(TYPE_FILE_IMPORT_BADGE.fontWeight)
      .fontSize(TYPE_FILE_IMPORT_BADGE.fontSizeFp)
      .lineHeight(readerLineHeightFp(TYPE_FILE_IMPORT_BADGE.lineHeightFp, TYPE_FILE_IMPORT_BADGE.fontSizeFp))
      .fontColor(readerAppColor(supported ? 'TOK_GREEN' : 'TOK_MUTED', this.scheme))
      .padding({ left: 8, right: 8, top: 3, bottom: 3 })
      .backgroundColor(readerAppColor(supported ? 'TOK_PRIMARY_SOFT' : 'TOK_CARD_BG', this.scheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor(supported ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.scheme) })
      .borderRadius(6);
  }

  @Builder
  private resultItem(item: LocalImportItem) {
    Row({ space: TOK_SPACE_SM }) {
      Stack({ alignContent: Alignment.Center }) {
        ReaderSymbolIcon({
          symbol: readerUiSymbol(item.failure === undefined ? 'check' : 'close'),
          iconSize: 12,
          iconColor: readerAppColor(item.failure === undefined ? 'TOK_GREEN' : 'TOK_DANGER', this.scheme),
        });
      }
      .width(24).height(24).borderRadius(12)
      .backgroundColor(readerAppColor(item.failure === undefined ? 'TOK_PRIMARY_SOFT' : 'app.action.destructiveSoft', this.scheme))
      .accessibilityLevel('no');
      Column({ space: 2 }) {
        Text(item.fileName)
          .fontFamily(TYPE_FILE_IMPORT_NAME.fontFamily)
          .fontWeight(TYPE_FILE_IMPORT_NAME.fontWeight)
          .fontSize(TYPE_FILE_IMPORT_NAME.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_FILE_IMPORT_NAME.lineHeightFp, TYPE_FILE_IMPORT_NAME.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.scheme))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        Text(item.failure?.message ?? (item.disposition === 'existing' ? '已在书架' : '新增成功'))
          .fontFamily(TYPE_FILE_IMPORT_HINT.fontFamily)
          .fontWeight(TYPE_FILE_IMPORT_HINT.fontWeight)
          .fontSize(TYPE_FILE_IMPORT_HINT.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_FILE_IMPORT_HINT.lineHeightFp, TYPE_FILE_IMPORT_HINT.fontSizeFp))
          .fontColor(readerAppColor(item.failure !== undefined ? 'TOK_DANGER' :
            item.disposition === 'existing' ? 'TOK_MUTED' : 'TOK_GREEN', this.scheme));
      }.layoutWeight(1).alignItems(HorizontalAlign.Start);
    }
    .width('100%')
    .padding(10)
    .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
    .borderRadius(12)
    .alignItems(VerticalAlign.Center);
  }

  @Builder
  private message() {
    ForEach([this.renderedPhase], (phase: LocalImportDialogState): void => {
      Column({ space: TOK_SPACE_SM }) {
        if (phase === 'pickerOpening' || phase === 'importing') {
          ReaderPageState({ variant: 'inline', padded: false, loading: true,
            message: phase === 'pickerOpening' ? '正在打开文件选择器…' : '正在导入书籍…' });
        } else if (phase === 'result' && this.currentBatch() !== undefined) {
          Text(`已导入 ${this.currentBatch()!.imported} 本 · 未导入 ${this.currentBatch()!.failed} 本`)
            .fontFamily(TYPE_FILE_IMPORT_PROGRESS.fontFamily)
            .fontWeight(FontWeight.Medium)
            .fontSize(TYPE_FILE_IMPORT_PROGRESS.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_FILE_IMPORT_PROGRESS.lineHeightFp, TYPE_FILE_IMPORT_PROGRESS.fontSizeFp))
            .fontColor(readerAppColor('TOK_INK', this.scheme));
          if (this.currentBatch()!.items.length > 0) {
            List({ space: TOK_SPACE_SM }) {
              LazyForEach(this.results, (row: IndexedListRow<LocalImportItem>): void => {
                ListItem() { this.resultItem(row.value); }
              }, (row: IndexedListRow<LocalImportItem>): string => this.results.renderKey(row));
            }.width('100%').constraintSize({ maxHeight: DIALOG_LIST_MAX_HEIGHT_VP })
              .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
          }
        } else {
          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Column({ space: TOK_SPACE_SM }) {
              Stack({ alignContent: Alignment.Center }) {
                ReaderSymbolIcon({
                  symbol: readerUiSymbol('import'),
                  iconSize: 20,
                  iconColor: readerAppColor('TOK_GREEN', this.scheme),
                });
              }
              .width(44).height(44).borderRadius(22)
              .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme))
              .accessibilityLevel('no');
              Column({ space: 2 }) {
                Text('从系统文件中选择')
                  .fontFamily(TYPE_FILE_IMPORT_LABEL.fontFamily)
                  .fontWeight(TYPE_FILE_IMPORT_LABEL.fontWeight)
                  .fontSize(TYPE_FILE_IMPORT_LABEL.fontSizeFp)
                  .lineHeight(readerLineHeightFp(TYPE_FILE_IMPORT_LABEL.lineHeightFp, TYPE_FILE_IMPORT_LABEL.fontSizeFp))
                  .fontColor(readerAppColor('TOK_INK', this.scheme));
                Text('支持 TXT / EPUB · 每次最多 50 个')
                  .fontFamily(TYPE_FILE_IMPORT_HINT.fontFamily)
                  .fontWeight(TYPE_FILE_IMPORT_HINT.fontWeight)
                  .fontSize(TYPE_FILE_IMPORT_HINT.fontSizeFp)
                  .lineHeight(readerLineHeightFp(TYPE_FILE_IMPORT_HINT.lineHeightFp, TYPE_FILE_IMPORT_HINT.fontSizeFp))
                  .fontColor(readerAppColor('TOK_MUTED', this.scheme));
              }.width('100%').alignItems(HorizontalAlign.Center);
              Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Center,
                space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(6) } }) {
                this.formatBadge('TXT', true);
                this.formatBadge('EPUB', true);
                this.formatBadge('MOBI', false);
                this.formatBadge('AZW3', false);
              }.width('100%');
            }
            .width('100%')
            .padding(18)
            .justifyContent(FlexAlign.Center)
            .alignItems(HorizontalAlign.Center)
            .accessibilityLevel('no-hide-descendants');
          }
          .width('100%')
          .padding(0)
          .backgroundColor(Color.Transparent)
          .border({ width: 2, color: readerAppColor('TOK_LINE_STRONG', this.scheme), style: BorderStyle.Dashed })
          .borderRadius(16)
          .attributeModifier(new ReaderActionAccessibility(
            '从系统文件中选择',
            this.canDropSelect(),
            false,
            true,
            new ReaderPressFeedback(readerAppColor('TOK_SURFACE_FIELD', this.scheme), this.scheme, 16, 16,
              this.canDropSelect(), this.pressed, false),
            'nativeButton',
          ))
          .scale(readerPressScale(this.pressed, this.reduceMotion))
          .opacity(readerPressOpacity(this.pressed, this.reduceMotion))
          .animation(readerPressAnimation(this.reduceMotion))
          .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'select', this.canDropSelect()); })
          .onClick((): void => {
            if (this.canDropSelect()) {
              void this.presentation.selectImport(this.identity, this.navigation, (): boolean => this.mounted && this.foreground &&
                this.presentation.snapshot.importIdentity === this.identity);
            }
          });
        }
        if (this.presentation.snapshot.importFailureMessage !== '' || this.presentation.importBlockMessage() !== '') {
          ReaderPageState({ variant: 'inline', padded: false,
            message: this.presentation.snapshot.importFailureMessage || this.presentation.importBlockMessage() });
        }
        ReaderRecoveryNotice({ view: this.presentation.importRecovery(), actionLabel: '核对导入',
          onReconcile: (generation: number): void => { void this.presentation.reconcile(generation, this.identity, this.navigation); } });
      }.width('100%').alignItems(HorizontalAlign.Start).transition(this.phaseTransition());
    }, (phase: LocalImportDialogState): string => phase);
  }

  build() {
    ReaderDialogSurface({ specId: 'local-import', containerWidthVp: this.containerWidthVp,
      title: this.renderedPhase === 'result' ? '导入完成' : '导入本地书籍',
      closeNativeId: 'reader-local-import-close', actions: this.actions(this.renderedPhase), showCloseButton: this.closeable(),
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
  @Prop reduceMotion: boolean = false;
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
      reduceMotion: this.reduceMotion,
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
          reduceMotion: this.reduceMotion,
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
