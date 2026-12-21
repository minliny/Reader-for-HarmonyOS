import { admitChapterPay, type ChapterPayDecision } from '../../../common/reading/ChapterPayActionPolicy';
import { readCacheBookStatus, type CacheChapterStatus } from '../../../common/reading/RemoteReadingContract';
import { encodeReaderDirectoryTargetProof, type ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof.ts';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { BookRequestNotDispatchedError } from '../../../common/BookRequestTypes';
import { readerForegroundWork } from '../../../common/ReaderForegroundWork';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import type { MangaDisplaySessionScope, ReadingGatewayImage, ReadingGatewayImageCacheIdentity, ReadingGatewayImageChapterIdentity } from '../../../common/reading/ReadingFlowTypes';
import type { ReadingGatewayRuntime } from '../../reading/application/ReadingGatewayRuntime';
import {
  readingEntryPreparationsOf,
  readingImageResourcesOf,
  type ReadingEntryPreparationsPort,
  type ReadingImageResourcesPort,
} from '../../../common/reading/ReadingFlowTypes';
import type { MangaChapterWindow, MangaDisplayHints, MangaPreparedEntry, MangaChapterIdentity, MangaChapterResult, MangaLocation, MangaManifest, MangaManifestPage, MangaResourceRequest, MangaProgressState, MangaProgressToken, MangaProgressMapping, MangaAnchorMapping, MangaChapterAnchor } from '../../../common/MangaContracts';

import { mangaTileDecodeHeight, MANGA_FOREGROUND_VIEWPORT_BYTES, MANGA_MAX_TILE_BYTES,
  MANGA_POST_SCALE_ROUNDING_PIXELS, type MangaTileDecodeTarget } from '../../../common/reading/MangaTileGeometry';

export type { MangaChapterWindow, MangaPreparedEntry } from '../../../common/MangaContracts';

export interface MangaMaterializationToken { token: string; chapter: MangaChapterIdentity; manifestVersion: string; intent: 'cache' | 'download'; }

function requireObject(value: unknown, code: string): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(code);
  return value as JsonObject;
}

/** Same Runtime and source/network owner as novel reading. */
export class MangaSessionGateway {
  private readonly runtime: ReadingGatewayRuntime;
  constructor(runtime: ReadingGatewayRuntime) { this.runtime = runtime; }

  async chapter(sourceId: string, bookId: string, chapterIndex: number,
    policy: 'cacheOnly' | 'cacheFirst' | 'refresh', isCurrent: () => boolean,
    expectedManifestVersion?: string, preparationRevision?: number, anchor?: MangaChapterAnchor,
    directoryTargetProof?: ReaderDirectoryTargetProof, priority: 'foreground' | 'background' = 'foreground',
    confirmPay?: ChapterPayDecision, canDispatch?: () => boolean): Promise<MangaChapterResult> {
    this.current(isCurrent);
    if (this.runtime.supportsCoreCapability?.('manga.chapter.v1') !== true) throw new Error('MANGA_CORE_CAPABILITY_REQUIRED');
    const valid = policy === 'cacheOnly' ? undefined : this.runtime.readingEntryPreparations?.()?.captureContentValidity(sourceId, bookId);
    const contentCurrent = (): boolean => isCurrent() && (policy === 'cacheOnly' || valid?.() !== false);
    if (policy !== 'cacheOnly' && !await admitChapterPay('manga', async (): Promise<CacheChapterStatus | undefined> =>
      (await readCacheBookStatus((method, query) => this.request(method, query, contentCurrent, priority), { sourceId, bookId }, false))
        .chapters.find(row => row.index === chapterIndex && (directoryTargetProof === undefined || row.url === directoryTargetProof.url)),
      contentCurrent, policy === 'cacheFirst', confirmPay)) policy = 'cacheOnly';
    const params: JsonObject = { sourceId, bookId, chapterIndex, policy };
    if (expectedManifestVersion !== undefined) params['expectedManifestVersion'] = expectedManifestVersion;
    if (preparationRevision !== undefined) params['preparationRevision'] = preparationRevision;
    if (anchor !== undefined) params['anchor'] = { pageId: anchor.pageId, ordinal: anchor.ordinal };
    if (directoryTargetProof !== undefined) params['directoryTargetProof'] = encodeReaderDirectoryTargetProof(directoryTargetProof);
    const result = await this.request('manga.chapter.get', params, contentCurrent, priority, canDispatch);
    this.current(isCurrent);
    const data = requireObject(result.data, 'MANGA_CHAPTER_INVALID') as unknown as MangaChapterResult;
    return this.validateChapter(data, sourceId, bookId, chapterIndex);
  }

  async entry(sourceId: string, bookId: string, chapterIndex: number | undefined, isCurrent: () => boolean,
    directoryTargetProof?: ReaderDirectoryTargetProof): Promise<MangaPreparedEntry | null> {
    this.current(isCurrent);
    if (this.runtime.supportsCoreCapability?.('manga.entry.v1') !== true) return null;
    const params: JsonObject = { sourceId, bookId };
    if (chapterIndex !== undefined) params['chapterIndex'] = chapterIndex;
    if (directoryTargetProof !== undefined) params['directoryTargetProof'] = encodeReaderDirectoryTargetProof(directoryTargetProof);
    const result = await this.request('manga.entry.get', params, isCurrent);
    this.current(isCurrent);
    const data = requireObject(result.data, 'MANGA_ENTRY_INVALID');
    if (data['entry'] === null) return null;
    const entry = requireObject(data['entry'], 'MANGA_ENTRY_INVALID') as unknown as MangaPreparedEntry;
    this.validateWindow(entry.chapter, sourceId, bookId, chapterIndex);
    if (!Number.isSafeInteger(entry.targetOrdinal) || entry.targetOrdinal < 0 || entry.targetOrdinal >= entry.chapter.totalPages ||
      !entry.chapter.manifest.pages.some(page => page.ordinal === entry.targetOrdinal) || typeof entry.recoveryRequired !== 'boolean') throw new Error('MANGA_ENTRY_INVALID');
    requireObject(entry.progress, 'MANGA_PROGRESS_TOKEN_INVALID');
    this.validateToken(entry.progress.token);
    if (entry.progress.location !== null) {
      this.validateLocation(entry.progress.location);
      if (entry.progress.location.chapter.sourceId !== sourceId || entry.progress.location.chapter.bookId !== bookId ||
        entry.progress.location.progressRevision !== entry.progress.token.revision) throw new Error('MANGA_PROGRESS_IDENTITY_MISMATCH');
    }
    if (entry.progressMapping !== undefined) this.validateMapping(entry.progressMapping, entry.chapter);
    return entry;
  }

  async window(chapter: MangaChapterResult, start: number, limit: number, isCurrent: () => boolean,
    priority: 'foreground' | 'background' = 'foreground'): Promise<MangaChapterWindow> {
    this.current(isCurrent);
    const identity = chapter.manifest.chapter;
    const result = await this.request('manga.pages.window', { sourceId: identity.sourceId, bookId: identity.bookId,
      chapterId: identity.chapterId, manifestVersion: chapter.manifest.manifestVersion, start, limit }, isCurrent, priority);
    this.current(isCurrent);
    const data = requireObject(result.data, 'MANGA_WINDOW_INVALID') as unknown as MangaChapterWindow;
    this.validateWindow(data, identity.sourceId, identity.bookId, chapter.chapterIndex);
    if (data.manifest.chapter.chapterId !== identity.chapterId || data.manifest.manifestVersion !== chapter.manifest.manifestVersion ||
      data.manifest.sourceRuleVersion !== chapter.manifest.sourceRuleVersion || data.manifest.decodeRevision !== chapter.manifest.decodeRevision ||
      data.pageStart !== start || data.manifest.pages.length > limit) throw new Error('MANGA_WINDOW_IDENTITY_MISMATCH');
    return data;
  }

  /** Prepared entries deliberately carry at most 32 page facts. Background
   * preparation obtains the remaining immutable windows from Core; it never
   * reparses a chapter or treats the entry's window as a complete manifest. */
  async fullChapter(chapter: MangaChapterResult, totalPages: number,
    isCurrent: () => boolean, onWindow?: (window: MangaChapterWindow) => void): Promise<MangaChapterResult> {
    this.current(isCurrent);
    if (!Number.isSafeInteger(totalPages) || totalPages < 1 || totalPages > 10000) throw new Error('MANGA_WINDOW_INVALID');
    const pages = new Map<number, MangaManifestPage>();
    const resources = new Map<string, MangaResourceRequest>();
    for (const page of chapter.manifest.pages) pages.set(page.ordinal, page);
    for (const resource of chapter.resources) resources.set(resource.resourceRef, resource);
    for (let start = 0; start < totalPages; start += 32) {
      const limit = Math.min(32, totalPages - start);
      const missing = Array.from({ length: limit }, (_value, index) => start + index).some(index => !pages.has(index));
      if (!missing) continue;
      const window = await this.window(chapter, start, limit, isCurrent, 'background');
      this.current(isCurrent);
      if (window.totalPages !== totalPages || window.manifest.pages.length !== limit) throw new Error('MANGA_WINDOW_INCOMPLETE');
      for (const page of window.manifest.pages) pages.set(page.ordinal, page);
      for (const resource of window.resources) resources.set(resource.resourceRef, resource);
      onWindow?.(window);
    }
    this.current(isCurrent);
    const old = chapter.manifest;
    const manifest: MangaManifest = { chapter: old.chapter, sourceRuleVersion: old.sourceRuleVersion,
      manifestVersion: old.manifestVersion, decodeRevision: old.decodeRevision, displayHints: old.displayHints,
      pages: Array.from(pages.values()).sort((left, right) => left.ordinal - right.ordinal) };
    const complete: MangaChapterResult = { manifest, chapterIndex: chapter.chapterIndex, chapterTitle: chapter.chapterTitle,
      resources: Array.from(resources.values()), cached: chapter.cached, progressMapping: chapter.progressMapping,
      anchorMapping: chapter.anchorMapping };
    if (complete.manifest.pages.length !== totalPages) throw new Error('MANGA_WINDOW_INCOMPLETE');
    return this.validateChapter(complete, chapter.manifest.chapter.sourceId, chapter.manifest.chapter.bookId, chapter.chapterIndex);
  }

  async sessionRuntime(isCurrent: () => boolean): Promise<number> {
    const result = await this.request('manga.session.runtime', {}, isCurrent);
    const data = requireObject(result.data, 'MANGA_SESSION_RUNTIME_INVALID');
    const epoch = data['runtimeEpoch'];
    if (typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch < 1) throw new Error('MANGA_SESSION_RUNTIME_INVALID');
    return Number(epoch);
  }

  async replaceProtection(chapters: MangaChapterIdentity[], sessionEpoch: number, runtimeEpoch: number,
    isCurrent: () => boolean): Promise<void> {
    if (chapters.length > 3 || new Set(chapters.map(chapter => JSON.stringify([chapter.sourceId, chapter.bookId, chapter.chapterId]))).size !== chapters.length) throw new Error('MANGA_SESSION_WINDOW_INVALID');
    const result = await this.request('manga.session.replace', { chapters: chapters as unknown as JsonObject[],
      sessionEpoch, expectedRuntimeEpoch: runtimeEpoch }, isCurrent);
    const data = requireObject(result.data, 'MANGA_SESSION_PROTECTION_INVALID');
    if (data['protected'] !== chapters.length || data['runtimeEpoch'] !== runtimeEpoch) throw new Error('MANGA_SESSION_PROTECTION_INVALID');
  }

  async releaseProtection(sessionEpoch: number, runtimeEpoch: number): Promise<void> {
    const result = await this.runtime.request('manga.session.release', { sessionEpoch, expectedRuntimeEpoch: runtimeEpoch });
    const data = requireObject(result.data, 'MANGA_SESSION_RELEASE_INVALID');
    if (data['released'] !== true) throw new Error('MANGA_SESSION_RELEASE_INVALID');
  }

  async recordRead(chapter: MangaChapterResult, isCurrent: () => boolean): Promise<void> {
    const result = await this.request('manga.cache.recordRead', { chapter: chapter.manifest.chapter as unknown as JsonObject,
      manifestVersion: chapter.manifest.manifestVersion, readAt: Math.floor(Date.now() / 1000) }, isCurrent);
    const data = requireObject(result.data, 'MANGA_CACHE_READ_INVALID');
    if (data['recorded'] !== true) throw new Error('MANGA_CACHE_READ_INVALID');
  }

