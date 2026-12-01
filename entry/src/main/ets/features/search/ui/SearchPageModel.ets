import { ReaderWindowChromeStyle } from '../../../app/ReaderWindowCoordinator';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_CONTENT_RAIL_W_TABLET } from '../../../ui/foundation/ReaderTokens';
import {
  readerInteractiveSafeLeft,
  readerInteractiveSafeRight,
  type ReaderWindowMetricsSnapshot,
} from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderFrameStyle, readerFrameStyle } from '../../../ui/layout/ReaderFrameStyle';
import { readerOverlayViewport } from '../../../ui/layout/ReaderOverlayGeometry';
import { ReaderPageGeometry, ReaderPageGeometryInput, resolveReaderPageGeometry } from '../../../ui/layout/ReaderPageGeometry';
import {
  SurfaceHorizontalFrame,
  SurfaceWidthSpec,
  resolveHorizontalFrame,
} from '../../../ui/layout/SurfaceHorizontalGeometry';
import { readerScrimmedOpaqueColor } from '../../../ui/surfaces/ReaderScrimColor';
import { resolveSheetSpec, type SheetSpecId } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import type {
  SearchEntrySourceReadObservation,
  SearchOperationFacts,
  SearchPresentation,
} from '../presentation/SearchPresentation';
import type { SearchContentType } from '../presentation/SearchViewState';
import type {
  SearchFilterEvidence,
  SearchNoticeFacts,
  SearchPageEvidence,
  SearchVerificationProjection,
} from './SearchResultDataSource';

export const SEARCH_LOCAL_SCOPE = '本地';

export function searchHasSession(presentation: SearchPresentation): boolean {
  return presentation.kind === 'loading' || presentation.kind === 'results' ||
    presentation.kind === 'empty' || presentation.kind === 'error';
}

export function searchOperationFacts(presentation: SearchPresentation): SearchOperationFacts | undefined {
  if (presentation.kind === 'loading' || presentation.kind === 'results' ||
    presentation.kind === 'empty' || presentation.kind === 'error') {
    return presentation.operation;
  }
  return undefined;
}

export function searchIsSweeping(presentation: SearchPresentation): boolean {
  return presentation.kind === 'loading' ||
    (presentation.kind === 'results' && presentation.searching);
}

export function searchHasActiveRequest(presentation: SearchPresentation): boolean {
  return searchIsSweeping(presentation) || (presentation.kind === 'results' && presentation.continuing === true);
}

export function searchIsStoppedEmpty(presentation: SearchPresentation): boolean {
  return presentation.kind === 'empty' &&
    (searchOperationFacts(presentation)?.fact === 'cancelled' || presentation.stopped === true);
}

export function searchStopped(presentation: SearchPresentation): boolean {
  return (presentation.kind === 'results' || presentation.kind === 'empty') &&
    (searchOperationFacts(presentation)?.fact === 'cancelled' || presentation.stopped === true);
}

export function searchProjectionVerificationState(presentation: SearchPresentation): SearchVerificationProjection {
  if (presentation.kind === 'empty' && presentation.stopped !== true && !searchIsStoppedEmpty(presentation)) return 'empty';
  if (presentation.kind === 'results' && presentation.stopped !== true) return 'results';
  return 'pending';
}

export function buildSearchPageProjectionEvidence(
  evidence: SearchPageEvidence,
  presentation: SearchPresentation,
  publicationRevision: number,
  viewportId: string | undefined,
  visibleCount: number,
  entrySourceRead: SearchEntrySourceReadObservation | undefined,
): SearchPageEvidence {
  const operation = searchOperationFacts(presentation);
  evidence.projection = presentation.kind;
  evidence.operation = operation?.fact;
  evidence.operationGeneration = operation?.generation;
  evidence.publicationRevision = publicationRevision;
  evidence.viewportId = searchHasSession(presentation) ? viewportId : undefined;
  evidence.searchActive = searchHasActiveRequest(presentation);
  evidence.resultCount = presentation.kind === 'results' ? presentation.results.length : 0;
  evidence.visibleCount = visibleCount;
  evidence.sourceRequiredReason = presentation.kind === 'sourceRequired' ? presentation.reason : undefined;
  if ((presentation.kind === 'initial' && entrySourceRead?.outcome === 'ready') ||
    (presentation.kind === 'sourceRequired' && entrySourceRead?.outcome === presentation.reason) ||
    (presentation.kind === 'sourceLoadError' && entrySourceRead?.outcome === 'failed')) {
    evidence.entrySourceRead = entrySourceRead;
  }
  evidence.historyCount = presentation.history?.length ?? 0;
  evidence.historyStatus = presentation.historyStatus;
  if (presentation.kind === 'results' || presentation.kind === 'empty' || presentation.kind === 'error') {
    evidence.incompleteCount = presentation.incompleteSourceCount ?? 0;
    evidence.failedCount = presentation.failedSourceCount ?? 0;
    evidence.skippedCount = presentation.skippedSourceCount ?? 0;
    evidence.stopped = presentation.kind !== 'error' && presentation.stopped === true;
    evidence.localFailed = presentation.localSearchFailed === true;
    evidence.sourceListFailed = presentation.sourceListFailed === true;
    evidence.moreSources = presentation.kind === 'results' && presentation.hasMoreSources === true;
  }
  return evidence;
}

