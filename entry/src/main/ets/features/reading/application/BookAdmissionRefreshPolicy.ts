import type { RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';

/** A stale or context-incomplete admission must schedule its refresh even
 * when Core has not yet recommended one by age alone. `offline` is never a
 * terminal admission mode: it exists only to require the context refresh. */
export function bookAdmissionNeedsBackgroundRefresh(session: RemoteReadingSession,
  forceRefresh: boolean = false): boolean {
  if (forceRefresh) return false;
  return session.refreshRecommended === true || session.requiresContextRefresh === true ||
    session.acquisitionMode === 'offline';
}
