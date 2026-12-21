import { errorMessageOf } from '../../../common/ErrorMessage';
import type { ManagedRuleSubscription, RuleSourceChangeKind } from '../../../common/RulesManagementContracts';
import {
  sourceReviewSelectedIds,
  sourceReviewSelectionPolicy,
} from '../application/SourceCatalogPolicy';
import {
  sourceReviewsAfterApply,
} from '../application/SourceSubscriptionPolicy';
import type {
  SourceOrchestrator,
  SourceSubscriptionApplyOutcome,
  SourceSubscriptionDraft,
  SourceSubscriptionPreviewBatchResult,
  SourceSubscriptionReview,
} from '../application/SourceOrchestrator';

export interface SourceSubscriptionListRows {
  readonly source: ManagedRuleSubscription[];
  readonly replace: ManagedRuleSubscription[];
}

export interface SourceSubscriptionReviewSelectionPorts {
  readonly identity: () => string;
  readonly reviews: () => SourceSubscriptionReview[];
  readonly host: () => SourceOrchestrator | undefined;
  readonly runTask: (action: (host: SourceOrchestrator) => Promise<void>) => Promise<void>;
  readonly onApplied: (planId: string, outcome: SourceSubscriptionApplyOutcome) => void;
}

export interface SourceSubscriptionReviewApplyRequest {
  readonly generation: number;
  readonly review: SourceSubscriptionReview;
  readonly planId: string;
  readonly selectedIds: string[];
}

/** Owns subscription preview validity, editor drafts and applied-preview retirement. */
@Observed
export class SourceSubscriptionsPresentation {
  reviews: SourceSubscriptionReview[] = [];
  editingSubscription: ManagedRuleSubscription | undefined = undefined;
  subscriptionName: string = '';
  subscriptionUrl: string = '';
  replacementSubscription: boolean = false;
  editorSaving: boolean = false;
  editorError: string = '';
  editorBlocked: boolean = false;
  private previewGeneration: number = 0;

  get editorActionsEnabled(): boolean { return !this.editorSaving; }

  retireReviews(): void {
    this.previewGeneration += 1;
    this.reviews = [];
  }

  async previewSubscriptions(host: SourceOrchestrator, identity: string, rows: ManagedRuleSubscription[],
    current: () => boolean): Promise<SourceSubscriptionPreviewBatchResult | undefined> {
    const generation = ++this.previewGeneration;
    const result = await host.previewSubscriptions(identity, rows);
    if (result === undefined || generation !== this.previewGeneration || !current()) return undefined;
    if (result.reviews.length > 0) this.reviews = result.reviews;
    return result;
  }

  afterApply(planId: string, outcome: SourceSubscriptionApplyOutcome): SourceSubscriptionReview[] | undefined {
    const next = sourceReviewsAfterApply(this.reviews, planId, outcome);
    if (next === undefined) return undefined;
    this.reviews = next;
    return next;
  }

  openEditor(sub?: ManagedRuleSubscription): void {
    if (this.editorSaving) return;
    this.editingSubscription = sub;
    this.subscriptionName = sub?.name ?? '';
    this.subscriptionUrl = sub?.url ?? '';
    this.replacementSubscription = false;
    this.editorError = '';
    this.editorBlocked = false;
  }

  closeEditor(): void {
    if (this.editorSaving) return;
    this.editingSubscription = undefined;
    this.subscriptionName = '';
    this.subscriptionUrl = '';
    this.replacementSubscription = false;
    this.editorError = '';
    this.editorBlocked = false;
  }

  setSubscriptionName(value: string): void {
    if (this.editorSaving) return;
    this.subscriptionName = value;
    this.editorError = '';
  }
  setSubscriptionUrl(value: string): void {
    if (this.editorSaving) return;
    this.subscriptionUrl = value;
    this.editorError = '';
  }
  setReplacementSubscription(value: boolean): void {
    if (this.editorSaving) return;
    this.replacementSubscription = value;
    this.editorError = '';
  }

  async saveEditor(orchestrator: SourceOrchestrator, identity: string,
    host: () => SourceOrchestrator | undefined): Promise<boolean> {
    if (this.editorSaving) return false;
    this.editorSaving = true;
    this.editorError = '';
    this.editorBlocked = false;
    try {
      const original = this.editingSubscription;
      const draft: SourceSubscriptionDraft = {
        expected: original,
        name: this.subscriptionName.trim(),
        url: this.subscriptionUrl.trim(),
        type: original?.type ?? (this.replacementSubscription ? 2 : 0),
        id: original?.id,
        autoUpdate: original?.autoUpdate ?? false,
        customOrder: original?.customOrder ?? 0,
      };
      const outcome = await orchestrator.saveSubscriptionWithOutcome(identity, draft, undefined, 'editor');
      if (!outcome.saved) {
        if (orchestrator === host()) {
          this.editorBlocked = outcome.blocked === true;
          this.editorError = outcome.errorMessage ||
            (this.editorBlocked ? '上次操作结果尚未确认，请先核对' : '订阅保存失败，请检查内容后重试');
        }
        return false;
      }
      if (orchestrator !== host()) return false;
      this.editingSubscription = undefined;
      this.subscriptionName = '';
      this.subscriptionUrl = '';
      this.replacementSubscription = false;
      this.editorError = '';
      this.editorBlocked = false;
      return true;
    } catch (error) {
      if (orchestrator === host()) {
        this.editorBlocked = orchestrator.current().original?.blocked === true;
        this.editorError = errorMessageOf(error) ||
          (this.editorBlocked ? '上次操作结果尚未确认，请先核对' : '订阅保存失败，请检查内容后重试');
      }
      return false;
    } finally {
      this.editorSaving = false;
    }
  }
}

