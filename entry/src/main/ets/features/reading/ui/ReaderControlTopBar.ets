import { readerPressOpacity, readerPressScale, readerAnimatePress, ReaderDelayedRowPress, readerPressAnimation, readerPressTarget, ReaderPressTarget }
  from '../../../ui/foundation/ReaderPressMotion';
import type { UIContext } from '@ohos.arkui.UIContext';
import { isReaderNativeChromeStyle, type ReaderCustomSurfacePaint,
  type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { ReaderReadingTopBar } from '../../../ui/chrome/ReaderReadingTopBar';
import { ReaderActionAccessibility } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { readerMoreSymbol, readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerMorePresentation } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TYPE_READER_CONTROL_SOURCE_ACTION } from '../../../ui/foundation/ReaderTypography';
import { sourceSwitchTriggerFocusId } from '../../../common/SourceSwitchSurfaceLifecycle';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import {
  type ReaderControlBackdropRect, READER_CONTROL_HOME_SHORT_ACTION_HEIGHT,
  READER_CONTROL_TOP_BAR_EDGE_ACTION_SIZE,
} from './ReaderControlLayout';
import type {
  ReaderControlDocumentSnapshot,
  ReaderControlGeometrySnapshot,
  ReaderControlIntent,
  ReaderControlIntentResult,
} from '../presentation/ReaderControlState';
import type { ReaderControlLayoutSnapshot } from './ReaderLayoutGeometry';

/** The mounted panel owns the @State reference. Only facts that affect native
 * popup painting are tracked. Tickets and measured-width reuse are private. */
@Observed
export class ReaderControlTopBarPaint {
  @Track pressedKey: string = '';
  @Track visible: boolean = false;
  @Track presentationId: string = '';
}

export interface ReaderControlTopBarView {
  readonly paint: () => ReaderControlTopBarPaint;
  readonly geometry: () => ReaderControlGeometrySnapshot;
  readonly document: () => ReaderControlDocumentSnapshot;
  readonly contentWidth: () => number;
  readonly runtimeMounted: () => boolean;
  readonly scheme: () => string;
  readonly buildLeading: () => void;
  readonly buildTrailing: () => void;
  readonly uiContext: () => UIContext;
  readonly popupMaterial: () => ReaderCustomSurfacePaint;
  readonly directSheetVisible: () => boolean;
  readonly shortHomeContentInput: () => boolean;
  readonly currentOwnerScope: () => string;
  readonly topBarTranslateY: () => number;
  readonly topBarOpacity: () => number;
  readonly topBarPresented: () => boolean;
  readonly topBarAnimating: () => boolean;
  readonly guardAction: (action: () => void) => () => void;
  readonly onIntent: (intent: ReaderControlIntent) => ReaderControlIntentResult;
  readonly syncProgressInput: () => void;
  readonly refreshDockPlacement: () => void;
  readonly reportBackdropRegions: () => void;
}

/** Owns one More menu shared by the regular and short-window controls.
 * Native callbacks are admitted only by their captured menu generation and
 * original mounted control scope. */
