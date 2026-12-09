import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BookRequestNotDispatchedError as RealBookRequestNotDispatchedError,
  BookRequestScheduler as RealBookRequestScheduler,
  usesBackgroundSourceCheckLane as realUsesBackgroundSourceCheckLane,
} from '../../entry/src/main/ets/app/BookRequestScheduler.ts';
import {
  registerStrictHarmonyHooks,
  READING_COMMON_SPECIFIERS,
  createRealCoreHarmonyIndexResolver,
  STRICT_ABILITY_KIT_STUB,
} from '../helpers/strict-harmony-hooks.ts';

interface RuntimeOwnershipSpy {
  entryPrepConstructions: number;
  entryPrepPauses: boolean[];
  schedulerVisibilityChanged: number;
  releasedUnusedCount: number;
  committedInputs: string[];
  prepareSystemLocalBookInput: (uri: string) => Promise<{ state: 'ready'; input: { bookId: string } }>;
  loadShelfBook: (sourceId: string, bookId: string) => Promise<unknown>;
}

const spy: RuntimeOwnershipSpy = {
  entryPrepConstructions: 0,
  entryPrepPauses: [],
  schedulerVisibilityChanged: 0,
  releasedUnusedCount: 0,
  committedInputs: [],
  prepareSystemLocalBookInput: async (uri: string) => ({ state: 'ready', input: { bookId: uri } }),
  loadShelfBook: async (sourceId: string, bookId: string) => ({
    sourceId,
    bookId,
    name: bookId,
    author: 'Author',
    kind: 'txt',
    chapterCount: 1,
  }),
};

