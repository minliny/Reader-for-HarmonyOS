import { isCurrentRuntimeOwner } from '../../../app/ReaderRuntimeIdentity';
import type { util } from '@kit.ArkTS';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import { decodeReaderDirectoryDisplayMetadata } from '../../../common/reading/ReaderDirectoryDisplayMetadata.ts';
import { ReaderCoreRequestError, type JsonObject, type RequestOptions } from '@reader/core-harmony';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';

import type { ReaderDirectoryNavigationNode } from '../../../common/reading/ReaderDirectoryNavigationTypes';
export type { ReaderDirectoryNavigationNode } from '../../../common/reading/ReaderDirectoryNavigationTypes';

export interface ReaderDirectoryIdentity {
  sourceId: string; bookId: string; catalogRevision: string; structureRevision: string;
}

export interface ReaderDirectoryNavigationReady {
  status: 'ready';
  identity?: ReaderDirectoryIdentity;
  /** Core view counters start over on runtime recreation and library activation. */
  runtimeScope?: number;
  /** Non-collapsing book/source scope key when open.v1 omits identity. */
  scopeKey?: string;
  /** Non-collapsing filter/sort/fold signature for page-cache prefix isolation. */
  querySignature?: string;
  viewId: string;
  navigationRevision: string;
  visibleTotal: number;
  currentVisibleIndex?: number;
  currentAncestorNodeId?: string;
  anchorVisibleIndex?: number;
  nodes: ReaderDirectoryNavigationNode[];
  nextOffset?: number;
  /** Host-only pages prefetched before this immutable view is published. */
  preparedPages?: ReaderDirectoryNavigationPreparedPage[];
  /** Host-only intent: ignore a retained viewport once and center the actual target. */
  locateCurrent?: boolean;
  /** Manga presentation only; other directory owners retain their alignment. */
  currentDisplayInset?: number;
  currentDisplaySmooth?: boolean;
  currentDisplayCentered?: boolean;
  /** A newly admitted filter result returns the fixed full manga catalog to its start. */
  startAtCatalogTop?: boolean;
}

export function withReaderDirectoryViewId(
  view: ReaderDirectoryNavigationReady,
  viewId: string,
): ReaderDirectoryNavigationReady {
  return {
    status: view.status,
    identity: view.identity,
    runtimeScope: view.runtimeScope,
    scopeKey: view.scopeKey,
    querySignature: view.querySignature,
    viewId,
    navigationRevision: view.navigationRevision,
    visibleTotal: view.visibleTotal,
    currentVisibleIndex: view.currentVisibleIndex,
    currentAncestorNodeId: view.currentAncestorNodeId,
    anchorVisibleIndex: view.anchorVisibleIndex,
    nodes: view.nodes,
    nextOffset: view.nextOffset,
    preparedPages: view.preparedPages,
    locateCurrent: view.locateCurrent,
    currentDisplayInset: view.currentDisplayInset,
    currentDisplaySmooth: view.currentDisplaySmooth,
    currentDisplayCentered: view.currentDisplayCentered,
    startAtCatalogTop: view.startAtCatalogTop,
  };
}

export interface ReaderDirectoryNavigationUnavailable {
  status: 'unavailable';
  reason: string;
}

export type ReaderDirectoryNavigationOpen = ReaderDirectoryNavigationReady | ReaderDirectoryNavigationUnavailable;

export interface ReaderDirectoryNavigationPage {
  viewId: string;
  visibleTotal: number;
  nodes: ReaderDirectoryNavigationNode[];
  nextOffset?: number;
}

export interface ReaderDirectoryNavigationPreparedPage {
  offset: number;
  page: ReaderDirectoryNavigationPage;
}

export interface ReaderDirectoryNavigationTarget {
  chapterIndex: number;
  chapterOffsetScalar: number;
  positionScope?: RemoteReadingPositionScope;
  kind?: 'chapterStart' | 'exact';
  directoryTargetProof?: ReaderDirectoryTargetProof;
}

export interface ReaderDirectoryNavigationQuery {
  bookId: string;
  sourceId?: string;
  collapsedNodeIds?: string[];
  query?: string;
  descending?: boolean;
  chapterIndex?: number;
  chapterOffsetScalar?: number;
  anchorNodeId?: string;
  limit?: number;
  locateCurrent?: boolean;
}

const DIRECTORY_PAGE_LIMIT: number = 256;
const MAX_VISIBLE_NODES: number = 1000000;

export function readerDirectoryScopeKey(sourceId: string, bookId: string): string {
  return `${sourceId.length}:${sourceId}${bookId.length}:${bookId}`;
}

export function readerDirectoryQuerySignature(
  query?: string,
  descending?: boolean,
  collapsedNodeIds?: string[],
): string {
  return JSON.stringify([query ?? '', descending === true, (collapsedNodeIds ?? []).slice().sort()]);
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} is invalid`);
  return value as Record<string, unknown>;
}

function stringField(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${label} is invalid`);
  return value;
}

function integerField(value: unknown, label: string, maximum: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > maximum)
    throw new Error(`${label} is invalid`);
  return value;
}

function optionalInteger(value: unknown, label: string, maximum: number): number | undefined {
  return value === undefined || value === null ? undefined : integerField(value, label, maximum);
}

function node(value: unknown): ReaderDirectoryNavigationNode {
  const raw = object(value, 'directory node');
  const kind = raw['kind'];
  const title = raw['title'];
  if (kind !== 'group' && kind !== 'target' && kind !== 'disabled') throw new Error('directory node kind is invalid');
  if (typeof title !== 'string') throw new Error('directory title is invalid');
  if (typeof raw['hasChildren'] !== 'boolean' || typeof raw['expanded'] !== 'boolean')
    throw new Error('directory node tree state is invalid');
  const chapterIndex = optionalInteger(raw['chapterIndex'], 'directory chapter index', MAX_VISIBLE_NODES);
  const chapterOffsetScalar = optionalInteger(raw['chapterOffsetScalar'], 'directory chapter offset', Number.MAX_SAFE_INTEGER);
  if ((kind !== 'target' && (chapterIndex !== undefined || chapterOffsetScalar !== undefined)) ||
    (kind === 'target' && chapterIndex === undefined) ||
    (chapterOffsetScalar !== undefined && chapterIndex === undefined))
    throw new Error('directory node target is invalid');
  const parentId = raw['parentId'] === undefined || raw['parentId'] === null ? undefined :
    stringField(raw['parentId'], 'directory parent id');
  const parentTitle = raw['parentTitle'] === undefined || raw['parentTitle'] === null ? undefined :
    stringField(raw['parentTitle'], 'directory parent title');
  if (parentTitle !== undefined && (parentTitle.trim().length === 0 || Array.from(parentTitle).length > 1024))
    throw new Error('directory parent title is invalid');
  const readableDescendantCount = optionalInteger(raw['readableDescendantCount'], 'directory readable descendants', MAX_VISIBLE_NODES);
  if (readableDescendantCount !== undefined && kind !== 'group')
    throw new Error('directory readable descendants require a group');
  return { nodeId: stringField(raw['nodeId'], 'directory node id'), parentId,
    depth: integerField(raw['depth'], 'directory depth', 256),
    title, ...decodeReaderDirectoryDisplayMetadata(raw),
    kind, chapterIndex, chapterOffsetScalar,
    hasChildren: raw['hasChildren'] as boolean, expanded: raw['expanded'] as boolean,
    ...(parentTitle === undefined ? {} : { parentTitle }),
    ...(readableDescendantCount === undefined ? {} : { readableDescendantCount }) };
}

