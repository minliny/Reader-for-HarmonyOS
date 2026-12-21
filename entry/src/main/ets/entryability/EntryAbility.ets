import { backgroundTaskManager } from '@kit.BackgroundTasksKit';
import type { ReaderAutoBackupRun, ReaderAutoBackupResult,
  ReaderAutoBackupTrigger } from '../common/ReaderAutoBackupLifecycle';
import { configureReaderFontsRoot, prepareReaderShelfFonts, prepareReaderFontFamily } from '../ui/foundation/ReaderFonts';
import { BookCoverFailureCache } from '../app/library/BookCoverFailureCache';
import { readerAppearanceSnapshotFontFamily } from '../features/reading/ui/ReaderAppearanceRenderStyle';
import { setReaderAppearanceFont, type ReaderAppearanceSnapshot } from '../features/reading/application/ReaderAppearanceState';
import { ReaderCustomFontHost } from '../app/ReaderCustomFontHost';
import { ReaderSettingsGateway } from '../features/reading/application/ReaderSettingsGateway';
import { recoverInterruptedRestoreDefaults } from '../features/settings/presentation/SettingsRestoreDefaultsCoordinator';
import { SyncGateway } from '../features/sync/application/SyncGateway';
import { createSingleFlightRecoveryGate, installReaderStartupThemeRecoveryBarrier, ReaderThemeHost } from '../app/ReaderThemeHost';
import type { ReaderAppThemeMode, ReaderThemeScheme } from '../ui/foundation/ReaderThemeRegistry';
import { ReaderNavigationAppearancePreferences } from '../app/ReaderNavigationAppearancePreferences';
import { ReaderControlPlacementPreferences } from '../app/ReaderControlPlacementPreferences';
import { ReaderSmartGesturePreferences } from '../app/ReaderSmartGesturePreferences';
import { ReaderTtsPrivacyPreferences } from '../app/ReaderTtsPrivacyPreferences';
import { HarmonySmartGestureHost } from '../platform/interaction/HarmonySmartGestureHost';
import { readerSystemMigrationIncludesOriginals } from '../app/ReaderSystemMigrationPreferences';
import { readerSystemMigrationNeedsRecovery, resumeReaderSystemMigration } from '../backup/ReaderSystemMigrationStartup';
import { AbilityConstant, ConfigurationConstant, type Configuration, UIAbility, Want } from '@kit.AbilityKit';
import contextConstant from '@ohos.app.ability.contextConstant';
import fileIo from '@ohos.file.fs';
import type { BusinessError } from '@ohos.base';
import { window } from '@kit.ArkUI';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderRuntimeOwner } from '../app/ReaderRuntimeOwner';
import { errorMessageOf, localReadFailureSummary } from '../common/ErrorMessage';
import { ReaderStartupContentOwner } from '../app/ReaderStartupContentOwner';
import { shouldRethrowStartupFailure } from '../app/ReaderStartupStorageFailure';
import { installMangaAtomicPayloadReader } from '../platform/reading-resources/MangaAtomicPayloadReader';
import { ReaderSystemFileOpenHost } from '../app/composition/system-open/ReaderSystemFileOpenHost';
import { ReaderAppShortcutHost } from '../app/composition/ReaderAppShortcutHost';
import { ReaderContinuationState } from '../app/ReaderContinuationState';
import { ReaderKnockShareHost } from '../platform/share/ReaderKnockShareHost';
import { ReaderWindowCoordinator } from '../app/ReaderWindowCoordinator';
import { ReaderDocumentPickerActivity } from '../platform/ReaderDocumentPickerActivity';
import { readerControlVerificationColdStartPage, readerDisableOptionalEntryMemory, readerRebuildableCacheClearEnabled, readerMangaOfflineProbeScope, readerMangaReadingProbeScope, readerMangaProbeSelectionMode, readerStartupStorageFailurePreview } from '../app/ReaderControlVerificationLaunch';
import { ReaderMangaPlatformDiagnostic } from '../app/ReaderMangaPlatformDiagnostic';
import { ReaderStartupTrace, type ReaderStartupSample } from '../common/ReaderStartupTrace';
import { readerMotionNowMs } from '../ui/foundation/ReaderMotionClock';
import { DEBUG, BUILD_MODE_NAME } from '../common/BuildProfileFacade';
import { BookshelfViewModePreferences } from '../app/BookshelfViewModePreferences';
import type { BookshelfViewMode } from '../common/BookshelfViewMode';
import { WebDavConfiguration } from '../features/sync/application/WebDavConfiguration';
import { ReaderUIVerificationProbe } from '../app/diagnostics/ReaderUIVerificationProbe';
import { bindReaderNamedPublicStorage, buildReaderPublicFixtureDirectory, isReaderNamedPublicFixture,
  isReaderVmJourneyFixtureId, READER_PUBLIC_FIXTURE_PARAMETER, readerHostCacheDirectory, readerHostFilesDirectory,
  selectReaderPublicFixture, type ReaderPublicFixtureId, type ReaderPublicFixtureScope }
  from '../common/diagnostics/ReaderPublicFixtureScope';
import { prepareReaderPublicLongBook, prepareReaderPublicScrolledBooks } from '../app/diagnostics/ReaderPublicLongBook';
import { prepareReaderPublicSingleSource } from '../app/diagnostics/ReaderPublicSingleSource';
import { prepareReaderPublicSourceRecipe } from '../app/diagnostics/ReaderPublicSourceRecipe';
import { prepareReaderVmJourneyFixture } from '../app/diagnostics/ReaderVmJourneyFixture';
import { enableReaderVmJourneyDocuments, readerVmJourneyDocumentsEnabled, readerVmJourneyInvalidBookUri }
  from '../common/diagnostics/ReaderVmJourneyDocuments';
