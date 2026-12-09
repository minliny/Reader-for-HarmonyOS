import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import type { OperationFacts } from '../../../app/ReaderOperationFacts';
import type { PersistedReceiptProjection } from '../../../app/ReaderPersistedReceiptProjection';

let syncWriteGeneration: number = 0;

export type SyncOperationAction = 'saveConfig' | 'testConnection' | 'backup' | 'restore' | 'resolveRestore';
/** Non-secret summary. Physical IO and ACK boundaries are marked by the gateway. */
export class SyncWriteObservation {
  writeGeneration: number = ++syncWriteGeneration;
  /** Qualified config-save identity; never contains URL/user/secrets. */
  operationId: string | undefined;
  readonly write: ReaderWriteEvidence = new ReaderWriteEvidence();
  coreApplied: boolean = false;
  hostApplied: boolean = false;
  completed: boolean = false;
  /** Qualified original immutable record plus acknowledged current-head/cleanup.
   * Separate from physical dispatch/ACK counters, including lost prepare ACK. */
  configReceiptQualified: boolean = false;
  remoteConfirmedCount: number = 0;
  /** Exact publisher qualification, separate from generic HTTP2xx counts. */
  uploadQualified: boolean = false;
  retentionSkipped: boolean = false;
}
export function safeDecodePathname(pathname: string): string | undefined {
  try {
    return pathname.split('/').map((segment: string): string => decodeURIComponent(segment)).join('/');
  } catch (_) {
    return undefined;
  }
}

export interface SyncOperationProjection {
  action: SyncOperationAction;
  writeGeneration: number;
  operationId?: string;
  projection: PersistedReceiptProjection<boolean>;
  coreApplied: boolean;
  hostApplied: boolean;
  completed: boolean;
  remoteConfirmedCount: number;
  uploadQualified: boolean;
  retentionSkipped?: boolean;
  /** Finite original secure config continuation, never a new save. */
  canContinueOriginal?: boolean;
}
export interface SyncPresentationFacts {
  read: OperationFacts<boolean>;
  operation?: SyncOperationProjection;
  request?: OperationFacts<boolean>;
  busy: boolean;
  canMutate: boolean;
  canConfigure?: boolean;
}
