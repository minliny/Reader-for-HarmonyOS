import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { OperationFacts } from '../../../app/ReaderOperationFacts';
import type { RssItem, RssSubscription } from '../application/RssGateway';
import type { RssOriginalMutationIdentity } from '../application/RssMutationRecoveryContract';
import type { RssRouteOperationProjection } from '../application/RssRouteOperationHost';
import type { RssOrchestrator, RssManagementOperationProjection } from '../application/RssOrchestrator';
import type { RssSourceTextField, RssSubscriptionEditorOrchestrator } from '../application/RssSubscriptionEditorOrchestrator';
import type { RssMode, RssEntrySnapshot, RssSourceSnapshot } from '../presentation/RssPresentationContract';
import { RssPage } from './RssPage';
import { RssEntryDetailPage } from './RssEntryDetailPage';
import { RssSourceFeedPage } from './RssSourceFeedPage';
import { RssSubscriptionEditorPage } from './RssSubscriptionEditorPage';
import { RssSubscriptionManagementPage } from './RssSubscriptionManagementPage';
import { RssJourneyPresentation, type RssRoute } from '../presentation/RssJourneyPresentation';

@Component
export struct RssJourneySurface {
  @ObjectLink presentation: RssJourneyPresentation;
  @Prop expandedLayout: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop route: RssRoute = 'rss';
  @Prop generation: number = 0;
  owner: ReaderRuntimeOwner | undefined;
  @Prop mounting: number = 0;
  @Prop identity: string = '';
  onBookshelf: () => void = (): void => {};
  onSettings: () => void = (): void => {};
  onDiscover: () => void = (): void => {};

  build() {
    if (this.route === 'rss') {
      this.rssPageSurface();
    } else if (this.route === 'rssSubscriptionManagement') {
      this.rssSubscriptionManagementSurface();
    } else if (this.route === 'rssSubscriptionEditor') {
      this.rssEditorSurface();
    } else if (this.route === 'rssSourceFeed' && this.presentation.selectedRssSubscription !== undefined) {
      this.rssSourceFeedSurface(this.presentation.selectedRssSubscription.subscriptionId);
    } else if (this.route === 'rssEntryDetail' && this.presentation.selectedRssArchive !== undefined) {
      this.rssEntryDetailSurface(this.presentation.selectedRssArchive.subscriptionId,
        this.presentation.selectedRssArchive.guid);
    } else if (this.route === 'rssEntryDetail' && this.presentation.selectedRssSubscription !== undefined &&
      this.presentation.selectedRssItem !== undefined) {
      this.rssEntryDetailSurface(this.presentation.selectedRssSubscription.subscriptionId,
        this.presentation.selectedRssItem.guid);
    }
  }

