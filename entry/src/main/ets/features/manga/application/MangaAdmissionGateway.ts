import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ReadingGatewayImage, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import type { ReadingGatewayRuntime } from '../../reading/application/ReadingGatewayRuntime';
import { MangaSessionGateway, MangaResourceGateway, type MangaResourcePage } from './MangaSession';
import type { MangaChapterResult, MangaFirstImageReceipt } from '../../../common/MangaContracts';
import {
  classifyRemoteReadingCommandFailure, RemoteReadingGatewayError, type RemoteReadingCommand,
} from '../../../common/reading/RemoteReadingContract';

interface MangaPreparedFirstImage { chapter: MangaChapterResult; image: ReadingGatewayImage; }

function mangaAdmissionFailure(command: RemoteReadingCommand, error: unknown): RemoteReadingGatewayError {
  if (error instanceof RemoteReadingGatewayError) return error;
  return classifyRemoteReadingCommandFailure(command, error);
}

/** First-image admission over the existing preparation intent and Host owner. */
export class MangaAdmissionGateway {
  private readonly runtime: ReadingGatewayRuntime;
  constructor(runtime: ReadingGatewayRuntime) { this.runtime = runtime; }

  async verify(session: RemoteReadingSession, current: () => boolean, revision?: number): Promise<void> {
    const prepared = await this.prepare(session, current, revision);
    new MangaResourceGateway(this.runtime).release(prepared.image);
  }

  async admit(session: RemoteReadingSession, book: JsonObject, revision: number,
    current: () => boolean, onBeforeShelfAdd?: () => void): Promise<ReaderCoreResultEvent> {
    const prepared = await this.prepare(session, current, revision);
    const chapter = prepared.chapter;
    const image = prepared.image;
    const first = chapter.manifest.pages[0];
    try {
      if (!current()) throw new RemoteReadingGatewayError('cancelled', 'MANGA_ADMISSION_CANCELLED', 'chapter.content');
      const receipt: MangaFirstImageReceipt = { chapter: chapter.manifest.chapter,
        chapterIndex: chapter.chapterIndex, manifestVersion: chapter.manifest.manifestVersion,
        sourceRuleVersion: chapter.manifest.sourceRuleVersion, decodeRevision: chapter.manifest.decodeRevision,
        pageId: first.pageId, resourceRef: first.resourceRef, imageRevision: image.revision,
        width: image.width, height: image.height };
      const params: JsonObject = { requireReadable: true, preparationRevision: revision, mangaFirstImage: receipt as unknown as JsonObject };
      for (const key of Object.keys(book)) if (!(key in params)) params[key] = book[key];
      onBeforeShelfAdd?.();
      return await this.runtime.request('bookshelf.add', params, { shouldCancel: (): boolean => !current() });
    } finally { new MangaResourceGateway(this.runtime).release(image); }
  }

  private async prepare(session: RemoteReadingSession, current: () => boolean,
    revision?: number): Promise<MangaPreparedFirstImage> {
    if (!current()) throw new RemoteReadingGatewayError('cancelled', 'MANGA_ADMISSION_CANCELLED', 'chapter.content');
    const entry = session.entries.find(row => row.navigable !== false && row.url.trim().length > 0);
    if (entry === undefined || session.contentKind !== 'manga') {
      throw new RemoteReadingGatewayError('invalidResponse', 'MANGA_ADMISSION_CATALOG_REQUIRED', 'chapter.content');
    }
    const gateway = new MangaSessionGateway(this.runtime);
    let chapter: MangaChapterResult;
    try {
      chapter = await gateway.chapter(session.identity.sourceId,
        session.identity.bookId, entry.index, 'cacheFirst', current, undefined, revision);
    } catch (error) {
      throw mangaAdmissionFailure('chapter.content', error);
    }
    try { return { chapter, image: await this.loadFirst(session, chapter, current) }; }
    catch (error) {
      // Cached manifests deliberately omit expiring transport descriptors.
      // Renew once only when their bytes are absent; never retry a live request.
      if (!current() || !chapter.cached || chapter.resources.length > 0 ||
        chapter.manifest.sourceRuleVersion !== session.sourceVersion) {
        throw mangaAdmissionFailure('chapter.content', error);
      }
      try {
        chapter = await gateway.chapter(session.identity.sourceId, session.identity.bookId,
          entry.index, 'refresh', current, chapter.manifest.manifestVersion, revision);
      } catch (refreshError) {
        throw mangaAdmissionFailure('chapter.content', refreshError);
      }
      try {
        return { chapter, image: await this.loadFirst(session, chapter, current) };
      } catch (refreshImageError) {
        throw mangaAdmissionFailure('chapter.content', refreshImageError);
      }
    }
  }

  private async loadFirst(session: RemoteReadingSession, chapter: MangaChapterResult,
    current: () => boolean): Promise<ReadingGatewayImage> {
    if (chapter.manifest.sourceRuleVersion !== session.sourceVersion) {
      throw new RemoteReadingGatewayError('sourceVersionChanged', 'MANGA_ADMISSION_SOURCE_CHANGED', 'chapter.content');
    }
    const first = chapter.manifest.pages[0];
    const binding = chapter.resources.find(row => row.resourceRef === first.resourceRef)?.request;
    const page: MangaResourcePage = { url: binding?.url ?? first.resourceRef, resourceRef: first.resourceRef,
      referrer: binding?.referrer, requestRule: binding?.requestRule, headers: binding?.headers };
    try {
      return await new MangaResourceGateway(this.runtime).loadPage({ sourceId: session.identity.sourceId, bookId: session.identity.bookId,
        sourceRuleVersion: chapter.manifest.sourceRuleVersion, decodeRevision: chapter.manifest.decodeRevision, chapterIndex: chapter.chapterIndex,
        chapterUrl: chapter.manifest.chapter.chapterId, contentVersion: chapter.manifest.manifestVersion },
        page, binding !== undefined, current, 0);
    } catch (error) {
      throw mangaAdmissionFailure('chapter.content', error);
    }
  }
}
