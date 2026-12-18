import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import { catalogCurrentChapterRecoveryMessage, errorMessageOf, isNetworkEnvironmentFailure } from '../ErrorMessage.ts';
import type { LocalReadingDownloadState, LocalReadingLayout, LocalReadingResolvedLocation } from './LocalReadingFlowTypes';

export const READING_CATALOG_SOURCE_SWITCH_PENDING = '正在处理换源，请在换源完成后重试打开目录。';

export type RemoteReadingCommand =
  'book.search' | 'book.detail' | 'book.toc' | 'chapter.content' |
  'reading.progress.get' | 'reader.location.resolve' | 'reading.progress.update' |
  'reading.progress.operation.query' | 'cache.book.status' | 'search.content' | 'source.list';

export type RemoteReadingErrorCode =
  'invalidInput' | 'unsupportedHostCapability' | 'invalidResponse' |
  'identityMismatch' | 'missingTocUrl' | 'emptyToc' |
  'chapterNotFound' | 'chapterNotDownloaded' | 'cachedSessionUnavailable' |
  'nonTextChapter' | 'commandFailed' | 'cancelled' | 'storageFailure' |
  'sourceVersionChanged' | 'sourceSwitchPending' | 'cacheDerivedCorrupt' | 'positionContextStale' | 'networkEnvironment';

export type RemoteReadingFailureCategory = 'CACHE_MISSING' | 'CACHE_DERIVED_CORRUPT' |
  'STORAGE_FAILURE' | 'CANCELLED' | 'IDENTITY_MISMATCH' | 'SOURCE_VERSION_CHANGED' | 'SOURCE_SWITCH_PENDING' |
  'SOURCE_HTTP_FAILED' | 'SOURCE_RESPONSE_FORMAT' | 'SOURCE_RULE_FAILED' |
  'SOURCE_TOC_EMPTY' | 'SOURCE_CONTENT_EMPTY' | 'SOURCE_DISABLED' | 'SOURCE_UNAVAILABLE' |
  'SOURCE_AUTH_REQUIRED' | 'SOURCE_PAYWALL' | 'LOCAL_BOOK_UNMATERIALIZED' |
  'POSITION_CONTEXT_STALE' | 'NETWORK_ENVIRONMENT';

export type RemoteReadingHostCapabilityId =
  'httpExecute' | 'responseCharsetDecoding' | 'platformCookieJar' |
  'session' | 'nonUtf8RequestBody' | 'redirectFinalUrl';

export type RemoteReadingHostCapabilityStatus = 'attemptable' | 'unsupported';

export type RemoteReadingHostCapabilityFact = {
  id: RemoteReadingHostCapabilityId;
  status: RemoteReadingHostCapabilityStatus;
  reason: string;
};

export type RemoteReadingVariable = {
  name: string;
  value: string;
};

export type RemoteReadingIdentity = {
  sourceId: string;
  bookId: string;
};

export interface CacheChapterStatus {
  index: number;
  state?: LocalReadingDownloadState;
  cachedBytes?: number;
  maxAttempts?: number;
  title?: string;
  url?: string;
  navigable?: boolean;
  level?: number;
  proofState?: string;
  resumeOnly?: boolean;
  mangaManifestVersion?: string;
  lastError?: string;
  variables: unknown;
  raw: JsonObject;
}

export interface CacheBookStatus {
  chapters: CacheChapterStatus[];
  raw: JsonObject;
}

