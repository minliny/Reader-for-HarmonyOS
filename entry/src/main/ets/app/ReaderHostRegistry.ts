import {
  MangaImageTransferHost,
  type MangaImageDecodeTransport,
} from '../platform/reading-resources/MangaImagePlatform';
import common from '@ohos.app.ability.common';
import util from '@ohos.util';
import xml from '@ohos.xml';
import url from '@ohos.url';
import { errorMessageOf } from '../common/ErrorMessage';
import {
  CapabilityRouter,
  type JsonObject,
  type ReaderCoreAssetBridge,
  type ReaderCoreHostRequestEvent,
} from '@reader/core-harmony';
import { headerValue } from '../platform/network/HttpExecuteCodec';
import { MAX_READING_IMAGE_BYTES } from '../platform/reading-resources/ReadingImageDiskCache';
import { HttpExecuteHost, type SourceHttpDiagnosticRecord } from '../platform/network/HttpExecuteHost';
import { CookieSessionStore } from '../platform/network/CookieSessionStore';
import { ArkWebExecutor, type ArkWebLoginClearOutcome } from '../platform/network/ArkWebExecutor';
import {
  assertInteractiveLoginUrl,
  SourceLoginScopedState,
} from '../common/SourceLoginSession';
import { sourceLoginPageUrl } from './SourceLoginPageProjection';
import { approvedInteractiveSubresourceUrls } from '../platform/network/InteractiveNetworkPolicy';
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
  executeBrowserInteractiveCapability,
  executeCaptchaVerifyCapability,
} from './InteractiveHostCapabilityAdapter';
import {
  ReaderHostLocalBookAssets,
  type LocalBookAssetCommit,
  type LocalBookInput,
  type LocalBookPreparation,
} from './ReaderHostLocalBookAssets';
import { ReaderHostSnapshotStore } from './ReaderHostSnapshotStore';

export type { BookSourceJsonSelection, JsonImportDocument } from './ReaderHostJsonDocuments';
export type {
  LocalBookAssetCommit,
  LocalBookInput,
  LocalBookPreparation,
  PendingLocalImportFinalize,
} from './ReaderHostLocalBookAssets';

/** User-authorized JSON selection and byte transport only. */
export interface ReaderJsonDocumentHost {
  selectBookSourceJson(): Promise<BookSourceJsonSelection | undefined>;
  selectRuleBundleJson(): Promise<BookSourceJsonSelection | undefined>;
  loadOnlineJsonDocument(onlineUrl: string): Promise<JsonImportDocument>;
  saveBookSourceJson(text: string, suggestedFileName: string): Promise<string | undefined>;
  saveRuleBundleJson(text: string, suggestedFileName: string): Promise<string | undefined>;
}

/** Local-book picker, staging and retained-original facts only. */
export interface ReaderLocalBookHost {
  selectLocalBookInputs(canOpenPicker: () => boolean): Promise<LocalBookPreparation[]>;
  selectLocalBookUris(canOpenPicker: () => boolean): Promise<string[] | undefined>;
  stageSelectedLocalBookUri(uri: string): Promise<LocalBookPreparation>;
  prepareSystemLocalBookInput(uri: string, admitFileName?: (fileName: string) => boolean): Promise<LocalBookPreparation>;
  assertLocalBookImportReady?(input: LocalBookInput, reservedFinalizeCount?: number): Promise<void>;
  commitLocalBookInput(input: LocalBookInput): Promise<LocalBookAssetCommit>;
  retainedLocalBookSourcePath(bookId: string, isCurrent: () => boolean): Promise<string | undefined>;
  discardLocalBookInput(input: LocalBookInput): Promise<void>;
  releaseActiveLocalBookStage(input: LocalBookInput): void;
  rollbackLocalBookAsset(commit: LocalBookAssetCommit, beforeUnlink?: () => Promise<boolean>): Promise<void>;
}

