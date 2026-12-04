import { readerPaperActionIcon } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { isReaderFrostedInnerSurfaceActive } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { TYPE_READER_CONTROL_COLLAPSE_INTER, TYPE_READER_CONTROL_COLLAPSE_TTS, TYPE_READER_CONTROL_COLLAPSE_UI,
  TYPE_READER_CONTROL_HEADER_INTER, TYPE_READER_CONTROL_HEADER_UI, TYPE_READER_CONTROLS_RETAINED_REPLACE_HEADER_LABEL,
  TYPE_READER_CONTROLS_RETAINED_REPLACE_HEADER_LABEL_SECONDARY, type ReaderTextStyle,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import type { ReaderControlActorFrame } from './ReaderControlActorGeometry';
import {
  readerControlHeaderLayout,
  readerControlHeaderRole, readerControlHeaderTargetFrame, readerControlHeaderTitle,
  type ReaderControlHeaderLayout, type ReaderControlHeaderPaintProfile, type ReaderControlHeaderRole,
  type ReaderControlMotionFrame,
} from './ReaderControlMotionGeometry';
import type { ReaderControlLocation } from './ReaderControlSessionState';
import type { ReaderControlLayoutSnapshot } from './ReaderLayoutGeometry';

export interface ReaderControlHeaderRead {
  readonly layout: () => ReaderControlLayoutSnapshot;
  readonly frame: () => ReaderControlMotionFrame;
  readonly location: () => ReaderControlLocation;
  readonly headerPaint: () => ReaderControlHeaderPaintProfile | undefined;
  readonly scheme: () => string;
  readonly frostedInner?: () => boolean;
  readonly surfaceHeight: () => number;
  readonly directSheetVisible: () => boolean;
  readonly directSheetClosing: () => boolean;
  readonly actionInputEnabled: () => boolean;
}

export interface ReaderControlHeaderActions {
  readonly guard: (action: () => void) => () => void;
  readonly collapse: () => void;
}

/** The enclosing Panel still owns the gesture and presentation receipt.
 * Each header element reads the live facts it uses during its update. */
export class ReaderControlHeaderScene {
  private readonly facts: ReaderControlHeaderRead;
  private readonly actions: ReaderControlHeaderActions;
  private cachedModule: string = '';
  private cachedWidth: number = -1;
  private cachedPaint: ReaderControlHeaderPaintProfile | undefined = undefined;
  private cachedLayout: ReaderControlHeaderLayout | undefined = undefined;

  constructor(facts: ReaderControlHeaderRead, actions: ReaderControlHeaderActions) {
    this.facts = facts;
    this.actions = actions;
  }

  read(): ReaderControlHeaderRead { return this.facts; }
  guard(action: () => void): () => void { return this.actions.guard(action); }
  collapse(): void { this.actions.collapse(); }

  paintLayout(): ReaderControlHeaderLayout {
    const read = this.facts;
    const module = read.location().module;
    const width = read.frame().header.width;
    const paint = read.headerPaint();
    if (this.cachedLayout === undefined || this.cachedModule !== module ||
      this.cachedWidth !== width || this.cachedPaint !== paint) {
      this.cachedModule = module;
      this.cachedWidth = width;
      this.cachedPaint = paint;
      this.cachedLayout = readerControlHeaderLayout(module, 1, width, paint);
    }
    return this.cachedLayout;
  }
}

export interface ReaderControlHeaderInput {
  readonly scene: ReaderControlHeaderScene;
}

function headerPaintLayout(scene: ReaderControlHeaderScene): ReaderControlHeaderLayout {
  return scene.paintLayout();
}

function headerRole(scene: ReaderControlHeaderScene): ReaderControlHeaderRole {
  return readerControlHeaderRole(scene.read().location().module);
}

function headerTitle(scene: ReaderControlHeaderScene): string {
  const location = scene.read().location();
  return readerControlHeaderTitle(location.module, location.directoryTab);
}

function headerTitleStyle(scene: ReaderControlHeaderScene): ReaderTextStyle {
  return headerRole(scene) === 'plainInter' ? TYPE_READER_CONTROL_HEADER_INTER : TYPE_READER_CONTROL_HEADER_UI;
}

function headerActionStyle(scene: ReaderControlHeaderScene): ReaderTextStyle {
  const role = headerRole(scene);
  if (role === 'replace') return TYPE_READER_CONTROLS_RETAINED_REPLACE_HEADER_LABEL_SECONDARY;
  if (role === 'ttsMake') return TYPE_READER_CONTROL_COLLAPSE_TTS;
  return role === 'plainInter' ? TYPE_READER_CONTROL_COLLAPSE_INTER : TYPE_READER_CONTROL_COLLAPSE_UI;
}

function headerActionFrame(scene: ReaderControlHeaderScene): ReaderControlActorFrame {
  const read = scene.read();
  return readerControlHeaderTargetFrame(headerPaintLayout(scene).actionTarget, read.frame().header,
    read.layout().fullPanelWidth, read.surfaceHeight());
}

function headerActionInputEnabled(scene: ReaderControlHeaderScene): boolean {
  const read = scene.read();
  if (read.directSheetClosing()) return false;
  if (!read.actionInputEnabled() || read.location().level !== 'secondary') return false;
  const target = headerActionFrame(scene);
  if (target.width <= 0 || target.height <= 0) return false;
  return headerRole(scene) === 'replace' ? read.frame().progress === 1 : read.frame().header.opacity > 0;
}

function headerClick(scene: ReaderControlHeaderScene): () => void {
  return scene.guard((): void => { if (headerActionInputEnabled(scene)) scene.collapse(); });
}

function headerIcon(scene: ReaderControlHeaderScene): Resource {
  const read = scene.read();
  const location = read.location();
  const night = read.scheme() === 'night';
  if (location.module === 'directory') return location.directoryTab === 'bookmarks' ?
    $r(night ? 'app.media.reader_directory_marker_bookmark_theme_night' : 'app.media.reader_directory_marker_bookmark') :
    $r(night ? 'app.media.reader_directory_directory_theme_night' : 'app.media.reader_directory_directory');
  if (location.module === 'tts') return $r(night ? 'app.media.reader_tts_header_theme_night' : 'app.media.reader_tts_header');
  if (location.module === 'appearance') return $r(night ? 'app.media.reader_appearance_header_theme_night' : 'app.media.reader_appearance_header');
  if (location.module === 'settings') return $r(night ? 'app.media.reader_settings_header_theme_night' : 'app.media.reader_settings_header');
  if (location.module === 'autoPage') return $r(night ? 'app.media.rc_autopage_theme_night' : 'app.media.rc_autopage');
  return $r(night ? 'app.media.rc_search_theme_night' : 'app.media.rc_search');
}

@Builder
export function ReaderControlHeaderChrome($$: ReaderControlHeaderInput) {
  if (headerRole($$.scene) === 'replace') {
    ReaderControlReplaceHeaderChrome({ scene: $$.scene });
  } else {
    Stack({ alignContent: Alignment.TopStart }) {
      Image(headerIcon($$.scene))
        .width(headerPaintLayout($$.scene).icon.width).height(headerPaintLayout($$.scene).icon.height)
        .position({ x: headerPaintLayout($$.scene).icon.x, y: headerPaintLayout($$.scene).icon.y })
        .hitTestBehavior(HitTestMode.None);
      Text(headerTitle($$.scene)).fontFamily(headerTitleStyle($$.scene).fontFamily)
        .fontWeight(headerTitleStyle($$.scene).fontWeight, { enableVariableFontWeight: true })
        .fontSize(headerTitleStyle($$.scene).fontSizeFp).lineHeight(readerLineHeightFp(headerTitleStyle($$.scene).lineHeightFp, headerTitleStyle($$.scene).fontSizeFp))
        .fontColor(readerAppColor('TOK_READ_INK', $$.scene.read().scheme())).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .width(headerPaintLayout($$.scene).title.width).height(headerPaintLayout($$.scene).title.height)
        .position({ x: headerPaintLayout($$.scene).title.x, y: headerPaintLayout($$.scene).title.y });
      ReaderControlHeaderActionPaint({ scene: $$.scene });
    }.width($$.scene.read().frame().header.width).height(headerPaintLayout($$.scene).frame.height);
  }
}

function headerActionFill(kind: 'soft' | 'elevated', scene: ReaderControlHeaderScene): string {
  const scheme = scene.read().scheme();
  const frosted = scene.read().frostedInner?.() ?? isReaderFrostedInnerSurfaceActive();
  if (frosted) return readerFrostedInnerSurfaceColor(kind, scheme);
  if (kind === 'soft') return readerAppColor('TOK_SURFACE_FIELD', scheme);
  return readerAppColor('app.readerIsland.controlSurface', scheme);
}

@Builder
function ReaderControlHeaderActionPaint($$: ReaderControlHeaderInput) {
  if ($$.scene.read().directSheetVisible()) {
    Stack({ alignContent: Alignment.Center }) {
      Image(readerPaperActionIcon('close', $$.scene.read().scheme())).width(16).height(16);
    }.width(32).height(32).borderRadius(16)
      .backgroundColor(headerActionFill('soft', $$.scene))
      .position({ x: headerPaintLayout($$.scene).actionPaint.x + Math.max(0, (headerPaintLayout($$.scene).actionPaint.width - 32) / 2),
        y: headerPaintLayout($$.scene).actionPaint.y }).hitTestBehavior(HitTestMode.None).accessibilityLevel('no-hide-descendants');
  } else {
    Stack({ alignContent: Alignment.Center }) {
      Text('返回').fontFamily(headerActionStyle($$.scene).fontFamily).fontWeight(headerActionStyle($$.scene).fontWeight)
        .fontSize(headerActionStyle($$.scene).fontSizeFp).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(readerAppColor('app.readerIsland.controlInk', $$.scene.read().scheme()));
    }.width(headerPaintLayout($$.scene).actionPaint.width).height(headerPaintLayout($$.scene).actionPaint.height)
      .position({ x: headerPaintLayout($$.scene).actionPaint.x, y: headerPaintLayout($$.scene).actionPaint.y })
      .backgroundColor(headerActionFill('elevated', $$.scene))
      .border({ width: TOK_BORDER_W, color: readerAppColor('app.readerIsland.controlBorder', $$.scene.read().scheme()) }).borderRadius(8)
      .hitTestBehavior(HitTestMode.None).accessibilityLevel('no-hide-descendants');

  }
}

@Builder
export function ReaderControlHeaderAction($$: ReaderControlHeaderInput) {
  Button({ type: ButtonType.Normal, stateEffect: false }) {
    Stack().width('100%').height('100%').hitTestBehavior(HitTestMode.None);
  }.width(headerActionFrame($$.scene).width).height(headerActionFrame($$.scene).height).padding(0)
    .position({ x: headerActionFrame($$.scene).x, y: headerActionFrame($$.scene).y })
    .attributeModifier(new ReaderPressFeedback(Color.Transparent, $$.scene.read().scheme(), 8, 8, headerActionInputEnabled($$.scene))).zIndex(2)
    .id('reader-control-collapse')
    .enabled(headerActionInputEnabled($$.scene))
    .hitTestBehavior(headerActionInputEnabled($$.scene) ? HitTestMode.Block : HitTestMode.None)
    .accessibilityText($$.scene.read().directSheetVisible() ? `关闭${headerTitle($$.scene)}` : '返回阅读主控')
    .accessibilityLevel(headerActionInputEnabled($$.scene) ? 'auto' : 'no-hide-descendants')
    .onClick(headerClick($$.scene));
}

@Builder
function ReaderControlReplaceHeaderChrome($$: ReaderControlHeaderInput) {
  Stack({ alignContent: Alignment.TopStart }) {
    Text('替换规则管理').fontFamily(TYPE_READER_CONTROLS_RETAINED_REPLACE_HEADER_LABEL.fontFamily)
      .fontWeight(TYPE_READER_CONTROLS_RETAINED_REPLACE_HEADER_LABEL.fontWeight)
      .fontSize(TYPE_READER_CONTROLS_RETAINED_REPLACE_HEADER_LABEL.fontSizeFp)
      .lineHeight(readerLineHeightFp(TYPE_READER_CONTROLS_RETAINED_REPLACE_HEADER_LABEL.lineHeightFp, TYPE_READER_CONTROLS_RETAINED_REPLACE_HEADER_LABEL.fontSizeFp))
      .fontColor(readerAppColor('TOK_READ_INK', $$.scene.read().scheme())).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      .width(headerPaintLayout($$.scene).title.width).height(headerPaintLayout($$.scene).title.height)
      .position({ x: headerPaintLayout($$.scene).title.x, y: headerPaintLayout($$.scene).title.y })
      .opacity(headerPaintLayout($$.scene).title.opacity).hitTestBehavior(HitTestMode.None);
    Image($r($$.scene.read().scheme() === 'night' ? 'app.media.reader_control_replace_header_theme_night' : 'app.media.reader_control_replace_header'))
      .width(headerPaintLayout($$.scene).icon.width).height(headerPaintLayout($$.scene).icon.height)
      .position({ x: headerPaintLayout($$.scene).icon.x, y: headerPaintLayout($$.scene).icon.y })
      .opacity(headerPaintLayout($$.scene).icon.opacity).hitTestBehavior(HitTestMode.None);
    ReaderControlHeaderActionPaint({ scene: $$.scene });
  }.width($$.scene.read().frame().header.width).height(headerPaintLayout($$.scene).frame.height).hitTestBehavior(HitTestMode.Transparent);
}