/** Read only this book's canonical catalog and optional cache/queue metadata. */
export async function readCacheBookStatus(
  request: (method: 'cache.book.status', params: JsonObject) => Promise<ReaderCoreResultEvent>,
  identity: RemoteReadingIdentity,
  includeChapterStates: boolean = true,
): Promise<CacheBookStatus> {
  const command = 'cache.book.status';
  const { data } = await request(command, {
    sourceId: identity.sourceId, bookId: identity.bookId, includeGlobalStats: false, includeChapterStates,
  });
  if (data['sourceId'] !== identity.sourceId || data['bookId'] !== identity.bookId)
    throw new RemoteReadingGatewayError('identityMismatch', `${command} returned a mismatched book identity`, command);
  const rawChapters = data['chapters'];
  if (!Array.isArray(rawChapters))
    throw new RemoteReadingGatewayError('invalidResponse', `${command} returned invalid chapters`, command);
  const seen = new Set<number>();
  const chapters = rawChapters.map((value: unknown): CacheChapterStatus => {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
      throw new RemoteReadingGatewayError('invalidResponse', `${command} chapter must be an object`, command);
    const raw = value as JsonObject;
    const index = cacheStatusNumber(raw['chapterIndex']);
    if (index === undefined || seen.has(index))
      throw new RemoteReadingGatewayError('invalidResponse', `${command} returned an invalid or duplicate chapterIndex`, command);
    seen.add(index);
    const state = raw['state'];
    const manifest = cacheStatusString(raw['mangaManifestVersion']);
    return {
      index, state: state === 'missing' || state === 'queued' || state === 'paused' ||
        state === 'inProgress' || state === 'cached' || state === 'completed' ||
        state === 'failed' || state === 'cancelled' ? state : undefined,
      cachedBytes: cacheStatusNumber(raw['cachedBytes']), maxAttempts: cacheStatusNumber(raw['maxAttempts']),
      title: cacheStatusString(raw['title']), url: cacheStatusString(raw['url']),
      navigable: typeof raw['navigable'] === 'boolean' ? raw['navigable'] : undefined,
      level: cacheStatusNumber(raw['level']), proofState: cacheStatusString(raw['proofState']),
      resumeOnly: typeof raw['resumeOnly'] === 'boolean' ? raw['resumeOnly'] : undefined,
      mangaManifestVersion: manifest?.trim() ? manifest : undefined, lastError: cacheStatusString(raw['lastError']),
      variables: raw['variables'], raw,
    };
  });
  return { chapters, raw: data };
}

function cacheStatusString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function cacheStatusNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export type ChapterPublicationFailureCode =
  'SOURCE_SWITCH_POSITION_PROTECTION' | 'SQLITE_WRITE_FAILURE' | 'OTHER_STORAGE_FAILURE';

export type RemoteReadingStorageReason =
  'SOURCE_SWITCH_PENDING' | 'SOURCE_SWITCH_CONFLICT' | 'CATALOG_PUBLICATION_CHANGED' |
  'READING_PREPARATION_FENCE_REJECTED' | 'LIBRARY_WRITE_SCOPE_STALE';

export type RemoteReadingTocDiagnostic = {
  sourceId: string;
  bookId: string;
  tocUrl: string;
  returnedEntryCount: number;
  readableEntryCount?: number;
  responseBytes?: number;
  firstResponseBytes?: number;
  responseDigest?: string;
  firstResponseDigest?: string;
  finalUrlDigest?: string;
  httpStatus?: number;
  requestId?: number;
  chapterPublicationFailure?: ChapterPublicationFailureCode;
  recoveryHint?: string;
  storageReason?: string;
};

/**
 * A typed feature-boundary failure. UI code may classify it, but must not
 * replace a blocked transport capability with a fake remote-reading result.
 */
export class RemoteReadingGatewayError extends Error {
  readonly code: RemoteReadingErrorCode;
  readonly command: RemoteReadingCommand | undefined;
  readonly capability: RemoteReadingHostCapabilityId | undefined;
  readonly diagnostic: RemoteReadingTocDiagnostic | undefined;
  readonly category: RemoteReadingFailureCategory;
  readonly causeValue: unknown;
  readonly transientTransport: boolean;
  readonly previousCategory: RemoteReadingFailureCategory | undefined;