  async prepareMaterialization(chapter: MangaChapterResult, intent: 'cache' | 'download',
    isCurrent: () => boolean, priority: 'foreground' | 'background' = 'background'): Promise<MangaMaterializationToken> {
    this.current(isCurrent);
    const params: JsonObject = { chapter: chapter.manifest.chapter as unknown as JsonObject,
      manifestVersion: chapter.manifest.manifestVersion, intent };
    // This command acquires a lease. Drain its receipt even if the consumer
    // becomes stale, so the caller can abort that exact token in finally.
    const result = this.runtime.requestBook === undefined ? await this.runtime.request('manga.cache.materialization.prepare', params) :
      await this.runtime.requestBook('manga.cache.materialization.prepare', params, {}, priority);
    const receipt = requireObject(result.data, 'MANGA_MATERIALIZATION_TOKEN_INVALID') as unknown as MangaMaterializationToken;
    if (typeof receipt.token !== 'string' || receipt.token.trim().length === 0 || receipt.intent !== intent ||
      receipt.manifestVersion !== chapter.manifest.manifestVersion || !this.sameChapter(receipt.chapter, chapter.manifest.chapter)) throw new Error('MANGA_MATERIALIZATION_TOKEN_INVALID');
    return receipt;
  }

  async completeMaterialization(receipt: MangaMaterializationToken, resourceRefs: string[], isCurrent: () => boolean): Promise<void> {
    const result = await this.request('manga.cache.materialization.complete', {
      chapter: receipt.chapter as unknown as JsonObject, manifestVersion: receipt.manifestVersion,
      token: receipt.token, resourceRefs }, isCurrent, 'background');
    const data = requireObject(result.data, 'MANGA_MATERIALIZATION_RECEIPT_INVALID');
    if (data['completed'] !== true || data['manifestVersion'] !== receipt.manifestVersion) throw new Error('MANGA_MATERIALIZATION_RECEIPT_INVALID');
  }

  async abortMaterialization(receipt: MangaMaterializationToken): Promise<void> {
    // Release the preparation lease, preserving all successfully acquired bytes.
    const result = await this.runtime.request('manga.cache.materialization.abort', { token: receipt.token });
    const data = requireObject(result.data, 'MANGA_MATERIALIZATION_ABORT_INVALID');
    if (typeof data['aborted'] !== 'boolean') throw new Error('MANGA_MATERIALIZATION_ABORT_INVALID');
  }

  private sameChapter(left: MangaChapterIdentity, right: MangaChapterIdentity): boolean {
    return left !== undefined && left.sourceId === right.sourceId && left.bookId === right.bookId && left.chapterId === right.chapterId;
  }

  private async request(method: string, params: JsonObject, isCurrent: () => boolean,
    priority: 'foreground' | 'background' = 'foreground', canDispatch?: () => boolean): Promise<ReaderCoreResultEvent> {
    this.current(isCurrent);
    const options = { shouldCancel: (): boolean => !isCurrent(), canDispatch };
    const result = this.runtime.requestBook === undefined ? await this.runtime.request(method, params, options) :
      await this.runtime.requestBook(method, params, options, priority);
    this.current(isCurrent);
    return result;
  }

  private validateWindow(data: MangaChapterWindow, sourceId: string, bookId: string, chapterIndex?: number): void {
    if (data === undefined || data === null || !Number.isSafeInteger(data.totalPages) || data.totalPages < 1 || data.totalPages > 10000 ||
      !Number.isSafeInteger(data.pageStart) || data.pageStart < 0 || !Array.isArray(data.manifest?.pages) || data.manifest.pages.length > 32 ||
      data.pageStart + data.manifest.pages.length > data.totalPages || !Number.isSafeInteger(data.chapterIndex) || data.chapterIndex < 0) throw new Error('MANGA_WINDOW_INVALID');
    this.validateChapter(data, sourceId, bookId, chapterIndex ?? data.chapterIndex, data.pageStart);
  }

  validateChapter(data: MangaChapterResult, sourceId: string, bookId: string, chapterIndex: number, pageStart: number = 0): MangaChapterResult {
    if (data === undefined || data === null) throw new Error('MANGA_CHAPTER_INVALID');
    this.validateManifest(data.manifest, pageStart);
    if (data.manifest.chapter.sourceId !== sourceId || data.manifest.chapter.bookId !== bookId ||
      data.chapterIndex !== chapterIndex || !Array.isArray(data.resources) || typeof data.cached !== 'boolean') {
      throw new Error('MANGA_CHAPTER_IDENTITY_MISMATCH');
    }
    const allowedRefs = new Set(data.manifest.pages.map(page => page.resourceRef));
    const refs = new Set<string>();
    for (const resource of data.resources) {
      if (refs.has(resource.resourceRef) || !allowedRefs.has(resource.resourceRef) ||
        typeof resource.request?.url !== 'string' || resource.request.url.length === 0) throw new Error('MANGA_RESOURCE_BINDING_INVALID');
      refs.add(resource.resourceRef);
    }
    if (!data.cached && refs.size !== data.manifest.pages.length) throw new Error('MANGA_RESOURCE_BINDING_INCOMPLETE');
    if (data.progressMapping !== undefined) this.validateMapping(data.progressMapping, data);
    if (data.anchorMapping !== undefined) this.validateAnchorMapping(data.anchorMapping, data);
    return data;
  }

  async progress(sourceId: string, bookId: string, isCurrent: () => boolean): Promise<MangaProgressState> {
    this.current(isCurrent);
    const result = await this.runtime.request('reading.progress.get', { kind: 'manga', sourceId, bookId });
    this.current(isCurrent);
    const data = requireObject(result.data, 'MANGA_PROGRESS_TOKEN_INVALID') as unknown as MangaProgressState;
    this.validateToken(data.token);
    if (data.location !== null) this.validateLocation(data.location);
    if (data.location !== null && (data.location.kind !== 'manga' || data.location.chapter.sourceId !== sourceId ||
      data.location.chapter.bookId !== bookId || data.location.progressRevision !== data.token.revision)) throw new Error('MANGA_PROGRESS_IDENTITY_MISMATCH');
    return data;
  }

  async save(location: MangaLocation, expected: MangaProgressToken, isCurrent: () => boolean): Promise<MangaProgressState> {
    this.current(isCurrent);
    this.validateToken(expected);
    this.validateLocation(location);
    if (!Number.isFinite(location.x) || !Number.isFinite(location.y) || location.x < 0 || location.x > 1 ||
      location.y < 0 || location.y > 1 || location.progressRevision !== expected.revision + 1) throw new Error('MANGA_PROGRESS_INVALID');
    const result = await this.runtime.request('reading.progress.update', {
      kind: 'manga', location: location as unknown as JsonObject, expectedEpoch: expected.epoch, expectedRevision: expected.revision,
    }, { shouldCancel: (): boolean => !isCurrent() });
    this.current(isCurrent);
    const data = requireObject(result.data, 'MANGA_PROGRESS_RECEIPT_INVALID') as unknown as MangaProgressState;
    this.validateToken(data.token);
    if (data.location !== null) this.validateLocation(data.location);
    if (data.location === null || data.token.epoch !== expected.epoch || data.token.revision !== location.progressRevision ||
      data.location.pageId !== location.pageId || data.location.manifestVersion !== location.manifestVersion ||
      data.location.chapter.sourceId !== location.chapter.sourceId || data.location.chapter.bookId !== location.chapter.bookId ||
      data.location.chapter.chapterId !== location.chapter.chapterId || data.location.x !== location.x || data.location.y !== location.y ||
      data.location.pageOrdinalFallback !== location.pageOrdinalFallback || data.location.progressRevision !== location.progressRevision) throw new Error('MANGA_PROGRESS_RECEIPT_INVALID');
    return data;
  }

  private validateManifest(manifest: MangaManifest, pageStart: number = 0): void {
    if (manifest === undefined || typeof manifest.manifestVersion !== 'string' || manifest.manifestVersion.length === 0 ||
      typeof manifest.sourceRuleVersion !== 'string' || manifest.sourceRuleVersion.length === 0 ||
      !this.validIdentity(manifest.chapter) || !['identity-v1', 'bytes-v1'].includes(manifest.decodeRevision) || !Array.isArray(manifest.pages) || manifest.pages.length === 0 || manifest.pages.length > 10000) {
      throw new Error('MANGA_MANIFEST_INVALID');
    }
    const hints = manifest.displayHints;
    if (hints !== undefined && (typeof hints.sourceImageStyle !== 'string' || hints.sourceImageStyle.length > 4096 ||
      (hints.fit !== undefined && !['width', 'contain'].includes(hints.fit)))) throw new Error('MANGA_DISPLAY_HINT_INVALID');
    const ids = new Set<string>();
    manifest.pages.forEach((page, index): void => {
      if (page.ordinal !== index + pageStart || !/^mp1:[0-9a-f]{64}$/.test(page.pageId) || ids.has(page.pageId) ||
        page.resourceRef !== `manga:${page.pageId}`) throw new Error('MANGA_PAGE_IDENTITY_INVALID');
      if (page.identity !== undefined && (!['sourceId', 'request'].includes(page.identity.kind) ||
        !/^[0-9a-f]{64}$/.test(page.identity.value))) throw new Error('MANGA_PAGE_IDENTITY_INVALID');
      ids.add(page.pageId);
    });
  }
  private validateMapping(mapping: MangaProgressMapping, chapter: MangaChapterResult): void {
    if (!Number.isSafeInteger(mapping.progressRevision) || mapping.progressRevision < 1) throw new Error('MANGA_MAPPING_INVALID');
    this.validateAnchorMapping(mapping, chapter);
  }
  private validateAnchorMapping(mapping: MangaAnchorMapping, chapter: MangaChapterResult): void {
    if (!['exact', 'approximate', 'unresolved'].includes(mapping.status) || typeof mapping.reason !== 'string' ||
      typeof mapping.fromManifestVersion !== 'string' || !/^mp1:[0-9a-f]{64}$/.test(mapping.fromPageId)) throw new Error('MANGA_MAPPING_INVALID');
    if (mapping.status === 'exact' && (!Number.isSafeInteger(mapping.targetOrdinal) ||
      !chapter.manifest.pages.some(page => page.ordinal === mapping.targetOrdinal && page.pageId === mapping.targetPageId))) throw new Error('MANGA_MAPPING_INVALID');
    if (mapping.status !== 'exact' && (mapping.targetOrdinal !== undefined || mapping.targetPageId !== undefined)) throw new Error('MANGA_MAPPING_INVALID');
  }
  private validIdentity(chapter: MangaChapterIdentity): boolean {
    return chapter !== undefined && [chapter.sourceId, chapter.bookId, chapter.chapterId]
      .every(value => typeof value === 'string' && value.trim().length > 0);
  }
  private validateLocation(location: MangaLocation): void {
    if (location === undefined || location.kind !== 'manga' || !this.validIdentity(location.chapter) ||
      typeof location.manifestVersion !== 'string' || location.manifestVersion.length === 0 ||
      !/^mp1:[0-9a-f]{64}$/.test(location.pageId) || !Number.isSafeInteger(location.pageOrdinalFallback) ||
      location.pageOrdinalFallback < 0 || !Number.isSafeInteger(location.progressRevision) || location.progressRevision < 1 ||
      !Number.isFinite(location.x) || !Number.isFinite(location.y) || location.x < 0 || location.x > 1 || location.y < 0 || location.y > 1) {
      throw new Error('MANGA_PROGRESS_INVALID');
    }
  }
  private validateToken(token: MangaProgressToken): void {
    if (!Number.isSafeInteger(token?.epoch) || token.epoch <= 0 || !Number.isSafeInteger(token.revision) || token.revision < 0) throw new Error('MANGA_PROGRESS_TOKEN_INVALID');
  }
  private current(isCurrent: () => boolean): void { if (!isCurrent()) throw new Error('MANGA_SESSION_CANCELLED'); }
}


/** Wire projection of Core MangaPageData; requestRule owns AnalyzeUrl semantics. */
export interface MangaResourcePage {
  url: string;
  resourceRef?: string;
  requestRule?: string;
  referrer?: string;
  headers?: Record<string, string>;
}

/** Supplied by the versioned Core chapter owner, never derived from a URL. */
export interface MangaResourceScope {
  sourceRuleVersion: string;
  decodeRevision: string;
  sourceId: string;
  bookId: string;
  chapterIndex: number;
  contentVersion: string;
  chapterUrl: string;
}

/** Manga's resource adapter over the shared transport, disk cache and pixels.
 * Loading one page does not certify a complete or offline chapter. */
export class MangaResourceGateway {
  private readonly runtime: ReadingGatewayRuntime;
  private readonly resources: ReadingImageResourcesPort;
  private displaySessionId: number | undefined;

  constructor(runtime: ReadingGatewayRuntime) {
    this.runtime = runtime;
    this.resources = readingImageResourcesOf(runtime);
  }

