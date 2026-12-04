import { PullToRefresh, PullDirection } from '../vendor/pulltorefresh/PullToRefresh';
import { readerMotionStandardCurve } from '../../../ui/foundation/MotionSpec';
import { readerMotionDurationMs } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerPaperPullOffset } from '../../../common/reading/ReaderPaperPullMotion';
import type { MangaManifest } from '../../../common/MangaContracts';
import type { MangaSessionController } from '../application/MangaSessionController';
import type { MangaStripRow } from './MangaStripProjection';
import type { MangaRowRetryVisit } from './MangaReadingViewportGeometry';
import type { MangaReadingViewportHost } from './MangaReadingViewportHost';

interface MangaNativeImageCompletion {
  loadingStatus: number;
}

export interface MangaBoundaryViewportInput {
  readonly host: MangaReadingViewportHost;
}

@Builder
export function MangaBoundaryViewport($$: MangaBoundaryViewportInput) {
  PullToRefresh({
    scroller: $$.host.scroller,
    customList: $$.host.scene.slots.viewportImages,
    customLoad: $$.host.scene.slots.boundaryHint,
    pullEnabled: $$.host.scene.admission().boundaryEnabled(),
    hasPrevious: false,
    hasNext: $$.host.scene.admission().adjacentChapter(1) !== undefined || $$.host.scene.admission().finalBoundaryConfirmed(),
    resetToken: $$.host.scene.admission().pullResetToken,
    requestViewportFixed: $$.host.scene.admission().fixedViewport || $$.host.scene.admission().rollbackPainting,
    animationDuration: readerMotionDurationMs('manga.pullRefresh.reset', $$.host.scene.window.reduceMotion),
    animationCurve: readerMotionStandardCurve(),
    visualDamping: readerPaperPullOffset,
    reduceMotion: $$.host.scene.window.reduceMotion,
    onPull: (direction: PullDirection, distance: number, armed: boolean): void => $$.host.scene.admission().onBoundaryPull(direction, distance, armed),
    onActivity: (active: boolean): void => $$.host.scene.admission().onBoundaryActivity(active),
    onRefresh: (): Promise<string> => $$.host.scene.admission().turnBoundaryChapter(-1),
    onLoadMore: (): Promise<string> => $$.host.scene.admission().releaseNextBoundary(),
  }).width('100%').height('100%');
}

// A decode or error callback carries the URI, row key, controller and manifest
// captured by this native tile mount. These Builder arguments are by value.
@Builder
function MangaTileImage(
  host: MangaReadingViewportHost,
  row: MangaStripRow,
  uri: string,
  renderKey: string,
  owner: MangaSessionController | undefined,
  manifest: MangaManifest | undefined,
) {
  Image(uri)
    .width(host.rowDisplayWidth(row))
    .height(host.rowDisplayWidth(row) * row.height / row.width)
    .objectFit(ImageFit.Fill)
    .syncLoad(host.scene.admission().presentingCandidate || host.scene.admission().rollbackPainting)
    .draggable(false)
    .onComplete((event?: MangaNativeImageCompletion): void => {
      if (event?.loadingStatus === 0) host.scene.admission().traceBoundary('image-loaded');
      if (event?.loadingStatus === 1) host.scene.admission().onChapterImageComplete(row, uri, renderKey, owner, manifest);
    })
    .onError((): void => host.scene.admission().onChapterImageError(row, uri, renderKey, owner, manifest));
}

@Builder
function MangaFailedTile(host: MangaReadingViewportHost, row: MangaStripRow, visit: MangaRowRetryVisit) {
  Stack({ alignContent: Alignment.TopStart }) {
    if (host.unavailableMarkerTile(row) === row.tileIndex) {
      Image((host.scene.window.backgroundPreference === 'ink' ? $r('app.media.reader_image_unavailable_theme_night') : $r('app.media.reader_image_unavailable')))
        .width(32)
        .height(32)
        .accessibilityText('此图片不可用')
        .position({ x: Math.max(0, (host.unavailableImageWidth(row) - 32) / 2), y: host.unavailableMarkerTop(row) });
    }
  }
  .width(host.unavailableImageWidth(row))
  .height(host.unavailableImageHeight(row))
  .backgroundColor(Color.Transparent)
  .border({
    width: {
      left: 1,
      right: 1,
      top: host.wholeImageUnavailable(row) && row.sourceY > 0 ? 0 : 1,
      bottom: host.wholeImageUnavailable(row) && row.sourceY + row.height < row.sourceHeight ? 0 : 1,
    },
    color: host.scene.input().lineColor(),
  })
  .borderRadius({
    topLeft: host.wholeImageUnavailable(row) && row.sourceY > 0 ? 0 : 4,
    topRight: host.wholeImageUnavailable(row) && row.sourceY > 0 ? 0 : 4,
    bottomLeft: host.wholeImageUnavailable(row) && row.sourceY + row.height < row.sourceHeight ? 0 : 4,
    bottomRight: host.wholeImageUnavailable(row) && row.sourceY + row.height < row.sourceHeight ? 0 : 4,
  })
  .margin({ bottom: row.known ? 0 : 12 })
  .accessibilityDescription(host.retryLabel(row))
  .onAppear(visit.mount)
  .onDisAppear(visit.retire)
  .onClick(visit.retry);
}