import { readerPublicSearchHttpFixtureMode } from '../app/diagnostics/ReaderPublicSearchHttpFixture';
import { CookieSessionStore } from '../platform/network/CookieSessionStore';
import { ArkWebExecutor } from '../platform/network/ArkWebExecutor';
const DOMAIN = 0x5244;

export default class EntryAbility extends UIAbility {
  private static dataMode: 'normal' | ReaderPublicFixtureId | undefined = undefined;
  private publicFixture: ReaderPublicFixtureScope | undefined = undefined;
  private fixtureAdmissionRejected: boolean = false;
  private windowStageGeneration: number = 0;
  private activeWindowStage: window.WindowStage | undefined = undefined;
  private activeWindowId: number | undefined = undefined;
  private startupContent: ReaderStartupContentOwner | undefined = undefined;
  private coldStartPage: string = 'pages/Index';
  private runtimeOwner: ReaderRuntimeOwner | undefined = undefined;
  private systemFileOpenHost: ReaderSystemFileOpenHost | undefined = undefined;
  private themeReady: Promise<void> = Promise.resolve();
  private readonly foregroundLease: object = new Object();
  private recoveryReady: Promise<void> = Promise.resolve();
  private retryCoreRecovery: (() => Promise<void>) | undefined = undefined;
  private bookshelfModeReady: Promise<void> = Promise.resolve();
  private shelfFontsReady: Promise<void> = Promise.resolve();
  private shelfFontsFailed: boolean = false;
  private mangaPlatformDiagnostic: ReaderMangaPlatformDiagnostic | undefined = undefined;
  private preparedReadingFontOwner: ReaderRuntimeOwner | undefined = undefined;
  private preparedReadingFontSnapshot: ReaderAppearanceSnapshot | undefined = undefined;
  private consumedColorModeEchoEpoch: number = 0;