  beginDisplaySession(scope: MangaResourceScope, current: () => boolean, preview: boolean = false): void {
    this.endDisplaySession();
    this.assertScope(scope);
    const identity = this.displayScope(scope, preview);
    this.displaySessionId = this.resources.beginMangaDisplaySession(identity, current);
  }

  endDisplaySession(): void {
    const sessionId = this.displaySessionId;
    this.displaySessionId = undefined;
    if (sessionId !== undefined) this.resources.endMangaDisplaySession(sessionId);
  }

  tryAcquirePage(scope: MangaResourceScope, page: MangaResourcePage, current: () => boolean,
    mangaPosition: number = 0, preview: boolean = false): ReadingGatewayImage | undefined {
    this.assertCurrent(current);
    this.assertPage(scope, page);
    const identity = this.displayScope(scope, preview);
    if (page.resourceRef === undefined || this.displaySessionId === undefined) return undefined;
    return this.resources.tryAcquireMangaPreparedImage(this.displaySessionId, identity, page.resourceRef, mangaPosition, current);
  }

  private displayScope(scope: MangaResourceScope, preview: boolean): MangaDisplaySessionScope {
    return { sourceId: scope.sourceId, bookId: scope.bookId, chapterId: scope.chapterUrl,
      contentVersion: scope.contentVersion, sourceRuleVersion: scope.sourceRuleVersion, decodeRevision: scope.decodeRevision, preview };
  }

  async loadPage(scope: MangaResourceScope, page: MangaResourcePage,
    allowNetwork: boolean, isCurrent: () => boolean, mangaPosition?: number, mangaPreview: boolean = false,
    reusePrepared: boolean = true, decodeTarget?: MangaTileDecodeTarget): Promise<ReadingGatewayImage> {
    this.assertCurrent(isCurrent);
    this.assertPage(scope, page);
    const image = await this.resources.loadReadingImage(scope.sourceId, scope.bookId, scope.chapterIndex,
      scope.contentVersion, page.requestRule ?? page.url, scope.chapterUrl, allowNetwork, isCurrent, page.resourceRef, mangaPosition,
      scope.sourceRuleVersion, mangaPreview, scope.decodeRevision,
      reusePrepared && decodeTarget === undefined ? this.displaySessionId : undefined, decodeTarget);
    if (!isCurrent() || image.fileUri.trim().length === 0 || !Number.isFinite(image.width) ||
      !Number.isFinite(image.height) || image.width <= 0 || image.height <= 0) {
      this.release(image);
      throw new Error(isCurrent() ? 'MANGA_RESOURCE_INVALID_IMAGE' : 'MANGA_RESOURCE_CANCELLED');
    }
    return image;
  }

  /** Optional next-chapter work uses the same Runtime owner as foreground and
   * explicit downloads, without a display lease or offline completion receipt. */
  async prefetchPage(scope: MangaResourceScope, page: MangaResourcePage, isCurrent: () => boolean,
    allowNetwork: boolean = true, priority: 'foreground' | 'chapter' | 'background' | 'download' = 'background',
    canDispatch?: () => boolean): Promise<void> {
    this.assertCurrent(isCurrent);
    if (page.resourceRef === undefined || page.resourceRef.length === 0) throw new Error('MANGA_RESOURCE_IDENTITY_INVALID');
    await this.resources.prefetchReadingImage({ sourceId: scope.sourceId, bookId: scope.bookId,
      chapterId: scope.chapterUrl, chapterIndex: scope.chapterIndex, contentVersion: scope.contentVersion, imageUrl: page.requestRule ?? page.url,
      resourceRef: page.resourceRef, baseUrl: scope.chapterUrl, mangaDecodeRevision: scope.decodeRevision }, isCurrent, scope.sourceRuleVersion, allowNetwork, priority, canDispatch);
    this.assertCurrent(isCurrent);
  }

  private assertScope(scope: MangaResourceScope): void {
    if (!['identity-v1', 'bytes-v1'].includes(scope.decodeRevision)) throw new Error('MANGA_CACHE_PROFILE_REQUIRED');
    if (typeof scope.sourceRuleVersion !== 'string' || scope.sourceRuleVersion.trim().length === 0 ||
      scope.sourceId.trim().length === 0 || scope.bookId.trim().length === 0 ||
      scope.contentVersion.trim().length === 0 || scope.chapterUrl.trim().length === 0 ||
      !Number.isSafeInteger(scope.chapterIndex) || scope.chapterIndex < 0) {
      throw new Error('MANGA_RESOURCE_IDENTITY_INVALID');
    }
  }

  private assertPage(scope: MangaResourceScope, page: MangaResourcePage): void {
    this.assertScope(scope);
    if (page.url.trim().length === 0) throw new Error('MANGA_RESOURCE_IDENTITY_INVALID');
    const requestRule = page.requestRule;
    if (requestRule !== undefined && requestRule.trim().length === 0) throw new Error('MANGA_REQUEST_RULE_INVALID');
    // Old Core descriptors cannot silently discard their explicit per-page
    // metadata. The new Core normalizes it into the requestRule as well.
    if (requestRule === undefined &&
      (page.referrer !== undefined || (page.headers !== undefined && Object.keys(page.headers).length > 0))) {
      throw new Error('MANGA_REQUEST_RULE_REQUIRED');
    }
  }

  release(image: ReadingGatewayImage): void {
    this.resources.releaseReadingImage(image.fileUri, image.pixelMap);
  }

  private assertCurrent(isCurrent: () => boolean): void {
    if (!isCurrent()) throw new Error('MANGA_RESOURCE_CANCELLED');
  }
}

function mangaScope(chapter: MangaChapterResult): MangaResourceScope {
  const manifest = chapter.manifest;
  return { sourceId: manifest.chapter.sourceId, bookId: manifest.chapter.bookId, chapterUrl: manifest.chapter.chapterId,
    chapterIndex: chapter.chapterIndex, contentVersion: manifest.manifestVersion, sourceRuleVersion: manifest.sourceRuleVersion,
    decodeRevision: manifest.decodeRevision };
}

function mangaDescriptor(page: MangaManifestPage, descriptor?: MangaResourceRequest): MangaResourcePage {
  const request = descriptor?.request;
  return { resourceRef: page.resourceRef, url: request?.url ?? page.resourceRef, requestRule: request?.requestRule,
    referrer: request?.referrer, headers: request?.headers };
}

function requireCurrent(current: () => boolean): void {
  if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
}

function sameMangaPageIdentity(
  left: MangaManifestPage['identity'],
  right: MangaManifestPage['identity'],
): boolean {
  return left !== undefined && right !== undefined && left.kind === right.kind && left.value === right.value;
}

function isEquivalentMangaDescriptorRenewal(
  oldChapter: MangaChapterResult,
  oldPages: readonly MangaManifestPage[],
  renewed: MangaChapterResult,
  expectedTotal: number,
): boolean {
  const oldManifest = oldChapter.manifest;
  const nextManifest = renewed.manifest;
  if (nextManifest.chapter.sourceId !== oldManifest.chapter.sourceId ||
    nextManifest.chapter.bookId !== oldManifest.chapter.bookId ||
    nextManifest.chapter.chapterId !== oldManifest.chapter.chapterId ||
    nextManifest.sourceRuleVersion !== oldManifest.sourceRuleVersion ||
    nextManifest.decodeRevision !== oldManifest.decodeRevision ||
    oldPages.length !== expectedTotal ||
    nextManifest.pages.length !== expectedTotal) {
    return false;
  }
  const resourceRefs = new Set(renewed.resources.map(item => item.resourceRef));
  for (let ordinal = 0; ordinal < expectedTotal; ordinal++) {
    const oldPage = oldPages[ordinal];
    const nextPage = nextManifest.pages[ordinal];
    if (oldPage === undefined || nextPage === undefined ||
      oldPage.ordinal !== ordinal || nextPage.ordinal !== ordinal ||
      !sameMangaPageIdentity(oldPage.identity, nextPage.identity) ||
      !resourceRefs.has(nextPage.resourceRef)) {
      return false;
    }
  }
  return true;
}

interface MangaProtectedChapter {
  chapter: MangaChapterResult;
  total: number;
  allowNetwork: boolean;
  current: () => boolean;
  started: boolean;
  completed: boolean;
  optionalPaused: boolean;
}

export class MangaChapterPreparationCoordinator {
  private static readonly owners: WeakMap<ReadingGatewayRuntime, MangaChapterPreparationCoordinator> = new WeakMap();
  private static readonly epochs: number[] = [0];
  private readonly runtime: ReadingGatewayRuntime;
  private readonly images: ReadingImageResourcesPort;
  private readonly preparations: ReadingEntryPreparationsPort;
  private readonly gateway: MangaSessionGateway;
  private readonly resources: MangaResourceGateway;
  private readonly lane: AsyncSerialLane = new AsyncSerialLane();
  private readonly cacheJobs: Map<string, { entry: MangaProtectedChapter; promise: Promise<void>; cancelled: boolean }> =
    new Map<string, { entry: MangaProtectedChapter; promise: Promise<void>; cancelled: boolean }>();
  private readonly drainingCacheJobs: Set<Promise<void>> = new Set<Promise<void>>();
  private history: MangaProtectedChapter[] = [];
  private sessionEpoch: number = 0;
  private runtimeEpoch: number | undefined;
  private generation: number = 0;
  private readingActive: boolean = false;
  private active: MangaProtectedChapter | undefined;
  private foregroundRetry: (() => void) | undefined;

  static forRuntime(runtime: ReadingGatewayRuntime): MangaChapterPreparationCoordinator {
    const existing = this.owners.get(runtime);
    if (existing !== undefined) return existing;
    const owner = new MangaChapterPreparationCoordinator(runtime);
    this.owners.set(runtime, owner);
    return owner;
  }

  private constructor(runtime: ReadingGatewayRuntime) {
    this.runtime = runtime;
    this.images = readingImageResourcesOf(runtime);
    this.preparations = readingEntryPreparationsOf(runtime);
    this.gateway = new MangaSessionGateway(runtime);
    this.resources = new MangaResourceGateway(runtime);
    registerLibraryActivationCacheReset((): void => {
      this.history = [];
      this.active = undefined;
      this.runtimeEpoch = undefined;
      this.sessionEpoch = 0;
      this.generation += 1;
      this.cacheJobs.clear();
      this.drainingCacheJobs.clear();
    }, runtime);
  }

  async activate(chapter: MangaChapterResult, total: number, contentCurrent: () => boolean,
    allowNetwork: boolean, admitted: () => boolean): Promise<MangaChapterResult> {
    const generation = this.generation;
    const current = (): boolean => generation === this.generation && admitted() && contentCurrent();
    return this.lane.enqueue(async (): Promise<MangaChapterResult> => {
      requireCurrent(current);
      if (this.runtimeEpoch === undefined) {
        const epoch = await this.gateway.sessionRuntime(current);
        requireCurrent(current);
        this.runtimeEpoch = epoch;
        MangaChapterPreparationCoordinator.epochs[0] = Math.max(MangaChapterPreparationCoordinator.epochs[0] + 1, Date.now() * 1024);
        this.sessionEpoch = MangaChapterPreparationCoordinator.epochs[0];
      }
      const existing = this.history.find(item => item.current() &&
        item.chapter.manifest.chapter.sourceId === chapter.manifest.chapter.sourceId &&
        item.chapter.manifest.chapter.bookId === chapter.manifest.chapter.bookId &&
        item.chapter.manifest.chapter.chapterId === chapter.manifest.chapter.chapterId &&
        item.chapter.manifest.manifestVersion === chapter.manifest.manifestVersion &&
        item.chapter.manifest.decodeRevision === chapter.manifest.decodeRevision);
      const protectedChapter: MangaProtectedChapter = existing ?? {
        chapter, total, allowNetwork, current: contentCurrent, started: false, completed: false, optionalPaused: false,
      };
      const proposed = [protectedChapter].concat(this.history.filter(item => item.current() &&
        !(item.chapter.manifest.chapter.sourceId === chapter.manifest.chapter.sourceId &&
          item.chapter.manifest.chapter.bookId === chapter.manifest.chapter.bookId &&
          item.chapter.manifest.chapter.chapterId === chapter.manifest.chapter.chapterId))).slice(0, 3);
      const sessionEpoch = this.sessionEpoch;
      const runtimeEpoch = this.runtimeEpoch;
      const previousProtection = this.history.filter(item => item.current()).map(item => item.chapter.manifest.chapter);
      await this.gateway.replaceProtection(proposed.map(item => item.chapter.manifest.chapter), sessionEpoch, runtimeEpoch, current);
      try {
        const first = chapter.manifest.pages[0].ordinal;
        const proof = await this.gateway.window(chapter, first, Math.min(32, total - first), current);
        if (proof.totalPages !== total) throw new Error('MANGA_SESSION_CONTENT_CHANGED');
        requireCurrent(current);
      } catch (error) {
        const sameOwner = (): boolean => generation === this.generation &&
          this.runtimeEpoch === runtimeEpoch && this.sessionEpoch === sessionEpoch;
        if (sameOwner()) {
          try {
            if (previousProtection.length > 0) {
              await this.gateway.replaceProtection(previousProtection, sessionEpoch, runtimeEpoch, sameOwner);
            } else {
              await this.gateway.releaseProtection(sessionEpoch, runtimeEpoch);
            }
          } catch (rollbackError) {
            console.warn('MangaChapterPreparationCoordinator protection rollback failed', rollbackError);
          }
        }
        throw error;
      }
      protectedChapter.chapter = chapter;
      protectedChapter.current = contentCurrent;
      protectedChapter.total = total;
      protectedChapter.allowNetwork = protectedChapter.allowNetwork || allowNetwork;
      protectedChapter.optionalPaused = false;
      this.readingActive = true;
      this.active = protectedChapter;
      this.history = proposed;
      this.foregroundRetry = (): void => { this.resumeWindow(); };
      return chapter;
    });
  }

