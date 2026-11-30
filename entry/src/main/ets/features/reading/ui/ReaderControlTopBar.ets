import type { UIContext } from '@ohos.arkui.UIContext';
import type { ReaderSurfaceMaterialDecision } from '../../../app/HarmonyCapabilityPolicy';
import { ReaderReadingTopBar } from '../../../ui/chrome/ReaderReadingTopBar';
import { ReaderActionAccessibility } from '../../../ui/controls/ReaderActionAccessibility';
import { readerActionIcon } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { TYPE_READER_CONTROL_SOURCE_ACTION,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { sourceSwitchTriggerFocusId } from '../../source/presentation/SourceSwitchSurfaceLifecycle';
import type { ReaderControlBackdropRect } from './ReaderControlBackdropTouch';
import { READER_CONTROL_HOME_SHORT_ACTION_HEIGHT } from './ReaderControlGeometry';
import type { ReaderControlMotionFrame } from './ReaderControlMotionGeometry';
import type { ReaderControlIntent, ReaderControlIntentResult, ReaderControlPanelFacts } from './ReaderControlPanelNativeContract';
import type { ReaderControlSessionState } from './ReaderControlSessionState';
import type { ReaderControlLayoutSnapshot } from './ReaderLayoutGeometry';

/** The mounted panel owns the @State reference. Only facts that affect native
 * sheet presentation are tracked. Tickets and pending actions are private. */
@Observed
export class ReaderControlTopBarPaint {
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
  readonly popupMaterial: () => ReaderSurfaceMaterialDecision;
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

/** Owns one More bottom sheet shared by the regular and short-window controls.
 * Native callbacks are admitted only by their captured sheet presentation ID and
 * original mounted control scope. */
export class ReaderControlTopBarOwner {
  private readonly view: ReaderControlTopBarView;
  private moreMenuGeneration: number = 0;
  private moreMenuRecoveryIdentity: string = '';
  private moreMenuOwnerScope: string = '';
  private moreSheetTriggerId: string = 'reader-control-more';
  private pendingMoreAction: (() => void) | undefined = undefined;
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
  popupMaterial(): ReaderSurfaceMaterialDecision { return this.view.popupMaterial(); }
  menuVisible(): boolean { return this.view.paint().visible || this.view.paint().presentationId.length > 0; }
  topBarRect(): ReaderControlBackdropRect { return this.backdropRect; }

  measureTopBar(current: Area): void {
    this.backdropRect = { x: Number(current.globalPosition.x), y: Number(current.globalPosition.y),
      width: Number(current.width), height: Number(current.height) };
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
      this.facts().geometry.verification?.layer('more', true, this.moreMenuGeneration, this.view.visualSession());
      this.view.syncProgressInput();
      this.view.onIntent({ kind: 'temporaryLayerChange', active: true, layer: 'moreMenu' });
      this.view.refreshDockPlacement();
      return;
    }
    if (!paint.visible) return;
    paint.visible = false;
    this.facts().geometry.verification?.layer('more', false, this.moreMenuGeneration, this.view.visualSession());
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
    if (action !== undefined) {
      action();
      return;
    }
    if (triggerId.length > 0) {
      try { this.view.uiContext().getFocusController().requestFocus(triggerId); } catch (_) {}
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
    const recoveryIdentity = this.moreMenuRecoveryIdentity;
    const chapterIndex = this.facts().document.chapterIndex;
    const focusId = this.moreSheetTriggerId;
    if (action === 'info') {
      this.queueMoreAction((): void => { this.view.onIntent({ kind: 'openBookInfo' }); });
    } else if (action === 'group') {
      if (!this.readerMoreActionEnabled('group')) return;
      this.queueMoreAction((): void => {
        if (this.facts().document.inBookshelf) this.view.onIntent({ kind: 'openGroup', focusId });
      });
    } else if (action === 'refresh') {
      if (!this.readerMoreActionEnabled('refresh')) return;
      this.queueMoreAction((): void => {
        if (this.facts().document.allowChapterRefresh) this.view.onIntent({ kind: 'refreshChapter' });
      });
    } else if (action === 'downloadChapter') {
      if (!this.readerMoreActionEnabled('downloadChapter')) return;
      this.queueMoreAction((): void => {
        if (!this.isLocalBook() && this.facts().document.download.chapterEnabled && chapterIndex >= 0) {
          this.view.onIntent({ kind: 'downloadChapter', chapterIndex });
        }
      });
    } else if (action === 'download') {
      if (!this.readerMoreActionEnabled('download')) return;
      this.queueMoreAction((): void => {
        if (this.facts().document.download.bookEnabled) this.view.onIntent({ kind: 'downloadBook' });
      });
    } else if (action === 'downloads') {
      this.queueMoreAction((): void => { this.view.onIntent({ kind: 'openDownloads' }); });
    } else if (action === 'shelf') {
      this.queueMoreAction((): void => { this.view.onIntent({ kind: 'toggleShelf' }); });
    } else if (action === 'recovery') {
      if (!this.readerMoreActionEnabled('recovery')) return;
      this.queueMoreAction((): void => {
        if (this.facts().document.recovery.available && recoveryIdentity.length > 0 &&
          recoveryIdentity === this.facts().document.recovery.identity) {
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
    const doc = this.facts().document;
    return this.facts().geometry.inputEnabled && !this.facts().geometry.obscured &&
      (!this.menuVisible() || this.moreMenuOwnerScope === this.view.currentOwnerScope()) &&
      (action !== 'group' || doc.inBookshelf) &&
      (action !== 'refresh' || doc.allowChapterRefresh) &&
      (action !== 'downloadChapter' || (!this.isLocalBook() && doc.download.chapterEnabled && doc.chapterIndex >= 0)) &&
      (action !== 'download' || doc.download.bookEnabled) &&
      (action !== 'recovery' || doc.recovery.available);
  }

  readerMoreActions(): ReaderMenuActionView[] {
    const doc = this.facts().document;
    const scheme = this.effectiveScheme();
    const local = this.isLocalBook();
    const inBookshelf = doc.inBookshelf;
    const shelfLabel = inBookshelf ? '移出书架' : '加入书架';
    const actions: ReaderMenuActionView[] = [
      new ReaderMenuActionView('info', '书籍信息', this.readerMoreActionEnabled('info'),
        readerActionIcon('info', scheme), '书籍信息', '', '', '', 'default', true),
      new ReaderMenuActionView('group', '编辑书籍分组', this.readerMoreActionEnabled('group'),
        readerActionIcon('folder', scheme), '编辑书籍分组', '', inBookshelf ? '' : '加入书架后可分组', '', 'default', true),
      new ReaderMenuActionView('refresh', '刷新本章', this.readerMoreActionEnabled('refresh'),
        readerActionIcon('refresh', scheme), '刷新本章', '',
        local ? '本地书籍无需刷新' : (!doc.allowChapterRefresh ? '当前暂不可刷新' : '')),
      new ReaderMenuActionView('downloadChapter', '下载本章', this.readerMoreActionEnabled('downloadChapter'),
        readerActionIcon('download', scheme), '下载本章', '',
        local ? '本地书籍无需下载' : (doc.chapterIndex < 0 ? '章节尚未打开' : '')),
      new ReaderMenuActionView('download', doc.download.bookActive ? '正在下载章节…' : '下载全部章节',
        this.readerMoreActionEnabled('download'), readerActionIcon('storage', scheme),
        doc.download.bookActive ? '正在下载章节…' : '下载全部章节', '',
        local ? '本地书籍无需下载' : (doc.download.bookActive ? '正在下载' : '')),
      new ReaderMenuActionView('downloads', '下载管理', this.readerMoreActionEnabled('downloads'),
        readerActionIcon('more', scheme), '下载管理', '', '', '', 'default', true),
      new ReaderMenuActionView('shelf', shelfLabel, this.readerMoreActionEnabled('shelf'),
        readerActionIcon(inBookshelf ? 'trash' : 'import', scheme), shelfLabel, '', '', '',
        inBookshelf ? 'danger' : 'default', inBookshelf),
    ];
    if (doc.recovery.available) {
      actions.push(new ReaderMenuActionView('recovery', '待处理事项', this.readerMoreActionEnabled('recovery'),
        readerActionIcon('refresh', scheme), '待处理事项', '', '', '', 'default', true));
    }
    return actions;
  }

  effectiveScheme(): 'day' | 'night' {
    return this.scheme() === 'night' ? 'night' : 'day';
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

@Builder
export function ReaderControlTopBar($$: ReaderControlTopBarSlot) {
  Stack({ alignContent: Alignment.Top }) {
    ReaderControlTopBarContent($$);
  }
    .id('reader-control-motion-topbar')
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

@Builder
export function ReaderControlTopBarBack($$: ReaderControlTopBarSlot) {
  // The 24vp Back glyph sits in a 36vp layout slot while extending its 44vp touch target into the bar's left inset.
  Button({ type: ButtonType.Normal, stateEffect: false }) {
    Image($r($$.owner.scheme() === 'night' ? 'app.media.book_detail_back_theme_night' : 'app.media.book_detail_back'))
      .width(24)
      .height(24).accessibilityLevel('no');
  }
  .width(36)
  .height(44)
  .padding(0).backgroundColor(Color.Transparent).borderRadius(0)
  .responseRegion({ x: -8, y: 0, width: 44, height: 44 })
  .attributeModifier(new ReaderActionAccessibility('退出阅读，返回上一页',
    true,
    false, true, new ReaderPressFeedback(Color.Transparent, $$.owner.scheme(), 999, 999,
      $$.owner.topBarInputEnabled() && ($$.owner.facts().geometry.temporary.layer === '' || $$.owner.facts().geometry.temporary.layer === 'moreMenu')), 'nativeButton'))
  .accessibilityLevel($$.owner.menuVisible() || $$.owner.facts().geometry.temporary.layer === 'moreMenu' ? 'no-hide-descendants' : 'auto')
  .onClick($$.owner.guardAction((): void => {
    if ($$.owner.topBarInputEnabled() && !$$.owner.facts().geometry.obscured && $$.owner.facts().geometry.temporary.layer === '' && !$$.owner.menuVisible()) $$.owner.exitReading();
  }));
}

@Builder
function ReaderControlSourceActionLabel($$: ReaderControlTopBarSlot) {
  Row({ space: 3 }) {
    Image($r($$.owner.scheme() === 'night' ? 'app.media.rc_switch_horizontal_theme_night' : 'app.media.rc_switch_horizontal'))
      .width(14).height(14).flexShrink(0).accessibilityLevel('no');
    Text('换源').fontFamily(TYPE_READER_CONTROL_SOURCE_ACTION.fontFamily)
      .fontWeight(TYPE_READER_CONTROL_SOURCE_ACTION.fontWeight, { enableVariableFontWeight: true })
      .fontSize(TYPE_READER_CONTROL_SOURCE_ACTION.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_READER_CONTROL_SOURCE_ACTION.lineHeightFp, TYPE_READER_CONTROL_SOURCE_ACTION.fontSizeFp))
      .halfLeading(true).fontColor(readerAppColor('TOK_READ_INK', $$.owner.scheme())).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
  }.justifyContent(FlexAlign.Center).opacity($$.owner.isLocalBook() ? 0.45 : 1).accessibilityLevel('no-hide-descendants');
}

@Builder
export function ReaderControlTopBarActions($$: ReaderControlTopBarSlot) {
  Row({ space: 2 }) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      ReaderControlSourceActionLabel($$);
    }.constraintSize({ minWidth: 48 }).height($$.owner.sourceActionHeight()).padding({ left: 4, right: 4, top: 0, bottom: 0 })
    .backgroundColor(Color.Transparent).borderRadius(0)
    .id($$.owner.sourceFocusId(false))
    .responseRegion({ x: 0, y: 0, width: '100%', height: '100%' })
    .attributeModifier(new ReaderActionAccessibility('换源',
      !$$.owner.isLocalBook(),
      false, true, new ReaderPressFeedback(Color.Transparent, $$.owner.scheme(), 999, 999,
        $$.owner.topBarInputEnabled() && ($$.owner.facts().geometry.temporary.layer === '' || $$.owner.facts().geometry.temporary.layer === 'moreMenu') && !$$.owner.isLocalBook()), 'nativeButton'))
    .accessibilityLevel($$.owner.menuVisible() || $$.owner.facts().geometry.temporary.layer === 'moreMenu' ? 'no-hide-descendants' : 'auto')
    .onClick($$.owner.guardAction((): void => {
      // 本地书籍换源置灰不可点; 仅在线书籍可换源。
      if ($$.owner.topBarInputEnabled() && !$$.owner.facts().geometry.obscured && $$.owner.facts().geometry.temporary.layer === '' && !$$.owner.menuVisible() && !$$.owner.isLocalBook()) {
        $$.owner.switchSource(false);
      }
    }));

    // 20vp 图标置于 36vp 布局槽内，右侧扩展至顶栏 8vp 内边距以保持 44vp 触控热区且不与「换源」重叠。
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Image($r($$.owner.scheme() === 'night' ? 'app.media.rc_dots_theme_night' : 'app.media.rc_dots'))
        .width(20)
        .height(20).accessibilityLevel('no');
    }
    .width(36)
    .height(44)
    .padding(0).backgroundColor(Color.Transparent).borderRadius(0)
    .responseRegion({ x: 0, y: 0, width: 44, height: 44 })
    .id('reader-control-more')
    .attributeModifier(new ReaderActionAccessibility('更多',
      true, false, true,
      new ReaderPressFeedback(Color.Transparent, $$.owner.scheme(), 999, 999,
        $$.owner.topBarInputEnabled() && !$$.owner.facts().geometry.obscured && ($$.owner.facts().geometry.temporary.layer === '' || $$.owner.menuVisible())), 'nativeButton'))
    .onClick($$.owner.guardAction((): void => { if ($$.owner.topBarInputEnabled()) $$.owner.toggleMoreMenu(); }));
  }.alignItems(VerticalAlign.Center).flexShrink(0);
}

@Builder
export function ReaderControlShortWindowActions($$: ReaderControlTopBarSlot) {
  Scroll() {
  Row({ space: 8 }) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Image($r($$.owner.scheme() === 'night' ? 'app.media.book_detail_back_theme_night' : 'app.media.book_detail_back'))
        .width(24).height(24).accessibilityLevel('no');
    }.width(44).height(READER_CONTROL_HOME_SHORT_ACTION_HEIGHT).padding(0)
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, $$.owner.scheme(), 999, 999,
        $$.owner.shortWindowActionInput() && ($$.owner.facts().geometry.temporary.layer === '' || $$.owner.facts().geometry.temporary.layer === 'moreMenu')))
      .accessibilityLevel($$.owner.menuVisible() || $$.owner.facts().geometry.temporary.layer === 'moreMenu' ? 'no-hide-descendants' : 'auto')
      .accessibilityText('退出阅读，返回上一页')
      .onClick($$.owner.guardAction((): void => {
        if ($$.owner.shortWindowActionInput() && $$.owner.facts().geometry.temporary.layer === '' && !$$.owner.menuVisible()) $$.owner.exitReading();
      }));
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      ReaderControlSourceActionLabel($$);
    }.width(76).height(READER_CONTROL_HOME_SHORT_ACTION_HEIGHT).padding(0)
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, $$.owner.scheme(), 999, 999,
        $$.owner.shortWindowActionInput() && ($$.owner.facts().geometry.temporary.layer === '' || $$.owner.facts().geometry.temporary.layer === 'moreMenu') && !$$.owner.isLocalBook()))
      .id($$.owner.sourceFocusId(true))
      .enabled(!$$.owner.isLocalBook())
      .accessibilityLevel($$.owner.menuVisible() || $$.owner.facts().geometry.temporary.layer === 'moreMenu' ? 'no-hide-descendants' : 'auto')
      .accessibilityText('换源')
      .onClick($$.owner.guardAction((): void => {
        if ($$.owner.shortWindowActionInput() && $$.owner.facts().geometry.temporary.layer === '' && !$$.owner.menuVisible() && !$$.owner.isLocalBook())
          $$.owner.switchSource(true);
      }));
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Image($r($$.owner.scheme() === 'night' ? 'app.media.rc_dots_theme_night' : 'app.media.rc_dots')).width(20).height(20).accessibilityLevel('no');
    }.width(44).height(READER_CONTROL_HOME_SHORT_ACTION_HEIGHT).padding(0)
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, $$.owner.scheme(), 999, 999,
        $$.owner.shortWindowActionInput() && ($$.owner.facts().geometry.temporary.layer === '' || $$.owner.menuVisible())))
      .id('reader-control-more-short')
      .accessibilityText('更多')
      .onClick($$.owner.guardAction((): void => {
        if ($$.owner.shortWindowActionInput() && ($$.owner.facts().geometry.temporary.layer === '' || $$.owner.menuVisible())) $$.owner.toggleMoreMenu();
      }));
  }.width(Math.max(180, $$.owner.frame().content.width)).height(READER_CONTROL_HOME_SHORT_ACTION_HEIGHT).justifyContent(FlexAlign.End);
  }.width($$.owner.frame().content.width).height(READER_CONTROL_HOME_SHORT_ACTION_HEIGHT).scrollable(ScrollDirection.Horizontal)
    .scrollBar(BarState.Off).edgeEffect(EdgeEffect.None).enableScrollInteraction($$.owner.frame().content.width < 180).clip(true);
}