function nodes(value: unknown, total: number): ReaderDirectoryNavigationNode[] {
  if (!Array.isArray(value) || value.length > DIRECTORY_PAGE_LIMIT || value.length > total)
    throw new Error('directory page size is invalid');
  const decoded = value.map((item: unknown): ReaderDirectoryNavigationNode => node(item));
  const ids = new Set<string>();
  for (const item of decoded) {
    if (ids.has(item.nodeId)) throw new Error('directory page has duplicate node id');
    ids.add(item.nodeId);
  }
  return decoded;
}

/** One bounded Core query. A malformed response never becomes a clickable row. */
export function decodeReaderDirectoryOpen(value: unknown): ReaderDirectoryNavigationOpen {
  const raw = object(value, 'directory open');
  if (raw['status'] === 'unavailable') {
    return { status: 'unavailable', reason: typeof raw['reason'] === 'string' ? raw['reason'] : 'unavailable' };
  }
  if (raw['status'] !== 'ready') throw new Error('directory open status is invalid');
  const total = integerField(raw['visibleTotal'], 'directory visible total', MAX_VISIBLE_NODES);
  const first = nodes(raw['nodes'], total);
  const current = optionalInteger(raw['currentVisibleIndex'], 'directory current row', MAX_VISIBLE_NODES);
  const anchor = optionalInteger(raw['anchorVisibleIndex'], 'directory anchor row', MAX_VISIBLE_NODES);
  const nextOffset = optionalInteger(raw['nextOffset'], 'directory next offset', MAX_VISIBLE_NODES);
  if (current !== undefined && current >= total) throw new Error('directory current row exceeds view');
  if (anchor !== undefined && anchor >= total) throw new Error('directory anchor row exceeds view');
  if (nextOffset !== undefined && nextOffset !== first.length) throw new Error('directory next offset is invalid');
  return { status: 'ready', viewId: stringField(raw['viewId'], 'directory view id'),
    navigationRevision: stringField(raw['navigationRevision'], 'directory navigation revision'),
    visibleTotal: total, currentVisibleIndex: current, anchorVisibleIndex: anchor,
    currentAncestorNodeId: raw['currentAncestorNodeId'] === undefined || raw['currentAncestorNodeId'] === null ? undefined :
      stringField(raw['currentAncestorNodeId'], 'directory current ancestor'),
    nodes: first, nextOffset };
}

export function decodeReaderDirectoryPage(value: unknown, expectedViewId: string, offset: number): ReaderDirectoryNavigationPage {
  const raw = object(value, 'directory page');
  const viewId = stringField(raw['viewId'], 'directory page view id');
  if (viewId !== expectedViewId) throw new Error('directory page view changed');
  const total = integerField(raw['visibleTotal'], 'directory page visible total', MAX_VISIBLE_NODES);
  const result = nodes(raw['nodes'], total);
  if (offset > total || result.length > total - offset) throw new Error('directory page exceeds view');
  const nextOffset = optionalInteger(raw['nextOffset'], 'directory page next offset', MAX_VISIBLE_NODES);
  if (nextOffset !== undefined && nextOffset !== offset + result.length) throw new Error('directory page next offset is invalid');
  return { viewId, visibleTotal: total, nodes: result, nextOffset };
}

export function decodeReaderDirectoryTarget(value: unknown, expectedBookId?: string): ReaderDirectoryNavigationTarget {
  const raw = object(value, 'directory target');
  const chapterIndex = integerField(raw['chapterIndex'], 'directory target chapter', MAX_VISIBLE_NODES);
  const scopeRaw = object(raw['positionScope'], 'directory target position scope');
  const scope: RemoteReadingPositionScope = {
    sourceId: stringField(scopeRaw['sourceId'], 'directory target source'),
    bookId: stringField(scopeRaw['bookId'], 'directory target book'),
    chapterIndex: integerField(scopeRaw['chapterIndex'], 'directory target scope chapter', MAX_VISIBLE_NODES),
    bodyVersion: stringField(scopeRaw['bodyVersion'], 'directory target body version'),
    processingVersion: stringField(scopeRaw['processingVersion'], 'directory target processing version'),
  };
  if (scope.sourceId !== 'local' || scope.chapterIndex !== chapterIndex ||
    (expectedBookId !== undefined && scope.bookId !== expectedBookId))
    throw new Error('directory target position scope is invalid');
  return {
    chapterIndex,
    chapterOffsetScalar: integerField(raw['chapterOffsetScalar'], 'directory target scalar', Number.MAX_SAFE_INTEGER),
    positionScope: scope,
  };
}


export function decodeDirectoryIdentity(value: unknown, sourceId: string, bookId: string,
  expected?: ReaderDirectoryIdentity): ReaderDirectoryIdentity {
  const raw = object(value, 'directory identity');
  const identity: ReaderDirectoryIdentity = { sourceId: stringField(raw['sourceId'], 'directory source'),
    bookId: stringField(raw['bookId'], 'directory book'),
    catalogRevision: stringField(raw['catalogRevision'], 'directory catalog revision'),
    structureRevision: stringField(raw['structureRevision'], 'directory structure revision') };
  if (identity.sourceId !== sourceId || identity.bookId !== bookId ||
    (expected !== undefined && (identity.catalogRevision !== expected.catalogRevision ||
      identity.structureRevision !== expected.structureRevision))) throw new Error('directory identity changed');
  return identity;
}

