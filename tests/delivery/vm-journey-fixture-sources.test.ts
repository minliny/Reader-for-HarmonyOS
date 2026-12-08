import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

type SourceRecord = {
  sourceId: string;
  definition: Record<string, unknown>;
};

const state: {
  importedBatches: Array<Array<Record<string, unknown>>>;
  sources: SourceRecord[];
  acquireCalls: number;
} = {
  importedBatches: [],
  sources: [],
  acquireCalls: 0,
};

(globalThis as Record<string, unknown>).__vmFixtureTestState = state;

const hooks = registerHooks({
  resolve(specifier, context, next) {
    let source: string | undefined;
    if (specifier === '../ReaderCoreGateway') {
      source = `export class ReaderCoreGateway {
        async loadBookshelf() { return { total: 0, books: [] }; }
      }`;
    } else if (specifier === '../../features/source/application/SourceGateway') {
      source = `const st = globalThis.__vmFixtureTestState;
      export class SourceGateway {
        async loadSources() {
          return st.sources.map(row => ({ sourceId: row.sourceId }));
        }
        async importBookSourceDocument(doc) {
          const parsed = JSON.parse(doc);
          st.importedBatches.push(parsed);
          for (const item of parsed) {
            st.sources.push({ sourceId: String(item.bookSourceUrl), definition: item });
          }
          return { importedCount: parsed.length, failedCount: 0 };
        }
        async readSourceDefinition(id) {
          const found = st.sources.find(row => row.sourceId === id);
          return found ? { hasRawBookSource: true, text: JSON.stringify(found.definition) } : undefined;
        }
        async deleteSources() { return { deletedCount: 0, cookieCleanupFailures: 0 }; }
      }`;
    } else if (specifier === './ReaderPublicLongBook') {
      source = `export async function prepareReaderPublicLongBook() {}`;
    } else if (specifier === '../BundledBookSourceSupply') {
      source = `export function canonicalRulePayloadJson(obj) { return JSON.stringify(obj); }`;
    } else if (specifier === '../../features/bookshelf/application/BookshelfFlowGateway') {
      source = `export class BookshelfFlowGateway {
        async recoverRemoval() { return { blocked: false, canContinueOriginal: false }; }
      }`;
    } else if (specifier === '../../features/bookshelf/application/BookshelfManagementIntentStore') {
      source = `export function isBookshelfRemovalMethod() { return false; }`;
    }
    return source === undefined
      ? next(specifier, context)
      : { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(source)}` };
  },
});

const { prepareReaderVmJourneyFixture } = await import('../../entry/src/main/ets/app/diagnostics/ReaderVmJourneyFixture.ts');
const {
  READER_VM_EXTRA_SHELF_TITLES,
  READER_VM_JOURNEY_SCOPE,
  READER_VM_LOCAL_TITLE,
  READER_VM_SHELF_SOURCE,
  READER_VM_SHELF_TITLE,
  readerVmJourneyBookId,
  readerVmJourneyResponse,
  readerVmJourneySources,
} = await import('../../entry/src/main/ets/common/diagnostics/ReaderVmJourneyData.ts');
hooks.deregister();

function makeOwner() {
  const shelfIds = new Set<string>([
    ...READER_VM_EXTRA_SHELF_TITLES.map((title: string) => readerVmJourneyBookId(READER_VM_SHELF_SOURCE, title)),
    readerVmJourneyBookId(READER_VM_SHELF_SOURCE, READER_VM_SHELF_TITLE),
  ]);
  const addedBooks: Array<{ sourceId: string; bookId: string; title: string }> = [];
  const owner = {
    isCurrentPublicFixture: (fixture: { id: string }) => fixture.id === READER_VM_JOURNEY_SCOPE,
    confirmPublicSearchHttpFixture: () => {},
    bookAcquisitions: () => ({
      acquireBook: async () => {
        state.acquireCalls += 1;
        return { entries: [{ index: 0 }, { index: 1 }] };
      },
    }),
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'bookshelf.add') {
        addedBooks.push({
          sourceId: String(params['sourceId']),
          bookId: String(params['bookId']),
          title: String(params['title']),
        });
        return { data: { stored: true } };
      }
      if (method === 'bookshelf.list' || method === 'bookshelf.get') {
        return { data: {} };
      }
      if (method === 'reading.progress.get') {
        return { data: { found: true, progressRevision: 'rev-1', progress: { chapterIndex: 1 } } };
      }
      return { data: {} };
    },
  };
  return { owner, addedBooks, shelfIds };
}

test('prepareReaderVmJourneyFixture backfills only missing expected sources in partial EL4 fixture store', async () => {
  const expected = readerVmJourneySources();
  assert.ok(expected.length > 4, 'expected fixture source corpus must contain >4 entries');
  state.importedBatches = [];
  state.acquireCalls = 0;
  // Simulate an older preserved EL4 fixture database holding only the first 4 expected sources.
  state.sources = expected.slice(0, 4).map((definition: Record<string, unknown>) => ({
    sourceId: String(definition['bookSourceUrl']),
    definition,
  }));

  const { owner } = makeOwner();
  await assert.rejects(
    prepareReaderVmJourneyFixture(owner as never, { kind: 'fixture', id: READER_VM_JOURNEY_SCOPE } as never),
    /VM_JOURNEY_FIXTURE_BOOKSHELF_NOT_READY/,
  );

  // Backfill must import ONLY the missing expected sources, not fail with VM_JOURNEY_FIXTURE_MISSING_SOURCE
  // and not duplicate the already-present first 4 sources.
  assert.equal(state.importedBatches.length, 1);
  assert.equal(state.importedBatches[0].length, expected.length - 4);
  assert.equal(state.sources.length, expected.length);
  const importedIds = new Set(state.importedBatches[0].map(item => String(item['bookSourceUrl'])));
  for (const preloaded of expected.slice(0, 4)) {
    assert.equal(importedIds.has(String(preloaded['bookSourceUrl'])), false);
  }
  for (const missing of expected.slice(4)) {
    assert.equal(importedIds.has(String(missing['bookSourceUrl'])), true);
  }
});

test('prepareReaderVmJourneyFixture still rejects foreign unexpected sources before importing', async () => {
  state.importedBatches = [];
  state.sources = [
    { sourceId: 'https://foreign.invalid', definition: { bookSourceUrl: 'https://foreign.invalid' } },
  ];
  const { owner } = makeOwner();
  await assert.rejects(
    prepareReaderVmJourneyFixture(owner as never, { kind: 'fixture', id: READER_VM_JOURNEY_SCOPE } as never),
    /VM_JOURNEY_FIXTURE_UNEXPECTED_SOURCES/,
  );
  assert.equal(state.importedBatches.length, 0);
  void READER_VM_LOCAL_TITLE;
});

test('readerVmJourneyResponse restricts catalogOnly sources to READER_VM_EXTRA_SHELF_TITLES', () => {
  const novelB = readerVmJourneyResponse({
    url: `https://novel-b.reader-journeys.invalid/search?q=${READER_VM_SHELF_TITLE}`,
    method: 'GET',
  });
  assert.ok(novelB && typeof novelB['body'] === 'string');
  assert.match(String(novelB['body']), /ReaderShelfNovel/);

  const catalogShelf = readerVmJourneyResponse({
    url: `https://catalog-alpha.reader-journeys.invalid/search?q=${READER_VM_SHELF_TITLE}`,
    method: 'GET',
  });
  assert.ok(catalogShelf && typeof catalogShelf['body'] === 'string');
  assert.equal(catalogShelf['body'], '<ul class="results"></ul>');

  const catalogAlpha = readerVmJourneyResponse({
    url: 'https://catalog-alpha.reader-journeys.invalid/search?q=ReaderCatalogAlpha',
    method: 'GET',
  });
  assert.ok(catalogAlpha && typeof catalogAlpha['body'] === 'string');
  assert.match(String(catalogAlpha['body']), /ReaderCatalogAlpha/);
});
