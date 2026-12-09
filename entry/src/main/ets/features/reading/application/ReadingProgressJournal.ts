import type { LocalReadingAnchor, LocalReadingLayout, LocalReadingProgressState } from '../../../common/reading/LocalReadingFlowTypes';
import { registerLibraryActivationCacheReset } from '../../../app/ReaderLibraryActivationRegistry';

export interface ReadingProgressCheckpointIntent {
  sequence: number;
  title?: string;
  anchor: LocalReadingAnchor;
  layout: LocalReadingLayout;
  baseline?: LocalReadingProgressState;
  writeDispatched: boolean;
  readonly phase?: 'prepared' | 'dispatched';
  transactionId?: string;
}

export class ReadingProgressJournalCorruptError extends Error {
  constructor(message = 'READING_PROGRESS_JOURNAL_CORRUPT') {
    super(message);
    this.name = 'ReadingProgressJournalCorruptError';
  }
}
export interface ReadingProgressCheckpoint {
  sourceId: string;
  bookId: string;
  sequence: number;
  active?: ReadingProgressCheckpointIntent;
  tail?: ReadingProgressCheckpointIntent;
}
export interface ReadingProgressJournalStorage {
  read(): Promise<string>;
  write(raw: string): Promise<void>;
  quarantine?(): Promise<void>;
}

interface ReadingProgressJournalDocument { version: number; records: ReadingProgressCheckpoint[]; quarantined?: ReadingProgressCheckpoint[]; }

/** One finite checkpoint per book, sharing the platform AtomicFile adapter.
 * This stores position/CAS facts only, never a page, body, image or callback. */
export class ReadingProgressJournal {
  private readonly storage: ReadingProgressJournalStorage;
  private quarantined: ReadingProgressCheckpoint[] = [];
  private records: ReadingProgressCheckpoint[] | undefined;
  private corruptBlocked: boolean = false;
  private lane: Promise<void> = Promise.resolve();
  constructor(storage: ReadingProgressJournalStorage, scope?: object) {
    this.storage = storage;
    registerLibraryActivationCacheReset((): void => {
      this.records = undefined;
      this.quarantined = [];
      this.corruptBlocked = false;
    }, scope);
  }

  async all(): Promise<ReadingProgressCheckpoint[]> {
    return this.serial(async (): Promise<ReadingProgressCheckpoint[]> => {
      await this.load(); return this.copy(this.records as ReadingProgressCheckpoint[]);
    });
  }
  async read(sourceId: string, bookId: string): Promise<ReadingProgressCheckpoint | undefined> {
    return (await this.all()).find(record => record.sourceId === sourceId && record.bookId === bookId);
  }
  async put(record: ReadingProgressCheckpoint): Promise<void> {
    const captured = this.copy(record);
    await this.serial(async (): Promise<void> => {
      await this.load();
      const records = this.records as ReadingProgressCheckpoint[];
      const old = records.find(value => this.sameBook(value, captured));
      if (old !== undefined && old.sequence > captured.sequence) return;
      const nextRecords = [...records.filter(value => !this.sameBook(value, captured)), captured];
      await this.save(nextRecords);
      this.records = nextRecords;
    });
  }
  async clear(sourceId: string, bookId: string, sequence: number): Promise<void> {
    await this.serial(async (): Promise<void> => {
      await this.load();
      const records = this.records as ReadingProgressCheckpoint[];
      const old = records.find(value => value.sourceId === sourceId && value.bookId === bookId);
      if (old === undefined || old.sequence > sequence) return;
      const nextRecords = records.filter(value => value !== old);
      await this.save(nextRecords);
      this.records = nextRecords;
    });
  }