  private isInWindow(entry: MangaProtectedChapter): boolean {
    return this.readingActive && entry.current() && this.history.includes(entry) &&
      !entry.optionalPaused && this.preparations.isMangaPreparationForeground();
  }

  private priorityOf(entry: MangaProtectedChapter): 'chapter' | 'background' {
    return this.active === entry ? 'chapter' : 'background';
  }

  private launchEntry(entry: MangaProtectedChapter): void {
    if (!entry.allowNetwork || entry.completed || !this.isInWindow(entry)) return;
    const valid = (): boolean => this.isInWindow(entry);
    const modeOf = (): 'chapter' | 'background' => this.priorityOf(entry);
    void this.prepareCache(entry, valid, modeOf, (): void => {
      entry.completed = true;
    }).catch((): void => {});
  }

  private resumeWindow(): void {
    if (!this.readingActive || !this.preparations.isMangaPreparationForeground()) return;
    if (this.active !== undefined && this.active.started) this.launchEntry(this.active);
    for (const entry of this.history) {
      if (entry !== this.active && entry.started) this.launchEntry(entry);
    }
  }

  leaveCurrent(chapter: MangaChapterResult): void {
    if (this.active?.chapter === chapter) {
      this.active = undefined;
    }
  }

  startCurrent(chapter: MangaChapterResult): void {
    if (this.active?.chapter === chapter) {
      this.active.started = true;
      this.launchEntry(this.active);
    }
  }
  networkChanged(): void { this.foregroundRetry?.(); }
  trimOptionalAdjacentPreparation(): void {
    for (const entry of this.history) {
      if (entry !== this.active) {
        entry.optionalPaused = true;
        this.cacheJobs.forEach((job): void => {
          if (job.entry === entry) job.cancelled = true;
        });
      }
    }
  }

  async recordVisible(chapter: MangaChapterResult, current: () => boolean): Promise<void> {
    if (this.active?.chapter === chapter) await this.gateway.recordRead(chapter, current);
  }

  private prepareCache(entry: MangaProtectedChapter, current: () => boolean,
    modeOf: () => 'chapter' | 'background', onComplete: () => void): Promise<void> {
    const scope = mangaScope(entry.chapter);
    const key = JSON.stringify([scope.sourceId, scope.bookId, scope.chapterUrl, scope.contentVersion, scope.decodeRevision]);
    const existing = this.cacheJobs.get(key);
    if (existing !== undefined && !existing.cancelled && this.isInWindow(existing.entry)) return existing.promise;
    if (existing !== undefined) {
      existing.cancelled = true;
      const draining = existing.promise.catch((): void => {});
      this.drainingCacheJobs.add(draining);
      const releaseDraining = (): void => { this.drainingCacheJobs.delete(draining); };
      void draining.then(releaseDraining, releaseDraining);
    }
    const job: { entry: MangaProtectedChapter; promise: Promise<void>; cancelled: boolean } = {
      entry,
      promise: Promise.resolve(),
      cancelled: false,
    };
    const jobCurrent = (): boolean => !job.cancelled && this.cacheJobs.get(key) === job && current();
    // Publish job identity BEFORE calling start() so synchronous requireCurrent(jobCurrent) succeeds.
    this.cacheJobs.set(key, job);
    const start = (): Promise<void> => this.materialize(
      entry.chapter,
      entry.total,
      'cache',
      jobCurrent,
      modeOf,
      (): void => {
        if (jobCurrent()) onComplete();
      },
    );
    // Start the replacement job immediately while isolating the old cancelled job via
    // job-level currentness so old.abort never clobbers cacheJobs or invokes onComplete.
    const promise = start();
    job.promise = promise;
    const clear = (): void => { if (this.cacheJobs.get(key) === job) this.cacheJobs.delete(key); };
    void promise.then(clear, clear);
    return promise;
  }

  async prepareDownload(chapter: MangaChapterResult, total: number, current: () => boolean): Promise<void> {
    await this.materialize(chapter, total, 'download', current);
  }

  // Keep the outer chapter receipt while paused, but wait outside the image slot.
  // Only retry a request explicitly refused before dispatch by this visibility gate.
  private async runPageWork<T>(intent: 'cache' | 'download', current: () => boolean, ensureLease: () => Promise<void>,
    run: (canDispatch?: () => boolean) => Promise<T>): Promise<T> {
    const work = readerForegroundWork(this.runtime);
    for (;;) {
      if (intent === 'download' && !work.isForeground() && !await work.waitForForeground(current))
        throw new Error('MANGA_SESSION_CANCELLED');
      requireCurrent(current);
      await ensureLease();
      if (intent === 'cache') return run();
      let deferred = false;
      const canDispatch = (): boolean => {
        if (work.isForeground()) return true;
        deferred = true;
        return false;
      };
      if (!canDispatch()) continue;
      try { return await run(canDispatch); }
      catch (error) {
        if (!deferred || !(error instanceof BookRequestNotDispatchedError)) throw error;
      }
    }
  }

  private async materialize(chapter: MangaChapterResult, total: number, intent: 'cache' | 'download',
    current: () => boolean, modeOf?: () => 'chapter' | 'background', onComplete?: () => void): Promise<void> {
    requireCurrent(current);
    let leaseChapter = chapter;
    let token: MangaMaterializationToken | undefined;
    let acquiredAt = 0;
    const pendingAborts = new Set<MangaMaterializationToken>();
    let lastLeaseAbortError: unknown;
    const ensureLease = async (): Promise<void> => {
      if (token !== undefined && token.manifestVersion === leaseChapter.manifest.manifestVersion &&
        Date.now() >= acquiredAt && Date.now() - acquiredAt < 240000) return;
      const previous = token;
      const next = await this.gateway.prepareMaterialization(leaseChapter, intent, current);
      token = next;
      acquiredAt = Date.now();
      if (previous !== undefined) {
        pendingAborts.add(previous);
        try {
          await this.gateway.abortMaterialization(previous);
        } catch (abortError) {
          lastLeaseAbortError = abortError;
          throw abortError;
        }
        pendingAborts.delete(previous);
      }
      requireCurrent(current);
    };
    let failed = false;
    try {
      await ensureLease();
      const buildIdentity = (s: MangaResourceScope): ReadingGatewayImageChapterIdentity => ({
        sourceId: s.sourceId, bookId: s.bookId, chapterIndex: s.chapterIndex,
        chapterId: s.chapterUrl, contentVersion: s.contentVersion, mangaDecodeRevision: s.decodeRevision,
      });
      let complete = await this.gateway.fullChapter(chapter, total, current);
      let scope = mangaScope(complete);
      let identity: ReadingGatewayImageChapterIdentity = buildIdentity(scope);
      const resources: ReadingGatewayImageCacheIdentity[] = [];
      let descriptorsRenewed = false;
      const resolveMode = (): 'chapter' | 'background' | 'download' =>
        intent === 'download' ? 'download' : (modeOf?.() ?? 'chapter');
      for (let pageIndex = 0; pageIndex < complete.manifest.pages.length; pageIndex++) {
        const page = complete.manifest.pages[pageIndex];
        let request = complete.resources.find(item => item.resourceRef === page.resourceRef);
        let descriptor = mangaDescriptor(page, request);
        const prefetch = (canDispatch?: () => boolean): Promise<void> =>
          this.resources.prefetchPage(scope, descriptor, current, request !== undefined, resolveMode(), canDispatch);
        try {
          await this.runPageWork(intent, current, ensureLease, prefetch);
        } catch (error) {
          if (error === lastLeaseAbortError || !current() || request !== undefined || !complete.cached || descriptorsRenewed) {
            throw error;
          }
          descriptorsRenewed = true;
          const renewed = await this.runPageWork(intent, current, ensureLease, canDispatch =>
            this.gateway.chapter(scope.sourceId, scope.bookId, scope.chapterIndex, 'refresh',
              current, complete.manifest.manifestVersion, undefined, undefined, undefined, 'background', undefined, canDispatch));
          if (renewed.manifest.manifestVersion !== complete.manifest.manifestVersion) {
            if (!isEquivalentMangaDescriptorRenewal(complete, complete.manifest.pages, renewed, total)) {
              throw new Error('MANGA_SESSION_CONTENT_CHANGED');
            }
            complete = await this.gateway.fullChapter(renewed, total, current);
            leaseChapter = complete;
            scope = mangaScope(complete);
            identity = buildIdentity(scope);
            resources.length = 0;
            await ensureLease();
            pageIndex = -1;
            continue;
          }
          complete = await this.gateway.fullChapter(renewed, total, current);
          request = complete.resources.find(item => item.resourceRef === page.resourceRef);
          descriptor = mangaDescriptor(page, request);
          await this.runPageWork(intent, current, ensureLease, prefetch);
        }
        resources.push({ sourceId: identity.sourceId, bookId: identity.bookId, chapterIndex: identity.chapterIndex,
          chapterId: identity.chapterId, contentVersion: identity.contentVersion, mangaDecodeRevision: identity.mangaDecodeRevision,
          imageUrl: descriptor.requestRule ?? descriptor.url, baseUrl: scope.chapterUrl, resourceRef: page.resourceRef });
      }
      await this.images.markOfflineImageChapterComplete(identity, resources, current);
      if (!await this.images.isOfflineImageChapterComplete(identity, true, current)) throw new Error('MANGA_CHAPTER_HOST_INCOMPLETE');
      await ensureLease();
      if (token === undefined) throw new Error('MANGA_MATERIALIZATION_TOKEN_INVALID');
      await this.gateway.completeMaterialization(token, complete.manifest.pages.map(page => page.resourceRef), current);
      token = undefined;
      onComplete?.();
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      const toAbort = Array.from(pendingAborts);
      if (token !== undefined) {
        toAbort.push(token);
        token = undefined;
      }
      let firstAbortError: unknown;
      for (const item of toAbort) {
        try {
          await this.gateway.abortMaterialization(item);
          pendingAborts.delete(item);
        } catch (abortError) {
          firstAbortError ??= abortError;
        }
      }
      if (!failed && firstAbortError !== undefined) throw firstAbortError;
    }
  }

  async close(): Promise<void> {
    // Advance generation synchronously so any in-flight activate() rollback sees
    // it has been superseded by close() before this job enters the serial lane.
    const closeGeneration = ++this.generation;
    await this.lane.enqueue(async (): Promise<void> => {
      const prevReadingActive = this.readingActive;
      const prevActive = this.active;
      const prevForegroundRetry = this.foregroundRetry;
      this.readingActive = false;
      this.active = undefined;
      this.foregroundRetry = undefined;
      const epoch = this.runtimeEpoch;
      const jobs: Promise<void>[] = Array.from(this.cacheJobs.values()).map(job => job.promise.catch((): void => {}));
      this.drainingCacheJobs.forEach((promise: Promise<void>): void => { jobs.push(promise); });
      await Promise.all(jobs);
      if (epoch !== undefined) {
        try {
          await this.gateway.releaseProtection(this.sessionEpoch, epoch);
        } catch (error) {
          // Release failed: keep runtimeEpoch and history, and restore active reading state
          // unless a newer activation/close has superseded this close attempt.
          if (this.generation === closeGeneration) {
            this.readingActive = prevReadingActive;
            this.active = prevActive;
            this.foregroundRetry = prevForegroundRetry;
          }
          throw error;
        }
      }
      // Only commit teardown of runtimeEpoch and history after releaseProtection succeeds.
      if (this.generation === closeGeneration) {
        this.runtimeEpoch = undefined;
        this.history = [];
      }
    });
  }
}

