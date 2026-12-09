import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReaderLibraryAcquisitionBinding } from '../../entry/src/main/ets/app/composition/ReaderLibraryAcquisitionBinding.ts';
import { ReaderSystemFileOpenQueue } from '../../entry/src/main/ets/app/composition/system-open/ReaderSystemFileOpenQueue.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import { registerStrictHarmonyHooks, READING_COMMON_SPECIFIERS } from '../helpers/strict-harmony-hooks.ts';

interface AcquisitionSlotOwner {
  activeLibraryAcquisition: ReaderLibraryAcquisitionBinding | undefined;
  activeSystemFileNavigation: unknown;
  systemFileQueue: ReaderSystemFileOpenQueue | undefined;
  pausedCount: number;
  endSearchCount: number;
  subscribers: Set<(change: { shelfChanged?: boolean; reset?: boolean; identities: Array<{ sourceId: string; bookId: string }> }) => void>;
  currentLibraryAcquisition(): ReaderLibraryAcquisitionBinding | undefined;
  setLibraryAcquisition(binding: ReaderLibraryAcquisitionBinding): void;
  releaseLibraryAcquisition(binding: ReaderLibraryAcquisitionBinding): boolean;
  claimSystemFileNavigation<T>(host: T): T | undefined;
  releaseSystemFileNavigation<T>(host: T): void;
  isSystemFileNavigationActive<T>(host: T): boolean;
  systemFileOpen(): ReaderSystemFileOpenQueue | undefined;
  readingEntryPreparations(): { setPaused(paused: boolean): void };
  bookAcquisitions(): {
    subscribe(listener: (change: { shelfChanged?: boolean; reset?: boolean; identities: Array<{ sourceId: string; bookId: string }> }) => void): () => void;
    beginSearch(): void;
    endSearch(): void;
    visibilityChanged(): void;
    setPreparationVisible(visible: boolean): void;
  };
}

function createFakeOwner(): AcquisitionSlotOwner {
  const subscribers = new Set<(change: { shelfChanged?: boolean; reset?: boolean; identities: Array<{ sourceId: string; bookId: string }> }) => void>();
  const owner: AcquisitionSlotOwner = {
    activeLibraryAcquisition: undefined,
    activeSystemFileNavigation: undefined,
    systemFileQueue: undefined,
    pausedCount: 0,
    endSearchCount: 0,
    subscribers,
    currentLibraryAcquisition() {
      return owner.activeLibraryAcquisition;
    },
    setLibraryAcquisition(binding) {
      owner.activeLibraryAcquisition = binding;
    },
    releaseLibraryAcquisition(binding) {
      if (owner.activeLibraryAcquisition !== binding) return false;
      owner.activeLibraryAcquisition = undefined;
      return true;
    },
    claimSystemFileNavigation<T>(host: T): T | undefined {
      const previous = owner.activeSystemFileNavigation as T | undefined;
      owner.activeSystemFileNavigation = host;
      return previous;
    },
    releaseSystemFileNavigation<T>(host: T): void {
      if (owner.activeSystemFileNavigation === host) owner.activeSystemFileNavigation = undefined;
    },
    isSystemFileNavigationActive<T>(host: T): boolean {
      return owner.activeSystemFileNavigation === host;
    },
    systemFileOpen() {
      return owner.systemFileQueue;
    },
    readingEntryPreparations() {
      return {
        setPaused(paused: boolean) {
          if (paused) owner.pausedCount += 1;
        },
      };
    },
    bookAcquisitions() {
      return {
        subscribe(listener) {
          subscribers.add(listener);
          return () => { subscribers.delete(listener); };
        },
        beginSearch() {},
        endSearch() { owner.endSearchCount += 1; },
        visibilityChanged() {},
        setPreparationVisible() {},
      };
    },
  };
  return owner;
}

const hostHooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '../../../features/bookshelf/application/LocalBookImportGateway': `
      export class LocalBookImportGateway {
        async releaseUnusedSelections() {}
      }
    `,
    '../../ReaderCoreGateway': `
      export class ReaderCoreGateway {
        constructor(owner) { this.owner = owner; }
        loadShelfBook(sourceId, bookId) { return this.owner.loadShelfBook(sourceId, bookId); }
      }
    `,
    '../../ReaderThemeHost': `
      export class ReaderThemeHost {
        static prepareUserChange() { return Promise.resolve(); }
      }
    `,
  },
  resolve(specifier, context, next) {
    if (specifier === './ReaderSystemFileOpenQueue' || specifier === './SystemFileOpenUriParser') {
      return next(
        new URL(`../../entry/src/main/ets/app/composition/system-open/${specifier.slice(2)}.ts`, import.meta.url).href,
        context,
      );
    }
    return undefined;
  },
});

