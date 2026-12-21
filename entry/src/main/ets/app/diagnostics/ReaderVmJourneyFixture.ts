import type { JsonObject } from '@reader/core-harmony';
import { ReaderCoreGateway } from '../ReaderCoreGateway';
import type { ReaderRuntimeOwner } from '../ReaderRuntimeOwner';
import { ReadingSessionGateway } from '../../features/reading/application/ReadingSessionGateway';
import { SourceGateway } from '../../features/source/application/SourceGateway';
import { listPendingSwitches, rollbackSwitch } from '../../features/source/application/SourceSwitchGateway';
import { canonicalRulePayloadJson } from '../BundledBookSourceSupply';
import { prepareReaderPublicLongBook } from './ReaderPublicLongBook';
import {
  isReaderVmJourneyFixtureId,
  type ReaderPublicFixtureScope,
} from '../../common/diagnostics/ReaderPublicFixtureScope';
import { READER_VM_AUTHOR, READER_VM_EXTRA_SHELF_TITLES, READER_VM_IMPORT_SOURCE,
  READER_VM_LOCAL_TITLE, READER_VM_SHELF_SOURCE, READER_VM_SHELF_TITLE, readerVmJourneyBookId, readerVmJourneySources,
  readerVmJourneyTitle } from '../../common/diagnostics/ReaderVmJourneyData';

/** Rebuild only the known public starting rows. Refuse an unexpected scope or
 * foreign records before any write to the isolated store. */
