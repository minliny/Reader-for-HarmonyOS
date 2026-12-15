import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderThemeHost } from '../../../app/ReaderThemeHost';
import { ReaderNavigationAppearancePreferences } from '../../../app/ReaderNavigationAppearancePreferences';
import { ReaderControlPlacementPreferences } from '../../../app/ReaderControlPlacementPreferences';
import { ReaderSmartGesturePreferences } from '../../../app/ReaderSmartGesturePreferences';
import { ReaderTtsPrivacyPreferences } from '../../../app/ReaderTtsPrivacyPreferences';
import { ReaderSettingsGateway as ReaderSettingsStore } from '../../reading/application/ReaderSettingsGateway';
import { ReaderTtsPreferencesGateway } from '../../reading/application/ReaderTtsPreferencesGateway';
import { BookshelfViewModeHost } from '../../bookshelf/application/BookshelfFlowGateway';
import { createDefaultReaderSettingsSnapshot } from '../../../common/reading/ReaderSettingsState';
import { createDefaultReaderTtsPreferencesSnapshot } from '../../../common/tts/ReaderTtsPreferencesState';
import {
  runRestoreDefaultsRecoverySingleFlight,
  SettingsGateway,
  SettingsRestoreDefaultsCursor,
  type RestoreDefaultsSteps,
  type SettingsSnapshot,
} from '../application/SettingsGateway';

export function resetBookshelfAppStorageFilters(): void {
  AppStorage.setOrCreate('readerBookshelfSelectedGroup', '');
  AppStorage.setOrCreate('readerBookshelfSourceFilter', 'all');
  AppStorage.setOrCreate('readerBookshelfContentFilter', 'all');
}

export function buildRestoreDefaultsSteps(
  owner: ReaderRuntimeOwner,
  gateway: SettingsGateway,
  current: () => boolean,
  onGeneral?: (snapshot: SettingsSnapshot) => void,
): RestoreDefaultsSteps {
  return {
    general: async (): Promise<void> => {
      const snapshot = await gateway.reset(current);
      onGeneral?.(snapshot);
    },
    readerSettings: async (): Promise<void> => { await new ReaderSettingsStore(owner).update(createDefaultReaderSettingsSnapshot(), true); },
    ttsPreferences: async (): Promise<void> => {
      const ttsGateway = new ReaderTtsPreferencesGateway(owner);
      try {
        await ttsGateway.update(createDefaultReaderTtsPreferencesSnapshot(), true);
      } finally {
        ttsGateway.dispose();
      }
    },
    bookshelfViewMode: async (): Promise<void> => { await BookshelfViewModeHost.instance.resetDefaults(owner); },
    themeAppearance: async (): Promise<void> => { await ReaderThemeHost.resetAppearanceDefaults(); },
    navigationAppearance: async (): Promise<void> => { await ReaderNavigationAppearancePreferences.resetDefaults(current); },
    controlPlacement: async (): Promise<void> => { await ReaderControlPlacementPreferences.resetDefaults(); },
    smartGesture: async (): Promise<void> => { await ReaderSmartGesturePreferences.resetDefaults(current); },
    ttsPrivacy: async (): Promise<void> => { await ReaderTtsPrivacyPreferences.resetDefaults(current); },
  };
}

/** Resumes any interrupted configuration reset at startup or inside the recovery barrier without re-entering prepareUserChange(). */
export async function recoverInterruptedRestoreDefaults(
  owner: ReaderRuntimeOwner,
  current: () => boolean,
): Promise<boolean> {
  const active = (): boolean => ReaderRuntimeOwner.isCurrent(owner) && current();
  if (!active()) return false;
  return runRestoreDefaultsRecoverySingleFlight(owner, async (): Promise<boolean> => {
    if (!active()) return false;
    const context = owner.getUIAbilityContext();
    const cursor = new SettingsRestoreDefaultsCursor(context);
    const pending = await cursor.read();
    if (pending === undefined || !active()) return false;
    const gateway = new SettingsGateway(context, owner);
    try {
      const outcome = await cursor.runSteps(
        buildRestoreDefaultsSteps(owner, gateway, active),
        active,
        resetBookshelfAppStorageFilters,
      );
      if (outcome.error !== undefined) {
        throw new Error(`恢复默认未完成（${outcome.failedStep ?? 'unknown'}）：${outcome.error.message}`);
      }
      return true;
    } finally {
      gateway.dispose();
    }
  });
}
