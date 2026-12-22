export interface ReaderContinuationPayload {
  readonly version: 1;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex?: number;
  readonly bookTitle: string;
  readonly bookAuthor?: string;
  readonly contentKind?: 'text' | 'manga' | 'audio';
}

const CONTINUATION_PARAM_KEY = 'readerContinuationPayload';

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function serializeReaderContinuationPayload(payload: ReaderContinuationPayload): string {
  return JSON.stringify(payload);
}

export function parseReaderContinuationPayload(raw: unknown): ReaderContinuationPayload | undefined {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 4096) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (_) {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const record = parsed as Record<string, unknown>;
  if (record['version'] !== 1) return undefined;
  const sourceId = nonEmptyString(record['sourceId']);
  const bookId = nonEmptyString(record['bookId']);
  const bookTitle = nonEmptyString(record['bookTitle']);
  if (sourceId === undefined || bookId === undefined || bookTitle === undefined) return undefined;
  const rawChapter = record['chapterIndex'];
  const chapterIndex = typeof rawChapter === 'number' && Number.isSafeInteger(rawChapter) && rawChapter >= 0
    ? rawChapter
    : undefined;
  const bookAuthor = nonEmptyString(record['bookAuthor']);
  const rawKind = record['contentKind'];
  const contentKind = rawKind === 'text' || rawKind === 'manga' || rawKind === 'audio' ? rawKind : undefined;
  if (contentKind !== undefined) {
    return {
      version: 1,
      sourceId,
      bookId,
      chapterIndex,
      bookTitle,
      bookAuthor,
      contentKind,
    };
  }
  return {
    version: 1,
    sourceId,
    bookId,
    chapterIndex,
    bookTitle,
    bookAuthor,
  };
}

class ReaderContinuationStore {
  active: ReaderContinuationPayload | undefined = undefined;
  activeOwner: object | undefined = undefined;
  incoming: ReaderContinuationPayload | undefined = undefined;
  readonly listeners: Set<() => void> = new Set();
}

/** Pure continuation state owner bridging active reading context and EntryAbility.onContinue. */
export class ReaderContinuationState {
  private static readonly store: ReaderContinuationStore = new ReaderContinuationStore();

  static setActive(payload: ReaderContinuationPayload | undefined, owner?: object): void {
    if (payload === undefined && owner !== undefined &&
      ReaderContinuationState.store.activeOwner !== undefined &&
      ReaderContinuationState.store.activeOwner !== owner) {
      return;
    }
    ReaderContinuationState.store.active = payload;
    ReaderContinuationState.store.activeOwner = payload === undefined ? undefined : owner;
  }

  static clear(owner?: object): void {
    if (owner !== undefined &&
      ReaderContinuationState.store.activeOwner !== undefined &&
      ReaderContinuationState.store.activeOwner !== owner) {
      return;
    }
    ReaderContinuationState.store.active = undefined;
    ReaderContinuationState.store.activeOwner = undefined;
    if (owner === undefined) ReaderContinuationState.store.incoming = undefined;
  }

  static writeToWantParam(wantParam: Record<string, Object>): boolean {
    if (ReaderContinuationState.store.active === undefined) return false;
    wantParam[CONTINUATION_PARAM_KEY] = serializeReaderContinuationPayload(ReaderContinuationState.store.active);
    return true;
  }

  static stageFromWant(parameters?: Record<string, Object> | undefined): boolean {
    const payload = parseReaderContinuationPayload(parameters?.[CONTINUATION_PARAM_KEY]);
    if (payload === undefined) return false;
    ReaderContinuationState.store.incoming = payload;
    for (const listener of Array.from(ReaderContinuationState.store.listeners)) {
      if (!ReaderContinuationState.store.listeners.has(listener)) continue;
      try {
        listener();
      } catch (_) { /* Continuation observer failures stay isolated. */ }
    }
    return true;
  }

  static peekIncoming(): ReaderContinuationPayload | undefined {
    return ReaderContinuationState.store.incoming;
  }

  static consumeIncoming(): ReaderContinuationPayload | undefined {
    const payload = ReaderContinuationState.store.incoming;
    ReaderContinuationState.store.incoming = undefined;
    return payload;
  }

  static subscribeIncoming(listener: () => void): () => void {
    ReaderContinuationState.store.listeners.add(listener);
    return (): void => {
      ReaderContinuationState.store.listeners.delete(listener);
    };
  }
}
