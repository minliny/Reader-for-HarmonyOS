import type { JsonObject, ReaderCoreResultEvent, ReaderCoreUpdateEvent } from '@reader/core-harmony';
import { runBookSourceWorkers } from '../../../app/BookRequestScheduler';
import {
  COVER_CHANGE_DISCOVERY_CONCURRENCY,
  COVER_CHANGE_SOURCE_TIMEOUT_MS,
  extractCoverCandidatesFromSearchBooks,
  mergeCoverCandidates,
  nonBlank,
  type CoverCandidateView,
  type CoverSearchBookLike,
} from '../../../common/reading/CoverChangePolicy';

export interface CoverChangeRuntimePort {
  request(
    method: string,
    params?: JsonObject,
    options?: {
      timeoutMs?: number;
      onUpdate?: (event: ReaderCoreUpdateEvent) => void;
      shouldCancel?: () => boolean;
    },
  ): Promise<ReaderCoreResultEvent>;
}

export interface CoverDiscoverySource {
  readonly sourceId: string;
  readonly sourceName: string;
  readonly needsDecode: boolean;
}

export interface CoverDiscoveryQuery {
  readonly sourceId: string;
  readonly bookId: string;
  readonly title: string;
  readonly author?: string;
  readonly contentKind?: string;
}

export interface CoverDiscoveryUpdate {
  readonly candidates: CoverCandidateView[];
  readonly completedSources: number;
  readonly totalSources: number;
}

export interface CoverDiscoveryResult {
  readonly candidates: CoverCandidateView[];
  readonly totalSources: number;
}

export interface CoverCommitInput {
  readonly sourceId: string;
  readonly bookId: string;
  readonly customCoverUrl: string | null;
  readonly customCoverSourceId: string | null;
}

export interface CoverCommitReceipt {
  readonly coverUrl?: string;
  readonly customCoverUrl?: string;
  readonly customCoverSourceId?: string;
  readonly effectiveCoverUrl?: string;
  readonly effectiveCoverSourceId?: string;
}

function asBookLike(raw: unknown): CoverSearchBookLike | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as JsonObject;
  return {
    title: typeof obj['title'] === 'string' ? obj['title'] : undefined,
    name: typeof obj['name'] === 'string' ? obj['name'] : undefined,
    author: typeof obj['author'] === 'string' ? obj['author'] : undefined,
    coverUrl: typeof obj['coverUrl'] === 'string' ? obj['coverUrl'] : undefined,
  };
}

function decodeBookList(raw: unknown): CoverSearchBookLike[] {
  if (!Array.isArray(raw)) return [];
  const books: CoverSearchBookLike[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = asBookLike(raw[i]);
    if (item !== undefined) books.push(item);
  }
  return books;
}

