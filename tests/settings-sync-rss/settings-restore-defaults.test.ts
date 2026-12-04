import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';
import { projectOperationFacts } from '../../entry/src/main/ets/app/ReaderOperationFacts.ts';
import { projectPersistedReceipt } from '../../entry/src/main/ets/app/ReaderPersistedReceiptProjection.ts';
import { createDefaultReaderSettingsSnapshot } from '../../entry/src/main/ets/common/reading/ReaderSettingsState.ts';
import { createDefaultReaderTtsPreferencesSnapshot } from '../../entry/src/main/ets/common/tts/ReaderTtsPreferencesState.ts';

const sourceRoot = new URL('../../entry/src/main/ets/', import.meta.url);
const stripped = (relPath: string): string => {
  const raw = readFileSync(new URL(relPath, sourceRoot), 'utf8');
  return stripTypeScriptTypes(
    raw.replace(/^import[^;]*;\s*/gm, ''),
  ).replace(/^export /gm, '');
};

function createHarness() {
  const events: string[] = [];
  const appStorage = new Map<string, unknown>();
  let failOnStep: string | undefined;
  let ownerCurrent = true;
  const ownerObj = {
    getUIAbilityContext: () => ({ filesDir: '/tmp/settings-reset-test' }),
  };

  const maybeFail = (step: string) => {
    if (failOnStep === step) throw new Error(`injected failure at ${step}`);
  };

  const createDefaultSettingsSnapshot = () => ({
    autoCheckUpdate: true,
    tapBottomScrollTop: false,
    reduceMotion: false,
    crashLog: false,
    developerMode: false,
    wideNavigationRail: true,
  });

  class SettingsGateway {
    current() { return createDefaultSettingsSnapshot(); }
    writeFacts() { return { acceptedRevision: 1, savedRevision: 1, pendingReconciliation: false, busy: false, action: 'reset' }; }
    async load() { events.push('SettingsGateway.load'); return createDefaultSettingsSnapshot(); }
    async update(_snap: unknown, forceReset: boolean) {
      maybeFail('SettingsGateway.update');
      events.push(`SettingsGateway.update:${String(forceReset)}`);
      return createDefaultSettingsSnapshot();
    }
  }

  class ReaderRuntimeOwner {
    static current() { return ownerObj; }
    static isCurrent(candidate: unknown) { return ownerCurrent && candidate === ownerObj; }
  }

  class ReaderThemeHost {
    static async prepareUserChange() { maybeFail('ReaderThemeHost.prepareUserChange'); events.push('ReaderThemeHost.prepareUserChange'); }
    static async resetAppearanceDefaults() { maybeFail('ReaderThemeHost.resetAppearanceDefaults'); events.push('ReaderThemeHost.resetAppearanceDefaults'); }
  }

  class ReaderNavigationAppearancePreferences {
    static async resetDefaults() { maybeFail('ReaderNavigationAppearancePreferences'); events.push('ReaderNavigationAppearancePreferences.resetDefaults'); }
  }

  class ReaderControlPlacementPreferences {
    static async resetDefaults() { maybeFail('ReaderControlPlacementPreferences'); events.push('ReaderControlPlacementPreferences.resetDefaults'); }
  }

  class ReaderSmartGesturePreferences {
    static async resetDefaults() { maybeFail('ReaderSmartGesturePreferences'); events.push('ReaderSmartGesturePreferences.resetDefaults'); }
  }

  class ReaderTtsPrivacyPreferences {
    static async resetDefaults() { maybeFail('ReaderTtsPrivacyPreferences'); events.push('ReaderTtsPrivacyPreferences.resetDefaults'); }
  }

  class ReaderSettingsGateway {
    async update() { maybeFail('ReaderSettingsGateway'); events.push('ReaderSettingsGateway.update'); }
  }

  class ReaderTtsPreferencesGateway {
    async update() { maybeFail('ReaderTtsPreferencesGateway'); events.push('ReaderTtsPreferencesGateway.update'); }
  }

  class BookshelfViewModeHost {
    static instance = new BookshelfViewModeHost();
    async resetDefaults() { maybeFail('BookshelfViewModeHost'); events.push('BookshelfViewModeHost.resetDefaults'); }
  }

  const hilog = { info() {}, warn() {}, error() {}, debug() {} };
  const AppStorage = {
    setOrCreate(key: string, value: unknown) {
      appStorage.set(key, value);
      events.push(`AppStorage.setOrCreate:${key}=${String(value)}`);
    },
  };

  const { SettingsOrchestrator } = new Function(
    'SettingsGateway',
    'createDefaultSettingsSnapshot',
    'hilog',
    'ReaderRuntimeOwner',
    'ReaderThemeHost',
    'ReaderNavigationAppearancePreferences',
    'ReaderControlPlacementPreferences',
    'ReaderSmartGesturePreferences',
    'ReaderTtsPrivacyPreferences',
    'ReaderSettingsGateway',
    'createDefaultReaderSettingsSnapshot',
    'ReaderTtsPreferencesGateway',
    'createDefaultReaderTtsPreferencesSnapshot',
    'BookshelfViewModeHost',
    'ReaderWriteEvidence',
    'projectOperationFacts',
    'projectPersistedReceipt',
    'AppStorage',
    stripped('features/settings/application/SettingsOrchestrator.ets') + '; return { SettingsOrchestrator };',
  )(
    SettingsGateway,
    createDefaultSettingsSnapshot,
    hilog,
    ReaderRuntimeOwner,
    ReaderThemeHost,
    ReaderNavigationAppearancePreferences,
    ReaderControlPlacementPreferences,
    ReaderSmartGesturePreferences,
    ReaderTtsPrivacyPreferences,
    ReaderSettingsGateway,
    createDefaultReaderSettingsSnapshot,
    ReaderTtsPreferencesGateway,
    createDefaultReaderTtsPreferencesSnapshot,
    BookshelfViewModeHost,
    ReaderWriteEvidence,
    projectOperationFacts,
    projectPersistedReceipt,
    AppStorage,
  ) as {
    SettingsOrchestrator: new (
      emit: (snapshot: Record<string, unknown>) => void,
      read: () => Record<string, unknown>,
      isCurrent: () => boolean,
      context: unknown,
      emitOperation?: (proj: Record<string, unknown>) => void,
      owner?: unknown,
    ) => {
      restoreDefaults(): Promise<{ confirmation: string } | undefined>;
    };
  };

  return {
    SettingsOrchestrator,
    events,
    appStorage,
    ownerObj,
    setFailOnStep: (step: string | undefined) => { failOnStep = step; },
    setOwnerCurrent: (current: boolean) => { ownerCurrent = current; },
  };
}