export interface MangaTileRequest {
  ordinal: number;
  tileIndex: number;
  decodeWidth?: number;
  decodeHeightLimit?: number;
}
export interface MangaTile extends MangaTileRequest { image?: ReadingGatewayImage; error?: string; }
export interface MangaVisiblePage { ordinal: number; pageId: string; status: 'pending' | 'ready' | 'failed'; error?: string; }
export interface MangaPageGeometry { width: number; height: number; tileHeight: number; }
export interface MangaResolvedPageResource {
  readonly identity: ReadingGatewayImageCacheIdentity;
  readonly sourceRuleVersion: string;
  readonly hasNetworkRequest: boolean;
}
interface MangaKeptTile { owner: MangaRetainedTileCache; key: string; tile: MangaTile; bytes: number; }
interface MangaRetainedScope { tiles: Set<MangaKeptTile>; limit: number; }

/** Reusable inactive tiles share memory pressure. The controller owns the live viewport. */
export class MangaRetainedTileCache {
  private static readonly scopes = new WeakMap<object, MangaRetainedScope>();
  private readonly scopeState: MangaRetainedScope;
  private get retained(): Set<MangaKeptTile> { return this.scopeState.tiles; }
  private readonly release: (tile: MangaTile) => void;
  constructor(release: (tile: MangaTile) => void, scope?: object) {
    this.release = release;
    const existing = scope !== undefined ? MangaRetainedTileCache.scopes.get(scope) : undefined;
    this.scopeState = existing ?? { tiles: new Set<MangaKeptTile>(), limit: 1 };
    if (scope !== undefined && existing === undefined) MangaRetainedTileCache.scopes.set(scope, this.scopeState);
  }

  static setMemoryBudget(level: 'normal' | 'low' | 'critical', scope: object): void {
    const limit = level === 'critical' ? 4 : level === 'low' ? 2 : 1;
    let entry = this.scopes.get(scope);
    if (entry === undefined) {
      entry = { tiles: new Set<MangaKeptTile>(), limit };
      this.scopes.set(scope, entry);
    } else {
      entry.limit = limit;
    }
    this.trim(entry);
  }

  static trimUnprotectedAll(scope: object): void {
    const entry = this.scopes.get(scope);
    if (entry !== undefined) for (const tile of entry.tiles) this.drop(entry.tiles, tile);
  }

  private static drop(retained: Set<MangaKeptTile>, entry: MangaKeptTile): void {
    if (retained.delete(entry)) entry.owner.release(entry.tile);
  }

  private static trim(scopeState: MangaRetainedScope): void {
    const retained = scopeState.tiles;
    const limit = scopeState.limit;
    let bytes = Array.from(retained).reduce((sum, entry) => sum + entry.bytes, 0);
    for (const entry of retained) {
      if (retained.size <= 64 / limit && bytes <= 96 * 1024 * 1024 / limit) return;
      bytes -= entry.bytes;
      this.drop(retained, entry);
    }
  }

  keep(key: string, tile: MangaTile): void {
    const previous = this.take(key);
    if (previous !== undefined) this.release(previous);
    if (tile.image === undefined) return;
    const bytes = tile.image.width * tile.image.height * 4;
    this.retained.add({ owner: this, key, tile, bytes });
    MangaRetainedTileCache.trim(this.scopeState);
  }

  take(key: string): MangaTile | undefined {
    for (const entry of this.retained) {
      if (entry.owner !== this || entry.key !== key) continue;
      this.retained.delete(entry);
      return entry.tile;
    }
    return undefined;
  }

  clear(): void {
    for (const entry of this.retained) if (entry.owner === this) MangaRetainedTileCache.drop(this.retained, entry);
  }
}

interface MangaProgressWork { lane: AsyncSerialLane; pending: number; }
const MANGA_MAX_OUTPUT_DIMENSION = 4096;
const MANGA_MAX_WEBP_OUTPUT_DIMENSION = MANGA_MAX_OUTPUT_DIMENSION - MANGA_POST_SCALE_ROUNDING_PIXELS;

interface MangaReplacement { chapter: MangaChapterResult; progress: MangaProgressState; priorRequiresRecovery: boolean; }
interface MangaTileAttempt extends MangaTile { pending?: Promise<void>; }

/** One immutable chapter, a compare-and-set cursor and the native viewport's leases. */
export class MangaSessionController {
  private static readonly progressLanes: WeakMap<ReadingGatewayRuntime, Map<string, MangaProgressWork>> = new WeakMap();
  private readonly runtime: ReadingGatewayRuntime;
  private readonly gateway: MangaSessionGateway;
  private readonly resources: MangaResourceGateway;
  private readonly preparation: MangaChapterPreparationCoordinator | undefined;
  private readonly preparations: ReadingEntryPreparationsPort | undefined;
  private readonly retained: MangaRetainedTileCache;
  private readonly facts: Map<number, MangaManifestPage> = new Map<number, MangaManifestPage>();
  private readonly requests: Map<string, MangaResourceRequest> = new Map<string, MangaResourceRequest>();
  private readonly active: Map<string, MangaTileAttempt> = new Map<string, MangaTileAttempt>();
  private readonly inflight: Map<string, MangaTileAttempt> = new Map<string, MangaTileAttempt>();
  private readonly geometries: Map<number, MangaPageGeometry> = new Map<number, MangaPageGeometry>();
  private native: Set<string> = new Set<string>();
  private wanted: Map<string, MangaTileRequest> = new Map<string, MangaTileRequest>();
  private loadingWindow: Promise<void> | undefined;
  private adjacentViewport: boolean = false;
  private generation: number = 0;
  private pageGeneration: number = 0;
  private network: boolean = true;
  private chapterData: MangaChapterResult | undefined;
  private total: number = 0;
  private ordinal: number = 0;
  private progress: MangaProgressState | undefined;
  private restored: MangaLocation | null = null;
  private pendingReplacement: MangaReplacement | undefined;
  private renewedHead: MangaChapterResult | undefined;
  private readonly renewedBindings: Map<string, { scope: MangaResourceScope; page: MangaResourcePage; request: MangaResourceRequest }> = new Map();
  private descriptorRenewalGeneration: number = -1;
  private descriptorRenewalPromise: Promise<MangaChapterResult> | undefined;
  private requiresRecovery: boolean = false;
  private contentCurrent: () => boolean = (): boolean => false;
  private candidateCurrent: (() => boolean) | undefined;
  private confirmedChapter: MangaChapterResult | undefined;
  private disposeActivationReset: (() => void) | undefined;
  onChange: (() => void) | undefined;

  constructor(runtime: ReadingGatewayRuntime) {
    this.runtime = runtime;
    this.gateway = new MangaSessionGateway(runtime);
    this.resources = new MangaResourceGateway(runtime);
    this.preparation = runtime.requestBook === undefined ? undefined : MangaChapterPreparationCoordinator.forRuntime(runtime);
    this.preparations = runtime.requestBook === undefined ? undefined : readingEntryPreparationsOf(runtime);
    this.retained = new MangaRetainedTileCache((tile: MangaTile): void => {
      if (tile.image !== undefined) this.resources.release(tile.image);
    }, runtime);
    this.disposeActivationReset = registerLibraryActivationCacheReset((): void => {
      this.releaseView();
      MangaRetainedTileCache.trimUnprotectedAll(runtime);
    }, runtime);
  }

  get chapter(): MangaChapterResult | undefined { return this.chapterData; }
  get displayedOrdinal(): number { return this.ordinal; }
  get totalPages(): number { return this.total; }
  get savedLocation(): MangaLocation | null { return this.restored; }
  get recoveryRequired(): boolean { return this.requiresRecovery; }
  get replacementRecoveryRequired(): boolean { return this.pendingReplacement !== undefined; }
  get pendingReplacementPages(): MangaManifestPage[] {
    return this.pendingReplacement?.chapter.manifest.pages.slice() ?? [];
  }
  displayHints(): MangaDisplayHints | undefined { return this.chapterData?.manifest.displayHints; }
  pageGeometry(ordinal: number): MangaPageGeometry | undefined { return this.geometries.get(ordinal); }
  hasPageFact(ordinal: number): boolean { return this.facts.has(ordinal); }
  viewportTileBudget(): number { return this.adjacentViewport ? MANGA_MAX_TILE_BYTES : MANGA_FOREGROUND_VIEWPORT_BYTES; }
  completeViewportHandoff(): void { this.adjacentViewport = false; }

  /** Updates the active page cursor during vertical continuous scroll without retiring sibling tiles. */
  setContinuousOrdinal(ordinal: number): void {
    if (this.chapterData === undefined || !Number.isSafeInteger(ordinal) || ordinal < 0 || ordinal >= this.total ||
      !this.facts.has(ordinal) || this.ordinal === ordinal) {
      return;
    }
    this.ordinal = ordinal;
  }

  /** Moves displayedOrdinal in continuous flow without clearing sibling active/native tiles. */
  async focusContinuousPage(ordinal: number): Promise<void> {
    const chapter = this.chapterData;
    if (chapter === undefined || !Number.isSafeInteger(ordinal) || ordinal < 0 || ordinal >= this.total) {
      throw new Error('MANGA_PAGE_OUT_OF_RANGE');
    }
    const generation = this.generation, selection = ++this.pageGeneration;
    const current = (): boolean => generation === this.generation && selection === this.pageGeneration &&
      this.contentCurrent() && this.candidateCurrent?.() !== false;
    requireCurrent(current);
    if (!this.facts.has(ordinal)) {
      const window = await this.gateway.window(chapter, ordinal, Math.min(12, this.total - ordinal), current);
      if (window.totalPages !== this.total) throw new Error('MANGA_SESSION_CONTENT_CHANGED');
      this.admit(window);
    }
    requireCurrent(current);
    this.ordinal = ordinal;
    if (this.pendingReplacement === undefined) this.requiresRecovery = false;
    this.onChange?.();
  }

  /** Resolves a page's save/cache identity, preferring any admitted M03 descriptor renewal binding. */
  resolvePageResourceIdentity(ordinal: number, fallbackPage?: MangaManifestPage,
    fallbackRequest?: MangaResourceRequest): MangaResolvedPageResource | undefined {
    const chapter = this.chapterData;
    if (chapter === undefined) return undefined;
    const fact = this.facts.get(ordinal) ?? fallbackPage;
    if (fact === undefined) return undefined;
    const renewedBinding = this.renewedBindings.get(fact.resourceRef);
    if (renewedBinding !== undefined) {
      return {
        identity: {
          sourceId: renewedBinding.scope.sourceId,
          bookId: renewedBinding.scope.bookId,
          chapterIndex: renewedBinding.scope.chapterIndex,
          chapterId: renewedBinding.scope.chapterUrl,
          contentVersion: renewedBinding.scope.contentVersion,
          mangaDecodeRevision: renewedBinding.scope.decodeRevision,
          imageUrl: renewedBinding.page.requestRule ?? renewedBinding.page.url,
          resourceRef: renewedBinding.page.resourceRef,
          baseUrl: renewedBinding.scope.chapterUrl,
        },
        sourceRuleVersion: this.renewedHead?.manifest.sourceRuleVersion ?? renewedBinding.scope.sourceRuleVersion,
        hasNetworkRequest: true,
      };
    }
    const renewedHead = this.renewedHead;
    const useRenewedHead = renewedHead !== undefined &&
      renewedHead.manifest.manifestVersion !== chapter.manifest.manifestVersion &&
      renewedHead.manifest.pages.some(item => item.ordinal === ordinal);
    const baseChapter = useRenewedHead ? renewedHead : chapter;
    const basePage = baseChapter.manifest.pages.find(item => item.ordinal === ordinal) ?? fact;
    const request = useRenewedHead
      ? baseChapter.resources.find(item => item.resourceRef === basePage.resourceRef)
      : (this.requests.get(basePage.resourceRef) ?? fallbackRequest ??
        chapter.resources.find(item => item.resourceRef === basePage.resourceRef));
    const scope = mangaScope(baseChapter);
    return {
      identity: {
        sourceId: scope.sourceId,
        bookId: scope.bookId,
        chapterIndex: scope.chapterIndex,
        chapterId: scope.chapterUrl,
        contentVersion: scope.contentVersion,
        mangaDecodeRevision: scope.decodeRevision,
        imageUrl: request?.request.requestRule ?? request?.request.url ?? basePage.resourceRef,
        resourceRef: basePage.resourceRef,
        baseUrl: scope.chapterUrl,
      },
      sourceRuleVersion: scope.sourceRuleVersion,
      hasNetworkRequest: request !== undefined,
    };
  }