  onCreate(want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    try {
      this.admitPublicFixture(want.parameters);
      if (DEBUG && BUILD_MODE_NAME === 'debug' && isReaderVmJourneyFixtureId(this.publicFixture?.id) &&
        want.parameters?.readerPublicFixtureRecovery === true) enableReaderVmJourneyDocuments(this.context.cacheDir);
    } catch (_) {
      this.fixtureAdmissionRejected = true;
      hilog.error(DOMAIN, 'Reader', 'Public UI fixture directory could not be isolated');
      void this.context.terminateSelf().catch((): void => {});
      return;
    }
    // Fixture starts always take the ordinary Index route and cannot arm
    // independent privileged startup diagnostics or accept an external file.
    const parameters = this.publicFixture === undefined ? want.parameters : undefined;
    ReaderUIVerificationProbe.configure(DEBUG === true && BUILD_MODE_NAME === 'debug');
    if (DEBUG && BUILD_MODE_NAME === 'debug' && (this.publicFixture !== undefined || want.parameters?.readerLayoutInvariants === true)) {
      AppStorage.setOrCreate<boolean>('readerLayoutInvariantAutomation', true);
    }
    installMangaAtomicPayloadReader();
    const trace = ReaderStartupTrace.install(readerMotionNowMs, (sample: ReaderStartupSample): void => {
      hilog.info(DOMAIN, 'Reader', 'READER_STARTUP %{public}s', JSON.stringify(sample));
    }, DEBUG === true && BUILD_MODE_NAME === 'debug', parameters?.readerTtsTrace === true);
    trace.mark('ability.create');
    // Diagnostics require a cold start, debug build, and exact primitive
    // boolean parameters. Warm file Wants use the guarded import/exit queue.
    this.coldStartPage = readerControlVerificationColdStartPage(
      DEBUG,
      BUILD_MODE_NAME,
      parameters?.readerControlMotionVerification,
      parameters?.readerOpenSourcePilot,
      parameters?.readerStartupMainLoadFailure,
    );
    if (this.publicFixture !== undefined) {
      CookieSessionStore.configurePublicFixture(this.publicFixture);
      ArkWebExecutor.instance.disableForPublicFixture();
    }
    WebDavConfiguration.instance.attachContext(this.context, this.publicFixture);
    BookshelfViewModePreferences.instance.attachContext(this.context);
    this.bookshelfModeReady = trace.measure('startup.bookshelf-mode',
      (): Promise<BookshelfViewMode> => BookshelfViewModePreferences.instance.load())
      .then((mode): void => {
        if (mode !== null) {
          AppStorage.setOrCreate('readerBookshelfViewMode', mode);
        }
      }).catch((): void => {});
    configureReaderFontsRoot(this.context.filesDir);
    const loadShelfFonts = (): Promise<void> =>
      trace.measure('startup.shelf-fonts', (): Promise<void> => prepareReaderShelfFonts())
        .then((): void => {
          this.shelfFontsFailed = false;
        }, (error: Error): never => {
          this.shelfFontsFailed = true;
          hilog.error(DOMAIN, 'Reader', 'Shelf font preparation failed: %{private}s', error.message);
          throw error;
        });
    this.shelfFontsReady = loadShelfFonts();
    const coverFailureCacheReady = BookCoverFailureCache.attachCacheDir(this.context.cacheDir).catch((): void => {});
    void this.shelfFontsReady.catch((): void => {});
    // Selection diagnostics have no inferred identity. Conflicting diagnostic
    // flags reject both selection modes; exact Want scope semantics stay intact.
    const mangaSelectFlag = parameters?.readerMangaOfflineProbeSelectManga === true ||
      parameters?.readerMangaReadingProbeSelectManga === true;
    const mangaSelectionMode = this.coldStartPage === 'pages/Index' ? readerMangaProbeSelectionMode(DEBUG, BUILD_MODE_NAME,
      parameters?.readerMangaOfflineProbeSelectManga, parameters?.readerMangaReadingProbeSelectManga,
      [parameters?.readerMangaOfflineProbe, parameters?.readerMangaReadingProbe,
        parameters?.readerControlMotionVerification, parameters?.readerOpenSourcePilot,
        parameters?.readerDisableOptionalEntryMemory]) : undefined;
    this.mangaPlatformDiagnostic = ReaderMangaPlatformDiagnostic.install(mangaSelectionMode,
      parameters?.readerMangaRecordedJankR31 === true);
    const owner = ReaderRuntimeOwner.install(this.context,
      readerDisableOptionalEntryMemory(DEBUG, BUILD_MODE_NAME, parameters?.readerDisableOptionalEntryMemory),
      this.coldStartPage === 'pages/Index' ? readerMangaOfflineProbeScope(DEBUG, BUILD_MODE_NAME,
        parameters?.readerMangaOfflineProbe, parameters?.readerMangaOfflineSourceId,
        parameters?.readerMangaOfflineBookId, mangaSelectFlag ? true : parameters?.readerMangaReadingProbe) : undefined,
      this.coldStartPage === 'pages/Index' ? readerMangaReadingProbeScope(DEBUG, BUILD_MODE_NAME,
        parameters?.readerMangaReadingProbe, parameters?.readerMangaOfflineSourceId,
        parameters?.readerMangaOfflineBookId, mangaSelectFlag ? true : parameters?.readerMangaOfflineProbe) : undefined,
      mangaSelectionMode, this.publicFixture, this.foregroundLease);
    this.runtimeOwner = owner;
    this.configureAutoBackup(owner);
    this.publishAppForeground(owner.hasForegroundAbility());
    ReaderSmartGesturePreferences.attach(this.context);
    ReaderTtsPrivacyPreferences.attach(this.context);
    ReaderNavigationAppearancePreferences.attach(this.context);
    const appContext = this.context.getApplicationContext();
    AppStorage.setOrCreate('readerSystemMigrationOriginals', false);
    void readerSystemMigrationIncludesOriginals(appContext).then((value): void => {
      if (this.runtimeOwner === owner && ReaderRuntimeOwner.isCurrent(owner)) {
        AppStorage.setOrCreate('readerSystemMigrationOriginals', value);
      }
    }).catch((): void => {});
    const initialSystemScheme: ReaderThemeScheme =
      this.context.config.colorMode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK ? 'night' : 'day';
    const syncColorMode = (mode: ReaderAppThemeMode, _scheme: ReaderThemeScheme): boolean => {
      const targetMode = mode === 'day' ? ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT :
        mode === 'night' ? ConfigurationConstant.ColorMode.COLOR_MODE_DARK :
        ConfigurationConstant.ColorMode.COLOR_MODE_NOT_SET;
      if (mode !== ReaderThemeHost.appliedColorMode()) {
        try {
          if (mode === 'day' || mode === 'night') {
            ReaderThemeHost.expectColorModeEcho(mode);
          } else {
            ReaderThemeHost.clearColorModeEcho();
          }
          appContext.setColorMode(targetMode);
          ReaderThemeHost.setAppliedColorMode(mode);
        } catch (error) {
          ReaderThemeHost.clearColorModeEcho();
          ReaderThemeHost.setAppliedColorMode('system');
          hilog.warn(DOMAIN, 'Reader', 'App colorMode sync failed: %{private}s', errorMessageOf(error));
          return false;
        }
      }
      return true;
    };
    this.consumedColorModeEchoEpoch = ReaderThemeHost.colorModeEchoEpoch();
    this.themeReady = trace.measure('startup.theme', (): Promise<void> => ReaderThemeHost.install(owner,
      initialSystemScheme, syncColorMode))
      .catch((error: Error): void => {
        hilog.error(DOMAIN, 'Reader', 'Theme restoration failed: %{private}s', error.message);
      });
    const sync = new SyncGateway(owner);
    const fixture = this.publicFixture;
    const requiresFixtureSeed = fixture !== undefined && isReaderNamedPublicFixture(fixture.id);
    const storageFailurePreview = fixture === undefined
      ? readerStartupStorageFailurePreview(DEBUG, BUILD_MODE_NAME, parameters?.readerStartupStorageFailurePreview)
      : undefined;
    const appFilesDir = appContext.filesDir;
    const abilityFilesDir = this.context.filesDir;
    const runStartupRecovery = async (): Promise<void> => {
      if (storageFailurePreview !== undefined) {
        throw syntheticStartupStoragePreviewError(storageFailurePreview);
      }
      await trace.measure('startup.core', (): Promise<void> => owner.start());
      owner.markStartupCoreStarted();
      await Promise.all([this.themeReady, this.bookshelfModeReady]);
      const current = (): boolean => ReaderRuntimeOwner.isCurrent(owner);
      if (!current()) return;
      try {
        const restored = await trace.measure('startup.sync-recovery', (): Promise<boolean> => sync.recoverInterruptedRestore());
        if (!current()) return;
        await trace.measure('startup.activation-fence', (): Promise<string[]> =>
          owner.reconcileLibraryActivationFence(restored));
        if (!current()) return;
        await trace.measure('startup.configuration-recovery', (): Promise<boolean> => recoverInterruptedRestoreDefaults(owner, current));
      } catch (error) {
        if (fixture === undefined && current()) {
          const pending = await readerSystemMigrationNeedsRecovery(appFilesDir);
          if (pending && current()) AppStorage.setOrCreate('readerSystemMigrationState', 'interrupted');
        }
        const failure = error instanceof Error ? error : new Error(errorMessageOf(error));
        throw failure;
      }
      if (fixture !== undefined || !current()) return;
      // Fresh restores reconcile in ReaderRuntimeOwner, resumed current receipts in LocalRecoveryGateway.
      const state = await resumeReaderSystemMigration(appFilesDir, owner, current, abilityFilesDir);
      if (current()) AppStorage.setOrCreate('readerSystemMigrationState', state);
    };
    owner.registerStartupRecovery(this.foregroundLease, runStartupRecovery);
    owner.installStartupRecoveryGate(createSingleFlightRecoveryGate);
    const runStartupAttempt = (): Promise<void> => {
      const systemMigrationReady = owner.ensureStartupRecovery();
      let dataReady = systemMigrationReady;
      if (fixture?.id === 'empty-sources' && want.parameters?.readerPublicFixtureBook === 'long-directory') {
        dataReady = systemMigrationReady.then(async (): Promise<void> => {
          if (this.runtimeOwner !== owner || !ReaderRuntimeOwner.isCurrent(owner)) return;
          await prepareReaderPublicLongBook(owner, fixture);
          hilog.info(DOMAIN, 'Reader', 'Public UI fixture long-directory book verified');
        });
      } else if (fixture !== undefined && requiresFixtureSeed) {
        dataReady = systemMigrationReady.then(async (): Promise<void> => {
          if (this.runtimeOwner !== owner || !ReaderRuntimeOwner.isCurrent(owner)) return;
          if (isReaderVmJourneyFixtureId(fixture.id)) {
            await prepareReaderVmJourneyFixture(owner, fixture, want.parameters?.readerPublicFixtureBook === 'source-switch');
            hilog.info(DOMAIN, 'ReaderVmJourney', 'Public UI fixture VM journeys verified');
            return;
          }
          if (fixture.id === 'search-detail-scroll-corpus') {
            await prepareReaderPublicScrolledBooks(owner, fixture);
            hilog.info(DOMAIN, 'Reader', 'Public UI fixture empty Source and eight scroll books verified');
            return;
          }
          if (fixture.id === 'single-reserved') await prepareReaderPublicSingleSource(owner, fixture);
          else await prepareReaderPublicSourceRecipe(owner, fixture);
          await prepareReaderPublicLongBook(owner, fixture);
          if (readerPublicSearchHttpFixtureMode(fixture.id) !== undefined) owner.confirmPublicSearchHttpFixture(fixture);
          hilog.info(DOMAIN, 'Reader', 'Public UI fixture source and long-directory book verified: %{public}s', fixture.id);
        });
      }
      return Promise.all([this.themeReady, this.bookshelfModeReady, coverFailureCacheReady, dataReady])
        .then(async (): Promise<void> => {
          if (this.runtimeOwner === owner) {
            owner.startPostRecoveryBackgroundTasks();
            // Reader-only fonts can prepare after confirmed recovery without
            // withholding the bookshelf. The reader still checks the native
            // receipt before it admits text layout.
            void trace.measure('startup.selected-font-final',
              (): Promise<void> => this.prepareSelectedReadingFont(owner))
              .catch((error: Error): void => {
                hilog.error(DOMAIN, 'Reader', 'Selected reading font preparation failed: %{private}s', error.message);
              });
            // Reading settings are not first-frame data. Start the one load
            // after recovery without holding windowStage.loadContent open.
            void trace.measure('startup.reading-settings', async (): Promise<void> => {
              await new ReaderSettingsGateway(owner).loadAfterConfigurationRecovery(
                (): boolean => this.runtimeOwner === owner);
            }).catch((error: Error): void => {
              hilog.warn(DOMAIN, 'Reader', 'Reading settings load deferred: %{private}s', error.message);
            });
          }
        }).catch((error: Error): void => {
          // Fatal pre-open storage admission/schema errors must reject into ReaderStartupRecovery
          // so user data stays untouched; post-open recovery failures still allow UI retry.
          hilog.error(DOMAIN, 'Reader', 'Core or confirmed restore recovery failed summary=%{public}s detail=%{private}s',
            localReadFailureSummary(error), errorMessageOf(error));
          if (shouldRethrowStartupFailure(owner.hasStartupCoreStarted(), requiresFixtureSeed, error)) throw error;
        });
    };
    void ReaderControlPlacementPreferences.install(this.context,
      (): boolean => this.runtimeOwner === owner && ReaderRuntimeOwner.isCurrent(owner)).catch((): void => {});
    if (!owner.hasOtherLiveAbilities()) {
      installReaderStartupThemeRecoveryBarrier({
        awaitReady: (): Promise<void> => owner.ensureStartupRecovery(),
        isCurrent: (): boolean => ReaderRuntimeOwner.isCurrent(owner),
      });
    }
    this.retryCoreRecovery = runStartupAttempt;
    this.recoveryReady = runStartupAttempt();
    void this.recoveryReady.catch((): void => {});
    // Method-level probes may execute onCreate without private helpers; the
    // production class still owns the concrete scheduler below.
    if (this.publicFixture === undefined) this.scheduleRebuildableCacheClear?.(want, owner);
    this.systemFileOpenHost = new ReaderSystemFileOpenHost(owner, (): Promise<void> => this.recoveryReady);
    owner.installSystemFileOpenHost(this.foregroundLease, this.systemFileOpenHost);
    if (this.publicFixture === undefined) {
      owner.systemFileOpenHost?.receive(want);
      ReaderAppShortcutHost.receive(want);
      if (_launchParam.launchReason === AbilityConstant.LaunchReason.CONTINUATION ||
        want.parameters?.['readerContinuationPayload'] !== undefined) {
        ReaderContinuationState.stageFromWant(want.parameters);
      }
    }
  }

