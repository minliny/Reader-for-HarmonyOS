import type { BookGroup } from '../application/BookshelfManagementGateway';

export type BookshelfFilterDimension = 'content' | 'source';
export type BookshelfContentFilter = 'all' | 'text' | 'manga';
export type BookshelfSourceFilter = 'all' | 'local' | 'online';

export interface BookshelfFilterOption {
  readonly value: string;
  readonly label: string;
}

export const BOOKSHELF_CONTENT_FILTER_OPTIONS: readonly BookshelfFilterOption[] = [
  { value: 'all', label: '全部' },
  { value: 'text', label: '小说' },
  { value: 'manga', label: '漫画' },
];

export const BOOKSHELF_SOURCE_FILTER_OPTIONS: readonly BookshelfFilterOption[] = [
  { value: 'all', label: '全部' },
  { value: 'local', label: '本地' },
  { value: 'online', label: '在线' },
];

export const BOOKSHELF_FILTER_STACK_FONT_SCALE: number = 1.75;
export const BOOKSHELF_FILTER_STACK_MIN_WIDTH: number = 300;
export const BOOKSHELF_FILTER_CARD_PADDING_X: number = 12;
export const BOOKSHELF_FILTER_CARD_BORDER_W: number = 1;

export type BookshelfFilterLayoutTier = 'L1' | 'L2' | 'L3';
export type BookshelfFilterLayoutMode =
  | 'stacked'
  | 'single-column'
  | 'two-column';

export interface BookshelfFilterLayout {
  readonly tier: BookshelfFilterLayoutTier;
  readonly mode: BookshelfFilterLayoutMode;
  readonly cardWidth: number;
  readonly innerW: number;
  readonly labelW: number;
  readonly labelGap: number;
  readonly chipGap: number;
  readonly resetW: number;
  readonly groupMinW: number;
  readonly groupMaxW: number;
  readonly groupW: number;
  readonly optionsW: number;
  readonly itemW: number;
  readonly groupGap: number;
  readonly sideGap: number;
  readonly resetGap: number;
  readonly rowGap: number;
  readonly capped: boolean;
}

export function normalizeBookshelfContentFilter(value: string | undefined): BookshelfContentFilter {
  if (value === 'text' || value === 'manga') return value;
  return 'all';
}

export function normalizeBookshelfSourceFilter(value: string | undefined): BookshelfSourceFilter {
  if (value === 'local' || value === 'online') return value;
  return 'all';
}

export function hasActiveBookshelfFilters(contentFilter: string, sourceFilter: string): boolean {
  return normalizeBookshelfContentFilter(contentFilter) !== 'all' ||
    normalizeBookshelfSourceFilter(sourceFilter) !== 'all';
}

export function bookshelfActiveFilterLabels(contentFilter: string, sourceFilter: string): string[] {
  const labels: string[] = [];
  const content = normalizeBookshelfContentFilter(contentFilter);
  const source = normalizeBookshelfSourceFilter(sourceFilter);
  if (content === 'text') labels.push('小说');
  else if (content === 'manga') labels.push('漫画');
  if (source === 'local') labels.push('本地');
  else if (source === 'online') labels.push('在线');
  return labels;
}

export function bookshelfActiveFilterSummary(contentFilter: string, sourceFilter: string): string {
  return bookshelfActiveFilterLabels(contentFilter, sourceFilter).join(' · ');
}

export function bookshelfFilterToggleAccessibilityLabel(
  expanded: boolean,
  contentFilter: string,
  sourceFilter: string,
): string {
  const base = expanded ? '收起筛选' : '展开筛选';
  const labels = bookshelfActiveFilterLabels(contentFilter, sourceFilter);
  return labels.length > 0 ? `${base}，当前：${labels.join('、')}` : base;
}

export function shouldStackBookshelfFilterRows(systemFontScale: number, contentWidth: number): boolean {
  const scale = Number.isFinite(systemFontScale) && systemFontScale > 0 ? systemFontScale : 1;
  if (scale >= BOOKSHELF_FILTER_STACK_FONT_SCALE) return true;
  if (Number.isFinite(contentWidth) && contentWidth > 0 && contentWidth < BOOKSHELF_FILTER_STACK_MIN_WIDTH) {
    return true;
  }
  return false;
}

export function bookshelfFilterRowLabelWidth(systemFontScale: number): number {
  const scale = Number.isFinite(systemFontScale) && systemFontScale > 0 ? Math.max(1, systemFontScale) : 1;
  return Math.ceil(28 * scale + 6);
}

