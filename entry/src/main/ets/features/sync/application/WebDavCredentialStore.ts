import { hilog } from '@kit.PerformanceAnalysisKit';
import common from '@ohos.app.ability.common';
import fileIo from '@ohos.file.fs';
import cryptoFramework from '@ohos.security.cryptoFramework';
import { replaceReaderAtomicSnapshot } from '../../../app/ReaderAtomicSnapshotFile';
import type preferences from '@ohos.data.preferences';
import { openHostPreferences, reloadHostPreferences } from '../../../common/persistence/HostPreferencesStore';
import asset from '@ohos.security.asset';
import util from '@ohos.util';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { DEFAULT_BOOKSHELF_VIEW } from '../../../common/BookshelfViewMode.ts';
import { readerHostFilesDirectory, READER_PUBLIC_FIXTURE_IDS,
  type ReaderPublicFixtureId, type ReaderPublicFixtureScope } from '../../../common/diagnostics/ReaderPublicFixtureScope';

const ASSET_ALIAS = 'reader.webdav.config.v2';
const CONFIG_RECORD_PREFIX = 'reader.webdav.config-save.';
const CONFIG_HEAD_FILE = 'reader-webdav-config-head-v1.json';
const CONFIG_INTENT_FILE = 'reader-webdav-config-intent-v1.json';
const FORMAT_VERSION = 2;
const MAX_CONFIG_BYTES = 64 * 1024;
const ASSET_SECRET_MAX_BYTES = 1024;
const ASSET_CHUNK_RAW_BYTES = 400;
const MAX_FIELD_LENGTH = 4096;
const LOCAL_PREFERENCES_NAME = 'reader_webdav_local_v1';
const LOCAL_VIEW_MODE_KEY = 'bookshelfViewMode';
const LOCAL_MIGRATION_KEY = 'bookshelfConfigVersion';
const LOCAL_CONFIG_VERSION = 1;
const LOCAL_RESTORE_JOURNAL_KEY = 'webdavRestoreJournal';
const LOCAL_BACKUP_JOURNAL_KEY = 'webdavBackupJournal';

export interface WebDavBackupJournal {
  version: number;
  operationId: string;
  phase: 'prepared' | 'mayDispatch';
  configSaveOperationId?: string;
}

export interface WebDavRestoreJournal {
  version: number;
  operationId: string;
  checksum: string;
}

export type StoredWebDavConfig = {
  url: string;
  user: string;
  password: string;
  backupPassword: string;
  directory: string;
  allowInsecureTls?: boolean;
  /** Legacy migration input only. New Asset records never contain this field. */
  bookshelfViewMode?: 'cover' | 'list';
};

type StoredWebDavEnvelope = {
  formatVersion: number;
  config: StoredWebDavConfig;
  /** Non-secret identity committed atomically with this exact configuration. */
  saveOperationId?: string;
  savePayloadHash?: string;
};

export interface WebDavConfigIntent {
  version: 1;
  operationId: string;
  payloadHash: string;
  phase: 'prepared' | 'mayDispatch' | 'confirmed';
  previousOperationId?: string;
  previousPayloadHash?: string;
  previousWasLegacy?: boolean;
}

interface WebDavConfigHead { version: 1; operationId: string; payloadHash: string; }

export interface StoredWebDavState {
  config: StoredWebDavConfig | null;
  saveOperationId?: string;
  savePayloadHash?: string;
}

/**
 * Sole persistent authority for WebDAV credentials.
 *
 * The password never enters Core-owned storage or the ArkUI snapshot. The
 * complete configuration is kept in AssetStore so a copied application data
 * file cannot reveal the server credential. The AssetStore record is removed
 * with the application; it deliberately does not use the uninstall-persistent
 * tag.
 */
export class WebDavCredentialStore {
  static readonly instance: WebDavCredentialStore = new WebDavCredentialStore();

  private static assetScope: ReaderPublicFixtureId | null | undefined;
  private static writeTail: Promise<void> = Promise.resolve();
  private static warmIntent: WebDavConfigIntent | undefined;
  private static warmPath: string = '';
  private static activeConfig: boolean = false;
  private localModeWriteTail: Promise<void> = Promise.resolve();
  private context: common.UIAbilityContext | undefined;
  private localPreferences: preferences.Preferences | undefined;
  private localPreferencesNeedsReload: boolean = false;
  private contextGeneration: number = 0;
  private confirmedBookshelfMode: 'cover' | 'list' | undefined;
  private pendingBookshelfModeWrites: number = 0;

  /** Attach the ability context for non-secret WebDAV-adjacent preferences. */
  attachContext(context: common.UIAbilityContext, fixture?: ReaderPublicFixtureScope): void {
    if (fixture !== undefined && (fixture.kind !== 'fixture' ||
      !READER_PUBLIC_FIXTURE_IDS.includes(fixture.id))) {
      throw new Error('Invalid WebDAV public fixture');
    }
    const scope = fixture?.id ?? null;
    if (WebDavCredentialStore.assetScope !== undefined && WebDavCredentialStore.assetScope !== scope) {
      throw new Error('WebDAV cannot change its data scope in a live process');
    }
    WebDavCredentialStore.assetScope = scope;
    if (this.context === context) return;
    this.contextGeneration += 1;
    this.context = context;
    this.localPreferences = undefined;
    this.confirmedBookshelfMode = undefined;
  }

  async load(): Promise<StoredWebDavConfig | null> {
    return (await this.loadState()).config;
  }

  private logLoadFailure(reason: string, detail: string = 'none'): void {
    hilog.warn(0x5244, 'Reader', 'WEBDAV_CONFIG_LOAD_FAIL reason=%{public}s detail=%{public}s', reason, detail);
  }