(globalThis as Record<string, unknown>).__rtOwnershipDeps = {
  RealBookRequestScheduler,
  RealBookRequestNotDispatchedError,
  realUsesBackgroundSourceCheckLane,
  spy,
};

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.app.ability.common': 'export default {}',
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    'libreader_core_napi.so': 'export default {}',
  },
  suffixes: {
    '/BookRequestScheduler': `
      const deps = globalThis.__rtOwnershipDeps;
      export const BookRequestNotDispatchedError = deps.RealBookRequestNotDispatchedError;
      export const usesBackgroundSourceCheckLane = deps.realUsesBackgroundSourceCheckLane;
      export class BookRequestScheduler extends deps.RealBookRequestScheduler {
        visibilityChanged() {
          deps.spy.schedulerVisibilityChanged += 1;
          return super.visibilityChanged();
        }
      }
    `,
    '/ReadingEntryPreparation': `
      const deps = globalThis.__rtOwnershipDeps;
      export class ReadingEntryPreparation {
        constructor() { deps.spy.entryPrepConstructions += 1; }
        setPaused(paused) { deps.spy.entryPrepPauses.push(paused); }
        releaseOptionalMemory() {}
        captureContentValidity() { return () => false; }
        captureMangaImageContentValidity() { return () => false; }
        waitForContentIdle() { return Promise.resolve(); }
        close() {}
      }
    `,
    '/ReaderHostRegistry': `
      const deps = globalThis.__rtOwnershipDeps;
      export class ReaderHostRegistry {
        constructor(ctx) { this.ctx = ctx; }
        getContext() { return this.ctx; }
        attachAbilityContext(ctx) { this.ctx = ctx; }
        setResponseAssetBridge() {}
        async prepareSystemLocalBookInput(uri) { return deps.spy.prepareSystemLocalBookInput(uri); }
        async commitLocalBookInput(input) {
          deps.spy.committedInputs.push(input.bookId);
          return { bookId: input.bookId };
        }
      }
    `,
    '/ReaderCoreGateway': `
      const deps = globalThis.__rtOwnershipDeps;
      export class ReaderCoreGateway {
        async loadBookshelf() { return { books: [], total: 0 }; }
        async loadShelfBook(sourceId, bookId) { return deps.spy.loadShelfBook(sourceId, bookId); }
      }
    `,
    '/LocalBookImportGateway': `
      const deps = globalThis.__rtOwnershipDeps;
      export class LocalBookImportGateway {
        async releaseUnusedSelections() { deps.spy.releasedUnusedCount += 1; }
      }
    `,
    '/ReaderThemeHost': `
      export class ReaderThemeHost {
        static prepareUserChange() { return Promise.resolve(); }
      }
    `,
    '/MangaAdmissionGateway': 'export class MangaAdmissionGateway {}',
    '/ReadingSessionGateway': 'export class ReadingSessionGateway { static async recoverReadingProgress() {} } export async function recoverReadingProgress() {}',
    '/ReadingPreparationRunner': 'export class ReadingPreparationRunner { suspend() {} block() { return Promise.resolve(); } resume() { return Promise.resolve(); } close() {} } export function decodeReadingPreparationIntents() { return []; }',
    '/BookAuthorMetadata': 'export function readBookAuthorIdentity() {} export function bookAuthorIdentity() {} export function bookIdentityText() { return ""; }',
    '/BookAcquisitionPresentation': 'export function acquisitionFailureCategoryConfirmed() { return false; }',
    '/ReaderRuntimeImageResources': `
      export class ReaderRuntimeImageResources {
        storage = { close() {}, clearChapter() { return Promise.resolve(); }, maintainMangaStorage() { return Promise.resolve(); } };
        attachAbilityContext() {}
        waitForIdle() { return Promise.resolve(); }
        retireAllDisplaySessions() {}
        retireInvalidDisplaySessions() {}
        trimVerifiedImageFacts() {}
        releaseReadingImage() {}
        invalidateMangaClassifications() {}
      }
    `,
    '/ReaderBundledBookSourceInstaller': 'export class ReaderBundledBookSourceInstaller {}',
    '/HarmonySystemTtsHost': 'export class HarmonySystemTtsHost {}',
    '/HarmonyHttpTtsHost': 'export class HarmonyHttpTtsHost {}',
    '/HarmonyTtsHostRouter': 'export class HarmonyTtsHostRouter { attachAbilityContext() {} close() { return Promise.resolve(); } }',
    '/HarmonyTtsMediaSession': 'export class HarmonyTtsMediaSession {}',
    '/HarmonyTtsBackgroundSession': 'export class HarmonyTtsBackgroundSession {}',
    '/ReadingBodyImageHost': 'export class ReadingBodyImageHost { static instance = { setMangaMetadataInspector() {}, releaseAllDisplayFiles() {} }; }',
    '/ReadingImageDiskCache': 'export {}',
    '/ArkWebExecutor': 'export class ArkWebExecutor { static instance = { openInteractive() { return Promise.resolve(); } }; }',
    '/CookieSessionStore': 'export class CookieSessionStore { static instance = { flushPendingPersist() { return Promise.resolve(); } }; }',
    '/SourceLoginPageProjection': 'export function sourceLoginPageUrl() { return ""; }',
    '/HttpExecuteHost': 'export class HttpExecuteHost {}',
    '/ReaderAppearanceStore': 'export class ReaderAppearanceStore { flush() { return Promise.resolve(); } }',
    '/ReaderAppearancePreferences': 'export class ReaderAppearancePreferences {}',
    '/ReaderPreparationNetworkHost': 'export class ReaderPreparationNetworkHost { setForeground() {} close() {} allowed() { return false; } deepAllowed() { return false; } }',
    '/MangaSession': 'export class MangaChapterPreparationCoordinator { static forRuntime() { return { close() { return Promise.resolve(); }, networkChanged() {}, trimOptionalAdjacentPreparation() {} }; } } export class MangaRetainedTileCache { static setMemoryBudget() {} static trimUnprotectedAll() {} }',
    '/ReaderMemoryTrim': 'export class MangaNeighborMemoryAdmission { allows() { return false; } capture(fn) { return fn; } update() {} } export function notifyReaderMemoryTrim() {}',
    '/ReadingGatewayRuntime': 'export {}',
    '/SharedDownloadCoordinator': 'export {}',
    '/ReaderWriteEvidence': 'export {}',
    '/SharedDownloadStorageGateway': 'export {}',
    '/ReadingRecordGateway': 'export class ReadingRecordGateway { stopBackground() {} recover() { return Promise.resolve(); } }',
    '/ReadingProgressJournal': 'export class ReadingProgressJournal {}',
    '/ReadingProgressIntentFile': 'export class ReadingProgressIntentFile {}',
    '/ReaderMangaProbeRegistry': 'export class ReaderMangaProbeRegistry { network = undefined; bindReadingBody() {} }',
    '/ReaderRuntimeDownloadsBridge': 'export class ReaderRuntimeDownloadsBridge { getDownloadStorageGateway() { return {}; } currentStorageGateway() { return undefined; } closeCoordinator() { return Promise.resolve(); } waitForDownloadStorageIdle() { return Promise.resolve(); } }',
    '/ReaderRuntimeDirectRequest': 'export class ReaderRuntimeDirectExecutor { execute() { return Promise.resolve({ data: {} }); } }',
    '/ReaderRuntimeStartup': 'export function recoverPendingLocalImportFinalizes() { return Promise.resolve(); } export function startReaderCoreRuntime() { return Promise.resolve({}); }',
  },
});