export function buildSearchFilterAppliedEvidence(
  page: SearchPageEvidence,
  filterGeneration: number,
  workGeneration: number,
  viewportId: string,
  action: 'scope' | 'reset',
  selectedGroupName: string,
  selectedContentType: SearchContentType,
  resultCount: number,
  visibleCount: number,
): SearchFilterEvidence {
  const scope = selectedGroupName === '全部' ? 'all' :
    selectedGroupName === SEARCH_LOCAL_SCOPE ? 'local' : 'online';
  const content = selectedContentType === '全部类型' ? 'all' :
    selectedContentType === '漫画' ? 'comic' : 'novel';
  return {
    queryRevision: page.queryRevision,
    owner: page.owner,
    page: page.page,
    panelGeneration: filterGeneration,
    workGeneration,
    viewportId,
    action,
    scope,
    content,
    resultCount,
    visibleCount,
  };
}

export function searchFilteredEmptyMessage(
  presentation: SearchPresentation,
  selectedGroupName: string,
  selectedContentType: SearchContentType,
): string {
  const selection = `${selectedGroupName} · ${selectedContentType}`;
  if (presentation.kind === 'results' && presentation.searching) {
    return `当前筛选（${selection}）下暂无结果，搜索仍在继续。`;
  }
  if (presentation.kind === 'results' && presentation.stopped === true) {
    return `搜索已停止，已返回的结果中没有符合当前筛选（${selection}）的书籍。可切换范围或内容类型。`;
  }
  return `已返回的结果中没有符合当前筛选（${selection}）的书籍，可切换范围或内容类型。`;
}

export function searchProgressFraction(presentation: SearchPresentation): number {
  if (presentation.kind !== 'results') return searchIsSweeping(presentation) ? 0 : 1;
  const total = presentation.totalSourceCount;
  return total > 0 ? Math.min(1, Math.max(0, presentation.completedSourceCount / total)) : 0;
}

export function searchHasIncompleteSources(presentation: SearchPresentation): boolean {
  return (presentation.kind === 'results' || presentation.kind === 'empty' || presentation.kind === 'error') &&
    (presentation.incompleteSourceCount ?? 0) > 0;
}

export function searchIncompleteMessage(presentation: SearchPresentation): string {
  if ((presentation.kind !== 'results' && presentation.kind !== 'empty' && presentation.kind !== 'error') ||
    (presentation.incompleteSourceCount ?? 0) <= 0) return '';
  const reasons: string[] = [];
  for (const source of presentation.incompleteSources ?? []) {
    let reason = '响应有效性尚未确认';
    if (source.reason === 'unverifiedEmpty') reason = '空结果的有效性尚未确认';
    else if (source.reason === 'noProgress' || source.reason === 'noNewCandidates') reason = '后续页没有取得新的结果';
    else if (source.reason === 'urlGuard') reason = '书源搜索请求尚未执行';
    else if (source.reason === 'legacyReceipt') reason = '当前接口未提供后续页确认';
    if (!reasons.includes(reason)) reasons.push(reason);
  }
  return `${presentation.incompleteSourceCount} 个书源结果未确认` +
    (reasons.length > 0 ? `：${reasons.join('；')}` : '') + '。可重试未完成的书源，已取得结果会保留。';
}

