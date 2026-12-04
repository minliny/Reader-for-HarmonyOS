import { MangaImageGraphicsHost } from '../platform/reading-resources/MangaImageGraphicsHost';
import common from '@ohos.app.ability.common';
import util from '@ohos.util';
import { errorMessageOf } from '../common/ErrorMessage';
import {
  CapabilityRouter,
  type JsonObject,
  type ReaderCoreAssetBridge,
  type ReaderCoreHostRequestEvent,
} from '@reader/core-harmony';
import { HttpExecuteHost, type SourceHttpDiagnosticRecord } from '../platform/network/HttpExecuteHost';
import { CookieSessionStore } from '../platform/network/CookieSessionStore';
import { ArkWebExecutor } from '../platform/network/ArkWebExecutor';
import { SourceLoginScopedState } from '../common/SourceLoginSession';
import { MangaImageDecodeHost, type MangaImageDecodeTransport } from '../platform/reading-resources/MangaImageDecodeHost';
import { MangaImageMetadataHost } from '../platform/reading-resources/MangaImageMetadataHost';
import { ReadingBodyImageHost } from '../platform/reading-resources/ReadingBodyImageHost';
import type { MangaOfflineNetworkProbe } from './MangaOfflineNetworkProbe';
import { buildReaderPublicFixtureDirectory, type ReaderPublicFixtureScope } from '../common/diagnostics/ReaderPublicFixtureScope';
import { admitReaderPublicSearchHttpFixtureRequest, readerPublicSearchHttpFixtureMode,
  type ReaderPublicSearchHttpFixture } from './diagnostics/ReaderPublicSearchHttpFixture';
import { readerVmJourneyImageDataUri, readerVmJourneyResponse } from '../common/diagnostics/ReaderVmJourneyData';
import { publishReaderSourceActionFromHost, publishReaderTransientFeedbackFromHost } from '../ui/feedback/ReaderTransientFeedback';
import {
  READER_JSON_DOCUMENT_LIMIT_BYTES,
  ReaderHostJsonDocuments,
  type BookSourceJsonSelection,
  type JsonImportDocument,
} from './ReaderHostJsonDocuments';
import {
  ReaderHostLocalBookAssets,
  type LocalBookAssetCommit,
  type LocalBookInput,
  type LocalBookPreparation,
  type PendingLocalImportFinalize,
} from './ReaderHostLocalBookAssets';
import { ReaderHostSnapshotStore } from './ReaderHostSnapshotStore';

export type { BookSourceJsonSelection, JsonImportDocument } from './ReaderHostJsonDocuments';
export type {
  LocalBookAssetCommit,
  LocalBookInput,
  LocalBookPreparation,
  PendingLocalImportFinalize,
} from './ReaderHostLocalBookAssets';

/**
 * The only Host capability registry in this application slice.
 *
 * Core owns its live SQLite database. The snapshot callbacks remain only for
 * one-time migration from older builds and explicit compatibility tooling.
 * This class also owns `http.execute` and the narrow local file-picker bridge.
 */
export class ReaderHostRegistry {
  private context: common.UIAbilityContext;
  private responseAssetBridge: ReaderCoreAssetBridge | undefined;
  private readonly mangaOfflineProbe: MangaOfflineNetworkProbe | undefined;
  private readonly fixtureDirectory: string | undefined;
  private readonly publicSearchHttpFixture: ReaderPublicSearchHttpFixture | undefined;
  private readonly publicSearchHttpIsCurrent: (() => boolean) | undefined;
  /** Updated login callbacks are Host-owned process state. They are keyed by
   * the opaque source/session id and are never placed in Core snapshots. */
  private readonly sourceLoginState: SourceLoginScopedState = new SourceLoginScopedState();
  private readonly sourceChecks = new Map<number, { onStage?: (stage: string) => void }>();
  private readonly snapshots: ReaderHostSnapshotStore;
  private readonly jsonDocuments: ReaderHostJsonDocuments;
  private readonly localBooks: ReaderHostLocalBookAssets;