  /** Fetches missing page-manifest facts for upcoming pages entering the continuous viewport. */
  async ensurePageFacts(startOrdinal: number, count: number = 12): Promise<boolean> {
    const chapter = this.chapterData;
    if (chapter === undefined || this.total <= 0) return false;
    const first = Math.max(0, Math.min(this.total - 1, Math.floor(startOrdinal)));
    const end = Math.min(this.total, first + Math.max(1, Math.floor(count)));
    let missingStart = -1;
    for (let index = first; index < end; index += 1) {
      if (!this.facts.has(index)) {
        missingStart = index;
        break;
      }
    }
    if (missingStart < 0) return false;
    const generation = this.generation;
    const current = (): boolean => generation === this.generation && this.contentCurrent() && this.candidateCurrent?.() !== false;
    const limit = Math.min(32, this.total - missingStart);
    const window = await this.gateway.window(chapter, missingStart, limit, current);
    requireCurrent(current);
    if (window.totalPages !== this.total) throw new Error('MANGA_SESSION_CONTENT_CHANGED');
    this.admit(window);
    this.onChange?.();
    return true;
  }

  tile(ordinal: number, tileIndex: number): MangaTile | undefined {
    return this.active.get(this.key(ordinal, tileIndex));
  }

  visiblePages(): MangaVisiblePage[] {
    const first = this.tile(this.ordinal, 0);
    const fact = this.facts.get(this.ordinal);
    if (fact === undefined || first === undefined) return [];
    return [{ ordinal: this.ordinal, pageId: fact.pageId, status: first.error !== undefined ? 'failed' :
      first.image === undefined ? 'pending' : 'ready', error: first.error }];
  }

  private key(ordinal: number, tileIndex: number): string { return `${ordinal}:${tileIndex}`; }

  async open(sourceId: string, bookId: string, chapterIndex: number, offline: boolean = false, resume: boolean = false,
    directoryProof?: ReaderDirectoryTargetProof, start: boolean = false, offlineChapterId?: string,
    confirmPay?: ChapterPayDecision): Promise<void> {
    this.releaseView();
    const generation = this.generation;
    const current = (): boolean => generation === this.generation;
    await this.awaitPendingProgress(sourceId, bookId);
    const chapter = await this.gateway.chapter(sourceId, bookId, chapterIndex, offline ? 'cacheOnly' : 'cacheFirst', current,
      undefined, undefined, undefined, directoryProof, 'foreground', confirmPay);
    if (offlineChapterId !== undefined && chapter.manifest.chapter.chapterId !== offlineChapterId)
      throw new Error('MANGA_SESSION_IDENTITY_MISMATCH');
    const progress = await this.gateway.progress(sourceId, bookId, current);
    const location = start ? null : this.mapProgress(chapter, progress, chapter.progressMapping);
    const recovery = !start && location === null && progress.location !== null &&
      (resume || progress.location.chapter.chapterId === chapter.manifest.chapter.chapterId);
    await this.install(chapter, chapter.manifest.pages.length, progress, location?.pageOrdinalFallback ?? 0, location, recovery, offline);
  }

  async openPrepared(entry: MangaPreparedEntry, offline: boolean = false, start: boolean = false): Promise<void> {
    this.releaseView();
    const location = start || entry.recoveryRequired ? null : this.mapProgress(entry.chapter, entry.progress, entry.progressMapping);
    await this.install(entry.chapter, entry.chapter.totalPages, entry.progress, start ? 0 : entry.targetOrdinal,
      location, !start && entry.recoveryRequired, offline);
  }

  async openCandidate(entry: MangaPreparedEntry, landing: 'first' | 'last', offline: boolean, current: () => boolean): Promise<void> {
    this.releaseView();
    this.candidateCurrent = current;
    this.adjacentViewport = true;
    const ordinal = landing === 'first' ? 0 : entry.chapter.totalPages - 1;
    await this.install(entry.chapter, entry.chapter.totalPages, entry.progress, ordinal, null, false, offline);
    const geometry = this.pageGeometry(ordinal);
    const fact = this.facts.get(ordinal);
    if (geometry === undefined || fact === undefined) throw new Error('MANGA_CANDIDATE_IMAGE_REQUIRED');
    const lastRegion = Math.ceil(geometry.height / geometry.tileHeight) - 1;
    const region = landing === 'last' ? lastRegion : 0;
    if (region > 0) await this.setTileWindow([{ ordinal, tileIndex: region }]);
    if (this.tile(ordinal, region)?.image === undefined) throw new Error('MANGA_CANDIDATE_IMAGE_REQUIRED');
    this.restored = this.location(entry.chapter, fact, 0, landing === 'last' ? 1 : 0, entry.progress.token.revision);
  }

  async confirmCandidate(): Promise<void> {
    const chapter = this.chapterData;
    if (chapter === undefined || this.candidateCurrent === undefined) throw new Error('MANGA_SESSION_CANCELLED');
    const generation = this.generation;
    const current = (): boolean => generation === this.generation && this.contentCurrent() && this.candidateCurrent?.() === true;
    const identity = chapter.manifest.chapter;
    await this.awaitPendingProgress(identity.sourceId, identity.bookId);
    this.progress = await this.gateway.progress(identity.sourceId, identity.bookId, current);
    await this.preparation?.activate(chapter, this.total, this.contentCurrent, this.network, current);
    requireCurrent(current);
    this.candidateCurrent = undefined;
    this.confirmPaint();
  }

  confirmPaint(): void {
    const chapter = this.chapterData;
    if (chapter === undefined || chapter === this.confirmedChapter || !this.contentCurrent() || this.candidateCurrent !== undefined) return;
    this.confirmedChapter = chapter;
    this.preparation?.startCurrent(chapter);
    void this.preparation?.recordVisible(chapter, this.contentCurrent).catch((): void => {});
  }

  private async install(chapter: MangaChapterResult, total: number, progress: MangaProgressState, ordinal: number,
    location: MangaLocation | null, recovery: boolean, offline: boolean): Promise<void> {
    const generation = this.generation;
    const identity = chapter.manifest.chapter;
    this.contentCurrent = this.preparations?.captureContentValidity(identity.sourceId, identity.bookId) ?? ((): boolean => true);
    const current = (): boolean => generation === this.generation && this.contentCurrent() && this.candidateCurrent?.() !== false;
    if (this.candidateCurrent === undefined)
      await this.preparation?.activate(chapter, total, this.contentCurrent, !offline, current);
    requireCurrent(current);
    this.chapterData = chapter; this.total = total; this.network = !offline;
    this.progress = progress; this.restored = location; this.requiresRecovery = recovery;
    this.admit(chapter);
    this.resources.beginDisplaySession(mangaScope(chapter), current);
    await this.showPage(ordinal, false);
  }

  private admit(chapter: MangaChapterResult): void {
    for (const page of chapter.manifest.pages) this.facts.set(page.ordinal, page);
    for (const request of chapter.resources) this.requests.set(request.resourceRef, request);
  }

  async selectPage(ordinal: number): Promise<void> { await this.showPage(ordinal, true); }

  private async showPage(ordinal: number, explicit: boolean): Promise<void> {
    const chapter = this.chapterData;
    if (chapter === undefined || !Number.isSafeInteger(ordinal) || ordinal < 0 || ordinal >= this.total)
      throw new Error('MANGA_PAGE_OUT_OF_RANGE');
    const generation = this.generation, selection = ++this.pageGeneration;
    const current = (): boolean => generation === this.generation && selection === this.pageGeneration && this.contentCurrent() &&
      this.candidateCurrent?.() !== false;
    requireCurrent(current);
    if (!this.facts.has(ordinal)) {
      const window = await this.gateway.window(chapter, ordinal, Math.min(12, this.total - ordinal), current);
      if (window.totalPages !== this.total) throw new Error('MANGA_SESSION_CONTENT_CHANGED');
      this.admit(window);
    }
    requireCurrent(current);
    this.ordinal = ordinal;
    this.native.clear();
    await this.setTileWindow([{ ordinal, tileIndex: 0 }]);
    requireCurrent(current);
    if (explicit && this.pendingReplacement === undefined) this.requiresRecovery = false;
    this.onChange?.();
  }

  setNativeViewportTiles(items: MangaTileRequest[]): void {
    this.native = new Set(items.map(item => this.key(item.ordinal, item.tileIndex)));
  }

  private tileBudgetBytes(item: MangaTileRequest): number {
    const geometry = this.geometries.get(item.ordinal);
    if (!Number.isSafeInteger(item.tileIndex) || item.tileIndex < 0 || !this.facts.has(item.ordinal) ||
      (geometry === undefined && (item.tileIndex !== 0 || item.decodeWidth !== undefined || item.decodeHeightLimit !== undefined))) return Infinity;
    if (geometry === undefined) return MANGA_MAX_TILE_BYTES;
    const extent = Math.min(geometry.tileHeight, geometry.height - item.tileIndex * geometry.tileHeight);
    const width = item.decodeWidth ?? geometry.width;
    if (extent <= 0 || !Number.isSafeInteger(width) || width <= 0 || width > geometry.width) return Infinity;
    if (item.decodeHeightLimit !== undefined && (!Number.isSafeInteger(item.decodeHeightLimit) || item.decodeHeightLimit <= 0)) return Infinity;
    const height = mangaTileDecodeHeight(geometry.width, extent, width, item.decodeHeightLimit);
    if (item.decodeWidth === undefined && item.decodeHeightLimit === undefined) return width * height * 4;
    const rounding = MANGA_POST_SCALE_ROUNDING_PIXELS;
    return Math.min(MANGA_MAX_TILE_BYTES, (width + rounding) * (height + rounding) * 4);
  }

  private retainedKey(item: MangaTileRequest): string {
    return `${this.key(item.ordinal, item.tileIndex)}:${item.decodeWidth ?? 'native'}:${item.decodeHeightLimit ?? 'native'}`;
  }

  private sameDecodeTarget(item: MangaTileRequest, previous: MangaTileRequest | undefined): boolean {
    return previous !== undefined && item.decodeWidth === previous.decodeWidth && item.decodeHeightLimit === previous.decodeHeightLimit;
  }

  async setTileWindow(items: MangaTileRequest[]): Promise<void> {
    const requested = new Map<string, MangaTileRequest>();
    for (const item of items) requested.set(this.key(item.ordinal, item.tileIndex), item);
    // Budget checks the requested target window (plus still-native unrequested tiles).
    // During zoom/fit transitions, old painted tiles stay in `active` until `inflight`
    // replacements finish (transient overlap bounded per tile by MANGA_MAX_TILE_BYTES,
    // immediately moved to `retained` or released on completion/cancel).
    let bytes = 0;
    for (const [key, tile] of this.active) {
      if (!requested.has(key) && this.native.has(key)) bytes += this.tileBudgetBytes(tile);
    }
    for (const item of requested.values()) bytes += this.tileBudgetBytes(item);
    if (bytes > this.viewportTileBudget()) throw new Error('MANGA_TILE_WINDOW_BUDGET');
    if (requested.size !== this.wanted.size || Array.from(requested.entries()).some(([key, item]): boolean =>
      !this.sameDecodeTarget(item, this.wanted.get(key)))) this.wanted = requested;
    for (const [key, pendingTile] of this.inflight) {
      const next = requested.get(key);
      if (next === undefined || !this.sameDecodeTarget(pendingTile, next)) {
        this.inflight.delete(key);
      }
    }
    let swappedFromRetained = false;
    for (const [key, tile] of this.active) {
      const next = requested.get(key);
      if (next === undefined) {
        if (this.native.has(key)) continue;
        this.active.delete(key);
        this.retained.keep(this.retainedKey(tile), tile);
        continue;
      }
      if (this.sameDecodeTarget(tile, next)) continue;
      const cached = this.retained.take(this.retainedKey(next));
      if (cached !== undefined) {
        this.active.set(key, cached);
        this.inflight.delete(key);
        if (tile.image !== undefined) this.retained.keep(this.retainedKey(tile), tile);
        swappedFromRetained = true;
        continue;
      }
      if (tile.image === undefined) {
        this.active.delete(key);
      }
      // Keep painted old-resolution tiles in `active` until replacement decodes finish.
    }
    if (requested.size === 0) {
      this.onChange?.();
      return;
    }
    if (swappedFromRetained) {
      this.onChange?.();
    }
    if (this.loadingWindow === undefined) {
      this.loadingWindow = Promise.resolve().then((): Promise<void> => this.drainTileWindow());
    }
    await this.loadingWindow;
  }

