import type { LocalReadingTocEntry } from '../../common/reading/LocalReadingFlowTypes';
import type { MangaDirectoryRowPresentation } from '../../common/MangaDirectoryPresentation';
import type { MangaDirectoryLayoutRow } from './MangaDirectoryLayout';
import { mangaDirectoryDisplay } from './MangaDirectoryDisplay';
import { mangaDirectoryDownloadStatusText } from './MangaDirectoryState';
import { MANGA_DIRECTORY_VISUAL, mangaDirectoryColor } from './MangaDirectoryVisual';
import { ReaderDelayedRowPress, readerPressAnimation, readerPressOpacity, readerPressScale } from '../foundation/ReaderPressMotion';
import { readerMotionAnimateParam } from '../foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../foundation/ReaderPressFeedback';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { readerUiSymbol } from '../foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../foundation/ReaderSymbolIcon';
import { READER_FONT_NOTO_SANS_SC_UI_MEDIUM, READER_FONT_NOTO_SANS_SC_UI_REGULAR } from '../foundation/ReaderFontFamilies';

@Component
export struct MangaDirectoryEntryRow {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressed: string = '';
  private readonly press: ReaderDelayedRowPress = new ReaderDelayedRowPress((key: string): void => { this.pressed = key; });
  @Prop @Watch('clearPress') row: MangaDirectoryLayoutRow = { kind: 'row', columns: 1, startIndex: 0, entries: [], labels: [] };
  @Prop presentation: Map<number, MangaDirectoryRowPresentation> = new Map<number, MangaDirectoryRowPresentation>();
  @Prop scheme: string = 'day';
  @Prop currentChapterIndex: number = -1;
  @Prop collapsedBranches: number[] = [];
  @Prop @Watch('clearPress') query: string = '';
  @Prop showContext: boolean = false;
  @Prop @Watch('clearPress') interactionEnabled: boolean = true;
  @Prop @Watch('clearPress') chapterDownloadEnabled: boolean = false;
  @Prop @Watch('clearPress') branchControlsEnabled: boolean = true;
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

  private isGroup(index: number): boolean {
    return this.presentation.get(index)?.group === true;
  }

  private buttonScheme(): string { return this.scheme === 'night' || this.scheme === 'theme-dark' ? 'night' : 'day'; }