export class ReaderControlTopBarOwner {
  private readonly view: ReaderControlTopBarView;
  private pressTarget: ReaderPressTarget | undefined = undefined;
  private readonly shortPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.view.uiContext(), this.geometry().reduceMotion, (): void => {
      this.view.paint().pressedKey = key;
    });
  });
  private moreMenuGeneration: number = 0;
  private moreMenuRecoveryIdentity: string = '';
  private moreSheetTriggerId: string = 'reader-control-more';
  private pendingMoreAction: (() => void) | undefined = undefined;
  private moreMenuOwnerScope: string = '';
  private backdropRect: ReaderControlBackdropRect = { x: 0, y: 0, width: 0, height: 0 };

  constructor(view: ReaderControlTopBarView) {
    this.view = view;
  }

  geometry(): ReaderControlGeometrySnapshot { return this.view.geometry(); }
  document(): ReaderControlDocumentSnapshot { return this.view.document(); }
  layout(): ReaderControlLayoutSnapshot { return this.geometry().layout; }
  contentWidth(): number { return this.view.contentWidth(); }
  scheme(): string { return this.view.scheme(); }
  buildLeading(): void { this.view.buildLeading(); }
  buildTrailing(): void { this.view.buildTrailing(); }
  directSheetVisible(): boolean { return this.view.directSheetVisible(); }
  topBarTranslateY(): number { return this.view.topBarTranslateY(); }
  topBarOpacity(): number { return this.view.topBarOpacity(); }
  topBarPresented(): boolean { return this.view.topBarPresented(); }
  topBarAnimating(): boolean { return this.view.topBarAnimating(); }
  popupMaterial(): ReaderCustomSurfacePaint { return this.view.popupMaterial(); }
  effectiveScheme(): 'day' | 'night' { return this.scheme() === 'night' ? 'night' : 'day'; }
  menuVisible(): boolean {
    const paint = this.view.paint();
    return paint.visible || paint.presentationId.length > 0;
  }
  topBarRect(): ReaderControlBackdropRect {
    return this.layout().topBarVisible ? this.backdropRect : { x: 0, y: 0, width: 0, height: 0 };
  }

  pressed(key: string): boolean { return this.view.paint().pressedKey === key; }

  observePress(event: TouchEvent, key: string, shortWindow: boolean): void {
    const isMore = key === 'more' || key === 'short-more';
    const isSource = key === 'source' || key === 'short-source';
    const layerAllowed = isMore ?
      (this.geometry().temporary.layer === '' || this.menuVisible()) :
      (this.geometry().temporary.layer === '' && !this.menuVisible());
    const enabled = (shortWindow ? this.shortWindowActionInput() : this.topBarInputEnabled()) &&
      !this.geometry().obscured && layerAllowed && (!isSource || !this.isLocalBook());
    if (shortWindow) {
      this.shortPress.observe(event, key, enabled);
      return;
    }
    const next = readerPressTarget(event, this.pressTarget, key, enabled);
    if (this.pressTarget === next) return;
    this.pressTarget = next;
    this.view.paint().pressedKey = next?.key ?? '';
  }

  clearPress(): void {
    this.shortPress.cancel();
    this.pressTarget = undefined;
    this.view.paint().pressedKey = '';
  }

  measureTopBar(current: Area): void {
    this.backdropRect = this.layout().topBarVisible
      ? { x: Number(current.globalPosition.x), y: Number(current.globalPosition.y),
          width: Number(current.width), height: Number(current.height) }
      : { x: 0, y: 0, width: 0, height: 0 };
    this.view.reportBackdropRegions();
  }

  retireMenuTrace(): void {
    this.pendingMoreAction = undefined;
    this.view.paint().visible = false;
    this.view.paint().presentationId = '';
  }

  toggleMoreMenu(): void {
    this.setMoreMenuVisible(!this.view.paint().visible);
  }

  guardAction(action: () => void): () => void { return this.view.guardAction(action); }

  exitReading(): void { this.view.onIntent({ kind: 'exitReading' }); }

  switchSource(shortWindow: boolean): void {
    this.view.onIntent({ kind: 'sourceSwitch', focusId: this.sourceFocusId(shortWindow) });
  }

  sourceFocusId(shortWindow: boolean): string {
    return sourceSwitchTriggerFocusId(this.document().source.id, this.document().source.bookId,
      shortWindow ? 'reader-control-short' : 'reader-control');
  }

  isLocalBook(): boolean {
    return this.document().source.id === 'local';
  }

  topBarChapterTitle(): string {
    return this.document().chapterTitle.trim();
  }

  topBarSourceLabel(): string {
    const label = this.document().source.name.trim();
    if (this.isLocalBook()) {
      return label.length > 0 && label !== this.document().source.id ? label : '本地书籍';
    }
    return label.length > 0 && label !== this.document().source.id ? label : '在线书源';
  }

  recoveryIdentityChanged(): void {
    if (this.menuVisible()) this.setMoreMenuVisible(false);
    this.moreMenuRecoveryIdentity = '';
  }

  private setMoreMenuVisible(visible: boolean): void {
    const paint = this.view.paint();
    if (visible) {
      if (paint.visible || paint.presentationId.length > 0) return;
      if (!this.view.runtimeMounted() || !this.geometry().inputEnabled || this.geometry().obscured ||
        this.geometry().temporary.layer !== '' || !this.view.topBarPresented()) return;
      this.moreMenuGeneration += 1;
      this.moreMenuRecoveryIdentity = this.document().recovery.identity;
      this.moreMenuOwnerScope = this.view.currentOwnerScope();
      this.moreSheetTriggerId = this.layout().topBarVisible ? 'reader-control-more' : 'reader-control-more-short';
      this.pendingMoreAction = undefined;
      paint.presentationId = `reader-control-more:${this.moreMenuGeneration}`;
      paint.visible = true;
      this.view.syncProgressInput();
      this.view.onIntent({ kind: 'temporaryLayerChange', active: true, layer: 'moreMenu' });
      this.view.refreshDockPlacement();
      return;
    }
    if (!paint.visible) return;
    paint.visible = false;
  }

  requestCloseMoreSheet(presentationId: string): void {
    if (presentationId.length === 0 || presentationId !== this.view.paint().presentationId) return;
    this.pendingMoreAction = undefined;
    this.setMoreMenuVisible(false);
  }

  finishMoreSheet(presentationId: string): void {
    const paint = this.view.paint();
    if (presentationId.length === 0 || presentationId !== paint.presentationId) return;
    const action = this.pendingMoreAction;
    const triggerId = this.moreSheetTriggerId;
    const current = this.view.runtimeMounted() && this.geometry().inputEnabled && !this.geometry().obscured &&
      this.view.topBarPresented() && this.moreMenuOwnerScope === this.view.currentOwnerScope();
    this.pendingMoreAction = undefined;
    paint.visible = false;
    paint.presentationId = '';
    this.view.syncProgressInput();
    this.view.onIntent({ kind: 'temporaryLayerChange', active: false, layer: 'moreMenu' });
    this.view.refreshDockPlacement();
    if (!current) return;
    if (action !== undefined) action();
    else {
      try { this.view.uiContext().getFocusController().requestFocus(triggerId); } catch (_) { /* More-menu trigger may be unmounted after the menu closed; focus is best-effort. */ }
    }
  }

  dismissMoreMenu(generation: number = this.moreMenuGeneration): void {
    if (generation !== this.moreMenuGeneration) return;
    this.pendingMoreAction = undefined;
    this.setMoreMenuVisible(false);
  }

  performMoreAction(action: string, presentationId: string): void {
    const paint = this.view.paint();
    if (presentationId.length === 0 || presentationId !== paint.presentationId || !paint.visible ||
      !this.view.runtimeMounted() || !this.geometry().inputEnabled || this.geometry().obscured ||
      !this.view.topBarPresented() || this.moreMenuOwnerScope !== this.view.currentOwnerScope()) return;
    const recoveryIdentity = this.moreMenuRecoveryIdentity;
    const chapterIndex = this.document().chapterIndex;
    const focusId = this.moreSheetTriggerId;
    if (action === 'info') {
      this.queueMoreAction((): void => { this.view.onIntent({ kind: 'openBookInfo' }); });
    } else if (action === 'group') {
      if (!this.readerMoreActionEnabled('group')) return;
      this.queueMoreAction((): void => {
        if (this.document().inBookshelf) this.view.onIntent({ kind: 'openGroup', focusId });
      });
    } else if (action === 'refresh') {
      if (!this.readerMoreActionEnabled('refresh')) return;
      this.queueMoreAction((): void => {
        if (this.document().allowChapterRefresh) this.view.onIntent({ kind: 'refreshChapter' });
      });
    } else if (action === 'downloadChapter') {
      if (!this.readerMoreActionEnabled('downloadChapter')) return;
      this.queueMoreAction((): void => {
        if (!this.isLocalBook() && this.document().download.chapterEnabled && chapterIndex >= 0) {
          this.view.onIntent({ kind: 'downloadChapter', chapterIndex });
        }
      });
    } else if (action === 'download') {
      if (!this.readerMoreActionEnabled('download')) return;
      this.queueMoreAction((): void => {
        if (this.document().download.bookEnabled) this.view.onIntent({ kind: 'downloadBook' });
      });
    } else if (action === 'downloads') {
      this.queueMoreAction((): void => { this.view.onIntent({ kind: 'openDownloads' }); });
    } else if (action === 'shelf') {
      this.queueMoreAction((): void => { this.view.onIntent({ kind: 'toggleShelf' }); });
    } else if (action === 'recovery') {
      if (!this.readerMoreActionEnabled('recovery')) return;
      this.queueMoreAction((): void => {
        if (this.document().recovery.available && recoveryIdentity.length > 0 &&
          recoveryIdentity === this.document().recovery.identity) {
          this.view.onIntent({ kind: 'openRecovery', identity: recoveryIdentity });
        }
      });
    }
  }

  private queueMoreAction(action: () => void): void {
    this.pendingMoreAction = action;
    this.setMoreMenuVisible(false);
  }

  private readerMoreActionEnabled(action: 'info' | 'group' | 'refresh' | 'downloadChapter' | 'download' | 'downloads' | 'shelf' | 'recovery'): boolean {
    const doc = this.document();
    return this.geometry().inputEnabled && !this.geometry().obscured &&
      (!this.menuVisible() || this.moreMenuOwnerScope === this.view.currentOwnerScope()) &&
      (action !== 'group' || doc.inBookshelf === true) &&
      (action !== 'refresh' || doc.allowChapterRefresh) &&
      (action !== 'downloadChapter' || (!this.isLocalBook() && doc.download.chapterEnabled && doc.chapterIndex >= 0)) &&
      (action !== 'download' || doc.download.bookEnabled) &&
      (action !== 'recovery' || doc.recovery.available);
  }

  readerMoreActions(): ReaderMenuActionView[] {
    const doc = this.document();
    const local = this.isLocalBook();
    const inBookshelf = doc.inBookshelf === true;
    const shelfLabel = inBookshelf ? '移出书架' : '加入书架';
    const actions: ReaderMenuActionView[] = [
      new ReaderMenuActionView('info', '书籍信息', this.readerMoreActionEnabled('info'),
        readerUiSymbol('info'), '书籍信息', '', '', '', 'default', true),
      new ReaderMenuActionView('group', '编辑书籍分组', this.readerMoreActionEnabled('group'),
        readerUiSymbol('folder'), '编辑书籍分组', '', '', inBookshelf ? '' : '加入书架后可分组', 'default', true),
      new ReaderMenuActionView('refresh', '刷新本章', this.readerMoreActionEnabled('refresh'),
        readerUiSymbol('refresh'), '刷新本章', '', '',
        local ? '本地书籍无需刷新' : (!doc.allowChapterRefresh ? '当前暂不可刷新' : '')),
      new ReaderMenuActionView('downloadChapter', '下载本章', this.readerMoreActionEnabled('downloadChapter'),
        readerUiSymbol('download'), '下载本章', '', '',
        local ? '本地书籍无需下载' : (doc.chapterIndex < 0 ? '章节尚未打开' : '')),
      new ReaderMenuActionView('download', doc.download.bookActive ? '正在下载章节…' : '下载全部章节',
        this.readerMoreActionEnabled('download'), readerUiSymbol('storage'),
        doc.download.bookActive ? '正在下载章节…' : '下载全部章节', '', '',
        local ? '本地书籍无需下载' : (doc.download.bookActive ? '正在下载' : '')),
      new ReaderMenuActionView('downloads', '下载管理', this.readerMoreActionEnabled('downloads'),
        readerUiSymbol('more'), '下载管理', '', '', '', 'default', true),
      new ReaderMenuActionView('shelf', shelfLabel, this.readerMoreActionEnabled('shelf'),
        readerUiSymbol(inBookshelf ? 'trash' : 'import'), shelfLabel, '', '', '',
        inBookshelf ? 'danger' : 'default', inBookshelf),
    ];
    if (doc.recovery.available) {
      actions.push(new ReaderMenuActionView('recovery', '待处理事项', this.readerMoreActionEnabled('recovery'),
        readerUiSymbol('refresh'), '待处理事项', '', '', '', 'default', true));
    }
    return actions;
  }

  topBarInputEnabled(): boolean {
    return this.view.runtimeMounted() && this.geometry().inputEnabled && ((this.view.onIntent({ kind: 'inputCurrent' }) as boolean | undefined) ?? true) && !this.geometry().obscured &&
      this.layout().topBarVisible && this.view.topBarPresented();
  }

  sourceActionHeight(): number {
    return Math.max(44, this.layout().topBarHeight - 10);
  }

  shortWindowActionInput(): boolean {
    return this.view.runtimeMounted() && !this.layout().topBarVisible && this.view.shortHomeContentInput();
  }
}