export function resolveBookshelfFilterLayout(
  cardWidth: number,
  systemFontScale: number,
): BookshelfFilterLayout {
  const rawScale = Number.isFinite(systemFontScale) && systemFontScale > 0 ? systemFontScale : 1;
  const s = Math.max(1, rawScale);
  const effectiveCardWidth = Number.isFinite(cardWidth) && cardWidth > 0 ? cardWidth : 343;
  const innerW = Math.max(
    0,
    effectiveCardWidth - BOOKSHELF_FILTER_CARD_PADDING_X * 2 - BOOKSHELF_FILTER_CARD_BORDER_W * 2,
  );
  const labelW = bookshelfFilterRowLabelWidth(s);
  const labelGap = 0;
  const chipGap = 6;
  const minItemW = Math.max(58, Math.ceil(24 * s + 34));
  const maxItemW = Math.max(82, Math.ceil(24 * s + 58));
  const resetW = Math.max(40, Math.ceil(24 * s + 16));
  const groupMinW = 3 * minItemW + 2 * chipGap;
  const groupMaxW = 3 * maxItemW + 2 * chipGap;
  const minColGap = 20;
  const maxBaseColGap = 32;
  const maxWideColGap = 96;

  if (rawScale >= BOOKSHELF_FILTER_STACK_FONT_SCALE || innerW < groupMinW) {
    return {
      tier: 'L1',
      mode: 'stacked',
      cardWidth: effectiveCardWidth,
      innerW,
      labelW,
      labelGap,
      chipGap,
      resetW,
      groupMinW,
      groupMaxW,
      groupW: innerW,
      optionsW: innerW,
      itemW: 0,
      groupGap: 0,
      sideGap: 0,
      resetGap: 0,
      rowGap: 10,
      capped: false,
    };
  }

  if (innerW >= 2 * groupMinW + minColGap) {
    const excess = Math.max(0, innerW - (2 * groupMinW + minColGap));
    const rawGap = Math.round(Math.min(maxBaseColGap, Math.max(minColGap, minColGap + excess * 0.08)));
    const baseColGap = Math.min(rawGap, Math.max(minColGap, innerW - 2 * groupMinW));
    const uncappedGroupW = (innerW - baseColGap) / 2;
    const capped = uncappedGroupW > groupMaxW;
    const groupW = Math.min(groupMaxW, uncappedGroupW);
    let groupGap = baseColGap;
    if (capped) {
      const extra = Math.max(0, innerW - (2 * groupMaxW + baseColGap));
      const maxSafeGap = Math.max(baseColGap, innerW - 2 * groupMaxW);
      groupGap = Math.min(maxSafeGap, Math.round(Math.min(maxWideColGap, baseColGap + extra * 0.45)));
    }
    const optionsW = groupW;
    const itemW = (optionsW - 2 * chipGap) / 3;
    const resetGap = Math.max(0, innerW - 2 * groupW - groupGap);
    return {
      tier: 'L3',
      mode: 'two-column',
      cardWidth: effectiveCardWidth,
      innerW,
      labelW,
      labelGap,
      chipGap,
      resetW,
      groupMinW,
      groupMaxW,
      groupW,
      optionsW,
      itemW,
      groupGap,
      sideGap: 0,
      resetGap,
      rowGap: 8,
      capped,
    };
  }

  const groupW = innerW;
  const optionsW = groupW;
  const itemW = (optionsW - 2 * chipGap) / 3;
  return {
    tier: 'L2',
    mode: 'single-column',
    cardWidth: effectiveCardWidth,
    innerW,
    labelW,
    labelGap,
    chipGap,
    resetW,
    groupMinW,
    groupMaxW,
    groupW,
    optionsW,
    itemW,
    groupGap: 0,
    sideGap: 0,
    resetGap: 0,
    rowGap: 10,
    capped: false,
  };
}

export interface BookshelfFilterDisplayInput {
  readonly serverFiltered: boolean;
  readonly contentFilter: string;
  readonly sourceFilter: string;
  readonly projectedContentFilter: string;
  readonly projectedSourceFilter: string;
  readonly projectedBookCount: number;
  readonly visibleBookCount: number;
  readonly filterRefreshing: boolean;
  readonly filterFailed: boolean;
}

export interface BookshelfFilterDisplayState {
  readonly pendingServerFilter: boolean;
  readonly shouldRebuildRows: boolean;
  readonly displayedBookCount: number;
  readonly showFilteredEmpty: boolean;
  readonly listDimmed: boolean;
}

export function resolveBookshelfFilterDisplayState(
  input: BookshelfFilterDisplayInput,
): BookshelfFilterDisplayState {
  const activeContent = normalizeBookshelfContentFilter(input.contentFilter);
  const activeSource = normalizeBookshelfSourceFilter(input.sourceFilter);
  const projectedContent = normalizeBookshelfContentFilter(input.projectedContentFilter);
  const projectedSource = normalizeBookshelfSourceFilter(input.projectedSourceFilter);
  const hasActive = hasActiveBookshelfFilters(activeContent, activeSource);
  const filterMatchesProjection = activeContent === projectedContent && activeSource === projectedSource;

  if (input.serverFiltered && !filterMatchesProjection) {
    return {
      pendingServerFilter: true,
      shouldRebuildRows: false,
      displayedBookCount: input.projectedBookCount >= 0 ? input.projectedBookCount : -1,
      showFilteredEmpty: false,
      listDimmed: !input.filterFailed,
    };
  }

  const displayedBookCount = input.serverFiltered
    ? (input.filterFailed ? (input.projectedBookCount >= 0 ? input.projectedBookCount : -1) : input.projectedBookCount)
    : input.visibleBookCount;

  return {
    pendingServerFilter: false,
    shouldRebuildRows: true,
    displayedBookCount,
    showFilteredEmpty: displayedBookCount === 0 && hasActive && !input.filterRefreshing && !input.filterFailed,
    listDimmed: false,
  };
}

export type BookshelfGroupSelection = 'ignore' | 'dismiss' | 'assign';

export function bookshelfGroupSelection(
  selected: string,
  current: string,
  groups: readonly BookGroup[],
  writeBlocked: boolean,
): BookshelfGroupSelection {
  if (writeBlocked) return 'ignore';
  if (selected === current) return 'dismiss';
  if (selected.length === 0 || groups.some(group => group.groupName === selected)) return 'assign';
  return 'ignore';
}

/** Native actors can outlive a route. Sample the opening when they dispatch
 * an event and keep that opening for work completed after an animation. */
export class BookshelfInputAdmission {
  private readonly generation: () => number;
  private readonly interactive: (navigation: number) => boolean;

  constructor(generation: () => number, interactive: (navigation: number) => boolean) {
    this.generation = generation;
    this.interactive = interactive;
  }

  begin(): number | undefined {
    const navigation = this.generation();
    return this.interactive(navigation) ? navigation : undefined;
  }

  isCurrent(opening: number): boolean {
    return opening === this.generation() && this.interactive(opening);
  }
}
