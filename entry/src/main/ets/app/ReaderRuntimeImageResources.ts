import type { MangaTileDecodeTarget } from '../common/reading/MangaTileGeometry';
import type common from '@ohos.app.ability.common';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import { BookRequestNotDispatchedError, type BookRequestOptions } from './BookRequestScheduler';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { image } from '@kit.ImageKit';
import { readerHostCacheDirectory, readerHostFilesDirectory } from '../common/diagnostics/ReaderPublicFixtureScope';
import { canonicalReadingImageBaseUrl } from '../common/ReadingImageIdentity';
import { LocalEpubResourceHost } from '../platform/reading-resources/LocalEpubResourceHost';
import { ReadingBodyImageHost, ReadingImagePresentationPolicyError, type ReadingBodyImagePayload } from '../platform/reading-resources/ReadingBodyImageHost';
import { MangaImageTransferHost } from '../platform/reading-resources/MangaImagePlatform';
import { MangaCacheCorruptResource, ReadingImageDiskCache, tryReserveDeferredImageWrite, type ReadingImageCacheIdentity, type ReadingImageChapterIdentity,
  type MangaStorageChapter, type MangaStorageGrant } from '../platform/reading-resources/ReadingImageDiskCache';
import type { SharedDownloadStorageGateway } from '../features/downloads/application/SharedDownloadStorageGateway';
import type { MangaDisplaySessionScope, ReadingImageClearScope } from '../common/reading/ReadingFlowTypes';
import type { ReaderMangaProbeRegistry } from './ReaderMangaProbeRegistry';
import { MangaDisplayLeaseCache } from './MangaDisplayLeaseCache';

const LOG_DOMAIN = 0x5244;

/** One manga operation may publish its display before its own byte copies drain. */
type MangaImageWork = { drain?: Promise<void> };
export type MangaImagePriority = 'foreground' | 'chapter' | 'background' | 'download';
type MangaImageQueuedWork = { priority: MangaImagePriority; run: () => Promise<void> };
type MangaDisplaySession = { scope: MangaDisplaySessionScope; current: () => boolean; leases: MangaDisplayLeaseCache; };

interface ReaderRuntimeImagePorts {
  readonly request: (method: string, params?: JsonObject, options?: BookRequestOptions) => Promise<ReaderCoreResultEvent>;
  readonly fetchImageBytes: (request: JsonObject, current: () => boolean) => Promise<Uint8Array>;
  readonly captureMangaContentValidity: (sourceId: string, bookId: string) => () => boolean;
  readonly downloadStorage: () => SharedDownloadStorageGateway | undefined;
  readonly retired: () => boolean;
}

/** Owns the serialized image work, storage grants, and native display leases. */
export class ReaderRuntimeImageResources {
  readonly storage: ReadingImageDiskCache;
  private context: common.UIAbilityContext;
  private readonly localEpubResourceHost: LocalEpubResourceHost;
  private readonly ports: ReaderRuntimeImagePorts;
  private readonly probe: ReaderMangaProbeRegistry;
  /** Shared by foreground regions, adjacent preparation and explicit offline images. */
  private mangaImageTail: Promise<void> = Promise.resolve();
  private mangaImagePending: number = 0;
  private mangaImageQueue: MangaImageQueuedWork[] = [];
  private mangaImageForegroundActive: boolean = false;
  private mangaImageBackgroundActive: boolean = false;
  private mangaChapterBurst: number = 0;
  private mangaImageIdle: (() => void) | undefined;
  private readonly mangaImageDrains: Set<Promise<void>> = new Set<Promise<void>>();
  /** Each live chapter keeps a bounded set of optional prepared aliases.
   * Visible tiles borrow independent physical file leases from this owner. */
  private readonly mangaDisplaySessions: Map<number, MangaDisplaySession> = new Map<number, MangaDisplaySession>();
  private nextMangaDisplaySession: number = 0;
  /** Lets concurrent Ability teardown callers await the same cleanup. */

  constructor(context: common.UIAbilityContext, ports: ReaderRuntimeImagePorts, probe: ReaderMangaProbeRegistry) {
    this.context = context;
    this.ports = ports;
    this.probe = probe;
    this.localEpubResourceHost = new LocalEpubResourceHost(context);
    this.storage = new ReadingImageDiskCache(context);
    ReadingBodyImageHost.instance.configureDisplayCache(readerHostCacheDirectory(context.cacheDir));
    this.bindMangaStorage();
  }

  attachAbilityContext(context: common.UIAbilityContext): void {
    this.context = context;
    this.localEpubResourceHost.attachAbilityContext(context);
  }

  async waitForIdle(): Promise<void> {
    while (this.mangaImagePending > 0 || this.mangaImageDrains.size > 0) {
      if (this.mangaImagePending > 0) await this.mangaImageTail;
      if (this.mangaImageDrains.size > 0) await Promise.all([...this.mangaImageDrains]);
    }
  }