  constructor(context: common.UIAbilityContext, mangaOfflineProbe?: MangaOfflineNetworkProbe,
    publicFixture?: ReaderPublicFixtureScope, publicSearchHttpIsCurrent?: () => boolean) {
    this.context = context;
    this.mangaOfflineProbe = mangaOfflineProbe;
    this.publicSearchHttpFixture = readerPublicSearchHttpFixtureMode(publicFixture?.id);
    this.publicSearchHttpIsCurrent = publicSearchHttpIsCurrent;
    this.fixtureDirectory = publicFixture === undefined ? undefined :
      buildReaderPublicFixtureDirectory(context.filesDir, publicFixture.id);
    if (publicFixture !== undefined && this.fixtureDirectory === undefined) {
      throw new Error('PUBLIC_FIXTURE_STORAGE_NOT_ISOLATED');
    }
    this.snapshots = new ReaderHostSnapshotStore(this.fixtureDirectory ?? `${context.filesDir}/reader-core`);
    this.jsonDocuments = new ReaderHostJsonDocuments(
      context,
      this.fixtureDirectory,
      this.publicSearchHttpFixture,
      publicSearchHttpIsCurrent,
    );
    this.localBooks = new ReaderHostLocalBookAssets(
      context,
      this.fixtureDirectory,
      this.publicSearchHttpFixture,
      publicSearchHttpIsCurrent,
    );
  }

  attachAbilityContext(context: common.UIAbilityContext): void {
    this.context = context;
  }

  getContext(): common.UIAbilityContext {
    return this.context;
  }

  /** Install the live Core asset writer after the runtime has been created. */
  setResponseAssetBridge(bridge: ReaderCoreAssetBridge | undefined): void {
    this.responseAssetBridge = bridge;
  }

  /** Read one application-owned raw resource as strict UTF-8 text. */
  async readBundledRawFileText(fileName: string): Promise<string> {
    const isBasename = fileName.trim().length > 0 && fileName !== '.' && fileName !== '..' &&
      !fileName.includes('/') && !fileName.includes('\\');
    // The incremental supply index names these packaged resources. Other
    // subdirectories remain outside this Host boundary.
    const isBundledSourcePath = fileName === 'bundled-sources/index.json' ||
      /^bundled-sources\/[0-9a-f]{64}\.json$/.test(fileName);
    if (!isBasename && !isBundledSourcePath) {
      throw new Error('Bundled raw-file name must be a non-empty basename or a supported bundled-source path');
    }
    let bytes: Uint8Array;
    try {
      bytes = await this.context.resourceManager.getRawFileContent(fileName);
    } catch (error) {
      throw new Error(`Bundled raw file ${fileName} is unavailable: ${errorMessageOf(error)}`);
    }
    if (bytes.byteLength === 0 || bytes.byteLength > READER_JSON_DOCUMENT_LIMIT_BYTES) {
      throw new Error(`Bundled raw file ${fileName} has an invalid size`);
    }
    try {
      return util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(bytes);
    } catch (error) {
      throw new Error(`Bundled raw file ${fileName} is not valid UTF-8: ${errorMessageOf(error)}`);
    }
  }

  /** Clear every Host-owned credential for one opaque source/session id. */
  async clearSourceCookieSession(sourceId: string): Promise<void> {
    this.sourceLoginState.clear(sourceId);
    await CookieSessionStore.instance.clearSession(sourceId);
  }

  rememberSourceLoginState(sourceId: string, header: JsonObject | undefined, info: JsonObject | undefined): void {
    this.sourceLoginState.remember(sourceId, {
      sourceId, mode: 'form', updatedLoginHeader: header, updatedLoginInfo: info,
    });
  }

  sourceLoginHeader(sourceId: string): JsonObject | undefined { return this.sourceLoginState.header(sourceId); }
  sourceLoginInfo(sourceId: string): JsonObject | undefined { return this.sourceLoginState.info(sourceId); }

