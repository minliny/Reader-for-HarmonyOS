import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ReaderSettingsSnapshot } from '../../entry/src/main/ets/common/reading/ReaderSettingsState.ts';
import {
  MangaReadingPreferencesCoordinator,
  coordinateMangaBackgroundSelection,
  mangaPreferencesFromSettings,
  readConfirmedGatewaySettings,
} from '../../entry/src/main/ets/features/manga/presentation/MangaPreferencesSyncPolicy.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ARKTS_UTIL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';

test('MangaReadingPreferencesCoordinator synchronizes confirmed gateway updates, resists failed optimistic accepted overwrite on syncWindow/open, and guards against superseded writes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'reader-manga-prefs-'));
  const prevAppStorage = (globalThis as Record<string, unknown>).AppStorage;
  Object.assign(globalThis, {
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
      '/ReaderRuntimeOwner': `export class ReaderRuntimeOwner {
        static isCurrent() { return true; }
        getUIAbilityContext() { return { filesDir: ${JSON.stringify(dir)} }; }
      }`,
      '/ReaderWindowCoordinator': 'export class ReaderWindowChromeStyle { constructor(..._args) {} } export class ReaderWindowCoordinator { static updateAppChromeStyle() {} }',
      '/ReaderAppearanceStore': 'export class ReaderAppearanceCommit {} export class ReaderAppearanceSaveUnconfirmedError extends Error {} export class ReaderAppearanceStore {}',
      '/ReaderLibraryActivationRegistry': 'export function registerRuntimeCloseReset() {}',
    },
  });

  try {
    const { ReaderSettingsGateway } = await import('../../entry/src/main/ets/features/reading/application/ReaderSettingsGateway.ts');
    const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');

    const runtime = new ReaderRuntimeOwner();
    const gateway = new ReaderSettingsGateway(runtime);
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
    assert.equal(readConfirmedGatewaySettings(gateway.writeFacts(), gateway.current()), undefined);
    const rolledBackFirst = firstTicket.failWrite(t0, readConfirmedGatewaySettings(gateway.writeFacts(), gateway.current()));
    assert.deepEqual(rolledBackFirst, mangaPreferencesFromSettings(undefined));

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
    const externalGateway = new ReaderSettingsGateway(runtime);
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

    // Real rejected flush in ReaderSettingsGateway mutates gateway.current() (accepted) BEFORE flush throws,
    // while gateway.writeFacts().saved retains the durable pre-write snapshot; failWrite + subsequent syncWindow/open
    // calling readConfirmedGatewaySettings must keep horizontal=true (NOT re-apply failed gateway.current().mangaDirection='vertical'!).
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

    assert.equal(gateway.current()?.mangaDirection, 'vertical');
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
  } finally {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    if (prevAppStorage === undefined) delete (globalThis as Record<string, unknown>).AppStorage;
    else Object.assign(globalThis, { AppStorage: prevAppStorage });
    hooks.deregister();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('coordinateMangaBackgroundSelection reverts theme when background preference persistence rejects and blocks drift', async () => {
  const events: string[] = [];
  const failures: string[] = [];

  // 1. Theme write fails before background preference write -> persistBackground not called, failure surfaced.
  const themeFail = await coordinateMangaBackgroundSelection({
    previousScheme: 'day',
    targetScheme: 'night',
    background: 'ink',
    isCurrent: () => true,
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
    isCurrent: () => true,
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
    isCurrent: () => true,
    selectTheme: async scheme => { events.push(`theme:${scheme}`); },
    persistBackground: async bg => { events.push(`bg:${bg}`); },
    onFailure: msg => failures.push(msg),
  });
  assert.equal(ok, 'saved');
  assert.deepEqual(events, ['theme:night', 'bg:ink']);
  assert.deepEqual(failures, []);
});