export function decodeReaderDirectoryTargetV2(value: unknown, identity: ReaderDirectoryIdentity): ReaderDirectoryNavigationTarget {
  const raw = object(value, 'directory target');
  decodeDirectoryIdentity(raw, identity.sourceId, identity.bookId, identity);
  const chapterIndex = integerField(raw['chapterIndex'], 'directory target chapter', MAX_VISIBLE_NODES);
  const kind = raw['kind'];
  if (kind !== 'chapterStart' && kind !== 'exact') throw new Error('directory target kind is invalid');
  const proofRaw = object(raw['directoryTargetProof'], 'directory target proof');
  const proofIdentity = decodeDirectoryIdentity(proofRaw, identity.sourceId, identity.bookId, identity);
  const proof: ReaderDirectoryTargetProof = {
    sourceId: proofIdentity.sourceId,
    bookId: proofIdentity.bookId,
    catalogRevision: proofIdentity.catalogRevision,
    structureRevision: proofIdentity.structureRevision,
    nodeId: stringField(proofRaw['nodeId'], 'directory target proof node'),
    chapterIndex: integerField(proofRaw['chapterIndex'], 'directory target proof chapter', MAX_VISIBLE_NODES),
    url: stringField(proofRaw['url'], 'directory target proof URL'),
  };
  if (proof.chapterIndex !== chapterIndex)
    throw new Error('directory target proof chapter changed');
  if (Object.keys(proofRaw).length !== 7) throw new Error('directory target proof has unexpected fields');
  let positionScope: RemoteReadingPositionScope | undefined;
  let chapterOffsetScalar = 0;
  if (kind === 'exact') {
    const scope = object(raw['positionScope'], 'directory target position scope');
    positionScope = { sourceId: stringField(scope['sourceId'], 'directory target source'),
      bookId: stringField(scope['bookId'], 'directory target book'),
      chapterIndex: integerField(scope['chapterIndex'], 'directory target scope chapter', MAX_VISIBLE_NODES),
      bodyVersion: stringField(scope['bodyVersion'], 'directory target body version'),
      processingVersion: stringField(scope['processingVersion'], 'directory target processing version') };
    if (positionScope.sourceId !== identity.sourceId || positionScope.bookId !== identity.bookId ||
      positionScope.chapterIndex !== chapterIndex) throw new Error('directory target scope changed');
    chapterOffsetScalar = integerField(raw['chapterOffsetScalar'], 'directory target scalar', Number.MAX_SAFE_INTEGER);
  }
  return { kind, chapterIndex, chapterOffsetScalar, positionScope, directoryTargetProof: proof };
}

function normalizeV2DirectoryNodes(rows: ReaderDirectoryNavigationNode[]): ReaderDirectoryNavigationNode[] {
  if (rows.some((item): boolean => item.depth > 32 || Array.from(item.title).length > 1024))
    throw new Error('directory resource limit exceeded');
  return rows.map((item): ReaderDirectoryNavigationNode => ({ ...item, depth: item.depth + 1 }));
}

/** Existing directory read boundary, also used by the bounded debug fixture. */
export interface ReaderDirectoryNavigationPort {
  open(query: ReaderDirectoryNavigationQuery, isCurrent?: () => boolean): Promise<ReaderDirectoryNavigationOpen>;
  page(bookId: string, viewId: string, offset: number, isCurrent?: () => boolean): Promise<ReaderDirectoryNavigationPage>;
  resolveTarget(bookId: string, viewId: string, nodeId: string,
    isCurrent?: () => boolean): Promise<ReaderDirectoryNavigationTarget>;
}
export type ReaderDirectoryNavigationPortFactory = () => ReaderDirectoryNavigationPort;

/** Only Core's stale identity and the Host's matching eviction are reopenable. */
export function isReaderDirectoryViewStale(error: Error): boolean {
  return error.message === 'directory view or target is stale' || error.message === 'directory view was evicted';
}

export function isReaderDirectoryTargetRetryable(error: Error): boolean {
  return error instanceof ReaderCoreRequestError && error.event.error.retryable;
}

interface RuntimeDirectoryViews {
  scope: number;
  identities: Map<string, ReaderDirectoryIdentity>;
}

interface SavedDirectoryOpenQuery {
  query: ReaderDirectoryNavigationQuery;
  expectedIdentity?: ReaderDirectoryIdentity;
  expectedRevision: string;
  expectedQuerySignature?: string;
  expectedVisibleTotal: number;
}

export class ReaderDirectoryNavigationGateway implements ReaderDirectoryNavigationPort {
  private readonly runtime: ReadingGatewayRuntime;
  constructor(runtime: ReadingGatewayRuntime) { this.runtime = runtime; }

  private viewIdentity(bookId: string, viewId: string): ReaderDirectoryIdentity | undefined {
    const identity = directorySession.byRuntime.get(this.runtime)?.identities.get(viewId);
    if (identity !== undefined && identity.bookId !== bookId) throw new Error('directory scope changed');
    if (identity === undefined && this.runtime.supportsCoreCapability?.('reading.directory.view.v2') === true)
      throw new Error('directory view was evicted');
    return identity;
  }

  async open(query: ReaderDirectoryNavigationQuery, isCurrent?: () => boolean): Promise<ReaderDirectoryNavigationOpen> {
    const limit = Math.min(DIRECTORY_PAGE_LIMIT, Math.max(1, query.limit ?? DIRECTORY_PAGE_LIMIT));
    const params: JsonObject = { bookId: query.bookId, collapsedNodeIds: query.collapsedNodeIds ?? [],
      query: query.query ?? '', descending: query.descending ?? false, limit };
    if (query.chapterIndex !== undefined) params['chapterIndex'] = query.chapterIndex;
    if (query.chapterOffsetScalar !== undefined) params['chapterOffsetScalar'] = query.chapterOffsetScalar;
    if (query.anchorNodeId !== undefined) params['anchorNodeId'] = query.anchorNodeId;
    const options: RequestOptions = isCurrent === undefined ? {} : { shouldCancel: (): boolean => !isCurrent() };
    const v2 = this.runtime.supportsCoreCapability?.('reading.directory.view.v2') === true;
    if (!v2 && (query.sourceId ?? 'local') !== 'local') return { status: 'unavailable', reason: 'unsupported' };
    if (v2) params['sourceId'] = query.sourceId ?? 'local';
    const owner = directorySession.owner(this.runtime);
    const response = await this.runtime.request(v2 ? 'reading.directory.view.open.v2' : 'reading.directory.view.open.v1', params, options);
    if (directorySession.byRuntime.get(this.runtime) !== owner || (isCurrent !== undefined && !isCurrent())) {
      throw new Error('directory request was superseded');
    }
    const opened = decodeReaderDirectoryOpen(response.data);
    if (opened.status === 'ready') {
      opened.runtimeScope = owner.scope;
      opened.scopeKey = readerDirectoryScopeKey(query.sourceId ?? 'local', query.bookId);
      opened.querySignature = readerDirectoryQuerySignature(query.query, query.descending, query.collapsedNodeIds);
    }
    if (v2 && opened.status === 'ready') {
      if (opened.visibleTotal > 50000) throw new Error('directory resource limit exceeded');
      opened.nodes = normalizeV2DirectoryNodes(opened.nodes);
      const identity = decodeDirectoryIdentity(response.data, query.sourceId ?? 'local', query.bookId);
      if (opened.navigationRevision !== identity.structureRevision) throw new Error('directory structure changed');
      opened.identity = identity;
      const views = owner.identities;
      views.delete(opened.viewId);
      views.set(opened.viewId, identity);
      while (views.size > 4) views.delete(views.keys().next().value as string);
    }
    if (opened.status === 'ready') {
      this.rememberOpenQuery(opened.viewId, {
        query: { ...query },
        expectedIdentity: opened.identity,
        expectedRevision: opened.navigationRevision,
        expectedQuerySignature: opened.querySignature,
        expectedVisibleTotal: opened.visibleTotal,
      });
    }
    return opened;
  }

