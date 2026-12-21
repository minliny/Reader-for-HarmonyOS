import { LengthMetrics } from '@kit.ArkUI';
import type { LocalImportBatch, LocalImportItem } from '../../../common/LocalBookImportContracts';
import { ReaderActionAccessibility } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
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
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { ReaderDialogSurface, DialogActionView } from '../../../ui/surfaces/ReaderDialogSurface';
import { resolveDialogSpec, resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import { readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { readerKeyboardViewport } from '../../../ui/layout/ReaderKeyboardGeometry';
import { ReaderEditingScrollBinding } from '../../../ui/layout/ReaderEditingScrollBinding';
import { ReaderEditingVisibility, readerEditableLocalAreaChanged } from '../../../ui/layout/ReaderEditingVisibility';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { readerBottomSheetBottomPadding, readerBottomSheetViewport } from '../../../ui/layout/ReaderOverlayGeometry';
import type { BookGroup } from '../application/BookshelfManagementGateway';
import { BookRemovalDialogPresentation, type BookRemovalOpening, BookshelfManagementPresentation,
  BookshelfMutationPresentation } from '../presentation/BookshelfPresentations';
import {
  resolveBookshelfGroupSheetChrome,
  type BookshelfGroupSheetLayout,
} from '../presentation/BookshelfGroupSheetLayout';
import {
  BOOKSHELF_IMPORT_BODY_GAP,
  BOOKSHELF_IMPORT_RESULT_GAP,
  bookshelfImportDialogPendingActionLabel,
  formatBookshelfImportProgressMessage,
  resolveBookshelfImportDialogLayout,
  resolveLocalImportFormatBadges,
  resolveLocalImportFormatHint,
  resolveBookshelfImportVisibleMessage,
  summarizeLocalImportBatch,
  type BookshelfImportDialogLayout,
  type LocalImportFormatBadge,
} from '../presentation/BookshelfImportDialogLayout';
import type { BookshelfImportProgress, LocalImportDialogState } from '../application/BookshelfFlowGateway';
export type { LocalImportDialogState } from '../application/BookshelfFlowGateway';


interface BookshelfDialogWidth {
  width: number;
}

interface BookshelfImportDialogSize {
  width: number;
  height: number;
}

@Component
struct BookRemovalDialogItem {
  @Prop scheme: string = 'day';
  @Prop opening: BookRemovalOpening;
  @ObjectLink presentation: BookRemovalDialogPresentation;

  @Builder
  private dialogBody() {
    Text(this.opening.message)
      .width('100%')
      .textAlign(TextAlign.Start)
      .fontColor(readerAppColor('TOK_MESSAGE_MUTED', this.scheme));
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
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @State private pressed: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key; });
  });
  @ObjectLink @Watch('syncGroups') presentation: BookshelfManagementPresentation;
  private readonly groups = new ReaderArrayDataSource<BookGroup>();
  private readonly alertOwner = new ReaderNativeAlertOwner();
  private readonly editingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  private readonly listScroller: Scroller = new Scroller();
  private readonly editingScroll: ReaderEditingScrollBinding = new ReaderEditingScrollBinding();
  @Prop identity: string = '';
  @Prop scheme: string = 'day';
  @Prop @Watch('clearPress') foreground: boolean = true;
  isInputAllowed?: () => boolean = undefined;
  @State private mode: 'assign' | 'manage' = 'assign';
  @State private creating: boolean = false;
  @State private newName: string = '';
  @State private newOrder: string = '0';
  @State private editGroupId: number = 0;
  @State private editName: string = '';
  @State private editOrder: string = '0';
  @State private status: string = '';

  aboutToAppear(): void { this.syncGroups(); }

  private syncGroups(): void {
    this.groups.syncRows(this.presentation.snapshot.data.groups, (group: BookGroup): string => String(group.groupId),
      (prev: BookGroup, next: BookGroup): boolean =>
        prev.groupName !== next.groupName || prev.order !== next.order || prev.show !== next.show);
  }

  private current(): boolean {
    return this.foreground && this.presentation.groupIdentity === this.identity && (this.isInputAllowed?.() ?? true);
  }

  aboutToDisappear(): void {
    this.clearPress();
    this.alertOwner.retire();
  }
  private clearPress(): void { this.rowPress.cancel(); }

  private canAssignBusiness(): boolean {
    return !this.presentation.assigning && !this.presentation.snapshot.busy &&
      !this.presentation.snapshot.mutationBlocked;
  }

  private canAssign(): boolean {
    return this.current() && this.canAssignBusiness();
  }

  private canManage(): boolean {
    return this.current() && this.presentation.host(this.identity) !== undefined && this.canAssignBusiness();
  }

  private canClose(): boolean {
    return this.current() && !this.presentation.assigning && !this.presentation.snapshot.busy;
  }

  private closeDialog(): void {
    if (this.canClose()) this.presentation.dismiss(this.identity);
  }

  private choicePressed(name: string): boolean {
    return this.canAssign() && this.pressed === `group:${name}`;
  }

  private startEdit(group: BookGroup): void {
    if (!this.canManage()) return;
    this.editGroupId = group.groupId;
    this.editName = group.groupName;
    this.editOrder = String(group.order);
    this.status = '';
  }

  private cancelEdit(): void {
    this.editGroupId = 0;
    this.editName = '';
    this.editOrder = '0';
    this.status = '';
  }

  private async saveNewGroup(): Promise<void> {
    if (!this.canManage()) return;
    const lane = this.presentation.host(this.identity);
    if (lane === undefined) return;
    const name = this.newName.trim();
    if (name.length === 0) { this.status = '分组名不能为空'; return; }
    const generation = this.presentation.snapshot.receipt?.facts.generation;
    const result = await lane.saveGroup(name, this.newOrder.trim(), 0, this.identity);
    if (!this.current() || this.presentation.host(this.identity) !== lane) return;
    if (result.receipt?.receipt.confirmation !== 'confirmed' || result.receipt.facts.generation === generation) {
      this.status = result.statusMessage || '新建分组未完成，请重试';
      return;
    }
    this.status = '';
    this.newName = '';
    this.newOrder = '0';
    this.creating = false;
    this.editGroupId = 0;
    if (this.presentation.snapshot.data.groups.some((group: BookGroup): boolean => group.groupName === name)) {
      void this.presentation.assignGroup(this.identity, name);
    }
  }

  private async saveEdit(group: BookGroup): Promise<void> {
    if (!this.canManage()) return;
    const lane = this.presentation.host(this.identity);
    if (lane === undefined) return;
    const name = this.editName.trim();
    if (name.length === 0) { this.status = '分组名不能为空'; return; }
    const generation = this.presentation.snapshot.receipt?.facts.generation;
    const result = await lane.saveGroup(name, this.editOrder.trim(), group.groupId, this.identity);
    if (!this.current() || this.presentation.host(this.identity) !== lane) return;
    if (result.receipt?.receipt.confirmation !== 'confirmed' || result.receipt.facts.generation === generation) {
      this.status = result.statusMessage || '分组更新未完成，请重试';
      return;
    }
    this.cancelEdit();
  }

  private toggleShown(group: BookGroup): void {
    if (!this.canManage()) return;
    void this.presentation.host(this.identity)?.toggleGroupShown(group.groupId, this.identity);
  }

  private confirmDeleteGroup(group: BookGroup): void {
    const isCurrent = (): boolean => this.canManage();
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
              if (this.canManage()) void this.presentation.host(this.identity)?.deleteGroup(group.groupId, this.identity);
            },
          },
        },
        isCurrent,
      );
    } catch (_) {
      /* UIContext may already be retired. */
    }
  }

  private onDialogAction(action: string): void {
    if (!this.canManage()) return;
    if (action === 'create') {
      this.creating = true;
      this.status = '';
    } else if (action === 'manage') {
      this.mode = 'manage';
      this.creating = false;
      this.editGroupId = 0;
      this.status = '';
    } else if (action === 'back') {
      this.mode = 'assign';
      this.editGroupId = 0;
      this.status = '';
    }
  }

  @Builder
  private recoveryNotice() {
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
  private createForm() {
    Column({ space: TOK_SPACE_XS }) {
      ReaderFormField({
        editingHost: this.editingHost,
        specId: 'shelf-native',
        scheme: this.scheme,
        text: this.newName,
        placeholder: '新分组名',
        isEditable: this.canManage(),
        inputIdentity: `reader-shelf-group-new-name:${this.identity}`,
        fieldAccessibilityLabel: '新分组名',
        onTextChange: (value: string): void => { this.newName = value; },
        onSubmit: (): void => { void this.saveNewGroup(); },
      });
      ReaderFormField({
        editingHost: this.editingHost,
        specId: 'shelf-order',
        scheme: this.scheme,
        text: this.newOrder,
        placeholder: '顺序（整数）',
        isEditable: this.canManage(),
        inputIdentity: `reader-shelf-group-new-order:${this.identity}`,
        fieldAccessibilityLabel: '新分组顺序',
        onTextChange: (value: string): void => { this.newOrder = value; },
        onSubmit: (): void => { void this.saveNewGroup(); },
      });
      Flex({
        wrap: FlexWrap.Wrap,
        justifyContent: FlexAlign.End,
        alignItems: ItemAlign.Center,
        space: { main: LengthMetrics.vp(TOK_SPACE_XS), cross: LengthMetrics.vp(TOK_SPACE_XS) },
      }) {
        ReaderButton({
          label: '创建并选中',
          scheme: this.scheme,
          variant: 'primary',
          visualSize: 'small',
          actionEnabled: this.canManage() && this.newName.trim().length > 0,
          onAction: (): void => { void this.saveNewGroup(); },
        });
        ReaderButton({
          label: '取消',
          scheme: this.scheme,
          variant: 'subtle',
          visualSize: 'small',
          actionEnabled: this.canManage(),
          onAction: (): void => {
            this.creating = false;
            this.newName = '';
            this.newOrder = '0';
            this.status = '';
          },
        });
      }.width('100%');
    }
    .width('100%')
    .padding(TOK_SPACE_SM)
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
    .borderRadius(12)
    .alignItems(HorizontalAlign.Start);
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
      this.recoveryNotice();
      if (this.status.length > 0) {
        Text(this.status)
          .width('100%')
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
          .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }
      if (this.creating) {
        this.createForm();
      }
    }.width('100%');
  }

  @Builder
  private manageRow(group: BookGroup) {
    Column({ space: TOK_SPACE_XS }) {
      if (this.editGroupId === group.groupId) {
        ReaderFormField({
          editingHost: this.editingHost,
          specId: 'shelf-native',
          scheme: this.scheme,
          text: this.editName,
          placeholder: '分组名',
          isEditable: this.canManage(),
          inputIdentity: `reader-shelf-group-edit-name:${this.identity}`,
          fieldAccessibilityLabel: '分组名',
          onTextChange: (value: string): void => { this.editName = value; },
          onSubmit: (): void => { void this.saveEdit(group); },
        });
        ReaderFormField({
          editingHost: this.editingHost,
          specId: 'shelf-order',
          scheme: this.scheme,
          text: this.editOrder,
          placeholder: '顺序（整数）',
          isEditable: this.canManage(),
          inputIdentity: `reader-shelf-group-edit-order:${this.identity}`,
          fieldAccessibilityLabel: '分组顺序',
          onTextChange: (value: string): void => { this.editOrder = value; },
          onSubmit: (): void => { void this.saveEdit(group); },
        });
        Flex({
          wrap: FlexWrap.Wrap,
          justifyContent: FlexAlign.End,
          alignItems: ItemAlign.Center,
          space: { main: LengthMetrics.vp(TOK_SPACE_XS), cross: LengthMetrics.vp(TOK_SPACE_XS) },
        }) {
          ReaderButton({
            label: '保存',
            scheme: this.scheme,
            variant: 'primary',
            visualSize: 'small',
            actionEnabled: this.canManage(),
            onAction: (): void => { void this.saveEdit(group); },
          });
          ReaderButton({
            label: '取消',
            scheme: this.scheme,
            variant: 'subtle',
            visualSize: 'small',
            actionEnabled: this.canManage(),
            onAction: (): void => { this.cancelEdit(); },
          });
        }.width('100%');
      } else {
        Column({ space: 2 }) {
          Text(group.groupName)
            .width('100%')
            .fontFamily(TYPE_APP_ROW_LABEL.fontFamily)
            .fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
            .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp))
            .fontColor(readerAppColor('TOK_INK', this.scheme))
            .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
          Text(`顺序 ${group.order} · ${group.show ? '显示' : '隐藏'}`)
            .width('100%')
            .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
            .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.scheme));
        }.width('100%').alignItems(HorizontalAlign.Start);
        Flex({
          wrap: FlexWrap.Wrap,
          justifyContent: FlexAlign.End,
          alignItems: ItemAlign.Center,
          space: { main: LengthMetrics.vp(TOK_SPACE_XS), cross: LengthMetrics.vp(TOK_SPACE_XS) },
        }) {
          ReaderButton({
            label: '编辑',
            scheme: this.scheme,
            variant: 'tonal',
            visualSize: 'small',
            actionEnabled: this.canManage(),
            onAction: (): void => this.startEdit(group),
          });
          ReaderButton({
            label: group.show ? '隐藏' : '显示',
            scheme: this.scheme,
            variant: 'tonal',
            visualSize: 'small',
            actionEnabled: this.canManage(),
            onAction: (): void => this.toggleShown(group),
          });
          ReaderButton({
            label: '删除',
            scheme: this.scheme,
            variant: 'danger',
            visualSize: 'small',
            actionEnabled: this.canManage(),
            onAction: (): void => this.confirmDeleteGroup(group),
          });
        }.width('100%');
      }
    }
    .width('100%')
    .padding({ left: 12, right: 12, top: 10, bottom: 10 })
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
    .borderRadius(12)
    .alignItems(HorizontalAlign.Start);
  }

  @Builder
  private manageGroups() {
    Column({ space: TOK_SPACE_SM }) {
      Text('管理书架分组')
        .width('100%')
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
        .fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
        .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
        .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      this.recoveryNotice();
      if (this.status.length > 0) {
        Text(this.status)
          .width('100%')
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
          .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }
      if (this.presentation.snapshot.data.groups.length === 0) {
        Text('暂无分组，请返回选择页新建分组')
          .width('100%')
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
          .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }
    }.width('100%');
  }

  private sheetHorizontalInset(): number {
    return resolveSheetSpec('bookshelf-book-action').horizontalInset;
  }

  private sheetChromeLayout(): BookshelfGroupSheetLayout {
    this.metricsRevision;
    const spec = resolveSheetSpec('bookshelf-book-action');
    const metrics = readerWindowMetrics();
    const viewport = readerBottomSheetViewport(metrics);
    const scale = this.systemFontScale;
    const headerReserve = spec.handleTop + spec.handleHeight + spec.handleBottom + spec.titleBottom +
      Math.max(spec.closeSize, spec.titleHeight, Math.ceil(spec.titleLineHeight * scale));
    const buttonHeight = readerScaledControlHeight(44, 20, scale);
    const footerReserve = TOK_SPACE_SM + buttonHeight * (scale >= 1.6 ? 2 : 1) + (scale >= 1.6 ? 14 : 0);
    return resolveBookshelfGroupSheetChrome(
      metrics,
      this.creating || this.editGroupId > 0,
      readerBottomSheetBottomPadding(viewport.bottomSafeInset, spec.contentBottom),
      headerReserve,
      footerReserve,
    );
  }

  private listScrollScope(): string {
    const chrome = this.sheetChromeLayout();
    return chrome.pinHeader || chrome.pinFooter ? 'pinned' : 'inline';
  }

  @Builder
  private dialogBody() {
    ForEach([this.listScrollScope()], (scope: string): void => {
      List({ space: TOK_SPACE_SM, scroller: this.listScroller }) {
        if (!this.sheetChromeLayout().pinHeader) {
          ListItem() { this.sheetHeader(); }
        }
        if (this.mode === 'manage') {
          ListItem() {
            Column() { this.manageGroups(); }
              .width('100%')
              .padding({ left: this.sheetHorizontalInset(), right: this.sheetHorizontalInset() });
          }
          LazyForEach(this.groups, (group: BookGroup): void => {
            ListItem() {
              Column() { this.manageRow(group); }
                .width('100%')
                .padding({ left: this.sheetHorizontalInset(), right: this.sheetHorizontalInset() });
            }
          }, (group: BookGroup): string => this.groups.renderKey(group));
        } else {
          ListItem() {
            Column() { this.choices(); }
              .width('100%')
              .padding({ left: this.sheetHorizontalInset(), right: this.sheetHorizontalInset() });
          }
          ListItem() {
            Column() { this.choice(''); }
              .width('100%')
              .padding({ left: this.sheetHorizontalInset(), right: this.sheetHorizontalInset() });
          }
          LazyForEach(this.groups, (group: BookGroup): void => {
            ListItem() {
              Column() { this.choice(group.groupName); }
                .width('100%')
                .padding({ left: this.sheetHorizontalInset(), right: this.sheetHorizontalInset() });
            }
          }, (group: BookGroup): string => this.groups.renderKey(group));
        }
        if (!this.sheetChromeLayout().pinFooter) {
          ListItem() { this.sheetFooter(); }
        }
      }.id(this.editingScroll.idFor(scope))
        .width('100%')
        .constraintSize(!this.sheetChromeLayout().pinHeader && !this.sheetChromeLayout().pinFooter &&
          this.sheetChromeLayout().listMaxHeight > 0 ? { maxHeight: this.sheetChromeLayout().listMaxHeight } : {})
        .scrollBar(BarState.Auto)
        .onAppear((): void => this.editingScroll.mount(this.getUIContext(), this.editingHost, this.listScroller, (): number => 0, scope))
        .onDisAppear((): void => this.editingScroll.unmount(scope))
        .onAreaChange((oldArea: Area, newArea: Area): void => {
          if (readerEditableLocalAreaChanged(
            { width: readerPageAreaLength(oldArea.width), height: readerPageAreaLength(oldArea.height), x: 0, y: 0 },
            { width: readerPageAreaLength(newArea.width), height: readerPageAreaLength(newArea.height), x: 0, y: 0 },
          )) {
            this.editingHost.refresh();
          }
        })
        .onScrollStart((): void => this.clearPress());
    }, (scope: string): string => scope);
  }

  @Builder
  private sheetHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'bookshelf-book-action',
      title: this.mode === 'manage' ? '管理分组' : '编辑分组',
      showCloseButton: true,
      actionEnabled: this.canClose(),
      closeFocusId: `reader-shelf-group:${this.identity}:close`,
      onClose: (): void => { this.closeDialog(); },
    });
  }

  @Builder
  private sheetFooter() {
    Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.End, alignItems: ItemAlign.Center,
      space: { main: LengthMetrics.vp(TOK_SPACE_SM), cross: LengthMetrics.vp(14) },
    }) {
      if (this.mode === 'manage') {
        ReaderButton({ label: '返回选择', scheme: this.scheme, variant: 'subtle',
          actionEnabled: this.canManage(), onAction: (): void => { this.onDialogAction('back'); } });
      } else {
        ReaderButton({ label: '新建分组', scheme: this.scheme, variant: 'subtle',
          actionEnabled: this.canManage(), onAction: (): void => { this.onDialogAction('create'); } });
        ReaderButton({ label: '管理分组', scheme: this.scheme, variant: 'subtle',
          actionEnabled: this.canManage(), onAction: (): void => { this.onDialogAction('manage'); } });
      }
    }.width('100%')
      .padding({ left: resolveSheetSpec('bookshelf-book-action').horizontalInset,
        right: resolveSheetSpec('bookshelf-book-action').horizontalInset, top: TOK_SPACE_SM });
  }

  build() {
    ReaderBottomSheet({
      visible: this.presentation.groupIdentity === this.identity,
      specId: 'bookshelf-book-action',
      scheme: this.scheme,
      reduceMotion: this.reduceMotion,
      scrollable: false,
      hasHeader: this.sheetChromeLayout().pinHeader,
      hasFooter: this.sheetChromeLayout().pinFooter,
      hostTransientToast: true,
      nativeId: `reader-shelf-group:${this.identity}:card`,
      onRequestClose: (): void => { this.closeDialog(); },
      header: (): void => { this.sheetHeader(); },
      content: (): void => { this.dialogBody(); },
      footer: (): void => { this.sheetFooter(); },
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
        BookshelfGroupDialogCard({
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
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  private readonly results = new ReaderArrayDataSource<IndexedListRow<LocalImportItem>>();
  @Prop reduceMotion: boolean = false;
  @State private pressed: boolean = false;
  @State private renderedPhase: LocalImportDialogState = 'fileSelection';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key.length > 0; });
  });
  @Prop containerWidthVp: number = 0;
  @Prop containerHeightVp: number = 0;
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

  private currentProgress(): BookshelfImportProgress | undefined {
    return this.presentation.snapshot.importPresentation?.progress;
  }

  private visibleImportMessage(): string {
    return resolveBookshelfImportVisibleMessage(
      this.currentState(),
      this.presentation.snapshot.importFailureMessage,
      this.presentation.importBlockMessage(),
    );
  }

  private importLayout(): BookshelfImportDialogLayout {
    const spec = resolveDialogSpec('local-import');
    return resolveBookshelfImportDialogLayout({
      phase: this.renderedPhase,
      fontScale: this.systemFontScale,
      viewportHeight: this.containerHeightVp,
      itemCount: this.currentBatch()?.items.length ?? 0,
      messageVisible: this.visibleImportMessage() !== '',
      recoveryVisible: this.presentation.importRecovery().visible,
      frame: {
        padding: spec.padding,
        headerLineHeight: spec.headerLineHeight,
        headerGap: spec.headerGap,
        bodyActionsGap: spec.bodyActionsGap,
        actionHeight: spec.actionHeight,
        border: TOK_BORDER_W,
      },
    });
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
    if (state === 'result') return [new DialogActionView('close', '完成', 'primary', true, true)];
    return [new DialogActionView('pending', bookshelfImportDialogPendingActionLabel(state, this.currentProgress()?.stage), 'default', false)];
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
    Scroll() {
      Column({ space: BOOKSHELF_IMPORT_BODY_GAP }) {
        Column() {
          ForEach([this.renderedPhase], (phase: LocalImportDialogState): void => {
          Column({ space: BOOKSHELF_IMPORT_RESULT_GAP }) {
            if (phase === 'pickerOpening' || phase === 'importing') {
              ReaderPageState({ variant: 'inline', padded: false, loading: true,
                message: formatBookshelfImportProgressMessage(phase, this.currentProgress()) });
            } else if (phase === 'result' && this.currentBatch() !== undefined) {
              Text(summarizeLocalImportBatch(this.currentBatch()!).summaryText)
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
                }.width('100%').constraintSize({ maxHeight: this.importLayout().listMaxHeight })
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
                    Text(resolveLocalImportFormatHint())
                      .fontFamily(TYPE_FILE_IMPORT_HINT.fontFamily)
                      .fontWeight(TYPE_FILE_IMPORT_HINT.fontWeight)
                      .fontSize(TYPE_FILE_IMPORT_HINT.fontSizeFp)
                      .lineHeight(readerLineHeightFp(TYPE_FILE_IMPORT_HINT.lineHeightFp, TYPE_FILE_IMPORT_HINT.fontSizeFp))
                      .fontColor(readerAppColor('TOK_MUTED', this.scheme));
                  }.width('100%').alignItems(HorizontalAlign.Center);
                  Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Center,
                    space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(6) } }) {
                    ForEach(resolveLocalImportFormatBadges(), (badge: LocalImportFormatBadge): void => {
                      this.formatBadge(badge.label, badge.supported);
                    }, (badge: LocalImportFormatBadge): string => badge.suffix);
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
          }.width('100%').alignItems(HorizontalAlign.Start).transition(this.phaseTransition());
        }, (phase: LocalImportDialogState): string => phase);
      }.width('100%').alignItems(HorizontalAlign.Start)
        .constraintSize({ minHeight: this.importLayout().phaseSlotHeight });
        if (this.visibleImportMessage() !== '') {
          Column() {
            ReaderPageState({ variant: 'inline', padded: false,
              message: this.visibleImportMessage() });
          }.width('100%').justifyContent(FlexAlign.Center)
            .constraintSize({ minHeight: this.importLayout().messageSlotHeight });
        }
        if (this.presentation.importRecovery().visible) {
          Column() {
            ReaderRecoveryNotice({ view: this.presentation.importRecovery(), actionLabel: '核对导入',
              onReconcile: (generation: number): void => { void this.presentation.reconcile(generation, this.identity, this.navigation); } });
          }.width('100%').justifyContent(FlexAlign.Center)
            .constraintSize({ minHeight: this.importLayout().recoverySlotHeight });
        }
      }.width('100%').alignItems(HorizontalAlign.Start);
    }
    .width('100%')
    .height(this.importLayout().bodyViewportHeight)
    .scrollBar(BarState.Auto)
    .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
  }

  build() {
    ReaderDialogSurface({ specId: 'local-import', containerWidthVp: this.containerWidthVp,
      title: this.renderedPhase === 'result' ? '导入完成' : '导入本地书籍',
      closeNativeId: 'reader-local-import-close', actions: this.actions(this.renderedPhase), showCloseButton: true,
      closeEnabled: this.closeable(),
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
  private card($$: BookshelfImportDialogSize) {
    BookshelfImportDialogCard({
      reduceMotion: this.reduceMotion,
      presentation: this.presentation,
      containerWidthVp: $$.width,
      containerHeightVp: $$.height,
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
      content: (width: number, height: number): void => { this.card({ width, height }); } });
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