  private admitPublicFixture(parameters: Record<string, Object> | undefined): void {
    const selection = selectReaderPublicFixture(DEBUG, BUILD_MODE_NAME, parameters);
    if (selection.kind === 'rejected') throw new Error('PUBLIC_FIXTURE_SELECTION_REJECTED');
    const mode = selection.kind === 'fixture' ? selection.id : 'normal';
    if (EntryAbility.dataMode !== undefined && EntryAbility.dataMode !== mode) {
      throw new Error('PUBLIC_FIXTURE_REQUIRES_COLD_PROCESS');
    }
    if (selection.kind === 'fixture') {
      if (this.context.area !== contextConstant.AreaMode.EL2) throw new Error('PUBLIC_FIXTURE_ORIGINAL_AREA_UNKNOWN');
      const original = [this.context.filesDir, this.context.cacheDir, this.context.preferencesDir, this.context.databaseDir];
      const area = mode === 'empty-shelf' ? contextConstant.AreaMode.EL3 : contextConstant.AreaMode.EL4;
      const partition = `/el${area + 1}/`;
      this.context.area = area;
      const isolated = [this.context.filesDir, this.context.cacheDir, this.context.preferencesDir, this.context.databaseDir];
      if (this.context.area !== area || isolated.some(path =>
        !path.startsWith('/data/') || !path.includes(partition) || original.includes(path)) ||
        buildReaderPublicFixtureDirectory(this.context.filesDir, selection.id) === undefined) {
        throw new Error('PUBLIC_FIXTURE_STORAGE_NOT_ISOLATED');
      }
      if (isReaderNamedPublicFixture(selection.id)) {
        bindReaderNamedPublicStorage(selection.id, this.context.filesDir, this.context.cacheDir);
        this.prepareNamedFixtureDirectory(this.context.filesDir, readerHostFilesDirectory(this.context.filesDir));
        this.prepareNamedFixtureDirectory(this.context.cacheDir, readerHostCacheDirectory(this.context.cacheDir));
      }
      this.publicFixture = selection;
      hilog.info(DOMAIN, 'Reader', 'Public UI fixture scope: %{public}s', selection.id);
    }
    EntryAbility.dataMode = mode;
  }