  /**
   * Unlocks `corruptBlocked` after quarantine or clears unreadable corrupt storage
   * so startup journal drain can recover cleanly without deadlocking future writes.
   */
  async recoverAfterCorrupt(): Promise<boolean> {
    return this.serial(async (): Promise<boolean> => {
      if (this.corruptBlocked) {
        this.corruptBlocked = false;
        this.records = [];
        this.quarantined = [];
        return true;
      }
      if (this.records === undefined) {
        if (this.storage.quarantine) {
          await this.storage.quarantine();
        } else {
          await this.storage.write('');
        }
        this.records = [];
        this.quarantined = [];
        return true;
      }
      return false;
    });
  }
  private async load(): Promise<void> {
    if (this.corruptBlocked) throw new ReadingProgressJournalCorruptError();
    if (this.records !== undefined) return;
    const raw = await this.storage.read();
    if (raw === '') { this.records = []; return; }
    let value: ReadingProgressJournalDocument;
    try {
      value = JSON.parse(raw) as ReadingProgressJournalDocument;
      if (value?.version !== 1 || !Array.isArray(value.records) ||
        (value.quarantined !== undefined && !Array.isArray(value.quarantined))) throw new Error('READING_PROGRESS_JOURNAL_INVALID');
    } catch (error) {
      if (!this.storage.quarantine) throw error;
      await this.storage.quarantine();
      this.corruptBlocked = true;
      throw new ReadingProgressJournalCorruptError();
    }

    const counts = new Map<string, number>();
    for (const record of value.records) {
      const key = this.bookKey(record);
      if (key !== undefined) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const admitted: ReadingProgressCheckpoint[] = [];
    const rejected: ReadingProgressCheckpoint[] = [];
    for (const record of value.records) {
      const key = this.bookKey(record);
      if (key !== undefined && counts.get(key) === 1 && this.validCheckpoint(record)) admitted.push(record);
      else rejected.push(record);
    }
    const quarantined = (value.quarantined ?? []).concat(rejected);
    if (rejected.length > 0) await this.save(admitted, quarantined);
    this.quarantined = quarantined;
    this.records = admitted;
  }

  private bookKey(record: ReadingProgressCheckpoint): string | undefined {
    if (!record || typeof record.sourceId !== 'string' || !record.sourceId ||
      typeof record.bookId !== 'string' || !record.bookId) return undefined;
    return JSON.stringify([record.sourceId, record.bookId]);
  }

  private validCheckpoint(record: ReadingProgressCheckpoint): boolean {
    if (!Number.isSafeInteger(record.sequence) || record.sequence < 1 || (!record.active && !record.tail)) return false;
    for (const intent of [record.active, record.tail]) {
      if (intent === undefined) continue;
      if (!intent) return false;
      const anchor = intent.anchor;
      if (!Number.isSafeInteger(intent.sequence) || intent.sequence < 1 || intent.sequence > record.sequence ||
        typeof intent.writeDispatched !== 'boolean' || !anchor ||
        !Number.isSafeInteger(anchor.chapterIndex) || anchor.chapterIndex < 0 ||
        !Number.isSafeInteger(anchor.chapterOffset) || anchor.chapterOffset < 0 ||
        !Number.isFinite(anchor.chapterProgress) || anchor.chapterProgress < 0 || anchor.chapterProgress > 1 ||
        !intent.layout || !Number.isFinite(intent.layout.viewportWidth) || intent.layout.viewportWidth <= 0 ||
        !Number.isFinite(intent.layout.viewportHeight) || intent.layout.viewportHeight <= 0 ||
        (intent.baseline !== undefined && !intent.baseline.progressRevision) ||
        (intent.phase !== undefined && intent.phase !== 'prepared' && intent.phase !== 'dispatched') ||
        (intent.phase === 'dispatched' && !intent.writeDispatched) ||
        (intent.phase === 'prepared' && intent.writeDispatched) ||
        (intent.writeDispatched && intent.baseline === undefined) ||
        (intent.transactionId !== undefined && (typeof intent.transactionId !== 'string' || !intent.transactionId)))
        return false;
    }
    return true;
  }

  private save(records: ReadingProgressCheckpoint[], quarantined = this.quarantined): Promise<void> {
    return this.storage.write(JSON.stringify({ version: 1, records, quarantined: quarantined.length ? quarantined : undefined }));
  }

  private sameBook(a: ReadingProgressCheckpoint, b: ReadingProgressCheckpoint): boolean {
    return a.sourceId === b.sourceId && a.bookId === b.bookId;
  }
  private copy<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
  private async serial<T>(work: () => Promise<T>): Promise<T> {
    const operation = this.lane.then(work);
    this.lane = operation.then((): void => {}, (): void => {});
    return operation;
  }
}
