import type { OperationFacts, CommitConfirmationKind } from '../../../app/ReaderOperationFacts';
import type { PersistedReceiptProjection } from '../../../app/ReaderPersistedReceiptProjection';
import type { RulesMutationSnapshot } from '../../../app/services/RulesMutationOwner';
import type { BookSource, SourceDefinitionSnapshot } from '../../../common/SourceContracts';
import type { SourceOfflineDetectAdmission } from './SourceVerificationContracts';

export type { RulesMutationSnapshot };

export interface SourceV9CheckOptions {
  mode: 'search' | 'explore';
  levels: string[];
  keyword: string;
}

export interface SourceCheckCapture {
  sourceId: string;
  sourceVersion?: string;
  signature: string;
  session: number;
  active?: () => boolean;
  definition?: SourceDefinitionSnapshot;
  offlineDetect?: SourceOfflineDetectAdmission;
}

export interface SourceLoginError {
  code?: string;
}

export interface SourceReadRetryObservation {
  readonly phase: 'started' | 'settled';
  readonly failedReadGeneration: number;
  readonly startedReadGeneration: number;
  readonly readGeneration: number;
  readonly readFact: string;
  readonly count: number;
}

export interface PendingImportReadback {
  readonly identity: number;
  readonly sourceIds: string[];
  readonly confirmedParts: number;
}

export interface ConfirmedSourceToggle {
  id: string;
  confirmation: CommitConfirmationKind;
  cleanupWarning: string;
}

export interface SourceManagementProjection {
  action: string;
  sourceId: string;
  receipt?: PersistedReceiptProjection<BookSource[]>;
  readFacts?: OperationFacts<BookSource[]>;
  confirmedParts?: number;
  importIdentity?: number;
  original?: RulesMutationSnapshot;
  explicitLoading?: boolean;
}

export type SourceManagementStatusKind = 'idle' | 'loading' | 'success' | 'warning' | 'error';

export interface SourceImportCompletion {
  importedCount: number;
  refreshWarning?: string;
  failureSummary?: string;
}

export interface SourceDefinitionReader {
  readSourceDefinition(sourceId: string, admitted?: () => boolean): Promise<SourceDefinitionSnapshot | undefined>;
  loadSources(sourceId?: string, includeReports?: boolean, current?: () => boolean): Promise<BookSource[]>;
}