const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
const { ReaderLibraryAcquisitionBinding } = await import(
  '../../entry/src/main/ets/app/composition/ReaderLibraryAcquisitionBinding.ts'
);
const { ReaderSystemFileOpenHost } = await import(
  '../../entry/src/main/ets/app/composition/system-open/ReaderSystemFileOpenHost.ts'
);
const { ReaderSystemFileOpenNavigationHost } = await import(
  '../../entry/src/main/ets/app/navigation/ReaderSystemFileOpenNavigationHost.ts'
);
hooks.deregister();

function resetSpy(): void {
  spy.entryPrepConstructions = 0;
  spy.entryPrepPauses = [];
  spy.schedulerVisibilityChanged = 0;
  spy.releasedUnusedCount = 0;
  spy.committedInputs = [];
  spy.prepareSystemLocalBookInput = async (uri: string) => ({ state: 'ready', input: { bookId: uri } });
  spy.loadShelfBook = async (sourceId: string, bookId: string) => ({
    sourceId,
    bookId,
    name: bookId,
    author: 'Author',
    kind: 'txt',
    chapterCount: 1,
  });
}

function fakeContext(tag: string) {
  return { filesDir: `/tmp/reader-ownership-${tag}`, cacheDir: `/tmp/reader-ownership-${tag}/cache` } as never;
}

async function installFreshOwner(tag: string) {
  const owner = ReaderRuntimeOwner.install(fakeContext(tag));
  return owner;
}

test('real ReaderRuntimeOwner.close() disconnects mounted ReaderLibraryAcquisitionBinding without constructing ReadingEntryPreparation or triggering BookRequestScheduler', async () => {
  resetSpy();
  const owner = await installFreshOwner('close-order');
  let shelfRefreshes = 0;

  try {
    let shelfResolved!: () => void;
    const shelfNotified = new Promise<void>(resolve => { shelfResolved = resolve; });
    const binding = new ReaderLibraryAcquisitionBinding();
    binding.mount(owner, {
      ownsRuntime: candidate => ReaderRuntimeOwner.isCurrent(candidate),
      detailBook: () => undefined,
      refreshShelf: () => {
        shelfRefreshes += 1;
        shelfResolved();
      },
      refreshMembership: () => {},
      refreshDetail: () => {},
    });
    assert.equal(binding.currentOwner(), owner);

    owner.bookAcquisitions().backgroundReadingProgressConfirmed('src-1', 'book-1');
    await shelfNotified;
    assert.equal(shelfRefreshes, 1);
    assert.equal(spy.entryPrepConstructions, 0);
    assert.equal(spy.schedulerVisibilityChanged, 0);

    await owner.close();

    // Closing must have cleared the slot and unsubscribed BEFORE dispose(),
    // so neither ReadingEntryPreparation nor endSearch()/BookRequestScheduler.drain() runs.
    assert.equal(binding.currentOwner(), undefined);
    assert.equal(owner.currentLibraryAcquisition(), undefined);
    assert.equal(spy.entryPrepConstructions, 0);
    assert.deepEqual(spy.entryPrepPauses, []);
    assert.equal(spy.schedulerVisibilityChanged, 0);

    owner.bookAcquisitions().backgroundReadingProgressConfirmed('src-1', 'book-2');
    assert.equal(shelfRefreshes, 1);
  } finally {
    await owner.close();
  }
});