export interface ReaderControlTopBarSlot {
  readonly owner: ReaderControlTopBarOwner;
}

@Component
struct ReaderControlTopBarMoreSymbol {
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationAppearance: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop scheme: string = 'day';
  @Prop iconSize: number = 20;

  build() {
    ReaderSymbolIcon({
      symbol: readerMoreSymbol(isReaderNativeChromeStyle(this.navigationAppearance)),
      iconSize: this.iconSize,
      iconColor: readerAppColor('TOK_READ_INK', this.scheme),
      presentation: readerMorePresentation(isReaderNativeChromeStyle(this.navigationAppearance)),
    });
  }
}

@Builder
export function ReaderControlTopBar($$: ReaderControlTopBarSlot) {
  Stack({ alignContent: Alignment.Top }) {
    ReaderControlTopBarContent($$);
  }
    .id('reader-control-motion-topbar')
    .zIndex(2)
    .renderGroup(!$$.owner.popupMaterial().frosted && $$.owner.topBarAnimating())
    .width($$.owner.layout().topBarWidth).height($$.owner.layout().topBarHeight)
    .position({ x: ($$.owner.layout().viewportWidth - $$.owner.layout().topBarWidth) / 2,
      y: $$.owner.layout().topBarTop })
    .translate({ y: $$.owner.topBarTranslateY() })
    .opacity($$.owner.layout().topBarVisible ? $$.owner.topBarOpacity() : 0)
    .hitTestBehavior($$.owner.directSheetVisible() ? HitTestMode.BLOCK_DESCENDANTS :
      ($$.owner.layout().topBarVisible && $$.owner.topBarPresented() && $$.owner.topBarInputEnabled() ?
        HitTestMode.Transparent : HitTestMode.None))
    .accessibilityLevel(!$$.owner.directSheetVisible() && $$.owner.layout().topBarVisible && $$.owner.topBarPresented() &&
      ($$.owner.geometry().temporary.layer === '' || $$.owner.menuVisible()) ? 'auto' : 'no-hide-descendants')
    .onDisAppear((): void => $$.owner.clearPress())
    .onAreaChange((_previous: Area, current: Area): void => $$.owner.measureTopBar(current));
}