  private async loadState(alias?: string, path: string = this.intentPath()): Promise<StoredWebDavState> {
    if (alias === undefined) {
      const head = await this.readConfigHead(path);
      if (head === null) return { config: null };
      if (head === undefined) return this.loadState(ASSET_ALIAS, path);
      const state = await this.loadState(this.configRecordAlias(head.operationId), path);
      if (!this.matchesConfigIntent(state, head)) {
        this.logLoadFailure('head_binding_mismatch',
          `hasConfig=${state.config !== null},opMatch=${state.saveOperationId === head.operationId},hashMatch=${state.savePayloadHash === head.payloadHash}`);
        throw new Error('WebDAV current immutable configuration binding invalid');
      }
      return state;
    }
    const query = new Map<asset.Tag, asset.Value>();
    query.set(asset.Tag.ALIAS, this.assetAlias(alias));
    query.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL);
    let records: Array<asset.AssetMap>;
    try {
      records = await asset.query(query);
    } catch (error) {
      if (this.errorCode(error) === asset.ErrorCode.NOT_FOUND) {
        return { config: null };
      }
      this.logLoadFailure('asset_query_failed', `code=${String(this.errorCode(error))}`);
      throw new Error(`WebDAV secure configuration cannot be read: ${this.errorMessage(error)}`);
    }
    if (records.length === 0) {
      return { config: null };
    }
    const secret = records[0].get(asset.Tag.SECRET);
    if (!(secret instanceof Uint8Array)) {
      this.logLoadFailure('no_secret_payload', `type=${typeof secret}`);
      throw new Error('WebDAV secure configuration has no secret payload');
    }
    let secretBytes = secret;
    let parsedRaw: unknown;
    try {
      parsedRaw = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(secretBytes)) as unknown;
    } catch (error) {
      this.logLoadFailure('json_decode_failed', `bytes=${secret.byteLength}`);
      throw new Error(`WebDAV secure configuration is invalid: ${this.errorMessage(error)}`);
    }
    if (parsedRaw !== null && typeof parsedRaw === 'object' && !Array.isArray(parsedRaw) &&
      (parsedRaw as { chunkedPayload?: boolean }).chunkedPayload === true) {
      const chunkCount = (parsedRaw as { chunkCount?: unknown }).chunkCount;
      if (typeof chunkCount !== 'number' || !Number.isSafeInteger(chunkCount) || chunkCount <= 0 ||
        chunkCount > Math.ceil(MAX_CONFIG_BYTES / ASSET_CHUNK_RAW_BYTES) + 2) {
        this.logLoadFailure('invalid_chunk_manifest', `count=${String(chunkCount)}`);
        throw new Error('WebDAV secure configuration has an unsupported format');
      }
      let hex = '';
      for (let i = 0; i < chunkCount; i += 1) {
        const chunkBytes = await this.queryRawSecret(`${alias}.chunk.${i}`);
        if (chunkBytes === undefined) {
          this.logLoadFailure('missing_secret_chunk', `alias=${alias},index=${i}`);
          throw new Error('WebDAV secure configuration has no secret payload');
        }
        hex += util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(chunkBytes);
      }
      secretBytes = this.hexToBytes(hex);
      try {
        parsedRaw = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(secretBytes)) as unknown;
      } catch (error) {
        this.logLoadFailure('json_decode_failed', `bytes=${secretBytes.byteLength}`);
        throw new Error(`WebDAV secure configuration is invalid: ${this.errorMessage(error)}`);
      }
    }
    const envelope = parsedRaw as StoredWebDavEnvelope;
    if (envelope.formatVersion !== FORMAT_VERSION || !this.isConfig(envelope.config, true)) {
      const configKeys = envelope.config !== null && typeof envelope.config === 'object' && !Array.isArray(envelope.config)
        ? Object.keys(envelope.config as object).sort().join(',')
        : typeof envelope.config;
      let normErr = 'none';
      if (envelope.config !== null && typeof envelope.config === 'object' && !Array.isArray(envelope.config)) {
        try {
          this.normalize(envelope.config as StoredWebDavConfig, true);
        } catch (err) {
          normErr = this.errorMessage(err);
        }
      }
      this.logLoadFailure('unsupported_format',
        `ver=${String(envelope.formatVersion)},keys=${configKeys},normErr=${normErr}`);
      throw new Error('WebDAV secure configuration has an unsupported format');
    }
    if (envelope.saveOperationId !== undefined) {
      try {
        this.validateSaveOperationId(envelope.saveOperationId);
      } catch (idErr) {
        this.logLoadFailure('invalid_save_operation_id', this.errorMessage(idErr));
        throw idErr;
      }
    }
    if (envelope.savePayloadHash !== undefined) {
      let computedHash = '';
      try {
        computedHash = await this.configHash(this.normalize(envelope.config, true), true);
      } catch (hashErr) {
        this.logLoadFailure('config_hash_error', this.errorMessage(hashErr));
        throw hashErr;
      }
      const hashValid = typeof envelope.savePayloadHash === 'string' && /^[0-9a-f]{64}$/.test(envelope.savePayloadHash);
      if (!hashValid || envelope.savePayloadHash !== computedHash) {
        this.logLoadFailure('payload_hash_mismatch',
          `hashValid=${hashValid},keys=${Object.keys(envelope.config as object).sort().join(',')},hasInsecure=${envelope.config.allowInsecureTls !== undefined},hasViewMode=${envelope.config.bookshelfViewMode !== undefined}`);
        throw new Error('WebDAV secure payload binding is invalid');
      }
    }
    const loadedConfig: StoredWebDavConfig = {
      url: envelope.config.url,
      user: envelope.config.user,
      password: envelope.config.password,
      backupPassword: envelope.config.backupPassword,
      directory: envelope.config.directory,
      bookshelfViewMode: envelope.config.bookshelfViewMode,
    };
    if (envelope.config.allowInsecureTls === true) {
      loadedConfig.allowInsecureTls = true;
    }
    return { saveOperationId: envelope.saveOperationId, savePayloadHash: envelope.savePayloadHash, config: loadedConfig };
  }

  /** Reuse the current context's acknowledged choice after startup/recovery.
   * Pending writes must take the serialized read path on a route remount. */
  currentBookshelfViewMode(): 'cover' | 'list' | undefined {
    return this.pendingBookshelfModeWrites === 0 ? this.confirmedBookshelfMode : undefined;
  }

  bookshelfModeContextGeneration(): number { return this.contextGeneration; }

  loadBookshelfViewMode(allowMigration: boolean = true): Promise<'cover' | 'list'> {
    const generation = this.contextGeneration;
    const next = this.localModeWriteTail.then(async (): Promise<'cover' | 'list'> => {
      try {
        if (generation !== this.contextGeneration) throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
        const mode = await this.readOrMigrateViewMode(allowMigration);
        if (generation !== this.contextGeneration) throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
        if (generation === this.contextGeneration) this.confirmedBookshelfMode = mode;
        return mode;
      } catch (error) {
        if (generation === this.contextGeneration) this.confirmedBookshelfMode = undefined;
        throw error;
      }
    });
    this.localModeWriteTail = next.then((): void => {}, (): void => {});
    return next;
  }

  /** One serialized non-secret authority; credential edits never mirror mode. */
  saveBookshelfViewMode(mode: 'cover' | 'list', restoreOperationId?: string,
    observation?: ReaderWriteEvidence, isCurrent: () => boolean = (): boolean => true): Promise<void> {
    const generation = this.contextGeneration;
    this.pendingBookshelfModeWrites += 1;
    const next = this.localModeWriteTail.then(async (): Promise<void> => {
      if (generation !== this.contextGeneration || !isCurrent()) throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
      await this.readOrMigrateViewMode();
      if (generation !== this.contextGeneration || !isCurrent()) throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
      const store = await this.ensureLocalPreferences();
      const journal = await this.quarantineLocalJournal<WebDavRestoreJournal>(
        store,
        LOCAL_RESTORE_JOURNAL_KEY,
        await store.get(LOCAL_RESTORE_JOURNAL_KEY, ''),
        (value: WebDavRestoreJournal): void => { this.validateRestoreJournal(value); },
      );
      if (journal !== undefined && journal.operationId !== restoreOperationId) {
        throw new Error('BOOKSHELF_RESTORE_PENDING');
      }
      await this.writeLocalViewMode(store, mode, observation,
        (): boolean => generation === this.contextGeneration && isCurrent());
      if (generation === this.contextGeneration) this.confirmedBookshelfMode = mode;
    }).catch((error: Error): never => {
      if (generation === this.contextGeneration) this.confirmedBookshelfMode = undefined;
      throw error;
    }).finally((): void => {
      this.pendingBookshelfModeWrites -= 1;
    });
    this.localModeWriteTail = next.catch((): void => {});
    return next;
  }

  private async readOrMigrateViewMode(allowMigration: boolean = true): Promise<'cover' | 'list'> {
    const store = await this.ensureLocalPreferences();
    const present = await store.has(LOCAL_VIEW_MODE_KEY);
    const stored = await store.get(LOCAL_VIEW_MODE_KEY, DEFAULT_BOOKSHELF_VIEW);
    const version = await store.get(LOCAL_MIGRATION_KEY, 0);
    if (present) {
      if (stored !== 'cover' && stored !== 'list') throw new Error('BOOKSHELF_VIEW_MODE_INVALID');
      const mode = stored === 'list' ? 'list' : 'cover';
      if (allowMigration && version !== LOCAL_CONFIG_VERSION) await this.writeLocalViewMode(store, mode);
      return mode;
    }
    if (!allowMigration) throw new Error('BOOKSHELF_VIEW_MODE_MISSING');
    // Only a truly absent local key may consult the legacy raw Asset field.
    // Never interpret load()'s former synthetic cover as a prior user choice.
    let legacy: StoredWebDavConfig | null = null;
    if (version !== LOCAL_CONFIG_VERSION) {
      try {
        legacy = await this.load();
      } catch (error) {
        if (!this.isRecoverableFormatError(error)) throw error;
        this.logLoadFailure('view_mode_migration_fallback', this.errorMessage(error));
        legacy = null;
      }
    }
    const mode = legacy?.bookshelfViewMode === 'cover' ? 'cover' : DEFAULT_BOOKSHELF_VIEW;
    await this.writeLocalViewMode(store, mode);
    return mode;
  }

  private async writeLocalViewMode(store: preferences.Preferences, mode: 'cover' | 'list',
    observation?: ReaderWriteEvidence, isCurrent: () => boolean = (): boolean => true): Promise<void> {
    if (!isCurrent()) throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
    observation?.dispatched();
    try {
      await store.put(LOCAL_VIEW_MODE_KEY, mode);
      await store.put(LOCAL_MIGRATION_KEY, LOCAL_CONFIG_VERSION);
      await store.flush();
      observation?.confirmed();
    } catch (error) {
      // The in-memory Preferences can hold data whose flush outcome is
      // unknown. The next operation opens the persistent view.
      this.localPreferencesNeedsReload = true;
      throw error;
    }
  }

  private async quarantineLocalJournal<T>(
    store: preferences.Preferences,
    key: string,
    raw: preferences.ValueType,
    validate: (value: T) => void,
    isCurrent?: () => boolean,
  ): Promise<T | undefined> {
    if (raw === '') return undefined;
    try {
      if (typeof raw !== 'string' || raw.length > 1024) {
        throw new Error(`Invalid local journal payload for ${key}`);
      }
      const value = JSON.parse(raw) as T;
      validate(value);
      return value;
    } catch (error) {
      if (isCurrent !== undefined && !isCurrent()) {
        throw new Error('本机配置所属窗口已变化，请重试');
      }
      const detail = this.errorMessage(error);
      hilog.warn(0x5244, 'Reader', 'WebDavCredentialStore quarantined corrupt %{public}s: %{public}s', key, detail);
      this.logLoadFailure('corrupt_journal_' + key, detail);
      try {
        await store.delete(key);
        await store.flush();
      } catch (flushError) {
        this.localPreferencesNeedsReload = true;
        throw flushError as Error;
      }
      return undefined;
    }
  }

  loadRestoreJournal(): Promise<WebDavRestoreJournal | undefined> {
    const generation = this.contextGeneration;
    const next = this.localModeWriteTail.then(async (): Promise<WebDavRestoreJournal | undefined> => {
      if (generation !== this.contextGeneration) throw new Error('恢复记录所属窗口已变化');
      const store = await this.ensureLocalPreferences();
      if (generation !== this.contextGeneration) throw new Error('恢复记录所属窗口已变化');
      const raw = await store.get(LOCAL_RESTORE_JOURNAL_KEY, '');
      if (generation !== this.contextGeneration) throw new Error('恢复记录所属窗口已变化');
      return await this.quarantineLocalJournal<WebDavRestoreJournal>(
        store,
        LOCAL_RESTORE_JOURNAL_KEY,
        raw,
        (value: WebDavRestoreJournal): void => { this.validateRestoreJournal(value); },
        (): boolean => generation === this.contextGeneration,
      );
    });
    this.localModeWriteTail = next.then((): void => {}, (): void => {});
    return next;
  }

  loadBackupJournal(): Promise<WebDavBackupJournal | undefined> {
    const generation = this.contextGeneration;
    const next = this.localModeWriteTail.then(async (): Promise<WebDavBackupJournal | undefined> => {
      if (generation !== this.contextGeneration) throw new Error('备份记录所属窗口已变化');
      const store = await this.ensureLocalPreferences();
      if (generation !== this.contextGeneration) throw new Error('备份记录所属窗口已变化');
      const raw = await store.get(LOCAL_BACKUP_JOURNAL_KEY, '');
      if (generation !== this.contextGeneration) throw new Error('备份记录所属窗口已变化');
      return await this.quarantineLocalJournal<WebDavBackupJournal>(
        store,
        LOCAL_BACKUP_JOURNAL_KEY,
        raw,
        (value: WebDavBackupJournal): void => { this.validateBackupJournal(value); },
        (): boolean => generation === this.contextGeneration,
      );
    });
    this.localModeWriteTail = next.then((): void => {}, (): void => {});
    return next;
  }

  saveBackupJournal(value: WebDavBackupJournal): Promise<void> {
    this.validateBackupJournal(value);
    const generation = this.contextGeneration;
    const next = this.localModeWriteTail.then(async (): Promise<void> => {
      if (generation !== this.contextGeneration) throw new Error('备份记录所属窗口已变化');
      const store = await this.ensureLocalPreferences();
      if (generation !== this.contextGeneration) throw new Error('备份记录所属窗口已变化');
      const prior = await store.get(LOCAL_BACKUP_JOURNAL_KEY, '');
      if (generation !== this.contextGeneration) throw new Error('备份记录所属窗口已变化');
      if (prior !== '') {
        if (typeof prior !== 'string' || prior.length > 1024) throw new Error('备份记录无效');
        const previous = JSON.parse(prior) as WebDavBackupJournal;
        this.validateBackupJournal(previous);
        if (previous.operationId !== value.operationId || previous.phase === 'mayDispatch' && value.phase !== 'mayDispatch' ||
          previous.configSaveOperationId !== value.configSaveOperationId) throw new Error('上一次备份尚未核定');
      }
      try { await store.put(LOCAL_BACKUP_JOURNAL_KEY, JSON.stringify(value)); await store.flush(); }
      catch (error) { this.localPreferencesNeedsReload = true; throw error; }
    });
    this.localModeWriteTail = next.then((): void => {}, (): void => {});
    return next;
  }

  clearBackupJournal(operationId: string): Promise<void> {
    const generation = this.contextGeneration;
    const next = this.localModeWriteTail.then(async (): Promise<void> => {
      if (generation !== this.contextGeneration) throw new Error('备份记录所属窗口已变化');
      const store = await this.ensureLocalPreferences();
      if (generation !== this.contextGeneration) throw new Error('备份记录所属窗口已变化');
      const raw = await store.get(LOCAL_BACKUP_JOURNAL_KEY, '');
      if (generation !== this.contextGeneration) throw new Error('备份记录所属窗口已变化');
      if (raw === '') return;
      if (typeof raw !== 'string' || raw.length > 1024) throw new Error('备份记录无效');
      const prior = JSON.parse(raw) as WebDavBackupJournal; this.validateBackupJournal(prior);
      if (prior.operationId !== operationId) throw new Error('备份记录已被替换');
      try { await store.delete(LOCAL_BACKUP_JOURNAL_KEY); await store.flush(); }
      catch (error) { this.localPreferencesNeedsReload = true; throw error; }
    });
    this.localModeWriteTail = next.then((): void => {}, (): void => {});
    return next;
  }

  private validateBackupJournal(value: WebDavBackupJournal): void {
    if (value.version !== 1 || typeof value.operationId !== 'string' || !/^webdav-[0-9a-f]{32}$/.test(value.operationId) ||
      !['prepared', 'mayDispatch'].includes(value.phase)) throw new Error('备份记录无效');
    if (value.configSaveOperationId !== undefined) this.validateSaveOperationId(value.configSaveOperationId);
  }

  saveRestoreJournal(value: WebDavRestoreJournal): Promise<void> {
    this.validateRestoreJournal(value);
    const generation = this.contextGeneration;
    const next = this.localModeWriteTail.then(async (): Promise<void> => {
      if (generation !== this.contextGeneration) throw new Error('恢复记录所属窗口已变化');
      const store = await this.ensureLocalPreferences();
      if (generation !== this.contextGeneration) throw new Error('恢复记录所属窗口已变化');
      const prior = await store.get(LOCAL_RESTORE_JOURNAL_KEY, '');
      if (generation !== this.contextGeneration) throw new Error('恢复记录所属窗口已变化');
      const encoded = JSON.stringify(value);
      if (prior !== '' && prior !== encoded) throw new Error('上一次恢复尚未完成');
      try { await store.put(LOCAL_RESTORE_JOURNAL_KEY, encoded); await store.flush(); }
      catch (error) { this.localPreferencesNeedsReload = true; throw error; }
    });
    this.localModeWriteTail = next.catch((): void => {});
    return next;
  }

  clearRestoreJournal(operationId: string): Promise<void> {
    const generation = this.contextGeneration;
    const next = this.localModeWriteTail.then(async (): Promise<void> => {
      if (generation !== this.contextGeneration) throw new Error('恢复记录所属窗口已变化');
      const store = await this.ensureLocalPreferences();
      if (generation !== this.contextGeneration) throw new Error('恢复记录所属窗口已变化');
      const raw = await store.get(LOCAL_RESTORE_JOURNAL_KEY, '');
      if (generation !== this.contextGeneration) throw new Error('恢复记录所属窗口已变化');
      if (raw === '') return;
      if (typeof raw !== 'string') throw new Error('恢复记录无效');
      const prior = JSON.parse(raw) as WebDavRestoreJournal;
      this.validateRestoreJournal(prior);
      if (prior.operationId !== operationId) throw new Error('恢复记录已被替换');
      try { await store.delete(LOCAL_RESTORE_JOURNAL_KEY); await store.flush(); }
      catch (error) { this.localPreferencesNeedsReload = true; throw error; }
    });
    this.localModeWriteTail = next.catch((): void => {});
    return next;
  }

  private validateRestoreJournal(value: WebDavRestoreJournal): void {
    if (value.version !== 1 || typeof value.operationId !== 'string' || value.operationId.length === 0 ||
      value.operationId.length > 128 || /[\u0000-\u001f\u007f]/.test(value.operationId) ||
      typeof value.checksum !== 'string' || !/^[0-9a-f]{64}$/.test(value.checksum)) throw new Error('恢复记录无效');
  }

  private async ensureLocalPreferences(): Promise<preferences.Preferences> {
    const context = this.context;
    if (context === undefined) throw new Error('本机配置尚未就绪，请重试');
    const generation = this.contextGeneration;
    if (this.localPreferencesNeedsReload) {
      this.localPreferences = undefined;
      const reloaded = await reloadHostPreferences(context, LOCAL_PREFERENCES_NAME);
      if (generation !== this.contextGeneration) throw new Error('本机配置所属窗口已变化，请重试');
      this.localPreferencesNeedsReload = false;
      this.localPreferences = reloaded;
      return this.localPreferences;
    }
    if (this.localPreferences !== undefined) return this.localPreferences;
    const store = await openHostPreferences(context, LOCAL_PREFERENCES_NAME);
    if (generation !== this.contextGeneration) throw new Error('本机配置所属窗口已变化，请重试');
    this.localPreferences = store;
    return this.localPreferences;
  }

  /** Serialized read-back; never replays a save or guesses a lost ACK. */
  loadSerialized(): Promise<StoredWebDavConfig | null> {
    const path = this.intentPath(), generation = this.contextGeneration;
    return WebDavCredentialStore.writeTail.then(async (): Promise<StoredWebDavConfig | null> => {
      const state = await this.loadState(undefined, path);
      this.assertAdmission((): boolean => generation === this.contextGeneration); return state.config;
    });
  }

  /** One atomic read of config plus its qualified commit identity. */
  loadSerializedState(): Promise<StoredWebDavState> {
    const path = this.intentPath(), generation = this.contextGeneration;
    return WebDavCredentialStore.writeTail.then(async (): Promise<StoredWebDavState> => {
      const state = await this.loadState(undefined, path);
      this.assertAdmission((): boolean => generation === this.contextGeneration); return state;
    });
  }

  /** Exact receipt query. Matching fields, old envelopes and absence prove no
   * specific save; this query never writes or migrates local preferences. */
  hasSaveReceipt(operationId: string): Promise<boolean> {
    this.validateSaveOperationId(operationId);
    const path = this.intentPath(), generation = this.contextGeneration;
    return WebDavCredentialStore.writeTail.then(async (): Promise<boolean> => {
      if (await this.readConfigIntent(path) !== undefined) return false;
      const state = await this.loadState(undefined, path);
      this.assertAdmission((): boolean => generation === this.contextGeneration);
      return state.config !== null && state.saveOperationId === operationId;
    });
  }

  /** One exact intent survives preparation, dispatch and cleanup ACK loss. */
  save(config: StoredWebDavConfig, evidence?: ReaderWriteEvidence, admitted?: () => boolean,
    operationId?: string): Promise<void> {
    const normalized = this.normalize(config), identity = operationId ?? util.generateRandomUUID(true);
    this.validateSaveOperationId(identity);
    const path = this.intentPath(), generation = this.contextGeneration;
    const current = (): boolean => generation === this.contextGeneration && (admitted === undefined || admitted());
    const next = WebDavCredentialStore.writeTail.then(async (): Promise<void> => {
      this.assertAdmission(current);
      await this.loadBookshelfViewMode();
      this.assertAdmission(current);
      let existingIntent: WebDavConfigIntent | undefined = undefined;
      try {
        existingIntent = await this.readConfigIntent(path);
      } catch (error) {
        if (!this.isRecoverableFormatError(error)) throw error;
        this.logLoadFailure('save_corrupt_intent', this.errorMessage(error));
        WebDavCredentialStore.warmPath = path;
        WebDavCredentialStore.warmIntent = undefined;
      }
      if (existingIntent !== undefined) throw new Error('WebDAV previous configuration intent must be reconciled');
      const payloadHash = await this.configHash(normalized);
      this.validatePayloadCapacity(normalized, identity, payloadHash);
      const headResult = await this.readConfigHeadAllowingCorrupt(path, 'save_corrupt_head');
      const head = headResult.head;
      const existingResult = await this.loadStateAllowingCorrupt(undefined, path, 'save_corrupt_existing');
      const existing = existingResult.state;
      const corruptExisting = existingResult.corrupt;
      if (existing.saveOperationId === identity) {
        if (existing.savePayloadHash !== payloadHash) throw new Error('WebDAV configuration identity has different original payload');
        return;
      }
      let aliasOccupied = false;
      try {
        aliasOccupied = (await this.loadState(this.configRecordAlias(identity), path)).config !== null;
      } catch (error) {
        if (!this.isRecoverableFormatError(error)) throw error;
        aliasOccupied = true;
      }
      if (aliasOccupied) throw new Error('WebDAV save identity already has a different historical record');
      this.assertAdmission(current);
      const intent: WebDavConfigIntent = { version: 1, operationId: identity, payloadHash,
        previousOperationId: head?.operationId, previousPayloadHash: head?.payloadHash,
        previousWasLegacy: head === undefined && (existing.config !== null || corruptExisting), phase: 'prepared' };
      WebDavCredentialStore.activeConfig = true;
      try {
        await this.writeConfigIntent(intent, evidence, path);
        this.assertAdmission(current);
        await this.persist(normalized, evidence, identity, payloadHash, this.configRecordAlias(identity));
        this.assertAdmission(current);
        await this.writeConfigIntent({ ...intent, phase: 'mayDispatch' }, evidence, path);
        this.assertAdmission(current);
        await this.writeConfigHead(intent, evidence, path, current);
        await this.finishConfigIntent(intent, evidence, path, current);
      } finally { WebDavCredentialStore.activeConfig = false; }
    });
    WebDavCredentialStore.writeTail = next.catch((): void => {});
    return next;
  }

  /** Only exact current secure receipt qualifies cleanup. Old or absent
   * envelopes never confirm the original pending operation. */
  reconcileConfigIntent(admitted?: () => boolean): Promise<WebDavConfigIntent | undefined> {
    const path = this.intentPath(), generation = this.contextGeneration;
    const current = (): boolean => generation === this.contextGeneration && (admitted === undefined || admitted());
    const next = WebDavCredentialStore.writeTail.then(async (): Promise<WebDavConfigIntent | undefined> => {
      this.assertAdmission(current);
      const intent = await this.readConfigIntent(path);
      if (intent === undefined) return undefined;
      const currentState = (await this.loadStateAllowingCorrupt(undefined, path, 'reconcile_corrupt_state')).state;
      if (this.matchesConfigIntent(currentState, intent)) { await this.finishConfigIntent(intent, undefined, path, current); return undefined; }
      return { ...intent };
    });
    WebDavCredentialStore.writeTail = next.then((): void => {}, (): void => {});
    return next;
  }

  /** Explicit continuation only creates/qualifies the immutable original UUID
   * record and commits its exact head. No changed DTO or automatic replay. */
  continueConfigIntent(operationId: string, evidence?: ReaderWriteEvidence,
    admitted?: () => boolean, originalConfig?: StoredWebDavConfig): Promise<void> {
    this.validateSaveOperationId(operationId);
    const path = this.intentPath(), generation = this.contextGeneration;
    const current = (): boolean => generation === this.contextGeneration && (admitted === undefined || admitted());
    const next = WebDavCredentialStore.writeTail.then(async (): Promise<void> => {
      this.assertAdmission(current);
      const intent = await this.readConfigIntent(path);
      if (intent === undefined || intent.operationId !== operationId) throw new Error('WebDAV original configuration identity unavailable');
      const currentState = (await this.loadStateAllowingCorrupt(undefined, path, 'continue_corrupt_state')).state;
      if (this.matchesConfigIntent(currentState, intent)) { await this.finishConfigIntent(intent, evidence, path, current); return; }
      let pending = await this.loadState(this.configRecordAlias(intent.operationId));
      if (pending.config === null) {
        if (originalConfig === undefined) throw new Error('WebDAV original secure payload unavailable; re-enter original configuration');
        const original = this.normalize(originalConfig);
        if (await this.configHash(original) !== intent.payloadHash) throw new Error('WebDAV original configuration input differs; original intent retained');
        this.validatePayloadCapacity(original, intent.operationId, intent.payloadHash);
        this.assertAdmission(current);
        await this.writeConfigIntent(intent, evidence, path);
        this.assertAdmission(current);
        await this.persist(original, evidence, intent.operationId, intent.payloadHash, this.configRecordAlias(intent.operationId), true);
        pending = await this.loadState(this.configRecordAlias(intent.operationId));
      }
      if (!this.matchesConfigIntent(pending, intent) || pending.config === null) throw new Error('WebDAV original secure payload binding invalid; original intent retained');
      this.assertAdmission(current);
      WebDavCredentialStore.activeConfig = true;
      try {
        await this.writeConfigIntent({ ...intent, phase: 'mayDispatch' }, evidence, path);
        this.assertAdmission(current);
        await this.writeConfigHead(intent, evidence, path, current);
        await this.finishConfigIntent(intent, evidence, path, current);
      } finally { WebDavCredentialStore.activeConfig = false; }
    });
    WebDavCredentialStore.writeTail = next.catch((): void => {});
    return next;
  }

  loadConfigIntent(): Promise<WebDavConfigIntent | undefined> {
    const path = this.intentPath(), generation = this.contextGeneration;
    return WebDavCredentialStore.writeTail.then(async (): Promise<WebDavConfigIntent | undefined> => {
      const intent = await this.readConfigIntent(path);
      this.assertAdmission((): boolean => generation === this.contextGeneration); return intent === undefined ? undefined : { ...intent };
    });
  }

  canContinueConfigIntent(operationId: string): Promise<boolean> {
    const path = this.intentPath(), generation = this.contextGeneration;
    return WebDavCredentialStore.writeTail.then(async (): Promise<boolean> => {
      const intent = await this.readConfigIntent(path);
      const qualified = intent?.operationId === operationId && this.matchesConfigIntent(await this.loadState(this.configRecordAlias(intent.operationId), path), intent);
      this.assertAdmission((): boolean => generation === this.contextGeneration); return qualified;
    });
  }

  async requireConfigSettled(): Promise<void> {
    if (WebDavCredentialStore.activeConfig || await this.loadConfigIntent() !== undefined) throw new Error('WebDAV original configuration intent remains unresolved');
  }

  private assertAdmission(admitted?: () => boolean): void {
    if (admitted !== undefined && !admitted()) throw new Error('WebDAV configuration owner retired before dispatch');
  }
  private matchesConfigIntent(state: StoredWebDavState, intent: { operationId: string; payloadHash: string }): boolean {
    return state.config !== null && state.saveOperationId === intent.operationId && state.savePayloadHash === intent.payloadHash;
  }
  private intentPath(): string {
    if (this.context === undefined || typeof this.context.filesDir !== 'string' || this.context.filesDir.length === 0) throw new Error('WebDAV local intent context unavailable');
    return readerHostFilesDirectory(this.context.filesDir) + '/' + CONFIG_INTENT_FILE;
  }
  private async readConfigIntent(path: string = this.intentPath()): Promise<WebDavConfigIntent | undefined> {
    let raw: string;
    try {
      raw = await fileIo.readText(path);
    } catch (error) {
      if ((error as Record<string, unknown>)['code'] === 13900002) {
        raw = '';
      } else {
        throw new Error('WebDAV original intent cannot be read; retained');
      }
    }
    let disk: WebDavConfigIntent | undefined;
    if (raw !== '') {
      try {
        if (raw.length > 512) throw new Error('WebDAV fixed intent metadata exceeds format capacity');
        try {
          disk = JSON.parse(raw) as WebDavConfigIntent;
        } catch (_) {
          throw new Error('WebDAV original intent format invalid');
        }
        this.validateConfigIntent(disk);
      } catch (error) {
        if (!this.isRecoverableFormatError(error)) throw error;
        const detail = this.errorMessage(error);
        hilog.warn(0x5244, 'Reader', 'WebDavCredentialStore quarantined corrupt config intent: %{public}s', detail);
        this.logLoadFailure('corrupt_config_intent', detail);
        disk = undefined;
        if (WebDavCredentialStore.warmPath === path) {
          WebDavCredentialStore.warmIntent = undefined;
        }
        try {
          await fileIo.rename(path, `${path}.corrupt.${Date.now()}`);
        } catch (_) {
          await replaceReaderAtomicSnapshot(path, path.substring(0, path.lastIndexOf('/')), '');
        }
      }
    }
    const warm = WebDavCredentialStore.warmPath === path ? WebDavCredentialStore.warmIntent : undefined;
    if (warm !== undefined && disk !== undefined && (warm.operationId !== disk.operationId || warm.payloadHash !== disk.payloadHash)) throw new Error('WebDAV original intent identity conflict; retained');
    const intent = warm ?? disk;
    WebDavCredentialStore.warmPath = path; WebDavCredentialStore.warmIntent = intent;
    return intent;
  }
  private validateConfigIntent(value: WebDavConfigIntent): void {
    if (value?.version !== 1 || (value.phase !== 'prepared' && value.phase !== 'mayDispatch' && value.phase !== 'confirmed') ||
      typeof value.payloadHash !== 'string' || !/^[0-9a-f]{64}$/.test(value.payloadHash)) throw new Error('WebDAV original intent binding invalid');
    this.validateSaveOperationId(value.operationId);
    if (value.previousOperationId !== undefined) { this.validateSaveOperationId(value.previousOperationId); if (typeof value.previousPayloadHash !== 'string' || !/^[0-9a-f]{64}$/.test(value.previousPayloadHash)) throw new Error('WebDAV previous immutable binding invalid'); }
    if (value.previousPayloadHash !== undefined && value.previousOperationId === undefined ||
      value.previousWasLegacy !== undefined && typeof value.previousWasLegacy !== 'boolean' ||
      value.previousWasLegacy === true && value.previousOperationId !== undefined) throw new Error('WebDAV previous/legacy binding invalid');
  }
  private async writeConfigIntent(intent: WebDavConfigIntent, evidence?: ReaderWriteEvidence, path: string = this.intentPath()): Promise<void> { this.validateConfigIntent(intent);
    evidence?.dispatched();
    await replaceReaderAtomicSnapshot(path, path.substring(0, path.lastIndexOf('/')), JSON.stringify(intent)); evidence?.confirmed();
    WebDavCredentialStore.warmPath = path; WebDavCredentialStore.warmIntent = intent;
  }
  private async finishConfigIntent(intent: WebDavConfigIntent, evidence?: ReaderWriteEvidence, path: string = this.intentPath(), admitted?: () => boolean): Promise<void> {
    const live = await this.readConfigIntent(path);
    if (live === undefined || live.operationId !== intent.operationId || live.payloadHash !== intent.payloadHash ||
      !this.matchesConfigIntent(await this.loadState(undefined, path), intent)) throw new Error('WebDAV original save receipt not qualified');
    this.assertAdmission(admitted);
    await this.writeConfigIntent({ ...intent, phase: 'confirmed' }, evidence, path);
    // Re-establish current head durability before releasing the original barrier.
    // An old native add/remove can only touch its own opaque UUID alias.
    this.assertAdmission(admitted);
    await this.writeConfigHead(intent, evidence, path, admitted);
    if (intent.previousOperationId !== undefined) {
      if (intent.previousOperationId === intent.operationId) throw new Error('WebDAV previous configuration identity conflict');
      let previous: StoredWebDavState = { config: null };
      let corruptPrevious = false;
      try {
        previous = await this.loadState(this.configRecordAlias(intent.previousOperationId));
      } catch (error) {
        if (!this.isRecoverableFormatError(error)) throw error;
        corruptPrevious = true;
        this.logLoadFailure('finish_previous_corrupt', this.errorMessage(error));
      }
      if (!corruptPrevious && previous.config !== null && (previous.saveOperationId !== intent.previousOperationId || previous.savePayloadHash !== intent.previousPayloadHash)) throw new Error('WebDAV previous immutable configuration changed');
      this.assertAdmission(admitted);
      if (corruptPrevious || previous.config !== null) await this.remove(evidence, this.configRecordAlias(intent.previousOperationId));
    }
    this.assertAdmission(admitted);
    if (intent.previousWasLegacy === true) {
      let legacyPresent = false;
      let corruptLegacy = false;
      try {
        legacyPresent = (await this.loadState(ASSET_ALIAS, path)).config !== null;
      } catch (error) {
        if (!this.isRecoverableFormatError(error)) throw error;
        corruptLegacy = true;
        this.logLoadFailure('finish_legacy_corrupt', this.errorMessage(error));
      }
      if (corruptLegacy || legacyPresent) await this.remove(evidence, ASSET_ALIAS);
    }
    this.assertAdmission(admitted);
    evidence?.dispatched();
    await replaceReaderAtomicSnapshot(path, path.substring(0, path.lastIndexOf('/')), ''); evidence?.confirmed();
    if (WebDavCredentialStore.warmPath !== path || WebDavCredentialStore.warmIntent?.operationId !== intent.operationId) throw new Error('WebDAV original cleanup identity retired');
    WebDavCredentialStore.warmIntent = undefined;
  }
  private configRecordAlias(operationId: string): string {
    this.validateSaveOperationId(operationId); return CONFIG_RECORD_PREFIX + operationId;
  }
  private async loadStateAllowingCorrupt(alias: string | undefined, path: string, tag: string): Promise<{ state: StoredWebDavState; corrupt: boolean }> {
    try {
      return { state: await this.loadState(alias, path), corrupt: false };
    } catch (error) {
      if (!this.isRecoverableFormatError(error)) throw error;
      this.logLoadFailure(tag, this.errorMessage(error));
      return { state: { config: null }, corrupt: true };
    }
  }
  private async readConfigHeadAllowingCorrupt(intentPath: string, tag: string): Promise<{ head: WebDavConfigHead | null | undefined; corrupt: boolean }> {
    try {
      return { head: await this.readConfigHead(intentPath), corrupt: false };
    } catch (error) {
      if (!this.isRecoverableFormatError(error)) throw error;
      this.logLoadFailure(tag, this.errorMessage(error));
      return { head: undefined, corrupt: true };
    }
  }
  private async readConfigHead(intentPath: string = this.intentPath()): Promise<WebDavConfigHead | null | undefined> {
    const path = intentPath.replace(CONFIG_INTENT_FILE, CONFIG_HEAD_FILE);
    let raw: string;
    try { raw = await fileIo.readText(path); }
    catch (error) { if ((error as Record<string, unknown>)['code'] === 13900002) return undefined; throw new Error('WebDAV current configuration head cannot be read'); }
    if (raw.length > 256) throw new Error('WebDAV current configuration head invalid');
    const value = JSON.parse(raw) as WebDavConfigHead & { cleared?: boolean };
    if (value?.version === 1 && value.cleared === true && value.operationId === undefined && value.payloadHash === undefined) return null;
    if (value?.version !== 1 || typeof value.payloadHash !== 'string' || !/^[0-9a-f]{64}$/.test(value.payloadHash)) throw new Error('WebDAV current configuration head binding invalid');
    this.validateSaveOperationId(value.operationId); return value;
  }
  private async writeConfigHead(intent: WebDavConfigIntent, evidence?: ReaderWriteEvidence, intentPath: string = this.intentPath(), admitted?: () => boolean): Promise<void> {
    const live = await this.readConfigIntent(intentPath);
    if (live?.operationId !== intent.operationId || live.payloadHash !== intent.payloadHash) throw new Error('WebDAV original head update identity changed');
    const headResult = await this.readConfigHeadAllowingCorrupt(intentPath, 'write_head_corrupt_prior');
    const head = headResult.head;
    const corruptHead = headResult.corrupt;
    if (!(corruptHead && intent.previousOperationId === undefined) && head?.operationId !== intent.operationId) {
      if (intent.previousOperationId !== undefined && (head?.operationId !== intent.previousOperationId || head?.payloadHash !== intent.previousPayloadHash) ||
        intent.previousOperationId === undefined && head !== undefined && head !== null ||
        intent.previousWasLegacy === true && head !== undefined) throw new Error('WebDAV current head moved beyond original configuration');
    }
    const record = await this.loadState(this.configRecordAlias(intent.operationId));
    if (!this.matchesConfigIntent(record, intent)) throw new Error('WebDAV immutable original payload not qualified');
    const path = intentPath.replace(CONFIG_INTENT_FILE, CONFIG_HEAD_FILE);
    this.assertAdmission(admitted);
    evidence?.dispatched();
    await replaceReaderAtomicSnapshot(path, path.substring(0, path.lastIndexOf('/')), JSON.stringify({ version: 1, operationId: intent.operationId, payloadHash: intent.payloadHash }));
    evidence?.confirmed();
  }

  private async configHash(config: StoredWebDavConfig, allowEmptyBackupPassword: boolean = false): Promise<string> {
    const digest = cryptoFramework.createMd('SHA256');
    await digest.update({ data: this.utf8(JSON.stringify(this.normalize(config, allowEmptyBackupPassword))) });
    const output = await digest.digest(); let hex = '';
    for (let index = 0; index < output.data.length; index += 1) hex += output.data[index].toString(16).padStart(2, '0');
    return hex;
  }
  private validatePayloadCapacity(config: StoredWebDavConfig, operationId: string, payloadHash: string): void {
    if (this.utf8(JSON.stringify({ formatVersion: FORMAT_VERSION, config, saveOperationId: operationId, savePayloadHash: payloadHash })).length > MAX_CONFIG_BYTES) throw new Error(`WebDAV secure configuration exceeds ${MAX_CONFIG_BYTES} bytes`);
  }

  clear(evidence?: ReaderWriteEvidence, admitted?: () => boolean): Promise<void> {
    const next = WebDavCredentialStore.writeTail.catch((): void => {}).then(async (): Promise<void> => {
      if (admitted !== undefined && !admitted()) throw new Error('WebDAV configuration owner retired before dispatch');
      await this.loadBookshelfViewMode();
      if (admitted !== undefined && !admitted()) throw new Error('WebDAV configuration owner retired before dispatch');
      if (await this.readConfigIntent() !== undefined) throw new Error('WebDAV original configuration intent remains unresolved');
      const headResult = await this.readConfigHeadAllowingCorrupt(this.intentPath(), 'clear_corrupt_head');
      const head = headResult.head;
      if (headResult.corrupt || (head !== undefined && head !== null)) {
        const path = this.intentPath().replace(CONFIG_INTENT_FILE, CONFIG_HEAD_FILE);
        evidence?.dispatched();
        await replaceReaderAtomicSnapshot(path, path.substring(0, path.lastIndexOf('/')), JSON.stringify({ version: 1, cleared: true })); evidence?.confirmed();
        if (head !== undefined && head !== null) {
          await this.remove(evidence, this.configRecordAlias(head.operationId));
        } else {
          await this.remove(evidence);
        }
      } else await this.remove(evidence);
    });
    WebDavCredentialStore.writeTail = next.catch((): void => {});
    return next;
  }

  private async queryRawSecret(alias: string): Promise<Uint8Array | undefined> {
    const query = new Map<asset.Tag, asset.Value>();
    query.set(asset.Tag.ALIAS, this.assetAlias(alias));
    query.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL);
    let records: Array<asset.AssetMap>;
    try {
      records = await asset.query(query);
    } catch (error) {
      if (this.errorCode(error) === asset.ErrorCode.NOT_FOUND) return undefined;
      throw new Error(`WebDAV secure configuration cannot be read: ${this.errorMessage(error)}`);
    }
    if (records.length === 0) return undefined;
    const secret = records[0].get(asset.Tag.SECRET);
    if (!(secret instanceof Uint8Array)) throw new Error('WebDAV secure configuration has no secret payload');
    return secret;
  }

  private async addAssetSecret(alias: string, payload: Uint8Array): Promise<void> {
    const attributes = new Map<asset.Tag, asset.Value>();
    attributes.set(asset.Tag.ALIAS, this.assetAlias(alias));
    attributes.set(asset.Tag.SECRET, payload);
    attributes.set(asset.Tag.ACCESSIBILITY, asset.Accessibility.DEVICE_POWERED_ON);
    attributes.set(asset.Tag.CONFLICT_RESOLUTION, asset.ConflictResolution.THROW_ERROR);
    await asset.add(attributes);
  }

  private bytesToHexChunks(bytes: Uint8Array): Uint8Array[] {
    const chunks: Uint8Array[] = [];
    for (let offset = 0; offset < bytes.length; offset += ASSET_CHUNK_RAW_BYTES) {
      const end = Math.min(bytes.length, offset + ASSET_CHUNK_RAW_BYTES);
      let hex = '';
      for (let i = offset; i < end; i += 1) hex += bytes[i].toString(16).padStart(2, '0');
      chunks.push(this.utf8(hex));
    }
    return chunks;
  }

  private hexToBytes(hex: string): Uint8Array {
    if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex)) {
      throw new Error('WebDAV secure configuration chunk encoding is invalid');
    }
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i += 1) {
      out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  private async persist(config: StoredWebDavConfig, evidence?: ReaderWriteEvidence, operationId?: string, payloadHash?: string, alias: string = ASSET_ALIAS, qualifyExisting: boolean = false): Promise<void> {
    const payload = this.utf8(JSON.stringify({ formatVersion: FORMAT_VERSION, config, saveOperationId: operationId, savePayloadHash: payloadHash }));
    if (payload.length > MAX_CONFIG_BYTES) {
      throw new Error(`WebDAV secure configuration exceeds ${MAX_CONFIG_BYTES} bytes`);
    }
    try {
      evidence?.dispatched();
      if (payload.length <= ASSET_SECRET_MAX_BYTES) {
        await this.addAssetSecret(alias, payload);
      } else {
        const chunks = this.bytesToHexChunks(payload);
        for (let i = 0; i < chunks.length; i += 1) {
          await this.addAssetSecret(`${alias}.chunk.${i}`, chunks[i]);
        }
        const manifest = this.utf8(JSON.stringify({ chunkedPayload: true, chunkCount: chunks.length }));
        await this.addAssetSecret(alias, manifest);
      }
      evidence?.confirmed();
    } catch (error) {
      if (qualifyExisting && this.errorCode(error) === asset.ErrorCode.DUPLICATED && operationId !== undefined && payloadHash !== undefined &&
        this.matchesConfigIntent(await this.loadState(alias), { operationId, payloadHash })) { return; }
      throw new Error(`WebDAV secure configuration cannot be written: ${this.errorMessage(error)}`);
    }
  }

  private async remove(evidence?: ReaderWriteEvidence, alias: string = ASSET_ALIAS): Promise<void> {
    let chunkCount = 0;
    try {
      const existing = await this.queryRawSecret(alias);
      if (existing !== undefined) {
        const parsed = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(existing)) as { chunkedPayload?: boolean; chunkCount?: unknown };
        if (parsed?.chunkedPayload === true && typeof parsed.chunkCount === 'number' && Number.isSafeInteger(parsed.chunkCount)) {
          chunkCount = parsed.chunkCount;
        }
      }
    } catch (_) { /* Best-effort chunk discovery before remove. */ }
    const query = new Map<asset.Tag, asset.Value>();
    query.set(asset.Tag.ALIAS, this.assetAlias(alias));
    try {
      evidence?.dispatched();
      await asset.remove(query);
      for (let i = 0; i < chunkCount; i += 1) {
        const cq = new Map<asset.Tag, asset.Value>();
        cq.set(asset.Tag.ALIAS, this.assetAlias(`${alias}.chunk.${i}`));
        try { await asset.remove(cq); } catch (chunkErr) {
          if (this.errorCode(chunkErr) !== asset.ErrorCode.NOT_FOUND) throw chunkErr;
        }
      }
      evidence?.confirmed();
    } catch (error) {
      if (this.errorCode(error) !== asset.ErrorCode.NOT_FOUND) {
        throw new Error(`WebDAV secure configuration cannot be cleared: ${this.errorMessage(error)}`);
      }
      evidence?.confirmed();
    }
  }

  private validateSaveOperationId(operationId: string): void {
    if (typeof operationId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(operationId)) {
      throw new Error('WebDAV secure configuration receipt identity is invalid');
    }
  }

  private assetAlias(alias: string): Uint8Array {
    if (WebDavCredentialStore.assetScope === undefined) WebDavCredentialStore.assetScope = null;
    const scope = WebDavCredentialStore.assetScope;
    return this.utf8(scope === null ? alias : `reader.public-fixture.${scope}/${alias}`);
  }

  private normalize(config: StoredWebDavConfig, allowEmptyBackupPassword: boolean = false): StoredWebDavConfig {
    const normalized: StoredWebDavConfig = {
      url: this.field(config.url, 'server URL'),
      user: this.field(config.user, 'user', true),
      password: this.field(config.password, 'password', true, false),
      backupPassword: this.field(config.backupPassword, 'backup password', allowEmptyBackupPassword, false),
      directory: this.field(config.directory, 'directory'),
    };
    if (config.allowInsecureTls === true) {
      normalized.allowInsecureTls = true;
    } else if (config.allowInsecureTls !== undefined && typeof config.allowInsecureTls !== 'boolean') {
      throw new Error('WebDAV allowInsecureTls must be a boolean');
    }
    if ((normalized.user.length === 0) !== (normalized.password.length === 0)) {
      throw new Error('WebDAV user and password must either both be set or both be empty');
    }
    return normalized;
  }

  private field(value: string, name: string, emptyAllowed: boolean = false, trimValue: boolean = true): string {
    if (typeof value !== 'string') {
      throw new Error(`WebDAV ${name} must be a string`);
    }
    const normalized = trimValue ? value.trim() : value;
    if (!emptyAllowed && normalized.length === 0) {
      throw new Error(`WebDAV ${name} must not be empty`);
    }
    if (normalized.length > MAX_FIELD_LENGTH || this.hasControl(normalized)) {
      throw new Error(`WebDAV ${name} is invalid`);
    }
    return normalized;
  }

  private isConfig(value: unknown, allowEmptyBackupPassword: boolean = false): boolean {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return false;
    }
    try {
      this.normalize(value as StoredWebDavConfig, allowEmptyBackupPassword);
      return true;
    } catch (_) {
      return false;
    }
  }

  private isRecoverableFormatError(error: unknown): boolean {
    if (error instanceof SyntaxError) return true;
    const message = this.errorMessage(error);
    return message.startsWith('WebDAV current immutable configuration binding invalid') ||
      message.startsWith('WebDAV secure configuration has ') ||
      message.startsWith('WebDAV secure configuration is invalid') ||
      message.startsWith('WebDAV secure payload binding is invalid') ||
      message.startsWith('WebDAV secure configuration receipt identity is invalid') ||
      message.startsWith('WebDAV current configuration head invalid') ||
      message.startsWith('WebDAV current configuration head binding invalid') ||
      message.startsWith('WebDAV fixed intent metadata exceeds format capacity') ||
      message.startsWith('WebDAV original intent format invalid') ||
      message.startsWith('WebDAV original intent binding invalid') ||
      message.startsWith('WebDAV previous immutable binding invalid') ||
      message.startsWith('WebDAV previous/legacy binding invalid');
  }

  private hasControl(value: string): boolean {
    for (let index = 0; index < value.length; index += 1) {
      if (value.charCodeAt(index) < 0x20 || value.charCodeAt(index) === 0x7f) {
        return true;
      }
    }
    return false;
  }

  private utf8(value: string): Uint8Array {
    return new util.TextEncoder('utf-8').encodeInto(value);
  }

  private errorCode(error: unknown): number | null {
    if (error !== null && typeof error === 'object') {
      const code = (error as Record<string, unknown>)['code'];
      return typeof code === 'number' ? code : null;
    }
    return null;
  }

  private errorMessage(error: unknown): string {
    return errorMessageOf(error);
  }
}