  private readonly savedQueries: Map<string, SavedDirectoryOpenQuery> = new Map();
  private readonly pendingReopens: Map<string, Promise<ReaderDirectoryNavigationOpen>> = new Map();

  private rememberOpenQuery(viewId: string, entry: SavedDirectoryOpenQuery): void {
    this.savedQueries.delete(viewId);
    this.savedQueries.set(viewId, entry);
    while (this.savedQueries.size > 16) {
      this.savedQueries.delete(this.savedQueries.keys().next().value as string);
    }
  }

  private async reopenForEvictedView(
    bookId: string,
    viewId: string,
    saved: SavedDirectoryOpenQuery,
    originalError: unknown,
    isCurrent?: () => boolean,
  ): Promise<ReaderDirectoryNavigationReady> {
    const reopenKey = `${bookId}:${viewId}`;
    let reopenPromise = this.pendingReopens.get(reopenKey);
    if (reopenPromise === undefined) {
      // Do not tie the shared reopen to a single caller's cancellation token so
      // sibling concurrent page() requests are not aborted if one caller leaves.
      reopenPromise = this.open(saved.query, undefined);
      this.pendingReopens.set(reopenKey, reopenPromise);
      const clear = (): void => {
        if (this.pendingReopens.get(reopenKey) === reopenPromise) {
          this.pendingReopens.delete(reopenKey);
        }
      };
      void reopenPromise.then(clear, clear);
    }
    const reopened = await reopenPromise;
    if (isCurrent !== undefined && !isCurrent()) throw new Error('directory request was superseded');
    if (reopened.status !== 'ready') throw originalError;
    if (reopened.navigationRevision !== saved.expectedRevision ||
      reopened.querySignature !== saved.expectedQuerySignature ||
      reopened.visibleTotal !== saved.expectedVisibleTotal) {
      throw new Error('directory structure changed');
    }
    if ((saved.expectedIdentity === undefined) !== (reopened.identity === undefined)) {
      throw new Error('directory structure changed');
    }
    if (saved.expectedIdentity !== undefined && reopened.identity !== undefined) {
      if (reopened.identity.sourceId !== saved.expectedIdentity.sourceId ||
        reopened.identity.bookId !== saved.expectedIdentity.bookId ||
        reopened.identity.catalogRevision !== saved.expectedIdentity.catalogRevision ||
        reopened.identity.structureRevision !== saved.expectedIdentity.structureRevision) {
        throw new Error('directory structure changed');
      }
    }
    return reopened;
  }

  async page(bookId: string, viewId: string, offset: number, isCurrent?: () => boolean): Promise<ReaderDirectoryNavigationPage> {
    try {
      return await this.fetchPageOnce(bookId, viewId, offset, isCurrent);
    } catch (error) {
      if (!isReaderDirectoryViewStale(error)) throw error;
      const saved = this.savedQueries.get(viewId);
      if (saved === undefined || saved.query.bookId !== bookId) throw error;
      if (isCurrent !== undefined && !isCurrent()) throw new Error('directory request was superseded');
      // Core keeps a strict FIFO=4 window. Coalesce concurrent reopens for the same
      // evicted viewId and revalidate identity, structure revision, query signature, and total.
      const reopened = await this.reopenForEvictedView(bookId, viewId, saved, error, isCurrent);
      return this.fetchPageOnce(bookId, reopened.viewId, offset, isCurrent);
    }
  }

  private async fetchPageOnce(bookId: string, viewId: string, offset: number, isCurrent?: () => boolean): Promise<ReaderDirectoryNavigationPage> {
    const options: RequestOptions = isCurrent === undefined ? {} : { shouldCancel: (): boolean => !isCurrent() };
    const owner = directorySession.byRuntime.get(this.runtime);
    const identity = this.viewIdentity(bookId, viewId);
    const params: JsonObject = { bookId, viewId, offset, limit: DIRECTORY_PAGE_LIMIT };
    if (identity !== undefined) Object.assign(params, identity);
    const response = await this.runtime.request(identity === undefined ? 'reading.directory.view.page.v1' : 'reading.directory.view.page.v2', params, options);
    if (directorySession.byRuntime.get(this.runtime) !== owner || (isCurrent !== undefined && !isCurrent())) {
      throw new Error('directory request was superseded');
    }
    if (identity !== undefined) decodeDirectoryIdentity(response.data, identity.sourceId, bookId, identity);
    const page = decodeReaderDirectoryPage(response.data, viewId, offset);
    if (identity !== undefined) {
      if (page.visibleTotal > 50000) throw new Error('directory resource limit exceeded');
      page.nodes = normalizeV2DirectoryNodes(page.nodes);
    }
    return page;
  }

  /** Revalidate a row against the live book before any reading-position jump. */
  async resolveTarget(bookId: string, viewId: string, nodeId: string,
    isCurrent?: () => boolean): Promise<ReaderDirectoryNavigationTarget> {
    const options: RequestOptions = isCurrent === undefined ? {} : { shouldCancel: (): boolean => !isCurrent() };
    const owner = directorySession.byRuntime.get(this.runtime);
    const identity = this.viewIdentity(bookId, viewId);
    const params: JsonObject = { bookId, viewId, nodeId };
    if (identity !== undefined) Object.assign(params, identity);
    const response = await this.runtime.request(identity === undefined ? 'reading.directory.view.target.resolve.v1' : 'reading.directory.target.resolve.v2', params, options);
    if (directorySession.byRuntime.get(this.runtime) !== owner || (isCurrent !== undefined && !isCurrent())) {
      throw new Error('directory target was superseded');
    }
    if (identity !== undefined) {
      decodeDirectoryIdentity(response.data, identity.sourceId, bookId, identity);
      if (response.data['viewId'] !== viewId) throw new Error('directory target view changed');
      const target = decodeReaderDirectoryTargetV2(response.data, identity);
      if (target.directoryTargetProof?.nodeId !== nodeId) throw new Error('directory target node changed');
      return target;
    }
    if (isCurrent !== undefined && !isCurrent()) throw new Error('directory target was superseded');
    return decodeReaderDirectoryTarget(response.data, bookId);
  }
}