  @Builder
  private rssPageSurface() {
    RssPage({
      headerTopSafeInset: this.headerTopSafeInset,
      presentation: this.presentation.rssPresentation,
      original: this.presentation.rssFeedOriginal,
      presentationIdentity: this.identity,
      onReconcileOriginal: (expected: RssOriginalMutationIdentity): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rss'))
          this.presentation.reconcileRssFeedOriginal(expected, this.generation, this.owner, this.mounting,
            this.presentation.rssOrchestrator, this.identity);
      },
      readFacts: this.presentation.rssFeedRead,
      onRetryRead: (facts: OperationFacts<RssSubscription[]>): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rss')) this.presentation.loadRss(this.generation, facts.generation);
      },
      expandedLayout: this.expandedLayout,
      activeMode: this.presentation.rssMode,
      feedItems: this.presentation.rssFeedItems,
      onBack: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rss')) this.onBookshelf();
      },
      onRefresh: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rss')) this.presentation.refreshRss();
      },
      onManage: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rss')) this.presentation.onRssManage();
      },
      onSelectSubscription: (id: string): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rss')) this.presentation.onRssSubscriptionSelected(id);
      },
      onSelectItem: (subscriptionId: string, guid: string): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rss')) this.presentation.onRssItemSelected(subscriptionId, guid);
      },
      onModeRequested: (mode: RssMode): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rss')) this.presentation.onRssModeRequested(mode);
      },
      onSettingsRequested: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rss')) this.onSettings();
      },
      onDiscoverRequested: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rss')) this.onDiscover();
      },
    });
  }

  @Builder
  private rssEditorSurface() {
    RssSubscriptionEditorPage({
      headerTopSafeInset: this.headerTopSafeInset,
      presentationIdentity: this.identity,
      onReconcileOriginal: (expected: RssOriginalMutationIdentity): void => {
        if (this.presentation.isCurrentRssEditorPresentation(this.generation, this.owner, this.mounting,
          this.identity, this.presentation.rssEditorOrchestrator)) this.presentation.rssEditorOrchestrator?.reconcileOriginal(expected, this.identity);
      },
      onContinueOriginal: (expected: RssOriginalMutationIdentity): void => {
        if (this.presentation.isCurrentRssEditorPresentation(this.generation, this.owner, this.mounting,
          this.identity, this.presentation.rssEditorOrchestrator)) this.presentation.rssEditorOrchestrator?.continueOriginal(expected, this.identity);
      },
      snapshot: this.presentation.rssEditorSnapshot,
      onReconcile: (expectedGeneration: number): void => {
        if (this.presentation.isCurrentRssEditorPresentation(this.generation, this.owner, this.mounting,
          this.identity, this.presentation.rssEditorOrchestrator)) this.presentation.rssEditorOrchestrator?.reconcile(expectedGeneration);
      },
      onRetryRead: (expectedGeneration: number): void => {
        if (this.presentation.isCurrentRssEditorPresentation(this.generation, this.owner, this.mounting,
          this.identity, this.presentation.rssEditorOrchestrator)) this.presentation.rssEditorOrchestrator?.retryLoad(expectedGeneration);
      },
      onBack: (): void => {
        if (this.presentation.isCurrentRssEditorPresentation(this.generation, this.owner, this.mounting,
          this.identity, this.presentation.rssEditorOrchestrator)) this.presentation.returnToRssSubscriptionManagement();
      },
      onFeedUrlChanged: (value: string): void => {
        if (this.presentation.isCurrentRssEditorPresentation(this.generation, this.owner, this.mounting,
          this.identity, this.presentation.rssEditorOrchestrator)) this.presentation.rssEditorOrchestrator?.updateFeedUrl(value);
      },
      onTitleChanged: (value: string): void => {
        if (this.presentation.isCurrentRssEditorPresentation(this.generation, this.owner, this.mounting,
          this.identity, this.presentation.rssEditorOrchestrator)) this.presentation.rssEditorOrchestrator?.updateTitle(value);
      },
      onEnabledChanged: (value: boolean): void => {
        if (this.presentation.isCurrentRssEditorPresentation(this.generation, this.owner, this.mounting,
          this.identity, this.presentation.rssEditorOrchestrator)) this.presentation.rssEditorOrchestrator?.updateEnabled(value);
      },
      onEnabledCookieJarChanged: (value: boolean): void => {
        if (this.presentation.isCurrentRssEditorPresentation(this.generation, this.owner, this.mounting,
          this.identity, this.presentation.rssEditorOrchestrator)) this.presentation.rssEditorOrchestrator?.updateEnabledCookieJar(value);
      },
      onSourceFieldChanged: (field: RssSourceTextField, value: string): void => {
        if (this.presentation.isCurrentRssEditorPresentation(this.generation, this.owner, this.mounting,
          this.identity, this.presentation.rssEditorOrchestrator)) this.presentation.rssEditorOrchestrator?.updateSourceField(field, value);
      },
      onSave: (): void => {
        if (this.presentation.isCurrentRssEditorPresentation(this.generation, this.owner, this.mounting,
          this.identity, this.presentation.rssEditorOrchestrator)) this.presentation.rssEditorOrchestrator?.save();
      },
    });
  }

  @Builder
  private rssSourceFeedSurface(subscriptionId: string) {
    RssSourceFeedPage({
      headerTopSafeInset: this.headerTopSafeInset,
      subscription: this.presentation.selectedRssSubscription,
      items: this.presentation.selectedRssItems,
      presentationIdentity: this.identity,
      original: this.presentation.rssSourceOriginal,
      onReconcileOriginal: (expected: RssOriginalMutationIdentity): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSourceFeed', subscriptionId)) {
          this.presentation.rssOrchestrator?.reconcileSourceOriginal(expected,
            this.presentation.rssSourceBinding(this.generation, subscriptionId, this.owner, this.presentation.rssOrchestrator,
              this.identity, this.mounting), subscriptionId);
        }
      },
      operation: this.presentation.rssSourceOperation,
      readFacts: this.presentation.rssSourceRead,
      onReconcile: (operation: RssRouteOperationProjection<RssSourceSnapshot>): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSourceFeed', subscriptionId) &&
          operation.subscriptionId === subscriptionId) {
          this.presentation.rssOrchestrator?.reconcileSourceOperation(operation,
            this.presentation.rssSourceBinding(this.generation, subscriptionId, this.owner, this.presentation.rssOrchestrator,
              this.identity, this.mounting));
        }
      },
      onRetryRead: (facts: OperationFacts<RssSourceSnapshot>): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSourceFeed', subscriptionId)) {
          this.presentation.rssOrchestrator?.retrySourceRead(subscriptionId, facts,
            this.presentation.rssSourceBinding(this.generation, subscriptionId, this.owner, this.presentation.rssOrchestrator,
              this.identity, this.mounting));
        }
      },
      expandedLayout: this.expandedLayout,
      onBack: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSourceFeed', subscriptionId)) {
          this.presentation.returnFromRssSourceFeed();
        }
      },
      onSelectItem: (item: RssItem): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSourceFeed', subscriptionId)) {
          this.presentation.onRssSourceItemSelected(item);
        }
      },
      onRefresh: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSourceFeed', subscriptionId)) {
          this.presentation.refreshRssSourceFeed();
        }
      },
      onEditSource: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSourceFeed', subscriptionId)) {
          this.presentation.openRssManagementForSubscription(subscriptionId);
        }
      },
      onSourceOperations: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSourceFeed', subscriptionId)) {
          this.presentation.openRssManagementForSubscription(subscriptionId);
        }
      },
    });
  }

  @Builder
  private rssEntryDetailSurface(subscriptionId: string, guid: string) {
    RssEntryDetailPage({
      headerTopSafeInset: this.headerTopSafeInset,
      subscription: this.presentation.selectedRssSubscription,
      item: this.presentation.selectedRssItem,
      archivedFavorite: this.presentation.selectedRssArchive,
      presentationIdentity: this.identity,
      original: this.presentation.rssEntryOriginal,
      onReconcileOriginal: (expected: RssOriginalMutationIdentity): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssEntryDetail', subscriptionId, guid)) {
          this.presentation.rssOrchestrator?.reconcileEntryOriginal(expected,
            this.presentation.rssEntryBinding(this.generation, subscriptionId, guid, this.owner,
              this.presentation.rssOrchestrator, this.identity, this.mounting), subscriptionId, guid);
        }
      },
      onContinueOriginal: (expected: RssOriginalMutationIdentity): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssEntryDetail', subscriptionId, guid)) {
          this.presentation.rssOrchestrator?.continueEntryOriginal(expected,
            this.presentation.rssEntryBinding(this.generation, subscriptionId, guid, this.owner,
              this.presentation.rssOrchestrator, this.identity, this.mounting));
        }
      },
      operation: this.presentation.rssEntryOperation,
      readFacts: this.presentation.rssEntryRead,
      onReconcile: (operation: RssRouteOperationProjection<RssEntrySnapshot>): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssEntryDetail', subscriptionId, guid) &&
          operation.subscriptionId === subscriptionId && operation.guid === guid) {
          this.presentation.rssOrchestrator?.reconcileEntryOperation(operation,
            this.presentation.rssEntryBinding(this.generation, subscriptionId, guid, this.owner,
              this.presentation.rssOrchestrator, this.identity, this.mounting));
        }
      },
      onRetryRead: (facts: OperationFacts<RssEntrySnapshot>): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssEntryDetail', subscriptionId, guid)) {
          this.presentation.rssOrchestrator?.retryEntryRead(subscriptionId, guid, facts,
            this.presentation.rssEntryBinding(this.generation, subscriptionId, guid, this.owner,
              this.presentation.rssOrchestrator, this.identity, this.mounting));
        }
      },
      expandedLayout: this.expandedLayout,
      favoriteState: this.presentation.selectedRssFavoriteState,
      onBack: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssEntryDetail', subscriptionId, guid)) {
          this.presentation.returnFromRssEntryDetail();
        }
      },
      onViewSource: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssEntryDetail', subscriptionId, guid)) {
          this.presentation.returnToRssSourceFeed();
        }
      },
      onFavoriteRequested: (favorite: boolean): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssEntryDetail', subscriptionId, guid)) {
          this.presentation.onRssEntryFavoriteRequested(favorite);
        }
      },
      onSourceSettings: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssEntryDetail', subscriptionId, guid)) {
          this.presentation.openRssManagementForSubscription(subscriptionId);
        }
      },
      originalInputCurrent: (): boolean =>
        this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssEntryDetail', subscriptionId, guid),
    });
  }

  @Builder
  private rssSubscriptionManagementSurface() {
    RssSubscriptionManagementPage({
      headerTopSafeInset: this.headerTopSafeInset,
      items: this.presentation.rssSubscriptionManagementItems(),
      expandedLayout: this.expandedLayout,
      focusedSubscriptionId: this.presentation.rssManagementFocusSubscriptionId,
      resultMessage: this.presentation.rssOperationResultMessage,
      presentationIdentity: this.identity,
      onReconcileOriginal: (expected: RssOriginalMutationIdentity): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSubscriptionManagement')) {
          this.presentation.rssOrchestrator?.reconcileOriginal(expected, this.identity);
        }
      },
      onContinueOriginal: (expected: RssOriginalMutationIdentity): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSubscriptionManagement')) {
          this.presentation.rssOrchestrator?.continueOriginal(expected, this.identity);
        }
      },
      operation: this.presentation.rssManagementOperation,
      readFacts: this.presentation.rssManagementRead,
      onBack: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSubscriptionManagement')) {
          this.presentation.returnToRss();
        }
      },
      onAdd: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSubscriptionManagement')) {
          this.presentation.onRssSubscriptionAddRequested();
        }
      },
      onImport: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSubscriptionManagement')) {
          this.presentation.requestRssSourceImport();
        }
      },
      onExport: (): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSubscriptionManagement')) {
          this.presentation.exportRssSources();
        }
      },
      onToggle: (id: string, enabled: boolean): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSubscriptionManagement')) {
          this.presentation.rssOrchestrator?.toggleSubscription(id, enabled);
        }
      },
      onViewArticles: (id: string): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSubscriptionManagement')) {
          this.presentation.onRssManagementViewArticles(id);
        }
      },
      onEditSource: (id: string): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSubscriptionManagement')) {
          this.presentation.onRssSubscriptionEditRequested(id);
        }
      },
      onRefresh: (id: string): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSubscriptionManagement')) {
          this.presentation.rssOrchestrator?.refreshSubscription(id);
        }
      },
      onDelete: (id: string): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSubscriptionManagement')) {
          this.presentation.requestRssSubscriptionDelete(id);
        }
      },
      onReconcile: (operation: RssManagementOperationProjection): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSubscriptionManagement')) {
          this.presentation.rssOrchestrator?.reconcileManagementOperation(operation);
        }
      },
      onRetryRead: (facts: OperationFacts<RssSubscription[]>): void => {
        if (this.presentation.isCurrentRssHostPresentation(this.generation, this.owner, this.mounting,
          this.presentation.rssOrchestrator, this.identity, 'rssSubscriptionManagement')) {
          this.presentation.rssOrchestrator?.retryManagementRead(facts);
        }
      },
    });
  }

}
