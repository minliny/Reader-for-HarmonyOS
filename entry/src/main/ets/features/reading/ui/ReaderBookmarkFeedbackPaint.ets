import { MESSAGE_META } from '../../../ui/foundation/ReaderMessageStyle';
import { findReaderTheme, readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import {
  readerBookmarkWellHeight,
  readerBookmarkWellOpacity,
  readerBookmarkWellTint,
} from '../presentation/ReaderBookmarkWellPaint';
import { ReaderPaperBackground } from './ReaderPaperBackground';
import { ReaderPageBookmarkRibbon } from './ReaderPageBookmarkRibbon';
import type { ReaderPageTurnController } from './ReaderPageTurnController';

import { readerLineHeightFp } from '../../../ui/foundation/ReaderTypography';
export interface ReaderBookmarkPaperWellInput {
  paperTop: number;
  offset: number;
  paperColor: string;
  day: boolean;
  theme: string;
  viewportWidth: number;
  viewportHeight: number;
  expanded: boolean;
}

@Builder
export function ReaderBookmarkPaperWell($$: ReaderBookmarkPaperWellInput) {
  Stack({ alignContent: Alignment.TopStart }) {
    if (findReaderTheme($$.theme) !== undefined && $$.viewportWidth > 0 && $$.viewportHeight > 0) {
      ReaderPaperBackground({
        theme: readerThemeDefinition($$.theme).id,
        expanded: $$.expanded,
      })
        .width($$.viewportWidth).height($$.viewportHeight);
    }
  }
    .width('100%').height(readerBookmarkWellHeight($$.paperTop, $$.offset))
    .position({ x: 0, y: 0 })
    .backgroundColor($$.paperColor)
    .clip(true)
    .id('reader-bookmark-paper-base').hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
  Stack()
    .width('100%').height(readerBookmarkWellHeight($$.paperTop, $$.offset))
    .position({ x: 0, y: 0 })
    .backgroundColor(readerBookmarkWellTint($$.day))
    .opacity(readerBookmarkWellOpacity($$.offset))
    .id('reader-bookmark-paper-well').hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
  Stack()
    .width('100%').height(Math.min(12, $$.offset))
    .position({ x: 0, y: $$.paperTop + Math.max(0, $$.offset - 12) })
    .linearGradient({ direction: GradientDirection.Bottom, colors:
      $$.day ?
        [['#002B241D', 0], ['#1F2B241D', 1]] : [['#00000000', 0], ['#6B000000', 1]] })
    .opacity(Math.min(1, $$.offset / 18))
    .id('reader-bookmark-paper-shadow').hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
}

export interface ReaderBookmarkPullFeedbackInput {
  alpha: number;
  text: string;
  ink: string;
  offset: number;
  paperTop: number;
  hintTopInset?: number;
}

@Builder
export function ReaderBookmarkPullFeedback($$: ReaderBookmarkPullFeedbackInput) {
  Column() {
    Text($$.text)
      .fontFamily(MESSAGE_META.fontFamily).fontWeight(MESSAGE_META.fontWeight)
      .fontSize(MESSAGE_META.fontSizeFp).lineHeight(readerLineHeightFp(MESSAGE_META.lineHeightFp, MESSAGE_META.fontSizeFp))
      .fontColor($$.ink)
      .textAlign(TextAlign.Center).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      .constraintSize({ maxWidth: '100%' })
      .opacity($$.alpha);
  }
  .width('100%').height($$.offset)
  .padding({ top: Math.min($$.hintTopInset ?? 0, Math.max(0, $$.offset - 20)), left: 16, right: 16 })
  .justifyContent(FlexAlign.Center).alignItems(HorizontalAlign.Center).clip(true)
  .position({ x: 0, y: $$.paperTop })
  .id('reader-bookmark-pull-feedback').hitTestBehavior(HitTestMode.None);
}

export interface ReaderBookmarkQuietFeedbackInput {
  text: string;
  ink: string;
  width: number;
  height: number;
  x: number;
  y: number;
  alpha: number;
}

@Builder
export function ReaderBookmarkQuietFeedback($$: ReaderBookmarkQuietFeedbackInput) {
  Row() {
    Text($$.text)
      .fontFamily(MESSAGE_META.fontFamily).fontWeight(MESSAGE_META.fontWeight)
      .fontSize(MESSAGE_META.fontSizeFp).lineHeight(readerLineHeightFp(MESSAGE_META.lineHeightFp, MESSAGE_META.fontSizeFp))
      .fontColor($$.ink)
      .textAlign(TextAlign.Center).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
  }
    .width($$.width).height($$.height).justifyContent(FlexAlign.Center)
    .position({ x: $$.x, y: $$.y })
    .opacity($$.alpha)
    .accessibilityLevel($$.alpha > 0 ? 'auto' : 'no-hide-descendants')
    .clip(true).zIndex(9).hitTestBehavior(HitTestMode.None);
}

export interface ReaderBookmarkCornerFeedbackInput {
  readonly paperWell: boolean;
  readonly visible: boolean;
  readonly continuous: boolean;
  readonly reducedMotion: boolean;
  readonly revision: number;
  readonly host: ReaderPageTurnController;
}

@Builder
export function ReaderBookmarkCornerFeedback($$: ReaderBookmarkCornerFeedbackInput) {
  if (!$$.paperWell && $$.visible && $$.continuous) {
    // Paged slots own their own ribbons; the continuous List uses this marker.
    ReaderPageBookmarkRibbon({
      x: $$.host.bookmarkSpineRibbonX(),
      paperTop: $$.host.bookmarkPullPaperTop(),
      stretchY: $$.host.bookmarkContinuousMarkerFrame($$.revision).stretchY,
      latchScaleY: $$.host.bookmarkRibbonLatchScale(),
      offsetY: $$.host.bookmarkContinuousMarkerFrame($$.revision).y,
      fillHeight: $$.host.bookmarkContinuousMarkerFrame($$.revision).fillHeight,
      alpha: $$.host.bookmarkContinuousMarkerFrame($$.revision).opacity,
      bookmarked: $$.host.bookmarkFeedbackFilled(),
      night: $$.host.bookmarkMarkerNight(),
    });
  }
  if ($$.paperWell && $$.visible && !$$.host.bookmarkUnavailableCurrent($$.revision)) {
    ReaderBookmarkPullFeedback({
      alpha: $$.host.bookmarkHintAlpha($$.revision),
      text: $$.host.bookmarkHintLabel(),
      ink: $$.host.bookmarkPullHintInk(),
      offset: $$.host.bookmarkPullOffset(),
      paperTop: $$.host.bookmarkPullPaperTop(),
      hintTopInset: $$.host.bookmarkPullHintTopInset(),
    });
  }
  // Reduced-motion alpha interpolation needs this node to remain mounted.
  if (!$$.paperWell && $$.visible && ($$.reducedMotion || $$.host.bookmarkUnavailableCurrent($$.revision))) {
    ReaderBookmarkQuietFeedback({
      text: $$.host.bookmarkQuietHintText($$.revision),
      ink: $$.host.bookmarkFeedbackTheme().chromeMeta,
      width: $$.host.bookmarkHintGeometry().bookmarkHintWidth,
      height: $$.host.bookmarkHintGeometry().bookmarkHintHeight,
      x: $$.host.bookmarkHintGeometry().bookmarkHintX,
      y: $$.host.bookmarkHintGeometry().bookmarkHintY,
      alpha: $$.host.bookmarkHintAlpha($$.revision),
    });
  }
}
