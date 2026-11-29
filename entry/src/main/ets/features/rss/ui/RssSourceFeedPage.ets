import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { RssOriginalRecoverySurface } from './RssOriginalRecoverySurface';
import { rssOriginalMatchesScope } from '../application/RssMutationRecoveryContract';
import type { RssOriginalMutationIdentity, RssOriginalMutationProjection } from '../application/RssMutationRecoveryContract';
import { ReaderLabeledIconAction } from '../../../ui/controls/ReaderLabeledIconAction';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import { projectOperationFacts, type OperationFacts } from '../../../app/ReaderOperationFacts';
import type { RssSourceSnapshot } from '../presentation/RssPresentationContract';
import type { RssRouteOperationProjection } from '../application/RssRouteOperationHost';
import { TYPE_APP_SMALL_ACTION, TYPE_RSS_ENTRY_DESCRIPTION, TYPE_RSS_ENTRY_TITLE, TYPE_RSS_LINK_ACTION, TYPE_RSS_META, TYPE_RSS_SECTION_HEADING, TYPE_RSS_SOURCE_TITLE,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import {
  type RssItem,
  type RssSubscription,
} from '../application/RssGateway';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import {
  TOK_BORDER_W,
  TOK_SPACE_CONTROL_INLINE,
  TOK_SPACE_SM,
  TOK_SPACE_XS,
} from '../../../ui/foundation/ReaderTokens';


/**
 * True RSS child route: one subscription's Core-owned cached feed. It has a
 * back bar and no main-tab shell.
 */
@Component
export struct RssSourceFeedPage {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';

  @Prop subscription: RssSubscription;
  @Prop items: RssItem[];
  @Prop expandedLayout: boolean;
  @Prop headerTopSafeInset: number = 0;
  @Prop operation: RssRouteOperationProjection<RssSourceSnapshot> | undefined = undefined;
  @Prop readFacts: OperationFacts<RssSourceSnapshot> = projectOperationFacts<RssSourceSnapshot>({ phase: 'idle' });
  @Prop presentationIdentity: string = '';
  @Prop original: RssOriginalMutationProjection | undefined = undefined;
  onReconcileOriginal: (expected: RssOriginalMutationIdentity) => void = (_expected: RssOriginalMutationIdentity): void => {};
  onContinueOriginal: (expected: RssOriginalMutationIdentity) => void = (_expected: RssOriginalMutationIdentity): void => {};
  onReconcile: (operation: RssRouteOperationProjection<RssSourceSnapshot>) => void = (_operation: RssRouteOperationProjection<RssSourceSnapshot>): void => {};
  onRetryRead: (facts: OperationFacts<RssSourceSnapshot>) => void = (_facts: OperationFacts<RssSourceSnapshot>): void => {};
  onBack: () => void = (): void => {};
  onSelectItem: (item: RssItem) => void = (_item: RssItem): void => {};
  onRefresh: () => void = (): void => {};
  onEditSource: () => void = (): void => {};
  onSourceOperations: () => void = (): void => {};

  aboutToAppear(): void {
    registerReaderFonts(this.getUIContext().getFont());
  }

  build() {
    ReaderStandardPage({
      floatingHeader: true,
      headerTopSafeInset: this.headerTopSafeInset,
      variant: 'rssFeed',
      scrollOwner: 'native-list',
      header: (): void => { this.pageHeader(); },
      nativeListItems: (): void => { this.entryList(); },
      boundedOverlayVisible: this.hasPendingRecovery(),
      boundedOverlayContent: (): void => { this.pendingRecovery(); },
    });
  }

  @Builder
  private pageHeader() {
    PageBackBar({ floating: true, centered: true, elevation: 'floating', title: '全部条目', onBack: (): void => this.onBack() });
  }

  @Builder
  private pageContent() {
    this.operationFeedback();
    this.sourceCard();
    this.sourceActions();
    this.entrySectionHeader();
  }


  @Builder
  private operationFeedback() {
    if (this.feedbackView().visible && this.operation?.projection.receipt.confirmation !== 'unknown') {
      ForEach([this.feedbackView().generation], (generation: number): void => {
        ReaderPageState({ message: this.feedbackView().message, padded: false,
          loading: this.readFacts.fact === 'loading' || this.readFacts.fact === 'refreshing',
          actionLabel: this.feedbackView().canRetry ? '重新读取' : '', onAction: (): void => this.retryFeedback(generation) });
      }, (generation: number): string => `rss-feed-read:${generation}`);
    }
  }

  @Builder
  private pendingRecovery() {
    RssOriginalRecoverySurface({ original: this.original, presentationIdentity: this.presentationIdentity, scope: 'feed',
      onReconcileOriginal: (expected: RssOriginalMutationIdentity): void => this.onReconcileOriginal(expected),
      onContinueOriginal: (expected: RssOriginalMutationIdentity): void => this.onContinueOriginal(expected) });
    if (this.feedbackView().visible) {
      if (this.operation?.projection.receipt.confirmation === 'unknown') {
        ReaderRecoveryNotice({ view: this.feedbackView(), actionLabel: '重新读取',
          onReconcile: (generation: number): void => this.retryFeedback(generation) });
      }
    }
  }

  private hasPendingRecovery(): boolean {
    return rssOriginalMatchesScope(this.original, 'feed') ||
      this.operation?.projection.receipt.confirmation === 'unknown' && this.feedbackView().visible;
  }

  private feedbackView(): ReaderRecoveryView { return readerRecoveryView(this.operation?.projection, this.readFacts); }

  private retryFeedback(generation: number): void {
    const operation = this.operation;
    if (operation !== undefined && operation.projection.facts.generation === generation && operation.projection.facts.canRetry) {
      this.onReconcile(operation);
    } else if (this.readFacts.generation === generation && this.readFacts.canRetry) {
      this.onRetryRead(this.readFacts);
    }
  }

  @Builder
  private sourceCard() {
    Row({ space: TOK_SPACE_XS }) {
      Stack({ alignContent: Alignment.Center }) {
        Image((this.appThemeScheme === 'night' ? $r('app.media.rss_source_theme_night') : $r('app.media.rss_source'))).width(20).height(20);
      }
      .width(32)
      .height(32)
      .backgroundColor(readerAppColor('TOK_PRIMARY_BG', this.appThemeScheme))
      .borderRadius(16);

      Column({ space: 3 }) {
        Text(this.subscription.title)
          .width('100%')
          .fontFamily(TYPE_RSS_SOURCE_TITLE.fontFamily)
          .fontWeight(TYPE_RSS_SOURCE_TITLE.fontWeight)
          .fontSize(TYPE_RSS_SOURCE_TITLE.fontSizeFp)
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis });
        Text(this.sourceSubtitle())
          .width('100%')
          .fontFamily(TYPE_RSS_META.fontFamily)
          .fontWeight(TYPE_RSS_META.fontWeight)
          .fontSize(TYPE_RSS_META.fontSizeFp)
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis });
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start);

      Text('')
        .width(7)
        .height(7)
        .backgroundColor(this.subscription.enabled ? readerAppColor('app.action.fill', this.appThemeScheme) : readerAppColor('TOK_MUTED', this.appThemeScheme))
        .borderRadius(3.5)
        .margin({ left: TOK_SPACE_XS, right: 3 });
    }
    .width('100%')
    .constraintSize({ minHeight: 64 })
    .padding({ left: TOK_SPACE_CONTROL_INLINE, right: TOK_SPACE_CONTROL_INLINE })
    .alignItems(VerticalAlign.Center)
    .backgroundColor(readerAppColor('TOK_CARD_BG_HI', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('app.border.contentCard', this.appThemeScheme) })
    .borderRadius(14);
  }

  private canRefresh(): boolean {
    return (this.readFacts.fact === 'idle' || this.readFacts.fact === 'current' || this.readFacts.fact === 'empty') &&
      this.operation?.projection.receipt.confirmation !== 'unknown' && this.operation?.projection.receipt.readback !== 'reading' &&
      this.operation?.projection.receipt.fact !== 'confirmedRefreshFailed';
  }

  @Builder
  private sourceActions() {
    Row({ space: 2 }) {
      this.actionTarget('刷新', (): Resource => (this.appThemeScheme === 'night' ? $r('app.media.rss_refresh_theme_night') : $r('app.media.rss_refresh')), (): void => { if (this.canRefresh()) this.onRefresh(); });
      this.actionTarget('编辑源', (): Resource => (this.appThemeScheme === 'night' ? $r('app.media.rss_edit_theme_night') : $r('app.media.rss_edit')), (): void => this.onEditSource());
    }
    .width('100%')
    .constraintSize({ minHeight: 44 })
    .alignItems(VerticalAlign.Center);
  }

  @Builder
  private actionTarget(label: string, icon: () => Resource, action: () => void) {
    ReaderLabeledIconAction({ scheme: this.appThemeScheme, specId: 'rss-feed', fillWidth: true, label, icon: icon(), onAction: action }).layoutWeight(1);
  }

  @Builder
  private entrySectionHeader() {
    Row() {
      Text('全部条目')
        .layoutWeight(1)
        .fontFamily(TYPE_RSS_SECTION_HEADING.fontFamily)
        .fontWeight(TYPE_RSS_SECTION_HEADING.fontWeight)
        .fontSize(TYPE_RSS_SECTION_HEADING.fontSizeFp)
        .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      ReaderLabeledIconAction({ scheme: this.appThemeScheme, specId: 'rss-source-operations', label: '源操作',
        icon: this.appThemeScheme === 'night' ? $r('app.media.rss_manage_theme_night') : $r('app.media.rss_manage'),
        onAction: (): void => this.onSourceOperations() });
    }
    .width('100%')
    .constraintSize({ minHeight: 34 })
    .padding({ left: 2, right: 2 })
    .alignItems(VerticalAlign.Center);
  }

  @Builder
  private entryList() {
    ListItem() { Column() { this.pageContent(); }.width('100%'); }
    if (this.items.length === 0 && (this.readFacts.fact === 'current' || this.readFacts.fact === 'empty')) {
      ListItem() { ReaderPageState({ title: '暂无条目', message: '刷新订阅源后可在这里查看条目。' }); }
    }
    Repeat(this.items)
      .each((repeatItem: RepeatItem<RssItem>) => {
      ListItem() {
        this.entryRow((): RssItem => repeatItem.item, (): number => repeatItem.index);
      }.backgroundColor(readerAppColor('TOK_CARD_BG_HI', this.appThemeScheme))
        .border({ width: { left: TOK_BORDER_W, right: TOK_BORDER_W, top: repeatItem.index === 0 ? TOK_BORDER_W : 0,
          bottom: repeatItem.index === this.items.length - 1 ? TOK_BORDER_W : 0 }, color: readerAppColor('app.border.contentCard', this.appThemeScheme) })
        .borderRadius({ topLeft: repeatItem.index === 0 ? 14 : 0, topRight: repeatItem.index === 0 ? 14 : 0,
          bottomLeft: repeatItem.index === this.items.length - 1 ? 14 : 0, bottomRight: repeatItem.index === this.items.length - 1 ? 14 : 0 });
    })
    .key((item: RssItem): string =>
      `rss-source-item-${item.subscriptionId.length}:${item.subscriptionId}-${item.guid.length}:${item.guid}`)
    .virtualScroll({ reusable: true });
  }

  @Builder
  private entryRow(item: () => RssItem, index: () => number) {
    Row({ space: TOK_SPACE_XS }) {
      Text('')
        .width(7)
        .height(7)
        .backgroundColor(item().read ? readerAppColor('app.feed.unreadDot', this.appThemeScheme) : readerAppColor('app.action.fill', this.appThemeScheme))
        .borderRadius(3.5);

      Column({ space: 3 }) {
        Text(item().title)
          .width('100%')
          .fontFamily(TYPE_RSS_ENTRY_TITLE.fontFamily)
          .fontWeight(TYPE_RSS_ENTRY_TITLE.fontWeight)
          .fontSize(TYPE_RSS_ENTRY_TITLE.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_RSS_ENTRY_TITLE.lineHeightFp, TYPE_RSS_ENTRY_TITLE.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis });
        Text(this.itemMeta(item()))
          .width('100%')
          .fontFamily(TYPE_RSS_META.fontFamily)
          .fontWeight(TYPE_RSS_META.fontWeight)
          .fontSize(TYPE_RSS_META.fontSizeFp)
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis });
        if ((item().description ?? '').trim().length > 0) {
          Text(item().description ?? '')
            .width('100%')
            .fontFamily(TYPE_RSS_ENTRY_DESCRIPTION.fontFamily)
            .fontWeight(TYPE_RSS_ENTRY_DESCRIPTION.fontWeight)
            .fontSize(TYPE_RSS_ENTRY_DESCRIPTION.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_RSS_ENTRY_DESCRIPTION.lineHeightFp, TYPE_RSS_ENTRY_DESCRIPTION.fontSizeFp))
            .fontColor(readerAppColor('app.text.feedMeta', this.appThemeScheme))
            .maxLines(2)
            .textOverflow({ overflow: TextOverflow.Ellipsis });
        }
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start);
    }
    .width('100%')
    .padding({ left: TOK_SPACE_SM, right: TOK_SPACE_SM, top: TOK_SPACE_CONTROL_INLINE, bottom: TOK_SPACE_CONTROL_INLINE })
    .alignItems(VerticalAlign.Center)
    .border({ width: { top: index() > 0 ? TOK_BORDER_W : 0 }, color: readerAppColor('TOK_ROW_DIVIDER', this.appThemeScheme) })
    .onClick((): void => this.onSelectItem(item()));
  }

  private sourceSubtitle(): string {
    const parts: string[] = [];
    parts.push(`${this.items.length} 条`);
    const updated = this.updatedTime();
    if (updated !== '') {
      parts.push(updated);
    }
    if (parts.length > 0) {
      return parts.join(' · ');
    }
    return this.subscription.siteUrl !== undefined ? this.subscription.siteUrl : this.subscription.feedUrl;
  }

  private updatedTime(): string {
    if (this.subscription.lastFetchAt === undefined || this.subscription.lastFetchAt <= 0) {
      return '';
    }
    const date = new Date(this.subscription.lastFetchAt);
    const hours = date.getHours() < 10 ? `0${date.getHours()}` : `${date.getHours()}`;
    const minutes = date.getMinutes() < 10 ? `0${date.getMinutes()}` : `${date.getMinutes()}`;
    return `${hours}:${minutes}`;
  }

  private itemMeta(item: RssItem): string {
    const parts: string[] = [this.subscription.title];
    if (item.pubDate !== undefined && item.pubDate !== '') {
      parts.push(item.pubDate);
    }
    return parts.join(' · ');
  }

}