  @Builder private cell(index: number) {
    Stack({ alignContent: Alignment.TopEnd }) {
      Row({ space: 4 }) {
        if (this.row.kind === 'row' && !this.isGroup(index) && index === this.currentChapterIndex) {
          Row().width(3).height(34).borderRadius(1.5)
            .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.buttonScheme()))
            .accessibilityLevel('no');
        }
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Column({ space: 2 }) {
            Row({ space: 6 }) {
              Text(this.title(index)).fontSize(MANGA_DIRECTORY_VISUAL.namedFontSize)
                .lineHeight(`${MANGA_DIRECTORY_VISUAL.namedLineHeight}fp`)
                .fontFamily(index === this.currentChapterIndex || this.isGroup(index) ?
                  READER_FONT_NOTO_SANS_SC_UI_MEDIUM : READER_FONT_NOTO_SANS_SC_UI_REGULAR)
                .fontWeight(this.isGroup(index) ? FontWeight.Bold :
                  index === this.currentChapterIndex ? FontWeight.Medium : FontWeight.Normal)
                .fontColor(this.color(index === this.currentChapterIndex ? 'green' : 'ink'))
                .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
              if (this.row.kind === 'row' && !this.isGroup(index) && index === this.currentChapterIndex) {
                Text('在读').fontSize(11).lineHeight('14fp').fontWeight(FontWeight.Medium)
                  .fontColor(readerAppColor('TOK_ON_PRIMARY', this.buttonScheme()))
                  .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.buttonScheme()))
                  .padding({ left: 6, right: 6, top: 2, bottom: 2 }).borderRadius(6);
              }
            }.alignItems(VerticalAlign.Center);
            if (this.row.kind === 'row' && this.metadata(index).length > 0) {
              Text(this.metadata(index)).fontSize(MANGA_DIRECTORY_VISUAL.metaFontSize)
                .lineHeight('16fp').fontColor(this.color('muted'))
                .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
            }
          }.width('100%').alignItems(this.row.kind !== 'row' ? HorizontalAlign.Center : HorizontalAlign.Start);
        }.layoutWeight(1)
          .constraintSize({ minHeight: this.row.kind !== 'row' ? MANGA_DIRECTORY_VISUAL.gridHeight : 44 })
          .padding({
            left: this.row.kind !== 'row' ? MANGA_DIRECTORY_VISUAL.gridPaddingX :
              this.isGroup(index) ? MANGA_DIRECTORY_VISUAL.groupPaddingX : MANGA_DIRECTORY_VISUAL.namedPaddingX,
            right: this.row.kind !== 'row' ? MANGA_DIRECTORY_VISUAL.gridPaddingX : 4,
          })
          .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.buttonScheme(),
            this.row.kind !== 'row' ? MANGA_DIRECTORY_VISUAL.gridRadius : 4, 0,
            this.accessible(index), this.pressed === String(index), false))
          .enabled(this.accessible(index))
          .onTouch((event: TouchEvent): void => {
            this.press.observe(event, String(index), this.interactionEnabled && this.accessible(index));
          })
          .accessibilityText(this.title(index) + (index === this.currentChapterIndex ? '，正在读' : ''))
          .onClick((): void => this.activate(index, false, false));

        if (this.expandable(index)) {
          Button({ type: ButtonType.Circle, stateEffect: false }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('chevronRight'), iconSize: 15, iconColor: this.color('muted'),
            })
              .rotate({ angle: this.collapsedBranches.includes(index) ? 0 : 90 })
              .animation(this.reduceMotion ? null : readerMotionAnimateParam('manga.directory.fold', false))
              .hitTestBehavior(HitTestMode.None);
          }
            .scale(readerPressScale(this.pressed === `branch-${index}`, this.reduceMotion))
            .opacity(readerPressOpacity(this.pressed === `branch-${index}`, this.reduceMotion))
            .animation(readerPressAnimation(this.reduceMotion))
            .width(32).height(32).padding(0).borderRadius(16)
            .responseRegion({ x: -6, y: -6, width: 44, height: 44 })
            .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.buttonScheme(), 16, 16,
              this.interactionEnabled, this.pressed === `branch-${index}`, false))
            .onTouch((event: TouchEvent): void => {
              this.press.observe(event, `branch-${index}`, this.interactionEnabled && this.expandable(index));
            })
            .accessibilityText(this.collapsedBranches.includes(index) ? '展开' : '收起')
            .onClick((): void => this.activate(index, true, false));
        }
        if (this.downloadable(index)) {
          Button({ type: ButtonType.Circle, stateEffect: false }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol(this.live(index)?.downloadState === 'completed' ? 'check' : 'download'),
              iconSize: 14,
              iconColor: this.color(this.live(index)?.downloadState === 'completed' ? 'green' : 'muted'),
            });
          }
            .scale(readerPressScale(this.pressed === `download-${index}`, this.reduceMotion))
            .opacity(readerPressOpacity(this.pressed === `download-${index}`, this.reduceMotion))
            .animation(readerPressAnimation(this.reduceMotion))
            .width(32).height(32).padding(0).borderRadius(16)
            .responseRegion({ x: -6, y: -6, width: 44, height: 44 })
            .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.buttonScheme(), 16, 16,
              this.interactionEnabled, this.pressed === `download-${index}`, false))
            .onTouch((event: TouchEvent): void => {
              this.press.observe(event, `download-${index}`, this.interactionEnabled && this.downloadable(index));
            })
            .accessibilityText(this.live(index)?.downloadState === 'completed' ? '已下载' : '下载')
            .onClick((): void => this.activate(index, false, true));
        }
      }.width('100%')
        .constraintSize({ minHeight: this.row.kind !== 'row' ? MANGA_DIRECTORY_VISUAL.gridHeight :
          this.isGroup(index) ? MANGA_DIRECTORY_VISUAL.groupMinHeight : MANGA_DIRECTORY_VISUAL.namedMinHeight })
        .padding({ right: this.row.kind !== 'row' ? 0 : 8 });

      if (this.row.kind !== 'row' && index === this.currentChapterIndex) {
        Row().width(8).height(8).borderRadius(4)
          .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.buttonScheme()))
          .margin({ top: 5, right: 5 })
          .hitTestBehavior(HitTestMode.None)
          .accessibilityLevel('no');
      }
    }.layoutWeight(1)
      .opacity(this.accessible(index) ? 1 : MANGA_DIRECTORY_VISUAL.disabledOpacity)
      .backgroundColor(this.row.kind !== 'row' ? this.color(index === this.currentChapterIndex ? 'active' : 'soft') :
        index === this.currentChapterIndex ? this.color('active') :
        this.isGroup(index) ? this.color('soft') : Color.Transparent)
      .borderRadius(this.row.kind !== 'row' ? MANGA_DIRECTORY_VISUAL.gridRadius :
        this.isGroup(index) ? 10 : 0)
      .border(this.row.kind !== 'row' ? {
        width: MANGA_DIRECTORY_VISUAL.gridBorder,
        color: this.color(index === this.currentChapterIndex ? 'green' : 'line'),
      } : (!this.isGroup(index) ? {
        width: { bottom: MANGA_DIRECTORY_VISUAL.gridBorder },
        color: this.color('line'),
      } : undefined));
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
