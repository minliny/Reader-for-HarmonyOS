import type { JsonObject } from '@reader/core-harmony';
import { RulesManagementGateway, type ManagedRuleSubscription, type RuleSourceSubscriptionPreview, type RuleSourceChange, type RuleSubscriptionDraft, type RulesMutationSnapshot } from '../../settings/application/RulesManagementGateway';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderUIVerificationProbe } from '../../../app/diagnostics/ReaderUIVerificationProbe';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { registerLibraryActivationCacheReset } from '../../../app/ReaderLibraryActivationRegistry';
import { SourceLoginSession, type SourceLoginFormState } from '../../../common/SourceLoginSession';
import type { SourceLoginSubmission } from '../../../common/SourceLoginContracts';
import { SourceGateway, type BookSource, type SourceCheckOutcome, type SourceGroupCatalogData, type SourceGroupMutateParams,
  type SourceGroupedImportOutcome, type SourceGroupedImportPlan, type SourceImportCandidate, type SourceImportGroupStrategy,
  type SourceImportGroupTarget, type SourceImportSummary } from './SourceGateway';

export type SourceManagementStatusKind = 'idle' | 'loading' | 'success' | 'warning' | 'error';

export interface SourceManagementSnapshot {
  readonly sources: BookSource[];
  readonly catalog?: SourceGroupCatalogData;
  readonly subscriptions: ManagedRuleSubscription[];
  readonly original?: RulesMutationSnapshot;
  readonly statusKind: SourceManagementStatusKind;
  readonly statusMessage: string;
  readonly revision: number;
}

export interface SourceV9CheckOptions {
  mode: 'search' | 'explore';
  levels: string[];
  keyword: string;
}

export interface SourceSubscriptionReview {
  subscription: ManagedRuleSubscription;
  changes: RuleSourceChange[];
  plan?: RuleSourceSubscriptionPreview;
  conflicts: SourceSubscriptionConflict[];
}

interface SourceSubscriptionConflict {
  sourceId: string;
  candidate: JsonObject;
  expectedVersion: string;
}

export const EMPTY_SOURCE_MANAGEMENT: SourceManagementSnapshot = {
  sources: [], subscriptions: [], statusKind: 'idle', statusMessage: '', revision: 0,
};

interface SourceLease {
  identity: string;
  active: () => boolean;
  emit: (snapshot: SourceManagementSnapshot) => void;
}

interface PendingGroupedImport {
  id: string;
  plan: SourceGroupedImportPlan;
}

// Host admissions use a serial lane. Accepted writes settle in Core even
// after a page leaves; queued intents still require their original lease.
export class SourceOrchestrator {
  private static readonly owners = new WeakMap<ReaderRuntimeOwner, SourceOrchestrator>();
  private readonly gateway: SourceGateway;
  private readonly rules: RulesManagementGateway;
  private readonly writes = new AsyncSerialLane();
  private readonly loginSession = new SourceLoginSession();
  private lease: SourceLease | undefined;
  private unsubscribe: (() => void) | undefined;
  private readGeneration: number = 0;
  private catalogGeneration: number = 0;
  private snapshot: SourceManagementSnapshot = EMPTY_SOURCE_MANAGEMENT;
  private pendingImport: PendingGroupedImport | undefined;
  private prewarmRead: Promise<BookSource[]> | undefined;
  private prewarmRevision: number = -1;
  private scheduledRefresh: number = -1;
  private readonly owner: ReaderRuntimeOwner;

  constructor(owner: ReaderRuntimeOwner) {
    this.owner = owner;
    this.gateway = new SourceGateway(owner);
    this.rules = new RulesManagementGateway(owner);
    registerLibraryActivationCacheReset((): void => {
      this.resetLibraryScopedState();
    }, owner);
  }

  private resetLibraryScopedState(): void {
    this.prewarmRead = undefined;
    this.prewarmRevision = -1;
    this.pendingImport = undefined;
    this.snapshot = EMPTY_SOURCE_MANAGEMENT;
    this.readGeneration += 1;
    this.catalogGeneration += 1;
    if (this.scheduledRefresh >= 0) {
      clearTimeout(this.scheduledRefresh);
      this.scheduledRefresh = -1;
    }
    this.loginSession.retire();
    this.lease?.emit(this.snapshot);
  }

