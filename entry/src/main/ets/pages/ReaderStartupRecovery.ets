import { ReaderStartupContentOwner, ReaderStartupContentState } from '../app/ReaderStartupContentOwner';
import { startupStorageFailurePresentation } from '../app/ReaderStartupStorageFailure';
import { ReaderPageState } from '../ui/feedback/ReaderPageState';
import { ReaderWindowCoordinator } from '../app/ReaderWindowCoordinator';
import { readerAppColor } from '../ui/foundation/ReaderAppColors';
import { readerInteractiveSafeInsets } from '../ui/foundation/ReaderWindowMetrics';

/** Minimal host when Index itself cannot be mounted. It uses the existing
 * error typography/action family and never reads or resets user data. */
@Entry
@Component
struct ReaderStartupRecovery {
  @StorageProp('readerAppForeground') private appForeground: boolean = true;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private windowMetricsRevision: number = 0;
  @State private state: ReaderStartupContentState = { phase: 'recovery-loading', reason: 'admission-pending', loading: true, canRetry: false };
  @State private publication: number = 0;
  private owner: ReaderStartupContentOwner | undefined = undefined;
  private unsubscribe: (() => void) | undefined = undefined;

  aboutToAppear(): void {
    this.unsubscribe?.();
    const owner = ReaderStartupContentOwner.current();
    this.owner = owner;
    this.unsubscribe = owner?.subscribe((state: ReaderStartupContentState): void => {
      if (this.owner === owner) {
        this.state = state;
        this.publication += 1;
      }
    });
  }
  aboutToDisappear(): void {
    this.owner = undefined;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }
  onBackPress(): boolean {
    const owner = this.owner;
    if (this.appForeground && owner !== undefined && owner === ReaderStartupContentOwner.current()) void owner.exit();
    return true;
  }
  build() {
    Scroll() {
      Column() {
        ForEach([this.publication], (publication: number): void => {
          ReaderPageState({ title: this.title(), message: this.message(), padded: false,
            loading: this.state.loading, actionLabel: !this.state.loading && this.state.canRetry ? '重试' : '',
            actionGeneration: publication,
            onAction: this.recoveryAction(publication, false), secondaryActionLabel: !this.state.loading ? '退出应用' : '',
            onSecondaryAction: this.recoveryAction(publication, true) });
        }, (publication: number): string => publication.toString());
      }.width('100%').constraintSize({ minHeight: this.availableHeight() })
        .justifyContent(FlexAlign.Center).padding(this.recoveryPadding());
    }.width('100%').height('100%').scrollBar(BarState.Off)
      .hitTestBehavior(this.appForeground ? HitTestMode.Default : HitTestMode.None)
      .accessibilityLevel(this.appForeground ? 'auto' : 'no-hide-descendants')
      .backgroundColor(readerAppColor('app.window.background', this.scheme));
  }

  private recoveryAction(publication: number, exit: boolean): () => void {
    const owner = this.owner;
    return (): void => {
      if (!this.appForeground || this.state.loading || (!exit && !this.state.canRetry) ||
        publication !== this.publication || owner === undefined || owner !== this.owner ||
        owner !== ReaderStartupContentOwner.current()) return;
      if (exit) void owner.exit();
      else owner.retry();
    };
  }

  private recoveryPadding(): Padding {
    this.windowMetricsRevision;
    const insets = readerInteractiveSafeInsets(ReaderWindowCoordinator.metrics());
    return {
      left: 24 + insets.left,
      right: 24 + insets.right,
      top: 24 + insets.top,
      bottom: 24 + insets.bottom,
    };
  }

  private availableHeight(): number {
    this.windowMetricsRevision;
    const metrics = ReaderWindowCoordinator.metrics();
    return Math.max(0, metrics.windowRect.height - metrics.systemInsets.top - metrics.systemInsets.bottom);
  }

  private title(): string {
    const storageFailure = startupStorageFailurePresentation(this.state.reason);
    if (storageFailure !== undefined) return storageFailure.title;
    return this.state.reason === 'admission-pending' ? '启动尚未完成' : '应用启动失败';
  }
  private message(): string {
    const storageFailure = startupStorageFailurePresentation(this.state.reason);
    if (storageFailure !== undefined) return storageFailure.message;
    if (this.state.reason === 'admission-pending') return '初始化或数据恢复仍在等待。可以稍后重试，或退出应用。';
    if (this.state.reason === 'exit-failed') return '退出未完成，请重试或使用系统返回操作。';
    return '无法完成应用初始化。请重试；现有数据会保留。';
  }
}