  private prepareNamedFixtureDirectory(sandbox: string, root: string): void {
    const parent = `${sandbox}/reader-public-ui-fixtures`;
    for (const path of [sandbox, parent, root]) {
      if (path !== sandbox) {
        try { fileIo.mkdirSync(path); }
        catch (error) {
          const code = (error as BusinessError | undefined)?.code;
          if (code !== 13900015) throw error as Error;
        }
      }
      // An existing path, including one created concurrently, must still
      // be its own directory before admitting any child under it.
      const stat = fileIo.lstatSync(path);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('PUBLIC_FIXTURE_STORAGE_NOT_ISOLATED');
    }
  }

  onNewWant(want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    if (DEBUG && BUILD_MODE_NAME === 'debug' && isReaderVmJourneyFixtureId(this.publicFixture?.id) &&
      readerVmJourneyDocumentsEnabled() && want.parameters?.readerPublicFixtureInvalidBook === true) {
      const owner = this.runtimeOwner;
      void readerVmJourneyInvalidBookUri(this.context.cacheDir).then((uri: string): void => {
        if (owner !== undefined && this.runtimeOwner === owner && ReaderRuntimeOwner.isCurrent(owner)) {
          const input: Want = { action: 'ohos.want.action.viewData', uri };
          owner.systemFileOpenHost?.receive(input);
        }
      }).catch((): void => { hilog.error(DOMAIN, 'Reader', 'VM invalid book fixture preparation failed'); });
      return;
    }
    if (this.fixtureAdmissionRejected || this.publicFixture !== undefined ||
        want.parameters?.[READER_PUBLIC_FIXTURE_PARAMETER] !== undefined) return;
    const focusTrace = want.parameters?.readerToggleFocusTrace;
    if (DEBUG && BUILD_MODE_NAME === 'debug') {
      if (typeof focusTrace === 'boolean') AppStorage.setOrCreate('readerToggleFocusTrace', focusTrace);
      else if (focusTrace === 'buffered') {
        AppStorage.setOrCreate<string[]>('readerToggleFocusBuffer', []);
        AppStorage.setOrCreate('readerToggleFocusTrace', 'buffered');
      } else if (focusTrace === 'flush') {
        AppStorage.setOrCreate('readerToggleFocusTrace', false);
        const events = AppStorage.get<string[]>('readerToggleFocusBuffer') ?? [];
        AppStorage.setOrCreate<string[]>('readerToggleFocusBuffer', []);
        events.forEach((event: string): void => {
          hilog.info(DOMAIN, 'ReaderToggleFocus', 'READER_TOGGLE_FOCUS %{public}s', event);
        });
      }
    }
    // Never reload the window or route directly; Index saves the active
    // reading session before presenting a successfully imported file.
    this.scheduleRebuildableCacheClear?.(want, this.runtimeOwner);
    this.runtimeOwner?.systemFileOpenHost?.receive(want);
    ReaderAppShortcutHost.receive(want);
    if (_launchParam.launchReason === AbilityConstant.LaunchReason.CONTINUATION ||
      want.parameters?.['readerContinuationPayload'] !== undefined) {
      ReaderContinuationState.stageFromWant(want.parameters);
    }
  }