export interface ReaderDirectoryBackfillResult {
  status: ReaderDirectoryNavigationOpen['status'];
  reason?: string;
}
type NavigationBackfillRequest = (retry: boolean) => Promise<ReaderDirectoryBackfillResult> | undefined;
interface NavigationBackfillObserver {
  key: string;
  onMissing: NavigationBackfillRequest;
}
const DEFAULT_BACKFILL_RUNTIME: ReadingGatewayRuntime = {} as ReadingGatewayRuntime;
const navigationBackfillObservers: WeakMap<ReadingGatewayRuntime, Map<string, Set<NavigationBackfillObserver>>> =
  new WeakMap<ReadingGatewayRuntime, Map<string, Set<NavigationBackfillObserver>>>();
const pendingNavigationBackfillByRuntime: WeakMap<ReadingGatewayRuntime, Set<string>> =
  new WeakMap<ReadingGatewayRuntime, Set<string>>();

function backfillKey(bookId: string, sourceId: string = 'local'): string {
  return readerDirectoryScopeKey(sourceId, bookId);
}

function backfillRuntime(runtime?: ReadingGatewayRuntime): ReadingGatewayRuntime {
  return runtime ?? DEFAULT_BACKFILL_RUNTIME;
}

function backfillPendingSet(runtime?: ReadingGatewayRuntime, create: boolean = false): Set<string> | undefined {
  const owner = backfillRuntime(runtime);
  let pending = pendingNavigationBackfillByRuntime.get(owner);
  if (pending === undefined && create) {
    pending = new Set<string>();
    pendingNavigationBackfillByRuntime.set(owner, pending);
  }
  return pending;
}

function backfillObserverMap(runtime?: ReadingGatewayRuntime,
  create: boolean = false): Map<string, Set<NavigationBackfillObserver>> | undefined {
  const owner = backfillRuntime(runtime);
  let observers = navigationBackfillObservers.get(owner);
  if (observers === undefined && create) {
    observers = new Map<string, Set<NavigationBackfillObserver>>();
    navigationBackfillObservers.set(owner, observers);
  }
  return observers;
}

/** A missing old EPUB navigation is remembered until its readable session is
 * ready. No archive work is started by a directory opening. */
export function readerDirectoryNoteMissingNavigation(bookId: string, reason: string,
  retry: boolean = false, sourceId: string = 'local',
  runtime?: ReadingGatewayRuntime): Promise<ReaderDirectoryBackfillResult> | undefined {
  if (reason !== 'navigationMissingOrStale' || bookId.length === 0) return undefined;
  const key = backfillKey(bookId, sourceId);
  const pending = backfillPendingSet(runtime, true);
  if (pending !== undefined) {
    pending.add(key);
    while (pending.size > 8) {
      pending.delete(pending.values().next().value as string);
    }
  }
  const observers = backfillObserverMap(runtime)?.get(key);
  if (observers === undefined || observers.size === 0) return undefined;
  let first: Promise<ReaderDirectoryBackfillResult> | undefined;
  for (const observer of Array.from(observers)) {
    const result = observer.onMissing(retry);
    if (first === undefined && result !== undefined) first = result;
  }
  return first;
}

/** Independent subscriptions keyed by (runtime, sourceId, bookId). Multiple
 * observers never overwrite or prematurely unsubscribe one another. */
export function readerDirectoryObserveMissingNavigation(bookId: string, onMissing: NavigationBackfillRequest,
  sourceId: string = 'local', runtime?: ReadingGatewayRuntime): () => void {
  const key = backfillKey(bookId, sourceId);
  const map = backfillObserverMap(runtime, true)!;
  let observers = map.get(key);
  if (observers === undefined) {
    observers = new Set<NavigationBackfillObserver>();
    map.set(key, observers);
  }
  const observer: NavigationBackfillObserver = { key, onMissing };
  observers.add(observer);
  if (backfillPendingSet(runtime)?.has(key) === true) void onMissing(false);
  return (): void => {
    const currentSet = map.get(key);
    if (currentSet === undefined) return;
    currentSet.delete(observer);
    if (currentSet.size === 0) map.delete(key);
  };
}

export function readerDirectoryTakeMissingNavigation(bookId: string,
  sourceId: string = 'local', runtime?: ReadingGatewayRuntime): boolean {
  return backfillPendingSet(runtime)?.delete(backfillKey(bookId, sourceId)) ?? false;
}

/** Call only after the readable first frame. The retained archive is read-only;
 * Core validates it against the stored book before publishing navigation. */
// Production TXT imports persist kind=local; standalone imports may use TXT.
export function isReaderLocalTxtFormat(format: string): boolean {
  const normalized = format.trim().toLowerCase();
  return normalized === 'txt' || normalized === 'local';
}

export async function backfillRetainedReaderDirectoryNavigation(runtime: ReadingGatewayRuntime,
  bookId: string, isCurrent: () => boolean, format: string = 'epub'): Promise<ReaderDirectoryBackfillResult> {
  if (isReaderLocalTxtFormat(format)) {
    if (!isCurrent() || runtime.supportsCoreCapability?.('reading.directory.view.v2') !== true) return { status: 'unavailable' };
    const response = await runtime.request('reading.directory.rules.prepare.v2', { sourceId: 'local', bookId },
      { shouldCancel: (): boolean => !isCurrent() });
    if (!isCurrent()) return { status: 'unavailable' };
    if (response.data['status'] === 'ready') return { status: 'ready' };
    return { status: 'unavailable', reason: typeof response.data['reason'] === 'string' ? response.data['reason'] : undefined };
  }
  if (runtime.localBooks === undefined || !isCurrent()) return { status: 'unavailable' };
  const filePath = await runtime.localBooks.retainedLocalBookSourcePath(bookId, isCurrent);
  if (filePath === undefined || !isCurrent()) return { status: 'unavailable' };
  const response = await runtime.request('local_book.navigation.backfill.v1', { bookId, filePath },
    { shouldCancel: (): boolean => !isCurrent() });
  if (!isCurrent()) return { status: 'unavailable' };
  const data = object(response.data, 'directory backfill');
  if (data['status'] === 'unavailable') return { status: 'unavailable' };
  if (data['status'] !== 'ready') throw new Error('directory backfill status is invalid');
  stringField(data['navigationRevision'], 'directory backfill revision');
  return { status: 'ready' };
}

