import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { ReaderRecoveryGroup } from '../../../ui/feedback/ReaderRecoveryGroup';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { ReaderRecoveryAction } from '../../../ui/feedback/ReaderRecoveryAction';
import { MESSAGE_BODY } from '../../../ui/foundation/ReaderMessageStyle';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { EMPTY_READING_DIRECTORY_RECOVERY, type ReadingDirectoryRecovery, type ReadingDirectoryMessageKind, type ReadingDirectoryRecoveryAction } from '../presentation/ReadingDirectoryRecovery';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';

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

  private identities(): string[] {
    const identities: string[] = [];
    if (this.recovery.originalBookmarks !== undefined) identities.push(`${this.recovery.presentationId}\u0000originalBookmark\u0000${this.recovery.originalBookmarks.generation}`);
    if (this.recovery.bookmarks.visible) identities.push(`${this.recovery.presentationId}\u0000bookmark\u0000${this.recovery.bookmarks.generation}`);
    if (this.recovery.offline.visible) identities.push(`${this.recovery.presentationId}\u0000offline\u0000${this.recovery.offline.generation}`);
    return identities;
  }
  private capturedGeneration(identity: string): number { return Number(identity.slice(identity.lastIndexOf('\u0000') + 1)); }
  private capturedPresentation(identity: string): string {
    const suffix = identity.slice(0, identity.lastIndexOf('\u0000'));
    return suffix.slice(0, suffix.lastIndexOf('\u0000'));
  }
  private isBookmarks(identity: string): boolean {
    const suffix = identity.slice(0, identity.lastIndexOf('\u0000'));
    return suffix.slice(suffix.lastIndexOf('\u0000') + 1) === 'bookmark';
  }
  private isOriginalBookmark(identity: string): boolean {
    const suffix = identity.slice(0, identity.lastIndexOf('\u0000'));
    return suffix.slice(suffix.lastIndexOf('\u0000') + 1) === 'originalBookmark';
  }
  private view(identity: string): ReaderRecoveryView {
    if (this.isOriginalBookmark(identity)) {
      const original = this.recovery.originalBookmarks;
      return { visible: original !== undefined, message: original?.message ?? '', canRetry: original?.busy === false,
        generation: original?.generation ?? 0 };
    }
    return this.isBookmarks(identity) ? this.recovery.bookmarks : this.recovery.offline;
  }
  private kind(identity: string): ReadingDirectoryMessageKind {
    if (this.isOriginalBookmark(identity)) return 'pending';
    return (this.isBookmarks(identity) ? this.recovery.bookmarksKind : this.recovery.offlineKind) ?? 'pending';
  }
  private readbackFailed(identity: string): boolean {
    if (this.isOriginalBookmark(identity)) return false;
    return (this.isBookmarks(identity) ? this.recovery.bookmarksReadbackFailed : this.recovery.offlineReadbackFailed) === true;
  }
  private busy(identity: string): boolean {
    if (this.isOriginalBookmark(identity)) return this.recovery.originalBookmarks?.busy === true;
    return (this.isBookmarks(identity) ? this.recovery.bookmarksBusy : this.recovery.offlineBusy) === true;
  }
  private recoveryAction(identity: string): ReadingDirectoryRecoveryAction | undefined {
    if (this.isOriginalBookmark(identity)) return this.recovery.originalBookmarks?.busy === true ? 'reconcile' : undefined;
    return this.isBookmarks(identity) ? this.recovery.bookmarksRecoveryAction : this.recovery.offlineRecoveryAction;
  }
  private notifyReadbackFailures(): void {
    if (!this.feedbackMounted || !this.presentationActive) return;
    const active = this.identities().filter((identity: string): boolean => this.readbackFailed(identity));
    for (const identity of this.notifiedReadbacks) if (!active.includes(identity)) this.notifiedReadbacks.delete(identity);
    for (const identity of active) {
      if (this.notifiedReadbacks.has(identity)) continue;
      if (this.transientFeedback.show(() => this.getUIContext(), { message: this.isBookmarks(identity) ?
        '书签更新已确认，列表读取失败。' : '缓存操作已确认，离线状态读取失败。', key: identity },
        (): boolean => this.feedbackMounted && this.isCurrent(identity))) this.notifiedReadbacks.add(identity);
    }
  }
  private isCurrent(identity: string): boolean {
    return this.feedbackMounted && this.presentationActive && (this.isPresentationCurrent?.() ?? true) && this.capturedPresentation(identity) === this.recovery.presentationId && this.view(identity).visible &&
      this.capturedGeneration(identity) === this.view(identity).generation;
  }
  private canContinue(identity: string): boolean {
    if (this.isOriginalBookmark(identity)) return false;
    return this.isCurrent(identity) && (this.isBookmarks(identity) ? this.recovery.canContinueBookmarks : this.recovery.canContinueOffline);
  }
  private canDiscard(identity: string): boolean {
    if (!this.isCurrent(identity)) return false;
    if (this.isOriginalBookmark(identity)) return true;
    return this.isBookmarks(identity) && this.recovery.canDiscardBookmarks === true && !this.canContinue(identity);
  }
  private secondaryActionLabelFor(identity: string): string {
    if (this.canContinue(identity) || (this.busy(identity) && this.recoveryAction(identity) === 'continue' && !this.canDiscard(identity))) {
      return '继续原操作';
    }
    if (this.canDiscard(identity)) {
      return '清除旧记录';
    }
    return '';
  }
  private reconcile(identity: string, continuing: boolean): void {
    const allowed = continuing ? (this.canContinue(identity) || this.canDiscard(identity)) : this.view(identity).canRetry;
    if (!this.isCurrent(identity) || this.busy(identity) || !allowed) return;
    const generation = this.capturedGeneration(identity), presentation = this.capturedPresentation(identity);
    if (this.isOriginalBookmark(identity)) {
      if (continuing) this.onContinueBookmarks(generation, presentation); else this.onReconcileBookmarks(generation, presentation);
    } else if (this.isBookmarks(identity)) {
      if (continuing) this.onContinueBookmarks(generation, presentation); else this.onReconcileBookmarks(generation, presentation);
    } else {
      if (continuing) this.onContinueOffline(generation, presentation); else this.onReconcileOffline(generation, presentation);
    }
  }
  private pendingIdentities(): string[] {
    return this.identities().filter((identity: string): boolean => this.kind(identity) === 'pending');
  }

  build() {
    Column({ space: 8 }) {
      if (this.pendingIdentities().length > 0) {
        if (this.grouped) { this.pendingItems(); }
        else { ReaderRecoveryGroup({ content: (): void => { this.pendingItems(); } }); }
      }
      this.resultItems();
    }.width('100%');
  }

  @Builder
  private pendingItems() {
    ForEach(this.pendingIdentities(), (identity: string, index: number) => {
      ReaderRecoveryNotice({ grouped: true, follows: index > 0, view: this.view(identity),
        tag: this.isOriginalBookmark(identity) ? '原书签记录' : this.isBookmarks(identity) ? '书签' : '离线',
        busy: this.busy(identity) && this.recoveryAction(identity) !== 'continue',
        secondaryBusy: this.busy(identity) && this.recoveryAction(identity) === 'continue',
        actionLabel: this.isOriginalBookmark(identity) ? '核对原记录' : this.isBookmarks(identity) ? '重新载入核对书签' : '核对离线结果',
        onReconcile: (): void => this.reconcile(identity, false),
        secondaryActionLabel: this.secondaryActionLabelFor(identity),
        onSecondaryAction: (): void => this.reconcile(identity, true) });
    }, (identity: string): string => identity);
  }

  @Builder
  private resultItems() {
    ForEach(this.identities().filter((identity: string): boolean => this.kind(identity) !== 'pending'), (identity: string) => {
      // Known outcomes keep their original result/readback presentation.
      if (this.kind(identity) === 'result' && this.isBookmarks(identity) && !this.dismissedResults.includes(identity)) {
        Row({ space: 8 }) {
          Text(this.view(identity).message).layoutWeight(1)
            .fontFamily(MESSAGE_BODY.fontFamily).fontSize(MESSAGE_BODY.fontSizeFp)
            .fontWeight(MESSAGE_BODY.fontWeight).lineHeight(readerLineHeightFp(MESSAGE_BODY.lineHeightFp, MESSAGE_BODY.fontSizeFp))
            .fontColor(readerAppColor('TOK_MESSAGE_MUTED', this.appThemeScheme));
          ReaderRecoveryAction({ variant: 'text', label: '知道了', onReconcile: (): void => {
            if (this.isCurrent(identity)) this.dismissedResults = this.dismissedResults.concat([identity]);
          } });
        }.width('100%');
      }
      if ((this.readbackFailed(identity) || (this.recoveryAction(identity) === 'reconcile' && this.busy(identity))) &&
        (this.view(identity).canRetry || this.busy(identity))) {
        Row() {
          ReaderRecoveryAction({ variant: 'text', label: this.isBookmarks(identity) ? '重新读取书签' : '重新读取离线状态',
            generation: this.capturedGeneration(identity), isBusy: this.busy(identity), actionEnabled: !this.busy(identity),
            onReconcile: (): void => this.reconcile(identity, false) });
        }.width('100%').justifyContent(FlexAlign.End);
      }
    }, (identity: string): string => identity);
  }
}
