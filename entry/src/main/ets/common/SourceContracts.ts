import type { JsonObject } from '@reader/core-harmony';
import type { ReaderSourceCategory } from './ReaderSourceCategoryTypes';
import type {
  SourceLoginField,
  SourceLoginInspection,
  SourceLoginSubmission,
} from './SourceLoginContracts';

export type { SourceLoginField, SourceLoginInspection, SourceLoginSubmission };

export const SOURCE_VERSION_DRIFT_USER_MESSAGE = '书源版本已变化或尚未同步，本次操作未写入。请重新读取列表核对最新状态后重试';

export type BookSource = {
  sourceId: string;
  name: string;
  baseUrl: string;
  enabled: boolean;
  enabledExplore: boolean;
  group?: string;
  sourceVersion?: string;
  /** Stable media category; novel is the only category admitted by the text reader. */
  category: ReaderSourceCategory;
  loginUrl?: string;
  hasLoginUi?: boolean;
  loginState?: 'unknown' | 'verified' | 'expired';
  checkState?: 'unchecked' | 'checking' | 'passed' | 'failed';
  checkLevels?: string[];
  checkMessage?: string;
  checkReports?: SourceCheckHistoryEntry[];
  lastCheckSummary?: string;
  offlineDetectReportVersion?: number;
};

export type SourcePatch = {
  enabled?: boolean;
  expectedSourceVersion?: string;
};

export interface SourceUpdateBatchItem {
  readonly sourceId: string;
  readonly enabled: boolean;
  readonly expectedSourceVersion?: string;
}

export interface SourceUpdateBatchResult {
  readonly updated: number;
  readonly changed: number;
  readonly updatedVersions: Record<string, string>;
}

export type SourceImportFailure = {
  /** 0-based position of the item in the import document. */
  index: number;
  /** Best-effort Legado primary key; empty when the item had no usable URL. */
  sourceId: string;
  message: string;
};

export type SourceImportSummary = {
  importedCount: number;
  sourceIds: string[];
  failedCount: number;
  failures: SourceImportFailure[];
};

export interface SourceGroupRecord {
  groupId: string;
  name: string;
}

export interface SourceGroupMembership {
  sourceId: string;
  groupId: string;
  locallyAssigned: boolean;
}

export interface SourceGroupCatalogData {
  version: number;
  revision: number;
  groups: SourceGroupRecord[];
  memberships: SourceGroupMembership[];
}

export type SourceGroupAction = 'create' | 'rename' | 'delete' | 'assign';

export interface SourceGroupMutateParams {
  expectedRevision: number;
  action: SourceGroupAction;
  groupId?: string;
  name?: string;
  targetGroupId?: string;
  sourceIds?: string[];
}

export interface SourceGroupMutateData {
  version: number;
  revision: number;
  action: SourceGroupAction;
  groupId: string;
  affectedSourceIds: string[];
}

export type SourceImportGroupStrategy = 'preserve' | 'fill' | 'all';

export interface SourceImportGroupTarget {
  groupId?: string;
  groupName?: string;
}

export interface SourceImportCandidate {
  index: number;
  sourceId: string;
  bookSource: JsonObject;
  name: string;
  category: ReaderSourceCategory;
  supported: boolean;
}

export interface SourceGroupedImportPreview {
  items: SourceImportCandidate[];
  failures: SourceImportFailure[];
  filteredUnsupportedCount: number;
}

export interface SourceGroupedImportRow {
  index: number;
  sourceId: string;
  status: 'imported' | 'failed';
  name?: string;
  groupId?: string;
  locallyAssigned?: boolean;
  error?: string;
}

export interface SourceGroupedImportPlan {
  params: JsonObject;
  items: SourceImportCandidate[];
  existingSourceIds: string[];
}

export interface SourceGroupedImportOutcome {
  revision: number;
  addedCount: number;
  updatedCount: number;
  failedCount: number;
  sourceIds: string[];
  results: SourceGroupedImportRow[];
  failures: SourceImportFailure[];
}

export interface SourceReportClearOutcome {
  supported: boolean;
  clearedCount: number;
  sourceIds: string[];
}

export type SourceCheckOutcome = {
  sourceId: string;
  traceId: string;
  available: boolean;
  levelsPassed: string[];
  failureReason?: string;
  durationMs: number;
  hostEvidenceCount: number;
  logs: SourceDebugLog[];
  mode?: 'search' | 'explore';
  requestedLevels?: string[];
  capabilities?: SourceCapabilityCheck[];
  report?: SourceCheckReport;
  /** Ordered one-candidate Core diagnostic failed before assigning a source identity. */
  oneRowEphemeralL1Failure?: boolean;
};

export type SourceCheckReportStatus = 'pass' | 'fail' | 'not_requested' | 'not_supported' | 'blocked' | 'cancelled';

export type SourceCheckReportStep = {
  level: string;
  requested: boolean;
  executed: boolean;
  status: SourceCheckReportStatus;
  durationMs: number;
  reason?: string;
};

export type SourceCheckReport = {
  version: number;
  mode: 'legacy' | 'search' | 'explore';
  traceId: string;
  ruleDigest?: string;
  inputDigest: string;
  executionOptions?: SourceCheckExecutionOptions;
  executionOptionsDigest?: string;
  steps: SourceCheckReportStep[];
  contentKind?: string;
};

export type SourceCheckExecutionOptions = {
  timeoutMs: number;
};

export type SourceCheckHistoryEntry = {
  checkedAtMs: number;
  stale: boolean;
  report: SourceCheckReport;
};

export type SourceCapabilityCheck = {
  level: string;
  state: 'passed' | 'failed' | 'blocked' | 'notRequested' | 'notSupported' | 'cancelled';
};

export type SourceExportResult = {
  data: string;
  count: number;
  format: 'json';
};

export type SourceDeleteOutcome = {
  deletedCount: number;
  cookieCleanupFailures: number;
};

export type SourceDebugLog = {
  state: number;
  message: string;
  timestampMs: number;
  step?: string;
  extractedCount?: number;
  errorKind?: string;
  sourceId?: string;
  traceId?: string;
  requestId?: number;
  method?: string;
  url?: string;
  statusCode?: number;
  durationMs?: number;
};

export type SourceDebugOutcome = {
  logs: SourceDebugLog[];
  finalState: number;
  durationMs: number;
};

/** Source identity with stored raw JSON or a legacy export projection. */
export interface SourceDefinitionSnapshot {
  sourceId: string;
  sourceVersion?: string;
  /** True only when source.list returned the stored raw BookSource object. */
  hasRawBookSource: boolean;
  text: string;
  identity: string;
}

export interface SourceSubscriptionItem {
  index: number;
  sourceId: string;
  bookSource: JsonObject;
}

export interface SourceSubscriptionDocument {
  items: SourceSubscriptionItem[];
  failures: SourceImportFailure[];
}

export interface SourceEditedTarget {
  sourceId: string;
  expectedVersion: string;
}