  retireInvalidDisplaySessions(): void {
    for (const [sessionId, session] of this.mangaDisplaySessions) {
      if (!session.current()) this.endMangaDisplaySession(sessionId);
    }
  }

  retireAllDisplaySessions(): void {
    for (const sessionId of this.mangaDisplaySessions.keys()) this.endMangaDisplaySession(sessionId);
  }

  trimVerifiedImageFacts(): void {
    ReadingBodyImageHost.instance.trimMangaMetadataProofs();
  }

  private bindMangaStorage(): void {
    const selector = (chapter: MangaStorageChapter): JsonObject => ({ chapter: { sourceId: chapter.sourceId,
      bookId: chapter.bookId, chapterId: chapter.chapterId }, manifestVersion: chapter.contentVersion });
    const projectChapter = (value: JsonObject): MangaStorageChapter => {
      const chapter = value['chapter'] as JsonObject;
      return { sourceId: chapter['sourceId'] as string, bookId: chapter['bookId'] as string,
        chapterId: chapter['chapterId'] as string, contentVersion: value['manifestVersion'] as string };
    };
    const projectGrant = (value: JsonObject): MangaStorageGrant =>
      ({ ...projectChapter(value), grantToken: value['token'] as string });
    this.storage.setMangaStorageAuthority({
      classify: async (chapter) => (await this.ports.request('manga.cache.classify', selector(chapter))).data['status'] as
        'cache' | 'download' | 'protected' | 'unknown' | 'missing',
      classifyBatch: async (chapters) => {
        const response = await this.ports.request('manga.cache.classifyBatch', { versions: chapters.map(selector) });
        const results = response.data['results'];
        if (!Array.isArray(results) || results.length !== chapters.length) throw new Error('MANGA_CACHE_CLASSIFY_BATCH_INVALID');
        return results.map((result: JsonObject) => result['status'] as 'cache' | 'download' | 'protected' | 'unknown' | 'missing');
      },
      candidates: async (reason, scope, expiry) => {
        if (reason === 'expiry' && (expiry === undefined || !Number.isSafeInteger(expiry.ttlSeconds) || expiry.ttlSeconds <= 0))
          throw new Error('MANGA_CACHE_EXPIRY_POLICY_REQUIRED');
        const data = (await this.ports.request('manga.cache.evict', { nowSeconds: expiry?.nowSeconds ?? Math.floor(Date.now() / 1000),
          ttlSeconds: reason === 'expiry' ? expiry!.ttlSeconds : 0 })).data;
        return (data['candidates'] as JsonObject[]).map(projectChapter)
          .filter(chapter => scope === undefined || (chapter.sourceId === scope.sourceId && chapter.bookId === scope.bookId));
      },
      claim: async (chapter, expiry) => {
        const input = selector(chapter);
        if (expiry !== undefined) { input['nowSeconds'] = expiry.nowSeconds; input['ttlSeconds'] = expiry.ttlSeconds; }
        const grant = (await this.ports.request('manga.cache.eviction.claim', input)).data['grant'];
        return grant === null ? undefined : projectGrant(grant as JsonObject);
      },
      complete: async (grant, removed): Promise<boolean> => {
        const data = (await this.ports.request('manga.cache.eviction.complete', { token: grant.grantToken, removed })).data;
        return data['completed'] === true;
      },
      pending: async () => ((await this.ports.request('manga.cache.eviction.pending')).data['grants'] as JsonObject[]).map(projectGrant),
    });
    const body = ReadingBodyImageHost.instance;
    body.configureMangaDisplayCache(readerHostFilesDirectory(this.context.filesDir), this.storage);
    this.storage.setMangaExternalStorage({
      inventory: background => body.mangaDisplayInventory(background),
      isLive: path => body.isLive(path),
      clearOrphans: guard => body.clearOrphanMangaDisplay(guard),
      remove: (grant, files, guard) => body.removeMangaDerived(grant, files, guard),
    });
  }

