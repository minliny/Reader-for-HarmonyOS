import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { MangaDirectoryRowPresentation } from '../../../common/MangaDirectoryPresentation';
import type { MangaDirectoryLayoutRow } from '../../../ui/patterns/MangaDirectoryLayout';
import { mangaDirectoryDisplay } from '../../../ui/patterns/MangaDirectoryDisplay';
import { mangaDirectoryDownloadStatusText } from '../../../ui/patterns/MangaDirectoryState';
import { MANGA_DIRECTORY_VISUAL, mangaDirectoryColor } from '../../../ui/patterns/MangaDirectoryVisual';
import { ReaderDelayedRowPress } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { READER_FONT_NOTO_SANS_SC_UI_REGULAR } from '../../../ui/foundation/ReaderFontFamilies';

@Component
export struct MangaDirectoryEntryRow {
  @State private pressed: string = '';
  private readonly press: ReaderDelayedRowPress = new ReaderDelayedRowPress((key: string): void => { this.pressed = key; });
  @Prop @Watch('clearPress') row: MangaDirectoryLayoutRow = { kind: 'row', columns: 1, startIndex: 0, entries: [], labels: [] };
  @Prop presentation: Map<number, MangaDirectoryRowPresentation> = new Map<number, MangaDirectoryRowPresentation>();
  @Prop scheme: string = 'day';
  @Prop currentChapterIndex: number = -1;
  @Prop collapsedBranches: number[] = [];
  @Prop query: string = '';
  @Prop showContext: boolean = false;
  @Prop @Watch('clearPress') interactionEnabled: boolean = true;
  @Prop chapterDownloadEnabled: boolean = false;
  @Prop branchControlsEnabled: boolean = true;
  onSelectEntry: (entry: LocalReadingTocEntry) => void = (_entry: LocalReadingTocEntry): void => {};
  onToggleBranch: (entry: LocalReadingTocEntry) => void = (_entry: LocalReadingTocEntry): void => {};
  onDownloadEntry: (entry: LocalReadingTocEntry) => void = (_entry: LocalReadingTocEntry): void => {};

  aboutToDisappear(): void { this.clearPress(); }
  private clearPress(): void { this.press.cancel(); }

  private live(index: number): LocalReadingTocEntry | undefined {
    return this.row.entries.find((entry: LocalReadingTocEntry): boolean => entry.index === index);
  }
  private title(index: number): string {
    const entry = this.live(index);
    if (entry === undefined) return '';
    const label = this.row.labels[this.row.entries.indexOf(entry)];
    if (label?.kind === 'parts') return `${label.numberText} · ${label.part}`;
    return label?.numberText || mangaDirectoryDisplay(entry).title;
  }
  private context(index: number): string { return this.live(index)?.contextTitle || this.presentation.get(index)?.contextTitle || ''; }
  private color(role: string): string { return mangaDirectoryColor(role, this.scheme); }
  private expandable(index: number): boolean {
    return this.branchControlsEnabled && this.query.trim().length === 0 && this.presentation.get(index)?.hasChildren === true;
  }
  private accessible(index: number): boolean {
    const current = this.live(index);
    return current !== undefined && (this.presentation.get(index)?.group === true ?
      this.expandable(index) : current.navigable !== false);
  }
  private downloadable(index: number): boolean {
    const entry = this.live(index);
    return this.chapterDownloadEnabled && entry !== undefined &&
      entry.navigable !== false && entry.downloadState !== 'unknown';
  }
  private metadata(index: number): string {
    const entry = this.live(index);
    if (entry === undefined) return '';
    const presentation = mangaDirectoryDisplay(entry);
    const download = mangaDirectoryDownloadStatusText(entry.downloadState, this.downloadable(index));
    return [presentation.statusText, download].filter((text: string): boolean => text.length > 0).join(' · ');
  }
  private activate(index: number, branch: boolean, download: boolean): void {
    const entry = this.live(index);
    if (entry === undefined || !this.interactionEnabled) return;
    if (branch || this.presentation.get(index)?.group === true) {
      if (this.expandable(index)) this.onToggleBranch(entry);
    } else if (download && this.downloadable(index)) this.onDownloadEntry(entry);
    else if (!download && this.accessible(index)) this.onSelectEntry(entry);
  }

  @Builder private cell(index: number) {
    Row({ space: 4 }) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Column({ space: 2 }) {
          Text(this.title(index)).fontSize(MANGA_DIRECTORY_VISUAL.namedFontSize)
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
            .fontColor(this.color(index === this.currentChapterIndex ? 'accent' : 'ink'))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          if (this.row.kind === 'row' && this.metadata(index).length > 0) {
            Text(this.metadata(index)).fontSize(MANGA_DIRECTORY_VISUAL.metaFontSize).fontColor(this.color('muted'))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }
        }.width('100%').alignItems(HorizontalAlign.Start);
      }.layoutWeight(1).constraintSize({ minHeight: 44 }).padding({ left: 8, right: 4 })
        .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 4, 0, this.accessible(index), this.pressed === String(index), false))
        .enabled(this.accessible(index))
        .onTouch((event: TouchEvent): void => {
          this.press.observe(event, String(index), this.interactionEnabled && this.accessible(index));
        })
        .accessibilityText(this.title(index) + (index === this.currentChapterIndex ? '，正在读' : ''))
        .onClick((): void => this.activate(index, false, false));
      if (this.expandable(index)) {
        Button(this.collapsedBranches.includes(index) ? '展开' : '收起')
          .height(44).onClick((): void => this.activate(index, true, false));
      }
      if (this.downloadable(index)) {
        Button(this.live(index)?.downloadState === 'completed' ? '已下载' : '下载')
          .height(44).onClick((): void => this.activate(index, false, true));
      }
    }.layoutWeight(1).backgroundColor(this.color(index === this.currentChapterIndex ? 'active' : 'soft'))
      .border({ width: MANGA_DIRECTORY_VISUAL.gridBorder, color: this.color('line') });
  }

  private blanks(): number[] {
    const columns = Math.max(0, this.row.columns - this.row.entries.length);
    const blanks: number[] = [];
    for (let index = 0; index < columns; index += 1) blanks.push(index);
    return blanks;
  }

  build() {
    Column() {
      if ((this.showContext || this.query.trim().length > 0) && this.row.entries.length > 0 && this.context(this.row.entries[0].index).length > 0) {
        Text(this.context(this.row.entries[0].index)).width('100%').fontSize(MANGA_DIRECTORY_VISUAL.metaFontSize)
          .fontColor(this.color('muted')).padding(8);
      }
      Row({ space: MANGA_DIRECTORY_VISUAL.gridGap }) {
        ForEach(this.row.entries, (entry: LocalReadingTocEntry): void => { this.cell(entry.index); },
          (entry: LocalReadingTocEntry): string => entry.index.toString());
        ForEach(this.blanks(), (_index: number): void => { Blank().layoutWeight(1); },
          (index: number): string => `blank-${index}`);
      }.width('100%').margin({ top: this.row.groupSpacing ?? 0 });
    }.width('100%');
  }
}