  static forRuntime(owner: ReaderRuntimeOwner): SourceOrchestrator | undefined {
    if (!ReaderRuntimeOwner.isCurrent(owner)) return undefined;
    let host = SourceOrchestrator.owners.get(owner);
    if (host === undefined) {
      host = new SourceOrchestrator(owner);
      SourceOrchestrator.owners.set(owner, host);
    }
    return host;
  }

  current(): SourceManagementSnapshot { return this.snapshot; }

  showError(message: string): void { this.publish('error', message); }

  async prewarm(): Promise<void> {
    if (this.prewarmRead !== undefined || this.snapshot.revision > 0) return;
    this.prewarmRevision = this.owner.sourceManagementCatalogRevision();
    const current = (): boolean => ReaderRuntimeOwner.isCurrent(this.owner);
    const work = this.gateway.recoverDeletedSourceCookies(current).then(() => this.gateway.loadSources(undefined, true, current));
    this.prewarmRead = work;
    try { await work; }
    catch (_) { /* Opening performs its own read when prewarming fails. */ }
    finally { if (this.prewarmRead === work && this.lease !== undefined) this.prewarmRead = undefined; }
  }

  attach(identity: string, active: () => boolean, emit: (snapshot: SourceManagementSnapshot) => void): void {
    this.detach(this.lease?.identity ?? '');
    const lease: SourceLease = { identity, active, emit };
    this.lease = lease;
    this.unsubscribe = this.owner.observeSourceManagementChanges((): void => {
      if (!this.isCurrent(identity)) return;
      if (this.scheduledRefresh >= 0) clearTimeout(this.scheduledRefresh);
      this.scheduledRefresh = setTimeout((): void => {
        this.scheduledRefresh = -1;
        void this.writes.enqueue((): Promise<void> => this.reload(identity));
      }, 150);
    });
    emit(this.snapshot);
    void this.writes.enqueue(async (): Promise<void> => {
      if (!this.isCurrent(identity)) return;
      await this.runLoadOriginal(identity, false, false);
      await this.reload(identity);
      await this.refreshCatalog(identity);
    });
  }

  detach(identity: string): void {
    if (this.lease?.identity !== identity) return;
    this.lease = undefined;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    if (this.scheduledRefresh >= 0) clearTimeout(this.scheduledRefresh);
    this.scheduledRefresh = -1;
    this.loginSession.retire();
    ++this.readGeneration;
    ++this.catalogGeneration;
  }

  isCurrent(identity: string): boolean {
    return this.lease?.identity === identity && this.lease.active() && ReaderRuntimeOwner.isCurrent(this.owner);
  }

  async reload(identity: string): Promise<void> {
    if (!this.isCurrent(identity)) return;
    const generation = ++this.readGeneration;
    const current = (): boolean => this.isCurrent(identity) && this.readGeneration === generation;
    const warm = this.owner.sourceManagementCatalogRevision() === this.prewarmRevision ? this.prewarmRead : undefined;
    this.prewarmRead = undefined;
    if (this.snapshot.revision === 0) this.publish('loading', '');
    try {
      let sources: BookSource[];
      if (warm !== undefined) {
        try {
          sources = await warm;
          if (current() && this.owner.sourceManagementCatalogRevision() !== this.prewarmRevision)
            sources = await this.gateway.loadSources(undefined, true, current);
        }
        catch (_) { sources = await this.gateway.loadSources(undefined, true, current); }
      } else {
        sources = await this.gateway.loadSources(undefined, true, current);
      }
      if (!current()) return;
      this.publish(this.snapshot.statusKind === 'loading' ? 'idle' : this.snapshot.statusKind,
        this.snapshot.statusKind === 'loading' ? '' : this.snapshot.statusMessage, sources);
      this.observe('source.readback', identity, sources.length);
    } catch (error) {
      if (current()) this.publish('error', errorMessageOf(error));
    }
  }

  async refreshCatalog(identity: string): Promise<void> {
    const generation = ++this.catalogGeneration;
    const current = (): boolean => this.isCurrent(identity) && this.catalogGeneration === generation;
    if (!current()) return;
    try {
      const catalog = await this.gateway.loadSourceGroupCatalog(current);
      if (current()) {
        this.snapshot = this.withCatalog(catalog);
        this.lease?.emit(this.snapshot);
      }
    } catch (error) {
      if (current()) this.publish('warning', errorMessageOf(error));
    }
  }