  /**
   * Resolve one normalized body-image URL through Core's source semantics,
   * then execute the resulting request with the already-owned Host transport.
   * `isCurrent` uses keep-going semantics (true = the resolving selection is
   * still current) and is checked before and after both async boundaries, so a
   * superseded chapter can never publish image bytes or dimensions. The SDK's
   * shouldCancel slot is the logical inverse, applied only at that boundary.
   */
  async loadReadingImage(
    sourceId: string,
    bookId: string,
    chapterIndex: number,
    contentVersion: string,
    imageUrl: string,
    baseUrl: string | undefined,
    allowNetwork: boolean,
    isCurrent?: () => boolean,
    resourceRef?: string,
    mangaPosition?: number,
    expectedSourceVersion?: string,
    mangaPreview?: boolean,
    mangaDecodeRevision?: string,
    mangaDisplaySessionId?: number,
    mangaDecodeTarget?: MangaTileDecodeTarget,
  ): Promise<ReadingBodyImagePayload> {
    this.assertReadingImageCurrent(isCurrent);
    const embedded = resourceRef === undefined && imageUrl.trim().toLowerCase().startsWith('data:image/');
    const local = sourceId === 'local' && (imageUrl.startsWith('reader-local-epub://') || imageUrl.startsWith('reader-local-mobi://'));
    if (embedded || local) {
      const load = (): Promise<ReadingBodyImagePayload> => embedded ?
        ReadingBodyImageHost.instance.loadDataUri(imageUrl, isCurrent) : this.localEpubResourceHost.load(imageUrl, isCurrent);
      const image = await (this.probe.readingSamplingEnabled() ?
        this.probe.observeReadingImageWork(sourceId, bookId, false, load) : load());
      return this.admitReadingImage(image, isCurrent);
    }
    const identity = this.readingImageCacheIdentity(
      sourceId,
      bookId,
      chapterIndex,
      contentVersion,
      imageUrl,
      baseUrl,
    );
    if (resourceRef !== undefined) {
      if (mangaDecodeRevision !== 'identity-v1' && mangaDecodeRevision !== 'bytes-v1') throw new Error('MANGA_CACHE_PROFILE_REQUIRED');
      identity.resourceRef = resourceRef;
      identity.mangaDecodeRevision = mangaDecodeRevision;
      // Manga chapter identity is a Core business key, including any fragment.
      identity.baseUrl = baseUrl;
      identity.chapterId = baseUrl;
    }
    const cacheCurrent = this.storage.captureValidity(identity.sourceId, identity.bookId, isCurrent);
    // Once displayed, an original belongs to its exact content/storage owner,
    // rather than the temporary viewport that requested it. Capture before
    // queueing so rule changes, book clear, restore and teardown still revoke
    // its pending write; ordinary scrolling must not discard fetched bytes.
    const persistCurrent = resourceRef === undefined ? cacheCurrent :
      this.storage.captureValidity(identity.sourceId, identity.bookId,
        this.ports.captureMangaContentValidity(identity.sourceId, identity.bookId));
    this.assertReadingImageCurrent(cacheCurrent);
    this.assertReadingImageCurrent(persistCurrent);
    if (mangaDecodeTarget === undefined && mangaDisplaySessionId !== undefined && resourceRef !== undefined && baseUrl !== undefined &&
      expectedSourceVersion !== undefined && mangaDecodeRevision !== undefined) {
      const prepared = this.tryAcquireMangaPreparedImage(mangaDisplaySessionId,
        { sourceId, bookId, chapterId: baseUrl, contentVersion, sourceRuleVersion: expectedSourceVersion,
          decodeRevision: mangaDecodeRevision, preview: mangaPreview === true }, resourceRef, mangaPosition ?? 0,
        isCurrent ?? ((): boolean => true));
      if (prepared !== undefined) return prepared;
    }
    const sampled = this.probe.readingSamplingEnabled();
    const load = (work?: MangaImageWork): Promise<ReadingBodyImagePayload> => {
      const render = (): Promise<ReadingBodyImagePayload> => this.loadReadingImageOwned(identity, allowNetwork, cacheCurrent,
        mangaPosition, expectedSourceVersion, mangaPreview, work, persistCurrent, mangaDecodeTarget);
      return sampled ? this.probe.observeReadingImageWork(sourceId, bookId, resourceRef !== undefined, render,
        work === undefined ? undefined : (): Promise<void> | undefined => work.drain) : render();
    };
    return resourceRef !== undefined || mangaPosition !== undefined ? this.runMangaImageWork(cacheCurrent, load) : load();
  }

