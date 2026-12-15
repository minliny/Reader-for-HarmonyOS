import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ReaderSettingsSnapshot } from '../../entry/src/main/ets/common/reading/ReaderSettingsState.ts';
import {
  MangaReadingPreferencesCoordinator,
  mangaPreferencesFromSettings,
} from '../../entry/src/main/ets/features/manga/presentation/MangaPreferencesSyncPolicy.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ARKTS_UTIL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';

test('MangaReadingPreferencesCoordinator synchronizes external gateway updates, rolls back failed writes to durable saved snapshot, and guards against superseded writes', async () => {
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

    // Seed confirmed manga preferences on gateway.
    await gateway.updateMangaPreferences({
      mangaDirection: 'horizontal',
      mangaFit: 'width',
      mangaPageNumbers: false,
    });
    const coordinator = new MangaReadingPreferencesCoordinator();
    const synced = coordinator.syncFromGateway(gateway.current());
    assert.deepEqual(synced, {
      horizontal: true,
      fitMode: 'width',
      fit: false,
      showPageNumbers: false,
    });

    // External update on another gateway sharing the same preferences lane syncs cleanly when no local write is in flight.
    const externalGateway = new ReaderSettingsGateway(runtime);
    await externalGateway.updateMangaPreferences({ mangaFit: 'contain', mangaPageNumbers: true });
    assert.deepEqual(coordinator.syncFromGateway(gateway.current()), {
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
    // while gateway.writeFacts().saved retains the durable pre-write snapshot; failWrite rolls back cleanly!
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

    const rollbackA = coordinator.failWrite(ticketA, gateway.writeFacts().saved);
    assert.deepEqual(rollbackA, {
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

    assert.deepEqual(mangaPreferencesFromSettings(undefined), {
      horizontal: false,
      fitMode: 'source',
      fit: false,
      showPageNumbers: true,
    });
  } finally {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    if (prevAppStorage === undefined) delete (globalThis as Record<string, unknown>).AppStorage;
    else Object.assign(globalThis, { AppStorage: prevAppStorage });
    hooks.deregister();
    rmSync(dir, { recursive: true, force: true });
  }
});