  async setEnabled(identity: string, sourceIds: string[], enabled: boolean): Promise<void> {
    await this.mutate(identity, async (current: () => boolean): Promise<string> => {
      let count = 0;
      for (const id of new Set(sourceIds)) {
        if (!current()) break;
        await this.gateway.updateSource(id, { enabled }, current);
        ++count;
      }
      this.observe('source.toggle', identity, count);
      return `已更新 ${count} 个书源`;
    });
  }

  async deleteSources(identity: string, sourceIds: string[]): Promise<void> {
    await this.mutate(identity, async (current: () => boolean): Promise<string> => {
      const result = await this.gateway.deleteSources(Array.from(new Set(sourceIds)), current);
      return `已删除 ${result.deletedCount} 个书源` +
        (result.cookieCleanupFailures > 0 ? `，${result.cookieCleanupFailures} 个登录会话待清理` : '');
    }, true);
  }

  async editGroup(identity: string, input: SourceGroupMutateParams): Promise<boolean> {
    return (await this.mutate(identity, async (current: () => boolean): Promise<string> => {
      await this.gateway.mutateSourceGroup(input, current);
      return '分组已保存';
    }, true)) !== undefined;
  }

  async exportSources(identity: string, sourceIds?: string[]): Promise<void> {
    const current = (): boolean => this.isCurrent(identity);
    if (!current()) return;
    try {
      const result = await this.gateway.exportBookSources(sourceIds, current);
      if (current() && await this.owner.jsonDocuments.saveBookSourceJson(result.data, '书源.json') !== undefined && current()) {
        this.publish('success', `已导出 ${result.count} 个书源`);
      }
    } catch (error) { if (current()) this.publish('error', errorMessageOf(error)); }
  }

  sourceDocument(text: string): SourceImportCandidate[] {
    const result = this.gateway.prepareGroupedSourceDocument(text);
    if (result.items.length === 0) throw new Error(result.failures[0]?.message ?? '文档中没有书源');
    return result.items;
  }

  async fetchDocument(identity: string, url: string): Promise<string | undefined> {
    if (!this.isCurrent(identity)) return undefined;
    const doc = url.trim().length > 0
      ? await this.owner.jsonDocuments.loadOnlineJsonDocument(url.trim())
      : await this.owner.jsonDocuments.selectBookSourceJson();
    return this.isCurrent(identity) ? doc?.text : undefined;
  }

  async importSources(identity: string, onlineUrl?: string): Promise<SourceImportSummary | undefined> {
    const text = await this.fetchDocument(identity, onlineUrl ?? '');
    if (text === undefined) return undefined;
    return this.mutate(identity, (current: () => boolean): Promise<SourceImportSummary> =>
      this.gateway.importBookSourceDocument(text, current), true);
  }

  async saveImport(identity: string, items: SourceImportCandidate[], revision: number, strategy: SourceImportGroupStrategy,
    target?: SourceImportGroupTarget): Promise<SourceGroupedImportOutcome | undefined> {
    return this.mutate(identity, async (current: () => boolean): Promise<SourceGroupedImportOutcome> => {
      let plan: SourceGroupedImportPlan | undefined;
      try {
        return await this.gateway.importGroupedSources(items, revision, strategy, target, current,
          (value: SourceGroupedImportPlan): void => { plan = value; });
      } catch (error) {
        const state = this.gateway.originalMutationSnapshot();
        if (plan !== undefined && state?.blocked === true && state.operationId !== undefined &&
          state.method === 'source.import.grouped') this.pendingImport = { plan, id: state.operationId };
        throw error as Error;
      }
    }, true);
  }

  async loadEditor(identity: string, sourceId: string): Promise<string> {
    return this.gateway.loadEditableSource(sourceId, (): boolean => this.isCurrent(identity));
  }

  async saveEditor(identity: string, sourceId: string, draft: string): Promise<boolean> {
    return (await this.mutate(identity, async (current: () => boolean): Promise<boolean> => {
      await this.gateway.saveEditableSource(sourceId, draft, undefined, current);
      return true;
    })) === true;
  }