  /** Called only after the manga lane is acquired, or by the unchanged novel path. */
  private async loadReadingImageOwned(identity: ReadingImageCacheIdentity, allowNetwork: boolean,
    cacheCurrent: () => boolean, mangaPosition?: number, expectedSourceVersion?: string, mangaPreview?: boolean,
    work?: MangaImageWork, persistCurrent: () => boolean = cacheCurrent, mangaDecodeTarget?: MangaTileDecodeTarget): Promise<ReadingBodyImagePayload> {
    const cached = await this.readCachedReadingImage(identity, cacheCurrent, allowNetwork);
    if (cached !== undefined) {
      try {
        return await this.renderReadingImage(identity, cached, cacheCurrent, mangaPosition, mangaPreview, expectedSourceVersion, mangaDecodeTarget);
      } catch (error) {
        // loadResource already verified manga original bytes. Native decoding,
        // display I/O and allocation failures are not proof of corruption and
        // must never erase durable originals, including permanent downloads.
        if (identity.resourceRef !== undefined || error instanceof ReadingImagePresentationPolicyError) throw error;
        if (mangaPosition !== undefined && error instanceof Error && error.message.startsWith('MANGA_REGION_')) throw error;
        await this.storage.removeResource(identity, cacheCurrent);
        if (!allowNetwork) {
          throw error;
        }
      }
    }
    if (!allowNetwork) {
      throw new Error('REMOTE_READING_IMAGE_NOT_DOWNLOADED');
    }
    const bytes = await this.prepareReadingImageBytes(identity, cacheCurrent, expectedSourceVersion);
    const admitted = await this.renderReadingImage(identity, bytes, cacheCurrent, mangaPosition, mangaPreview, expectedSourceVersion, mangaDecodeTarget);
    // The display resource is already decoded and actionable. Persistent
    // cache maintenance must not keep first paint waiting for a second disk
    // write; explicit offline prefetch retains its strict awaited path below.
    const releaseWrite = tryReserveDeferredImageWrite(bytes.byteLength);
    if (releaseWrite !== undefined) {
      const stored = Promise.resolve()
        .then((): Promise<void> => this.ports.downloadStorage()?.waitForActiveMutation() ?? Promise.resolve())
        .then((): Promise<void> => this.storage.storeOwnedResource(identity, bytes, persistCurrent, true))
        .catch((error: Error): void => {
          hilog.error(LOG_DOMAIN, 'Reader', 'Reader body image cache write failed: %{private}s', error.message);
        }).finally((): void => {
          releaseWrite();
          this.mangaImageDrains.delete(stored);
        });
      this.mangaImageDrains.add(stored);
      if (work !== undefined) work.drain = stored;
    }
    return admitted;
  }

  private async readCachedReadingImage(identity: ReadingImageCacheIdentity, current: () => boolean,
    allowNetwork: boolean, forDownload: boolean = false): Promise<Uint8Array | undefined> {
    for (let attempt = 0; ; attempt += 1) {
      try { return await this.storage.loadResource(identity, current, forDownload); }
      catch (error) {
        if (!(error instanceof Error)) throw error;
        if (error.message === 'MANGA_ATOMIC_PAYLOAD_CHANGED') {
          this.assertReadingImageCurrent(current);
          if (attempt < 2) continue;
          if (allowNetwork) return undefined;
          throw error;
        }
        if (!allowNetwork) {
          if (error instanceof MangaCacheCorruptResource) {
            await this.storage.removeCorruptResource(identity, error, current, forDownload || identity.priority === 'background')
              .catch((cleanupError: unknown): void => {
                hilog.warn(LOG_DOMAIN, 'Reader', 'Corrupt offline image cleanup failed: %{private}s',
                  cleanupError instanceof Error ? cleanupError.message : String(cleanupError));
              });
          }
          throw error;
        }
        if (error instanceof MangaCacheCorruptResource) {
          await this.storage.removeCorruptResource(identity, error, current, forDownload || identity.priority === 'background');
          if (attempt < 2) continue;
        } else if (error.message !== 'READING_IMAGE_REPROCESS_REQUIRED') throw error;
        return undefined;
      }
    }
  }

  private async renderReadingImage(identity: ReadingImageCacheIdentity, bytes: Uint8Array, current: () => boolean,
    position?: number, preview?: boolean, sourceVersion?: string, mangaDecodeTarget?: MangaTileDecodeTarget): Promise<ReadingBodyImagePayload> {
    const body = ReadingBodyImageHost.instance;
    const decoded = identity.resourceRef === undefined ? await body.loadBytes(bytes, current, position, preview) :
      await body.loadMangaBytes(bytes, this.mangaStorageChapter(identity), current, position ?? 0, preview, 'foreground', undefined, mangaDecodeTarget);
    const admitted = this.admitReadingImage(decoded, current);
    if (mangaDecodeTarget === undefined && identity.resourceRef !== undefined && (this.mangaDisplaySessions?.size ?? 0) > 0)
      this.publishMangaPreparedImage(identity, sourceVersion, position ?? 0, preview === true, admitted);
    return admitted;
  }

  async readMangaImageForSave(identity: ReadingImageCacheIdentity, sourceRuleVersion: string,
    allowNetwork: boolean, current: () => boolean): Promise<Uint8Array | undefined> {
    if (identity.resourceRef === undefined || identity.chapterId !== identity.baseUrl) return undefined;
    const contentCurrent = this.ports.captureMangaContentValidity(identity.sourceId, identity.bookId);
    const cacheCurrent = this.storage.captureValidity(identity.sourceId, identity.bookId,
      (): boolean => current() && contentCurrent());
    this.assertReadingImageCurrent(cacheCurrent);
    // Export can read the last committed original while cache maintenance runs.
    return this.runMangaImageWork(cacheCurrent, async (): Promise<Uint8Array | undefined> => {
      const cached = await this.storage.loadResource(identity, cacheCurrent);
      this.assertReadingImageCurrent(cacheCurrent);
      if (cached !== undefined || !allowNetwork) return cached;
      const bytes = await this.prepareReadingImageBytes(identity, cacheCurrent, sourceRuleVersion);
      await ReadingBodyImageHost.instance.validateBytes(bytes, cacheCurrent, 0);
      this.assertReadingImageCurrent(cacheCurrent);
      return bytes;
    });
  }