export function searchPartialFailureMessage(presentation: SearchPresentation): string {
  if (presentation.kind !== 'results' && presentation.kind !== 'empty' && presentation.kind !== 'error') return '';
  const messages: string[] = [];
  if (presentation.localSearchFailed) messages.push(`本地检索：${presentation.localFailureMessage ?? '读取未完成，请重试'}`);
  if (presentation.sourceListFailed) messages.push(`书源列表：${presentation.sourceListFailureMessage ?? '读取未完成，请重试'}`);
  const incomplete = searchIncompleteMessage(presentation);
  if (incomplete.length > 0) messages.push(incomplete);
  if (messages.length > 0) return messages.join('；');
  const failed = (presentation.failedSourceCount ?? 0) > 0 ?
    `${presentation.failedSourceCount} 个书源请求失败，可重试或检查书源状态` : '';
  const skipped = (presentation.skippedSourceCount ?? 0) > 0 ?
    `${presentation.skippedSourceCount} 个暂不可用的书源已跳过` : '';
  return [failed, skipped].filter((message: string): boolean => message.length > 0).join('；');
}

export function searchFailureTitle(presentation: SearchPresentation): string {
  if (presentation.kind !== 'error') return '搜索失败';
  if (presentation.localSearchFailed) return '本地检索未完成';
  if (searchHasIncompleteSources(presentation)) return '搜索结果未确认';
  return presentation.sourceListFailed ? '书源列表加载失败' : '书源搜索失败';
}

export function searchFailureMessage(presentation: SearchPresentation, hasAnyNotice: boolean): string {
  if (presentation.kind !== 'error') return '';
  if (searchHasIncompleteSources(presentation)) return searchPartialFailureMessage(presentation);
  return hasAnyNotice ? '' : searchPartialFailureMessage(presentation);
}

export function searchProgressText(presentation: SearchPresentation): string {
  if (presentation.kind === 'loading') return '正在搜索本地与在线书籍…';
  if (presentation.kind === 'results') {
    if (presentation.totalSourceCount <= 0) {
      return searchIsSweeping(presentation) ?
        '正在搜索本地与在线书籍…' : searchStopped(presentation) ? '已停止搜索' : '本次搜索已结束';
    }
    const progress = `${presentation.completedSourceCount}/${presentation.totalSourceCount} 个书源`;
    return (presentation.exhaustedSourceCount === presentation.totalSourceCount ? `已处理 ${progress}` : `已取得首轮结果 · ${progress}`) +
      ((presentation.incompleteSourceCount ?? 0) > 0 ? ` · ${presentation.incompleteSourceCount} 个书源后续结果未确认` : '');
  }
  if (presentation.kind === 'empty' || presentation.kind === 'error') {
    if ((presentation.incompleteSourceCount ?? 0) > 0) {
      return `已处理首轮 ${presentation.searchedSourceCount} 个书源 · ${presentation.incompleteSourceCount} 个书源结果未确认`;
    }
    if (presentation.searchedSourceCount > 0) return `已处理 ${presentation.searchedSourceCount} 个书源`;
    return searchStopped(presentation) ? '已停止搜索' : presentation.kind === 'error' ? '本次搜索未完成' : '本次搜索已结束';
  }
  return '';
}

export function searchCaptureNoticeFacts(presentation: SearchPresentation, revision: number): SearchNoticeFacts {
  const operation = searchOperationFacts(presentation);
  const facts: SearchNoticeFacts = {
    queryRevision: revision,
    progressText: searchProgressText(presentation),
    searching: searchIsSweeping(presentation),
    operationGeneration: operation?.generation,
    partial: false,
    partialText: '',
    failed: 0,
    skipped: 0,
    canRetry: false,
  };
  if (presentation.kind === 'results' || presentation.kind === 'empty' || presentation.kind === 'error') {
    facts.partial = presentation.localSearchFailed === true || presentation.sourceListFailed === true ||
      (presentation.incompleteSourceCount ?? 0) > 0;
    facts.partialText = facts.partial ? searchPartialFailureMessage(presentation) : '';
    facts.failed = presentation.failedSourceCount ?? 0;
    facts.skipped = presentation.skippedSourceCount ?? 0;
    facts.canRetry = operation?.canRetry === true;
  }
  return facts;
}

export function searchNoticeFactsMatch(facts: SearchNoticeFacts, kind: string): boolean {
  if (kind === 'partial') return facts.partial;
  if (kind === 'failed') return facts.failed > 0;
  return facts.skipped > 0;
}

export function searchNoticeMessageText(facts: SearchNoticeFacts, kind: string): string {
  if (kind === 'partial') return facts.partialText;
  if (kind === 'failed') return `${facts.failed} 个书源本次搜索失败。`;
  return `已跳过 ${facts.skipped} 个暂不可用的书源。`;
}