export interface ReaderDirectoryBackfillOpening {
  key: string;
  bookId: string;
  sourceId?: string;
  format: string;
  runtime: ReadingGatewayRuntime;
  current: () => boolean;
  postFrame: (action: () => void) => void;
}

interface BackfillAttempt {
  task: Promise<ReaderDirectoryBackfillResult>;
  result?: ReaderDirectoryBackfillResult;
}

/** Search and order changes in one detail display share preparation, while a
 * reopened display keeps independent admission. Core owns the actual TOC. */
export class ReaderDirectoryLocalPreparation {
  private pending: Map<string, Promise<ReaderDirectoryBackfillResult>> = new Map();

  run(bookId: string, displayEpoch: string,
    prepare: () => Promise<ReaderDirectoryBackfillResult>): Promise<ReaderDirectoryBackfillResult> {
    const key = JSON.stringify([bookId, displayEpoch]);
    const existing = this.pending.get(key);
    if (existing !== undefined) return existing;
    const task = Promise.resolve().then(prepare).finally((): void => {
      if (this.pending.get(key) === task) this.pending.delete(key);
    });
    this.pending.set(key, task);
    return task;
  }
}

/** Binds preparation to the readable frame and shares its result across the
 * current directory surfaces. The Core still derives and stores the tree. */
export class ReaderDirectoryBackfill {
  private opening: ReaderDirectoryBackfillOpening | undefined;
  private disposeObserver: (() => void) | undefined;
  private settleFrame: ((ready: boolean) => void) | undefined;
  private attempt: BackfillAttempt | undefined;

  arm(opening: ReaderDirectoryBackfillOpening): void {
    if (this.opening?.key === opening.key) return;
    this.retire();
    this.opening = opening;
    const current = (): boolean => this.opening === opening && opening.current();
    const readableFrame = new Promise<boolean>((resolve): void => { this.settleFrame = resolve; });
    try {
      const sourceId = opening.sourceId ?? 'local';
      this.disposeObserver = readerDirectoryObserveMissingNavigation(opening.bookId,
        (retry: boolean): Promise<ReaderDirectoryBackfillResult> | undefined => {
          if (!current() || !readerDirectoryTakeMissingNavigation(opening.bookId, sourceId, opening.runtime)) return undefined;
          return this.prepare(opening, current, readableFrame, retry);
        }, sourceId, opening.runtime);
      opening.postFrame((): void => {
        if (!current()) {
          if (this.opening === opening) this.retire();
          return;
        }
        this.settleFrame?.(true);
        this.settleFrame = undefined;
      });
    } catch (_) {
      this.retire();
    }
  }

  retire(): void {
    this.disposeObserver?.();
    this.disposeObserver = undefined;
    this.settleFrame?.(false);
    this.settleFrame = undefined;
    this.opening = undefined;
    this.attempt = undefined;
  }

  private prepare(opening: ReaderDirectoryBackfillOpening, current: () => boolean,
    readableFrame: Promise<boolean>, retry: boolean): Promise<ReaderDirectoryBackfillResult> {
    const previous = this.attempt;
    if (previous !== undefined && (!retry || previous.result === undefined ||
      previous.result.status === 'ready' || previous.result.reason === 'NoStructure')) return previous.task;
    const attempt: BackfillAttempt = {
      task: readableFrame.then((ready: boolean): Promise<ReaderDirectoryBackfillResult> => ready && current()
        ? backfillRetainedReaderDirectoryNavigation(opening.runtime, opening.bookId, current, opening.format)
        : Promise.resolve({ status: 'unavailable' }))
        .catch((): ReaderDirectoryBackfillResult => ({ status: 'unavailable' })),
    };
    this.attempt = attempt;
    void attempt.task.then((result: ReaderDirectoryBackfillResult): void => { attempt.result = result; });
    return attempt.task;
  }
}

export interface ReaderDirectorySurfaceScope {
  runtime?: ReadingGatewayRuntime;
  surfaceId?: string;
  windowId?: string;
}

/** Session-only visible tree row. Fractions survive Quick/Full row-height
 * changes without trusting a virtual List's estimated total offset. */
export interface ReaderDirectoryViewportAnchor {
  bookId: string;
  navigationRevision: string;
  viewId: string;
  nodeId: string;
  visibleIndex: number;
  rowFraction: number;
  /** Progress through the fixed manga catalog's leading inset before its first row. */
  leadingInsetProgress?: number;
  runtimeScope?: number;
  surfaceId?: string;
  windowId?: string;
}

/** One book-scoped UI session owns both folds and viewport; neither is progress. */
export interface ReaderDirectoryBookState {
  revision?: string;
  ids: Set<string>;
  anchor?: ReaderDirectoryViewportAnchor;
}
type DirectoryPages = util.LRUCache<string, ReaderDirectoryNavigationNode[]>;

/** Folds, view proofs and the shared page budget retire at the same activation boundary. */
class ReaderDirectorySession {
  readonly books: Map<string, ReaderDirectoryBookState> = new Map<string, ReaderDirectoryBookState>();
  readonly booksByRuntime: WeakMap<ReadingGatewayRuntime, Map<string, ReaderDirectoryBookState>> =
    new WeakMap<ReadingGatewayRuntime, Map<string, ReaderDirectoryBookState>>();
  readonly anchors: Map<string, ReaderDirectoryViewportAnchor> = new Map<string, ReaderDirectoryViewportAnchor>();
  readonly activePagePrefixes: Map<string, number> = new Map<string, number>();
  byRuntime: WeakMap<ReadingGatewayRuntime, RuntimeDirectoryViews> = new WeakMap();
  pages?: DirectoryPages;
  private nextScope: number = 0;
  private nextSurfaceId: number = 0;

  bookMap(runtime?: ReadingGatewayRuntime, create: boolean = false): Map<string, ReaderDirectoryBookState> | undefined {
    if (runtime === undefined) return this.books;
    let map = this.booksByRuntime.get(runtime);
    if (map === undefined && create) {
      map = new Map<string, ReaderDirectoryBookState>();
      this.booksByRuntime.set(runtime, map);
    }
    return map;
  }

  allocateSurfaceId(): string {
    this.nextSurfaceId += 1;
    return `surface:${this.nextSurfaceId}`;
  }

  retainPagePrefix(prefix: string): void {
    if (prefix.length === 0) return;
    this.activePagePrefixes.set(prefix, (this.activePagePrefixes.get(prefix) ?? 0) + 1);
  }

  releasePagePrefix(prefix: string): number {
    if (prefix.length === 0) return 0;
    const remaining = (this.activePagePrefixes.get(prefix) ?? 0) - 1;
    if (remaining > 0) {
      this.activePagePrefixes.set(prefix, remaining);
      return remaining;
    }
    this.activePagePrefixes.delete(prefix);
    return 0;
  }

