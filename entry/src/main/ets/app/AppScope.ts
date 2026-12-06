import type { BookshelfViewMode } from '../features/bookshelf/application/BookshelfViewModeStore';
import {
  createReadingHostDeps,
  type ReadingBrightnessPort,
  type ReadingCorePort,
  type ReadingFontsPort,
  type ReadingHostDeps,
  type ReadingImagesPort,
  type ReadingPreferencesPort,
  type ReadingShareAndRecordsPort,
  type ReadingThemePort,
  type ReadingTtsPort,
  type ReadingWindowInteractionPort,
} from '../features/reading/application/ReadingHostDeps';

export interface CoreRuntimeHostPort {
  readonly core: ReadingCorePort;
  shutdown?(): Promise<void>;
}

export interface PlatformHostBundlePort {
  readonly images: ReadingImagesPort;
  readonly windowAndInteraction: ReadingWindowInteractionPort;
  readonly theme: ReadingThemePort;
  readonly fonts: ReadingFontsPort;
  readonly tts: ReadingTtsPort;
  readonly brightness: ReadingBrightnessPort;
  readonly shareAndRecords: ReadingShareAndRecordsPort;
}

export interface BookshelfViewModePreferencePort {
  getBookshelfViewMode(): Promise<BookshelfViewMode>;
  setBookshelfViewMode(mode: BookshelfViewMode): Promise<void>;
}

export interface AppPreferencesRegistryPort extends BookshelfViewModePreferencePort {
  readonly readingPreferences: ReadingPreferencesPort;
}

/**
 * Explicit application dependency root (`EntryAbility`-owned) replacing static singletons
 * in `ReaderRuntimeOwner` (`PR-3b`).
 */
export interface AppScope {
  readonly coreHost: CoreRuntimeHostPort;
  readonly platform: PlatformHostBundlePort;
  readonly preferences: AppPreferencesRegistryPort;
  getReadingHostDeps(): ReadingHostDeps;
  dispose(): Promise<void>;
}

export function createAppScope(parts: {
  readonly coreHost: CoreRuntimeHostPort;
  readonly platform: PlatformHostBundlePort;
  readonly preferences: AppPreferencesRegistryPort;
  readonly onDispose?: () => Promise<void>;
}): AppScope {
  let disposeTask: Promise<void> | undefined = undefined;
  const readingHostDeps: ReadingHostDeps = createReadingHostDeps({
    core: parts.coreHost.core,
    images: parts.platform.images,
    windowAndInteraction: parts.platform.windowAndInteraction,
    preferences: parts.preferences.readingPreferences,
    theme: parts.platform.theme,
    fonts: parts.platform.fonts,
    tts: parts.platform.tts,
    brightness: parts.platform.brightness,
    shareAndRecords: parts.platform.shareAndRecords,
  });
  return {
    coreHost: parts.coreHost,
    platform: parts.platform,
    preferences: parts.preferences,
    getReadingHostDeps(): ReadingHostDeps {
      return readingHostDeps;
    },
    dispose(): Promise<void> {
      if (disposeTask === undefined) {
        disposeTask = (async (): Promise<void> => {
          await parts.platform.tts.stopAndReleaseSession();
          await parts.platform.images.releaseUnretained();
          await parts.onDispose?.();
          await parts.coreHost.shutdown?.();
        })();
      }
      return disposeTask;
    },
  };
}

export function createAppScopeFromHostDeps(parts: {
  readonly deps: ReadingHostDeps;
  readonly bookshelfPreferences: BookshelfViewModePreferencePort;
  readonly shutdownCore?: () => Promise<void>;
  readonly onDispose?: () => Promise<void>;
}): AppScope {
  return createAppScope({
    coreHost: {
      core: parts.deps.core,
      shutdown: parts.shutdownCore,
    },
    platform: {
      images: parts.deps.images,
      windowAndInteraction: parts.deps.windowAndInteraction,
      theme: parts.deps.theme,
      fonts: parts.deps.fonts,
      tts: parts.deps.tts,
      brightness: parts.deps.brightness,
      shareAndRecords: parts.deps.shareAndRecords,
    },
    preferences: {
      readingPreferences: parts.deps.preferences,
      getBookshelfViewMode: (): Promise<BookshelfViewMode> => parts.bookshelfPreferences.getBookshelfViewMode(),
      setBookshelfViewMode: (mode: BookshelfViewMode): Promise<void> => parts.bookshelfPreferences.setBookshelfViewMode(mode),
    },
    onDispose: parts.onDispose,
  });
}
