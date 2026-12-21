import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createDefaultReaderSettingsSnapshot, type ReaderSettingsSnapshot } from '../../entry/src/main/ets/common/reading/ReaderSettingsState.ts';
import { resolveMangaScaledContentSize } from '../../entry/src/main/ets/features/manga/presentation/MangaControlPolicy.ts';
import {
  MangaReadingPreferencesCoordinator,
  coordinateMangaBackgroundSelection,
  mangaPreferencesFromSettings,
  readConfirmedGatewaySettings,
  type MangaReadingPreferencesView,
} from '../../entry/src/main/ets/features/manga/presentation/MangaPreferencesSyncPolicy.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ARKTS_UTIL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { STRICT_HARMONY_PREFERENCES_STUB, resetStrictHarmonyPreferences } from '../helpers/strict-harmony-preferences-stub.ts';

class FakeMangaRuntimeOwner {
  static currentOwner: FakeMangaRuntimeOwner | undefined;
  readonly filesDir: string;
  readonly appearanceStore: unknown;
  constructor(filesDir: string, appearanceStore?: unknown) {
    this.filesDir = filesDir;
    this.appearanceStore = appearanceStore;
    FakeMangaRuntimeOwner.currentOwner = this;
  }
  static current() { return FakeMangaRuntimeOwner.currentOwner!; }
  static isCurrent(owner: FakeMangaRuntimeOwner) { return FakeMangaRuntimeOwner.currentOwner === owner; }
  getUIAbilityContext() { return { filesDir: this.filesDir }; }
  getAppearanceStore() { return this.appearanceStore; }
  async waitForPredecessorClose() {}
}

Object.assign(globalThis, {
  __mangaPrefsFakeOwner: FakeMangaRuntimeOwner,
  AppStorage: {
    get: () => undefined,
    setOrCreate: () => {},
  },
});

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export const ReaderRuntimeOwner = globalThis.__mangaPrefsFakeOwner;',
    '/ReaderWindowCoordinator': 'export class ReaderWindowChromeStyle { constructor(..._args) {} } export class ReaderWindowCoordinator { static updateAppChromeStyle() {} }',
  },
});

const { ReaderSettingsGateway } = await import('../../entry/src/main/ets/features/reading/application/ReaderSettingsGateway.ts');
const { ReaderThemeHost } = await import('../../entry/src/main/ets/app/ReaderThemeHost.ts');
const { ReaderAppearanceStore, ReaderAppearanceSaveUnconfirmedError } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderAppearanceStore.ts');
const { createDefaultReaderAppearanceSnapshot } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts');
hooks.deregister();