  constructor(
    code: RemoteReadingErrorCode,
    message: string,
    command: RemoteReadingCommand | undefined = undefined,
    capability: RemoteReadingHostCapabilityId | undefined = undefined,
    diagnostic: RemoteReadingTocDiagnostic | undefined = undefined,
    causeValue: unknown = undefined,
    category?: RemoteReadingFailureCategory,
    transientTransport: boolean = false,
    previousCategory?: RemoteReadingFailureCategory,
  ) {
    super(message);
    this.name = 'RemoteReadingGatewayError';
    this.code = code;
    this.command = command;
    this.capability = capability;
    this.diagnostic = diagnostic;
    this.causeValue = causeValue;
    this.category = category ?? remoteReadingCategoryForCode(code);
    this.transientTransport = transientTransport;
    this.previousCategory = previousCategory;
  }
}

function remoteReadingCategoryForCode(code: RemoteReadingErrorCode): RemoteReadingFailureCategory {
  switch (code) {
    case 'networkEnvironment': return 'NETWORK_ENVIRONMENT';
    case 'positionContextStale': return 'POSITION_CONTEXT_STALE';
    case 'cancelled': return 'CANCELLED';
    case 'storageFailure': return 'STORAGE_FAILURE';
    case 'sourceVersionChanged': return 'SOURCE_VERSION_CHANGED';
    case 'sourceSwitchPending': return 'SOURCE_SWITCH_PENDING';
    case 'identityMismatch': return 'IDENTITY_MISMATCH';
    case 'cachedSessionUnavailable': case 'chapterNotDownloaded': return 'CACHE_MISSING';
    case 'cacheDerivedCorrupt': return 'CACHE_DERIVED_CORRUPT';
    case 'emptyToc': return 'SOURCE_TOC_EMPTY';
    case 'commandFailed': case 'unsupportedHostCapability': return 'SOURCE_HTTP_FAILED';
    default: return 'SOURCE_RESPONSE_FORMAT';
  }
}

/** Select summaries only; never copy Host headers, cookie sessions or URLs to logs. */
export function remoteReadingHttpSummary(value: unknown): Partial<RemoteReadingTocDiagnostic> {
  const summary: Partial<RemoteReadingTocDiagnostic> = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return summary;
  const raw = value as JsonObject;
  for (const name of ['responseBytes', 'firstResponseBytes', 'httpStatus'] as const) {
    const candidate = raw[name] ?? (name === 'httpStatus' ? raw['status'] : undefined);
    if (typeof candidate === 'number' && Number.isSafeInteger(candidate) && candidate >= 0) summary[name] = candidate;
  }
  for (const name of ['responseDigest', 'firstResponseDigest', 'finalUrlDigest'] as const) {
    const candidate = raw[name];
    if (typeof candidate === 'string' && /^[a-f0-9]{64}$/i.test(candidate)) summary[name] = candidate;
  }
  return summary;
}

export function isRemoteReadingCacheRecoveryEligible(error: unknown): boolean {
  return error instanceof RemoteReadingGatewayError &&
    (error.code === 'cachedSessionUnavailable' || error.code === 'cacheDerivedCorrupt');
}

/**
 * Current source-grounded HarmonyOS Host capability facts.
 *
 * This product contract records only whether the current Host implementation
 * can attempt a capability. VM/device evidence belongs in the root audit and
 * must never be embedded as a runtime fact.
 */
export function remoteReadingHostCapabilitySnapshot(): RemoteReadingHostCapabilityFact[] {
  return [
    {
      id: 'httpExecute',
      status: 'attemptable',
      reason: 'Harmony Host registers bounded http.execute request handling',
    },
    {
      id: 'responseCharsetDecoding',
      status: 'attemptable',
      reason: 'Harmony Host decodes response bytes through the shared charset policy',
    },
    {
      id: 'platformCookieJar',
      status: 'attemptable',
      reason: 'Harmony Host owns a source-scoped persistent cookie session store',
    },
    {
      id: 'session',
      status: 'attemptable',
      reason: 'opaque source sessions are routed through the Host cookie store',
    },
    {
      id: 'nonUtf8RequestBody',
      status: 'attemptable',
      reason: 'Harmony Host encodes request bodies through the shared text encoding policy',
    },
    {
      id: 'redirectFinalUrl',
      status: 'attemptable',
      reason: 'Harmony Host follows bounded redirects and returns the final URL',
    },
  ];
}