  async check(identity: string, sourceId: string, options: SourceV9CheckOptions,
    active: () => boolean, stage?: (name: string) => void, candidate?: JsonObject): Promise<SourceCheckOutcome | undefined> {
    const current = (): boolean => this.isCurrent(identity) && active();
    if (!current()) return undefined;
    const outcome = candidate === undefined
      ? await this.gateway.checkSource(sourceId, current, options.keyword, options.mode, options.levels, 180000, stage)
      : (await this.gateway.checkEphemeralSources([candidate], current, options.keyword, options.mode, options.levels, 180000, stage))[0];
    return current() ? outcome : undefined;
  }

  async login(identity: string, source: BookSource): Promise<SourceLoginFormState | undefined> {
    const current = (): boolean => this.isCurrent(identity);
    const inspection = await this.gateway.inspectLogin(source.sourceId, current);
    if (!current()) return undefined;
    return this.loginSession.begin(inspection);
  }

  loginValue(form: SourceLoginFormState, name: string, value: string): SourceLoginFormState {
    return this.loginSession.setValue(form.sourceId, form.generation, name, value);
  }

  cancelLogin(): void { this.loginSession.retire(); }

  async openLoginPage(identity: string, source: BookSource, address: string): Promise<void> {
    if (!this.isCurrent(identity) || address.length === 0) return;
    const current = (): boolean => this.isCurrent(identity);
    await this.owner.sourceHost.openSourceLogin(source.sourceId, address, source.name, current,
      async (): Promise<boolean> => (await this.gateway.clearSourceCheckReports([source.sourceId], current)).supported);
    await this.reload(identity);
  }

  async submitLogin(identity: string, form: SourceLoginFormState, action?: string): Promise<SourceLoginSubmission | undefined> {
    const active = (): boolean => this.isCurrent(identity) && this.loginSession.isCurrent(form.sourceId, form.generation);
    if (!active()) return undefined;
    try {
      const values = this.loginSession.beginSubmit(form.sourceId, form.generation);
      let result = await this.gateway.submitLogin(form.sourceId, values, action, undefined, active);
      if (!active()) return undefined;
      this.owner.sourceHost.rememberSourceLoginState(form.sourceId, result.updatedLoginHeader, result.updatedLoginInfo);
      if (result.request !== undefined) {
        const httpResp = await this.owner.sourceHost.executeSourceLoginRequest(result.request, active);
        if (!active()) return undefined;
        const responseBody = typeof httpResp['body'] === 'string' ? httpResp['body'] : undefined;
        result = await this.gateway.submitLogin(form.sourceId, values, action, responseBody, active);
        if (!active()) return undefined;
        this.owner.sourceHost.rememberSourceLoginState(form.sourceId, result.updatedLoginHeader, result.updatedLoginInfo);
      }
      await this.gateway.clearSourceCheckReports([form.sourceId], active).catch((): void => {
        /* Report clearing failure does not undo an accepted login. */
      });
      if (!active()) return undefined;
      await this.reload(identity);
      if (!active()) return undefined;
      this.publish('success', '登录请求已完成');
      return result;
    } finally {
      if (active()) this.loginSession.finishSubmit(form.sourceId, form.generation);
    }
  }

  async loadSubscriptions(identity: string): Promise<void> {
    const current = (): boolean => this.isCurrent(identity);
    try {
      const rows = await this.rules.listRuleSubscriptions(current);
      if (!current()) return;
      const s = this.snapshot;
      this.snapshot = { sources: s.sources, catalog: s.catalog, subscriptions: rows.filter(
        (row: ManagedRuleSubscription): boolean => row.type === 0 || row.type === 2), original: s.original,
        statusKind: s.statusKind, statusMessage: s.statusMessage, revision: s.revision };
      this.lease?.emit(this.snapshot);
    } catch (error) { if (current()) this.publish('error', errorMessageOf(error)); }
  }