@Builder
function ReaderControlTopBarContent($$: ReaderControlTopBarSlot) {
  ReaderReadingTopBar({ variant: 'reading', barWidth: $$.owner.layout().topBarWidth, barHeight: $$.owner.layout().topBarHeight,
    bookTitle: $$.owner.document().bookTitle, subtitle: $$.owner.topBarChapterTitle(),
    subtitleSource: $$.owner.topBarSourceLabel(), scheme: $$.owner.scheme(),
    inputEnabled: $$.owner.geometry().inputEnabled,
    leading: (): void => { $$.owner.buildLeading(); },
    trailing: (): void => { $$.owner.buildTrailing(); },
  });
}

@Extend(Button)
function readerTopActionMotion(pressed: boolean, reduceMotion: boolean) {
  .scale(readerPressScale(pressed, reduceMotion))
  .opacity(readerPressOpacity(pressed, reduceMotion))
  .animation(readerPressAnimation(reduceMotion))
}

@Builder
export function ReaderControlTopBarBack($$: ReaderControlTopBarSlot) {
  Button({ type: ButtonType.Normal, stateEffect: false }) {
    ReaderSymbolIcon({
      symbol: readerUiSymbol('back'), iconSize: 24,
      iconColor: readerAppColor('TOK_READ_INK', $$.owner.scheme()),
    });
  }
  .width(READER_CONTROL_TOP_BAR_EDGE_ACTION_SIZE)
  .height(READER_CONTROL_TOP_BAR_EDGE_ACTION_SIZE)
  .padding(0).backgroundColor(Color.Transparent)
  .id('reader-control-topbar-back')
  .attributeModifier(new ReaderActionAccessibility('退出阅读，返回上一页',
    true,
    false, true, new ReaderPressFeedback(Color.Transparent, $$.owner.scheme(), 22, 22,
      $$.owner.topBarInputEnabled() && $$.owner.geometry().temporary.layer === '' && !$$.owner.menuVisible(), $$.owner.pressed('back'), false), 'nativeButton'))
  .readerTopActionMotion($$.owner.pressed('back'), $$.owner.geometry().reduceMotion)
  .onTouch((event: TouchEvent): void => $$.owner.observePress(event, 'back', false))
  .accessibilityLevel($$.owner.menuVisible() || $$.owner.geometry().temporary.layer !== '' ? 'no-hide-descendants' : 'auto')
  .onClick((): void => {
    if ($$.owner.topBarInputEnabled() && !$$.owner.geometry().obscured && $$.owner.geometry().temporary.layer === '' && !$$.owner.menuVisible()) $$.owner.exitReading();
  });
}