  /** Reuse the Runtime's decode lane. Keep only one pair submitted per
   * viewport, and replace the unfinished tail with the latest native window. */
  private async drainTileWindow(): Promise<void> {
    try {
      for (;;) {
        const window = this.wanted;
        const items = Array.from(window.values()).filter((item): boolean => {
          const key = this.key(item.ordinal, item.tileIndex);
          const active = this.active.get(key);
          const inflight = this.inflight.get(key);
          return (active === undefined || !this.sameDecodeTarget(active, item)) &&
            (inflight === undefined || !this.sameDecodeTarget(inflight, item));
        });
        for (let offset = 0; offset < items.length && window === this.wanted; offset += 2) {
          await Promise.all(items.slice(offset, offset + 2).map(item => this.loadWindowTile(item)));
        }
        if (window !== this.wanted) continue;
        await Promise.all(Array.from(window.keys()).flatMap(key => [this.active.get(key)?.pending, this.inflight.get(key)?.pending]));
        if (window === this.wanted) return;
      }
    } finally {
      this.loadingWindow = undefined;
      this.onChange?.();
    }
  }

  private async loadWindowTile(item: MangaTileRequest): Promise<void> {
    const key = this.key(item.ordinal, item.tileIndex);
    const existing = this.active.get(key);
    if (existing !== undefined && this.sameDecodeTarget(existing, item)) {
      await existing.pending;
      return;
    }
    const inflight = this.inflight.get(key);
    if (inflight !== undefined && this.sameDecodeTarget(inflight, item)) {
      await inflight.pending;
      return;
    }
    const retained = this.retained.take(this.retainedKey(item));
    if (retained !== undefined) {
      if (existing !== undefined && existing.image !== undefined) {
        this.retained.keep(this.retainedKey(existing), existing);
      }
      this.active.set(key, retained);
      this.inflight.delete(key);
      this.onChange?.();
      return;
    }
    await this.load(item, true);
  }

  private load(item: MangaTileRequest, reuse: boolean): Promise<void> {
    const chapter = this.chapterData, fact = this.facts.get(item.ordinal), geometry = this.geometries.get(item.ordinal);
    if (chapter === undefined || fact === undefined || item.tileIndex < 0 ||
      (item.tileIndex > 0 && (geometry === undefined || item.tileIndex * geometry.tileHeight >= geometry.height))) return Promise.resolve();
    const key = this.key(item.ordinal, item.tileIndex);
    const attempt: MangaTileAttempt = { ordinal: item.ordinal, tileIndex: item.tileIndex,
      decodeWidth: item.decodeWidth, decodeHeightLimit: item.decodeHeightLimit };
    const target: MangaTileDecodeTarget | undefined = item.decodeWidth === undefined && item.decodeHeightLimit === undefined
      ? undefined : { width: item.decodeWidth, heightLimit: item.decodeHeightLimit };
    const reservedBytes = this.tileBudgetBytes(item);
    const previousActive = this.active.get(key);
    const replacing = previousActive?.image !== undefined && !this.sameDecodeTarget(previousActive, item);
    if (replacing) this.inflight.set(key, attempt);
    else this.active.set(key, attempt);
    const generation = this.generation;
    const current = (): boolean => this.generation === generation &&
      (replacing ? this.inflight.get(key) === attempt : this.active.get(key) === attempt) &&
      this.contentCurrent() && this.candidateCurrent?.() !== false &&
      (this.wanted.has(key) || this.native.has(key)) &&
      (!this.wanted.has(key) || this.sameDecodeTarget(item, this.wanted.get(key)));
    const renewedBinding = this.renewedBindings.get(fact.resourceRef);
    const descriptor = renewedBinding?.request ?? this.requests.get(fact.resourceRef);
    const page = renewedBinding?.page ?? mangaDescriptor(fact, descriptor);
    const position = geometry === undefined ? 0 : item.tileIndex * geometry.tileHeight / geometry.height;
    const scope = renewedBinding?.scope ?? mangaScope(chapter);
    const pending = (async (): Promise<void> => {
      try {
        const cached = reuse && target === undefined ? this.resources.tryAcquirePage(scope, page, current, position) : undefined;
        let image: ReadingGatewayImage;
        if (cached !== undefined) {
          image = cached;
        } else {
          try {
            image = await this.resources.loadPage(scope, page, this.network && descriptor !== undefined, current, position, false, reuse, target);
          } catch (error) {
            if (!current() || !this.network || descriptor !== undefined || !chapter.cached) {
              throw error;
            }
            const chapterCurrent = (): boolean =>
              this.generation === generation && this.contentCurrent() && this.candidateCurrent?.() !== false;
            let renewal = this.descriptorRenewalGeneration === generation ? this.descriptorRenewalPromise : undefined;
            if (renewal === undefined) {
              if (this.descriptorRenewalGeneration === generation) {
                throw error;
              }
              this.descriptorRenewalGeneration = generation;
              renewal = this.gateway.chapter(scope.sourceId, scope.bookId, scope.chapterIndex, 'refresh',
                chapterCurrent,
                chapter.manifest.manifestVersion);
              this.descriptorRenewalPromise = renewal;
            }
            let renewed: MangaChapterResult;
            try {
              renewed = await renewal;
            } catch (renewalError) {
              if (this.descriptorRenewalPromise === renewal) {
                this.descriptorRenewalPromise = undefined;
                if (this.descriptorRenewalGeneration === generation) {
                  this.descriptorRenewalGeneration = -1;
                }
              }
              throw renewalError;
            }
            if (this.descriptorRenewalPromise === renewal) {
              this.descriptorRenewalPromise = undefined;
            }
            if (!chapterCurrent()) {
              throw error;
            }
            if (renewed.manifest.manifestVersion !== chapter.manifest.manifestVersion) {
              const oldPages = this.facts.size === this.total
                ? Array.from(this.facts.values()).sort((left, right) => left.ordinal - right.ordinal)
                : (await this.gateway.fullChapter(chapter, this.total, chapterCurrent)).manifest.pages;
              if (!chapterCurrent() || !isEquivalentMangaDescriptorRenewal(chapter, oldPages, renewed, this.total)) {
                throw error;
              }
              const nextScope = mangaScope(renewed);
              this.renewedHead = renewed;
              for (const oldPage of oldPages) {
                const nextPage = renewed.manifest.pages[oldPage.ordinal];
                const nextRequest = renewed.resources.find(item => item.resourceRef === nextPage.resourceRef);
                if (nextRequest !== undefined) {
                  this.renewedBindings.set(oldPage.resourceRef, {
                    scope: nextScope,
                    page: mangaDescriptor(nextPage, nextRequest),
                    request: nextRequest,
                  });
                }
              }
              if (!current()) {
                throw error;
              }
              const bound = this.renewedBindings.get(fact.resourceRef);
              if (bound === undefined) throw error;
              image = await this.resources.loadPage(bound.scope, bound.page, true, current, position, false, reuse, target);
            } else {
              this.admit(renewed);
              if (!current()) {
                throw error;
              }
              const refreshedDescriptor = this.requests.get(fact.resourceRef);
              const refreshedPage = mangaDescriptor(fact, refreshedDescriptor);
              image = await this.resources.loadPage(scope, refreshedPage, refreshedDescriptor !== undefined, current, position, false, reuse, target);
            }
          }
        }
        if (!current()) { this.resources.release(image); return; }
        const maxExpectedWidth = item.decodeWidth !== undefined ? Math.min(item.decodeWidth, MANGA_MAX_OUTPUT_DIMENSION) : undefined;
        const minExpectedWidth = item.decodeWidth !== undefined && (image.intrinsicWidth ?? image.width) > MANGA_MAX_OUTPUT_DIMENSION
          ? Math.min(item.decodeWidth, MANGA_MAX_WEBP_OUTPUT_DIMENSION)
          : maxExpectedWidth;
        if (image.width * image.height * 4 > reservedBytes || image.width * image.height * 4 > MANGA_MAX_TILE_BYTES ||
          // The image host clamps wide (>4096px) WebP outputs to 4095px before +-1 post-scale rounding (4094..4096).
          (maxExpectedWidth !== undefined && minExpectedWidth !== undefined &&
            (image.width < minExpectedWidth - MANGA_POST_SCALE_ROUNDING_PIXELS ||
              image.width > Math.min(MANGA_MAX_OUTPUT_DIMENSION, maxExpectedWidth + MANGA_POST_SCALE_ROUNDING_PIXELS)))) {
          this.resources.release(image);
          throw new Error('MANGA_TILE_WINDOW_BUDGET');
        }
        attempt.image = image;
        if (geometry === undefined && item.tileIndex === 0) {
          const intrinsicWidth = image.intrinsicWidth ?? image.width;
          const intrinsicHeight = image.intrinsicHeight ?? image.height;
          const tileHeight = target === undefined && intrinsicWidth > MANGA_MAX_OUTPUT_DIMENSION
            ? Math.min(intrinsicHeight, 2048, Math.max(1, Math.floor(1024 * 1024 / intrinsicWidth)))
            : image.height;
          this.geometries.set(item.ordinal, { width: intrinsicWidth, height: intrinsicHeight, tileHeight });
        }
        if (replacing) {
          const previous = this.active.get(key);
          this.active.set(key, attempt);
          this.inflight.delete(key);
          if (previous !== undefined && previous !== attempt && previous.image !== undefined) {
            this.retained.keep(this.retainedKey(previous), previous);
          }
        }
      } catch (error) {
        if (current()) {
          if (replacing) this.inflight.delete(key);
          else attempt.error = mangaErrorCodeOf(error);
        }
      } finally { if (current() || (replacing && this.active.get(key) === attempt)) this.onChange?.(); }
    })();
    attempt.pending = pending;
    return pending;
  }

  async retry(ordinal: number): Promise<void> { await this.retryTile(ordinal, 0); }
  async retryTile(ordinal: number, tileIndex: number, force: boolean = false): Promise<void> {
    const key = this.key(ordinal, tileIndex), tile = this.active.get(key);
    if (tile === undefined || (!force && tile.error === undefined)) return;
    this.inflight.delete(key);
    this.active.delete(key);
    if (tile.image !== undefined) this.resources.release(tile.image);
    const request: MangaTileRequest = {
      ordinal, tileIndex, decodeWidth: tile.decodeWidth, decodeHeightLimit: tile.decodeHeightLimit,
    };
    if (this.wanted.has(key) && !this.sameDecodeTarget(request, this.wanted.get(key))) {
      const nextWanted = new Map(this.wanted);
      nextWanted.set(key, request);
      this.wanted = nextWanted;
    }
    await this.load(request, false);
  }

  private mapProgress(chapter: MangaChapterResult, progress: MangaProgressState, mapping?: MangaProgressMapping): MangaLocation | null {
    const saved = progress.location, manifest = chapter.manifest;
    if (saved === null || saved.chapter.chapterId !== manifest.chapter.chapterId) return null;
    if (saved.manifestVersion === manifest.manifestVersion &&
      manifest.pages.some(page => page.pageId === saved.pageId && page.ordinal === saved.pageOrdinalFallback)) return saved;
    if (mapping?.status !== 'exact' || mapping.fromManifestVersion !== saved.manifestVersion ||
      mapping.fromPageId !== saved.pageId || mapping.progressRevision !== progress.token.revision) return null;
    const page = manifest.pages.find(item => item.pageId === mapping.targetPageId && item.ordinal === mapping.targetOrdinal);
    return page === undefined ? null : this.location(chapter, page, saved.x, saved.y, saved.progressRevision);
  }

  private location(chapter: MangaChapterResult, page: MangaManifestPage, x: number, y: number, revision: number): MangaLocation {
    return { kind: 'manga', chapter: chapter.manifest.chapter, manifestVersion: chapter.manifest.manifestVersion,
      pageId: page.pageId, pageOrdinalFallback: page.ordinal, x, y, progressRevision: revision };
  }