export function searchNoticeRetryKindFor(facts: SearchNoticeFacts): string {
  if (facts.partial) return 'partial';
  if (facts.failed > 0) return 'failed';
  return facts.skipped > 0 ? 'skipped' : '';
}

export function searchStatusColor(
  presentation: SearchPresentation,
  appThemeScheme: string,
  facts: SearchNoticeFacts,
): string {
  if (searchHasIncompleteSources(presentation)) return readerAppColor('app.search.partialStatus', appThemeScheme);
  if (presentation.kind === 'error') return readerAppColor('app.search.failedStatus', appThemeScheme);
  if (searchIsSweeping(presentation)) return readerAppColor('TOK_GREEN', appThemeScheme);
  if (searchNoticeFactsMatch(facts, 'partial') || searchNoticeFactsMatch(facts, 'failed')) {
    return readerAppColor('app.search.partialStatus', appThemeScheme);
  }
  return readerAppColor('TOK_MUTED', appThemeScheme);
}

export function searchStatusLabel(presentation: SearchPresentation, facts: SearchNoticeFacts): string {
  if (searchStopped(presentation)) return '已停止';
  if (searchIsSweeping(presentation)) return '';
  if (searchHasIncompleteSources(presentation)) return '结果未确认';
  if (presentation.kind === 'error') return '搜索失败';
  if (presentation.kind === 'results' && presentation.hasMoreSources && presentation.failedSourceCount === 0 &&
    !presentation.localSearchFailed && !presentation.sourceListFailed) return '已取得结果';
  if (searchNoticeFactsMatch(facts, 'partial') || searchNoticeFactsMatch(facts, 'failed')) return '部分失败';
  return presentation.kind === 'results' &&
    (presentation.hasMoreSources || (presentation.incompleteSourceCount ?? 0) > 0) ? '已取得结果' : '搜索完成';
}

export function searchSourceRequiredReason(presentation: SearchPresentation): string {
  return presentation.kind === 'sourceRequired' ? presentation.reason : 'noSources';
}

export function resolveSearchFrameStyle(appThemeScheme: string): ReaderFrameStyle {
  const pageBackground = readerAppColor('TOK_PAPER', appThemeScheme);
  return readerFrameStyle({
    backgroundColor: '#00000000',
    headerBackground: pageBackground,
    headerTransparent: true,
    footerBackground: pageBackground,
  });
}

export function resolveSearchSheetWidth(id: SheetSpecId, metrics: ReaderWindowMetricsSnapshot): number {
  return Math.min(resolveSheetSpec(id).maxWidth, readerOverlayViewport(metrics).width);
}

export function resolveSearchPageGeometry(
  metrics: ReaderWindowMetricsSnapshot,
  measurementRevision: number,
  headerHeight: number,
  contentEndInset: number,
): ReaderPageGeometry {
  const input = new ReaderPageGeometryInput(metrics);
  input.viewportWidth = metrics.windowRect.width;
  input.measurementRevision = measurementRevision;
  input.headerHeight = headerHeight;
  input.contentEndInset = contentEndInset;
  input.contentMaxWidth = TOK_CONTENT_RAIL_W_TABLET;
  return resolveReaderPageGeometry(input);
}

export function resolveSearchContentFrame(
  metricsRevision: number,
  metrics: ReaderWindowMetricsSnapshot,
): SurfaceHorizontalFrame {
  if (metricsRevision < 0) return new SurfaceHorizontalFrame(0, 0, 0);
  return resolveHorizontalFrame(
    metrics.windowRect.width,
    readerInteractiveSafeLeft(metrics),
    readerInteractiveSafeRight(metrics),
    new SurfaceWidthSpec(TOK_CONTENT_RAIL_W_TABLET),
  );
}

export function resolveSearchPanelChromeStyle(
  specId: SheetSpecId,
  appThemeScheme: string,
): ReaderWindowChromeStyle {
  const spec = resolveSheetSpec(specId);
  const mask = readerAppColor(spec.hostMaskRole, appThemeScheme);
  const paper = readerScrimmedOpaqueColor(readerAppColor('app.window.background', appThemeScheme), mask);
  const ink = readerScrimmedOpaqueColor(readerAppColor('app.window.foreground', appThemeScheme), mask);
  const style = new ReaderWindowChromeStyle(paper, appThemeScheme === 'night' ? 'light' : 'dark', ink, '', true);
  style.navigationUnderlayColor = '#00000000';
  style.navigationContentColor = readerAppColor('app.window.foreground', appThemeScheme);
  return style;
}
