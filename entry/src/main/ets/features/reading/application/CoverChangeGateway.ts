import type { JsonObject, ReaderCoreResultEvent, ReaderCoreUpdateEvent } from '@reader/core-harmony';
import type { CoverCandidateView } from '../../../common/reading/CoverChangePolicy';
import { nonBlank } from '../../../common/reading/CoverChangePolicy';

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

function decodeCandidate(raw: unknown): CoverCandidateView | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as JsonObject;
  const sourceId = nonBlank(typeof obj['sourceId'] === 'string' ? obj['sourceId'] : undefined);
  const coverUrl = nonBlank(typeof obj['coverUrl'] === 'string' ? obj['coverUrl'] : undefined);
  const bookName = typeof obj['bookName'] === 'string' ? obj['bookName'].trim() : '';
  if (sourceId === undefined || coverUrl === undefined) return undefined;
  const sourceNameRaw = typeof obj['sourceName'] === 'string' ? obj['sourceName'].trim() : '';
  const author = nonBlank(typeof obj['author'] === 'string' ? obj['author'] : undefined);
  return {
    sourceId,
    sourceName: sourceNameRaw.length > 0 ? sourceNameRaw : sourceId,
    coverUrl,
    bookName,
    author,
    needsDecode: obj['needsDecode'] === true,
  };
}

function decodeCandidates(raw: unknown): CoverCandidateView[] {
  if (!Array.isArray(raw)) return [];
  const items: CoverCandidateView[] = [];
  for (const row of raw) {
    const decoded = decodeCandidate(row);
    if (decoded !== undefined) items.push(decoded);
  }
  return items;
}

function asNonNegativeInt(raw: unknown, fallback: number): number {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : fallback;
}

export class CoverChangeGateway {
  private readonly runtime: CoverChangeRuntimePort;

  constructor(runtime: CoverChangeRuntimePort) {
    this.runtime = runtime;
  }

  async discover(
    sourceId: string,
    bookId: string,
    sourceIds: string[],
    onProgress: (update: CoverDiscoveryUpdate) => void,
    shouldCancel: () => boolean,
  ): Promise<CoverDiscoveryResult> {
    if (sourceIds.length === 0) {
      return { candidates: [], totalSources: 0 };
    }
    const response = await this.runtime.request(
      'change.cover',
      {
        sourceId,
        bookId,
        sourceIds,
      },
      {
        timeoutMs: 120_000,
        shouldCancel,
        onUpdate: (event: ReaderCoreUpdateEvent): void => {
          if (event.kind !== 'coverDiscoveryProgress') return;
          const data = event.data;
          if (data === null || typeof data !== 'object' || Array.isArray(data)) return;
          const payload = data as JsonObject;
          onProgress({
            candidates: decodeCandidates(payload['candidates']),
            completedSources: asNonNegativeInt(payload['completedSources'], 0),
            totalSources: asNonNegativeInt(payload['totalSources'], sourceIds.length),
          });
        },
      },
    );
    return {
      candidates: decodeCandidates(response.data['candidates']),
      totalSources: sourceIds.length,
    };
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
