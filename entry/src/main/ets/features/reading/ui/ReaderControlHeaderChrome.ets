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
import type { ReaderControlMotionFrame } from './ReaderControlLayout';
import type { ReaderControlLocation, ReaderControlModule } from '../presentation/ReaderControlState';

export const READER_CONTROL_HEADER_TOUCH_SIZE = 44;

interface ReaderControlHeaderRead {
  readonly frame: () => ReaderControlMotionFrame;
  readonly location: () => ReaderControlLocation;
  readonly scheme: () => string;
  readonly frostedInner?: () => boolean;
  readonly titleAccessible: () => boolean;
  readonly showActionTarget: () => boolean;
  readonly directSheetVisible: () => boolean;
  readonly directSheetClosing: () => boolean;
  readonly actionInputEnabled: () => boolean;
}

interface ReaderControlHeaderActions {
  readonly guard: (action: () => void) => () => void;
  readonly collapse: () => void;
}

/** The enclosing Panel owns the gesture and presentation receipt. */
export class ReaderControlHeaderScene {
  readonly read: ReaderControlHeaderRead;
  private readonly actions: ReaderControlHeaderActions;

  constructor(read: ReaderControlHeaderRead, actions: ReaderControlHeaderActions) {
    this.read = read;
    this.actions = actions;
  }

  actionEnabled(): boolean {
    const read = this.read;
    const location = read.location();
    if (read.directSheetClosing() || !read.showActionTarget() ||
      !read.actionInputEnabled() || location.level !== 'secondary') return false;
    const frame = read.frame();
    return frame.header.width > 0 && frame.header.height > 0 &&
      (location.module === 'replace' ? frame.progress === 1 : frame.header.opacity > 0);
  }

  collapseAction(): () => void {
    return this.actions.guard((): void => {
      if (this.actionEnabled()) this.actions.collapse();
    });
  }
}

interface ReaderControlHeaderInput {
  readonly scene: ReaderControlHeaderScene;
}

function headerTitle(location: ReaderControlLocation): string {
  switch (location.module) {
    case 'directory': return location.directoryTab === 'bookmarks' ? '书签' : '目录';
    case 'tts': return '朗读';
    case 'appearance': return '界面';
    case 'settings': return '设置';
    case 'search': return '内容搜索';
    case 'autoPage': return '自动翻页';
    case 'replace': return '替换规则管理';
    default: return '';
  }
}

function headerUsesInter(module: ReaderControlModule): boolean {
  return module === 'search' || module === 'autoPage';
}

function headerTitleStyle(module: ReaderControlModule): ReaderTextStyle {
  if (module === 'replace') return TYPE_READER_CONTROLS_RETAINED_REPLACE_HEADER_LABEL;
  return headerUsesInter(module) ? TYPE_READER_CONTROL_HEADER_INTER : TYPE_READER_CONTROL_HEADER_UI;
}

function headerActionStyle(module: ReaderControlModule): ReaderTextStyle {
  if (module === 'replace') return TYPE_READER_CONTROLS_RETAINED_REPLACE_HEADER_LABEL_SECONDARY;
  if (module === 'tts') return TYPE_READER_CONTROL_COLLAPSE_TTS;
  return headerUsesInter(module) ? TYPE_READER_CONTROL_COLLAPSE_INTER : TYPE_READER_CONTROL_COLLAPSE_UI;
}

function headerIcon(scene: ReaderControlHeaderScene): Resource {
  const location = scene.read.location();
  const night = scene.read.scheme() === 'night';
  if (location.module === 'directory') return location.directoryTab === 'bookmarks' ?
    $r(night ? 'app.media.reader_directory_marker_bookmark_theme_night' : 'app.media.reader_directory_marker_bookmark') :
    $r(night ? 'app.media.reader_directory_directory_theme_night' : 'app.media.reader_directory_directory');
  if (location.module === 'tts') return $r(night ? 'app.media.reader_tts_header_theme_night' : 'app.media.reader_tts_header');
  if (location.module === 'appearance') return $r(night ? 'app.media.reader_appearance_header_theme_night' : 'app.media.reader_appearance_header');
  if (location.module === 'settings') return $r(night ? 'app.media.reader_settings_header_theme_night' : 'app.media.reader_settings_header');
  if (location.module === 'autoPage') return $r(night ? 'app.media.rc_autopage_theme_night' : 'app.media.rc_autopage');
  if (location.module === 'replace') return $r(night ? 'app.media.reader_control_replace_header_theme_night' : 'app.media.reader_control_replace_header');
  return $r(night ? 'app.media.rc_search_theme_night' : 'app.media.rc_search');
}

