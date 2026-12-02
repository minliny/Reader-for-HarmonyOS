import type { ReaderWidthClass } from '../../../ui/foundation/ReaderWidthClass.ts';
import type { ReaderWindowMetricsSnapshot } from '../../../ui/foundation/ReaderWindowMetrics.ts';

export interface ReaderReadingLayoutMetrics {
  widthClass: ReaderWidthClass;
  viewportWidth: number;
  viewportHeight: number;
  contentTop: number;
  contentRight: number;
  contentBottom: number;
  contentLeft: number;
  titleLineHeightFp: number;
  titleToBodySpacingVp: number;
  titleTrackHeightVp: number;
  systemFontScale: number;
  pageChromeVisualSafeTop: number;
  pageChromeTopRegionHeight: number;
  pageChromeVisualSafeRight: number;
  pageChromeVisualSafeBottom: number;
  pageChromeVisualSafeLeft: number;
  pageChromeInteractiveSafeRight: number;
  pageChromeInteractiveSafeBottom: number;
  readonly hideNavigationBar: boolean;
  pageChromeStatusMetrics: ReaderWindowMetricsSnapshot | undefined;
  readonly pageChromeFooterHeight: number;
  readonly facingChapterWidth: number;
  readonly facingChapterGap: number;
  bodyWidth(): number;
  bodyHeight(showChapterTitle: boolean): number;
  bodyHeightAfterTitle(titleHeightVp: number): number;
}

export interface ReaderControlContentBudget {
  key: string;
  quickContentHeightVp: number;
  fullContentHeightVp: number;
  brightnessContentHeightVp?: number;
  navigationHeightVp: number;
  headerHeightVp: number;
  brightnessAutoHeightVp: number;
  brightnessAutoWidthVp: number;
}