const { ReaderSystemFileOpenHost } = await import(
  '../../entry/src/main/ets/app/composition/system-open/ReaderSystemFileOpenHost.ts'
);
hostHooks.deregister();

const navHooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '../ReaderRuntimeOwner': `
      export class ReaderRuntimeOwner {
        static isCurrent(owner) { return owner?.__current === true; }
      }
    `,
  },
});

const { ReaderSystemFileOpenNavigationHost } = await import(
  '../../entry/src/main/ets/app/navigation/ReaderSystemFileOpenNavigationHost.ts'
);
navHooks.deregister();

test('ReaderLibraryAcquisitionBinding isolates ownership per ReaderRuntimeOwner and replaces stale mounts cleanly', () => {
  const ownerA = createFakeOwner();
  const ownerB = createFakeOwner();
  let shelfRefreshesA = 0;
  let shelfRefreshesB = 0;

  const bindingA1 = new ReaderLibraryAcquisitionBinding();
  const bindingA2 = new ReaderLibraryAcquisitionBinding();
  const bindingB = new ReaderLibraryAcquisitionBinding();

  bindingA1.mount(ownerA as unknown as ReaderRuntimeOwner, {
    ownsRuntime: candidate => candidate === (ownerA as unknown as ReaderRuntimeOwner),
    detailBook: () => undefined,
    refreshShelf: () => { shelfRefreshesA += 1; },
    refreshMembership: () => {},
    refreshDetail: () => {},
  });
  assert.equal(bindingA1.currentOwner(), ownerA as unknown as ReaderRuntimeOwner);

  // Overlapping remount on the same owner replaces bindingA1 and unsubscribes it.
  bindingA2.mount(ownerA as unknown as ReaderRuntimeOwner, {
    ownsRuntime: candidate => candidate === (ownerA as unknown as ReaderRuntimeOwner),
    detailBook: () => undefined,
    refreshShelf: () => { shelfRefreshesA += 10; },
    refreshMembership: () => {},
    refreshDetail: () => {},
  });
  assert.equal(bindingA1.currentOwner(), undefined);
  assert.equal(bindingA2.currentOwner(), ownerA as unknown as ReaderRuntimeOwner);
  assert.equal(ownerA.pausedCount, 1);
  assert.equal(ownerA.endSearchCount, 1);

  // Separate runtime owners keep independent active bindings with zero cross-owner static interference.
  bindingB.mount(ownerB as unknown as ReaderRuntimeOwner, {
    ownsRuntime: candidate => candidate === (ownerB as unknown as ReaderRuntimeOwner),
    detailBook: () => undefined,
    refreshShelf: () => { shelfRefreshesB += 1; },
    refreshMembership: () => {},
    refreshDetail: () => {},
  });
  assert.equal(bindingA2.currentOwner(), ownerA as unknown as ReaderRuntimeOwner);
  assert.equal(bindingB.currentOwner(), ownerB as unknown as ReaderRuntimeOwner);

  for (const listener of ownerA.subscribers) {
    listener({ shelfChanged: true, identities: [] });
  }
  assert.equal(shelfRefreshesA, 10);
  assert.equal(shelfRefreshesB, 0);

  // Disposing the superseded binding cannot clear bindingA2.
  bindingA1.dispose();
  assert.equal(bindingA2.currentOwner(), ownerA as unknown as ReaderRuntimeOwner);

  bindingA2.dispose();
  assert.equal(bindingA2.currentOwner(), undefined);
  assert.equal(ownerA.activeLibraryAcquisition, undefined);
  assert.equal(ownerA.pausedCount, 2);
  assert.equal(ownerA.endSearchCount, 2);
  assert.equal(bindingB.currentOwner(), ownerB as unknown as ReaderRuntimeOwner);
});