  /** Persist and decode-validate one image before an offline chapter completes. */
  async prefetchReadingImage(
    identity: ReadingImageCacheIdentity,
    isCurrent?: () => boolean,
    expectedSourceVersion?: string,
    allowNetwork: boolean = true,
    priority: MangaImagePriority = 'download',
    canDispatch?: () => boolean,
  ): Promise<void> {
    this.assertReadingImageCurrent(isCurrent);
    const ownedIdentity: ReadingImageCacheIdentity = { ...identity,
      chapterId: identity.resourceRef === undefined ? identity.chapterId : identity.chapterId ?? identity.baseUrl,
      priority: priority === 'foreground' ? 'foreground' : 'background' };
    const contentCurrent = ownedIdentity.resourceRef === undefined ? undefined :
      this.ports.captureMangaContentValidity(ownedIdentity.sourceId, ownedIdentity.bookId);
    const cacheCurrent = this.storage.captureValidity(ownedIdentity.sourceId, ownedIdentity.bookId,
      (): boolean => isCurrent?.() !== false && contentCurrent?.() !== false);
    await this.ports.downloadStorage()?.waitForActiveMutation();
    this.assertReadingImageCurrent(cacheCurrent);
    if (ownedIdentity.resourceRef !== undefined) {
      // Capture the cache generation before waiting: a queued request cannot
      // become current again after a book clear or owner teardown.
      const prefetch = (): Promise<void> =>
        this.prefetchReadingImageOwned(ownedIdentity, cacheCurrent, expectedSourceVersion, allowNetwork, priority, canDispatch);
      const run = this.probe.readingSamplingEnabled() ? (): Promise<void> =>
        this.probe.observeReadingImageWork(ownedIdentity.sourceId, ownedIdentity.bookId, true, prefetch) : prefetch;
      return this.runMangaImageWork(cacheCurrent, run, priority);
    }
    const prefetch = (): Promise<void> => this.prefetchReadingImageOwned(ownedIdentity, cacheCurrent, expectedSourceVersion, allowNetwork);
    return this.probe.readingSamplingEnabled() ?
      this.probe.observeReadingImageWork(ownedIdentity.sourceId, ownedIdentity.bookId, false, prefetch) : prefetch();
  }

  private async prefetchReadingImageOwned(identity: ReadingImageCacheIdentity, cacheCurrent: () => boolean,
    expectedSourceVersion?: string, allowNetwork: boolean = true, priority: MangaImagePriority = 'download',
    canDispatch?: () => boolean): Promise<void> {
    if (canDispatch?.() === false) throw new BookRequestNotDispatchedError('下载将在前台继续');
    const skipDisplayTiling = priority === 'download' && (this.mangaDisplaySessions?.size ?? 0) === 0;
    const onPrepared = skipDisplayTiling ? undefined :
      (payload: ReadingBodyImagePayload, position: number): void => {
        if (cacheCurrent()) this.publishMangaPreparedImage(identity, expectedSourceVersion, position, false, payload);
      };
    const body = ReadingBodyImageHost.instance;
    const prepare = (bytes: Uint8Array): Promise<void> => {
      if (identity.resourceRef === undefined) return body.validateBytes(bytes, cacheCurrent);
      if (skipDisplayTiling) return body.validateBytes(bytes, cacheCurrent, 0);
      return body.prepareMangaDisplay(bytes, this.mangaStorageChapter(identity), cacheCurrent, priority, onPrepared);
    };
    const cached = await this.readCachedReadingImage(identity, cacheCurrent, allowNetwork, priority === 'download');
    if (cached !== undefined) {
      try { await prepare(cached); return; }
      catch (error) {
        if (identity.resourceRef !== undefined || error instanceof ReadingImagePresentationPolicyError) throw error;
        await this.storage.removeResource(identity, cacheCurrent);
      }
    }
    if (!allowNetwork) throw new Error('REMOTE_READING_IMAGE_NOT_DOWNLOADED');
    if (canDispatch?.() === false) throw new BookRequestNotDispatchedError('下载将在前台继续');
    const bytes = await this.prepareReadingImageBytes(identity, cacheCurrent, expectedSourceVersion, canDispatch);
    await prepare(bytes);
    this.assertReadingImageCurrent(cacheCurrent);
    await this.storage.storeResource(identity, bytes, cacheCurrent);
  }

