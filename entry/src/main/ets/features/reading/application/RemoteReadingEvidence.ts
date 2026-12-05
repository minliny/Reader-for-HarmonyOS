import type { LocalReadingDownloadState, LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingSession, RemoteReadingPreparedChapter, RemoteReadingTocEntry } from '../../../common/reading/ReadingFlowTypes';
export type { RemoteReadingPreparedChapter } from '../../../common/reading/ReadingFlowTypes';
import { mergeRemoteReadingVariables } from '../../../common/reading/RemoteReadingContract';
import type { ReadingSessionChapter } from './ReadingChapterWindow';
import { captureRemotePositionContext, type RemoteReadingPositionContext } from '../../../common/reading/RemoteReadingPositionMigration';

/** Metadata changes do not alter canonical acquisition identity. Legacy
 * snapshots may only share evidence while their original arrays survive. */
export function sameRemoteSessionEvidence(
  left: RemoteReadingSession | undefined, right: RemoteReadingSession | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  if (left.identity.sourceId !== right.identity.sourceId || left.identity.bookId !== right.identity.bookId ||
    left.sourceVersion !== right.sourceVersion || left.acquisitionMode !== right.acquisitionMode ||
    left.requiresContextRefresh !== right.requiresContextRefresh) return false;
  if (left.catalogVersion !== undefined && left.contextVersion !== undefined &&
    right.catalogVersion !== undefined && right.contextVersion !== undefined) {
    return left.catalogVersion === right.catalogVersion && left.contextVersion === right.contextVersion;
  }
  return left.entries === right.entries && left.continuationVariables === right.continuationVariables;
}

/** A full refreshed catalog may extend a mounted reader only when every
 * existing chapter still has the same effective chapter.content request.
 * contextVersion may change for a refreshed token; the merged variables,
 * rather than their layer/order, decide whether existing bodies stay valid. */
export function canAppendRemoteReadingCatalog(previous: RemoteReadingSession, next: RemoteReadingSession): boolean {
  if (previous.identity.sourceId !== next.identity.sourceId || previous.identity.bookId !== next.identity.bookId ||
    previous.sourceVersion === undefined || previous.sourceVersion !== next.sourceVersion ||
    next.catalogVersion === undefined || next.contextVersion === undefined ||
    next.entries.length < previous.entries.length ||
    (previous.catalogVersion === next.catalogVersion && previous.entries.length !== next.entries.length)) return false;
  return sameChapterRequests(previous, next);
}

export function sameRemoteReadingDirectory(previous: RemoteReadingSession, next: RemoteReadingSession): boolean {
  return previous.entries.length === next.entries.length && sameChapterRequests(previous, next);
}

function sameChapterRequests(previous: RemoteReadingSession, next: RemoteReadingSession): boolean {
  for (let position = 0; position < previous.entries.length; position += 1) {
    const before = previous.entries[position], after = next.entries[position];
    if (before.index !== after.index || before.title !== after.title || before.url !== after.url) return false;
    const oldVariables = mergeRemoteReadingVariables(previous.continuationVariables, before.variables ?? []);
    const newVariables = mergeRemoteReadingVariables(next.continuationVariables, after.variables ?? []);
    if (oldVariables.length !== newVariables.length || oldVariables.some((value, index): boolean =>
      value.name !== newVariables[index].name || value.value !== newVariables[index].value)) return false;
  }
  return true;
}

export function preparedRemoteChapterMatches(prepared: RemoteReadingPreparedChapter | undefined,
  session: RemoteReadingSession, chapterIndex: number | undefined, projectionRevision: number): boolean {
  if (prepared === undefined || prepared.projectionRevision !== projectionRevision ||
    !sameRemoteSessionEvidence(prepared.session, session)) return false;
  const chapter = prepared.chapter;
  if (chapter.sourceId !== session.identity.sourceId || chapter.bookId !== session.identity.bookId ||
    (chapterIndex !== undefined && chapter.chapterIndex !== chapterIndex) || chapter.contentVersion.length === 0) return false;
  const entry = session.entries.find((item): boolean => item.index === chapter.chapterIndex);
  return entry !== undefined && entry.url.length > 0 && entry.url === chapter.chapterUrl;
}

export function withPreparedRemoteChapter(session: RemoteReadingSession, chapter: ReadingSessionChapter,
  projectionRevision: number, positionContext?: RemoteReadingPositionContext): RemoteReadingSession {
  // Strip an earlier handoff from the retained snapshot to keep the object
  // graph bounded even after repeated previews and metadata projections.
  const snapshot: RemoteReadingSession = { ...session, preparedChapter: undefined };
  const prepared: RemoteReadingPreparedChapter = { session: snapshot, chapter, projectionRevision,
    positionContext: captureRemotePositionContext(positionContext) };
  if (!preparedRemoteChapterMatches(prepared, snapshot, chapter.chapterIndex, projectionRevision)) {
    throw new Error('validated chapter does not belong to this reading session');
  }
  return { ...snapshot, preparedChapter: prepared };
}

/** Resume anchors may reuse only the exact context already sent to Core.
 * A migration, a newer saved offset, or a differently scoped mark must be
 * validated again; matching the chapter alone is not position evidence. */
export function preparedRemoteChapterPositionMatches(prepared: RemoteReadingPreparedChapter | undefined,
  positionContext: RemoteReadingPositionContext | undefined): boolean {
  if (prepared === undefined) return false;
  const captured = captureRemotePositionContext(positionContext);
  const verified = prepared.positionContext;
  if (captured === undefined || verified === undefined) return captured === verified;
  if (captured.bodyVersion !== verified.bodyVersion || captured.processingVersion !== verified.processingVersion ||
    prepared.chapter.bodyVersion !== captured.bodyVersion || prepared.chapter.processingVersion !== captured.processingVersion ||
    captured.anchors.length !== verified.anchors.length) return false;
  for (let index = 0; index < captured.anchors.length; index += 1) {
    if (captured.anchors[index].id !== verified.anchors[index].id ||
      captured.anchors[index].offset !== verified.anchors[index].offset) return false;
  }
  return true;
}

export function remoteReadingDirectoryRow(entry: RemoteReadingTocEntry, downloadState: LocalReadingDownloadState = 'unknown',
  keepUnconfirmedNavigation: boolean = false): LocalReadingTocEntry {
  const readable = entry.navigable !== false && entry.url.trim().length > 0;
  return { index: entry.index, title: entry.title, displayTitle: entry.displayTitle, isVip: entry.isVip, isPay: entry.isPay,
    contextTitle: entry.contextTitle, ...(entry.level === undefined ? {} : { level: entry.level }), downloadState,
    ...(keepUnconfirmedNavigation && entry.navigable === undefined && readable ? {} : { navigable: readable }) };
}

/** Availability reads only publish their download fact, preserving the live catalog and bookmarks. */
export function mergeReadingDownloadStates(directory: LocalReadingTocEntry[],
  projected: LocalReadingTocEntry[]): LocalReadingTocEntry[] {
  const states = new Map<number, LocalReadingDownloadState>();
  for (const entry of projected) {
    if (entry.downloadState !== undefined) states.set(entry.index, entry.downloadState);
  }
  let merged: LocalReadingTocEntry[] | undefined;
  for (let position = 0; position < directory.length; position += 1) {
    const entry = directory[position], downloadState = states.get(entry.index);
    if (downloadState === undefined || downloadState === entry.downloadState) continue;
    merged ??= directory.slice();
    merged[position] = { ...entry, downloadState };
  }
  return merged ?? directory;
}
