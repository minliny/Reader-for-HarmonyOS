import type { SourceGroupAction } from '../../../common/SourceContracts';
import {
  collectSourceExpectedVersions,
  type SourceCatalogRowData,
} from '../application/SourceCatalogPolicy';
import type {
  SourceGroupMutationRequest,
  SourceManagementSnapshot,
  SourceToggleBatchResult,
} from '../application/SourceOrchestrator';

export const SOURCE_STATUS_CHIP_CAP: number = 99;

/** Builds a revision- and source-version-fenced group mutation request from the current snapshot. */
export function buildSourceGroupMutationRequest(
  action: SourceGroupAction,
  snapshot: SourceManagementSnapshot,
  sourceIds: readonly string[],
  groupId?: string,
  nameDraft?: string,
): SourceGroupMutationRequest | undefined {
  if (snapshot.catalog === undefined || snapshot.original?.blocked === true) return undefined;
  const ids = sourceIds.slice();
  return {
    action,
    groupId,
    nameDraft,
    sourceIds: ids,
    expectedRevision: snapshot.catalog.revision,
    expectedListRevision: snapshot.revision,
    expectedSourceVersions: action === 'assign'
      ? collectSourceExpectedVersions(snapshot.sources, ids)
      : undefined,
  };
}

/** Synchronizes batch selection after enable/disable so already-succeeded or stale/ineligible IDs are dropped. */
export function syncSourceSelectionAfterBatchToggle(
  selection: readonly string[],
  result: SourceToggleBatchResult,
  visibleRows: readonly SourceCatalogRowData[],
  targetEnabled: boolean,
): string[] {
  const succeeded = new Set<string>(result.updatedIds);
  const eligibleVisible = new Set<string>();
  for (const row of visibleRows) {
    if (row.source.enabled !== targetEnabled) {
      eligibleVisible.add(row.source.sourceId);
    }
  }
  return selection.filter((id: string): boolean => !succeeded.has(id) && eligibleVisible.has(id));
}

export function formatSourceStatusChipCount(count: number): string {
  const safe = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return safe > SOURCE_STATUS_CHIP_CAP ? `${SOURCE_STATUS_CHIP_CAP}+` : String(safe);
}

export function sourceStatusChipAccessibilityText(label: string, count: number): string {
  const safe = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return `${label} ${safe}`;
}