  private mangaStorageChapter(identity: ReadingImageCacheIdentity): MangaStorageChapter {
    const chapterId = identity.chapterId ?? identity.baseUrl;
    if (chapterId === undefined || chapterId.trim().length === 0) throw new Error('MANGA_RESOURCE_IDENTITY_INVALID');
    return { sourceId: identity.sourceId, bookId: identity.bookId, chapterId, contentVersion: identity.contentVersion };
  }

  beginMangaDisplaySession(scope: MangaDisplaySessionScope, isCurrent: () => boolean): number {
    this.assertReadingImageCurrent(isCurrent);
    if ([scope.sourceId, scope.bookId, scope.chapterId, scope.contentVersion, scope.sourceRuleVersion]
      .some(value => typeof value !== 'string' || value.trim().length === 0) ||
      (scope.decodeRevision !== 'identity-v1' && scope.decodeRevision !== 'bytes-v1') || typeof scope.preview !== 'boolean')
      throw new Error('MANGA_RESOURCE_IDENTITY_INVALID');
    const contentCurrent = this.ports.captureMangaContentValidity(scope.sourceId, scope.bookId);
    const storageCurrent = this.storage.captureValidity(scope.sourceId, scope.bookId, contentCurrent);
    const current = (): boolean => storageCurrent() && isCurrent();
    this.assertReadingImageCurrent(current);
    const sessionId = ++this.nextMangaDisplaySession;
    const sessionScope: MangaDisplaySessionScope = { sourceId: scope.sourceId, bookId: scope.bookId, chapterId: scope.chapterId,
      contentVersion: scope.contentVersion, sourceRuleVersion: scope.sourceRuleVersion, decodeRevision: scope.decodeRevision,
      preview: scope.preview };
    const body = ReadingBodyImageHost.instance;
    this.mangaDisplaySessions.set(sessionId, { scope: sessionScope, current,
      leases: new MangaDisplayLeaseCache(payload => body.retainMangaDisplay(payload), uri => body.release(uri)) });
    return sessionId;
  }

  endMangaDisplaySession(sessionId: number): void {
    const session = this.mangaDisplaySessions.get(sessionId);
    if (session === undefined) return;
    this.mangaDisplaySessions.delete(sessionId);
    session.leases.close();
  }

  tryAcquireMangaPreparedImage(sessionId: number, scope: MangaDisplaySessionScope, resourceRef: string,
    mangaPosition: number, isCurrent: () => boolean): ReadingBodyImagePayload | undefined {
    this.assertReadingImageCurrent(isCurrent);
    const session = this.mangaDisplaySessions.get(sessionId);
    if (session === undefined) return undefined;
    if (!session.current()) { this.endMangaDisplaySession(sessionId); return undefined; }
    if (this.mangaDisplaySessionKey(scope) !== this.mangaDisplaySessionKey(session.scope) ||
      !Number.isFinite(mangaPosition) || mangaPosition < 0 || mangaPosition > 1) return undefined;
    const acquired = session.leases.acquire(resourceRef, mangaPosition, session.scope.preview);
    if (acquired === undefined) return undefined;
    try { this.assertReadingImageCurrent(isCurrent); }
    catch (error) { ReadingBodyImageHost.instance.release(acquired.fileUri); throw error; }
    return acquired;
  }

  private mangaDisplaySessionKey(scope: MangaDisplaySessionScope): string {
    return JSON.stringify([scope.sourceId, scope.bookId, scope.chapterId, scope.contentVersion,
      scope.sourceRuleVersion, scope.decodeRevision, scope.preview]);
  }

  private publishMangaPreparedImage(identity: ReadingImageCacheIdentity, sourceRuleVersion: string | undefined,
    position: number, preview: boolean, payload: ReadingBodyImagePayload): void {
    const chapterId = identity.chapterId ?? identity.baseUrl;
    if (identity.resourceRef === undefined || chapterId === undefined || sourceRuleVersion === undefined ||
      identity.mangaDecodeRevision === undefined || !Number.isFinite(position) || position < 0 || position > 1) return;
    const scope: MangaDisplaySessionScope = { sourceId: identity.sourceId, bookId: identity.bookId, chapterId,
      contentVersion: identity.contentVersion, sourceRuleVersion, decodeRevision: identity.mangaDecodeRevision, preview };
    const scopeKey = this.mangaDisplaySessionKey(scope);
    for (const [sessionId, session] of this.mangaDisplaySessions) {
      if (!session.current()) { this.endMangaDisplaySession(sessionId); continue; }
      if (this.mangaDisplaySessionKey(session.scope) !== scopeKey) continue;
      session.leases.publish(identity.resourceRef, payload, preview);
    }
  }