/** Fail before Core/Host I/O when a source is already known to need a blocked capability. */
export function assertRemoteReadingHostRequirements(requirements: RemoteReadingHostCapabilityId[]): void {
  const facts = remoteReadingHostCapabilitySnapshot();
  for (const requirement of requirements) {
    let matched: RemoteReadingHostCapabilityFact | undefined = undefined;
    for (const fact of facts) {
      if (fact.id === requirement) {
        matched = fact;
        break;
      }
    }
    if (matched === undefined) {
      throw new RemoteReadingGatewayError('invalidInput', `unknown remote-reading Host capability: ${requirement}`);
    }
    if (matched.status === 'unsupported') {
      throw new RemoteReadingGatewayError(
        'unsupportedHostCapability',
        matched.reason,
        undefined,
        matched.id,
      );
    }
  }
}

export function createRemoteReadingIdentity(sourceId: string, bookId: string): RemoteReadingIdentity {
  assertRemoteReadingNonBlankString(sourceId, 'sourceId');
  assertRemoteReadingNonBlankString(bookId, 'bookId');
  if (sourceId === 'local') {
    throw new RemoteReadingGatewayError(
      'invalidInput',
      'remote reading does not accept the local source identity',
    );
  }
  return { sourceId, bookId };
}

export function assertRemoteReadingNonBlankString(value: string, field: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RemoteReadingGatewayError('invalidInput', `${field} must be a non-blank string`);
  }
}

/** Decode a Core string map without leaking JsonObject into page state. */
export function decodeRemoteReadingVariables(
  value: unknown,
  context: string,
  optional: boolean = false,
): RemoteReadingVariable[] {
  if ((value === undefined || value === null) && optional) {
    return [];
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RemoteReadingGatewayError('invalidResponse', `${context} returned invalid variables`);
  }
  const raw = value as JsonObject;
  const names = Object.keys(raw).sort();
  const variables: RemoteReadingVariable[] = [];
  for (const name of names) {
    const variableValue = raw[name];
    if (typeof variableValue !== 'string') {
      throw new RemoteReadingGatewayError('invalidResponse', `${context} returned non-string variables`);
    }
    variables.push({ name, value: variableValue });
  }
  return variables;
}

/**
 * Merge Legado continuation variables in protocol order. Later stages win:
 * search item < detail < individual TOC entry.
 */
export function mergeRemoteReadingVariables(
  base: RemoteReadingVariable[],
  override: RemoteReadingVariable[],
): RemoteReadingVariable[] {
  const merged: RemoteReadingVariable[] = [];
  for (const variable of base) {
    upsertRemoteReadingVariable(merged, variable);
  }
  for (const variable of override) {
    upsertRemoteReadingVariable(merged, variable);
  }
  merged.sort((left: RemoteReadingVariable, right: RemoteReadingVariable): number =>
    left.name.localeCompare(right.name));
  return merged;
}

export function encodeRemoteReadingVariables(variables: RemoteReadingVariable[]): JsonObject {
  const encoded: JsonObject = {};
  for (const variable of variables) {
    assertRemoteReadingNonBlankString(variable.name, 'variable.name');
    if (typeof variable.value !== 'string') {
      throw new RemoteReadingGatewayError('invalidInput', 'variable.value must be a string');
    }
    encoded[variable.name] = variable.value;
  }
  return encoded;
}