test('remounting the same ReaderLibraryAcquisitionBinding across ownerA -> ownerB cleans ownerA and survives ownerA.close()', async () => {
  resetSpy();
  const ownerA = await installFreshOwner('owner-a');
  let refreshesOnA = 0;
  let refreshesOnB = 0;

  const binding = new ReaderLibraryAcquisitionBinding();
  binding.mount(ownerA, {
    ownsRuntime: candidate => candidate === ownerA && ReaderRuntimeOwner.isCurrent(candidate),
    detailBook: () => undefined,
    refreshShelf: () => { refreshesOnA += 1; },
    refreshMembership: () => {},
    refreshDetail: () => {},
  });
  assert.equal(binding.currentOwner(), ownerA);

  await ownerA.close();
  // Install ownerB as the new process runtime while reusing the same binding instance without calling dispose().
  const ownerB = await installFreshOwner('owner-b');
  try {
    const spyPrepAfterA = spy.entryPrepConstructions;
    const schedulerCallsAfterA = spy.schedulerVisibilityChanged;

    let notifyB!: () => void;
    const bNotified = new Promise<void>(resolve => { notifyB = resolve; });
    binding.mount(ownerB, {
      ownsRuntime: candidate => candidate === ownerB && ReaderRuntimeOwner.isCurrent(candidate),
      detailBook: () => undefined,
      refreshShelf: () => {
        refreshesOnB += 1;
        notifyB();
      },
      refreshMembership: () => {},
      refreshDetail: () => {},
    });

    assert.equal(ownerA.currentLibraryAcquisition(), undefined);
    assert.equal(ownerB.currentLibraryAcquisition(), binding);
    assert.equal(binding.currentOwner(), ownerB);
    assert.equal(spy.entryPrepConstructions, spyPrepAfterA);
    assert.equal(spy.schedulerVisibilityChanged, schedulerCallsAfterA);

    // Calling ownerA.close() again cannot touch live ownerB's binding or coordinators.
    await ownerA.close();
    assert.equal(binding.currentOwner(), ownerB);
    assert.equal(ownerB.currentLibraryAcquisition(), binding);

    ownerA.bookAcquisitions().backgroundReadingProgressConfirmed('src-1', 'book-a');
    assert.equal(refreshesOnA, 0);

    ownerB.bookAcquisitions().backgroundReadingProgressConfirmed('src-1', 'book-b');
    await bNotified;
    assert.equal(refreshesOnB, 1);

    // Explicitly touching ownerB's coordinators works after ownerA.close().
    ownerB.readingEntryPreparations().setPaused(false);
    ownerB.bookAcquisitions().endSearch();
    assert.equal(spy.entryPrepConstructions, spyPrepAfterA + 1);
    assert.equal(spy.schedulerVisibilityChanged, schedulerCallsAfterA + 1);
  } finally {
    await ownerB.close();
  }
});

