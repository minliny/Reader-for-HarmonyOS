import { ReaderRuntimeOwner } from './ReaderRuntimeOwner';
import { ReaderWindowCoordinator, ReaderWindowChromeStyle } from './ReaderWindowCoordinator';
import {
  ReaderAppearanceStore, ReaderAppearanceCommit, ReaderAppearanceSaveUnconfirmedError,
  type ReaderAppearanceRevisionListener,
} from '../features/reading/application/ReaderAppearanceStore';
import {
  appearanceThemeSelection, applyAppearanceThemeSelection, changeAppearanceThemeSelection,
  createDefaultReaderAppearanceSnapshot,
  type ReaderAppearanceSnapshot,
} from '../features/reading/application/ReaderAppearanceState';
import {
  effectiveAppScheme, encodeReaderThemeSelection, restoreReaderThemeSelection,
  type ReaderThemeIntent, type ReaderThemeSelection, type ReaderThemeSelectionBackup,
} from './ReaderThemeSelection';
import { readerAppColor, readerThemeDefinition, type ReaderThemeId, type ReaderThemeScheme, type ReaderAppThemeMode } from '../ui/foundation/ReaderThemeRegistry';

interface MangaThemeBaseline {
  confirmed: ReaderThemeSelection;
}

export interface ReaderMangaThemeRollback {
  readonly baseline: MangaThemeBaseline;
  readonly selection: ReaderThemeSelection;
  appliedRevision?: number;
}

class ReaderThemeHostState {
  store: ReaderAppearanceStore | undefined = undefined;
  // A no-op selection reuses its appearance revision but still supersedes older compensation.
  mangaSelection: ReaderMangaThemeRollback | undefined = undefined;
  systemScheme: ReaderThemeScheme = 'day';
  appliedColorMode: ReaderAppThemeMode = 'system';
  generation: number = 0;
  recoveryBarrier: (() => Promise<void>) | undefined = undefined;
  unsubscribe: (() => void) | undefined = undefined;
  colorModeSync: ((mode: ReaderAppThemeMode, scheme: ReaderThemeScheme) => boolean) | undefined = undefined;
}

/** One platform publisher. Rendering consumers never write a second theme preference. */
export class ReaderThemeHost {
  private static readonly state: ReaderThemeHostState = new ReaderThemeHostState();

