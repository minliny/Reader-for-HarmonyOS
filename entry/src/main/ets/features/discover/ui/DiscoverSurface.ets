import { DiscoverPage } from './DiscoverPage';
import { DiscoverScenePresentation } from '../presentation/DiscoverScenePresentation';
import type { DiscoverBook } from '../application/DiscoverContracts';

@Component
export struct DiscoverSurface {
  @ObjectLink presentation: DiscoverScenePresentation;
  @Prop expandedLayout: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop sharedBottomNavigationHeight: number = -1;
  @Prop rootTitleBarActionsActive: boolean = false;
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
      rootTitleBarActionsActive: this.rootTitleBarActionsActive,
      onBack: (): void => { if (this.presentation.operations(this.identity) !== undefined) this.onBack(); },
      onSettingsRequested: (): void => { if (this.presentation.operations(this.identity) !== undefined) this.onSettings(); },
      onRetryRead: (expected: number): void => this.presentation.operations(this.identity)?.retryRead(expected),
      onRefresh: (): void => this.presentation.operations(this.identity)?.refresh(),
      onCycleSource: (): void => this.presentation.operations(this.identity)?.cycleSource(),
      onSelectKind: (index: number): void => this.presentation.operations(this.identity)?.selectKind(index),
      onPreviousPage: (): void => this.presentation.operations(this.identity)?.previousPage(),
      onNextPage: (): void => this.presentation.operations(this.identity)?.nextPage(),
      onOpenBook: (book: DiscoverBook): void => {
        if (this.presentation.operations(this.identity) !== undefined) this.onOpenBook(book);
      },
    });
  }
}
