import { hilog } from '@kit.PerformanceAnalysisKit';
import type common from '@ohos.app.ability.common';
import {
  DEFAULT_BOOKSHELF_VIEW,
  type BookshelfViewMode,
  type BookshelfViewModePort,
  type BookshelfViewModeSaveOptions,
  type BookshelfViewModeWriteEvidence,
} from '../common/BookshelfViewMode';
import { errorMessageOf } from '../common/ErrorMessage';
import { BookshelfViewModeStore } from '../features/bookshelf/application/BookshelfViewModeStore';
import { WebDavConfiguration, type StoredWebDavConfig } from '../features/sync/application/WebDavConfiguration';
import { WebDavRecordFormatError } from '../features/sync/application/WebDavCredentialStore';
import {
  readPreferencesRestoreAnchor,
  RESTORE_ANCHOR_PREFERENCES_KEY,
} from '../features/sync/application/WebDavRestoreAnchor';
import {
  openReaderHostPreferences,
  removeReaderHostPreferencesFromCache,
  type ReaderHostPreferencesStore,
} from './ReaderHostPreferences';

const LOCAL_PREFERENCES_NAME = 'reader_webdav_local_v1';
const LOCAL_VIEW_MODE_KEY = 'bookshelfViewMode';
const LOCAL_MIGRATION_KEY = 'bookshelfConfigVersion';
const LOCAL_CONFIG_VERSION = 1;

/**
 * Production host wiring for `BookshelfViewModeStore` (ADR-C = B), owning
 * bookshelf view-mode persistence, one-time legacy migration, and restore fencing.
 */
export class BookshelfViewModePreferences implements BookshelfViewModePort {
  static readonly instance: BookshelfViewModePreferences = new BookshelfViewModePreferences();

  private readonly store: BookshelfViewModeStore;
  private readonly legacyConfigReader: () => Promise<StoredWebDavConfig | null>;
  private context: common.UIAbilityContext | undefined;
  private readonly attachedContexts: common.UIAbilityContext[] = [];
  private localPreferences: ReaderHostPreferencesStore | undefined;
  private localPreferencesNeedsReload: boolean = false;

  constructor(
    legacyConfigReader: () => Promise<StoredWebDavConfig | null> = (): Promise<StoredWebDavConfig | null> =>
      WebDavConfiguration.instance.load(),
  ) {
    this.legacyConfigReader = legacyConfigReader;
    this.store = new BookshelfViewModeStore({
      readMode: (allowMigration: boolean = true): Promise<BookshelfViewMode> =>
        this.readOrMigrateViewMode(allowMigration),
      writeMode: (
        mode: BookshelfViewMode,
        observation?: BookshelfViewModeWriteEvidence,
        isCurrent?: () => boolean,
      ): Promise<void> => this.writeMode(mode, observation, isCurrent),
      isRestorePending: (restoreOperationId?: string): Promise<boolean> =>
        this.isRestorePending(restoreOperationId),
    });
  }

  attachContext(context: common.UIAbilityContext): void {
    const existingIndex = this.attachedContexts.indexOf(context);
    if (existingIndex >= 0) this.attachedContexts.splice(existingIndex, 1);
    this.attachedContexts.push(context);
    if (this.context === context) return;
    this.context = context;
    this.localPreferences = undefined;
    this.localPreferencesNeedsReload = false;
    this.store.resetContext();
  }

  detachContext(context: common.UIAbilityContext): void {
    for (let i = this.attachedContexts.length - 1; i >= 0; i -= 1) {
      if (this.attachedContexts[i] === context) this.attachedContexts.splice(i, 1);
    }
    if (this.context !== context) return;
    this.context = this.attachedContexts.length > 0
      ? this.attachedContexts[this.attachedContexts.length - 1]
      : undefined;
    this.localPreferences = undefined;
    this.localPreferencesNeedsReload = false;
    this.store.resetContext();
  }

  current(): BookshelfViewMode | undefined {
    return this.store.current();
  }

  contextGeneration(): number {
    return this.store.contextGeneration();
  }

  load(allowMigration: boolean = true): Promise<BookshelfViewMode> {
    return this.store.load(allowMigration);
  }

  save(mode: BookshelfViewMode, options?: BookshelfViewModeSaveOptions): Promise<void> {
    return this.store.save(mode, options);
  }

  private readonly preferencesUnconfirmed = (): void => {
    this.localPreferencesNeedsReload = true;
  };