  /** Execute the request descriptor returned by source.login.submit directly
   * through the Host transport. `http.execute` is a capability callback, not
   * a public Core command and must never be sent back through runtime.request. */
  async executeSourceLoginRequest(request: JsonObject, current?: () => boolean): Promise<JsonObject> {
    return HttpExecuteHost.instance.execute(this.injectSourceLoginHeaders(request), undefined,
      current === undefined ? undefined : (): boolean => !current());
  }

  private sourceLoginSessionId(params: JsonObject): string | undefined {
    const explicit = params['sourceId'];
    if (typeof explicit === 'string' && explicit.trim().length > 0) return explicit;
    const session = params['session'];
    if (session !== null && typeof session === 'object' && !Array.isArray(session)) {
      const id = (session as JsonObject)['id'];
      if (typeof id === 'string' && id.trim().length > 0) return id;
    }
    const diagnostic = params['diagnostic'];
    if (diagnostic !== null && typeof diagnostic === 'object' && !Array.isArray(diagnostic)) {
      const id = (diagnostic as JsonObject)['sourceId'];
      if (typeof id === 'string' && id.trim().length > 0) return id;
    }
    return undefined;
  }

  private injectSourceLoginHeaders(params: JsonObject): JsonObject {
    const sourceId = this.sourceLoginSessionId(params);
    if (sourceId === undefined) return params;
    const headers = params['headers'];
    if (headers === null || typeof headers !== 'object' || Array.isArray(headers)) return params;
    return { ...params, headers: this.sourceLoginState.injectHeaders(sourceId, headers as JsonObject) };
  }

  registerSourceCheck(requestId: number, onStage?: (stage: string) => void): () => void {
    const check = { onStage };
    this.sourceChecks.set(requestId, check);
    return (): void => {
      if (this.sourceChecks.get(requestId) === check) this.sourceChecks.delete(requestId);
    };
  }

  private publishSourceCheckStage(event: ReaderCoreHostRequestEvent): void {
    const observe = this.sourceChecks.get(event.requestId)?.onStage;
    const raw = event.params['diagnostic'];
    if (observe === undefined || raw === null || typeof raw !== 'object' || Array.isArray(raw)) return;
    const diagnostic = raw as JsonObject;
    const stage = diagnostic['stage'];
    if (diagnostic['requestId'] !== event.requestId || typeof stage !== 'string' ||
      !['L2', 'L3', 'L4', 'L5'].includes(stage)) return;
    try { observe(stage); } catch (_) { /* Progress observers cannot affect Host transport. */ }
  }

  /** Consume sanitized evidence captured during one original Core request. */
  takeSourceHttpDiagnostics(requestId: number): SourceHttpDiagnosticRecord[] {
    return HttpExecuteHost.instance.takeSourceDiagnostics(requestId);
  }

  needsLegacySnapshotMigration(): Promise<boolean> {
    return this.snapshots.needsLegacySnapshotMigration();
  }

  markLegacySnapshotMigrated(): Promise<void> {
    return this.snapshots.markLegacySnapshotMigrated();
  }

