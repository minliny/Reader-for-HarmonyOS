export type RssSubscription = {
  subscriptionId: string;
  feedUrl: string;
  title: string;
  siteUrl?: string;
  enabled: boolean;
  lastFetchAt?: number;
  unreadCount: number;
  sourceGroup?: string;
  customOrder?: number;
  updateIntervalMinutes?: number;
  header?: string;
  enabledCookieJar?: boolean;
  ruleArticles?: string;
  ruleNextPage?: string;
  ruleTitle?: string;
  rulePubDate?: string;
  ruleDescription?: string;
  ruleImage?: string;
  ruleLink?: string;
  ruleContent?: string;
};

export type RssSourceDraft = {
  feedUrl: string;
  title: string;
  enabled: boolean;
  sourceGroup: string;
  customOrder?: number;
  updateIntervalMinutes?: number;
  header: string;
  enabledCookieJar: boolean;
  ruleArticles: string;
  ruleNextPage: string;
  ruleTitle: string;
  rulePubDate: string;
  ruleDescription: string;
  ruleImage: string;
  ruleLink: string;
  ruleContent: string;
};

export type RssSourceImportResult = {
  imported: number;
  replaceExisting: boolean;
};

export type RssSourceExportResult = {
  count: number;
  destination?: string;
};

export type RssItem = {
  subscriptionId: string;
  title: string;
  link?: string;
  description?: string;
  author?: string;
  pubDate?: string;
  guid: string;
  read: boolean;
  firstSeenAt: number;
};

export type RssFavorite = {
  subscriptionId: string;
  guid: string;
  feedUrl: string;
  subscriptionTitle: string;
  siteUrl?: string;
  title: string;
  link?: string;
  summary?: string;
  publishedAt?: string;
  firstSeenAt: number;
  addedAt: number;
};

export type RssEntryReadResult = {
  subscriptionId: string;
  guid: string;
  read: boolean;
  unreadCount: number;
};

export type RssSubscriptionItemsResult = {
  subscription: RssSubscription;
  items: RssItem[];
  count: number;
  unreadCount: number;
};

export type RssRefreshResult = {
  subscription: RssSubscription;
  items: RssItem[];
  count: number;
  unreadCount: number;
  newCount: number;
  fetched: boolean;
  notModified: boolean;
  evaluatedAt: number;
};

export type RssSubscriptionSaveResult = {
  created: boolean;
  subscription: RssSubscription;
};