  static async install(
    owner: ReaderRuntimeOwner,
    scheme: ReaderThemeScheme,
    onColorModeSync?: (mode: ReaderAppThemeMode, scheme: ReaderThemeScheme) => boolean,
  ): Promise<void> {
    ReaderThemeHost.detach();
    const generation = ReaderThemeHost.state.generation;
    ReaderThemeHost.state.systemScheme = scheme;
    ReaderThemeHost.state.colorModeSync = onColorModeSync;
    AppStorage.setOrCreate('readerSystemScheme', scheme);
    await owner.waitForPredecessorClose();
    if (generation !== ReaderThemeHost.state.generation || !ReaderRuntimeOwner.isCurrent(owner)) return;
    const store = owner.getAppearanceStore();
    ReaderThemeHost.state.store = store;
    const snapshot = await store.load();
    if (generation !== ReaderThemeHost.state.generation) return;
    // Keep a chosen same-scheme reading theme across restart. A changed system
    // scheme must reconcile both scopes before the first page is mounted.
    let reconciled: ReaderAppearanceCommit | undefined;
    if (snapshot.appThemeMode === 'system' && readerThemeDefinition(snapshot.activeTheme).scheme !== ReaderThemeHost.state.systemScheme) {
      reconciled = await store.change((current: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
        changeAppearanceThemeSelection(current, 'system', '', ReaderThemeHost.state.systemScheme),
        (): boolean => generation === ReaderThemeHost.state.generation && store === ReaderThemeHost.state.store && ReaderRuntimeOwner.isCurrent(owner));
    }
    if (generation !== ReaderThemeHost.state.generation) return;
    ReaderThemeHost.state.unsubscribe = store.subscribe((current: ReaderAppearanceSnapshot, revision: number): void => {
      if (generation === ReaderThemeHost.state.generation) ReaderThemeHost.publish(current, revision);
    });
    await reconciled?.saved;
  }

  static detach(): void {
    ReaderThemeHost.state.generation += 1;
    ReaderThemeHost.state.unsubscribe?.();
    ReaderThemeHost.state.unsubscribe = undefined;
    ReaderThemeHost.state.store = undefined;
    ReaderThemeHost.state.mangaSelection = undefined;
    ReaderThemeHost.state.recoveryBarrier = undefined;
    ReaderThemeHost.state.colorModeSync = undefined;
    ReaderThemeHost.state.appliedColorMode = 'system';
  }

  static appliedColorMode(): ReaderAppThemeMode {
    return ReaderThemeHost.state.appliedColorMode;
  }

  static setAppliedColorMode(mode: ReaderAppThemeMode): void {
    ReaderThemeHost.state.appliedColorMode = mode;
  }

  static setRecoveryBarrier(barrier: () => Promise<void>): void {
    ReaderThemeHost.state.recoveryBarrier = barrier;
  }

  /** Runtime observation only; never part of a theme-selection backup. */
  static observedSystemScheme(): ReaderThemeScheme { return ReaderThemeHost.state.systemScheme; }

  /** Finish an already-approved restore before accepting a newer user choice.
   * Sync restore itself does not enter this barrier, so it cannot await itself. */
  static async prepareUserChange(): Promise<void> {
    const generation = ReaderThemeHost.state.generation;
    await ReaderThemeHost.state.recoveryBarrier?.();
    if (generation !== ReaderThemeHost.state.generation) throw new Error('THEME_OWNER_CHANGED');
  }

  static async systemChanged(scheme: ReaderThemeScheme): Promise<void> {
    if (scheme === ReaderThemeHost.state.systemScheme) return;
    const generation = ReaderThemeHost.state.generation;
    ReaderThemeHost.state.systemScheme = scheme;
    const store = ReaderThemeHost.state.store;
    if (store === undefined || store.current().appThemeMode === 'system') {
      AppStorage.setOrCreate('readerSystemScheme', scheme);
    }
    await ReaderThemeHost.prepareUserChange();
    if (generation !== ReaderThemeHost.state.generation) throw new Error('THEME_OWNER_CHANGED');
    if (store === undefined) return;
    const commit = await store.change((current: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
      changeAppearanceThemeSelection(current, 'system', '', scheme),
      (): boolean => generation === ReaderThemeHost.state.generation && store === ReaderThemeHost.state.store && scheme === ReaderThemeHost.state.systemScheme);
    await commit?.saved;
  }

  static async selectApp(mode: ReaderAppThemeMode, isInputCurrent: () => boolean = (): boolean => true): Promise<void> {
    const commit = await ReaderThemeHost.commitSelection('app', mode, isInputCurrent);
    await commit.saved.catch((error: Error): void => { throw new ReaderAppearanceSaveUnconfirmedError(error); });
  }

  static async selectManga(scheme: ReaderThemeScheme, isInputCurrent: () => boolean): Promise<void> {
    ReaderThemeHost.confirmMangaThemeSelection(await ReaderThemeHost.selectMangaWithRollback(scheme, isInputCurrent));
  }

  static async selectMangaWithRollback(
    scheme: ReaderThemeScheme,
    isInputCurrent: () => boolean,
  ): Promise<ReaderMangaThemeRollback> {
    const generation = ReaderThemeHost.state.generation;
    if (!isInputCurrent()) throw new Error('THEME_OWNER_CHANGED');
    await ReaderThemeHost.prepareUserChange();
    if (generation !== ReaderThemeHost.state.generation || !isInputCurrent()) throw new Error('THEME_OWNER_CHANGED');
    const store = ReaderThemeHost.state.store;
    if (store === undefined) throw new Error('THEME_NOT_READY');
    let ticket: ReaderMangaThemeRollback | undefined = undefined;
    const commit = await store.change((current: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot => {
      const next = changeAppearanceThemeSelection(current, 'manga', scheme, ReaderThemeHost.state.systemScheme);
      // Settings writes already serialize. Overlapping choices share only the last
      // confirmed selection, never another pending choice as their rollback target.
      const active = ReaderThemeHost.state.mangaSelection;
      const baseline: MangaThemeBaseline = active !== undefined &&
        (active.appliedRevision === undefined || active.appliedRevision === store.currentRevision())
        ? active.baseline : { confirmed: appearanceThemeSelection(current) };
      ticket = { baseline, selection: appearanceThemeSelection(next) };
      ReaderThemeHost.state.mangaSelection = ticket;
      return next;
    }, (): boolean => generation === ReaderThemeHost.state.generation &&
      store === ReaderThemeHost.state.store && isInputCurrent());
    if (commit === undefined || ticket === undefined) throw new Error('THEME_OWNER_CHANGED');
    const rollback = ticket as ReaderMangaThemeRollback;
    rollback.appliedRevision = commit.revision;
    await commit.saved.catch((error: Error): void => {
      if (ReaderThemeHost.state.mangaSelection === rollback) ReaderThemeHost.state.mangaSelection = undefined;
      throw new ReaderAppearanceSaveUnconfirmedError(error);
    });
    return rollback;
  }

  static confirmMangaThemeSelection(rollback: ReaderMangaThemeRollback): void {
    rollback.baseline.confirmed = rollback.selection;
    if (ReaderThemeHost.state.mangaSelection === rollback) ReaderThemeHost.state.mangaSelection = undefined;
  }

  static async revertMangaThemeSelection(rollback: ReaderMangaThemeRollback): Promise<boolean> {
    const store = ReaderThemeHost.state.store;
    if (store === undefined) return false;
    const ownsSelection = (): boolean => store === ReaderThemeHost.state.store &&
      ReaderThemeHost.state.mangaSelection === rollback &&
      store.currentRevision() === rollback.appliedRevision;
    if (!ownsSelection()) return false;
    const commit = await store.change((current: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot => {
      ReaderThemeHost.state.mangaSelection = undefined;
      return applyAppearanceThemeSelection(current, rollback.baseline.confirmed);
    }, ownsSelection);
    if (commit === undefined) return false;
    await commit.saved;
    return true;
  }

  static selectReader(theme: ReaderThemeId, isInputCurrent: () => boolean,
    onAccepted?: ReaderAppearanceRevisionListener): Promise<ReaderAppearanceCommit> {
    return ReaderThemeHost.commitSelection('reader', theme, isInputCurrent, onAccepted);
  }

  static selectReaderDefault(theme: ReaderThemeId, isInputCurrent: () => boolean,
    onAccepted?: ReaderAppearanceRevisionListener): Promise<ReaderAppearanceCommit> {
    return ReaderThemeHost.commitSelection('default', theme, isInputCurrent, onAccepted);
  }

  private static async commitSelection(intent: ReaderThemeIntent, value: string,
    isInputCurrent: () => boolean, onAccepted?: ReaderAppearanceRevisionListener): Promise<ReaderAppearanceCommit> {
    const generation = ReaderThemeHost.state.generation;
    if (!isInputCurrent()) throw new Error('THEME_OWNER_CHANGED');
    await ReaderThemeHost.prepareUserChange();
    if (generation !== ReaderThemeHost.state.generation || !isInputCurrent()) throw new Error('THEME_OWNER_CHANGED');
    const store = ReaderThemeHost.state.store;
    if (store === undefined) throw new Error('THEME_NOT_READY');
    const commit = await store.change((current: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot => {
      if (intent === 'default' && current.activeTheme !== value) return current;
      ReaderThemeHost.state.mangaSelection = undefined;
      return changeAppearanceThemeSelection(current, intent, value, ReaderThemeHost.state.systemScheme);
    },
      (): boolean => generation === ReaderThemeHost.state.generation && store === ReaderThemeHost.state.store && isInputCurrent(),
      onAccepted);
    if (commit === undefined) throw new Error('THEME_OWNER_CHANGED');
    return commit;
  }

  static async durableBackup(): Promise<ReaderThemeSelectionBackup> {
    const store = ReaderThemeHost.state.store;
    if (store === undefined) throw new Error('THEME_NOT_READY');
    await store.flush();
    if (store !== ReaderThemeHost.state.store) throw new Error('THEME_OWNER_CHANGED');
    return encodeReaderThemeSelection(appearanceThemeSelection(store.current()));
  }

  static backup(): ReaderThemeSelectionBackup {
    if (ReaderThemeHost.state.store === undefined) throw new Error('THEME_NOT_READY');
    return encodeReaderThemeSelection(appearanceThemeSelection(ReaderThemeHost.state.store.current()));
  }

  /** Configuration-reset coordinator already owns the recovery barrier. */
  static async resetAppearanceDefaults(): Promise<void> {
    const store = ReaderThemeHost.state.store;
    if (store === undefined) throw new Error('THEME_NOT_READY');
    const generation = ReaderThemeHost.state.generation;
    const commit = await store.change((): ReaderAppearanceSnapshot => {
      ReaderThemeHost.state.mangaSelection = undefined;
      return changeAppearanceThemeSelection(createDefaultReaderAppearanceSnapshot(), 'system', '', ReaderThemeHost.state.systemScheme);
    },
      (): boolean => generation === ReaderThemeHost.state.generation && store === ReaderThemeHost.state.store);
    if (commit === undefined) throw new Error('THEME_OWNER_CHANGED');
    await commit.saved;
  }

  /** Caller must have resolved any sync conflict with the user's explicit choice. */
  static async restore(backup: ReaderThemeSelectionBackup): Promise<string> {
    const generation = ReaderThemeHost.state.generation;
    const store = ReaderThemeHost.state.store;
    if (store === undefined) throw new Error('THEME_NOT_READY');
    const restored = restoreReaderThemeSelection(backup, ReaderThemeHost.state.systemScheme);
    const commit = await store.change((current: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot => {
      ReaderThemeHost.state.mangaSelection = undefined;
      return applyAppearanceThemeSelection(current, restored.selection);
    },
      (): boolean => generation === ReaderThemeHost.state.generation && store === ReaderThemeHost.state.store);
    if (commit === undefined) throw new Error('THEME_OWNER_CHANGED');
    await commit.saved;
    return restored.fallbackReason;
  }

  private static publish(snapshot: ReaderAppearanceSnapshot, revision: number): void {
    const scheme = effectiveAppScheme(appearanceThemeSelection(snapshot), ReaderThemeHost.state.systemScheme);
    const synced = ReaderThemeHost.state.colorModeSync?.(snapshot.appThemeMode, scheme) === true;
    AppStorage.setOrCreate('readerSystemScheme', synced ? scheme : ReaderThemeHost.state.systemScheme);
    AppStorage.setOrCreate('readerAppThemeMode', snapshot.appThemeMode);
    AppStorage.setOrCreate('readerAppScheme', scheme);
    AppStorage.setOrCreate('readerAppearanceRevision', revision);
    ReaderWindowCoordinator.updateAppChromeStyle(new ReaderWindowChromeStyle(
      readerAppColor('app.window.background', scheme), scheme === 'night' ? 'light' : 'dark',
      readerAppColor('app.window.foreground', scheme), '', true));
  }
}

export interface ReaderStartupThemeRecoveryBarrierOptions {
  awaitReady: () => Promise<void>;
  isCurrent: () => boolean;
  recoverSync?: () => Promise<boolean>;
  recoverRestoreDefaults?: () => Promise<boolean>;
}

/** Coalesces startup recovery attempts in flight while allowing clean single-flight retries after transient failure. */
export function createSingleFlightRecoveryGate(run: () => Promise<void>): () => Promise<void> {
  let completed = false;
  let inFlight: Promise<void> | undefined = undefined;
  return (): Promise<void> => {
    if (completed) return Promise.resolve();
    if (inFlight !== undefined) return inFlight;
    const attempt = run().then(
      (): void => {
        completed = true;
      },
    ).finally((): void => {
      if (inFlight === attempt) {
        inFlight = undefined;
      }
    });
    inFlight = attempt;
    return attempt;
  };
}

/** Coordinates startup readiness, interrupted sync restore, and configuration reset recovery behind one non-reentrant barrier. */
export function installReaderStartupThemeRecoveryBarrier(
  options: ReaderStartupThemeRecoveryBarrierOptions,
): void {
  ReaderThemeHost.setRecoveryBarrier(async (): Promise<void> => {
    await options.awaitReady();
    if (!options.isCurrent()) throw new Error('CONFIGURATION_OWNER_CHANGED');
    if (options.recoverSync !== undefined) {
      await options.recoverSync();
      if (!options.isCurrent()) throw new Error('CONFIGURATION_OWNER_CHANGED');
    }
    if (options.recoverRestoreDefaults !== undefined) {
      await options.recoverRestoreDefaults();
    }
  });
}