  owner(runtime: ReadingGatewayRuntime): RuntimeDirectoryViews {
    let owner = this.byRuntime.get(runtime);
    if (owner === undefined) {
      owner = { scope: ++this.nextScope, identities: new Map<string, ReaderDirectoryIdentity>() };
      this.byRuntime.set(runtime, owner);
    }
    return owner;
  }

  clearForRuntime(runtime: ReadingGatewayRuntime): void {
    const owner = this.byRuntime.get(runtime);
    this.byRuntime.delete(runtime);
    if (owner !== undefined) {
      const prefix = `[${owner.scope},`;
      if (this.pages !== undefined) {
        for (const key of Array.from(this.pages.keys())) {
          if (key.startsWith(prefix)) this.pages.remove(key);
        }
      }
      for (const key of Array.from(this.anchors.keys())) {
        if (key.startsWith(prefix)) this.anchors.delete(key);
      }
      for (const key of Array.from(this.activePagePrefixes.keys())) {
        if (key.startsWith(prefix)) this.activePagePrefixes.delete(key);
      }
      for (const key of Array.from(scrollIntentObservers.keys())) {
        if (key.startsWith(prefix)) scrollIntentObservers.delete(key);
      }
      for (const key of Array.from(scrollCommandObservers.keys())) {
        if (key.startsWith(prefix)) scrollCommandObservers.delete(key);
      }
    }
    this.booksByRuntime.delete(runtime);
    if (isCurrentRuntimeOwner(runtime)) this.books.clear();
  }
}

const directorySession = new ReaderDirectorySession();

function runtimeScopeToken(runtime?: ReadingGatewayRuntime): number {
  return runtime === undefined ? 0 : directorySession.owner(runtime).scope;
}

export function readerDirectorySurfaceKey(bookScope: string, surfaceScope?: ReaderDirectorySurfaceScope): string {
  if (surfaceScope === undefined) return bookScope;
  const rt = runtimeScopeToken(surfaceScope.runtime);
  const surf = surfaceScope.surfaceId ?? '';
  const win = surfaceScope.windowId ?? '';
  if (rt === 0 && surf.length === 0 && win.length === 0) return bookScope;
  return JSON.stringify([rt, win, surf, bookScope]);
}

export function allocateReaderDirectorySurfaceId(): string {
  return directorySession.allocateSurfaceId();
}

export function retainReaderDirectoryPagePrefix(prefix: string): void {
  directorySession.retainPagePrefix(prefix);
}

export function releaseReaderDirectoryPagePrefix(prefix: string): number {
  return directorySession.releasePagePrefix(prefix);
}

export function readerDirectoryPages(create: () => DirectoryPages): DirectoryPages {
  if (directorySession.pages === undefined) directorySession.pages = create();
  return directorySession.pages;
}

export function readerDirectoryBookState(scope: string, create: boolean = false,
  runtime?: ReadingGatewayRuntime): ReaderDirectoryBookState | undefined {
  const books = directorySession.bookMap(runtime, create);
  if (books === undefined) return undefined;
  let state = books.get(scope);
  if (state === undefined && !create) return undefined;
  if (state === undefined) state = { ids: new Set<string>() };
  books.delete(scope);
  books.set(scope, state);
  if (books.size > 8) books.delete(books.keys().next().value as string);
  return state;
}

export function clearReaderDirectoryBookStatesForRuntime(runtime: ReadingGatewayRuntime): void {
  directorySession.clearForRuntime(runtime);
  pendingNavigationBackfillByRuntime.delete(runtime);
  navigationBackfillObservers.delete(runtime);
}

const scrollIntentObservers: Map<string, Set<() => void>> = new Map<string, Set<() => void>>();
const scrollCommandObservers: Map<string, Set<() => void>> = new Map<string, Set<() => void>>();

export function readerDirectoryViewportAnchor(bookId: string, current?: () => boolean,
  surfaceScope?: ReaderDirectorySurfaceScope): ReaderDirectoryViewportAnchor | undefined {
  if (current?.() === false) return undefined;
  if (surfaceScope !== undefined) {
    return directorySession.anchors.get(readerDirectorySurfaceKey(bookId, surfaceScope));
  }
  return readerDirectoryBookState(bookId)?.anchor;
}

export function readerDirectorySaveViewportAnchor(anchor: ReaderDirectoryViewportAnchor, current?: () => boolean,
  surfaceScope?: ReaderDirectorySurfaceScope): void {
  if (current?.() === false || anchor.bookId.length === 0 || anchor.nodeId.length === 0 ||
    !Number.isSafeInteger(anchor.visibleIndex) || anchor.visibleIndex < 0 ||
    !Number.isFinite(anchor.rowFraction)) return;
  const retained: ReaderDirectoryViewportAnchor = { ...anchor,
    rowFraction: Math.max(0, Math.min(0.999999, anchor.rowFraction)) };
  if (surfaceScope !== undefined) {
    const key = readerDirectorySurfaceKey(anchor.bookId, surfaceScope);
    retained.runtimeScope = runtimeScopeToken(surfaceScope.runtime);
    retained.surfaceId = surfaceScope.surfaceId;
    retained.windowId = surfaceScope.windowId;
    const anchors = directorySession.anchors;
    anchors.delete(key);
    anchors.set(key, retained);
    while (anchors.size > 16) {
      anchors.delete(anchors.keys().next().value as string);
    }
    return;
  }
  // Refresh insertion order; keep only books visited in this UI session.
  const state = readerDirectoryBookState(anchor.bookId, true);
  if (state !== undefined) state.anchor = retained;
}

function clearAnchorsForBookScope(bookScope: string, runtime?: ReadingGatewayRuntime): void {
  const targetRuntimeScope = runtime === undefined ? undefined : runtimeScopeToken(runtime);
  for (const [key, anchor] of directorySession.anchors) {
    if (anchor.bookId !== bookScope) continue;
    if (targetRuntimeScope !== undefined && anchor.runtimeScope !== targetRuntimeScope) continue;
    directorySession.anchors.delete(key);
  }
}

export function readerDirectoryDeleteViewportAnchor(bookId: string,
  surfaceScope?: ReaderDirectorySurfaceScope): void {
  if (surfaceScope !== undefined) {
    directorySession.anchors.delete(readerDirectorySurfaceKey(bookId, surfaceScope));
    return;
  }
  const state = readerDirectoryBookState(bookId);
  if (state !== undefined) state.anchor = undefined;
}

/** Toolbar Top/Bottom is user navigation even though List does not report a
 * native drag. Notify the mounted tree before Scroller moves its viewport. */
