import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { ReaderRecoveryGroup } from '../../../ui/feedback/ReaderRecoveryGroup';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { ReaderRecoveryAction } from '../../../ui/feedback/ReaderRecoveryAction';
import { MESSAGE_BODY } from '../../../ui/foundation/ReaderMessageStyle';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import {
  EMPTY_READING_DIRECTORY_RECOVERY,
  projectDirectoryRecoverySurface,
  type DirectoryRecoveryNoticeItem,
  type DirectoryRecoveryResultItem,
  type ReadingDirectoryRecovery,
} from '../presentation/ReadingDirectoryRecovery';

import { readerLineHeightFp } from '../../../ui/foundation/ReaderTypography';
/** The two finite directory recovery families use the existing notice/action
 * surfaces. Only the temporary action actors are keyed; the Reader tree stays. */
@Component
export struct ReaderDirectoryRecoverySurface {
  private feedbackMounted: boolean = false;
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop grouped: boolean = false;
  @Prop @Watch('notifyReadbackFailures') recovery: ReadingDirectoryRecovery = EMPTY_READING_DIRECTORY_RECOVERY;
  @Prop @Watch('notifyReadbackFailures') presentationActive: boolean = true;
  isPresentationCurrent?: () => boolean;
  @State private dismissedResults: string[] = [];
  private notifiedReadbacks: Set<string> = new Set<string>();
  onReconcileBookmarks: (generation: number, presentationId: string) => void = (): void => {};
  onContinueBookmarks: (generation: number, presentationId: string) => void = (): void => {};
  onReconcileOffline: (generation: number, presentationId: string) => void = (): void => {};
  onContinueOffline: (generation: number, presentationId: string) => void = (): void => {};

  aboutToDisappear(): void { this.feedbackMounted = false; this.transientFeedback.reset(); }

  aboutToAppear(): void { this.feedbackMounted = true; this.notifyReadbackFailures(); }

  private surfaceProjection() {
    return projectDirectoryRecoverySurface(this.recovery, this.dismissedResults);
  }
  private isCurrent(presentationId: string, generation: number, visible: boolean): boolean {
    return this.feedbackMounted && this.presentationActive && (this.isPresentationCurrent?.() ?? true) &&
      presentationId === this.recovery.presentationId && visible &&
      this.currentGenerationFor(presentationId) === generation;
  }
  private currentGenerationFor(_presentationId: string): number {
    return this.recovery.bookmarks.visible ? this.recovery.bookmarks.generation :
      this.recovery.offline.visible ? this.recovery.offline.generation :
      this.recovery.originalBookmarks?.generation ?? 0;
  }
  private noticeCurrent(item: DirectoryRecoveryNoticeItem): boolean {
    if (!this.feedbackMounted || !this.presentationActive || (this.isPresentationCurrent?.() ?? true) === false ||
      item.presentationId !== this.recovery.presentationId || !item.view.visible) return false;
    if (item.kind === 'originalBookmark') return this.recovery.originalBookmarks?.generation === item.generation;
    if (item.kind === 'bookmark') return this.recovery.bookmarks.visible && this.recovery.bookmarks.generation === item.generation;
    return this.recovery.offline.visible && this.recovery.offline.generation === item.generation;
  }
  private resultCurrent(item: DirectoryRecoveryResultItem): boolean {
    if (!this.feedbackMounted || !this.presentationActive || (this.isPresentationCurrent?.() ?? true) === false ||
      item.presentationId !== this.recovery.presentationId) return false;
    if (item.kind === 'bookmark') return this.recovery.bookmarks.visible && this.recovery.bookmarks.generation === item.generation;
    return this.recovery.offline.visible && this.recovery.offline.generation === item.generation;
  }
  private notifyReadbackFailures(): void {
    if (!this.feedbackMounted || !this.presentationActive) return;
    const projection = this.surfaceProjection();
    const active = projection.readbackFailedIdentities;
    for (const identity of this.notifiedReadbacks) if (!active.includes(identity)) this.notifiedReadbacks.delete(identity);
    for (const item of projection.resultItems) {
      if (!active.includes(item.identity) || this.notifiedReadbacks.has(item.identity)) continue;
      if (this.transientFeedback.show(() => this.getUIContext(), { message: item.kind === 'bookmark' ?
        '书签更新已确认，列表读取失败。' : '缓存操作已确认，离线状态读取失败。', key: item.identity },
        (): boolean => this.feedbackMounted && this.resultCurrent(item))) this.notifiedReadbacks.add(item.identity);
    }
  }
  private reconcileNotice(item: DirectoryRecoveryNoticeItem, continuing: boolean): void {
    const allowed = continuing ? (item.canContinue || item.canDiscard) : item.canReconcile;
    const busy = continuing ? item.secondaryBusy : item.busy;
    if (!this.noticeCurrent(item) || busy || !allowed) return;
    if (item.kind === 'originalBookmark' || item.kind === 'bookmark') {
      if (continuing) this.onContinueBookmarks(item.generation, item.presentationId);
      else this.onReconcileBookmarks(item.generation, item.presentationId);
    } else {
      if (continuing) this.onContinueOffline(item.generation, item.presentationId);
      else this.onReconcileOffline(item.generation, item.presentationId);
    }
  }
  private liveResult(item: DirectoryRecoveryResultItem): DirectoryRecoveryResultItem | undefined {
    return this.surfaceProjection().resultItems.find((row: DirectoryRecoveryResultItem): boolean =>
      row.identity === item.identity && row.renderKey === item.renderKey);
  }
  private reconcileResultItem(item: DirectoryRecoveryResultItem): void {
    const current = this.liveResult(item);
    if (!this.resultCurrent(item) || !current?.showReadbackRetry || current.busy || !current.canRetryReadback) return;
    if (item.kind === 'bookmark') this.onReconcileBookmarks(item.generation, item.presentationId);
    else this.onReconcileOffline(item.generation, item.presentationId);
  }