  async saveSubscription(identity: string, draft: RuleSubscriptionDraft, imported?: SourceImportCandidate[]): Promise<boolean> {
    const saved = await this.mutate(identity, async (current: () => boolean): Promise<string> => {
      this.rules.observeWrites(undefined, current);
      const rows = await this.rules.listRuleSubscriptions(current);
      const existing = rows.find((row: ManagedRuleSubscription): boolean => row.id === draft.id);
      if (draft.id !== undefined && existing === undefined) throw new Error('订阅已变化，请重新读取');
      if (existing?.url === draft.url && existing.type === draft.type) draft.update = existing.update;
      if (imported === undefined) { await this.rules.saveRuleSubscription(draft); return '订阅已保存'; }
      const duplicate = (sub: ManagedRuleSubscription): boolean =>
        sub.type === 0 && this.gateway.sameSubscriptionProvider(sub.url, draft.url);
      if (rows.some(duplicate)) return '已保留已有书源订阅';
      const subscription = await this.rules.saveRuleSubscription(draft, async (): Promise<void> => {
        if ((await this.rules.listRuleSubscriptions(current)).some(duplicate)) throw new Error('该链接已添加为订阅');
      });
      try {
        const expected = await this.rules.captureSourceSubscription(subscription, current);
        const document = JSON.stringify(imported.map((row: SourceImportCandidate): JsonObject => row.bookSource));
        const plan = await this.rules.previewSourceSubscription(subscription.id, document, expected, current);
        const unchanged = plan.changes.filter((row: RuleSourceChange): boolean => row.kind === 'unchanged').length;
        if (unchanged > 0) await this.rules.applySourceSubscription(plan, [], current);
        return unchanged === imported.length ? '已保存为书源订阅' : '订阅已保存，部分已导入书源的订阅基线未确认';
      } catch (_) { return '订阅已保存，已导入书源的订阅基线待核对'; }
    });
    await this.loadSubscriptions(identity);
    return saved !== undefined;
  }

  async deleteSubscription(identity: string, id: number): Promise<void> {
    await this.mutate(identity, async (current: () => boolean): Promise<string> => {
      this.rules.observeWrites(undefined, current);
      await this.rules.deleteRuleSubscription(id);
      return '订阅已删除';
    });
    await this.loadSubscriptions(identity);
  }

  async previewSubscription(identity: string, sub: ManagedRuleSubscription): Promise<SourceSubscriptionReview> {
    const current = (): boolean => this.isCurrent(identity);
    const baseline = (sub.type === 0 || sub.type === 2) ? await this.rules.captureSourceSubscription(sub, current) : undefined;
    const document = await this.fetchDocument(identity, sub.url);
    if (document === undefined) throw new Error('订阅已关闭');
    if (baseline === undefined) throw new Error('订阅类型无效');
    if (sub.type === 2) {
      const plan = await this.rules.previewReplaceRuleSubscription(sub.id, document, baseline, current);
      return { subscription: sub, plan, changes: plan.changes, conflicts: [] };
    }
    const plan = await this.rules.previewSourceSubscription(sub.id, document, baseline, current);
    const conflicts: SourceSubscriptionConflict[] = [];
    const candidates = plan.changes.some((row: RuleSourceChange): boolean => row.kind === 'conflict')
      ? this.gateway.prepareGroupedSourceDocument(document).items : [];
    for (const row of plan.changes) {
      if (row.kind !== 'conflict' || !current()) continue;
      const candidate = candidates.find((value: SourceImportCandidate): boolean => value.sourceId === row.sourceId);
      if (candidate === undefined || !candidate.supported) continue;
      const existing = await this.gateway.readSourceDefinition(row.sourceId, current);
      if (existing?.hasRawBookSource === true && existing.sourceVersion !== undefined) {
        conflicts.push({ sourceId: row.sourceId, candidate: candidate.bookSource, expectedVersion: existing.sourceVersion });
      }
    }
    return { subscription: sub, plan, changes: plan.changes, conflicts };
  }

  async applySubscription(identity: string, review: SourceSubscriptionReview, sourceIds: string[]): Promise<boolean> {
    const applied = await this.mutate(identity, async (current: () => boolean): Promise<string> => {
      const plan = review.plan;
      if (plan === undefined) throw new Error('请重新核对订阅更新预览');
      if (review.subscription.type === 2) {
        const appliedIds = await this.rules.applyReplaceRuleSubscription(plan, sourceIds, current);
        return `已应用 ${appliedIds.length} 项替换规则订阅更新`;
      }
      const conflicts = review.conflicts.filter((row: SourceSubscriptionConflict): boolean => sourceIds.includes(row.sourceId));
      const changes = sourceIds.filter((id: string): boolean => !conflicts.some((row: SourceSubscriptionConflict): boolean => row.sourceId === id));
      const result = changes.length > 0 ? await this.rules.applySourceSubscription(plan, changes, current) : [];
      let count = result.length;
      for (const row of conflicts) {
        if (!current()) break;
        await this.gateway.overwriteSubscriptionSource(row.sourceId, row.candidate, row.expectedVersion, current);
        ++count;
      }
      return `已应用 ${count} 项订阅更新`;
    }, true);
    await this.loadSubscriptions(identity);
    return applied !== undefined;
  }