/** Convert known Host fail-closed messages into stable feature capability errors. */
export function classifyRemoteReadingCommandFailure(
  command: RemoteReadingCommand,
  error: unknown,
): RemoteReadingGatewayError {
  if (error instanceof RemoteReadingGatewayError) {
    return error;
  }
  const message = errorMessageOf(error);
  const raw = error !== null && typeof error === 'object' ? error as {
    code?: unknown; details?: JsonObject; error?: { code?: unknown; details?: JsonObject };
    event?: { requestId?: number; error?: { code?: unknown; details?: JsonObject } };
  } : undefined;
  const code = raw?.event?.error?.code ?? raw?.code ?? raw?.error?.code;
  const details = raw?.event?.error?.details ?? raw?.details ?? raw?.error?.details;
  const diagnostic: RemoteReadingTocDiagnostic = {sourceId:'',bookId:'',tocUrl:'',returnedEntryCount:0,
    requestId:raw?.event?.requestId,
    ...remoteReadingHttpSummary(details)};
  const category = details?.['category'];
  const reason = details?.['reason'];
  const storageReason = details?.['storageReason'];
  if (typeof storageReason === 'string' &&
    (storageReason === 'SOURCE_SWITCH_PENDING' || storageReason === 'SOURCE_SWITCH_CONFLICT' ||
      storageReason === 'CATALOG_PUBLICATION_CHANGED' || storageReason === 'READING_PREPARATION_FENCE_REJECTED' ||
      storageReason === 'LIBRARY_WRITE_SCOPE_STALE')) {
    diagnostic.storageReason = storageReason;
  }
  // Source login/check failures are classified before generic HTTP categories
  // so a protected source is never reported as a network failure.
  if (reason === 'SOURCE_LOGIN_REQUIRED' || reason === 'SOURCE_LOGIN_CHECK_FAILED') {
    return new RemoteReadingGatewayError('commandFailed', message, command, undefined,
      diagnostic, error, 'SOURCE_AUTH_REQUIRED');
  }
  const catalogRecovery = catalogCurrentChapterRecoveryMessage(error);
  if (catalogRecovery !== undefined) {
    // A refused catalog update is a retained-position recovery. It must not
    // mark the source failed, trigger candidate fallback or derived cleanup.
    return new RemoteReadingGatewayError('positionContextStale', catalogRecovery, command,
      undefined, diagnostic, error);
  }
  if (isNetworkEnvironmentFailure(error)) {
    return new RemoteReadingGatewayError('networkEnvironment', message, command, undefined, diagnostic, error);
  }
  if (code === 'CANCELLED' || /cancelled|canceled|已取消/i.test(message)) {
    return new RemoteReadingGatewayError('cancelled', message, command, undefined, diagnostic, error);
  }
  if (command === 'search.content' && (details?.['reason'] === 'CONTENT_SEARCH_STALE' || details?.['reason'] === 'CONTENT_SEARCH_EXPIRED')) {
    return new RemoteReadingGatewayError('positionContextStale',
      '搜索期间正文或处理状态已更新，请重新搜索。', command, undefined, diagnostic, error);
  }
  if (details?.['requiresPositionMigration'] === true || reason === 'POSITION_CONTEXT_STALE' ||
    reason === 'PROCESSING_CONTEXT_STALE') {
    const hint = typeof details?.['recovery'] === 'string' ? details['recovery'] : undefined;
    if (hint !== undefined) {
      diagnostic.recoveryHint = hint;
    }
    const recovery = details?.['reason'] === 'PROCESSING_CONTEXT_STALE' ?
      (hint === 'reimport_original_with_position_migration' ?
        '当前正文处理结果与原阅读位置暂时无法核对，原位置已保留。请重新导入本地原书以迁移位置，或检查简繁转换和正文替换后重试。' :
        '当前正文处理结果与原阅读位置暂时无法核对，原位置已保留。可在阅读设置中检查简繁转换和正文替换后重试，或切换书源。') :
      '正文版本与原阅读位置暂时无法核对，已保留原位置。请重新打开章节，或从目录选择其他章节。';
    return new RemoteReadingGatewayError('positionContextStale', recovery, command, undefined, diagnostic, error);
  }
  if (code === 'TIMEOUT' || code === 'BUSY' || code === 'RESOURCE_EXHAUSTED' || reason === 'PREPARATION_STALE') {
    return new RemoteReadingGatewayError('commandFailed', message, command, undefined, diagnostic, error,
      'SOURCE_RESPONSE_FORMAT');
  }
  if (reason === 'sourceVersionDrift' || category === 'SOURCE_VERSION_CHANGED') {
    return new RemoteReadingGatewayError('sourceVersionChanged', message, command, undefined, diagnostic, error);
  }
  if (category === 'CACHE_MISSING' && command === 'chapter.content') {
    return new RemoteReadingGatewayError('chapterNotDownloaded', message, command, undefined, diagnostic, error);
  }
  if (category === 'CACHE_DERIVED_CORRUPT') return new RemoteReadingGatewayError('cacheDerivedCorrupt', message, command, undefined, diagnostic, error);
  if (category === 'STORAGE_FAILURE') {
    const publicationFailure = details?.['chapterPublicationFailure'];
    if (command === 'chapter.content' && (publicationFailure === 'SOURCE_SWITCH_POSITION_PROTECTION' ||
      publicationFailure === 'SQLITE_WRITE_FAILURE' || publicationFailure === 'OTHER_STORAGE_FAILURE')) {
      diagnostic.chapterPublicationFailure = publicationFailure;
    }
    return new RemoteReadingGatewayError('storageFailure', message, command, undefined, diagnostic, error);
  }
  if (category === 'SOURCE_DISABLED') {
    return new RemoteReadingGatewayError('commandFailed', message, command, undefined, diagnostic, error, 'SOURCE_DISABLED');
  }
  if (category === 'SOURCE_CONTENT_EMPTY') {
    return new RemoteReadingGatewayError('invalidResponse', message, command, undefined, diagnostic, error, 'SOURCE_CONTENT_EMPTY');
  }
  if (category === 'SOURCE_TOC_EMPTY') {
    return new RemoteReadingGatewayError('emptyToc', message, command, undefined, diagnostic, error, 'SOURCE_TOC_EMPTY');
  }
  if (category === 'SOURCE_HTTP_FAILED') {
    const cause = details?.['cause'];
    const transport = cause !== null && typeof cause === 'object' && !Array.isArray(cause) ? cause as JsonObject : details;
    const transient = transport?.['category'] === 'SOURCE_HTTP_FAILED' && transport['phase'] === 'transport' &&
      transport['transient'] === true;
    return new RemoteReadingGatewayError('commandFailed', message, command, undefined, diagnostic, error,
      'SOURCE_HTTP_FAILED', transient);
  }
  if (category === 'SOURCE_RULE_FAILED' || category === 'SOURCE_RESPONSE_FORMAT') {
    return new RemoteReadingGatewayError('invalidResponse', message, command, undefined,
      diagnostic, error, category);
  }
  if (category === 'SOURCE_SWITCH_PENDING') {
    return new RemoteReadingGatewayError('sourceSwitchPending', message, command, undefined,
      diagnostic, error, 'SOURCE_SWITCH_PENDING');
  }
  if (category === 'IDENTITY_MISMATCH') {
    return new RemoteReadingGatewayError('identityMismatch', message, command, undefined,
      diagnostic, error, 'IDENTITY_MISMATCH');
  }
  if (category === 'POSITION_CONTEXT_STALE') {
    return new RemoteReadingGatewayError('positionContextStale', message, command, undefined,
      diagnostic, error, 'POSITION_CONTEXT_STALE');
  }
  if (category === 'LOCAL_BOOK_UNMATERIALIZED' || category === 'SOURCE_UNAVAILABLE' ||
    category === 'SOURCE_AUTH_REQUIRED' || category === 'SOURCE_PAYWALL') {
    return new RemoteReadingGatewayError('commandFailed', message, command, undefined,
      diagnostic, error, category);
  }
  if (message.indexOf('usePlatformCookieJar is not supported') >= 0) {
    return new RemoteReadingGatewayError(
      'unsupportedHostCapability', message, command, 'platformCookieJar',
    );
  }
  if (message.indexOf('session is not supported') >= 0) {
    return new RemoteReadingGatewayError('unsupportedHostCapability', message, command, 'session');
  }
  if (message.indexOf('non-UTF-8 request charset is not supported') >= 0) {
    return new RemoteReadingGatewayError(
      'unsupportedHostCapability', message, command, 'nonUtf8RequestBody',
    );
  }
  return new RemoteReadingGatewayError('commandFailed', `${command} failed: ${message}`, command, undefined, diagnostic, error);
}