  createCapabilityRouter(): CapabilityRouter {
    const router = new CapabilityRouter();
    router.register('source.action', (event: ReaderCoreHostRequestEvent): Promise<JsonObject> => {
      const action = event.params['action'];
      if (typeof action !== 'string' || !['toast', 'longToast', 'refreshTocUrl', 'refreshExplore', 'reGetBook'].includes(action)) {
        return Promise.reject(new Error('source.action action is unsupported'));
      }
      const sourceIdValue = event.params['sourceId'];
      if (sourceIdValue !== undefined && sourceIdValue !== null &&
        (typeof sourceIdValue !== 'string' || sourceIdValue.length > 512)) {
        return Promise.reject(new Error('source.action sourceId is invalid'));
      }
      const sourceId = typeof sourceIdValue === 'string' ? sourceIdValue : undefined;
      const message = event.params['message'];
      if (action === 'toast' || action === 'longToast') {
        if (typeof message !== 'string' || message.length > 4096) {
          return Promise.reject(new Error('source.action message is invalid'));
        }
        const published = publishReaderTransientFeedbackFromHost(message, action === 'longToast' ? 2200 : 2000,
          `core:${action}:${sourceId ?? ''}:${message}`);
        return Promise.resolve({ accepted: published, action, sourceId: sourceId ?? '' });
      }
      const accepted = publishReaderSourceActionFromHost(action, sourceId);
      return Promise.resolve({ accepted, action, sourceId: sourceId ?? '', reason: accepted ? undefined : 'refresh owner unavailable' });
    });
    router.register('persistence.get', (event: ReaderCoreHostRequestEvent): Promise<JsonObject> => {
      return this.snapshots.readSnapshot(event);
    });
    router.register('persistence.put', (event: ReaderCoreHostRequestEvent): Promise<JsonObject> => {
      return this.snapshots.writeSnapshot(event);
    });
    router.register('http.execute', (event: ReaderCoreHostRequestEvent): Promise<JsonObject> => {
      this.publishSourceCheckStage(event);
      const sourceCheck = this.sourceChecks.has(event.requestId);
      if (this.fixtureDirectory !== undefined) {
        const fixture = this.publicSearchHttpFixture;
        const current = this.publicSearchHttpIsCurrent;
        if (fixture === 'vm-journeys') {
          const response = current?.() === true ? readerVmJourneyResponse(event.params) : undefined;
          return response === undefined ? Promise.reject(new Error('PUBLIC_FIXTURE_NETWORK_DISABLED')) : Promise.resolve(response);
        }
        const request = fixture !== undefined && current?.() === true ?
          admitReaderPublicSearchHttpFixtureRequest(fixture, event.params) : undefined;
        if (request === undefined || current === undefined) {
          return Promise.reject(new Error('PUBLIC_FIXTURE_NETWORK_DISABLED'));
        }
        return HttpExecuteHost.instance.execute(request, event.requestId, (): boolean => !current(), sourceCheck);
      }
      this.mangaOfflineProbe?.beforeCoreHttp(event.requestId);
      if (this.responseAssetBridge !== undefined && event.params['responseAsset'] === true) {
        return HttpExecuteHost.instance.executeForCore(
          event.params,
          event.requestId,
          event.operationId,
          this.responseAssetBridge,
          undefined, sourceCheck,
        );
      }
      return HttpExecuteHost.instance.execute(this.injectSourceLoginHeaders(event.params), event.requestId, undefined, sourceCheck);
    }, (event: ReaderCoreHostRequestEvent): void => {
      HttpExecuteHost.instance.cancel(event.requestId);
    });
    router.register('manga.resource.transfer', (event: ReaderCoreHostRequestEvent): Promise<JsonObject> => {
      if (this.responseAssetBridge === undefined) return Promise.reject(new Error('MANGA_DECODE_ASSET_BRIDGE'));
      if (event.params['stage'] === 'inspectInput') return MangaImageMetadataHost.instance.handle(event, this.responseAssetBridge);
      const transport: MangaImageDecodeTransport = {
        graphics: MangaImageGraphicsHost.instance,
        fetch: (params: JsonObject, current: () => boolean, maxBytes: number): Promise<Uint8Array> => {
          if (this.publicSearchHttpFixture === 'vm-journeys') {
            const fixtureImage = this.publicSearchHttpIsCurrent?.() === true ? readerVmJourneyImageDataUri(params) : undefined;
            return fixtureImage === undefined ? Promise.reject(new Error('PUBLIC_FIXTURE_NETWORK_DISABLED')) :
              Promise.resolve(ReadingBodyImageHost.instance.readDataUriBytes(fixtureImage, current, maxBytes));
          }
          const dataUri = params['dataUri'];
          if (typeof dataUri === 'string') return Promise.resolve(ReadingBodyImageHost.instance.readDataUriBytes(dataUri, current, maxBytes));
          return ReadingBodyImageHost.instance.fetchRequestBytes(params, current, maxBytes,
            (): void => { this.mangaOfflineProbe?.beforeImageHttp(event.requestId); });
        },
        validate: async (bytes: Uint8Array, current: () => boolean): Promise<void> => {
          await ReadingBodyImageHost.instance.validateBytes(bytes, current, 0);
        },
      };
      return MangaImageDecodeHost.instance.handle(event, this.responseAssetBridge, transport);
    }, (event: ReaderCoreHostRequestEvent): void => { MangaImageDecodeHost.instance.cancel(event); MangaImageMetadataHost.instance.cancel(event); });
    router.register('cookie.get', (event: ReaderCoreHostRequestEvent): Promise<JsonObject> => {
      return CookieSessionStore.instance.getCapability(event.params);
    });
    router.register('cookie.set', (event: ReaderCoreHostRequestEvent): Promise<JsonObject> => {
      return CookieSessionStore.instance.setCapability(event.params);
    });
    router.register('webview.evaluateJavaScript',
      (event: ReaderCoreHostRequestEvent): Promise<JsonObject> => {
        return ArkWebExecutor.instance.execute(event.params, event.requestId);
      },
      (event: ReaderCoreHostRequestEvent): void => {
        ArkWebExecutor.instance.cancel(event.requestId);
      });
    router.register('browser.interactive',
      (event: ReaderCoreHostRequestEvent): Promise<JsonObject> => {
        const url = event.params['url'];
        const profileIdValue = event.params['profileId'];
        const profileId = profileIdValue === undefined || profileIdValue === null ? event.params['sourceId'] : profileIdValue;
        const title = event.params['title'];
        if (typeof url !== 'string' || typeof profileId !== 'string') {
          return Promise.reject(new Error('browser.interactive requires url and profileId'));
        }
        return ArkWebExecutor.instance.openInteractive(
          url,
          profileId,
          typeof title === 'string' ? title : '书源登录 / 验证',
          undefined,
          undefined,
          event.requestId,
        );
      },
      (event: ReaderCoreHostRequestEvent): void => {
        ArkWebExecutor.instance.cancel(event.requestId);
      });
    router.register('captcha.verify',
      async (event: ReaderCoreHostRequestEvent): Promise<JsonObject> => {
        const imageUrl = event.params['imageUrl'] ?? event.params['url'];
        const profileIdValue = event.params['profileId'];
        const profileId = profileIdValue === undefined || profileIdValue === null ? event.params['sourceId'] : profileIdValue;
        if (typeof imageUrl !== 'string' || typeof profileId !== 'string') {
          throw new Error('captcha.verify requires imageUrl and profileId');
        }
        const result = await ArkWebExecutor.instance.openInteractive(
          imageUrl,
          profileId,
          '验证码',
          undefined,
          undefined,
          event.requestId,
        );
        const response: JsonObject = {
          value: typeof result['value'] === 'string' ? result['value'] : '',
        };
        if (typeof result['finalUrl'] === 'string') response['finalUrl'] = result['finalUrl'];
        return response;
      },
      (event: ReaderCoreHostRequestEvent): void => {
        ArkWebExecutor.instance.cancel(event.requestId);
      });
    return router;
  }