test('the mounted manga receives its confirmed image fit when a settings retry outlives chapter opening', async () => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const dir = mkdtempSync(join(tmpdir(), 'reader-manga-late-fit-'));
  const retryStarted = Promise.withResolvers<void>();
  const loadPersisted = Promise.withResolvers<string>();
  let reads = 0;
  let writes = 0;
  (globalThis as Record<string, unknown>).__strictPrefsTest = {
    storeOverride: () => ({
      get: async () => {
        reads += 1;
        if (reads === 1) throw new Error('settings temporarily unavailable');
        retryStarted.resolve();
        return loadPersisted.promise;
      },
      put: async () => { writes += 1; },
    }),
  };

  try {
    const runtime = new FakeMangaRuntimeOwner(dir);
    const gateway = new ReaderSettingsGateway(runtime as never);
    assert.equal(await gateway.waitForMangaSettings(() => true), true, 'the shell can mount after the initial read fails');
    assert.equal(gateway.current(), undefined);

    const coordinator = new MangaReadingPreferencesCoordinator();
    const confirmed = () => readConfirmedGatewaySettings(gateway.writeFacts(), gateway.current());
    const bounds = () => resolveMangaScaledContentSize(400, 1600, 320, 640, coordinator.currentView().fit, 1);
    const painted: MangaReadingPreferencesView[] = [];
    const hydration = coordinator.syncWhenReady(gateway, () => true, () => 'width', view => painted.push(view));
    await retryStarted.promise;
    coordinator.syncFromGateway(confirmed(), 'width');
    assert.deepEqual(bounds(), { width: 320, height: 1280 }, 'opening and its final sync see only provisional defaults');

    loadPersisted.resolve(JSON.stringify({ ...createDefaultReaderSettingsSnapshot(), mangaFit: 'contain' }));
    await hydration;

    assert.equal(reads, 2);
    assert.equal(writes, 0);
    assert.equal(confirmed()?.mangaFit, 'contain', 'the real gateway read reached the confirmed snapshot');
    assert.equal(coordinator.currentView().fitMode, 'contain', 'the same mounted book must use the confirmed choice');
    assert.deepEqual(painted.map(view => view.fitMode), ['contain'], 'readback publishes directly to the mounted view once');
    assert.deepEqual(bounds(), { width: 160, height: 640 }, 'full-image fit must be applied without a window callback');
  } finally {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    ReaderThemeHost.detach();
    ReaderSettingsGateway.clearForContext({ filesDir: dir } as never);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a settings read retired by book replacement or remount never republishes into the newer manga view', async () => {
  for (const retirement of ['book', 'mount'] as const) {
    resetStrictHarmonyPreferences();
    ReaderThemeHost.detach();
    const dir = mkdtempSync(join(tmpdir(), 'reader-manga-retired-fit-'));
    const readStarted = Promise.withResolvers<void>();
    const loadPersisted = Promise.withResolvers<string>();
    (globalThis as Record<string, unknown>).__strictPrefsTest = {
      storeOverride: () => ({
        get: async () => { readStarted.resolve(); return loadPersisted.promise; },
      }),
    };

    try {
      const runtime = new FakeMangaRuntimeOwner(dir);
      const gateway = new ReaderSettingsGateway(runtime as never);
      const coordinator = new MangaReadingPreferencesCoordinator();
      let currentBook = 'comic-a';
      const painted: MangaReadingPreferencesView[] = [];
      const current = () => currentBook === 'comic-a';
      const oldOwner = coordinator.captureOwner(current);
      const hydration = coordinator.syncWhenReady(gateway, current, () => 'width', view => painted.push(view));
      await readStarted.promise;

      if (retirement === 'book') currentBook = 'comic-b';
      else coordinator.reset();
      const next = coordinator.beginWrite({ horizontal: false, fitMode: 'width', fit: false, showPageNumbers: true });
      loadPersisted.resolve(JSON.stringify({ ...createDefaultReaderSettingsSnapshot(), mangaFit: 'contain' }));
      await hydration;

      assert.equal(oldOwner(), false, retirement);
      assert.equal(gateway.current()?.mangaFit, 'contain', retirement);
      assert.deepEqual(painted, [], retirement);
      assert.equal(coordinator.currentView().fitMode, 'width', retirement);
      assert.equal(coordinator.succeedWrite(next, undefined), undefined);
      coordinator.reset();
      await coordinator.syncWhenReady(gateway, () => true, () => 'width', view => painted.push(view));
      assert.deepEqual(painted.map(view => view.fitMode), ['contain'], 'the reopened view may use the same durable snapshot');
    } finally {
      delete (globalThis as Record<string, unknown>).__strictPrefsTest;
      ReaderThemeHost.detach();
      ReaderSettingsGateway.clearForContext({ filesDir: dir } as never);
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('an explicit fit survives late confirmed loading while its save is pending and rolls back after a rejected flush', async () => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const dir = mkdtempSync(join(tmpdir(), 'reader-manga-pending-fit-'));
  const readStarted = Promise.withResolvers<void>();
  const loadPersisted = Promise.withResolvers<string>();
  const flushStarted = Promise.withResolvers<void>();
  const failFlush = Promise.withResolvers<void>();
  const stored = JSON.stringify({ ...createDefaultReaderSettingsSnapshot(), mangaFit: 'contain' });
  (globalThis as Record<string, unknown>).__strictPrefsTest = {
    storeOverride: () => ({
      get: async () => {
        readStarted.resolve();
        return loadPersisted.promise;
      },
      put: async () => {},
      flush: async () => {
        flushStarted.resolve();
        await failFlush.promise;
      },
    }),
  };

  try {
    const runtime = new FakeMangaRuntimeOwner(dir);
    const gateway = new ReaderSettingsGateway(runtime as never);
    const coordinator = new MangaReadingPreferencesCoordinator();
    const painted: MangaReadingPreferencesView[] = [];
    const hydration = coordinator.syncWhenReady(gateway, () => true, () => 'width', view => painted.push(view));
    await readStarted.promise;
    const current = coordinator.captureOwner(() => true);
    const ticket = coordinator.beginWrite({ horizontal: false, fitMode: 'width', fit: false, showPageNumbers: true });
    const save = gateway.updateMangaPreferences({ mangaFit: 'width' }, current);
    const rejected = assert.rejects(save, /simulated flush failure/);
    loadPersisted.resolve(stored);
    await Promise.all([hydration, flushStarted.promise]);

    assert.equal(gateway.writeFacts().pendingReconciliation, true);
    assert.equal(coordinator.currentView().fitMode, 'width');
    assert.deepEqual(painted, [], 'late hydration must not have covered the explicit selection');
    failFlush.reject(new Error('simulated flush failure'));
    await rejected;

    const confirmed = readConfirmedGatewaySettings(gateway.writeFacts(), gateway.current());
    assert.equal(confirmed?.mangaFit, 'contain');
    const rollback = coordinator.failWrite(ticket, confirmed, 'width');
    assert.equal(rollback?.fitMode, 'contain');
    assert.deepEqual(resolveMangaScaledContentSize(400, 1600, 320, 640, rollback?.fit ?? false, 1),
      { width: 160, height: 640 });
  } finally {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    ReaderThemeHost.detach();
    ReaderSettingsGateway.clearForContext({ filesDir: dir } as never);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('MangaReadingPreferencesCoordinator synchronizes confirmed gateway updates, resists failed optimistic accepted overwrite on syncWindow/open, and guards against superseded writes', async () => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const dir = mkdtempSync(join(tmpdir(), 'reader-manga-prefs-'));

  try {
    const runtime = new FakeMangaRuntimeOwner(dir);
    const gateway = new ReaderSettingsGateway(runtime as never);
    await gateway.load();

    // First-ever write failure before any durable saved snapshot must NOT leak accepted optimistic state via readConfirmedGatewaySettings.
    (globalThis as Record<string, unknown>).__strictPrefsTest = {
      onFlush: (): void => {
        throw new Error('initial flush failure');
      },
    };
    const firstTicket = new MangaReadingPreferencesCoordinator();
    const t0 = firstTicket.beginWrite({
      horizontal: true,
      fitMode: 'width',
      fit: false,
      showPageNumbers: false,
    });
    await assert.rejects(
      gateway.updateMangaPreferences({ mangaDirection: 'horizontal' }),
      /initial flush failure/,
    );
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    assert.equal(gateway.current()?.mangaDirection, undefined);
    assert.equal(gateway.writeFacts().pendingReconciliation, false);
    assert.equal(readConfirmedGatewaySettings(gateway.writeFacts(), gateway.current())?.mangaDirection, undefined);
    const rolledBackFirst = firstTicket.failWrite(t0, readConfirmedGatewaySettings(gateway.writeFacts(), gateway.current()));
    assert.deepEqual(rolledBackFirst, mangaPreferencesFromSettings(undefined));

    // R5-FB12: mangaPreferencesFromSettings respects displayHintsFit when fitMode is 'source'.
    const sourceSnap = { mangaFit: 'source' } as ReaderSettingsSnapshot;
    const widthSnap = { mangaFit: 'width' } as ReaderSettingsSnapshot;
    const containSnap = { mangaFit: 'contain' } as ReaderSettingsSnapshot;
    assert.equal(mangaPreferencesFromSettings(sourceSnap, 'contain').fit, true);
    assert.equal(mangaPreferencesFromSettings(sourceSnap, 'width').fit, false);
    assert.equal(mangaPreferencesFromSettings(sourceSnap).fit, false);
    assert.equal(mangaPreferencesFromSettings(widthSnap, 'contain').fit, false);
    assert.equal(mangaPreferencesFromSettings(containSnap, 'width').fit, true);
    const hintCoord = new MangaReadingPreferencesCoordinator();
    hintCoord.syncFromGateway(sourceSnap, 'contain');
    assert.equal(hintCoord.currentView().fit, true);
    const tHint = hintCoord.beginWrite({ horizontal: false, fitMode: 'source', fit: true, showPageNumbers: true });
    assert.equal(hintCoord.succeedWrite(tHint, sourceSnap, 'contain'), undefined);

    // Seed confirmed manga preferences on gateway.
    await gateway.updateMangaPreferences({
      mangaDirection: 'horizontal',
      mangaFit: 'width',
      mangaPageNumbers: false,
    });
    const coordinator = new MangaReadingPreferencesCoordinator();
    const synced = coordinator.syncFromGateway(readConfirmedGatewaySettings(gateway.writeFacts(), gateway.current()));
    assert.deepEqual(synced, {
      horizontal: true,
      fitMode: 'width',
      fit: false,
      showPageNumbers: false,
    });

    // External update on another gateway sharing the same preferences lane syncs cleanly when no local write is in flight.
    const externalGateway = new ReaderSettingsGateway(runtime as never);
    await externalGateway.updateMangaPreferences({ mangaFit: 'contain', mangaPageNumbers: true });
    assert.deepEqual(coordinator.syncFromGateway(readConfirmedGatewaySettings(gateway.writeFacts(), gateway.current())), {
      horizontal: true,
      fitMode: 'contain',
      fit: true,
      showPageNumbers: true,
    });

    // While an optimistic write is in-flight, external sync does NOT clobber the optimistic view.
    const ticketA = coordinator.beginWrite({
      horizontal: false,
      fitMode: 'contain',
      fit: true,
      showPageNumbers: true,
    });
    assert.equal(
      coordinator.syncFromGateway({
        ...(gateway.current() as ReaderSettingsSnapshot),
        mangaDirection: 'horizontal',
      }),
      undefined,
    );

    // Rejected flush in ReaderSettingsGateway must roll back accepted manga fields to the pre-failure baseline
    // AND keep writeFacts().saved intact so neither failWrite/syncWindow nor a subsequent manga write revives 'vertical'!
    (globalThis as Record<string, unknown>).__strictPrefsTest = {
      onFlush: (): void => {
        throw new Error('simulated flush failure');
      },
    };
    await assert.rejects(
      gateway.updateMangaPreferences({ mangaDirection: 'vertical' }),
      /simulated flush failure/,
    );
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;

    assert.equal(gateway.current()?.mangaDirection, 'horizontal');
    assert.equal(gateway.writeFacts().pendingReconciliation, false);
    const confirmedAfterFail = readConfirmedGatewaySettings(gateway.writeFacts(), gateway.current());
    assert.equal(confirmedAfterFail?.mangaDirection, 'horizontal');

    const rollbackA = coordinator.failWrite(ticketA, confirmedAfterFail);
    assert.deepEqual(rollbackA, {
      horizontal: true,
      fitMode: 'contain',
      fit: true,
      showPageNumbers: true,
    });
    // Subsequent syncWindow()/open() sync must NOT overwrite rolled-back state with unconfirmed gateway.current()!
    assert.equal(coordinator.syncFromGateway(readConfirmedGatewaySettings(gateway.writeFacts(), gateway.current())), undefined);
    assert.deepEqual(coordinator.currentView(), {
      horizontal: true,
      fitMode: 'contain',
      fit: true,
      showPageNumbers: true,
    });

    // Superseding write race: ticket1 fails AFTER ticket2 started -> ticket1 MUST NOT roll back ticket2!
    const ticket1 = coordinator.beginWrite({
      horizontal: false,
      fitMode: 'contain',
      fit: true,
      showPageNumbers: true,
    });
    const ticket2 = coordinator.beginWrite({
      horizontal: false,
      fitMode: 'source',
      fit: false,
      showPageNumbers: false,
    });
    assert.equal(coordinator.failWrite(ticket1, gateway.writeFacts().saved), undefined);
    coordinator.succeedWrite(ticket2, {
      ...(gateway.current() as ReaderSettingsSnapshot),
      mangaDirection: 'vertical',
      mangaFit: 'source',
      mangaPageNumbers: false,
    });
    assert.deepEqual(coordinator.currentView(), {
      horizontal: false,
      fitMode: 'source',
      fit: false,
      showPageNumbers: false,
    });

    // Out-of-order late completion 1: ticket2 fails BEFORE ticket1 succeeds -> must wait while pendingWrites > 0, then ticket1 succeedWrite reconciles view to confirmed!
    const ooFail = new MangaReadingPreferencesCoordinator();
    const baseSnap = gateway.current() as ReaderSettingsSnapshot;
    const ooBase: ReaderSettingsSnapshot = {
      ...baseSnap,
      mangaDirection: 'vertical',
      mangaFit: 'source',
      mangaPageNumbers: true,
    };
    ooFail.syncFromGateway(ooBase);
    const oo1 = ooFail.beginWrite({ horizontal: true, fitMode: 'source', fit: false, showPageNumbers: true });
    const oo2 = ooFail.beginWrite({ horizontal: true, fitMode: 'source', fit: false, showPageNumbers: false });
    assert.equal(ooFail.failWrite(oo2, ooBase), undefined, 'must not overwrite view while ticket1 is still pending');
    assert.deepEqual(ooFail.currentView(), {
      horizontal: true,
      fitMode: 'source',
      fit: false,
      showPageNumbers: false,
    });
    const settledAfterOo1 = ooFail.succeedWrite(oo1, { ...ooBase, mangaDirection: 'horizontal' });
    assert.deepEqual(settledAfterOo1, {
      horizontal: true,
      fitMode: 'source',
      fit: false,
      showPageNumbers: true,
    });
    assert.deepEqual(ooFail.currentView(), {
      horizontal: true,
      fitMode: 'source',
      fit: false,
      showPageNumbers: true,
    });

    // Out-of-order late completion 2: ticket2 succeeds BEFORE ticket1 succeeds -> ticket1 succeedWrite (even with stale generation) reconciles view to confirmed!
    const ooSucceed = new MangaReadingPreferencesCoordinator();
    ooSucceed.syncFromGateway(ooBase);
    const os1 = ooSucceed.beginWrite({ horizontal: true, fitMode: 'source', fit: false, showPageNumbers: true });
    const os2 = ooSucceed.beginWrite({ horizontal: true, fitMode: 'source', fit: false, showPageNumbers: false });
    assert.equal(
      ooSucceed.succeedWrite(os2, { ...ooBase, mangaPageNumbers: false }),
      undefined,
      'must wait for ticket1 while pendingWrites > 0',
    );
    const settledAfterOs1 = ooSucceed.succeedWrite(os1, { ...ooBase, mangaDirection: 'horizontal' });
    assert.deepEqual(settledAfterOs1, {
      horizontal: true,
      fitMode: 'source',
      fit: false,
      showPageNumbers: true,
    });
    assert.deepEqual(ooSucceed.currentView(), {
      horizontal: true,
      fitMode: 'source',
      fit: false,
      showPageNumbers: true,
    });
  } finally {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    ReaderSettingsGateway.clearForContext({ filesDir: dir } as never);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('coordinateMangaBackgroundSelection reverts theme when background preference persistence rejects and blocks drift', async () => {
  const events: string[] = [];
  const failures: string[] = [];
  let current = true;

  // 1. Theme write fails before background preference write -> persistBackground not called, failure surfaced.
  const themeFail = await coordinateMangaBackgroundSelection({
    previousScheme: 'day',
    targetScheme: 'night',
    background: 'ink',
    isCurrent: () => current,
    selectTheme: async scheme => {
      events.push(`theme:${scheme}`);
      throw new Error('theme save failed');
    },
    persistBackground: async bg => {
      events.push(`bg:${bg}`);
    },
    onFailure: msg => failures.push(msg),
  });
  assert.equal(themeFail, 'failed');
  assert.deepEqual(events, ['theme:night']);
  assert.equal(failures.length, 1);

  // 2. Theme succeeds, then settings persistence rejects -> reverts theme back to previousScheme ('day') and surfaces failure!
  events.length = 0;
  failures.length = 0;
  const bgFail = await coordinateMangaBackgroundSelection({
    previousScheme: 'day',
    targetScheme: 'night',
    background: 'ink',
    isCurrent: () => current,
    selectTheme: async scheme => {
      events.push(`theme:${scheme}`);
    },
    persistBackground: async bg => {
      events.push(`bg:${bg}`);
      throw new Error('prefs flush failed');
    },
    onFailure: msg => failures.push(msg),
  });
  assert.equal(bgFail, 'failed');
  assert.deepEqual(events, ['theme:night', 'bg:ink', 'theme:day']);
  assert.equal(failures.length, 1);

  // 3. Both succeed -> no revert, no failure.
  events.length = 0;
  failures.length = 0;
  const ok = await coordinateMangaBackgroundSelection({
    previousScheme: 'day',
    targetScheme: 'night',
    background: 'ink',
    isCurrent: () => current,
    selectTheme: async scheme => { events.push(`theme:${scheme}`); },
    persistBackground: async bg => { events.push(`bg:${bg}`); },
    onFailure: msg => failures.push(msg),
  });
  assert.equal(ok, 'saved');
  assert.deepEqual(events, ['theme:night', 'bg:ink']);
  assert.deepEqual(failures, []);

  // 4. A retired selection that fails theme write alone suppresses failure reporting.
  events.length = 0;
  failures.length = 0;
  current = false;
  const retiredFail = await coordinateMangaBackgroundSelection({
    previousScheme: 'day',
    targetScheme: 'night',
    background: 'ink',
    isCurrent: () => current,
    selectTheme: async scheme => {
      events.push(`theme:${scheme}`);
      throw new Error('retired theme save failed');
    },
    persistBackground: async bg => { events.push(`bg:${bg}`); },
    onFailure: msg => failures.push(msg),
  });
  assert.equal(retiredFail, 'failed');
  assert.deepEqual(events, ['theme:night']);
  assert.deepEqual(failures, []);

  // 5. A selection retired during theme write alone skips persistence and revert.
  events.length = 0;
  failures.length = 0;
  current = true;
  const retiredDuringSelect = await coordinateMangaBackgroundSelection({
    previousScheme: 'day',
    targetScheme: 'night',
    background: 'ink',
    isCurrent: () => current,
    selectTheme: async scheme => {
      events.push(`theme:${scheme}`);
      current = false;
    },
    persistBackground: async bg => { events.push(`bg:${bg}`); },
    onFailure: msg => failures.push(msg),
  });
  assert.equal(retiredDuringSelect, 'failed');
  assert.deepEqual(events, ['theme:night']);
  assert.deepEqual(failures, []);
});

test('Spec #7: failed manga write (put or flush) rolls back gateway accepted state so subsequent manga write and reopen never resurrect failed fields, while preserving text-settings pendingReconciliation', async () => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const dir = mkdtempSync(join(tmpdir(), 'reader-manga-spec7-'));

  const persisted = new Map<string, string>();
  const staged = new Map<string, string>();
  let failPut = false;
  let failStalledPut = false;
  let failFlush = false;
  const putEntered = Promise.withResolvers<void>();
  const releaseStalledPut = Promise.withResolvers<void>();
  let stallNextPut = false;

  try {
    Object.assign(globalThis, {
      __strictPrefsTest: {
        storeOverride: () => ({
          async get(key: string, fallback: string) {
            return staged.has(key) ? staged.get(key)! : (persisted.has(key) ? persisted.get(key)! : fallback);
          },
          async put(key: string, value: string) {
            if (stallNextPut) {
              stallNextPut = false;
              putEntered.resolve();
              await releaseStalledPut.promise;
              if (failStalledPut) {
                failStalledPut = false;
                throw new Error('MANGA_PUT_ERR');
              }
            }
            if (failPut) throw new Error('MANGA_PUT_ERR');
            staged.set(key, value);
          },
          async flush() {
            if (failFlush) throw new Error('MANGA_FLUSH_ERR');
            for (const [k, v] of staged.entries()) persisted.set(k, v);
          },
        }),
      },
    });

    const runtime = new FakeMangaRuntimeOwner(dir);
    const gateway = new ReaderSettingsGateway(runtime as never);
    await gateway.load();

    // 1. Seed vertical + mangaPageNumbers: true, then fail horizontal on put -> pageNumbers: false succeeds -> backing store & reopen have vertical + pageNumbers: false!
    await gateway.updateMangaPreferences({ mangaDirection: 'vertical', mangaPageNumbers: true });
    failPut = true;
    await assert.rejects(() => gateway.updateMangaPreferences({ mangaDirection: 'horizontal' }), /MANGA_PUT_ERR/);
    assert.equal(gateway.current()?.mangaDirection, 'vertical');
    assert.equal(gateway.writeFacts().pendingReconciliation, false);

    failPut = false;
    await gateway.updateMangaPreferences({ mangaPageNumbers: false });
    assert.equal(gateway.current()?.mangaDirection, 'vertical');
    assert.equal(gateway.current()?.mangaPageNumbers, false);
    const savedAfterPutFail = JSON.parse(persisted.get('snapshot')!) as ReaderSettingsSnapshot;
    assert.equal(savedAfterPutFail.mangaDirection, 'vertical');
    assert.equal(savedAfterPutFail.mangaPageNumbers, false);

    ReaderSettingsGateway.clearForContext({ filesDir: dir } as never);
    staged.clear();
    const reopened1 = new ReaderSettingsGateway(runtime as never);
    const loaded1 = await reopened1.load();
    assert.equal(loaded1.mangaDirection, 'vertical');
    assert.equal(loaded1.mangaPageNumbers, false);

    // 2. Repeat with store.flush() failure AFTER store.put() staged 'horizontal':
    await reopened1.updateMangaPreferences({ mangaPageNumbers: true });
    failFlush = true;
    await assert.rejects(() => reopened1.updateMangaPreferences({ mangaDirection: 'horizontal' }), /MANGA_FLUSH_ERR/);
    assert.equal(reopened1.current()?.mangaDirection, 'vertical');
    assert.equal(reopened1.writeFacts().pendingReconciliation, false);

    failFlush = false;
    await reopened1.updateMangaPreferences({ mangaPageNumbers: false });
    const savedAfterFlushFail = JSON.parse(persisted.get('snapshot')!) as ReaderSettingsSnapshot;
    assert.equal(savedAfterFlushFail.mangaDirection, 'vertical');
    assert.equal(savedAfterFlushFail.mangaPageNumbers, false);

    ReaderSettingsGateway.clearForContext({ filesDir: dir } as never);
    staged.clear();
    const reopened2 = new ReaderSettingsGateway(runtime as never);
    const loaded2 = await reopened2.load();
    assert.equal(loaded2.mangaDirection, 'vertical');
    assert.equal(loaded2.mangaPageNumbers, false);

    // 3. Rapid same-screen consecutive writes: stalled horizontal rejects while pageNumbers: false is queued behind it.
    await reopened2.updateMangaPreferences({ mangaDirection: 'vertical', mangaPageNumbers: true });
    const coordinator = new MangaReadingPreferencesCoordinator();
    coordinator.syncFromGateway(readConfirmedGatewaySettings(reopened2.writeFacts(), reopened2.current()));

    stallNextPut = true;
    failStalledPut = true;
    const t1 = coordinator.beginWrite({ horizontal: true, fitMode: 'source', fit: false, showPageNumbers: true });
    const write1 = reopened2.updateMangaPreferences({ mangaDirection: 'horizontal' }).then(
      () => coordinator.succeedWrite(t1, readConfirmedGatewaySettings(reopened2.writeFacts(), reopened2.current())),
      () => coordinator.failWrite(t1, readConfirmedGatewaySettings(reopened2.writeFacts(), reopened2.current())),
    );
    await putEntered.promise;

    const t2 = coordinator.beginWrite({ horizontal: true, fitMode: 'source', fit: false, showPageNumbers: false });
    const write2 = reopened2.updateMangaPreferences({ mangaPageNumbers: false }).then(
      () => coordinator.succeedWrite(t2, readConfirmedGatewaySettings(reopened2.writeFacts(), reopened2.current())),
      () => coordinator.failWrite(t2, readConfirmedGatewaySettings(reopened2.writeFacts(), reopened2.current())),
    );

    releaseStalledPut.resolve();
    await Promise.all([write1, write2]);

    assert.deepEqual(coordinator.currentView(), {
      horizontal: false,
      fitMode: 'source',
      fit: false,
      showPageNumbers: false,
    });
    assert.equal(reopened2.current()?.mangaDirection, 'vertical');
    assert.equal(reopened2.current()?.mangaPageNumbers, false);
    assert.equal(JSON.parse(persisted.get('snapshot')!).mangaDirection, 'vertical');
    assert.equal(JSON.parse(persisted.get('snapshot')!).mangaPageNumbers, false);

    // 4. Text-settings pendingReconciliation + retryAccepted contract remains intact even if a manga write fails meanwhile.
    failFlush = true;
    await assert.rejects(
      () => reopened2.update({ ...(reopened2.current() as ReaderSettingsSnapshot), hideStatusBar: true }),
      /MANGA_FLUSH_ERR/,
    );
    assert.equal(reopened2.writeFacts().pendingReconciliation, true);
    assert.equal(reopened2.current()?.hideStatusBar, true);

    await assert.rejects(() => reopened2.updateMangaPreferences({ mangaDirection: 'horizontal' }), /MANGA_FLUSH_ERR/);
    assert.equal(reopened2.current()?.mangaDirection, 'vertical', 'failed manga write must roll back manga field');
    assert.equal(reopened2.current()?.hideStatusBar, true, 'pending text field must remain intact');
    assert.equal(reopened2.writeFacts().pendingReconciliation, true, 'pending text reconciliation must remain true');

    failFlush = false;
    const retriedText = await reopened2.retryAccepted();
    assert.equal(retriedText.hideStatusBar, true);
    assert.equal(retriedText.mangaDirection, 'vertical');
    assert.equal(reopened2.writeFacts().pendingReconciliation, false);
  } finally {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    ReaderSettingsGateway.clearForContext({ filesDir: dir } as never);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Spec #8: coordinateMangaBackgroundSelection + ReaderThemeHost preserves full ReaderThemeSelection across failure and skips revert if newer user theme change landed', async () => {
  ReaderThemeHost.detach();
  const dir = mkdtempSync(join(tmpdir(), 'reader-manga-spec8-'));
  try {
    let snapshot = createDefaultReaderAppearanceSnapshot();
    let failThemeSave = false;
    const store = new ReaderAppearanceStore({
      load: async () => snapshot,
      save: async next => {
        if (failThemeSave) throw new Error('THEME_PERSIST_ERR');
        snapshot = next;
      },
    });
    const owner = new FakeMangaRuntimeOwner(dir, store);
    await ReaderThemeHost.install(owner as never, 'day');

    const runMangaBg = (
      targetScheme: 'day' | 'night',
      background: 'paper' | 'ink',
      persistBackground: (bg: 'paper' | 'ink') => Promise<void>,
      failures: string[],
    ) => coordinateMangaBackgroundSelection({
      targetScheme,
      background,
      isCurrent: () => FakeMangaRuntimeOwner.isCurrent(owner),
      selectTheme: scheme => ReaderThemeHost.selectMangaWithRollback(scheme, () => FakeMangaRuntimeOwner.isCurrent(owner)),
      confirmTheme: rollback => ReaderThemeHost.confirmMangaThemeSelection(rollback),
      revertTheme: rollback => ReaderThemeHost.revertMangaThemeSelection(rollback),
      persistBackground,
      onFailure: (_msg, reason) => failures.push(reason),
    });

    // 1. system + warm (with non-default dayTheme='paper', nightTheme='greenNight') -> tap ink -> persistBackground fails -> restores exact system + warm + defaults!
    await store.change(cur => ({
      ...cur,
      appThemeMode: 'system',
      activeTheme: 'warm',
      dayTheme: 'paper',
      nightTheme: 'greenNight',
    }));
    const failures1: string[] = [];
    const res1 = await runMangaBg('night', 'ink', async () => {
      throw new Error('BG_PREFS_ERR');
    }, failures1);
    assert.equal(res1, 'failed');
    assert.equal(failures1.length, 1);
    assert.match(failures1[0], /BG_PREFS_ERR/);
    assert.equal(store.current().appThemeMode, 'system');
    assert.equal(store.current().activeTheme, 'warm');
    assert.equal(store.current().dayTheme, 'paper');
    assert.equal(store.current().nightTheme, 'greenNight');

    // 2a. Fixed day non-default ('day' + 'paper') -> tap ink -> persistBackground fails -> restores 'day' + 'paper'.
    await store.change(cur => ({
      ...cur,
      appThemeMode: 'day',
      activeTheme: 'paper',
      dayTheme: 'day',
      nightTheme: 'night',
    }));
    const failures2a: string[] = [];
    const res2a = await runMangaBg('night', 'ink', async () => {
      throw new Error('BG_PREFS_ERR_2A');
    }, failures2a);
    assert.equal(res2a, 'failed');
    assert.match(failures2a[0] ?? '', /BG_PREFS_ERR_2A/);
    assert.equal(store.current().appThemeMode, 'day');
    assert.equal(store.current().activeTheme, 'paper');

    // 2b. Fixed night non-default ('night' + 'greenNight') -> tap paper -> persistBackground fails -> restores 'night' + 'greenNight'.
    await store.change(cur => ({
      ...cur,
      appThemeMode: 'night',
      activeTheme: 'greenNight',
      dayTheme: 'day',
      nightTheme: 'night',
    }));
    const failures2b: string[] = [];
    const res2b = await runMangaBg('day', 'paper', async () => {
      throw new Error('BG_PREFS_ERR_2B');
    }, failures2b);
    assert.equal(res2b, 'failed');
    assert.match(failures2b[0] ?? '', /BG_PREFS_ERR_2B/);
    assert.equal(store.current().appThemeMode, 'night');
    assert.equal(store.current().activeTheme, 'greenNight');

    // 3. User selects another theme ('green') while persistBackground is in-flight -> persistBackground fails -> revision moved -> revert skipped, 'green' preserved!
    await store.change(cur => ({
      ...cur,
      appThemeMode: 'system',
      activeTheme: 'warm',
      dayTheme: 'paper',
      nightTheme: 'greenNight',
    }));
    const bgEntered = Promise.withResolvers<void>();
    const releaseBg = Promise.withResolvers<void>();
    const failures3: string[] = [];
    const concurrentBg = runMangaBg('night', 'ink', async () => {
      bgEntered.resolve();
      await releaseBg.promise;
      throw new Error('BG_PREFS_ERR_3');
    }, failures3);
    await bgEntered.promise;
    const userCommit = await ReaderThemeHost.selectReader('green', () => true);
    await userCommit.saved;
    releaseBg.resolve();
    const res3 = await concurrentBg;
    assert.equal(res3, 'failed');
    assert.equal(failures3.length, 1);
    assert.equal(store.current().activeTheme, 'green', 'newer user theme must NOT be overwritten by stale manga background revert');

    // 4. selectTheme itself throws ReaderAppearanceSaveUnconfirmedError -> persistBackground not called, error surfaced, no unhandled rejection.
    failThemeSave = true;
    let bgCalled = false;
    const failures4: string[] = [];
    const res4 = await runMangaBg('night', 'ink', async () => {
      bgCalled = true;
    }, failures4);
    assert.equal(res4, 'failed');
    assert.equal(bgCalled, false);
    assert.equal(failures4.length, 1);
    assert.match(failures4[0], /THEME_PERSIST_ERR/);

    // 5. A retired owner alone rejects the selection before theme persistence and reports no failure.
    failThemeSave = false;
    let bgCalled5 = false;
    const failures5: string[] = [];
    new FakeMangaRuntimeOwner('manga-spec8-successor', store);
    const res5 = await runMangaBg('night', 'ink', async () => {
      bgCalled5 = true;
    }, failures5);
    assert.equal(res5, 'failed');
    assert.equal(bgCalled5, false, 'retired owner alone cannot persist manga background');
    assert.deepEqual(failures5, []);
    void ReaderAppearanceSaveUnconfirmedError;
    ReaderThemeHost.detach();
  } finally {
    ReaderThemeHost.detach();
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const scenario of ['exit', 'exit-before-settings', 'repeat', 'same-external-choice', 'new-host'] as const) {
  test(`Manga background compensation belongs to the accepted selection: ${scenario}`, async (t) => {
    ReaderThemeHost.detach();
    t.after(() => ReaderThemeHost.detach());
    let disk: ReturnType<typeof createDefaultReaderAppearanceSnapshot> = { ...createDefaultReaderAppearanceSnapshot(), appThemeMode: 'system', activeTheme: 'warm' };
    const port = { load: async () => disk, save: async (next: typeof disk) => { disk = next; } };
    const store = new ReaderAppearanceStore(port);
    const owner = new FakeMangaRuntimeOwner('manga-' + scenario, store);
    await ReaderThemeHost.install(owner as never, 'day');
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    t.after(() => release.resolve());
    let current = true;
    let failures = 0;
    let writes = 0;
    let background = 'paper';
    const choose = (first: boolean) => coordinateMangaBackgroundSelection({
      targetScheme: 'night', background: 'ink',
      isCurrent: () => current,
      selectTheme: async scheme => {
        const ticket = await ReaderThemeHost.selectMangaWithRollback(scheme, () => current);
        if (scenario === 'exit-before-settings') current = false;
        return ticket;
      },
      confirmTheme: rollback => ReaderThemeHost.confirmMangaThemeSelection(rollback),
      revertTheme: rollback => ReaderThemeHost.revertMangaThemeSelection(rollback),
      persistBackground: async bg => {
        writes++;
        if (first) {
          entered.resolve();
          await release.promise;
          throw new Error('settings failed');
        }
        background = bg;
      },
      onFailure: () => { failures++; },
    });
    const pending = choose(true);
    if (scenario !== 'exit-before-settings') await entered.promise;
    if (scenario === 'exit') current = false;
    if (scenario === 'repeat') assert.equal(await choose(false), 'saved');
    if (scenario === 'same-external-choice') await ReaderThemeHost.selectApp('night');
    if (scenario === 'new-host') {
      const nextOwner = new FakeMangaRuntimeOwner('another', store);
      await ReaderThemeHost.install(nextOwner as never, 'day');
    }
    release.resolve();
    assert.equal(await pending, 'failed');
    assert.equal(failures, current ? 1 : 0);
    assert.equal(writes, scenario === 'repeat' ? 2 : scenario === 'exit-before-settings' ? 0 : 1);
    assert.equal(background, scenario === 'repeat' ? 'ink' : 'paper');
    const cold = await new ReaderAppearanceStore(port).load();
    assert.equal(cold.appThemeMode, current ? 'night' : 'system');
    assert.equal(cold.activeTheme, current ? 'night' : 'warm');
  });
}

test('Two overlapping failures compensate to the last confirmed theme, not the intermediate choice', async t => {
  ReaderThemeHost.detach();
  t.after(() => ReaderThemeHost.detach());
  const initial = createDefaultReaderAppearanceSnapshot();
  initial.appThemeMode = 'system';
  initial.activeTheme = 'warm';
  let persisted = initial;
  const store = new ReaderAppearanceStore({
    load: async () => persisted,
    save: async next => { persisted = next; },
  });
  await ReaderThemeHost.install(new FakeMangaRuntimeOwner('manga-two-failures', store) as never, 'day');
  const first = await ReaderThemeHost.selectMangaWithRollback('night', () => true);
  const second = await ReaderThemeHost.selectMangaWithRollback('night', () => true);
  assert.equal(await ReaderThemeHost.revertMangaThemeSelection(first), false);
  assert.equal(await ReaderThemeHost.revertMangaThemeSelection(second), true);
  assert.equal(persisted.activeTheme, 'warm');
  assert.equal(persisted.appThemeMode, 'system');
});