/** Source login and sanitized transport diagnostics only. */
export interface ReaderSourceHost {
  clearSourceCookieSession(sourceId: string): Promise<void>;
  rememberSourceLoginState(sourceId: string, header: JsonObject | undefined, info: JsonObject | undefined,
    removedHeader?: boolean, sourceBaseUrl?: string): Promise<void>;
  sourceLoginHeader(sourceId: string): JsonObject | undefined;
  sourceLoginInfo(sourceId: string): JsonObject | undefined;
  openSourceLogin(sourceId: string, loginUrl: string, sourceName: string,
    isCurrent?: () => boolean, clearReport?: () => Promise<boolean>, subresourceUrls?: string[]): Promise<void>;
  executeSourceLoginRequest(request: JsonObject, current?: () => boolean): Promise<JsonObject>;
  takeSourceHttpDiagnostics(requestId: number): SourceHttpDiagnosticRecord[];
}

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
  private readonly startsNewWork: () => boolean;
  /** Updated login callbacks are Host-owned process state. They are keyed by
   * the opaque source/session id and are never placed in Core snapshots. */
  private readonly sourceLoginState: SourceLoginScopedState = new SourceLoginScopedState();
  private readonly sourceChecks = new Map<number, { onStage?: (stage: string) => void }>();
  private readonly snapshots: ReaderHostSnapshotStore;
  private readonly jsonDocuments: ReaderHostJsonDocuments;
  readonly localBooks: ReaderHostLocalBookAssets;

  constructor(context: common.UIAbilityContext, mangaOfflineProbe?: MangaOfflineNetworkProbe,
    publicFixture?: ReaderPublicFixtureScope, publicSearchHttpIsCurrent?: () => boolean,
    startsNewWork: () => boolean = (): boolean => true, scope?: object) {
    this.context = context;
    this.mangaOfflineProbe = mangaOfflineProbe;
    this.publicSearchHttpFixture = readerPublicSearchHttpFixtureMode(publicFixture?.id);
    this.publicSearchHttpIsCurrent = publicSearchHttpIsCurrent;
    this.startsNewWork = startsNewWork;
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
      startsNewWork,
      scope,
    );
  }

  attachAbilityContext(context: common.UIAbilityContext): void {
    this.context = context;
    this.jsonDocuments.attachAbilityContext(context);
    this.localBooks.attachAbilityContext(context);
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

  async rememberSourceLoginState(sourceId: string, header: JsonObject | undefined, info: JsonObject | undefined,
    removedHeader?: boolean, sourceBaseUrl?: string): Promise<void> {
    this.requireLiveHost();
    this.sourceLoginState.remember(sourceId, {
      sourceId, mode: 'form', updatedLoginHeader: header, updatedLoginInfo: info, removedLoginHeader: removedHeader,
    });
    if (removedHeader === true && sourceBaseUrl !== undefined) {
      await CookieSessionStore.instance.clearSession(sourceId, sourceBaseUrl);
    }
  }

  sourceLoginHeader(sourceId: string): JsonObject | undefined { return this.sourceLoginState.header(sourceId); }

  sourceLoginInfo(sourceId: string): JsonObject | undefined { return this.sourceLoginState.info(sourceId); }

  async openSourceLogin(sourceId: string, loginUrl: string, sourceName: string,
    isCurrent?: () => boolean, clearReport?: () => Promise<boolean>, subresourceUrls?: string[]): Promise<void> {
    this.requireLiveHost();
    const targetUrl = assertInteractiveLoginUrl(sourceLoginPageUrl(sourceId, loginUrl));
    const clearSession = clearReport === undefined ? undefined : async (): Promise<ArkWebLoginClearOutcome> => {
      let cookiesCleared = false;
      try {
        await this.clearSourceCookieSession(sourceId);
        cookiesCleared = true;
      } catch (_) {
        // Cookie cleanup and report persistence are reported independently.
      }
      let report: 'cleared' | 'unsupported' | 'failed' = 'failed';
      try {
        report = await clearReport() ? 'cleared' : 'unsupported';
      } catch (_) {
        // A failed report write remains explicit in the returned outcome.
      }
      return { cookiesCleared, report };
    };
    await ArkWebExecutor.instance.openInteractive(
      targetUrl,
      sourceId,
      `${sourceName} · 登录 / 验证`,
      isCurrent,
      clearSession,
      undefined,
      approvedInteractiveSubresourceUrls(subresourceUrls),
    );
  }

  /** Execute the request descriptor returned by source.login.submit directly
   * through the Host transport. `http.execute` is a capability callback, not
   * a public Core command and must never be sent back through runtime.request. */
  async executeSourceLoginRequest(request: JsonObject, current?: () => boolean): Promise<JsonObject> {
    this.requireLiveHost();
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
    const rawHeaders = params['headers'];
    if (rawHeaders === undefined) {
      return { ...params, headers: this.sourceLoginState.injectHeaders(sourceId, {}) };
    }
    if (rawHeaders === null || typeof rawHeaders !== 'object' || Array.isArray(rawHeaders)) return params;
    return { ...params, headers: this.sourceLoginState.injectHeaders(sourceId, rawHeaders as JsonObject) };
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

  /** `host.request` has no `command` field, and the interactive DTOs carry no
   * source-check marker. While Core waits on a `source.check.*` command, its
   * nested host requests are pumped under the same `event.requestId`, so the
   * Host `sourceChecks` lease plus Core's optional `diagnostic` envelope
   * (traceId/requestId/stage) identify a check-origin popup. `operationId`
   * names one host operation, not the parent command, so it is not used. */
  private sourceActionSuppressed(event: ReaderCoreHostRequestEvent): boolean {
    return this.isSourceCheckInteractiveRequest(event) || this.sourceChecks.has(event.requestId) ||
      !this.startsNewWork() || AppStorage.get<boolean>('readerAppForeground') === false;
  }

  private isSourceCheckInteractiveRequest(event: ReaderCoreHostRequestEvent): boolean {
    if (this.sourceChecks.has(event.requestId)) return true;
    const raw = event.params['diagnostic'];
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return false;
    const diagnostic = raw as JsonObject;
    const diagnosticRequestId = diagnostic['requestId'];
    if (typeof diagnosticRequestId === 'number' && this.sourceChecks.has(diagnosticRequestId)) return true;
    const traceId = diagnostic['traceId'];
    const stage = diagnostic['stage'];
    return typeof traceId === 'string' && traceId.length > 0 &&
      typeof diagnosticRequestId === 'number' && Number.isSafeInteger(diagnosticRequestId) &&
      typeof stage === 'string' && ['L2', 'L3', 'L4', 'L5'].includes(stage);
  }

  /** Host-side second line of defense: reject check-origin, background and
   * teardown interactive popups before any executor admission. */
  private interactivePopupDeniedReason(event: ReaderCoreHostRequestEvent): string | undefined {
    if (this.isSourceCheckInteractiveRequest(event)) return 'SOURCE_CHECK_INTERACTIVE_DENIED';
    if (!this.startsNewWork()) return 'INTERACTIVE_HOST_TEARDOWN';
    if (AppStorage.get<boolean>('readerAppForeground') === false) return 'INTERACTIVE_HOST_BACKGROUND';
    return undefined;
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

  async fetchReadingImageBytes(params: JsonObject, current: () => boolean,
    maxBytes: number = MAX_READING_IMAGE_BYTES, transferRequestId?: number): Promise<Uint8Array> {
    if (!current()) throw new Error('MANGA_RESOURCE_CANCELLED');
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_READING_IMAGE_BYTES)
      throw new Error('READING_IMAGE_DECODE_BUDGET');
    if (transferRequestId !== undefined) {
      const fixture = this.publicSearchHttpFixture === 'vm-journeys';
      const dataUri = fixture && this.publicSearchHttpIsCurrent?.() === true ? readerVmJourneyImageDataUri(params) : params['dataUri'];
      if (fixture && (this.publicSearchHttpIsCurrent?.() !== true || typeof dataUri !== 'string'))
        throw new Error('PUBLIC_FIXTURE_NETWORK_DISABLED');
      if (typeof dataUri === 'string') return ReadingBodyImageHost.instance.readDataUriBytes(dataUri, current, maxBytes);
      this.mangaOfflineProbe?.beforeImageHttp(transferRequestId);
    }
    const effectiveParams = this.injectSourceLoginHeaders(params);
    const response = await HttpExecuteHost.instance.executeBytes(effectiveParams, maxBytes, undefined, (): boolean => !current());
    if (!current()) throw new Error('MANGA_RESOURCE_CANCELLED');
    const status = response['status'];
    if (typeof status !== 'number' || !Number.isSafeInteger(status) || status < 200 || status >= 300) {
      const requestUrl = params['url'];
      throw readingImageHttpError(typeof status === 'number' && Number.isSafeInteger(status) ? status : 0,
        response.headers, response.bytes, typeof requestUrl === 'string' ? requestUrl : '');
    }
    if (response.bytes.length === 0 || response.bytes.length > maxBytes) throw new Error('READING_IMAGE_DECODE_BUDGET');
    return response.bytes;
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
        if (this.sourceActionSuppressed(event)) {
          return Promise.resolve({ accepted: false, action, sourceId: sourceId ?? '', suppressed: true, reason: 'source action suppressed' });
        }
        const published = publishReaderTransientFeedbackFromHost(message, action === 'longToast' ? 2200 : 2000,
          `core:${action}:${sourceId ?? ''}:${message}`);
        return Promise.resolve({ accepted: published, action, sourceId: sourceId ?? '' });
      }
      if (this.sourceActionSuppressed(event)) {
        return Promise.resolve({ accepted: false, action, sourceId: sourceId ?? '', suppressed: true, reason: 'source action suppressed' });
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
        return HttpExecuteHost.instance.executeForCore(
          request, event.requestId, event.operationId, undefined, (): boolean => !current(), sourceCheck,
        );
      }
      this.mangaOfflineProbe?.beforeCoreHttp(event.requestId);
      return HttpExecuteHost.instance.executeForCore(
        this.injectSourceLoginHeaders(event.params),
        event.requestId,
        event.operationId,
        event.params['responseAsset'] === true ? this.responseAssetBridge : undefined,
        undefined, sourceCheck,
      );
    }, (event: ReaderCoreHostRequestEvent): void => {
      HttpExecuteHost.instance.cancel(event.requestId);
    });
    router.register('manga.resource.transfer', (event: ReaderCoreHostRequestEvent): Promise<JsonObject> => {
      if (this.responseAssetBridge === undefined) return Promise.reject(new Error('MANGA_DECODE_ASSET_BRIDGE'));
      const transport: MangaImageDecodeTransport = {
        fetch: (params: JsonObject, current: () => boolean, maxBytes: number): Promise<Uint8Array> =>
          this.fetchReadingImageBytes(params, current, maxBytes, event.requestId),
      };
      return MangaImageTransferHost.instance.handle(event, this.responseAssetBridge, transport);
    }, (event: ReaderCoreHostRequestEvent): void => { MangaImageTransferHost.instance.cancel(event); });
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
    const interactiveCurrent = (): boolean =>
      this.startsNewWork() && AppStorage.get<boolean>('readerAppForeground') !== false;
    router.register('browser.interactive',
      (event: ReaderCoreHostRequestEvent): Promise<JsonObject> => {
        const denied = this.interactivePopupDeniedReason(event);
        if (denied !== undefined) return Promise.reject(new Error(denied));
        return executeBrowserInteractiveCapability(
          event.params,
          event.requestId,
          (targetUrl: string, profileId: string, title: string, reqId?: number, subresourceUrls?: string[],
            timeoutMs?: number): Promise<JsonObject> =>
            ArkWebExecutor.instance.openInteractive(targetUrl, profileId, title, interactiveCurrent, undefined, reqId,
              subresourceUrls, undefined, timeoutMs),
          (targetUrl: string): string => url.URL.parseURL(targetUrl).hostname,
        );
      },
      (event: ReaderCoreHostRequestEvent): void => {
        ArkWebExecutor.instance.cancel(event.requestId);
      });
    router.register('captcha.verify',
      (event: ReaderCoreHostRequestEvent): Promise<JsonObject> => {
        const denied = this.interactivePopupDeniedReason(event);
        if (denied !== undefined) return Promise.reject(new Error(denied));
        return executeCaptchaVerifyCapability(
          event.params,
          event.requestId,
          (imageUrl: string, profileId: string, title: string, reqId?: number, subresourceUrls?: string[],
            timeoutMs?: number): Promise<JsonObject> =>
            ArkWebExecutor.instance.openInteractive(imageUrl, profileId, title, interactiveCurrent, undefined, reqId,
              subresourceUrls, true, timeoutMs),
          (imageUrl: string): string => url.URL.parseURL(imageUrl).hostname,
        );
      },
      (event: ReaderCoreHostRequestEvent): void => {
        ArkWebExecutor.instance.cancel(event.requestId);
      });
    return router;
  }

  /**
   * Select and decode one Legado BookSource JSON document. The Host owns only
   * document authorization and bounded UTF-8 byte access; JSON shape and
   * `source.import` semantics remain in the source feature gateway / Rust Core.
   */
  selectBookSourceJson(): Promise<BookSourceJsonSelection | undefined> {
    this.requireLiveHost();
    return this.jsonDocuments.selectBookSourceJson();
  }

  /** Select one Core-owned portable rule bundle; Host only transports bytes. */
  selectRuleBundleJson(): Promise<BookSourceJsonSelection | undefined> {
    this.requireLiveHost();
    return this.jsonDocuments.selectRuleBundleJson();
  }

  /** Acquire a portable JSON document from an HTTP(S) URL through Host I/O. */
  loadOnlineJsonDocument(onlineUrl: string): Promise<JsonImportDocument> {
    this.requireLiveHost();
    return this.jsonDocuments.loadOnlineJsonDocument(onlineUrl);
  }

  /**
   * Save a Core-produced Legado BookSource JSON document through the system
   * document picker. Core owns serialization; Host owns only user-authorized
   * destination selection and byte-exact UTF-8 I/O.
   */
  saveBookSourceJson(text: string, suggestedFileName: string): Promise<string | undefined> {
    this.requireLiveHost();
    return this.jsonDocuments.saveBookSourceJson(text, suggestedFileName);
  }

  /** Save a byte-exact Core rule bundle through the system document picker. */
  saveRuleBundleJson(text: string, suggestedFileName: string): Promise<string | undefined> {
    this.requireLiveHost();
    return this.jsonDocuments.saveRuleBundleJson(text, suggestedFileName);
  }

  private requireLiveHost(): void {
    if (!this.startsNewWork()) throw new Error('Reader Host is no longer available after teardown');
  }
}

