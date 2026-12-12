import type { common } from '@kit.AbilityKit';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { BookRequestOptions } from './BookRequestTypes';

/** Narrow operation-intent runtime port consumed without importing ReadingGatewayRuntime. */
export interface LibraryActivationFields {
  libraryId?: string;
  writerInstanceId?: string;
}

export interface LibraryActivationIdentity {
  libraryId: string;
  writerInstanceId?: string;
}

export interface LibraryActivationReadResult {
  status: 'ok' | 'unavailable';
  identity?: LibraryActivationIdentity;
  reason?: string;
}

export type LibraryActivationMatch = 'match' | 'mismatch' | 'unverified';

export interface ReaderOperationRuntimePort {
  request(method: string, params?: JsonObject, options?: BookRequestOptions): Promise<ReaderCoreResultEvent>;
  getUIAbilityContext?(): common.UIAbilityContext;
  currentLibraryActivationChecker?(): () => boolean;
  readLibraryBackupIdentity?(): Promise<{ libraryId: string; writerInstanceId: string } | undefined>;
}

/** Fail-closed library activation state reader for recovery fences. */
export async function readLibraryActivationState(
  runtime: ReaderOperationRuntimePort,
): Promise<LibraryActivationReadResult> {
  const reader = runtime.readLibraryBackupIdentity;
  if (reader === undefined) {
    return { status: 'unavailable', reason: 'identity_reader_missing' };
  }
  try {
    const identity = await reader.call(runtime);
    if (identity === undefined) {
      return { status: 'unavailable', reason: 'identity_uninitialized' };
    }
    const libraryId = typeof identity.libraryId === 'string' ? identity.libraryId.trim() : '';
    const writerInstanceId = typeof identity.writerInstanceId === 'string' ? identity.writerInstanceId.trim() : '';
    if (libraryId.length === 0 || writerInstanceId.length === 0) {
      return { status: 'unavailable', reason: 'identity_incomplete' };
    }
    return {
      status: 'ok',
      identity: { libraryId, writerInstanceId },
    };
  } catch (error) {
    const reason = error instanceof Error && error.message.length > 0 ? error.message : 'identity_read_failed';
    return { status: 'unavailable', reason };
  }
}

/** Fail-closed library activation matcher: missing/unreadable current identity yields 'unverified';
 * missing/incomplete saved identity under a verified runtime yields 'mismatch'. */
export function matchesLibraryActivation(
  saved: { libraryId?: string; writerInstanceId?: string },
  current: LibraryActivationReadResult,
): LibraryActivationMatch {
  if (current.status !== 'ok' || current.identity === undefined) {
    return 'unverified';
  }
  const savedLibraryId = typeof saved.libraryId === 'string' ? saved.libraryId.trim() : '';
  const savedWriterId = typeof saved.writerInstanceId === 'string' ? saved.writerInstanceId.trim() : '';
  const currentWriterId = typeof current.identity.writerInstanceId === 'string' ? current.identity.writerInstanceId.trim() : '';
  if (savedLibraryId.length === 0 || savedWriterId.length === 0 || current.identity.libraryId.length === 0 || currentWriterId.length === 0) {
    return 'mismatch';
  }
  return savedLibraryId === current.identity.libraryId && savedWriterId === currentWriterId
    ? 'match'
    : 'mismatch';
}

/** Narrow runtime port consumed by feature gateways without creating a back-edge to ReaderRuntimeOwner. */
export interface ReaderRuntimeOwnerPort extends ReaderOperationRuntimePort {
  supportsCoreCapability(capability: string): boolean;
  getUIAbilityContext(): common.UIAbilityContext;
}

export interface ReaderBackgroundTaskScheduler {
  track(task: Promise<void>): void;
  runSingleFlight(key: string, work: () => Promise<void>, onError?: (error: Error) => void): boolean;
  drain(): Promise<PromiseSettledResult<void>[]>;
}