function isNetworkFailure(error: unknown): boolean {
  if (typeof error === 'object' && error !== null) {
    const eventError = (error as { event?: { error?: { details?: Record<string, unknown> } } }).event?.error;
    if (eventError?.details?.['category'] === 'NETWORK_ENVIRONMENT') return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  const lower = message.toLowerCase();
  return lower.includes('network_environment') ||
    lower.includes('network_error') ||
    lower.includes('offline') ||
    lower.includes('unreachable') ||
    lower.includes('no network') ||
    lower.includes('dns');
}

function seedRelatedCandidates(
  rawBooks: unknown,
  sourceMap: ReadonlyMap<string, CoverDiscoverySource>,
  targetTitle: string,
  targetAuthor: string | undefined,
): CoverCandidateView[] {
  if (!Array.isArray(rawBooks)) return [];
  const authorNeedle = (targetAuthor ?? '').trim().toLowerCase();
  const titleNeedle = targetTitle.trim().toLowerCase();
  const matched: Array<{ exactAuthor: boolean; candidate: CoverCandidateView }> = [];
  for (let i = 0; i < rawBooks.length; i += 1) {
    const raw = rawBooks[i];
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const obj = raw as JsonObject;
    const origin = nonBlank(typeof obj['origin'] === 'string' ? obj['origin'] : undefined);
    const coverUrl = nonBlank(typeof obj['coverUrl'] === 'string' ? obj['coverUrl'] : undefined);
    if (origin === undefined || coverUrl === undefined) continue;
    const source = sourceMap.get(origin);
    if (source === undefined) continue;
    const bookName = nonBlank(typeof obj['name'] === 'string' ? obj['name'] : undefined) ??
      nonBlank(typeof obj['title'] === 'string' ? obj['title'] : undefined) ?? '';
    if (titleNeedle.length > 0 && bookName.toLowerCase() !== titleNeedle) continue;
    const author = nonBlank(typeof obj['author'] === 'string' ? obj['author'] : undefined);
    const exactAuthor = authorNeedle.length > 0 && author !== undefined && author.toLowerCase() === authorNeedle;
    matched.push({
      exactAuthor,
      candidate: {
        sourceId: source.sourceId,
        sourceName: source.sourceName,
        coverUrl,
        bookName,
        author,
        needsDecode: source.needsDecode,
      },
    });
  }
  matched.sort((a, b): number => Number(b.exactAuthor) - Number(a.exactAuthor));
  return mergeCoverCandidates([], matched.map((entry): CoverCandidateView => entry.candidate));
}

export class CoverChangeGateway {
  private readonly runtime: CoverChangeRuntimePort;

  constructor(runtime: CoverChangeRuntimePort) {
    this.runtime = runtime;
  }

  async discover(
    query: CoverDiscoveryQuery,
    sources: CoverDiscoverySource[],
    onProgress: (update: CoverDiscoveryUpdate) => void,
    shouldCancel: () => boolean,
  ): Promise<CoverDiscoveryResult> {
    const totalSources = sources.length;
    if (totalSources === 0 || query.title.trim().length === 0 || shouldCancel()) {
      return { candidates: [], totalSources };
    }
    const sourceMap = new Map<string, CoverDiscoverySource>();
    for (let i = 0; i < sources.length; i += 1) {
      sourceMap.set(sources[i].sourceId, sources[i]);
    }
    let accumulated: CoverCandidateView[] = [];
    let completedSources = 0;
    let networkErrors = 0;
    let lastNetworkError: unknown = undefined;

    // 1. Seed immediately from cached related search hits so existing covers appear instantly.
    try {
      const relatedParams: JsonObject = {
        identity: { sourceId: query.sourceId, bookId: query.bookId },
        name: query.title,
        author: query.author ?? '',
        limit: 128,
      };
      if (query.contentKind === 'manga') relatedParams['mode'] = 'mangaCandidates';
      const related = await this.runtime.request('search-book.related', relatedParams, {
        timeoutMs: COVER_CHANGE_SOURCE_TIMEOUT_MS,
        shouldCancel,
      });
      if (!shouldCancel()) {
        const seeded = seedRelatedCandidates(related.data['books'], sourceMap, query.title, query.author);
        if (seeded.length > 0) {
          accumulated = mergeCoverCandidates(accumulated, seeded);
          onProgress({ candidates: seeded, completedSources: 0, totalSources });
        }
      }
    } catch (_) {
      // Cache seed is best-effort; live concurrent search still proceeds.
    }

    if (shouldCancel()) {
      return { candidates: accumulated, totalSources };
    }

    // 2. Fan out `book.search` across matching enabled sources with bounded concurrency and per-source timeout.
    await runBookSourceWorkers(
      sources,
      COVER_CHANGE_DISCOVERY_CONCURRENCY,
      async (source: CoverDiscoverySource): Promise<void> => {
        if (shouldCancel()) return;
        let found: CoverCandidateView[] = [];
        try {
          const response = await this.runtime.request(
            'book.search',
            {
              sourceId: source.sourceId,
              keyword: query.title,
              page: 1,
            },
            {
              timeoutMs: COVER_CHANGE_SOURCE_TIMEOUT_MS,
              shouldCancel,
            },
          );
          if (shouldCancel()) return;
          const books = decodeBookList(response.data['books']);
          found = extractCoverCandidatesFromSearchBooks(
            books,
            source.sourceId,
            source.sourceName,
            source.needsDecode,
            query.title,
            query.author,
          );
        } catch (error) {
          if (shouldCancel()) return;
          if (isNetworkFailure(error)) {
            networkErrors += 1;
            lastNetworkError = error;
          }
        }
        if (shouldCancel()) return;
        completedSources += 1;
        if (found.length > 0) {
          accumulated = mergeCoverCandidates(accumulated, found);
        }
        onProgress({ candidates: found, completedSources, totalSources });
      },
      async (): Promise<boolean> => !shouldCancel(),
    );

    if (!shouldCancel() && accumulated.length === 0 && networkErrors > 0 && networkErrors === totalSources) {
      throw lastNetworkError ?? new Error('NETWORK_ENVIRONMENT offline');
    }
    return { candidates: accumulated, totalSources };
  }

  async commit(input: CoverCommitInput): Promise<CoverCommitReceipt> {
    const params: JsonObject = {
      sourceId: input.sourceId,
      bookId: input.bookId,
      customCoverUrl: input.customCoverUrl,
    };
    if (input.customCoverUrl !== null) {
      params['customCoverSourceId'] = input.customCoverSourceId;
    }
    const response = await this.runtime.request('bookshelf.book.update', params);
    const rawBook = response.data['book'];
    if (rawBook === null || typeof rawBook !== 'object' || Array.isArray(rawBook)) {
      throw new Error('bookshelf.book.update returned an invalid book');
    }
    const book = rawBook as JsonObject;
    return {
      coverUrl: nonBlank(typeof book['coverUrl'] === 'string' ? book['coverUrl'] : undefined),
      customCoverUrl: nonBlank(typeof book['customCoverUrl'] === 'string' ? book['customCoverUrl'] : undefined),
      customCoverSourceId: nonBlank(typeof book['customCoverSourceId'] === 'string' ? book['customCoverSourceId'] : undefined),
      effectiveCoverUrl: nonBlank(typeof book['effectiveCoverUrl'] === 'string' ? book['effectiveCoverUrl'] : undefined),
      effectiveCoverSourceId: nonBlank(typeof book['effectiveCoverSourceId'] === 'string' ? book['effectiveCoverSourceId'] : undefined),
    };
  }
}
