import { DiscoverPage } from './DiscoverPage';
import { DiscoverScenePresentation } from '../presentation/DiscoverScenePresentation';
import type { DiscoverBook } from '../application/DiscoverContracts';
import type { ReaderRootTitleBarActionHost } from '../../../app/navigation/ReaderRootTitleBarActionPolicy';

@Component
export struct DiscoverSurface {
  @ObjectLink presentation: DiscoverScenePresentation;
  @Prop expandedLayout: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop sharedBottomNavigationHeight: number = -1;
  @Prop floatingActionsHost: ReaderRootTitleBarActionHost = 'none';
  @Prop identity: string = '';
  onBack: () => void = (): void => {};
  onSettings: () => void = (): void => {};
  onOpenBook: (book: DiscoverBook) => void = (_book: DiscoverBook): void => {};

  build() {
    DiscoverPage({
      headerTopSafeInset: this.headerTopSafeInset,
      sharedBottomNavigationHeight: this.sharedBottomNavigationHeight,
      presentation: this.presentation.snapshot,
      expandedLayout: this.expandedLayout,
      floatingActionsHost: this.floatingActionsHost,
      onBack: (): void => { if (this.presentation.operations(this.identity) !== undefined) this.onBack(); },
      onSettingsRequested: (): void => { if (this.presentation.operations(this.identity) !== undefined) this.onSettings(); },
      onRetryRead: (expected: number): void => this.presentation.operations(this.identity)?.retryRead(expected),
      onRefresh: (): void => this.presentation.operations(this.identity)?.refresh(),
      onCycleSource: (): void => this.presentation.operations(this.identity)?.cycleSource(),
      onSelectSource: (index: number): void => this.presentation.operations(this.identity)?.selectSource(index),
      onSelectKind: (index: number): void => this.presentation.operations(this.identity)?.selectKind(index),
      onPreviousPage: (): void => this.presentation.operations(this.identity)?.previousPage(),
      onNextPage: (): void => this.presentation.operations(this.identity)?.nextPage(),
      onOpenBook: (book: DiscoverBook): void => {
        if (this.presentation.operations(this.identity) !== undefined) this.onOpenBook(book);
      },
    });
  }
}