test('ReaderSystemFileOpenNavigationHost tracks active navigation host on owning runtime without static global state', async () => {
  const openedBooks: string[] = [];
  const owner = Object.assign(createFakeOwner(), { __current: true });
  owner.systemFileQueue = new ReaderSystemFileOpenQueue(async (uri: string) => ({
    book: { sourceId: 'local', bookId: uri, name: 'Test', author: 'Author', kind: 'txt', chapterCount: 1 },
  } as never));

  const viewState = {
    foreground: true,
    reading: false,
    navigationGeneration: 1,
    readerIdentity: '',
    switchBlocked: false,
    openBlocked: false,
  };

  const nav1 = new ReaderSystemFileOpenNavigationHost(owner as unknown as ReaderRuntimeOwner, {
    isCurrent: () => true,
    view: () => viewState,
    resolveReaderTransaction: async () => {},
    notice: () => {},
    open: book => { openedBooks.push(`nav1:${book.bookId}`); return true; },
  });
  const nav2 = new ReaderSystemFileOpenNavigationHost(owner as unknown as ReaderRuntimeOwner, {
    isCurrent: () => true,
    view: () => viewState,
    resolveReaderTransaction: async () => {},
    notice: () => {},
    open: book => { openedBooks.push(`nav2:${book.bookId}`); return true; },
  });

  nav1.mount();
  assert.equal(owner.isSystemFileNavigationActive(nav1), true);

  // Replacing with nav2 disposes nav1 and transfers queue consumption to nav2.
  nav2.mount();
  assert.equal(owner.isSystemFileNavigationActive(nav1), false);
  assert.equal(owner.isSystemFileNavigationActive(nav2), true);

  owner.systemFileQueue.enqueue('file:///book-1.txt');
  await new Promise(resolve => setTimeout(resolve, 10));

  assert.deepEqual(openedBooks, ['nav2:file:///book-1.txt']);

  // Disposing stale nav1 does not displace nav2.
  nav1.dispose();
  assert.equal(owner.isSystemFileNavigationActive(nav2), true);

  nav2.dispose();
  assert.equal(owner.isSystemFileNavigationActive(nav2), false);
});

test('ReaderSystemFileOpenHost isolates receive/peek/acknowledge per owner and guards detach by host identity', async () => {
  const createHostOwner = (tag: string) => {
    const committed: string[] = [];
    let activeHost: InstanceType<typeof ReaderSystemFileOpenHost> | undefined;
    return {
      committed,
      installSystemFileOpen(host: InstanceType<typeof ReaderSystemFileOpenHost>) {
        activeHost?.dispose();
        activeHost = host;
        return host;
      },
      systemFileOpen() { return activeHost; },
      detachSystemFileOpen(expected?: InstanceType<typeof ReaderSystemFileOpenHost>) {
        if (expected !== undefined && activeHost !== expected) return;
        activeHost?.dispose();
        activeHost = undefined;
      },
      async prepareSystemLocalBookInput(uri: string) {
        return { state: 'ready', input: { bookId: `${tag}:${uri}` } };
      },
      async loadShelfBook(sourceId: string, bookId: string) {
        return { sourceId, bookId, name: bookId, author: 'Author', kind: 'txt', chapterCount: 1 };
      },
      async commitLocalBookInput(input: { bookId: string }) {
        committed.push(input.bookId);
        return { bookId: input.bookId };
      },
    };
  };

  const ownerA = createHostOwner('A');
  const ownerB = createHostOwner('B');
  const hostA1 = ownerA.installSystemFileOpen(new ReaderSystemFileOpenHost(ownerA as unknown as ReaderRuntimeOwner, Promise.resolve()));
  const hostB = ownerB.installSystemFileOpen(new ReaderSystemFileOpenHost(ownerB as unknown as ReaderRuntimeOwner, Promise.resolve()));

  hostA1.receive({ action: 'ohos.want.action.viewData', uri: 'file:///a.txt' });
  hostB.receive({ action: 'ohos.want.action.viewData', uri: 'file:///b.txt' });
  await new Promise(resolve => setTimeout(resolve, 20));

  const peekA = ownerA.systemFileOpen()?.peek();
  const peekB = ownerB.systemFileOpen()?.peek();
  assert.equal(peekA?.book?.bookId, 'A:file:///a.txt');
  assert.equal(peekB?.book?.bookId, 'B:file:///b.txt');

  // Reinstalling hostA2 on ownerA replaces hostA1; stale Ability1 detach(hostA1) must NOT dispose hostA2.
  const hostA2 = ownerA.installSystemFileOpen(new ReaderSystemFileOpenHost(ownerA as unknown as ReaderRuntimeOwner, Promise.resolve()));
  ownerA.detachSystemFileOpen(hostA1);
  assert.equal(ownerA.systemFileOpen(), hostA2);

  hostA2.receive({ action: 'ohos.want.action.viewData', uri: 'file:///a2.txt' });
  await new Promise(resolve => setTimeout(resolve, 20));
  const peekA2 = ownerA.systemFileOpen()?.peek();
  assert.equal(peekA2?.book?.bookId, 'A:file:///a2.txt');
  if (peekA2) ownerA.systemFileOpen()?.acknowledge(peekA2.id);
  assert.equal(ownerA.systemFileOpen()?.peek(), undefined);

  // Matching detach clears active hostA2 while leaving ownerB intact.
  ownerA.detachSystemFileOpen(hostA2);
  assert.equal(ownerA.systemFileOpen(), undefined);
  assert.equal(ownerB.systemFileOpen(), hostB);
  assert.equal(ownerB.systemFileOpen()?.peek()?.book?.bookId, 'B:file:///b.txt');
});