/** Owns subscription list counts and source/replace partitions. */
@Observed
export class SourceSubscriptionListPresentation {
  sourceCount: number = 0;
  replaceCount: number = 0;
  enabledCount: number = 0;
  sourceEnabledCount: number = 0;
  replaceEnabledCount: number = 0;

  sync(subscriptions: ManagedRuleSubscription[]): SourceSubscriptionListRows {
    const sourceSubs = subscriptions.filter((row: ManagedRuleSubscription): boolean => row.type !== 2);
    const replaceSubs = subscriptions.filter((row: ManagedRuleSubscription): boolean => row.type === 2);
    this.sourceCount = sourceSubs.length;
    this.replaceCount = replaceSubs.length;
    this.sourceEnabledCount = sourceSubs.filter((row: ManagedRuleSubscription): boolean => row.autoUpdate).length;
    this.replaceEnabledCount = replaceSubs.filter((row: ManagedRuleSubscription): boolean => row.autoUpdate).length;
    this.enabledCount = this.sourceEnabledCount + this.replaceEnabledCount;
    return { source: sourceSubs, replace: replaceSubs };
  }
}

/** Owns review selection generation, active-review identity and apply dispatch fencing. */
@Observed
export class SourceSubscriptionReviewSelection {
  reviewGeneration: number = 0;
  reviewIndex: number = 0;
  reviewIds: string[] = [];

  reset(reviews: SourceSubscriptionReview[]): void {
    this.select(reviews, 0);
  }

  onReviewsChanged(reviews: SourceSubscriptionReview[]): void {
    const clamped = Math.min(this.reviewIndex, Math.max(0, reviews.length - 1));
    this.select(reviews, clamped);
  }

  select(reviews: SourceSubscriptionReview[], index: number): void {
    ++this.reviewGeneration;
    if (reviews.length === 0) {
      this.reviewIndex = 0;
      this.reviewIds = [];
      return;
    }
    const clamped = Math.max(0, Math.min(index, reviews.length - 1));
    const review = reviews[clamped];
    if (review === undefined) {
      this.reviewIndex = 0;
      this.reviewIds = [];
      return;
    }
    this.reviewIndex = clamped;
    this.reviewIds = sourceReviewSelectionPolicy(review).defaultSelectedIds;
  }

  active(reviews: SourceSubscriptionReview[]): SourceSubscriptionReview | undefined {
    return reviews[this.reviewIndex];
  }

  selectedIds(reviews: SourceSubscriptionReview[]): string[] {
    return sourceReviewSelectedIds(this.active(reviews), this.reviewIds);
  }

  canApply(reviews: SourceSubscriptionReview[]): boolean {
    const review = this.active(reviews);
    const planId = review?.plan?.planId;
    return review !== undefined && typeof planId === 'string' && planId.trim().length > 0 &&
      this.selectedIds(reviews).length > 0;
  }

  toggle(reviews: SourceSubscriptionReview[], rowGeneration: number, subscriptionId: number, sourceId: string,
    busy: boolean, accepted: boolean): void {
    if (busy || !accepted || this.reviewGeneration !== rowGeneration ||
      this.active(reviews)?.subscription.id !== subscriptionId) return;
    this.reviewIds = this.reviewIds.includes(sourceId)
      ? this.reviewIds.filter((id: string): boolean => id !== sourceId)
      : this.reviewIds.concat([sourceId]);
  }

  label(kind: RuleSourceChangeKind): string {
    switch (kind) {
      case 'added': return '新增';
      case 'update': return '可更新';
      case 'conflict': return '冲突';
      case 'removedRemote': return '远端已移除';
      case 'localOnly': return '仅本地';
      default: return '无变化';
    }
  }

  beginApply(reviews: SourceSubscriptionReview[]): SourceSubscriptionReviewApplyRequest | undefined {
    const review = this.active(reviews);
    const planId = review?.plan?.planId;
    const selectedIds = this.selectedIds(reviews);
    if (review === undefined || planId === undefined || planId.trim().length === 0 || selectedIds.length === 0) {
      return undefined;
    }
    return { generation: this.reviewGeneration, review, planId, selectedIds };
  }

  accepts(reviews: SourceSubscriptionReview[], request: SourceSubscriptionReviewApplyRequest): boolean {
    return request.generation === this.reviewGeneration && this.active(reviews) === request.review &&
      this.active(reviews)?.plan?.planId === request.planId;
  }

  applySelected(reviews: SourceSubscriptionReview[], ports: SourceSubscriptionReviewSelectionPorts): void {
    const request = this.beginApply(reviews);
    if (request === undefined) return;
    const expectedIdentity = ports.identity();
    void ports.runTask(async (host: SourceOrchestrator): Promise<void> => {
      if (!this.accepts(ports.reviews(), request) || ports.identity() !== expectedIdentity) return;
      const outcome = await host.applySubscription(expectedIdentity, request.review, request.selectedIds.slice());
      if (ports.host() !== host || ports.identity() !== expectedIdentity) return;
      ports.onApplied(request.planId, outcome);
    });
  }
}