const REMOTE_READING_STORAGE_REASONS: string[] = [
  'SOURCE_SWITCH_PENDING', 'SOURCE_SWITCH_CONFLICT', 'CATALOG_PUBLICATION_CHANGED',
  'READING_PREPARATION_FENCE_REJECTED', 'LIBRARY_WRITE_SCOPE_STALE',
];

function remoteReadingDetailsOf(error: unknown): JsonObject | undefined {
  if (error === null || typeof error !== 'object') return undefined;
  const raw = error as {
    details?: JsonObject; error?: { details?: JsonObject };
    event?: { error?: { details?: JsonObject } }; causeValue?: unknown;
  };
  const direct = raw.event?.error?.details ?? raw.details ?? raw.error?.details;
  if (direct !== undefined) return direct;
  if (raw.causeValue !== undefined && raw.causeValue !== error) return remoteReadingDetailsOf(raw.causeValue);
  return undefined;
}

export function remoteReadingPublicationFailureOf(error: unknown): ChapterPublicationFailureCode | undefined {
  if (error instanceof RemoteReadingGatewayError) {
    const fromDiagnostic = error.diagnostic?.chapterPublicationFailure;
    if (fromDiagnostic !== undefined) return fromDiagnostic;
  }
  const details = remoteReadingDetailsOf(error);
  const value = details?.['chapterPublicationFailure'];
  if (value === 'SOURCE_SWITCH_POSITION_PROTECTION' || value === 'SQLITE_WRITE_FAILURE' ||
    value === 'OTHER_STORAGE_FAILURE') return value;
  const message = errorMessageOf(error);
  if (message.indexOf('SOURCE_SWITCH_POSITION_PROTECTION') >= 0) return 'SOURCE_SWITCH_POSITION_PROTECTION';
  if (message.indexOf('SQLITE_WRITE_FAILURE') >= 0) return 'SQLITE_WRITE_FAILURE';
  if (message.indexOf('OTHER_STORAGE_FAILURE') >= 0) return 'OTHER_STORAGE_FAILURE';
  return undefined;
}

