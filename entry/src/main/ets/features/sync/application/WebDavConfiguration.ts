import { hilog } from '@kit.PerformanceAnalysisKit';
import common from '@ohos.app.ability.common';
import fileIo from '@ohos.file.fs';
import cryptoFramework from '@ohos.security.cryptoFramework';
import util from '@ohos.util';
import { replaceReaderAtomicSnapshot } from '../../../app/ReaderAtomicSnapshotFile';
import preferences from '@ohos.data.preferences';
import { WebDavCredentialStore, WebDavRecordFormatError, type StoredWebDavConfig, type WebDavAssetEnvelope,
  webDavUtf8 } from './WebDavCredentialStore';
export type { StoredWebDavConfig } from './WebDavCredentialStore';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { DEFAULT_BOOKSHELF_VIEW } from '../../../common/BookshelfViewMode.ts';
import {
  archiveLegacyFileRestoreAnchor,
  clearPreferencesRestoreAnchor,
  readLegacyFileRestoreAnchor,
  readPreferencesRestoreAnchor,
  retireLegacyFileRestoreAnchor,
  RESTORE_ANCHOR_PREFERENCES_KEY,
  writePreferencesRestoreAnchor,
  type WebDavRestoreAnchor,
} from './WebDavRestoreAnchor';
import { readerHostFilesDirectory, readerHostPreferencesName, READER_PUBLIC_FIXTURE_IDS,
  type ReaderPublicFixtureId, type ReaderPublicFixtureScope } from '../../../common/diagnostics/ReaderPublicFixtureScope';

const ASSET_ALIAS = 'reader.webdav.config.v2';
const CONFIG_RECORD_PREFIX = 'reader.webdav.config-save.';
const CONFIG_HEAD_FILE = 'reader-webdav-config-head-v1.json';
const CONFIG_INTENT_FILE = 'reader-webdav-config-intent-v1.json';
const FORMAT_VERSION = 2;
const MAX_CONFIG_BYTES = 64 * 1024;
const MAX_FIELD_LENGTH = 4096;
const LOCAL_PREFERENCES_NAME = 'reader_webdav_local_v1';
const LOCAL_VIEW_MODE_KEY = 'bookshelfViewMode';
const LOCAL_MIGRATION_KEY = 'bookshelfConfigVersion';
const LOCAL_CONFIG_VERSION = 1;
const LOCAL_RESTORE_JOURNAL_KEY = RESTORE_ANCHOR_PREFERENCES_KEY;
const LOCAL_BACKUP_JOURNAL_KEY = 'webdavBackupJournal';

export interface WebDavBackupJournal {
  version: number;
  operationId: string;
  phase: 'prepared' | 'mayDispatch';
  configSaveOperationId?: string;
}

export type WebDavRestoreJournal = WebDavRestoreAnchor;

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
interface HeadShape { version?: number; cleared?: boolean; operationId?: string; payloadHash?: string; previousOperationId?: string; }
interface ConfigBinding { operationId: string; payloadHash: string; }
interface FormatRead<T> { value: T; corrupt: boolean; }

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
export class WebDavJournalCorruptError extends Error {
  constructor(message: string = 'WebDAV 同步记录已损坏并隔离，请核对后再试') {
    super(message);
    this.name = 'WebDavJournalCorruptError';
  }
}

export class WebDavConfiguration {
  static readonly instance: WebDavConfiguration = new WebDavConfiguration();

  private readonly credentials: WebDavCredentialStore = new WebDavCredentialStore((alias: string): string => {
    if (this.assetScope === undefined) this.assetScope = null;
    return this.assetScope === null ? alias : `reader.public-fixture.${this.assetScope}/${alias}`;
  });