  /** Reuses the former regionTail ownership at the only allocating Runtime
   * entry. Queued callbacks contain descriptors, never fetched image bytes.
   * Core transfer/metadata callbacks belong to the running operation and must
   * not acquire this lane again while their Core request waits for them. */
  private async runMangaImageWork<T>(current: () => boolean,
    run: (work: MangaImageWork) => Promise<T>, priority: MangaImagePriority = 'foreground'): Promise<T> {
    this.assertReadingImageCurrent(current);
    if (this.mangaImagePending >= (priority === 'foreground' ? 16 : 12)) throw new Error('MANGA_DECODE_CAPACITY');
    if (this.mangaImagePending === 0) {
      this.mangaImageTail = new Promise<void>((resolve): void => { this.mangaImageIdle = resolve; });
    }
    this.mangaImagePending++;
    return new Promise<T>((resolve, reject): void => {
      this.mangaImageQueue.push({ priority, run: async (): Promise<void> => {
        const work: MangaImageWork = {};
        try { this.assertReadingImageCurrent(current); resolve(await run(work)); }
        catch (error) { reject(error); }

      } });
      this.drainMangaImageWork();
    });
  }

  /** Foreground and offline work each own one allocating slot. */
  private drainMangaImageWork(): void {
    this.startMangaImageWork(true);
    this.startMangaImageWork(false);
  }

  private startMangaImageWork(foreground: boolean): void {
    if (foreground ? this.mangaImageForegroundActive : this.mangaImageBackgroundActive) return;
    let index = this.mangaImageQueue.findIndex(job => job.priority === (foreground ? 'foreground' : 'chapter'));
    if (!foreground) {
      const download = this.mangaImageQueue.findIndex(job => job.priority === 'download' || job.priority === 'background');
      if (download < 0) this.mangaChapterBurst = 0;
      else if (index < 0 || this.mangaChapterBurst >= 4) {
        index = download;
        this.mangaChapterBurst = 0;
      } else this.mangaChapterBurst++;
    }
    if (index < 0) return;
    const job = this.mangaImageQueue.splice(index, 1)[0];
    if (foreground) this.mangaImageForegroundActive = true;
    else this.mangaImageBackgroundActive = true;
    void job.run().finally((): void => {
      if (foreground) this.mangaImageForegroundActive = false;
      else this.mangaImageBackgroundActive = false;
      this.mangaImagePending--;
      if (this.mangaImagePending === 0) { this.mangaImageIdle?.(); this.mangaImageIdle = undefined; }
      this.drainMangaImageWork();
    });
  }

  private async prepareReadingImageBytes(identity: ReadingImageCacheIdentity,
    isCurrent: () => boolean, expectedSourceVersion?: string, canDispatch?: () => boolean): Promise<Uint8Array> {
    if (identity.resourceRef !== undefined) {
      if (expectedSourceVersion === undefined || identity.baseUrl === undefined) throw new Error('MANGA_DECODE_IDENTITY');
      return MangaImageTransferHost.instance.prepare({
        chapter: { sourceId: identity.sourceId, bookId: identity.bookId, chapterId: identity.baseUrl },
        manifestVersion: identity.contentVersion,
        resourceRef: identity.resourceRef,
        sourceRuleVersion: expectedSourceVersion,
      }, (params: JsonObject): Promise<ReaderCoreResultEvent> => this.ports.request('manga.resource.prepare', params,
        { shouldCancel: (): boolean => !isCurrent(), canDispatch }), isCurrent, identity.priority === 'background' ? 'background' : 'foreground');
    }
    return this.ports.fetchImageBytes(
      await this.resolveReadingImageRequest(identity.sourceId, identity.imageUrl, identity.baseUrl, isCurrent, expectedSourceVersion), isCurrent);
  }

  async markOfflineImageChapterComplete(
    chapter: ReadingImageChapterIdentity,
    resources: ReadingImageCacheIdentity[],
    isCurrent?: () => boolean,
  ): Promise<void> {
    const current = this.storage.captureValidity(chapter.sourceId, chapter.bookId, isCurrent);
    if (resources.some(resource => resource.resourceRef !== undefined)) {
      const ownedChapter: ReadingImageChapterIdentity = { ...chapter, priority: 'background' };
      const ownedResources: ReadingImageCacheIdentity[] = resources.map(resource => ({ ...resource, priority: 'background' }));
      // Acquire the image lane before the existing per-book mutation lock.
      // Digest reads own encoded bytes too; DiskCache never reenters this lane.
      return this.runMangaImageWork(current, (): Promise<void> =>
        this.storage.markChapterComplete(ownedChapter, ownedResources, current), 'background');
    }
    await this.storage.markChapterComplete({ ...chapter, priority: 'background' }, resources, current);
  }

  async isOfflineImageChapterComplete(chapter: ReadingImageChapterIdentity, manga: boolean = false,
    isCurrent?: () => boolean): Promise<boolean> {
    if (manga) {
      if (chapter.mangaDecodeRevision !== 'identity-v1' && chapter.mangaDecodeRevision !== 'bytes-v1') throw new Error('MANGA_CACHE_PROFILE_REQUIRED');
      const ownedChapter: ReadingImageChapterIdentity = { ...chapter, priority: 'background' };
      const current = this.storage.captureValidity(chapter.sourceId, chapter.bookId, isCurrent);
      return this.runMangaImageWork(current, async (): Promise<boolean> => {
        const complete = await this.storage.isChapterComplete(ownedChapter);
        this.assertReadingImageCurrent(current);
        return complete;
      }, 'background');
    }
    return this.storage.isChapterComplete({ ...chapter, priority: 'background' });
  }