  /**
   * The system picker is a Host-owned UI, not a Core NAPI capability. It is
   * deliberately confined here because DocumentViewPicker requires a
   * UIAbilityContext. ArkUI pages only ask their gateway to begin an import.
   */
  selectLocalBookInputs(canOpenPicker: () => boolean): Promise<LocalBookPreparation[]> {
    return this.localBooks.selectLocalBookInputs(canOpenPicker);
  }

  /** Same bounded read/hash/private staging as the picker, using the OS URI grant. */
  prepareSystemLocalBookInput(uri: string, admitFileName?: (fileName: string) => boolean): Promise<LocalBookPreparation> {
    return this.localBooks.prepareSystemLocalBookInput(uri, admitFileName);
  }

  /**
   * Select and decode one Legado BookSource JSON document. The Host owns only
   * document authorization and bounded UTF-8 byte access; JSON shape and
   * `source.import` semantics remain in the source feature gateway / Rust Core.
   */
  selectBookSourceJson(): Promise<BookSourceJsonSelection | undefined> {
    return this.jsonDocuments.selectBookSourceJson();
  }

  /** Select one Core-owned portable rule bundle; Host only transports bytes. */
  selectRuleBundleJson(): Promise<BookSourceJsonSelection | undefined> {
    return this.jsonDocuments.selectRuleBundleJson();
  }