test('SettingsOrchestrator.restoreDefaults resets all domains directly without a separate reset preferences store', async () => {
  const h = createHarness();
  const operations: Array<Record<string, unknown>> = [];
  const orchestrator = new h.SettingsOrchestrator(
    () => {},
    () => ({ autoCheckUpdate: false, tapBottomScrollTop: true, reduceMotion: true, crashLog: true, developerMode: true, wideNavigationRail: false }),
    () => true,
    { filesDir: '/tmp/settings-reset-test' },
    (proj) => { operations.push(proj); },
    h.ownerObj,
  );

  const summary = await orchestrator.restoreDefaults();
  assert.equal(summary?.confirmation, 'confirmed');
  assert.deepEqual(h.events, [
    'ReaderThemeHost.prepareUserChange',
    'SettingsGateway.update:true',
    'ReaderSettingsGateway.update',
    'ReaderTtsPreferencesGateway.update',
    'BookshelfViewModeHost.resetDefaults',
    'ReaderThemeHost.resetAppearanceDefaults',
    'ReaderNavigationAppearancePreferences.resetDefaults',
    'ReaderControlPlacementPreferences.resetDefaults',
    'ReaderSmartGesturePreferences.resetDefaults',
    'ReaderTtsPrivacyPreferences.resetDefaults',
    'AppStorage.setOrCreate:readerBookshelfSelectedGroup=',
    'AppStorage.setOrCreate:readerBookshelfSourceFilter=all',
    'AppStorage.setOrCreate:readerBookshelfContentFilter=all',
    'SettingsGateway.load',
  ]);
  assert.equal(h.appStorage.get('readerBookshelfSourceFilter'), 'all');
  assert.ok(operations.length > 0);
});

test('SettingsOrchestrator.restoreDefaults clears resetting lock on mid-reset failure so retry succeeds', async () => {
  const h = createHarness();
  h.setFailOnStep('BookshelfViewModeHost');

  let latestProjection: Record<string, unknown> | undefined;
  const orchestrator = new h.SettingsOrchestrator(
    () => {},
    () => ({ autoCheckUpdate: true, tapBottomScrollTop: false, reduceMotion: false, crashLog: false, developerMode: false, wideNavigationRail: true }),
    () => true,
    { filesDir: '/tmp/settings-reset-test' },
    (proj) => { latestProjection = proj; },
    h.ownerObj,
  );

  const failedSummary = await orchestrator.restoreDefaults();
  assert.equal(failedSummary?.confirmation, 'unknown');
  const receiptFacts = (latestProjection?.['receipt'] as Record<string, unknown>)?.['facts'] as Record<string, unknown>;
  assert.equal(receiptFacts?.['canRetry'], true);

  h.setFailOnStep(undefined);
  h.events.length = 0;
  const retriedSummary = await orchestrator.restoreDefaults();
  assert.equal(retriedSummary?.confirmation, 'confirmed');
  assert.ok(h.events.includes('ReaderTtsPrivacyPreferences.resetDefaults'));
});