export function remoteReadingRecoveryHintOf(error: unknown): string | undefined {
  if (error instanceof RemoteReadingGatewayError) {
    const diagnostic = error.diagnostic;
    if (diagnostic?.recoveryHint !== undefined && diagnostic.recoveryHint.length > 0) return diagnostic.recoveryHint;
    if (diagnostic?.storageReason !== undefined && diagnostic.storageReason.length > 0) return diagnostic.storageReason;
  }
  const details = remoteReadingDetailsOf(error);
  const storageReason = details?.['storageReason'];
  if (typeof storageReason === 'string' && REMOTE_READING_STORAGE_REASONS.indexOf(storageReason) >= 0) {
    return storageReason;
  }
  const recovery = details?.['recovery'];
  if (typeof recovery === 'string' && recovery.length > 0) return recovery;
  const reason = details?.['reason'];
  if (typeof reason === 'string' && (REMOTE_READING_STORAGE_REASONS.indexOf(reason) >= 0 ||
    reason === 'reimport_original_with_position_migration' || reason === 'check_processing_settings')) {
    return reason;
  }
  const message = errorMessageOf(error);
  const tokens = REMOTE_READING_STORAGE_REASONS.concat([
    'reimport_original_with_position_migration', 'check_processing_settings',
  ]);
  for (const token of tokens) {
    if (message.indexOf(token) >= 0) return token;
  }
  return undefined;
}