  private assetScope: ReaderPublicFixtureId | null | undefined;
  private readonly configLane: AsyncSerialLane = new AsyncSerialLane();
  private warmIntent: WebDavConfigIntent | undefined;
  private warmPath: string = '';
  private activeConfig: boolean = false;
  private readonly localLane: AsyncSerialLane = new AsyncSerialLane();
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
    if (this.assetScope !== undefined && this.assetScope !== scope) {
      throw new Error('WebDAV cannot change its data scope in a live process');
    }
    this.assetScope = scope;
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
        throw new WebDavRecordFormatError('WebDAV current immutable configuration binding invalid');
      }
      return state;
    }
    const envelope = await this.credentials.read(alias);
    if (envelope === undefined) return { config: null };
    const config = envelope.config;
    if (envelope.formatVersion !== FORMAT_VERSION || config === null || typeof config !== 'object' || Array.isArray(config)) {
      throw new WebDavRecordFormatError('WebDAV secure configuration has an unsupported format');
    }
    let normalized: StoredWebDavConfig;
    try { normalized = this.normalize(config, true); } catch (_) {
      throw new WebDavRecordFormatError('WebDAV secure configuration has an unsupported format');
    }
    if (envelope.saveOperationId !== undefined) this.validateSaveOperationId(envelope.saveOperationId);
    if (envelope.savePayloadHash !== undefined &&
      envelope.savePayloadHash !== await this.configHash(normalized)) {
      throw new WebDavRecordFormatError('WebDAV secure payload binding is invalid');
    }
    const loaded: StoredWebDavConfig = { url: config.url, user: config.user, password: config.password,
      backupPassword: config.backupPassword, directory: config.directory, bookshelfViewMode: config.bookshelfViewMode };
    if (config.allowInsecureTls === true) loaded.allowInsecureTls = true;
    return { saveOperationId: envelope.saveOperationId, savePayloadHash: envelope.savePayloadHash, config: loaded };
  }

  /** Reuse the current context's acknowledged choice after startup/recovery.
   * Pending writes must take the serialized read path on a route remount. */
  currentBookshelfViewMode(): 'cover' | 'list' | undefined {
    return this.pendingBookshelfModeWrites === 0 ? this.confirmedBookshelfMode : undefined;
  }

  bookshelfModeContextGeneration(): number { return this.contextGeneration; }

  loadBookshelfViewMode(allowMigration: boolean = true): Promise<'cover' | 'list'> {
    const generation = this.contextGeneration;
    return this.localLane.enqueue(async (): Promise<'cover' | 'list'> => {
      try {
        if (generation !== this.contextGeneration) throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
        const mode = await this.readOrMigrateViewMode(allowMigration);
        if (generation !== this.contextGeneration) throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
        this.confirmedBookshelfMode = mode;
        return mode;
      } catch (error) {
        if (generation === this.contextGeneration) this.confirmedBookshelfMode = undefined;
        throw error;
      }
    });
  }

  /** One serialized non-secret authority; credential edits never mirror mode. */
  saveBookshelfViewMode(mode: 'cover' | 'list', restoreOperationId?: string,
    observation?: ReaderWriteEvidence, isCurrent: () => boolean = (): boolean => true): Promise<void> {
    const generation = this.contextGeneration;
    this.pendingBookshelfModeWrites += 1;
    return this.localLane.enqueue(async (): Promise<void> => {
      if (generation !== this.contextGeneration || !isCurrent()) throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
      await this.readOrMigrateViewMode();
      if (generation !== this.contextGeneration || !isCurrent()) throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
      const store = await this.ensureLocalPreferences();
      const journal = await this.readRestoreAnchor(store);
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
        this.logLoadFailure('view_mode_migration_fallback', errorMessageOf(error));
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

  loadRestoreJournal(): Promise<WebDavRestoreJournal | undefined> {
    return this.localLane.enqueue(async (): Promise<WebDavRestoreJournal | undefined> =>
      this.readRestoreAnchor(await this.ensureLocalPreferences()));
  }

  saveRestoreJournal(anchor: WebDavRestoreJournal): Promise<void> {
    return this.localLane.enqueue(async (): Promise<void> =>
      writePreferencesRestoreAnchor(await this.ensureLocalPreferences(), anchor, this.preferencesUnconfirmed));
  }

  clearRestoreJournal(operationId: string): Promise<void> {
    return this.localLane.enqueue(async (): Promise<void> =>
      clearPreferencesRestoreAnchor(await this.ensureLocalPreferences(), operationId, this.preferencesUnconfirmed));
  }

  loadLegacyFileRestoreAnchor(): Promise<WebDavRestoreJournal | undefined> {
    return this.localLane.enqueue((): Promise<WebDavRestoreJournal | undefined> =>
      readLegacyFileRestoreAnchor(this.filesDirectory()));
  }

  archiveLegacyFileRestoreAnchor(): Promise<void> {
    return this.localLane.enqueue((): Promise<void> => archiveLegacyFileRestoreAnchor(this.filesDirectory()));
  }

  retireLegacyFileRestoreAnchor(): Promise<void> {
    return this.localLane.enqueue((): Promise<void> => retireLegacyFileRestoreAnchor(this.filesDirectory()));
  }

  private readRestoreAnchor(store: preferences.Preferences): Promise<WebDavRestoreJournal | undefined> {
    return readPreferencesRestoreAnchor(store,
      (detail: string): void => this.logLoadFailure('corrupt_journal_' + LOCAL_RESTORE_JOURNAL_KEY, detail),
      this.preferencesUnconfirmed);
  }

  loadBackupJournal(): Promise<WebDavBackupJournal | undefined> {
    const generation = this.contextGeneration;
    return this.localLane.enqueue(async (): Promise<WebDavBackupJournal | undefined> => {
      const store = await this.ensureLocalPreferences();
      return await this.readBackupJournalOrQuarantine(store, generation);
    });
  }

  saveBackupJournal(value: WebDavBackupJournal): Promise<void> {
    this.validateBackupJournal(value);
    const generation = this.contextGeneration;
    return this.localLane.enqueue(async (): Promise<void> => {
      const store = await this.ensureLocalPreferences();
      const prior = await this.readBackupJournalOrQuarantine(store, generation);
      if (prior !== undefined && (prior.operationId !== value.operationId ||
        (prior.phase === 'mayDispatch' && value.phase !== 'mayDispatch') ||
        prior.configSaveOperationId !== value.configSaveOperationId)) throw new Error('上一次备份尚未核定');
      await this.writeBackupJournal(store, value);
    });
  }

  clearBackupJournal(operationId: string): Promise<void> {
    const generation = this.contextGeneration;
    return this.localLane.enqueue(async (): Promise<void> => {
      const store = await this.ensureLocalPreferences();
      const prior = await this.readBackupJournalOrQuarantine(store, generation);
      if (prior === undefined) return;
      if (prior.operationId !== operationId) throw new Error('备份记录已被替换');
      await this.writeBackupJournal(store);
    });
  }

  private async readBackupJournalOrQuarantine(store: preferences.Preferences, generation: number): Promise<WebDavBackupJournal | undefined> {
    const raw = await store.get(LOCAL_BACKUP_JOURNAL_KEY, '');
    this.assertBackupOwner(generation);
    try {
      return this.decodeBackupJournal(raw);
    } catch (error) {
      this.logLoadFailure('corrupt_journal_' + LOCAL_BACKUP_JOURNAL_KEY, errorMessageOf(error));
      await this.writeBackupJournal(store);
      throw new WebDavJournalCorruptError('WebDAV 备份记录已损坏并隔离，请核对后再试');
    }
  }

  private decodeBackupJournal(raw: preferences.ValueType): WebDavBackupJournal | undefined {
    if (raw === '') return undefined;
    if (typeof raw !== 'string' || raw.length > 1024) throw new Error('备份记录无效');
    const value = JSON.parse(raw) as WebDavBackupJournal;
    this.validateBackupJournal(value);
    return value;
  }

  private validateBackupJournal(value: WebDavBackupJournal): void {
    if (value?.version !== 1 || typeof value.operationId !== 'string' || !/^webdav-[0-9a-f]{32}$/.test(value.operationId) ||
      (value.phase !== 'prepared' && value.phase !== 'mayDispatch')) throw new Error('备份记录无效');
    if (value.configSaveOperationId !== undefined) this.validateSaveOperationId(value.configSaveOperationId);
  }

  private async writeBackupJournal(store: preferences.Preferences, value?: WebDavBackupJournal): Promise<void> {
    try {
      if (value === undefined) await store.delete(LOCAL_BACKUP_JOURNAL_KEY);
      else await store.put(LOCAL_BACKUP_JOURNAL_KEY, JSON.stringify(value));
      await store.flush();
    } catch (error) {
      this.preferencesUnconfirmed();
      throw error;
    }
  }

  private assertBackupOwner(generation: number): void {
    if (generation !== this.contextGeneration) throw new Error('备份记录所属窗口已变化');
  }

  private readonly preferencesUnconfirmed = (): void => { this.localPreferencesNeedsReload = true; };

  private filesDirectory(): string {
    if (this.context === undefined) throw new Error('本机配置尚未就绪，请重试');
    return this.context.filesDir;
  }

  private async ensureLocalPreferences(): Promise<preferences.Preferences> {
    const context = this.context;
    if (context === undefined) throw new Error('本机配置尚未就绪，请重试');
    const generation = this.contextGeneration;
    const name = readerHostPreferencesName(context.filesDir, LOCAL_PREFERENCES_NAME);
    if (this.localPreferencesNeedsReload) {
      this.localPreferences = undefined;
      await preferences.removePreferencesFromCache(context, name);
      if (generation !== this.contextGeneration) throw new Error('本机配置所属窗口已变化，请重试');
      this.localPreferencesNeedsReload = false;
    }
    if (this.localPreferences !== undefined) return this.localPreferences;
    const store = await preferences.getPreferences(context, name);
    if (generation !== this.contextGeneration) throw new Error('本机配置所属窗口已变化，请重试');
    this.localPreferences = store;
    return this.localPreferences;
  }

  async loadSerialized(): Promise<StoredWebDavConfig | null> {
    return (await this.loadSerializedState()).config;
  }

  /** One atomic read of config plus its qualified commit identity. */
  loadSerializedState(): Promise<StoredWebDavState> {
    const path = this.intentPath(), generation = this.contextGeneration;
    return this.configLane.enqueue(async (): Promise<StoredWebDavState> => {
      const state = await this.loadState(undefined, path);
      this.assertAdmission((): boolean => generation === this.contextGeneration); return state;
    });
  }

  /** Exact receipt query. Matching fields, old envelopes and absence prove no
   * specific save; this query never writes or migrates local preferences. */
  hasSaveReceipt(operationId: string): Promise<boolean> {
    this.validateSaveOperationId(operationId);
    const path = this.intentPath(), generation = this.contextGeneration;
    return this.configLane.enqueue(async (): Promise<boolean> => {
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
    return this.configLane.enqueue(async (): Promise<void> => {
      this.assertAdmission(current);
      await this.loadBookshelfViewMode();
      this.assertAdmission(current);
      if (await this.readConfigIntent(path) !== undefined) throw new Error('WebDAV previous configuration intent must be reconciled');
      const payloadHash = await this.configHash(normalized);
      this.validatePayloadCapacity(normalized, identity, payloadHash);
      const head = (await this.tolerateFormat<WebDavConfigHead | null | undefined>(
        () => this.readConfigHead(path), undefined, 'save_corrupt_head')).value;
      const existingResult = await this.readToleratingFormat(undefined, path, 'save_corrupt_existing');
      const existing = existingResult.value;
      if (existing.saveOperationId === identity) {
        if (existing.savePayloadHash !== payloadHash) throw new Error('WebDAV configuration identity has different original payload');
        return;
      }
      const historical = await this.readToleratingFormat(this.configRecordAlias(identity), path, 'save_historical_record');
      if (historical.corrupt || historical.value.config !== null) {
        throw new Error('WebDAV save identity already has a different historical record');
      }
      this.assertAdmission(current);
      const intent: WebDavConfigIntent = { version: 1, operationId: identity, payloadHash,
        previousOperationId: head?.operationId, previousPayloadHash: head?.payloadHash,
        previousWasLegacy: head === undefined && (existing.config !== null || existingResult.corrupt), phase: 'prepared' };
      this.activeConfig = true;
      try {
        await this.writeConfigIntent(intent, evidence, path);
        this.assertAdmission(current);
        await this.persist(normalized, evidence, identity, payloadHash, this.configRecordAlias(identity));
        await this.publishConfigIntent(intent, path, current, evidence);
      } finally { this.activeConfig = false; }
    });
  }

  /** Only exact current secure receipt qualifies cleanup. Old or absent
   * envelopes never confirm the original pending operation. */
  reconcileConfigIntent(admitted?: () => boolean): Promise<WebDavConfigIntent | undefined> {
    const path = this.intentPath(), generation = this.contextGeneration;
    const current = (): boolean => generation === this.contextGeneration && (admitted === undefined || admitted());
    return this.configLane.enqueue(async (): Promise<WebDavConfigIntent | undefined> => {
      this.assertAdmission(current);
      const intent = await this.readConfigIntent(path);
      if (intent === undefined) return undefined;
      const currentState = (await this.readToleratingFormat(undefined, path, 'reconcile_corrupt_state')).value;
      if (this.matchesConfigIntent(currentState, intent)) { await this.finishConfigIntent(intent, undefined, path, current); return undefined; }
      return this.intentPhase(intent, intent.phase);
    });
  }

  /** Explicit continuation only creates/qualifies the immutable original UUID
   * record and commits its exact head. No changed DTO or automatic replay. */
  continueConfigIntent(operationId: string, evidence?: ReaderWriteEvidence,
    admitted?: () => boolean, originalConfig?: StoredWebDavConfig): Promise<void> {
    this.validateSaveOperationId(operationId);
    const path = this.intentPath(), generation = this.contextGeneration;
    const current = (): boolean => generation === this.contextGeneration && (admitted === undefined || admitted());
    return this.configLane.enqueue(async (): Promise<void> => {
      this.assertAdmission(current);
      const intent = await this.readConfigIntent(path);
      if (intent === undefined || intent.operationId !== operationId) throw new Error('WebDAV original configuration identity unavailable');
      const currentState = (await this.readToleratingFormat(undefined, path, 'continue_corrupt_state')).value;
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
      this.activeConfig = true;
      try {
        await this.publishConfigIntent(intent, path, current, evidence);
      } finally { this.activeConfig = false; }
    });
  }

  loadConfigIntent(): Promise<WebDavConfigIntent | undefined> {
    const path = this.intentPath(), generation = this.contextGeneration;
    return this.configLane.enqueue(async (): Promise<WebDavConfigIntent | undefined> => {
      const intent = await this.readConfigIntent(path);
      this.assertAdmission((): boolean => generation === this.contextGeneration); return intent === undefined ? undefined : this.intentPhase(intent, intent.phase);
    });
  }

  /** Abandon an uncommitted original configuration intent when its staged payload is lost or no longer desired. */
  abandonConfigIntent(operationId: string, admitted?: () => boolean): Promise<void> {
    this.validateSaveOperationId(operationId);
    const path = this.intentPath(), generation = this.contextGeneration;
    const current = (): boolean => generation === this.contextGeneration && (admitted === undefined || admitted());
    return this.configLane.enqueue(async (): Promise<void> => {
      this.assertAdmission(current);
      const intent = await this.readConfigIntent(path);
      if (intent === undefined || intent.operationId !== operationId) throw new Error('WebDAV original configuration identity unavailable');
      const head = (await this.tolerateFormat<WebDavConfigHead | null | undefined>(
        () => this.readConfigHead(path), undefined, 'abandon_corrupt_head')).value;
      if (head?.operationId === intent.operationId) {
        throw new Error('WebDAV original configuration already committed; reconcile instead');
      }
      this.assertAdmission(current);
      await this.credentials.remove(this.configRecordAlias(intent.operationId));
      this.assertAdmission(current);
      await this.writeSnapshot(path, '');
      if (this.warmPath === path && this.warmIntent?.operationId === intent.operationId) {
        this.warmIntent = undefined;
      }
    });
  }

  canContinueConfigIntent(operationId: string): Promise<boolean> {
    const path = this.intentPath(), generation = this.contextGeneration;
    return this.configLane.enqueue(async (): Promise<boolean> => {
      const intent = await this.readConfigIntent(path);
      const qualified = intent?.operationId === operationId && this.matchesConfigIntent(await this.loadState(this.configRecordAlias(intent.operationId), path), intent);
      this.assertAdmission((): boolean => generation === this.contextGeneration); return qualified;
    });
  }

  async requireConfigSettled(): Promise<void> {
    if (this.activeConfig || await this.loadConfigIntent() !== undefined) throw new Error('WebDAV original configuration intent remains unresolved');
  }

  private intentPhase(intent: WebDavConfigIntent, phase: 'prepared' | 'mayDispatch' | 'confirmed'): WebDavConfigIntent {
    return { version: 1, operationId: intent.operationId, payloadHash: intent.payloadHash, phase,
      previousOperationId: intent.previousOperationId, previousPayloadHash: intent.previousPayloadHash,
      previousWasLegacy: intent.previousWasLegacy };
  }

  private assertAdmission(admitted?: () => boolean): void {
    if (admitted !== undefined && !admitted()) throw new Error('WebDAV configuration owner retired before dispatch');
  }
  private matchesConfigIntent(state: StoredWebDavState, intent: ConfigBinding): boolean {
    return state.config !== null && state.saveOperationId === intent.operationId && state.savePayloadHash === intent.payloadHash;
  }
  private intentPath(): string {
    if (this.context === undefined || typeof this.context.filesDir !== 'string' || this.context.filesDir.length === 0) throw new Error('WebDAV local intent context unavailable');
    return readerHostFilesDirectory(this.context.filesDir) + '/' + CONFIG_INTENT_FILE;
  }
  private async readConfigIntent(path: string = this.intentPath()): Promise<WebDavConfigIntent | undefined> {
    const raw = await this.readFile(path, 'WebDAV original intent cannot be read; retained');
    let disk: WebDavConfigIntent | undefined;
    if (raw !== undefined && raw !== '') {
      try {
        if (raw.length > 512) throw new WebDavRecordFormatError('WebDAV fixed intent metadata exceeds format capacity');
        const value = this.decodeFile<WebDavConfigIntent>(raw, 'WebDAV original intent format invalid');
        this.validateConfigIntent(value);
        disk = value;
      } catch (error) {
        if (!this.isRecoverableFormatError(error)) throw error;
        this.logLoadFailure('corrupt_config_intent', errorMessageOf(error));
        if (this.warmPath === path) this.warmIntent = undefined;
        await fileIo.rename(path, `${path}.corrupt.${Date.now()}`);
        throw new WebDavJournalCorruptError('WebDAV 配置待确认记录已损坏并隔离，请核对后再试');
      }
    }
    const warm = this.warmPath === path ? this.warmIntent : undefined;
    if (warm !== undefined && disk !== undefined && !this.sameBinding(warm, disk)) {
      throw new Error('WebDAV original intent identity conflict; retained');
    }
    this.warmPath = path;
    this.warmIntent = warm ?? disk;
    return this.warmIntent;
  }

  private validateConfigIntent(value: WebDavConfigIntent): void {
    if (value?.version !== 1 || (value.phase !== 'prepared' && value.phase !== 'mayDispatch' && value.phase !== 'confirmed') ||
      !this.isHash(value.payloadHash)) throw new WebDavRecordFormatError('WebDAV original intent binding invalid');
    this.validateSaveOperationId(value.operationId);
    if (value.previousOperationId !== undefined) {
      this.validateSaveOperationId(value.previousOperationId);
      if (!this.isHash(value.previousPayloadHash)) throw new WebDavRecordFormatError('WebDAV previous immutable binding invalid');
    }
    if ((value.previousPayloadHash !== undefined && value.previousOperationId === undefined) ||
      (value.previousWasLegacy !== undefined && typeof value.previousWasLegacy !== 'boolean') ||
      (value.previousWasLegacy === true && value.previousOperationId !== undefined)) {
      throw new WebDavRecordFormatError('WebDAV previous/legacy binding invalid');
    }
  }

  private async writeConfigIntent(intent: WebDavConfigIntent, evidence: ReaderWriteEvidence | undefined, path: string): Promise<void> {
    this.validateConfigIntent(intent);
    await this.writeSnapshot(path, JSON.stringify(intent), evidence);
    this.warmPath = path;
    this.warmIntent = intent;
  }

  private async publishConfigIntent(intent: WebDavConfigIntent, path: string, current: () => boolean,
    evidence?: ReaderWriteEvidence): Promise<void> {
    this.assertAdmission(current);
    await this.writeConfigIntent(this.intentPhase(intent, 'mayDispatch'), evidence, path);
    await this.writeConfigHead(intent, path, current, evidence);
    await this.finishConfigIntent(intent, evidence, path, current);
  }

  private async finishConfigIntent(intent: WebDavConfigIntent, evidence: ReaderWriteEvidence | undefined,
    path: string, current: () => boolean): Promise<void> {
    if (!this.sameBinding(await this.readConfigIntent(path), intent) ||
      !this.matchesConfigIntent(await this.loadState(undefined, path), intent)) throw new Error('WebDAV original save receipt not qualified');
    this.assertAdmission(current);
    await this.writeConfigIntent(this.intentPhase(intent, 'confirmed'), evidence, path);
    // Re-establish the current head before releasing the original barrier.
    await this.writeConfigHead(intent, path, current, evidence);
    if (intent.previousOperationId === intent.operationId) throw new Error('WebDAV previous configuration identity conflict');
    const priorAlias = intent.previousWasLegacy === true ? ASSET_ALIAS :
      intent.previousOperationId === undefined ? undefined : this.configRecordAlias(intent.previousOperationId);
    if (priorAlias !== undefined) {
      const previous = await this.readToleratingFormat(priorAlias, path, 'finish_corrupt_previous');
      const state = previous.value;
      if (!previous.corrupt && state.config !== null && intent.previousOperationId !== undefined &&
        (state.saveOperationId !== intent.previousOperationId || state.savePayloadHash !== intent.previousPayloadHash)) {
        throw new Error('WebDAV previous immutable configuration changed');
      }
      this.assertAdmission(current);
      if (previous.corrupt || state.config !== null) await this.credentials.remove(priorAlias, evidence);
    }
    this.assertAdmission(current);
    await this.writeSnapshot(path, '', evidence);
    if (this.warmPath !== path || this.warmIntent?.operationId !== intent.operationId) {
      throw new Error('WebDAV original cleanup identity retired');
    }
    this.warmIntent = undefined;
  }

  private configRecordAlias(operationId: string): string {
    this.validateSaveOperationId(operationId);
    return CONFIG_RECORD_PREFIX + operationId;
  }

  private readToleratingFormat(alias: string | undefined, path: string, tag: string): Promise<FormatRead<StoredWebDavState>> {
    return this.tolerateFormat(() => this.loadState(alias, path), { config: null }, tag);
  }

  private async tolerateFormat<T>(read: () => Promise<T>, fallback: T, tag: string): Promise<FormatRead<T>> {
    try { return { value: await read(), corrupt: false }; } catch (error) {
      if (!this.isRecoverableFormatError(error)) throw error;
      this.logLoadFailure(tag, errorMessageOf(error));
      return { value: fallback, corrupt: true };
    }
  }

  private async readConfigHead(intentPath: string): Promise<WebDavConfigHead | null | undefined> {
    const raw = await this.readFile(this.headPath(intentPath), 'WebDAV current configuration head cannot be read');
    if (raw === undefined) return undefined;
    if (raw.length > 256) throw new WebDavRecordFormatError('WebDAV current configuration head invalid');
    const record = this.decodeFile<HeadShape>(raw, 'WebDAV current configuration head invalid');
    if (record?.version === 1 && record.cleared === true && record.operationId === undefined &&
      record.payloadHash === undefined) return null;
    if (record?.version !== 1 || !this.isHash(record.payloadHash) || record.operationId === undefined) {
      throw new WebDavRecordFormatError('WebDAV current configuration head binding invalid');
    }
    this.validateSaveOperationId(record.operationId);
    return { version: 1, operationId: record.operationId, payloadHash: record.payloadHash };
  }

  private async writeConfigHead(intent: WebDavConfigIntent, path: string, current: () => boolean,
    evidence?: ReaderWriteEvidence): Promise<void> {
    if (!this.sameBinding(await this.readConfigIntent(path), intent)) throw new Error('WebDAV original head update identity changed');
    const head = (await this.tolerateFormat<WebDavConfigHead | null | undefined>(
      () => this.readConfigHead(path), undefined, 'write_head_corrupt_prior')).value;
    if (head?.operationId !== intent.operationId &&
      (intent.previousOperationId !== undefined ?
        (head?.operationId !== intent.previousOperationId || head?.payloadHash !== intent.previousPayloadHash) :
        (head !== undefined && (head !== null || intent.previousWasLegacy === true)))) {
      throw new Error('WebDAV current head moved beyond original configuration');
    }
    const record = await this.loadState(this.configRecordAlias(intent.operationId), path);
    if (!this.matchesConfigIntent(record, intent)) throw new Error('WebDAV immutable original payload not qualified');
    this.assertAdmission(current);
    const written: WebDavConfigHead = { version: 1, operationId: intent.operationId, payloadHash: intent.payloadHash };
    await this.writeSnapshot(this.headPath(path), JSON.stringify(written), evidence);
  }

  private sameBinding(left: ConfigBinding | undefined, right: ConfigBinding): boolean {
    return left?.operationId === right.operationId && left?.payloadHash === right.payloadHash;
  }

  private isHash(value: unknown): value is string { return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value); }

  private headPath(intentPath: string): string { return intentPath.replace(CONFIG_INTENT_FILE, CONFIG_HEAD_FILE); }

  private decodeFile<T>(raw: string, invalid: string): T {
    try { return JSON.parse(raw) as T; } catch (_) { throw new WebDavRecordFormatError(invalid); }
  }

  private async readFile(path: string, failure: string): Promise<string | undefined> {
    try { return await fileIo.readText(path); } catch (error) {
      if (this.errorCode(error) === 13900002) return undefined;
      throw new Error(failure);
    }
  }

  private async writeSnapshot(path: string, value: string, evidence?: ReaderWriteEvidence): Promise<void> {
    evidence?.dispatched();
    await replaceReaderAtomicSnapshot(path, path.substring(0, path.lastIndexOf('/')), value);
    evidence?.confirmed();
  }

  private async configHash(config: StoredWebDavConfig): Promise<string> {
    const digest = cryptoFramework.createMd('SHA256');
    await digest.update({ data: webDavUtf8(JSON.stringify(config)) });
    const output = await digest.digest(); let hex = '';
    for (let index = 0; index < output.data.length; index += 1) hex += output.data[index].toString(16).padStart(2, '0');
    return hex;
  }
  private validatePayloadCapacity(config: StoredWebDavConfig, operationId: string, payloadHash: string): void {
    if (webDavUtf8(JSON.stringify({ formatVersion: FORMAT_VERSION, config, saveOperationId: operationId, savePayloadHash: payloadHash })).length > MAX_CONFIG_BYTES) throw new Error(`WebDAV secure configuration exceeds ${MAX_CONFIG_BYTES} bytes`);
  }

  clear(evidence?: ReaderWriteEvidence, admitted?: () => boolean): Promise<void> {
    const path = this.intentPath(), generation = this.contextGeneration;
    const current = (): boolean => generation === this.contextGeneration && (admitted === undefined || admitted());
    return this.configLane.enqueue(async (): Promise<void> => {
      this.assertAdmission(current);
      await this.loadBookshelfViewMode();
      this.assertAdmission(current);
      if (await this.readConfigIntent(path) !== undefined) throw new Error('WebDAV original configuration intent remains unresolved');
      const result = await this.tolerateFormat<WebDavConfigHead | null | undefined>(
        () => this.readConfigHead(path), undefined, 'clear_corrupt_head');
      const head = result.value;
      this.assertAdmission(current);
      if (head === null) {
        const previousId = await this.readClearingPreviousOperationId(path);
        if (previousId !== undefined) {
          await this.credentials.remove(this.configRecordAlias(previousId), evidence);
          const finalized: HeadShape = { version: 1, cleared: true };
          await this.writeSnapshot(this.headPath(path), JSON.stringify(finalized), evidence);
        }
        return;
      }
      if (head !== undefined) {
        const clearing: HeadShape = { version: 1, cleared: true, previousOperationId: head.operationId };
        await this.writeSnapshot(this.headPath(path), JSON.stringify(clearing), evidence);
        await this.credentials.remove(this.configRecordAlias(head.operationId), evidence);
        const finalized: HeadShape = { version: 1, cleared: true };
        await this.writeSnapshot(this.headPath(path), JSON.stringify(finalized), evidence);
        return;
      }
      if (result.corrupt) {
        const cleared: HeadShape = { version: 1, cleared: true };
        await this.writeSnapshot(this.headPath(path), JSON.stringify(cleared), evidence);
      }
      await this.credentials.remove(ASSET_ALIAS, evidence);
    });
  }

  private async readClearingPreviousOperationId(intentPath: string): Promise<string | undefined> {
    const raw = await this.readFile(this.headPath(intentPath), 'WebDAV current configuration head cannot be read');
    if (raw === undefined || raw.length > 256) return undefined;
    try {
      const record = this.decodeFile<HeadShape>(raw, 'WebDAV current configuration head invalid');
      if (record?.version === 1 && record.cleared === true && typeof record.previousOperationId === 'string') {
        this.validateSaveOperationId(record.previousOperationId);
        return record.previousOperationId;
      }
    } catch (_) {
      return undefined;
    }
    return undefined;
  }

  private persist(config: StoredWebDavConfig, evidence: ReaderWriteEvidence | undefined, operationId: string,
    payloadHash: string, alias: string, resume: boolean = false): Promise<void> {
    const envelope: WebDavAssetEnvelope = { formatVersion: FORMAT_VERSION, config,
      saveOperationId: operationId, savePayloadHash: payloadHash };
    return this.credentials.write(alias, envelope, evidence, resume);
  }

  private validateSaveOperationId(operationId: string): void {
    if (typeof operationId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(operationId)) {
      throw new WebDavRecordFormatError('WebDAV secure configuration receipt identity is invalid');
    }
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

  private isRecoverableFormatError(error: unknown): boolean {
    return error instanceof SyntaxError || error instanceof WebDavRecordFormatError;
  }

  private hasControl(value: string): boolean {
    for (let index = 0; index < value.length; index += 1) {
      if (value.charCodeAt(index) < 0x20 || value.charCodeAt(index) === 0x7f) {
        return true;
      }
    }
    return false;
  }

  private errorCode(error: unknown): number | null {
    if (error !== null && typeof error === 'object') {
      const code = (error as Record<string, unknown>)['code'];
      return typeof code === 'number' ? code : null;
    }
    return null;
  }

}