test('real ReaderRuntimeOwner guards installSystemFileOpen self-reinstall, identity-guarded detach, and close() disposal', async () => {
  resetSpy();
  const owner = await installFreshOwner('host-guard');
  try {
    const hostA = owner.installSystemFileOpen(new ReaderSystemFileOpenHost(owner, Promise.resolve()));
    const hostWrong = new ReaderSystemFileOpenHost(owner, Promise.resolve());

    // Self-reinstall returns the same instance without disposing its queue.
    const reinstalled = owner.installSystemFileOpen(hostA);
    assert.equal(reinstalled, hostA);

    // Wrong-host detach leaves active hostA intact.
    owner.detachSystemFileOpen(hostWrong);
    assert.equal(owner.systemFileOpen(), hostA);

    let notified!: () => void;
    const delivered = new Promise<void>(resolve => { notified = resolve; });
    const unsub = hostA.subscribe(() => {
      if (hostA.peek() !== undefined) notified();
    });
    hostA.receive({ action: 'ohos.want.action.viewData', uri: 'file:///self-reinstall.txt' });
    await delivered;
    unsub();
    assert.equal(hostA.peek()?.book?.bookId, 'file:///self-reinstall.txt');

    // close() disposes and clears hostA.
    await owner.close();
    assert.equal(owner.systemFileOpen(), undefined);
    assert.equal(hostA.peek(), undefined);
  } finally {
    await owner.close();
  }
});

test('cold-start ReaderSystemFileOpenHost.receive() delivers end-to-end when ReaderSystemFileOpenNavigationHost mounts, isolated across owners', async () => {
  resetSpy();
  const owner1 = await installFreshOwner('nav-1');
  const opened1: string[] = [];
  const opened2: string[] = [];

  const viewState = {
    foreground: true,
    reading: false,
    navigationGeneration: 1,
    readerIdentity: '',
    switchBlocked: false,
    openBlocked: false,
  };

  let releaseReady!: () => void;
  const readyGate = new Promise<void>(resolve => { releaseReady = resolve; });
  const host1 = owner1.installSystemFileOpen(new ReaderSystemFileOpenHost(owner1, readyGate));

  // Cold-start receive happens BEFORE navigation host mounts.
  host1.receive({ action: 'ohos.want.action.viewData', uri: 'file:///cold-start.txt' });

  let queuedOnHost1!: () => void;
  const host1Done = new Promise<void>(resolve => { queuedOnHost1 = resolve; });
  const stopHost1Sub = host1.subscribe(() => {
    if (host1.peek() !== undefined) queuedOnHost1();
  });
  releaseReady();
  await host1Done;
  stopHost1Sub();

  let ackedOnNav1!: () => void;
  const nav1Delivered = new Promise<void>(resolve => { ackedOnNav1 = resolve; });
  const nav1 = new ReaderSystemFileOpenNavigationHost(owner1, {
    isCurrent: () => true,
    view: () => viewState,
    resolveReaderTransaction: async () => {},
    notice: () => {},
    open: book => {
      opened1.push(book.bookId);
      ackedOnNav1();
      return true;
    },
  });
  nav1.mount();
  await nav1Delivered;
  assert.deepEqual(opened1, ['file:///cold-start.txt']);
  assert.equal(host1.peek(), undefined);

  // Close owner1 and install owner2 to verify zero cross-owner state leakage.
  await owner1.close();
  const owner2 = await installFreshOwner('nav-2');
  try {
    const host2 = owner2.installSystemFileOpen(new ReaderSystemFileOpenHost(owner2, Promise.resolve()));
    let ackedOnNav2!: () => void;
    const nav2Delivered = new Promise<void>(resolve => { ackedOnNav2 = resolve; });
    const nav2 = new ReaderSystemFileOpenNavigationHost(owner2, {
      isCurrent: () => true,
      view: () => viewState,
      resolveReaderTransaction: async () => {},
      notice: () => {},
      open: book => {
        opened2.push(book.bookId);
        ackedOnNav2();
        return true;
      },
    });
    nav2.mount();
    host2.receive({ action: 'ohos.want.action.viewData', uri: 'file:///owner-2.txt' });
    await nav2Delivered;

    assert.deepEqual(opened1, ['file:///cold-start.txt']);
    assert.deepEqual(opened2, ['file:///owner-2.txt']);
    assert.equal(owner1.isSystemFileNavigationActive(nav1), false);
    assert.equal(owner2.isSystemFileNavigationActive(nav2), true);

    nav2.dispose();
    assert.equal(owner2.isSystemFileNavigationActive(nav2), false);
  } finally {
    await owner2.close();
  }
});