export function readerDirectoryObserveScrollIntent(bookId: string, onIntent: () => void,
  surfaceScope?: ReaderDirectorySurfaceScope): () => void {
  const key = readerDirectorySurfaceKey(bookId, surfaceScope);
  let observers = scrollIntentObservers.get(key);
  if (observers === undefined) {
    observers = new Set<() => void>();
    scrollIntentObservers.set(key, observers);
  }
  observers.add(onIntent);
  return (): void => {
    observers?.delete(onIntent);
    if (observers !== undefined && scrollIntentObservers.get(key) === observers && observers.size === 0) {
      scrollIntentObservers.delete(key);
    }
  };
}

export function readerDirectorySignalScrollIntent(bookId: string,
  surfaceScope?: ReaderDirectorySurfaceScope): void {
  const key = readerDirectorySurfaceKey(bookId, surfaceScope);
  scrollIntentObservers.get(key)?.forEach((onIntent: () => void): void => onIntent());
}

/** Called after a toolbar's synchronous scrollEdge command. A List also
 * receives native onScrollStop for real motion; this covers an edge no-op. */
export function readerDirectoryObserveScrollCommand(bookId: string, onCommand: () => void,
  surfaceScope?: ReaderDirectorySurfaceScope): () => void {
  const key = readerDirectorySurfaceKey(bookId, surfaceScope);
  let observers = scrollCommandObservers.get(key);
  if (observers === undefined) {
    observers = new Set<() => void>();
    scrollCommandObservers.set(key, observers);
  }
  observers.add(onCommand);
  return (): void => {
    observers?.delete(onCommand);
    if (observers !== undefined && scrollCommandObservers.get(key) === observers && observers.size === 0) {
      scrollCommandObservers.delete(key);
    }
  };
}

export function readerDirectorySignalScrollCommand(bookId: string,
  surfaceScope?: ReaderDirectorySurfaceScope): void {
  const key = readerDirectorySurfaceKey(bookId, surfaceScope);
  scrollCommandObservers.get(key)?.forEach((onCommand: () => void): void => onCommand());
}

/** Session-only fold state shared by Quick, Full and detail; never persisted as reading progress. */
export function readerDirectoryCollapsedIds(bookId: string, runtime?: ReadingGatewayRuntime): string[] {
  return Array.from(readerDirectoryBookState(bookId, false, runtime)?.ids ?? []);
}

export function readerDirectoryAdmitRevision(bookId: string, revision: string, runtime?: ReadingGatewayRuntime): boolean {
  const existing = readerDirectoryBookState(bookId, true, runtime);
  if (existing === undefined) return false;
  const accepted = existing.revision === undefined || existing.revision === revision;
  if (!accepted) {
    existing.ids.clear();
    existing.anchor = undefined;
    clearAnchorsForBookScope(bookId, runtime);
  }
  existing.revision = revision;
  return accepted;
}

export function readerDirectoryToggleCollapsed(bookId: string, revision: string, nodeId: string,
  current?: () => boolean, runtime?: ReadingGatewayRuntime): string[] {
  if (current?.() === false) return [];
  readerDirectoryAdmitRevision(bookId, revision, runtime);
  const state = readerDirectoryBookState(bookId, true, runtime);
  if (state === undefined) return [];
  // Use current session state, not a rendered row's possibly stale expanded
  // bit. A second tap before Core answers must undo the first tap.
  if (state.ids.has(nodeId)) state.ids.delete(nodeId); else state.ids.add(nodeId);
  return Array.from(state.ids);
}

export async function openReaderDirectoryNavigation(gateway: ReaderDirectoryNavigationPort,
  query: ReaderDirectoryNavigationQuery, isCurrent: () => boolean,
  onUnavailable?: (reason: string) => void,
  runtime?: ReadingGatewayRuntime): Promise<ReaderDirectoryNavigationReady | undefined> {
  if (!isCurrent()) return undefined;
  const stateKey = readerDirectoryScopeKey(query.sourceId ?? 'local', query.bookId);
  if (query.locateCurrent) {
    const state = readerDirectoryBookState(stateKey, false, runtime);
    if (state !== undefined && query.collapsedNodeIds === undefined) state.anchor = undefined;
    if (query.collapsedNodeIds === undefined) clearAnchorsForBookScope(stateKey, runtime);
    query = { ...query, anchorNodeId: undefined };
  }
  // An explicit display override belongs to this view; Full keeps its folds.
  const collapsedNodeIds = query.collapsedNodeIds ?? readerDirectoryCollapsedIds(stateKey, runtime);
  let activeCollapsedIds: string[] = collapsedNodeIds;
  let opened = await gateway.open({ ...query, collapsedNodeIds }, isCurrent);
  if (opened.status !== 'ready' || !isCurrent()) {
    if (isCurrent() && opened.status === 'unavailable') onUnavailable?.(opened.reason);
    return undefined;
  }
  if (!readerDirectoryAdmitRevision(stateKey, opened.navigationRevision, runtime)) {
    // A new source revision invalidates stored node ids. Reopen with the
    // documented default-expanded state before publishing a visible view.
    activeCollapsedIds = [];
    opened = await gateway.open({ ...query, collapsedNodeIds: [] }, isCurrent);
    if (opened.status !== 'ready' || !isCurrent()) {
      if (isCurrent() && opened.status === 'unavailable') onUnavailable?.(opened.reason);
      return undefined;
    }
    readerDirectoryAdmitRevision(stateKey, opened.navigationRevision, runtime);
  }
  if (query.locateCurrent) {
    // Core supplies the nearest visible ancestor of a collapsed target.
    // Stage ancestor expansion in a cloned set and publish only after the final
    // target view is admitted, so a failed or cancelled reopen never mutates shared folds.
    const sharedState = query.collapsedNodeIds === undefined ? readerDirectoryBookState(stateKey, false, runtime) : undefined;
    const expandedIds = new Set<string>(activeCollapsedIds);
    let expandedAny = false;
    for (let depth = 0; depth < 33 && opened.currentAncestorNodeId !== undefined; depth += 1) {
      if (!expandedIds.delete(opened.currentAncestorNodeId)) break;
      expandedAny = true;
      activeCollapsedIds = Array.from(expandedIds);
      opened = await gateway.open({ ...query, collapsedNodeIds: activeCollapsedIds }, isCurrent);
      if (opened.status !== 'ready' || !isCurrent()) return undefined;
    }
    if (expandedAny && sharedState !== undefined) {
      sharedState.ids.clear();
      for (const id of expandedIds) sharedState.ids.add(id);
    }
    opened.locateCurrent = true;
  }
  opened.scopeKey ??= stateKey;
  opened.querySignature ??= readerDirectoryQuerySignature(query.query, query.descending, activeCollapsedIds);
  return opened;
}