@Builder
function ReaderControlSourceActionLabel($$: ReaderControlTopBarSlot) {
  Row({ space: 3 }) {
    Stack() {
      ReaderSymbolIcon({
        symbol: readerUiSymbol('switchHorizontal'), iconSize: 14,
        iconColor: readerAppColor('TOK_READ_INK', $$.owner.scheme()),
      });
    }.width(14).height(14).flexShrink(0).accessibilityLevel('no');
    Text('换源').fontFamily(TYPE_READER_CONTROL_SOURCE_ACTION.fontFamily)
      .fontWeight(TYPE_READER_CONTROL_SOURCE_ACTION.fontWeight, { enableVariableFontWeight: true })
      .fontSize(TYPE_READER_CONTROL_SOURCE_ACTION.fontSizeFp)
      .lineHeight(`${TYPE_READER_CONTROL_SOURCE_ACTION.lineHeightFp}fp`)
      .halfLeading(true).fontColor(readerAppColor('TOK_READ_INK', $$.owner.scheme()))
      .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
  }.justifyContent(FlexAlign.Center).opacity($$.owner.isLocalBook() ? 0.45 : 1).accessibilityLevel('no-hide-descendants');
}

@Builder
export function ReaderControlTopBarActions($$: ReaderControlTopBarSlot) {
  Row({ space: 2 }) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      ReaderControlSourceActionLabel($$);
    }.constraintSize({ minWidth: 48 }).height($$.owner.sourceActionHeight()).padding({ left: 4, right: 4, top: 0, bottom: 0 })
    .backgroundColor(Color.Transparent)
    .id($$.owner.sourceFocusId(false))
    .responseRegion({ x: 0, y: 0, width: '100%', height: '100%' })
    .attributeModifier(new ReaderActionAccessibility('换源',
      !$$.owner.isLocalBook(),
      false, true, new ReaderPressFeedback(Color.Transparent, $$.owner.scheme(), 22, 22,
        $$.owner.topBarInputEnabled() && $$.owner.geometry().temporary.layer === '' && !$$.owner.menuVisible() && !$$.owner.isLocalBook(), $$.owner.pressed('source'), false), 'nativeButton'))
    .readerTopActionMotion($$.owner.pressed('source'), $$.owner.geometry().reduceMotion)
    .onTouch((event: TouchEvent): void => $$.owner.observePress(event, 'source', false))
    .accessibilityLevel($$.owner.menuVisible() || $$.owner.geometry().temporary.layer !== '' ? 'no-hide-descendants' : 'auto')
    .onClick((): void => {
      // 本地书籍换源置灰不可点; 仅在线书籍可换源。
      if ($$.owner.topBarInputEnabled() && !$$.owner.geometry().obscured && $$.owner.geometry().temporary.layer === '' && !$$.owner.menuVisible() && !$$.owner.isLocalBook()) {
        $$.owner.switchSource(false);
      }
    });

    Button({ type: ButtonType.Normal, stateEffect: false }) {
      ReaderControlTopBarMoreSymbol({ scheme: $$.owner.scheme(), iconSize: 20 });
    }
    .width(READER_CONTROL_TOP_BAR_EDGE_ACTION_SIZE)
    .height(READER_CONTROL_TOP_BAR_EDGE_ACTION_SIZE)
    .padding(0).backgroundColor(Color.Transparent)
    .id('reader-control-more')
    .attributeModifier(new ReaderActionAccessibility('更多',
      true, false, true,
      new ReaderPressFeedback(Color.Transparent, $$.owner.scheme(), 22, 22,
        $$.owner.topBarInputEnabled() && ($$.owner.geometry().temporary.layer === '' || $$.owner.menuVisible()), $$.owner.pressed('more'), false), 'nativeButton'))
    .readerTopActionMotion($$.owner.pressed('more'), $$.owner.geometry().reduceMotion)
    .onTouch((event: TouchEvent): void => $$.owner.observePress(event, 'more', false))
    .accessibilityLevel($$.owner.geometry().temporary.layer === '' || $$.owner.menuVisible() ? 'auto' : 'no-hide-descendants')
    .onClick((): void => {
      if ($$.owner.topBarInputEnabled() && !$$.owner.geometry().obscured && ($$.owner.geometry().temporary.layer === '' || $$.owner.menuVisible())) {
        $$.owner.toggleMoreMenu();
      }
    })
  }.alignItems(VerticalAlign.Center).flexShrink(0);
}

