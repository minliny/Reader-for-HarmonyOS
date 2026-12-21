import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import { buildReaderPublicFixtureDirectory, isReaderVmJourneyFixtureId, type ReaderPublicFixtureScope } from '../common/diagnostics/ReaderPublicFixtureScope';
import { READER_VM_SHELF_SOURCE, READER_VM_SHELF_TITLE } from '../common/diagnostics/ReaderVmJourneyData';
import { readerPublicSearchHttpFixtureMode } from './diagnostics/ReaderPublicSearchHttpFixture';

/** Binds isolated storage and HTTP permission to one verified fixture instance. */
export class ReaderPublicFixtureBridge {
  private readonly scope: ReaderPublicFixtureScope | undefined;
  private readonly ownerCurrent: () => boolean;
  private searchHttpVerified: boolean = false;
  private sourceSwitchFixture: boolean = false;
  private pickerOpened: boolean = false;

  constructor(scope: ReaderPublicFixtureScope | undefined, ownerCurrent: () => boolean) {
    this.scope = scope;
    this.ownerCurrent = ownerCurrent;
  }

  dataDirectory(filesDir: string): string | undefined {
    return this.scope === undefined ? filesDir + '/reader-core' : buildReaderPublicFixtureDirectory(filesDir, this.scope.id);
  }

  isCurrent(fixture: ReaderPublicFixtureScope): boolean {
    return this.ownerCurrent() && this.scope === fixture;
  }

  hasPublicFixture(): boolean {
    return this.scope !== undefined;
  }

  confirmSearchHttp(fixture: ReaderPublicFixtureScope, sourceSwitch: boolean = false): void {
    if (!this.isCurrent(fixture) || readerPublicSearchHttpFixtureMode(fixture.id) === undefined) {
      throw new Error('PUBLIC_SEARCH_HTTP_FIXTURE_NOT_CURRENT');
    }
    this.searchHttpVerified = true;
    this.sourceSwitchFixture = sourceSwitch && isReaderVmJourneyFixtureId(fixture.id);
    this.pickerOpened = false;
  }

  // Keep the real result (including failures) and hold only its delivery to the
  // waiting caller. No Core slot or network worker is held by the fixture.
  deliverRead(method: string, params: JsonObject, result: Promise<ReaderCoreResultEvent>,
    shouldCancel?: () => boolean): Promise<ReaderCoreResultEvent> {
    if (!this.sourceSwitchFixture || !this.searchHttpReady()) return result;
    // The drawer reads related books before it starts a new sweep. Leave the
    // initial bookshelf search and all alternative sources untouched.
    if (method === 'search-book.related' && params['name'] === READER_VM_SHELF_TITLE) this.pickerOpened = true;
    if (this.pickerOpened && method === 'book.search' && params['keyword'] === READER_VM_SHELF_TITLE &&
      params['sourceId'] === READER_VM_SHELF_SOURCE && params['page'] === 1 && shouldCancel !== undefined) {
      return result.then(async (value: ReaderCoreResultEvent): Promise<ReaderCoreResultEvent> => {
        // Stop and close revoke the real generation. Return its late result so
        // the production caller has to reject it. Bound unattended openings.
        for (let tick = 0; tick < 80 && this.searchHttpReady() && !shouldCancel(); tick++) {
          await new Promise<void>((resolve): void => { setTimeout(resolve, 100); });
        }
        return value;
      });
    }
    // This pre-commit read still occurs on a cache hit. A VM tap plus first
    // layout dump takes ~1.5s, the VM step has a 12s deadline.
    if (method === 'source.switch.transaction.query' && params['expected'] === undefined) {
      return result.then(async (value: ReaderCoreResultEvent): Promise<ReaderCoreResultEvent> => {
        if (value.data['transaction'] !== null || !this.searchHttpReady()) return value;
        await new Promise<void>((resolve): void => { setTimeout(resolve, 4000); });
        return value;
      });
    }
    return result;
  }

  searchHttpReady(): boolean {
    return this.scope !== undefined && this.searchHttpVerified && this.isCurrent(this.scope);
  }

  allowsBundledSources(): boolean {
    return this.scope === undefined || this.scope.id === 'empty-shelf';
  }
}
