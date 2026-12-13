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
  type ReaderControlBackdropRect, READER_CONTROL_HOME_SHORT_ACTION_HEIGHT, type ReaderControlMotionFrame,
  READER_CONTROL_TOP_BAR_EDGE_ACTION_SIZE,
} from './ReaderControlLayout';
import type {
  ReaderControlIntent,
  ReaderControlIntentResult,
  ReaderControlPanelFacts,
  ReaderControlSessionState,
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
  readonly facts: () => ReaderControlPanelFacts;
  readonly layout: () => ReaderControlLayoutSnapshot;
  readonly frame: () => ReaderControlMotionFrame;
  readonly visualSession: () => ReaderControlSessionState;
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
  readonly topBarBlurEnabled: () => boolean;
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
    readerAnimatePress(this.view.uiContext(), this.facts().geometry.reduceMotion, (): void => {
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

  facts(): ReaderControlPanelFacts { return this.view.facts(); }
  layout(): ReaderControlLayoutSnapshot { return this.view.layout(); }
  frame(): ReaderControlMotionFrame { return this.view.frame(); }
  scheme(): string { return this.view.scheme(); }
  buildLeading(): void { this.view.buildLeading(); }
  buildTrailing(): void { this.view.buildTrailing(); }
  directSheetVisible(): boolean { return this.view.directSheetVisible(); }
  topBarTranslateY(): number { return this.view.topBarTranslateY(); }
  topBarOpacity(): number { return this.view.topBarOpacity(); }
  topBarPresented(): boolean { return this.view.topBarPresented(); }
  topBarAnimating(): boolean { return this.view.topBarAnimating(); }
  topBarBlurEnabled(): boolean { return this.view.topBarBlurEnabled(); }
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
      (this.facts().geometry.temporary.layer === '' || this.menuVisible()) :
      (this.facts().geometry.temporary.layer === '' && !this.menuVisible());
    const enabled = (shortWindow ? this.shortWindowActionInput() : this.topBarInputEnabled()) &&
      !this.facts().geometry.obscured && layerAllowed && (!isSource || !this.isLocalBook());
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
    return sourceSwitchTriggerFocusId(this.facts().document.source.id, this.facts().document.source.bookId,
      shortWindow ? 'reader-control-short' : 'reader-control');
  }

  isLocalBook(): boolean {
    return this.facts().document.source.id === 'local';
  }

  topBarChapterTitle(): string {
    return this.facts().document.chapterTitle.trim();
  }

  topBarSourceLabel(): string {
    const label = this.facts().document.source.name.trim();
    if (this.isLocalBook()) {
      return label.length > 0 && label !== this.facts().document.source.id ? label : '本地书籍';
    }
    return label.length > 0 && label !== this.facts().document.source.id ? label : '在线书源';
  }

  recoveryIdentityChanged(): void {
    if (this.menuVisible()) this.setMoreMenuVisible(false);
    this.moreMenuRecoveryIdentity = '';
  }

  private setMoreMenuVisible(visible: boolean): void {
    const paint = this.view.paint();
    if (visible) {
      if (paint.visible || paint.presentationId.length > 0) return;
      if (!this.view.runtimeMounted() || !this.facts().geometry.inputEnabled || this.facts().geometry.obscured ||
        this.facts().geometry.temporary.layer !== '' || !this.view.topBarPresented()) return;
      this.moreMenuGeneration += 1;
      this.moreMenuRecoveryIdentity = this.facts().document.recovery.identity;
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
    const current = this.view.runtimeMounted() && this.facts().geometry.inputEnabled && !this.facts().geometry.obscured &&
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
      !this.view.runtimeMounted() || !this.facts().geometry.inputEnabled || this.facts().geometry.obscured ||
      !this.view.topBarPresented() || this.moreMenuOwnerScope !== this.view.currentOwnerScope()) return;
    if (action === 'refresh' && !this.facts().document.allowChapterRefresh) return;
    if (action === 'download' && !this.facts().document.download.bookEnabled) return;
    if (action === 'recovery' && (!this.facts().document.recovery.available || this.moreMenuRecoveryIdentity.length === 0 ||
      this.moreMenuRecoveryIdentity !== this.facts().document.recovery.identity)) return;
    const recoveryIdentity = this.moreMenuRecoveryIdentity;
    this.pendingMoreAction = (): void => {
      if (action === 'info') this.view.onIntent({ kind: 'openBookInfo' });
      else if (action === 'refresh') this.view.onIntent({ kind: 'refreshChapter' });
      else if (action === 'recovery') this.view.onIntent({ kind: 'openRecovery', identity: recoveryIdentity });
      else if (action === 'download') this.view.onIntent({ kind: 'downloadBook' });
    };
    this.setMoreMenuVisible(false);
  }

  private readerMoreActionEnabled(action: 'info' | 'refresh' | 'download' | 'recovery'): boolean {
    return this.facts().geometry.inputEnabled && !this.facts().geometry.obscured &&
      (!this.menuVisible() || this.moreMenuOwnerScope === this.view.currentOwnerScope()) &&
      (action !== 'refresh' || this.facts().document.allowChapterRefresh) &&
      (action !== 'download' || this.facts().document.download.bookEnabled) &&
      (action !== 'recovery' || this.facts().document.recovery.available);
  }

  readerMoreActions(): ReaderMenuActionView[] {
    const actions: ReaderMenuActionView[] = [
      new ReaderMenuActionView('info', '书籍信息', this.readerMoreActionEnabled('info'), readerUiSymbol('info')),
      new ReaderMenuActionView('refresh', '刷新本章', this.readerMoreActionEnabled('refresh'), readerUiSymbol('refresh')),
      new ReaderMenuActionView('download', this.facts().document.download.bookActive ? '正在下载章节…' : '下载全部章节',
        this.readerMoreActionEnabled('download'), readerUiSymbol('download')),
    ];
    if (this.facts().document.recovery.available) actions.push(new ReaderMenuActionView('recovery', '待处理事项',
      this.readerMoreActionEnabled('recovery'), readerUiSymbol('info')));
    return actions;
  }

  topBarInputEnabled(): boolean {
    return this.view.runtimeMounted() && this.facts().geometry.inputEnabled && ((this.view.onIntent({ kind: 'inputCurrent' }) as boolean | undefined) ?? true) && !this.facts().geometry.obscured &&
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
    .enabled(!$$.owner.directSheetVisible() && $$.owner.layout().topBarVisible && $$.owner.topBarPresented())
    .hitTestBehavior(!$$.owner.directSheetVisible() && $$.owner.layout().topBarVisible && $$.owner.topBarPresented() && $$.owner.topBarInputEnabled() ?
      HitTestMode.Transparent : HitTestMode.None)
    .accessibilityLevel($$.owner.layout().topBarVisible && $$.owner.topBarPresented() &&
      ($$.owner.facts().geometry.temporary.layer === '' || $$.owner.menuVisible()) ? 'auto' : 'no-hide-descendants')
    .onDisAppear((): void => $$.owner.clearPress())
    .onAreaChange((_previous: Area, current: Area): void => $$.owner.measureTopBar(current));
}

@Builder
function ReaderControlTopBarContent($$: ReaderControlTopBarSlot) {
  ReaderReadingTopBar({ variant: 'reading', barWidth: $$.owner.layout().topBarWidth, barHeight: $$.owner.layout().topBarHeight,
    bookTitle: $$.owner.facts().document.bookTitle, subtitle: $$.owner.topBarChapterTitle(),
    subtitleSource: $$.owner.topBarSourceLabel(), scheme: $$.owner.scheme(),
    inputEnabled: $$.owner.facts().geometry.inputEnabled,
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
      $$.owner.topBarInputEnabled() && $$.owner.facts().geometry.temporary.layer === '' && !$$.owner.menuVisible(), $$.owner.pressed('back'), false), 'nativeButton'))
  .readerTopActionMotion($$.owner.pressed('back'), $$.owner.facts().geometry.reduceMotion)
  .onTouch((event: TouchEvent): void => $$.owner.observePress(event, 'back', false))
  .accessibilityLevel($$.owner.menuVisible() || $$.owner.facts().geometry.temporary.layer !== '' ? 'no-hide-descendants' : 'auto')
  .onClick((): void => {
    if ($$.owner.topBarInputEnabled() && !$$.owner.facts().geometry.obscured && $$.owner.facts().geometry.temporary.layer === '' && !$$.owner.menuVisible()) $$.owner.exitReading();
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
        $$.owner.topBarInputEnabled() && $$.owner.facts().geometry.temporary.layer === '' && !$$.owner.menuVisible() && !$$.owner.isLocalBook(), $$.owner.pressed('source'), false), 'nativeButton'))
    .readerTopActionMotion($$.owner.pressed('source'), $$.owner.facts().geometry.reduceMotion)
    .onTouch((event: TouchEvent): void => $$.owner.observePress(event, 'source', false))
    .accessibilityLevel($$.owner.menuVisible() || $$.owner.facts().geometry.temporary.layer !== '' ? 'no-hide-descendants' : 'auto')
    .onClick((): void => {
      // 本地书籍换源置灰不可点; 仅在线书籍可换源。
      if ($$.owner.topBarInputEnabled() && !$$.owner.facts().geometry.obscured && $$.owner.facts().geometry.temporary.layer === '' && !$$.owner.menuVisible() && !$$.owner.isLocalBook()) {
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
        $$.owner.topBarInputEnabled() && ($$.owner.facts().geometry.temporary.layer === '' || $$.owner.menuVisible()), $$.owner.pressed('more'), false), 'nativeButton'))
    .readerTopActionMotion($$.owner.pressed('more'), $$.owner.facts().geometry.reduceMotion)
    .onTouch((event: TouchEvent): void => $$.owner.observePress(event, 'more', false))
    .accessibilityLevel($$.owner.facts().geometry.temporary.layer === '' || $$.owner.menuVisible() ? 'auto' : 'no-hide-descendants')
    .onClick((): void => {
      if ($$.owner.topBarInputEnabled() && !$$.owner.facts().geometry.obscured && ($$.owner.facts().geometry.temporary.layer === '' || $$.owner.menuVisible())) {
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
        $$.owner.shortWindowActionInput() && $$.owner.facts().geometry.temporary.layer === '' && !$$.owner.menuVisible(), $$.owner.pressed('short-back'), false))
      .readerTopActionMotion($$.owner.pressed('short-back'), $$.owner.facts().geometry.reduceMotion)
      .onTouch((event: TouchEvent): void => $$.owner.observePress(event, 'short-back', true))
      .accessibilityLevel($$.owner.menuVisible() || $$.owner.facts().geometry.temporary.layer !== '' ? 'no-hide-descendants' : 'auto')
      .accessibilityText('退出阅读，返回上一页')
      .onClick($$.owner.guardAction((): void => {
        if ($$.owner.shortWindowActionInput() && $$.owner.facts().geometry.temporary.layer === '' && !$$.owner.menuVisible()) $$.owner.exitReading();
      }));
    Blank().layoutWeight(1);
    Row({ space: 8 }) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        ReaderControlSourceActionLabel($$);
      }.constraintSize({ minWidth: 48 }).height(READER_CONTROL_HOME_SHORT_ACTION_HEIGHT).padding({ left: 4, right: 4, top: 0, bottom: 0 })
        .backgroundColor(Color.Transparent)
        .attributeModifier(new ReaderPressFeedback(Color.Transparent, $$.owner.scheme(), 22, 22,
          $$.owner.shortWindowActionInput() && $$.owner.facts().geometry.temporary.layer === '' && !$$.owner.menuVisible() && !$$.owner.isLocalBook(), $$.owner.pressed('short-source'), false))
        .readerTopActionMotion($$.owner.pressed('short-source'), $$.owner.facts().geometry.reduceMotion)
        .onTouch((event: TouchEvent): void => $$.owner.observePress(event, 'short-source', true))
        .id($$.owner.sourceFocusId(true))
        .enabled(!$$.owner.isLocalBook())
        .accessibilityLevel($$.owner.menuVisible() || $$.owner.facts().geometry.temporary.layer !== '' ? 'no-hide-descendants' : 'auto')
        .accessibilityText('换源')
        .onClick($$.owner.guardAction((): void => {
          if ($$.owner.shortWindowActionInput() && $$.owner.facts().geometry.temporary.layer === '' && !$$.owner.menuVisible() && !$$.owner.isLocalBook())
            $$.owner.switchSource(true);
        }));
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        ReaderControlTopBarMoreSymbol({ scheme: $$.owner.scheme(), iconSize: 20 });
      }.width(READER_CONTROL_TOP_BAR_EDGE_ACTION_SIZE).height(READER_CONTROL_HOME_SHORT_ACTION_HEIGHT).padding(0)
        .backgroundColor(Color.Transparent)
        .attributeModifier(new ReaderPressFeedback(Color.Transparent, $$.owner.scheme(), 22, 22,
          $$.owner.shortWindowActionInput() && ($$.owner.facts().geometry.temporary.layer === '' || $$.owner.menuVisible()), $$.owner.pressed('short-more'), false))
        .readerTopActionMotion($$.owner.pressed('short-more'), $$.owner.facts().geometry.reduceMotion)
        .onTouch((event: TouchEvent): void => $$.owner.observePress(event, 'short-more', true))
        .id('reader-control-more-short')
        .accessibilityLevel($$.owner.facts().geometry.temporary.layer === '' || $$.owner.menuVisible() ? 'auto' : 'no-hide-descendants')
        .accessibilityText('更多')
        .onClick($$.owner.guardAction((): void => {
          if ($$.owner.shortWindowActionInput() && ($$.owner.facts().geometry.temporary.layer === '' || $$.owner.menuVisible())) $$.owner.toggleMoreMenu();
        }))
    }.alignItems(VerticalAlign.Center).flexShrink(0);
  }.constraintSize({ minWidth: $$.owner.frame().content.width }).height(READER_CONTROL_HOME_SHORT_ACTION_HEIGHT).alignItems(VerticalAlign.Center);
  }.width($$.owner.frame().content.width).height(READER_CONTROL_HOME_SHORT_ACTION_HEIGHT).scrollable(ScrollDirection.Horizontal)
    .onScrollStart((): void => $$.owner.clearPress())
    .onDisAppear((): void => $$.owner.clearPress())
    .scrollBar(BarState.Off).edgeEffect(EdgeEffect.None).enableScrollInteraction(true).clip(true);
}