  async refreshChapter(anchorOrdinal: number = this.ordinal, confirmPay?: ChapterPayDecision): Promise<void> {
    const chapter = this.chapterData, anchor = this.facts.get(anchorOrdinal);
    if (chapter === undefined || !this.network) throw new Error('MANGA_REFRESH_REQUIRES_NETWORK');
    if (anchor === undefined) throw new Error('MANGA_REFRESH_ANCHOR_REQUIRED');
    const generation = this.generation, selection = this.pageGeneration;
    const current = (): boolean => this.generation === generation && this.pageGeneration === selection;
    const refreshBase = this.renewedHead ?? chapter;
    const refreshAnchor = refreshBase.manifest.pages.find(page => page.ordinal === anchor.ordinal) ?? anchor;
    const id = refreshBase.manifest.chapter;
    const updated = await this.gateway.chapter(id.sourceId, id.bookId, refreshBase.chapterIndex, 'refresh',
      current, refreshBase.manifest.manifestVersion, undefined, { pageId: refreshAnchor.pageId, ordinal: refreshAnchor.ordinal },
      undefined, 'foreground', confirmPay);
    const progress = await this.gateway.progress(id.sourceId, id.bookId, current);
    const mapping = updated.anchorMapping;
    const target = updated.manifest.pages.find(page => updated.manifest.manifestVersion === refreshBase.manifest.manifestVersion ?
      page.pageId === refreshAnchor.pageId && page.ordinal === refreshAnchor.ordinal : mapping?.status === 'exact' &&
      mapping.fromManifestVersion === refreshBase.manifest.manifestVersion && mapping.fromPageId === refreshAnchor.pageId &&
      mapping.targetPageId === page.pageId && mapping.targetOrdinal === page.ordinal);
    requireCurrent(current);
    if (target === undefined) {
      this.pendingReplacement = { chapter: updated, progress, priorRequiresRecovery: this.requiresRecovery };
      this.requiresRecovery = true;
      this.onChange?.();
      return;
    }
    await this.replace(updated, progress, target, this.restored?.x ?? 0, this.restored?.y ?? 0, current);
  }

  cancelReplacement(): void {
    const pending = this.pendingReplacement;
    if (pending === undefined) return;
    this.pendingReplacement = undefined;
    this.requiresRecovery = pending.priorRequiresRecovery;
    this.onChange?.();
  }

  async confirmReplacement(targetOrdinal?: number): Promise<void> {
    const next = this.pendingReplacement;
    if (next === undefined) throw new Error('MANGA_REFRESH_RECOVERY_REQUIRED');
    if (targetOrdinal === undefined || !Number.isSafeInteger(targetOrdinal)) {
      throw new Error('MANGA_REFRESH_TARGET_REQUIRED');
    }
    const target = next.chapter.manifest.pages.find(page => page.ordinal === targetOrdinal);
    if (target === undefined) throw new Error('MANGA_REFRESH_TARGET_OUT_OF_RANGE');
    const current = (): boolean => this.pendingReplacement === next;
    const id = next.chapter.manifest.chapter;
    const progress = await this.gateway.progress(id.sourceId, id.bookId, current);
    if (next.progress.token.epoch !== progress.token.epoch || next.progress.token.revision !== progress.token.revision)
      throw new Error('MANGA_REFRESH_PROGRESS_CHANGED');
    await this.replace(next.chapter, progress, target, 0, 0, current);
  }

  private async replace(chapter: MangaChapterResult, progress: MangaProgressState, target: MangaManifestPage,
    x: number, y: number, current: () => boolean): Promise<void> {
    const request = chapter.resources.find(item => item.resourceRef === target.resourceRef);
    const ready = await this.resources.loadPage(mangaScope(chapter), mangaDescriptor(target, request), request !== undefined, current, 0);
    try {
      requireCurrent(current);
      this.releaseView();
      await this.install(chapter, chapter.manifest.pages.length, progress, target.ordinal,
        this.location(chapter, target, x, y, progress.token.revision), false, false);
    } finally { this.resources.release(ready); }
  }

  async awaitPendingProgress(sourceId: string, bookId: string): Promise<void> {
    const key = JSON.stringify([sourceId, bookId]);
    const work = MangaSessionController.progressLanes.get(this.runtime)?.get(key);
    await work?.lane.enqueue((): Promise<void> => Promise.resolve());
  }

  async savePosition(ordinal: number, x: number, y: number): Promise<void> {
    const chapter = this.chapterData, fact = this.facts.get(ordinal), progress = this.progress, geometry = this.geometries.get(ordinal);
    if (chapter === undefined || fact === undefined || progress === undefined || geometry === undefined ||
      this.candidateCurrent !== undefined || this.requiresRecovery || ordinal !== this.ordinal ||
      !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) throw new Error('MANGA_POSITION_NOT_VISIBLE');
    const tile = Math.floor(Math.min(geometry.height - 1, Math.floor(y * geometry.height)) / geometry.tileHeight);
    if (this.tile(ordinal, tile)?.image === undefined) throw new Error('MANGA_POSITION_NOT_VISIBLE');
    const id = chapter.manifest.chapter, key = JSON.stringify([id.sourceId, id.bookId]), generation = this.generation;
    const current = this.contentCurrent;
    let lanes = MangaSessionController.progressLanes.get(this.runtime);
    if (lanes === undefined) { lanes = new Map<string, MangaProgressWork>(); MangaSessionController.progressLanes.set(this.runtime, lanes); }
    const work: MangaProgressWork = lanes.get(key) ?? { lane: new AsyncSerialLane(), pending: 0 };
    lanes.set(key, work); work.pending++;
    try {
      await work.lane.enqueue(async (): Promise<void> => {
        requireCurrent(current);
        const latest = await this.gateway.progress(id.sourceId, id.bookId, current);
        if (latest.token.epoch !== progress.token.epoch) throw new Error('MANGA_SESSION_CONTENT_CHANGED');
        const location = this.location(chapter, fact, x, y, latest.token.revision + 1);
        const saved = await this.gateway.save(location, latest.token, current);
        if (generation === this.generation) { this.progress = saved; this.restored = saved.location; }
      });
    } finally { if (--work.pending === 0) lanes.delete(key); }
  }

  async close(intent: 'exit' | 'chapter' | 'candidate' = 'exit', forceTeardown: boolean = false): Promise<void> {
    const chapter = this.chapterData;
    const teardown = (): void => {
      this.disposeActivationReset?.();
      this.disposeActivationReset = undefined;
      this.releaseView();
      if (chapter !== undefined && intent !== 'candidate') this.preparation?.leaveCurrent(chapter);
    };
    if (intent === 'exit') {
      if (forceTeardown) {
        try {
          await this.preparation?.close();
        } finally {
          teardown();
        }
        return;
      }
      // Interactive exit confirms protection release before tearing down the view so
      // a release failure leaves the current chapter, tiles, and position intact and retryable.
      await this.preparation?.close();
    }
    teardown();
  }

  private releaseView(): void {
    this.generation++; this.pageGeneration++;
    for (const tile of this.active.values()) if (tile.image !== undefined) this.resources.release(tile.image);
    for (const tile of this.inflight.values()) if (tile.image !== undefined) this.resources.release(tile.image);
    this.active.clear(); this.inflight.clear(); this.retained.clear(); this.facts.clear(); this.requests.clear(); this.geometries.clear();
    this.wanted = new Map<string, MangaTileRequest>(); this.native.clear(); this.resources.endDisplaySession();
    this.chapterData = undefined; this.progress = undefined; this.restored = null; this.pendingReplacement = undefined;
    this.candidateCurrent = undefined; this.adjacentViewport = false; this.confirmedChapter = undefined; this.requiresRecovery = false; this.total = 0; this.ordinal = 0;
    this.descriptorRenewalGeneration = -1; this.descriptorRenewalPromise = undefined;
    this.renewedHead = undefined; this.renewedBindings.clear();
  }
}

interface MangaCoreFailureDetails {
  reason?: string;
  category?: string;
  storageReason?: string;
}

function mangaFailureDetailsOf(error: unknown): MangaCoreFailureDetails | undefined {
  if (error === null || typeof error !== 'object') return undefined;
  const raw = error as {
    details?: JsonObject; error?: { details?: JsonObject };
    event?: { error?: { details?: JsonObject } }; causeValue?: unknown;
  };
  const details = raw.event?.error?.details ?? raw.details ?? raw.error?.details;
  if (details === undefined) {
    if (raw.causeValue !== undefined && raw.causeValue !== error) return mangaFailureDetailsOf(raw.causeValue);
    return undefined;
  }
  const result: MangaCoreFailureDetails = {};
  const reason = details['reason'];
  const category = details['category'];
  const storageReason = details['storageReason'];
  if (typeof reason === 'string') result.reason = reason;
  if (typeof category === 'string') result.category = category;
  if (typeof storageReason === 'string') result.storageReason = storageReason;
  return result;
}

/** Preserve Core structured details when a failure crosses a string-only boundary. */
export function mangaErrorCodeOf(error: unknown): string {
  let base = error instanceof Error ? error.message : typeof error === 'string' ? error : errorMessageOf(error);
  if (base.length === 0) base = 'MANGA_IMAGE_FAILED';
  const details = mangaFailureDetailsOf(error);
  const tokens: string[] = [];
  const append = (value: string | undefined): void => {
    if (value === undefined || value.length === 0) return;
    if (base.indexOf(value) >= 0 || tokens.indexOf(value) >= 0) return;
    tokens.push(value);
  };
  append(details?.reason);
  append(details?.category);
  append(details?.storageReason);
  return tokens.length === 0 ? base : `${base} ${tokens.join(' ')}`;
}

export function mangaSourceUnavailable(code: string): boolean {
  return /source_unavailable|source_not_found|source_disabled|sourcedisabled|unknown sourceid|disabled source|source missing|书源已停用或删除/i.test(code);
}

/** Deterministic decode, format, dimension, or memory-budget failures where repeating the same tile decode cannot succeed. */
export function mangaTileNonRetryable(code: string): boolean {
  if (mangaSourceUnavailable(code)) return true;
  return /manga_region_memory_budget|manga_region_out_of_range|manga_region_format_unsupported|manga_region_animation_unsupported|reading_image_format_unsupported|reading_image_dimensions|reading_image_pixel_budget|reading_image_decode_working_budget|reading_image_decode_budget|reading_image_frame_count_invalid/i.test(code);
}

export function mangaUserError(code: string): string {
  const value = code.toLowerCase();
  if (/source_unavailable|source_not_found|source_disabled|sourcedisabled|cachedsessionunavailable|unknown sourceid|disabled source|source missing|书源已停用或删除/.test(value))
    return '当前书源已停用或删除，且本机没有可读缓存，请切换书源或恢复书源后重试。';
  if (value.includes('reading_image_auth_required') || value.includes('reading_image_access_denied'))
    return '书源需要登录或验证。请完成登录后重试图片。';
  if (/source_login_required|source_login_check_failed|source_auth_required/i.test(value))
    return '书源需要登录或验证，请完成验证后重试。';
  if (value.includes('reading_image_signature_expired') || value.includes('reading_image_reprocess_required'))
    return '图片链接或处理规则已更新，请联网后重新获取本章图片。';
  if (value.includes('manga_cache_storage_full') || value.includes('enospc')) return '存储空间不足，请释放空间后重试。';
  if (value.includes('source_switch_pending')) return '正在处理换源，请在换源完成后重试。';
  if (value.includes('source_switch_conflict')) return '换源状态发生冲突，请返回换源页面确认后重试。';
  if (value.includes('catalog_publication_changed')) return '目录已更新，请重新打开书籍后重试。';
  if (value.includes('reading_preparation_fence_rejected') || value.includes('preparation_stale'))
    return '阅读准备状态已更新，请重新打开本章后重试。';
  if (value.includes('library_write_scope_stale')) return '书库写入范围已变化，请重新打开书籍后重试。';
  if (value.includes('resource_exhausted')) return '当前资源占用过高，请稍后重试。';
  if (/\btimeout\b|timed out/.test(value)) return '请求超时，请检查网络后重试。';
  if (/\bbusy\b/.test(value)) return '阅读服务正忙，请稍后重试。';
  if (value.includes('budget') || value.includes('manga_region_out_of_range') || value.includes('reading_image_dimensions'))
    return '这张图片超出当前支持的大小或内存限制。';
  if (value.includes('manga_region_format_unsupported') || value.includes('manga_region_animation_unsupported') ||
    value.includes('reading_image_format_unsupported') || value.includes('reading_image_frame_count_invalid'))
    return '当前支持静态 JPEG、PNG 和 WebP 漫画图片。';
  if (value.includes('remote_reading_image_not_downloaded') || value.includes('manga_refresh_requires_network'))
    return '这张图片尚未下载，请联网后重新获取本章图片。';
  if (value.includes('manga_refresh_target_required') || value.includes('manga_refresh_target_out_of_range'))
    return '请先选择新版章节的目标页码后再确认切换。';
  if (value.includes('manga_session_content_changed') || value.includes('manga_session_identity_mismatch'))
    return '章节内容或书源已更新，请重新打开本章。';
  if (value.includes('manga_source_login_unavailable')) return '这个书源未提供登录入口，请检查书源配置或切换书源。';
  if (value.includes('manga_source_login_form_required')) return '请先在书源管理提交这个书源的登录表单，再重试图片。';
  if (value.includes('reading_image_rate_limited')) return '书源请求过于频繁，请稍后重试。';
  return '漫画暂时无法加载，请重试；仍失败时可尝试切换书源。';
}