  async clearOfflineBookImages(sourceId: string, bookId: string, manga: boolean = false): Promise<void> {
    this.releaseImageClearSessions(sourceId, bookId);
    await this.storage.clearBook(sourceId, bookId, manga);
  }

  async clearCapturedFiles(scope: ReadingImageClearScope, files: string[], current: () => boolean): Promise<void> {
    if (scope.chapterIndex === undefined && current()) this.releaseImageClearSessions(scope.sourceId, scope.bookId);
    await this.storage.clearCapturedFiles(scope, files, current);
  }

  private releaseImageClearSessions(sourceId: string, bookId: string): void {
    for (const [sessionId, session] of this.mangaDisplaySessions) {
      if (session.scope.sourceId === sourceId && session.scope.bookId === bookId) this.endMangaDisplaySession(sessionId);
    }
  }

  async listMangaDownloadChapters(sourceId: string, bookId: string, isCurrent?: () => boolean):
    Promise<Array<{ sourceId: string; bookId: string; chapterId: string; }>> {
    return this.storage.listMangaDownloadChapters(sourceId, bookId, isCurrent);
  }

  async listMangaDownloadVersions(chapter: { sourceId: string; bookId: string; chapterId: string; },
    isCurrent?: () => boolean): Promise<string[]> {
    return this.storage.listMangaDownloadVersions(chapter, isCurrent);
  }

  async deleteMangaDownload(chapter: { sourceId: string; bookId: string; chapterId: string; },
    manifestVersion: string, isCurrent?: () => boolean): Promise<boolean> {
    return this.storage.deleteMangaVersion({ ...chapter, contentVersion: manifestVersion }, isCurrent);
  }

  invalidateMangaClassifications(scope?: { sourceId: string; bookId: string; chapterId?: string; }): void {
    this.storage.invalidateMangaClassifications(scope);
  }

  private async resolveReadingImageRequest(
    sourceId: string,
    imageUrl: string,
    baseUrl: string | undefined,
    isCurrent?: () => boolean,
    expectedSourceVersion?: string,
  ): Promise<JsonObject> {
    const params: JsonObject = { sourceId, imageUrl };
    if (expectedSourceVersion !== undefined) params['expectedSourceVersion'] = expectedSourceVersion;
    const canonicalBaseUrl = canonicalReadingImageBaseUrl(baseUrl);
    if (canonicalBaseUrl !== undefined) {
      params['baseUrl'] = canonicalBaseUrl;
    }
    // The SDK's shouldCancel is the logical inverse of the isCurrent guard
    // that the rest of the image chain already agrees on; without the flip a
    // still-current selection cancels its own request on the first poll.
    const descriptor = await this.ports.request('source.imageRequest', params, {
      shouldCancel: isCurrent === undefined ? undefined : (): boolean => !isCurrent(),
    });
    this.assertReadingImageCurrent(isCurrent);
    const request = descriptor.data['request'];
    if (request === null || typeof request !== 'object' || Array.isArray(request)) {
      throw new Error('source.imageRequest returned an invalid Host request descriptor');
    }
    return request as JsonObject;
  }

  private readingImageCacheIdentity(
    sourceId: string,
    bookId: string,
    chapterIndex: number,
    contentVersion: string,
    imageUrl: string,
    baseUrl: string | undefined,
  ): ReadingImageCacheIdentity {
    return {
      sourceId,
      bookId,
      chapterIndex,
      contentVersion,
      imageUrl,
      baseUrl: canonicalReadingImageBaseUrl(baseUrl),
    };
  }

  /** Release one Host-created display resource after session eviction/teardown. */
  releaseReadingImage(fileUri: string, pixelMap?: image.PixelMap): void {
    ReadingBodyImageHost.instance.release(fileUri, pixelMap);
  }

  private assertReadingImageCurrent(isCurrent?: () => boolean): void {
    if (isCurrent !== undefined && !isCurrent()) {
      throw new Error('reading body image request was cancelled');
    }
    if (this.ports.retired()) {
      throw new Error('Reader Host is no longer available after teardown');
    }
  }

  private admitReadingImage(
    payload: ReadingBodyImagePayload,
    isCurrent?: () => boolean,
  ): ReadingBodyImagePayload {
    try {
      this.assertReadingImageCurrent(isCurrent);
      return payload;
    } catch (error) {
      ReadingBodyImageHost.instance.release(payload.fileUri, payload.pixelMap);
      throw error;
    }
  }
}