/** Response diagnostics only. Never retain an image URL, cookie or error body. */
class ReadingImageHttpError extends Error {
  readonly status: number;
  constructor(code: string, status: number) { super(code); this.status = status; }
}

function signedRequest(requestUrl: string): boolean {
  try {
    const query = url.URL.parseURL(requestUrl).params;
    return (query.has('X-Amz-Signature') && query.has('X-Amz-Credential')) ||
      (query.has('X-Goog-Signature') && query.has('X-Goog-Credential')) ||
      (query.has('Signature') && query.has('Expires') && (query.has('Key-Pair-Id') || query.has('AWSAccessKeyId')));
  } catch (_) { return false; }
}

/** Use the platform XML parser for the documented object-storage Error envelope.
 * Bounded input, no DTD; absence/malformed/ambiguous data never permits refresh. */
function expiredEnvelope(headers: Record<string, string>, bytes: Uint8Array): boolean {
  if (bytes.length === 0 || bytes.length > 8192) return false;
  const contentType = (headerValue(headers, 'content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/xml' && contentType !== 'text/xml') return false;
  let code = ''; let message = ''; let codes = 0; let messages = 0;
  try {
    const parser = new xml.XmlPullParser(bytes.slice().buffer, 'UTF-8');
    parser.parseXml({ supportDoctype: false, ignoreNameSpace: false,
      tagValueCallbackFunction: (name: string, value: string): boolean => {
        if (name === 'Code') { code = value.trim(); codes++; }
        if (name === 'Message') { message = value.trim(); messages++; }
        return codes <= 1 && messages <= 1;
      } });
    return codes === 1 && messages <= 1 && (code === 'RequestExpired' || code === 'ExpiredToken' ||
      (code === 'AccessDenied' && message === 'Request has expired'));
  } catch (_) { return false; }
}

function readingImageHttpError(status: number, headers: Record<string, string>, bytes: Uint8Array,
  requestUrl: string): ReadingImageHttpError {
  if (status === 401) return new ReadingImageHttpError('READING_IMAGE_AUTH_REQUIRED', status);
  const serviceCode = headerValue(headers, 'x-amz-error-code');
  if ((status === 400 || status === 403) && signedRequest(requestUrl) &&
    (serviceCode === 'RequestExpired' || serviceCode === 'ExpiredToken' || expiredEnvelope(headers, bytes))) {
    return new ReadingImageHttpError('READING_IMAGE_SIGNATURE_EXPIRED', status);
  }
  if (status === 403) return new ReadingImageHttpError((headerValue(headers, 'www-authenticate') ?? '').trim().length > 0 ?
    'READING_IMAGE_AUTH_REQUIRED' : 'READING_IMAGE_ACCESS_DENIED', status);
  if (status === 429) return new ReadingImageHttpError('READING_IMAGE_RATE_LIMITED', status);
  return new ReadingImageHttpError('READING_IMAGE_HTTP_FAILED', status);
}
