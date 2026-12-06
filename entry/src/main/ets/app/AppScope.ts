import type { BookshelfViewMode } from '../features/bookshelf/application/BookshelfViewModeStore';
import type {
  ReadingBrightnessPort,
  ReadingCorePort,
  ReadingFontsPort,
  ReadingImagesPort,
  ReadingPreferencesPort,
  ReadingShareAndRecordsPort,
  ReadingThemePort,
  ReadingTtsPort,
  ReadingWindowInteractionPort,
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

export interface AppPreferencesRegistryPort {
  readonly readingPreferences: ReadingPreferencesPort;
  getBookshelfViewMode(): Promise<BookshelfViewMode>;
  setBookshelfViewMode(mode: BookshelfViewMode): Promise<void>;
}

/**
 * Explicit application dependency root (`EntryAbility`-owned) replacing static singletons
 * in `ReaderRuntimeOwner` (`PR-3b`).
 */
export interface AppScope {
  readonly coreHost: CoreRuntimeHostPort;
  readonly platform: PlatformHostBundlePort;
  readonly preferences: AppPreferencesRegistryPort;
  dispose(): Promise<void>;
}

export function createAppScope(parts: {
  readonly coreHost: CoreRuntimeHostPort;
  readonly platform: PlatformHostBundlePort;
  readonly preferences: AppPreferencesRegistryPort;
  readonly onDispose?: () => Promise<void>;
}): AppScope {
  let disposed = false;
  return {
    coreHost: parts.coreHost,
    platform: parts.platform,
    preferences: parts.preferences,
    async dispose(): Promise<void> {
      if (disposed) return;
      disposed = true;
      await parts.platform.tts.stopAndReleaseSession();
      await parts.platform.images.releaseUnretained();
      await parts.onDispose?.();
      await parts.coreHost.shutdown?.();
    },
  };
}