/** Keep Core structured diagnostics when a failure must cross a string-only boundary. */
export function remoteReadingFailureMessageWithDetails(error: unknown): string {
  const message = errorMessageOf(error);
  const tokens: string[] = [];
  const append = (value: unknown): void => {
    if (typeof value !== 'string' || value.length === 0) return;
    if (message.indexOf(value) >= 0 || tokens.indexOf(value) >= 0) return;
    tokens.push(value);
  };
  if (error instanceof RemoteReadingGatewayError) {
    append(error.diagnostic?.storageReason);
    append(error.diagnostic?.recoveryHint);
    append(error.diagnostic?.chapterPublicationFailure);
    append(error.category);
  } else {
    const details = remoteReadingDetailsOf(error);
    const raw = error !== null && typeof error === 'object' ? error as {
      code?: unknown; reason?: unknown; category?: unknown; storageReason?: unknown;
      error?: { code?: unknown }; event?: { error?: { code?: unknown } };
    } : undefined;
    append(raw?.event?.error?.code ?? raw?.code ?? raw?.error?.code);
    append(details?.['reason']);
    append(details?.['category']);
    append(details?.['storageReason']);
    append(details?.['chapterPublicationFailure']);
    append(details?.['recovery']);
  }
  return tokens.length === 0 ? message : `${message} ${tokens.join(' ')}`;
}

function upsertRemoteReadingVariable(
  variables: RemoteReadingVariable[],
  candidate: RemoteReadingVariable,
): void {
  assertRemoteReadingNonBlankString(candidate.name, 'variable.name');
  if (typeof candidate.value !== 'string') {
    throw new RemoteReadingGatewayError('invalidInput', 'variable.value must be a string');
  }
  for (let index = 0; index < variables.length; index += 1) {
    if (variables[index].name === candidate.name) {
      variables[index] = { name: candidate.name, value: candidate.value };
      return;
    }
  }
  variables.push({ name: candidate.name, value: candidate.value });
}

/** The Core location resolver uses the same layout in local and online reading. */
export function readingLocationLayoutError(layout: LocalReadingLayout): string | undefined {
  const uint32 = (value: number, min: number): boolean => Number.isSafeInteger(value) && value >= min && value <= 0xffffffff;
  if (!uint32(layout.viewportWidth, 1)) return 'layout.viewportWidth must be a positive uint32';
  if (!uint32(layout.viewportHeight, 1)) return 'layout.viewportHeight must be a positive uint32';
  if (!Number.isFinite(layout.fontScale) || layout.fontScale <= 0) return 'layout.fontScale must be a positive finite number';
  if (layout.lineHeight !== undefined && (!Number.isFinite(layout.lineHeight) || layout.lineHeight <= 0))
    return 'layout.lineHeight must be a positive finite number';
  if (layout.pageCount !== undefined && !uint32(layout.pageCount, 1)) return 'layout.pageCount must be a positive uint32';
  if (layout.pageIndex !== undefined) {
    if (!uint32(layout.pageIndex, 0)) return 'layout.pageIndex must be a non-negative uint32';
    if (layout.pageCount !== undefined && layout.pageIndex >= layout.pageCount)
      return 'layout.pageIndex must be lower than layout.pageCount';
  }
  return undefined;
}

export function readingLocationLayoutParams(layout: LocalReadingLayout): JsonObject {
  const params: JsonObject = { viewportWidth: layout.viewportWidth, viewportHeight: layout.viewportHeight, fontScale: layout.fontScale };
  if (layout.lineHeight !== undefined) params['lineHeight'] = layout.lineHeight;
  if (layout.pageIndex !== undefined) params['pageIndex'] = layout.pageIndex;
  if (layout.pageCount !== undefined) params['pageCount'] = layout.pageCount;
  return params;
}

export function readingLocationReflow(reflow: JsonObject): LocalReadingResolvedLocation['reflow'] | undefined {
  if (reflow['strategy'] !== 'offsetAnchor' || reflow['primaryAnchor'] !== 'chapterOffset' ||
    reflow['fallbackAnchor'] !== 'chapterProgress' || reflow['layoutIndependent'] !== true) return undefined;
  return { strategy: 'offsetAnchor', primaryAnchor: 'chapterOffset', fallbackAnchor: 'chapterProgress', layoutIndependent: true };
}