  selectRssSourceJson(): Promise<BookSourceJsonSelection | undefined> {
    return this.jsonDocuments.selectRssSourceJson();
  }

  /** Acquire a portable JSON document from an HTTP(S) URL through Host I/O. */
  loadOnlineJsonDocument(onlineUrl: string): Promise<JsonImportDocument> {
    return this.jsonDocuments.loadOnlineJsonDocument(onlineUrl);
  }

  /**
   * Save a Core-produced Legado BookSource JSON document through the system
   * document picker. Core owns serialization; Host owns only user-authorized
   * destination selection and byte-exact UTF-8 I/O.
   */
  saveBookSourceJson(text: string, suggestedFileName: string): Promise<string | undefined> {
    return this.jsonDocuments.saveBookSourceJson(text, suggestedFileName);
  }

  /** Save a byte-exact Core rule bundle through the system document picker. */
  saveRuleBundleJson(text: string, suggestedFileName: string): Promise<string | undefined> {
    return this.jsonDocuments.saveRuleBundleJson(text, suggestedFileName);
  }

  saveRssSourceJson(text: string, suggestedFileName: string): Promise<string | undefined> {
    return this.jsonDocuments.saveRssSourceJson(text, suggestedFileName);
  }

  /**
   * Commit the Host-owned source asset only after Core has accepted and
   * persisted the parsed book. All formats retain their immutable original
   * for resources, parser upgrades and interruption recovery.
   */
  commitLocalBookInput(input: LocalBookInput): Promise<LocalBookAssetCommit> {
    return this.localBooks.commitLocalBookInput(input);
  }

  /** Optional parser-upgrade input, confined to the retained immutable archive.
   * No picker permission, copying, hashing or parsing belongs on this Host path. */
  retainedLocalBookSourcePath(bookId: string, isCurrent: () => boolean): Promise<string | undefined> {
    return this.localBooks.retainedLocalBookSourcePath(bookId, isCurrent);
  }

  discardLocalBookInput(input: LocalBookInput): Promise<void> {
    return this.localBooks.discardLocalBookInput(input);
  }

  rollbackLocalBookAsset(commit: LocalBookAssetCommit): Promise<void> {
    return this.localBooks.rollbackLocalBookAsset(commit);
  }

  /**
   * Release the Host-owned source archive after Core has committed a local
   * book deletion. The legacy EPUB name remains eligible for cleanup after migration.
   */
  releaseLocalBookAsset(bookId: string): Promise<void> {
    return this.localBooks.releaseLocalBookAsset(bookId);
  }

  /**
   * Retain one opaque Core compensation token when the visible shelf commit
   * succeeded but `import.finalize` did not receive an acknowledgement.
   * This file is app-private, bounded, and atomically replaced; no token is
   * written to logs, diagnostics, page state, or user export files.
   */
  enqueuePendingLocalImportFinalize(rollbackToken: JsonObject): Promise<void> {
    return this.localBooks.enqueuePendingLocalImportFinalize(rollbackToken);
  }

  /** Read validated opaque cleanup work for the runtime startup drain. */
  readPendingLocalImportFinalizes(): Promise<PendingLocalImportFinalize[]> {
    return this.localBooks.readPendingLocalImportFinalizes();
  }

  /** Remove one cleanup entry only after Core has accepted `import.finalize`. */
  removePendingLocalImportFinalize(transactionId: string): Promise<void> {
    return this.localBooks.removePendingLocalImportFinalize(transactionId);
  }
}
