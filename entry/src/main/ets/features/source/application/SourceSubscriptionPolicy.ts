import type { SourceSubscriptionApplyOutcome, SourceSubscriptionReview } from './SourceOrchestrator';

/** A partial batch has already published changes. Retire exactly the submitted
 * preview, even when the subscription now has a newer preview in the list. */
export function sourceReviewsAfterApply(
  reviews: SourceSubscriptionReview[], planId: string, outcome: SourceSubscriptionApplyOutcome,
): SourceSubscriptionReview[] | undefined {
  if (outcome === 'failed' || !planId) return undefined;
  const next = reviews.filter((row: SourceSubscriptionReview): boolean => row.plan?.planId !== planId);
  return next.length === reviews.length ? undefined : next;
}
