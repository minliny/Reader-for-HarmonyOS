import type { BookSource, SourceCheckOutcome } from '../../../common/SourceContracts';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerAppColor, type ReaderAppColorRole } from '../../../ui/foundation/ReaderAppColors';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { sourceCheckRows, sourceCheckChanged, type SourceCheckRow } from '../application/SourceCheckRows';

@Component
export struct SourceCheckReportsView {
  @Prop scheme: string = 'day';
  @Prop checkStage: string = '';
  @Prop @Watch('syncRows') reports: SourceCheckOutcome[] = [];
  @Prop @Watch('syncRows') sources: BookSource[] = [];
  @Prop @Watch('syncRows') checkIds: string[] = [];
  @Prop maxHeight: number = 300;
  private readonly rows = new ReaderArrayDataSource<SourceCheckRow>();

  aboutToAppear(): void { this.syncRows(); }

  private syncRows(): void {
    this.rows.syncRows(sourceCheckRows(this.sources, this.checkIds, this.reports),
      (row: SourceCheckRow): string => row.id, sourceCheckChanged);
  }

  private stepStatusColor(status: string): ReaderAppColorRole {
    if (status === 'pass') return 'TOK_PRIMARY_DARK';
    if (status === 'fail') return 'app.action.destructive';
    return 'TOK_MUTED';
  }

  private stepStatusBg(status: string): ReaderAppColorRole {
    if (status === 'pass') return 'TOK_PRIMARY_SOFT';
    if (status === 'fail') return 'app.action.destructiveSoft';
    return 'TOK_SURFACE_FIELD';
  }

  @Builder
  private reportRow(row: SourceCheckRow) {
    if (row.kind === 'source') {
      Text(row.text).fontSize(14).lineHeight('19fp').fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_INK', this.scheme));
    } else if (row.kind === 'log') {
      Text(row.text).fontSize(11.5).lineHeight('16fp').width('100%')
        .fontColor(readerAppColor('TOK_MUTED', this.scheme))
        .textSelectable(TextSelectableMode.SELECTABLE_UNFOCUSABLE);
    } else {
      Column({ space: 4 }) {
        Text(row.text).fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Medium)
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('TOK_INK', this.scheme));
        Text(row.detail).fontSize(12).lineHeight('17fp')
          .padding({ left: 8, right: 8, top: 2, bottom: 2 }).borderRadius(6)
          .fontColor(readerAppColor(this.stepStatusColor(row.status), this.scheme))
          .backgroundColor(readerAppColor(this.stepStatusBg(row.status), this.scheme));
      }.width('100%').alignItems(HorizontalAlign.Start).padding(8).borderRadius(12)
        .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
    }
  }

  build() {
    List({ space: 8 }) {
      if (this.checkStage.length > 0) {
        ListItem() {
          ReaderPageState({ variant: 'inline', loading: true, message: this.checkStage, padded: false });
        }
      }
      LazyForEach(this.rows, (row: SourceCheckRow): void => {
        ListItem() { this.reportRow(row); }
      }, (row: SourceCheckRow): string => this.rows.renderKey(row));
    }.width('100%').constraintSize({ maxHeight: this.maxHeight })
      .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST })
      .scrollBar(BarState.Auto);
  }
}