  private async ensureLocalPreferences(): Promise<ReaderHostPreferencesStore> {
    const context = this.context;
    if (context === undefined) {
      throw new Error('本机配置尚未就绪，请重试');
    }
    const generation = this.store.contextGeneration();
    if (this.localPreferencesNeedsReload) {
      this.localPreferences = undefined;
      await removeReaderHostPreferencesFromCache(context, LOCAL_PREFERENCES_NAME);
      if (generation !== this.store.contextGeneration() || this.context !== context) {
        throw new Error('本机配置所属窗口已变化，请重试');
      }
      this.localPreferencesNeedsReload = false;
    }
    if (this.localPreferences !== undefined) {
      return this.localPreferences;
    }
    const opened = await openReaderHostPreferences(context, LOCAL_PREFERENCES_NAME);
    if (generation !== this.store.contextGeneration() || this.context !== context) {
      throw new Error('本机配置所属窗口已变化，请重试');
    }
    this.localPreferences = opened;
    return this.localPreferences;
  }

  private async isRestorePending(restoreOperationId?: string): Promise<boolean> {
    const store = await this.ensureLocalPreferences();
    const anchor = await readPreferencesRestoreAnchor(
      store,
      (detail: string): void => {
        hilog.warn(0x5244, 'Reader', 'WEBDAV_CONFIG_LOAD_FAIL reason=%{public}s detail=%{private}s',
          'corrupt_journal_' + RESTORE_ANCHOR_PREFERENCES_KEY, detail);
      },
      this.preferencesUnconfirmed,
    );
    return anchor !== undefined && anchor.operationId !== restoreOperationId;
  }

  private async readOrMigrateViewMode(allowMigration: boolean = true): Promise<BookshelfViewMode> {
    const store = await this.ensureLocalPreferences();
    const present = await store.has(LOCAL_VIEW_MODE_KEY);
    const stored = await store.get(LOCAL_VIEW_MODE_KEY, DEFAULT_BOOKSHELF_VIEW);
    const version = await store.get(LOCAL_MIGRATION_KEY, 0);
    if (present) {
      if (stored !== 'cover' && stored !== 'list') {
        throw new Error('BOOKSHELF_VIEW_MODE_INVALID');
      }
      const mode: BookshelfViewMode = stored === 'list' ? 'list' : 'cover';
      if (allowMigration && version !== LOCAL_CONFIG_VERSION) {
        await this.writeLocalViewMode(store, mode);
      }
      return mode;
    }
    if (!allowMigration) {
      throw new Error('BOOKSHELF_VIEW_MODE_MISSING');
    }
    // Only a truly absent local key may consult the legacy raw Asset field.
    let legacy: StoredWebDavConfig | null = null;
    if (version !== LOCAL_CONFIG_VERSION) {
      try {
        legacy = await this.legacyConfigReader();
      } catch (error) {
        if (!(error instanceof SyntaxError || error instanceof WebDavRecordFormatError)) {
          throw error;
        }
        hilog.warn(0x5244, 'Reader', 'WEBDAV_CONFIG_LOAD_FAIL reason=%{public}s detail=%{private}s',
          'view_mode_migration_fallback', errorMessageOf(error));
        legacy = null;
      }
    }
    const mode: BookshelfViewMode = legacy?.bookshelfViewMode === 'cover' ? 'cover' : DEFAULT_BOOKSHELF_VIEW;
    await this.writeLocalViewMode(store, mode);
    return mode;
  }

  private async writeMode(
    mode: BookshelfViewMode,
    observation?: BookshelfViewModeWriteEvidence,
    isCurrent?: () => boolean,
  ): Promise<void> {
    const store = await this.ensureLocalPreferences();
    await this.writeLocalViewMode(store, mode, observation, isCurrent);
  }

  private async writeLocalViewMode(
    store: ReaderHostPreferencesStore,
    mode: BookshelfViewMode,
    observation?: BookshelfViewModeWriteEvidence,
    isCurrent: () => boolean = (): boolean => true,
  ): Promise<void> {
    if (!isCurrent()) {
      throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
    }
    observation?.dispatched();
    try {
      await store.put(LOCAL_VIEW_MODE_KEY, mode);
      await store.put(LOCAL_MIGRATION_KEY, LOCAL_CONFIG_VERSION);
      await store.flush();
      observation?.confirmed();
    } catch (error) {
      // The in-memory Preferences can hold data whose flush outcome is
      // unknown. The next operation opens the persistent view.
      this.preferencesUnconfirmed();
      throw error;
    }
  }
}