export interface MangaImageViewportInput {
  readonly host: MangaReadingViewportHost;
}

@Builder
export function MangaImageViewport($$: MangaImageViewportInput) {
  Scroll($$.host.horizontalScroller) {
    List({ scroller: $$.host.scroller, space: 0 }) {
      LazyForEach($$.host.data, (row: MangaStripRow, index: number) => {
        ListItem() {
          if ($$.host.rowHasError(row)) {
            MangaFailedTile(
              $$.host,
              row,
              $$.host.retryRowVisit(row, $$.host.rowRenderKey(row), $$.host.scene.book.controller, $$.host.scene.book.controller?.chapter?.manifest),
            );
          } else if ($$.host.scene.book.controller?.tile(row.ordinal, row.tileIndex)?.image !== undefined) {
            MangaTileImage(
              $$.host,
              row,
              $$.host.scene.book.controller?.tile(row.ordinal, row.tileIndex)?.image?.fileUri ?? '',
              $$.host.rowRenderKey(row),
              $$.host.scene.book.controller,
              $$.host.scene.book.controller?.chapter?.manifest,
            );
          } else {
            Column() {
              LoadingProgress()
                .width(32)
                .height(32)
                .color($$.host.scene.input().mutedColor())
                .enableLoading($$.host.scene.input().readerPanelForeground() && !$$.host.scene.window.reduceMotion);
            }
            .width($$.host.rowDisplayWidth(row))
            .height($$.host.rowDisplayWidth(row) * row.height / row.width)
            .justifyContent(FlexAlign.Center);
          }
        }
        .width('100%')
        .height($$.host.rowDisplayHeight(row))
        .align(Alignment.Center)
        .onAppear((): void => $$.host.onRowAppear(index));
      }, (row: MangaStripRow): string => $$.host.rowRenderKey(row));
    }
    .height('100%')
    .width($$.host.state.viewportWidth * $$.host.state.zoom)
    .cachedCount(0)
    .scrollBar(BarState.Off)
    .edgeEffect(EdgeEffect.None)
    .enableScrollInteraction($$.host.scene.input().phonePanelBackgroundEnabled() && !$$.host.state.pinching && !$$.host.scene.admission().busy && !$$.host.scene.admission().rollbackPainting)
    .onDidScroll((): void => { $$.host.queueViewportObservation(); })
    .onScrollIndex((first: number, last: number): void => $$.host.onVisibleRange(first, last))
    .onTouch((event: TouchEvent): void => $$.host.onViewportTouch(event))
    .onScrollStop((): void => { $$.host.flushViewportObservation(); $$.host.saveVisible(); });
  }
  .height('100%')
  .width('100%')
  .scrollable(ScrollDirection.Horizontal)
  .scrollBar(BarState.Off)
  .edgeEffect(EdgeEffect.None)
  .enableScrollInteraction($$.host.scene.input().phonePanelBackgroundEnabled() && !$$.host.state.pinching && !$$.host.scene.admission().busy && !$$.host.scene.admission().rollbackPainting)
  .onAreaChange((_old: Area, area: Area): void => { $$.host.resizeViewport(Number(area.width), Number(area.height)); })
  .onDidScroll((): void => { $$.host.queueViewportObservation(); })
  .onScrollStop((): void => { $$.host.flushViewportObservation(); $$.host.saveVisible(); })
  .parallelGesture(
    GestureGroup(
      GestureMode.Exclusive,
      PinchGesture({ fingers: 2 })
        .onActionStart((event: GestureEvent): void => $$.host.beginViewportPinch(event))
        .onActionUpdate((event: GestureEvent): void => $$.host.updateViewportPinch(event))
        .onActionEnd((): void => $$.host.endViewportPinch(true))
        .onActionCancel((): void => $$.host.endViewportPinch(false)),
      SwipeGesture({ direction: SwipeDirection.Horizontal }).onAction((event: GestureEvent): void => {
        if (!$$.host.state.pinching && $$.host.viewportGestureCurrent() && $$.host.state.horizontal && $$.host.state.zoom === 1) {
          if ($$.host.state.horizontalPage + 1 === $$.host.state.horizontalPageCount && Math.abs(event.angle) > 90) {
            void $$.host.scene.admission().openChapterEnd();
          } else {
            $$.host.turnPage(Math.abs(event.angle) > 90 ? 1 : -1);
          }
        }
      }),
      TapGesture({ count: 1, distanceThreshold: 6 }).onAction((): void => {
        if (!$$.host.state.pinching && $$.host.viewportGestureCurrent() && !$$.host.scene.admission().boundaryDragging) {
          $$.host.scene.input().toggleControls();
        }
      }),
    ),
  );
}