  build() {
    Column({ space: 8 }) {
      if (this.surfaceProjection().pendingItems.length > 0) {
        if (this.grouped) { this.pendingItems(); }
        else { ReaderRecoveryGroup({ content: (): void => { this.pendingItems(); } }); }
      }
      this.resultItems();
    }.width('100%');
  }

  @Builder
  private pendingItems() {
    ForEach(this.surfaceProjection().pendingItems, (item: DirectoryRecoveryNoticeItem, index: number) => {
      ReaderRecoveryNotice({ grouped: true, follows: index > 0, view: item.view,
        tag: item.tag,
        busy: item.busy,
        secondaryBusy: item.secondaryBusy,
        actionLabel: item.actionLabel,
        onReconcile: (): void => this.reconcileNotice(item, false),
        secondaryActionLabel: item.secondaryActionLabel,
        onSecondaryAction: (): void => this.reconcileNotice(item, true) });
    }, (item: DirectoryRecoveryNoticeItem, index: number): string => `${index > 0 ? '1' : '0'}\u0000${item.renderKey}`);
  }

  @Builder
  private resultItems() {
    ForEach(this.surfaceProjection().resultItems, (item: DirectoryRecoveryResultItem) => {
      // Known outcomes keep their original result/readback presentation.
      if (this.liveResult(item)?.showDismiss === true) {
        Row({ space: 8 }) {
          Text(this.liveResult(item)?.message ?? '').layoutWeight(1)
            .fontFamily(MESSAGE_BODY.fontFamily).fontSize(MESSAGE_BODY.fontSizeFp)
            .fontWeight(MESSAGE_BODY.fontWeight).lineHeight(readerLineHeightFp(MESSAGE_BODY.lineHeightFp, MESSAGE_BODY.fontSizeFp))
            .fontColor(readerAppColor('TOK_MESSAGE_MUTED', this.appThemeScheme));
          ReaderRecoveryAction({ variant: 'text', label: '知道了', onReconcile: (): void => {
            if (this.resultCurrent(item) && this.liveResult(item)?.showDismiss === true) this.dismissedResults = this.dismissedResults.concat([item.identity]);
          } });
        }.width('100%');
      }
      if (this.liveResult(item)?.showReadbackRetry === true) {
        Row() {
          ReaderRecoveryAction({ variant: 'text', label: item.readbackRetryLabel,
            generation: item.generation, isBusy: this.liveResult(item)?.busy === true,
            actionEnabled: this.liveResult(item)?.canRetryReadback === true && this.liveResult(item)?.busy === false,
            onReconcile: (): void => this.reconcileResultItem(item) });
        }.width('100%').justifyContent(FlexAlign.End);
      }
    }, (item: DirectoryRecoveryResultItem): string => item.renderKey);
  }
}