  loadOriginal(identity: string, retry: boolean): Promise<void> {
    return this.writes.enqueue((): Promise<void> => this.runLoadOriginal(identity, retry, true));
  }

  private async runLoadOriginal(identity: string, retry: boolean, reloadOnSuccess: boolean): Promise<void> {
    const current = (): boolean => this.isCurrent(identity);
    if (!current()) return;
    try {
      const captured = this.pendingImport;
      let isRulesRecovery = false;
      if (captured !== undefined) {
        const recovered = await this.gateway.recoverOriginalGroupedImport(captured.plan, captured.id, current, retry);
        if (recovered !== undefined) this.pendingImport = undefined;
      } else {
        await this.rules.hasPendingPersistedRecovery?.();
        const state = this.rules.mutationSnapshot();
        const kind = state.subscription?.kind;
        const method = state.method;
        isRulesRecovery = kind === 0 || kind === 2 || method.startsWith('rule-sub.') || method === 'rule-bundle.import';
        if (isRulesRecovery) {
          await this.rules.recoverMutation(current, retry);
        } else {
          await this.gateway.recoverOriginalSource(current, retry);
        }
      }
      if (!current()) return;
      const after = isRulesRecovery ? this.rules.mutationSnapshot() : this.gateway.originalMutationSnapshot();
      if (after?.blocked === true) {
        this.publish('warning', after.message || '');
      } else {
        this.publish('idle', '');
        if (reloadOnSuccess) {
          await this.reload(identity);
          await this.refreshCatalog(identity);
        }
        if (isRulesRecovery) {
          await this.loadSubscriptions(identity);
        }
      }
    } catch (error) {
      if (current()) this.publish('warning', errorMessageOf(error));
    }
  }

  private mutate<T>(identity: string, work: (current: () => boolean) => Promise<T>,
    groups: boolean = false): Promise<T | undefined> {
    return this.writes.enqueue(async (): Promise<T | undefined> => {
      const current = (): boolean => this.isCurrent(identity);
      if (!current()) return undefined;
      try {
        const result = await work(current);
        if (current()) {
          this.publish('success', typeof result === 'string' ? result : '');
          await this.reload(identity);
          if (groups) await this.refreshCatalog(identity);
        }
        return result;
      } catch (error) {
        if (current()) this.publish(this.gateway.originalMutationSnapshot()?.blocked === true ? 'warning' : 'error',
          errorMessageOf(error));
        return undefined;
      }
    });
  }

  private publish(kind: SourceManagementStatusKind, message: string, sources?: BookSource[]): void {
    const s = this.snapshot;
    this.snapshot = { sources: sources ?? s.sources, catalog: s.catalog, subscriptions: s.subscriptions,
      original: this.gateway.originalMutationSnapshot(), statusKind: kind, statusMessage: message,
      revision: sources === undefined ? s.revision : s.revision + 1 };
    this.lease?.emit(this.snapshot);
  }

  private withCatalog(catalog: SourceGroupCatalogData): SourceManagementSnapshot {
    const s = this.snapshot;
    return { sources: s.sources, catalog, subscriptions: s.subscriptions, original: s.original,
      statusKind: s.statusKind, statusMessage: s.statusMessage, revision: s.revision };
  }

  private observe(event: string, identity: string, count: number): void {
    if (ReaderUIVerificationProbe.enabled() && this.isCurrent(identity)) {
      const parts = JSON.parse(identity) as Object[];
      const observation: SourceJourneyReceiptObservation = {
        mounting: parts[1] as number, generation: parts[2] as number, count, revision: this.snapshot.revision,
      };
      ReaderUIVerificationProbe.emit(event, 'business', observation);
    }
  }
}

interface SourceJourneyReceiptObservation {
  mounting: number;
  generation: number;
  count: number;
  revision: number;
}