@Builder
export function ReaderControlHeaderChrome($$: ReaderControlHeaderInput) {
  Row() {
    Image(headerIcon($$.scene)).width(16).height(16).margin({ right: 8 })
      .hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
    Text(headerTitle($$.scene.read.location()))
      .fontFamily(headerTitleStyle($$.scene.read.location().module).fontFamily)
      .fontWeight(headerTitleStyle($$.scene.read.location().module).fontWeight,
        { enableVariableFontWeight: $$.scene.read.location().module !== 'replace' })
      .fontSize(headerTitleStyle($$.scene.read.location().module).fontSizeFp)
      .lineHeight(readerLineHeightFp(headerTitleStyle($$.scene.read.location().module).lineHeightFp,
        headerTitleStyle($$.scene.read.location().module).fontSizeFp))
      .fontColor(readerAppColor('TOK_READ_INK', $$.scene.read.scheme()))
      .layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      .hitTestBehavior(HitTestMode.None)
      .accessibilityLevel($$.scene.read.titleAccessible() ? 'auto' : 'no-hide-descendants');
    Blank().width(8);
    ReaderControlHeaderAction({ scene: $$.scene });
  }.width('100%').height('100%').alignItems(VerticalAlign.Center).hitTestBehavior(HitTestMode.Transparent);
}

function headerActionFill(kind: 'soft' | 'elevated', scene: ReaderControlHeaderScene): string {
  const scheme = scene.read.scheme();
  const frosted = scene.read.frostedInner?.() ?? isReaderFrostedInnerSurfaceActive();
  if (frosted) return readerFrostedInnerSurfaceColor(kind, scheme);
  if (kind === 'soft') return readerAppColor('TOK_SURFACE_FIELD', scheme);
  return readerAppColor('app.readerIsland.controlSurface', scheme);
}

@Builder
function ReaderControlHeaderAction($$: ReaderControlHeaderInput) {
  if ($$.scene.read.showActionTarget()) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      ReaderControlHeaderActionPaint({ scene: $$.scene });
    }.constraintSize({ minWidth: READER_CONTROL_HEADER_TOUCH_SIZE, minHeight: READER_CONTROL_HEADER_TOUCH_SIZE })
      .padding(0)
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, $$.scene.read.scheme(), 8, 8, $$.scene.actionEnabled()))
      .id('reader-control-collapse').enabled($$.scene.actionEnabled())
      .hitTestBehavior($$.scene.actionEnabled() ? HitTestMode.Block : HitTestMode.None)
      .accessibilityText($$.scene.read.directSheetVisible() ? '关闭' + headerTitle($$.scene.read.location()) : '返回阅读主控')
      .accessibilityLevel($$.scene.actionEnabled() ? 'auto' : 'no-hide-descendants')
      .onClick($$.scene.collapseAction());
  } else {
    ReaderControlHeaderActionPaint({ scene: $$.scene });
  }
}

@Builder
function ReaderControlHeaderActionPaint($$: ReaderControlHeaderInput) {
  if ($$.scene.read.directSheetVisible()) {
    Stack({ alignContent: Alignment.Center }) {
      Image(readerPaperActionIcon('close', $$.scene.read.scheme())).width(16).height(16);
    }.width(32).height(32).borderRadius(16)
      .backgroundColor(headerActionFill('soft', $$.scene))
      .hitTestBehavior(HitTestMode.None).accessibilityLevel('no-hide-descendants');
  } else {
    Text('返回').fontFamily(headerActionStyle($$.scene.read.location().module).fontFamily)
      .fontWeight(headerActionStyle($$.scene.read.location().module).fontWeight)
      .fontSize(headerActionStyle($$.scene.read.location().module).fontSizeFp)
      .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).textAlign(TextAlign.Center)
      .fontColor(readerAppColor('app.readerIsland.controlInk', $$.scene.read.scheme()))
      .constraintSize({ minWidth: $$.scene.read.location().module === 'tts' ? 54 : 40, minHeight: 26 })
      .padding({ left: 10, right: 10 })
      .backgroundColor(headerActionFill('elevated', $$.scene)).borderRadius(8)
      .border({ width: TOK_BORDER_W, color: readerAppColor('app.readerIsland.controlBorder', $$.scene.read.scheme()) })
      .hitTestBehavior(HitTestMode.None).accessibilityLevel('no-hide-descendants');
  }
}