  onContinue(wantParam: Record<string, Object>): AbilityConstant.OnContinueResult {
    if (this.fixtureAdmissionRejected || this.publicFixture !== undefined) {
      return AbilityConstant.OnContinueResult.MISMATCH;
    }
    return ReaderContinuationState.writeToWantParam(wantParam)
      ? AbilityConstant.OnContinueResult.AGREE
      : AbilityConstant.OnContinueResult.MISMATCH;
  }

  private scheduleRebuildableCacheClear(want: Want, owner: ReaderRuntimeOwner | undefined): void {
    if (owner === undefined || !readerRebuildableCacheClearEnabled(DEBUG, BUILD_MODE_NAME,
      want.parameters?.readerClearRebuildableCache)) return;
    void this.recoveryReady.then(async (): Promise<void> => {
      if (this.runtimeOwner !== owner || !ReaderRuntimeOwner.isCurrent(owner)) return;
      try {
        const result = await owner.downloads.clearRebuildableCachesForVerification();
        hilog.info(DOMAIN, 'Reader', 'READER_VM_CACHE_CLEAR %{public}s', JSON.stringify({
          result: 'completed', ordinaryBytes: result.ordinaryBytes, derivedDisplayFiles: result.derivedDisplayFiles,
          remainingAutomaticBytes: result.ordinaryBytes, removedContentBytes: result.removedContentBytes,
          deletedBytes: result.deletedBytes, deletedFiles: result.deletedFiles,
          preserved: ['downloads', 'manifests', 'bookshelf', 'progress', 'active-leases'],
        }));
      } catch (error) {
        hilog.error(DOMAIN, 'Reader', 'READER_VM_CACHE_CLEAR %{public}s', JSON.stringify({
          result: 'failed', error: 'cache-clear-failed',
        }));
        hilog.error(DOMAIN, 'Reader', 'Cache clear failed: %{private}s', errorMessageOf(error));
      }
    }).catch((error: Error): void => {
      hilog.error(DOMAIN, 'Reader', 'READER_VM_CACHE_CLEAR %{public}s', JSON.stringify({
        result: 'recovery-failed', error: 'cache-clear-recovery-failed',
      }));
      hilog.error(DOMAIN, 'Reader', 'Cache clear recovery failed: %{private}s', errorMessageOf(error));
    });
  }