@Builder
export function ReaderControlShortWindowActions($$: ReaderControlTopBarSlot) {
  Scroll() {
  Row({ space: 0 }) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      ReaderSymbolIcon({
        symbol: readerUiSymbol('back'), iconSize: 24,
        iconColor: readerAppColor('TOK_READ_INK', $$.owner.scheme()),
      });
    }.width(READER_CONTROL_TOP_BAR_EDGE_ACTION_SIZE).height(READER_CONTROL_HOME_SHORT_ACTION_HEIGHT).padding(0)
      .backgroundColor(Color.Transparent)
      .id('reader-control-topbar-back-short')
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, $$.owner.scheme(), 22, 22,
        $$.owner.shortWindowActionInput() && $$.owner.geometry().temporary.layer === '' && !$$.owner.menuVisible(), $$.owner.pressed('short-back'), false))
      .readerTopActionMotion($$.owner.pressed('short-back'), $$.owner.geometry().reduceMotion)
      .onTouch((event: TouchEvent): void => $$.owner.observePress(event, 'short-back', true))
      .accessibilityLevel($$.owner.menuVisible() || $$.owner.geometry().temporary.layer !== '' ? 'no-hide-descendants' : 'auto')
      .accessibilityText('退出阅读，返回上一页')
      .onClick($$.owner.guardAction((): void => {
        if ($$.owner.shortWindowActionInput() && $$.owner.geometry().temporary.layer === '' && !$$.owner.menuVisible()) $$.owner.exitReading();
      }));
    Blank().layoutWeight(1);
    Row({ space: 8 }) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        ReaderControlSourceActionLabel($$);
      }.constraintSize({ minWidth: 48 }).height(READER_CONTROL_HOME_SHORT_ACTION_HEIGHT).padding({ left: 4, right: 4, top: 0, bottom: 0 })
        .backgroundColor(Color.Transparent)
        .attributeModifier(new ReaderPressFeedback(Color.Transparent, $$.owner.scheme(), 22, 22,
          $$.owner.shortWindowActionInput() && $$.owner.geometry().temporary.layer === '' && !$$.owner.menuVisible() && !$$.owner.isLocalBook(), $$.owner.pressed('short-source'), false))
        .readerTopActionMotion($$.owner.pressed('short-source'), $$.owner.geometry().reduceMotion)
        .onTouch((event: TouchEvent): void => $$.owner.observePress(event, 'short-source', true))
        .id($$.owner.sourceFocusId(true))
        .enabled(!$$.owner.isLocalBook())
        .accessibilityLevel($$.owner.menuVisible() || $$.owner.geometry().temporary.layer !== '' ? 'no-hide-descendants' : 'auto')
        .accessibilityText('换源')
        .onClick($$.owner.guardAction((): void => {
          if ($$.owner.shortWindowActionInput() && $$.owner.geometry().temporary.layer === '' && !$$.owner.menuVisible() && !$$.owner.isLocalBook())
            $$.owner.switchSource(true);
        }));
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        ReaderControlTopBarMoreSymbol({ scheme: $$.owner.scheme(), iconSize: 20 });
      }.width(READER_CONTROL_TOP_BAR_EDGE_ACTION_SIZE).height(READER_CONTROL_HOME_SHORT_ACTION_HEIGHT).padding(0)
        .backgroundColor(Color.Transparent)
        .attributeModifier(new ReaderPressFeedback(Color.Transparent, $$.owner.scheme(), 22, 22,
          $$.owner.shortWindowActionInput() && ($$.owner.geometry().temporary.layer === '' || $$.owner.menuVisible()), $$.owner.pressed('short-more'), false))
        .readerTopActionMotion($$.owner.pressed('short-more'), $$.owner.geometry().reduceMotion)
        .onTouch((event: TouchEvent): void => $$.owner.observePress(event, 'short-more', true))
        .id('reader-control-more-short')
        .accessibilityLevel($$.owner.geometry().temporary.layer === '' || $$.owner.menuVisible() ? 'auto' : 'no-hide-descendants')
        .accessibilityText('更多')
        .onClick($$.owner.guardAction((): void => {
          if ($$.owner.shortWindowActionInput() && ($$.owner.geometry().temporary.layer === '' || $$.owner.menuVisible())) $$.owner.toggleMoreMenu();
        }))
    }.alignItems(VerticalAlign.Center).flexShrink(0);
  }.constraintSize({ minWidth: $$.owner.contentWidth() }).height(READER_CONTROL_HOME_SHORT_ACTION_HEIGHT).alignItems(VerticalAlign.Center);
  }.width($$.owner.contentWidth()).height(READER_CONTROL_HOME_SHORT_ACTION_HEIGHT).scrollable(ScrollDirection.Horizontal)
    .onScrollStart((): void => $$.owner.clearPress())
    .onDisAppear((): void => $$.owner.clearPress())
    .scrollBar(BarState.Off).edgeEffect(EdgeEffect.None).enableScrollInteraction(true).clip(true);
}