export async function prepareReaderVmJourneyFixture(owner: ReaderRuntimeOwner,
  fixture: ReaderPublicFixtureScope, sourceSwitchChapterStart: boolean = false): Promise<void> {
  const current = (): boolean => isReaderVmJourneyFixtureId(fixture.id) && owner.isCurrentPublicFixture(fixture);
  const requireCurrent = (): void => {
    if (!current()) throw new Error('VM_JOURNEY_FIXTURE_RETIRED');
  };
  requireCurrent();
  const bookshelf = new ReaderCoreGateway(owner);
  const source = new SourceGateway(owner);
  const expected = readerVmJourneySources();
  let imported = await source.loadSources(undefined, true, current);
  requireCurrent();
  if (imported.some(row => row.sourceId !== READER_VM_IMPORT_SOURCE &&
    !expected.some(definition => definition['bookSourceUrl'] === row.sourceId))) {
    throw new Error('VM_JOURNEY_FIXTURE_UNEXPECTED_SOURCES');
  }
  if (imported.some(row => row.sourceId === READER_VM_IMPORT_SOURCE)) {
    const cleanup = await source.deleteSources([READER_VM_IMPORT_SOURCE]);
    requireCurrent();
    if (cleanup.deletedCount !== 1 || cleanup.cookieCleanupFailures !== 0) throw new Error('VM_JOURNEY_FIXTURE_SOURCE_CLEANUP_FAILED');
    imported = await source.loadSources(undefined, true, current);
    requireCurrent();
    if (imported.some(row => row.sourceId === READER_VM_IMPORT_SOURCE)) throw new Error('VM_JOURNEY_FIXTURE_SOURCE_CLEANUP_UNCONFIRMED');
  }
  const existingIds = new Set<string>(imported.map((row): string => row.sourceId));
  const missing = expected.filter((definition): boolean => !existingIds.has(String(definition['bookSourceUrl'])));
  if (missing.length > 0) {
    const report = await source.importBookSourceDocument(JSON.stringify(missing), current);
    requireCurrent();
    if (report.importedCount !== missing.length || report.failedCount !== 0) throw new Error('VM_JOURNEY_SOURCE_IMPORT_FAILED');
    imported = await source.loadSources(undefined, true, current);
    requireCurrent();
  }
  if (imported.length !== expected.length) {
    throw new Error('VM_JOURNEY_FIXTURE_MISSING_SOURCE');
  }
  for (const row of imported) {
    if (!row.enabled) {
      await source.updateSource(row.sourceId, { enabled: true }, current);
      requireCurrent();
    }
  }
  for (const definition of expected) {
    const row = await source.readSourceDefinition(String(definition['bookSourceUrl']), current);
    requireCurrent();
    if (row?.hasRawBookSource !== true || canonicalRulePayloadJson(JSON.parse(row.text) as JsonObject) !== canonicalRulePayloadJson(definition)) {
      throw new Error('VM_JOURNEY_SOURCE_DEFINITION_MISMATCH');
    }
  }
  const expectedSourceIds = new Set<string>(expected.map((definition): string => String(definition['bookSourceUrl'])));
  const pendingSwitches = await listPendingSwitches(owner, current);
  requireCurrent();
  for (const item of pendingSwitches) {
    if (expectedSourceIds.has(item.fromSourceId) || expectedSourceIds.has(item.targetSourceId)) {
      await rollbackSwitch(owner, item.transactionId, current);
      requireCurrent();
    }
  }
  const before = await bookshelf.loadBookshelf({ limit: 32 }, current);
  requireCurrent();
  if (before.books.length !== before.total || before.books.some(book => book.sourceId === 'local' ?
    book.title !== READER_VM_LOCAL_TITLE : readerVmJourneyTitle(book.sourceId, book.bookId) !== book.title)) {
    throw new Error('VM_JOURNEY_FIXTURE_UNEXPECTED_BOOKSHELF');
  }
  await prepareReaderPublicLongBook(owner, fixture);
  const bookId = readerVmJourneyBookId(READER_VM_SHELF_SOURCE, READER_VM_SHELF_TITLE);
  const seedTitles: string[] = [...READER_VM_EXTRA_SHELF_TITLES, READER_VM_SHELF_TITLE];
  const expectedBookIds: string[] = seedTitles.map((title: string): string =>
    readerVmJourneyBookId(READER_VM_SHELF_SOURCE, title));
  for (const book of before.books) {
    if (book.sourceId === 'local' ||
      (book.sourceId === READER_VM_SHELF_SOURCE && expectedBookIds.includes(book.bookId))) continue;
    requireCurrent();
    await owner.request('bookshelf.remove', { sourceId: book.sourceId, bookId: book.bookId },
      { canDispatch: current, canContinue: current });
  }
  for (let index = 0; index < seedTitles.length; index += 1) {
    const seedTitle = seedTitles[index];
    const seedId = expectedBookIds[index];
    if (!before.books.some(book => book.sourceId === READER_VM_SHELF_SOURCE && book.bookId === seedId)) {
      requireCurrent();
      await owner.request('bookshelf.add', { sourceId: READER_VM_SHELF_SOURCE, bookId: seedId,
        title: seedTitle, author: READER_VM_AUTHOR, lastChapter: '第二章 校验' },
        { canDispatch: current, canContinue: current });
    }
  }
  const after = await bookshelf.loadBookshelf({ limit: 32 }, current);
  requireCurrent();
  const localBook = after.books.find(book => book.sourceId === 'local' && book.title === READER_VM_LOCAL_TITLE);
  const expectedTotal = seedTitles.length + 1;
  if (after.total !== expectedTotal ||
    expectedBookIds.some((id: string): boolean => !after.books.some(book =>
      book.sourceId === READER_VM_SHELF_SOURCE && book.bookId === id && book.contentKind === 'text')) ||
    localBook === undefined) {
    throw new Error('VM_JOURNEY_FIXTURE_BOOKSHELF_NOT_READY');
  }
  if (localBook.readingPosition === undefined) {
    const identity: JsonObject = { sourceId: 'local', bookId: localBook.bookId };
    const currentProgress = await owner.request('reading.progress.get', identity, { canDispatch: current, canContinue: current });
    requireCurrent();
    if (currentProgress.data['found'] === false) {
      const revision = currentProgress.data['progressRevision'];
      if (typeof revision !== 'string') throw new Error('VM_JOURNEY_FIXTURE_PROGRESS_REVISION_MISSING');
      // Seed a real location only for a fresh public book. Core determines
      // whether it has enough facts to project a whole-book percentage.
      const seeded = await owner.request('reading.progress.update', { ...identity, chapterIndex: 1,
        chapterOffset: 0, chapterProgress: 0, expectedProgressRevision: revision }, { canDispatch: current, canContinue: current });
      requireCurrent();
      if (seeded.data['stored'] !== true) throw new Error('VM_JOURNEY_FIXTURE_PROGRESS_NOT_STORED');
    }
  }
  owner.confirmPublicSearchHttpFixture(fixture, sourceSwitchChapterStart);
  const session = await owner.bookAcquisitions().acquireBook({ sourceId: READER_VM_SHELF_SOURCE,
    bookId, detailUrl: bookId, title: READER_VM_SHELF_TITLE, author: READER_VM_AUTHOR, contentKind: 'text' }, { isCurrent: current });
  requireCurrent();
  if (session.entries.length !== 2) throw new Error('VM_JOURNEY_FIXTURE_CATALOG_NOT_READY');
  const altSourceId = 'https://novel-b.reader-journeys.invalid';
  const altBookId = readerVmJourneyBookId(altSourceId, READER_VM_SHELF_TITLE);
  if (sourceSwitchChapterStart) {
    const primary = { sourceId: READER_VM_SHELF_SOURCE, bookId };
    const options = { canDispatch: current, canContinue: current };
    const observation = await owner.request('reading.progress.get', primary, options);
    requireCurrent();
    if (observation.data['found'] === true && (observation.data['chapterIndex'] !== 0 ||
      observation.data['chapterOffset'] !== 0 || observation.data['chapterProgress'] !== 0)) {
      const revision = observation.data['progressRevision'];
      if (typeof revision !== 'string') throw new Error('VM_JOURNEY_FIXTURE_PROGRESS_REVISION_MISSING');
      const seeded = await owner.request('reading.progress.update', { ...primary, chapterIndex: 0,
        chapterOffset: 0, chapterProgress: 0, expectedProgressRevision: revision }, options);
      requireCurrent();
      if (seeded.data['stored'] !== true || seeded.data['chapterIndex'] !== 0 || seeded.data['chapterOffset'] !== 0) {
        throw new Error('VM_JOURNEY_FIXTURE_PROGRESS_NOT_STORED');
      }
    }
    // The VM preserves old public fixture caches across HAP installs.
    const directoryChapter = await ReadingSessionGateway.loadRemoteChapter(owner, session, 1, current, true);
    requireCurrent();
    const alternate = await owner.bookAcquisitions().acquireBook({ sourceId: altSourceId,
      bookId: altBookId, detailUrl: altBookId, title: READER_VM_SHELF_TITLE, author: READER_VM_AUTHOR, contentKind: 'text' },
      { isCurrent: current });
    requireCurrent();
    const primaryChapter = await ReadingSessionGateway.loadRemoteChapter(owner, alternate, 0, current, true);
    requireCurrent();
    if (!directoryChapter.content.includes('ReaderNovelA 验证正文 2。') ||
      !primaryChapter.content.includes('ReaderNovelB 验证正文 1。')) throw new Error('VM_JOURNEY_FIXTURE_BODY_MISMATCH');
    return;
  }
  const altProgress = await owner.request('reading.progress.get', { sourceId: altSourceId, bookId: altBookId },
    { canDispatch: current, canContinue: current });
  requireCurrent();
  if (altProgress.data['found'] === true) {
    const altSession = await owner.bookAcquisitions().acquireBook({ sourceId: altSourceId,
      bookId: altBookId, detailUrl: altBookId, title: READER_VM_SHELF_TITLE, author: READER_VM_AUTHOR,
      contentKind: 'text' }, { isCurrent: current });
    requireCurrent();
    const rawChapterIndex = altProgress.data['chapterIndex'];
    const chapterIndex = typeof rawChapterIndex === 'number' && Number.isInteger(rawChapterIndex) &&
      rawChapterIndex >= 0 && rawChapterIndex < altSession.entries.length ? rawChapterIndex : 0;
    await ReadingSessionGateway.loadRemoteChapter(owner, altSession, chapterIndex, current);
    requireCurrent();
  }
}