  private async prepareSelectedReadingFont(owner: ReaderRuntimeOwner, reusePrepared: boolean = false): Promise<void> {
    const store = owner.getAppearanceStore();
    while (this.runtimeOwner === owner) {
      const snapshot = store.current();
      // Ordinary startup already checked this immutable native face. Reuse
      // only that acknowledged owner/choice, never a failed load or a result
      // inferred solely from the absence of a configuration recovery journal.
      if (reusePrepared && this.preparedReadingFontOwner === owner &&
        this.preparedReadingFontSnapshot !== undefined &&
        this.sameSelectedReadingFont(this.preparedReadingFontSnapshot, snapshot)) return;
      this.preparedReadingFontOwner = undefined;
      this.preparedReadingFontSnapshot = undefined;
      await prepareReaderFontFamily(readerAppearanceSnapshotFontFamily(snapshot));
      if (this.runtimeOwner !== owner) return;
      if (!this.sameSelectedReadingFont(snapshot, store.current())) continue;
      if (snapshot.font !== 'custom' || snapshot.customFont === undefined) {
        this.preparedReadingFontOwner = owner;
        this.preparedReadingFontSnapshot = snapshot;
        return;
      }
      const registered = await new ReaderCustomFontHost(this.context).registerPersisted(undefined, snapshot.customFont);
      if (this.runtimeOwner !== owner) return;
      if (!this.sameSelectedReadingFont(snapshot, store.current())) continue;
      if (registered) {
        this.preparedReadingFontOwner = owner;
        this.preparedReadingFontSnapshot = snapshot;
        return;
      }
      // Match the reader's existing missing/invalid custom-file recovery. A
      // checked native load error still rejects; it is never called ready.
      const commit = await store.change((current: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
        setReaderAppearanceFont(current, 'serif'),
        (current: ReaderAppearanceSnapshot): boolean => this.runtimeOwner === owner &&
          this.sameSelectedReadingFont(snapshot, current));
      await commit?.saved;
    }
  }

  private sameSelectedReadingFont(first: ReaderAppearanceSnapshot, second: ReaderAppearanceSnapshot): boolean {
    return first.font === second.font && (first.font !== 'custom' ||
      JSON.stringify(first.customFont) === JSON.stringify(second.customFont));
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    this.mountWindowStage(windowStage);
  }

  onWindowStageRestore(windowStage: window.WindowStage): void {
    this.mountWindowStage(windowStage);
  }

  private mountWindowStage(windowStage: window.WindowStage): void {
    if (this.fixtureAdmissionRejected) return;
    this.activeWindowStage = windowStage;
    this.activeWindowId = undefined;
    ReaderStartupTrace.current()?.mark('window.create');
    const generation = ++this.windowStageGeneration;
    this.startupContent?.close();
    let windowReady: Promise<boolean>;
    try {
      const win = windowStage.getMainWindowSync();
      this.activeWindowId = ReaderWindowCoordinator.resolveWindowId(win);
      windowReady = ReaderStartupTrace.measure('startup.window', (): Promise<boolean> => ReaderWindowCoordinator.install(win, this.context.config))
        .catch((error: Error): boolean => {
          hilog.error(DOMAIN, 'Reader', 'Window metrics setup failed: %{private}s', error.message);
          return false;
        });
    } catch (error) {
      hilog.error(DOMAIN, 'Reader', 'Main window access failed: %{private}s', (error as Error).message);
      windowReady = Promise.resolve(false);
    }
    // Window metrics can fall back to their existing zero-inset snapshot.
    // A bounded admission failure is displayed outside the not-yet-mounted Index.
    const admission = Promise.all([windowReady, this.recoveryReady, this.shelfFontsReady]).then((): void => {});
    this.startupContent = new ReaderStartupContentOwner(admission, {
      loadMain: (done: (code: number) => void): void => this.loadMainContent(windowStage, done),
      loadRecovery: (done: (code: number) => void): void => {
        windowStage.loadContent('pages/ReaderStartupRecovery', (error): void => done(error.code));
      },
      retryAdmission: this.retryCoreRecovery ? (): Promise<void> => {
        const nextRecovery = this.retryCoreRecovery !== undefined ? this.retryCoreRecovery() : Promise.resolve();
        this.recoveryReady = nextRecovery;
        void nextRecovery.catch((): void => {});
        if (this.shelfFontsFailed) {
          this.shelfFontsReady = prepareReaderShelfFonts().then((): void => {
            this.shelfFontsFailed = false;
          }, (error: Error): never => {
            this.shelfFontsFailed = true;
            hilog.error(DOMAIN, 'Reader', 'Shelf font preparation failed: %{private}s', error.message);
            throw error;
          });
          void this.shelfFontsReady.catch((): void => {});
        }
        return Promise.all([windowReady, nextRecovery, this.shelfFontsReady]).then((): void => {});
      } : undefined,
      ready: (): void => {},
      unavailable: (): void => {
        hilog.error(DOMAIN, 'Reader', 'Startup recovery content could not be mounted; platform recovery remains unavailable');
      },
      exit: (): Promise<void> => this.context.terminateSelf(),
      observerFailed: (error: Error): void => hilog.warn(DOMAIN, 'Reader', 'Startup projection failed: %{private}s', error.message),
    });
    this.startupContent.start();
  }

  onWindowStageDestroy(): void {
    if (this.fixtureAdmissionRejected) return;
    this.startupContent?.close();
    this.startupContent = undefined;
    this.windowStageGeneration += 1;
    this.activeWindowStage = undefined;
    const windowId = this.activeWindowId;
    this.activeWindowId = undefined;
    if (windowId !== undefined) ReaderWindowCoordinator.destroyWindow(windowId);
  }

  onConfigurationUpdate(newConfig: Configuration): void {
    if (this.fixtureAdmissionRejected) return;
    if (newConfig.colorMode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK ||
        newConfig.colorMode === ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT) {
      const incomingScheme: ReaderThemeScheme =
        newConfig.colorMode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK ? 'night' : 'day';
      const echoEpoch = ReaderThemeHost.consumeColorModeEcho(incomingScheme, this.consumedColorModeEchoEpoch);
      if (echoEpoch !== undefined) {
        this.consumedColorModeEchoEpoch = echoEpoch;
      } else if (ReaderThemeHost.appliedColorMode() === 'system') {
        void ReaderThemeHost.systemChanged(incomingScheme)
          .catch((error: Error): void => hilog.error(DOMAIN, 'Reader', 'System theme write failed: %{private}s', error.message));
      }
    }
    // Configuration can change while Display density and window size stay fixed.
    const stage = this.activeWindowStage;
    if (stage !== undefined) {
      try { ReaderWindowCoordinator.refreshConfiguration(newConfig, stage.getMainWindowSync()); } catch (error) { hilog.warn(0x5244, 'Reader', 'Window configuration refresh failed: %{private}s', errorMessageOf(error)); }
    }
  }

  onForeground(): void {
    if (this.fixtureAdmissionRejected) return;
    this.updateAbilityForeground(true);
    let currentWindow: window.Window | undefined = undefined;
    try { currentWindow = this.activeWindowStage?.getMainWindowSync(); } catch (_) { currentWindow = undefined; }
    if (currentWindow !== undefined) {
      ReaderWindowCoordinator.reapplyChrome(currentWindow);
      ReaderWindowCoordinator.reapplyWindowPolicy(currentWindow);
    }
  }

  onBackground(): void {
    if (this.fixtureAdmissionRejected) return;
    this.updateAbilityForeground(false);
  }

  private publishAppForeground(foreground: boolean): void {
    AppStorage.setOrCreate('readerAppForeground', foreground);
    ReaderDocumentPickerActivity.setForeground(foreground);
    ReaderKnockShareHost.setForeground(foreground);
  }

  private updateAbilityForeground(foreground: boolean): void {
    const owner = this.runtimeOwner;
    if (owner === undefined || !owner.setAbilityForeground(this.foregroundLease, foreground)) return;
    const visible = owner.hasForegroundAbility();
    this.publishAppForeground(visible);
    if (visible) {
      owner.restoreCoreMemoryBudget();
      return;
    }
    owner.trimMemory('background');
    owner.mangaProbes.network?.release('ability-background');
    owner.flush().catch((error: Error): void => {
      hilog.error(DOMAIN, 'Reader', 'Core storage flush failed: %{private}s', error.message);
    });
  }

  private configureAutoBackup(owner: ReaderRuntimeOwner): void {
    const run: ReaderAutoBackupRun | undefined = this.publicFixture !== undefined ? undefined :
      (trigger: ReaderAutoBackupTrigger, current: () => boolean, retryAt: number | undefined,
        recordAttempt: (at: number) => void): Promise<ReaderAutoBackupResult> =>
        new SyncGateway(owner).runAutoLibraryBackup(trigger, current, retryAt, recordAttempt);
    owner.configureAutoBackup({
      request: (reason: string, expired: () => void): number =>
        backgroundTaskManager.requestSuspendDelay(reason, expired).requestId,
      cancel: (requestId: number): void => backgroundTaskManager.cancelSuspendDelay(requestId),
    }, (error: Error): void => {
      hilog.warn(DOMAIN, 'Reader', 'Automatic backup or background delay failed: %{private}s', errorMessageOf(error));
    }, run);
  }

  onMemoryLevel(level: AbilityConstant.MemoryLevel): void {
    if (this.fixtureAdmissionRejected) return;
    switch (level) {
      case AbilityConstant.MemoryLevel.MEMORY_LEVEL_CRITICAL:
        this.runtimeOwner?.trimMemory('critical'); break;
      case AbilityConstant.MemoryLevel.MEMORY_LEVEL_LOW:
        this.runtimeOwner?.trimMemory('low'); break;
      case AbilityConstant.MemoryLevel.MEMORY_LEVEL_MODERATE:
        this.runtimeOwner?.trimMemory('moderate'); break;
      default:
        this.runtimeOwner?.trimMemory('background');
    }
  }

  async onDestroy(): Promise<void> {
    if (this.fixtureAdmissionRejected) return;
    this.mangaPlatformDiagnostic?.stop(); this.mangaPlatformDiagnostic = undefined;
    this.startupContent?.close();
    this.startupContent = undefined;
    this.windowStageGeneration += 1;
    this.activeWindowStage = undefined;
    const windowId = this.activeWindowId;
    this.activeWindowId = undefined;
    if (windowId !== undefined) ReaderWindowCoordinator.destroyWindow(windowId);
    const owner = this.runtimeOwner;
    const releaseGlobals = owner !== undefined && ReaderRuntimeOwner.isCurrent(owner) && !owner.hasOtherLiveAbilities();
    if (releaseGlobals) {
      ReaderThemeHost.detach(owner);
      HarmonySmartGestureHost.detachCurrent();
      this.publishAppForeground(false);
      ReaderKnockShareHost.clear();
      ReaderAppShortcutHost.clear();
      ReaderContinuationState.clear();
    } else {
      this.updateAbilityForeground(false);
    }
    if (this.systemFileOpenHost !== undefined) {
      if (owner !== undefined) owner.releaseSystemFileOpenHost(this.foregroundLease, this.systemFileOpenHost);
      else this.systemFileOpenHost.dispose();
      this.systemFileOpenHost = undefined;
    }
    this.runtimeOwner = undefined;
    owner?.unregisterStartupRecovery(this.foregroundLease);
    try {
      await owner?.release(this.foregroundLease);
    } catch (error) {
      hilog.error(DOMAIN, 'Reader', 'Core close failed: %{private}s', errorMessageOf(error));
    } finally {
      ReaderNavigationAppearancePreferences.detach(this.context);
      ReaderSmartGesturePreferences.detach(this.context);
      ReaderTtsPrivacyPreferences.detach(this.context);
      ReaderControlPlacementPreferences.detach(this.context);
      BookshelfViewModePreferences.instance.detachContext(this.context);
      WebDavConfiguration.instance.detachContext(this.context);
    }
  }

  private loadMainContent(windowStage: window.WindowStage, done?: (code: number) => void): void {
    const generation = this.windowStageGeneration;
    const trace = ReaderStartupTrace.current();
    const startedAt = trace?.begin('startup.load-content') ?? -1;
    trace?.mark('startup.admission-settled');
    const page = this.coldStartPage;
    // A debug fault is one real dispatch, never a synthetic error callback.
    // Consume before calling the platform so both callback failure and a
    // synchronous dispatch throw retry the actual Index on the next request.
    if (page === 'pages/__ReaderStartupMainLoadFailure') {
      this.coldStartPage = 'pages/Index';
      trace?.mark('startup.main-load-fault-request');
    }
    windowStage.loadContent(page, (error): void => {
      if (generation !== this.windowStageGeneration) return;
      // This is a platform callback, never evidence of a displayed shelf frame.
      trace?.end('startup.load-content', startedAt, error.code ? 'failed' : 'callback');
      if (error.code) {
        hilog.error(DOMAIN, 'Reader', 'Failed to load main page: %{private}s', JSON.stringify(error));
      }
      done?.(error.code);
    });
  }
}

function syntheticStartupStoragePreviewError(reason: 'storage-schema-too-new' | 'storage-identity-mismatch' |
  'storage-migration-backup-failed' | 'storage-open-failed'): Error {
  if (reason === 'storage-schema-too-new') return new Error('storage schema too new: actual=99 supported=47');
  if (reason === 'storage-identity-mismatch') return new Error('STORAGE_BOOTSTRAP_IDENTITY_MISMATCH');
  if (reason === 'storage-migration-backup-failed') return new Error('migration backup time budget exhausted');
  return new Error('failed to open Core SQLite database');
}
