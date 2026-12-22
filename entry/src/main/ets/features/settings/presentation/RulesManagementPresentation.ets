import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { RulesManagementGateway, RulesMutationError, type RulesMutationSnapshot } from '../application/RulesManagementGateway';
import type { DictRuleDraft, ManagedDictRule, ManagedReplaceRule, ManagedRuleSubscription, ManagedTxtTocRule,
  ReplaceRuleDraft, RuleSourceSubscriptionPreview, RuleSubscriptionDraft, TxtTocRuleDraft } from '../../../common/RulesManagementContracts';

export type RulesRecoveryActor = 'none' | 'reconcile' | 'continue' | 'refresh';

export interface RulesRecoveryNoticeProps {
  readonly view: ReaderRecoveryView;
  readonly tag: string;
  readonly actionLabel: string;
  readonly secondaryActionLabel: string;
  readonly primaryBusy: boolean;
  readonly secondaryBusy: boolean;
  readonly actionEnabled: boolean;
  readonly secondaryActionEnabled: boolean;
  readonly refreshOnly: boolean;
}

export interface RulesManagementSnapshot {
  replaceRules: ManagedReplaceRule[];
  txtTocRules: ManagedTxtTocRule[];
  dictRules: ManagedDictRule[];
  subscriptions: ManagedRuleSubscription[];
  busy: boolean;
  message: string;
  failed: boolean;
  refreshFailed?: boolean;
  refreshMessage?: string;
  baselinePending?: boolean;
  readGeneration?: number;
  recoveryActor?: RulesRecoveryActor;
  mutation?: RulesMutationSnapshot;
  preview?: RuleSourceSubscriptionPreview;
}
interface RulesOpening { owner: ReaderRuntimeOwner; gateway: RulesManagementGateway; identity: string; current: () => boolean; input: () => boolean; }
interface RulesPerformOptions {
  readonly refresh: boolean;
  readonly shouldRefresh?: () => boolean;
  readonly recovery?: boolean;
  readonly importOverlay?: boolean;
  readonly showValidationMessage?: boolean;
  readonly errorTarget?: RulesErrorTarget;
  readonly validationPreview?: RuleSourceSubscriptionPreview;
  readonly refreshFailureMessage?: string;
  readonly recoveryActor?: RulesRecoveryActor;
  readonly pendingDeleteApply?: () => RulesSnapshotUpdate;
}
type RulesErrorTarget = 'page' | 'editor';
interface PendingRuleDelete {
  readonly operationId: string;
  readonly apply: () => RulesSnapshotUpdate;
}
interface RulesSnapshotUpdate {
  readonly replaceRules?: ManagedReplaceRule[];
  readonly txtTocRules?: ManagedTxtTocRule[];
  readonly dictRules?: ManagedDictRule[];
  readonly subscriptions?: ManagedRuleSubscription[];
  readonly busy?: boolean;
  readonly message?: string;
  readonly failed?: boolean;
  readonly mutation?: RulesMutationSnapshot;
  readonly preview?: RuleSourceSubscriptionPreview;
  readonly clearPreview?: boolean;
  readonly refreshFailed?: boolean;
  readonly refreshMessage?: string;
  readonly baselinePending?: boolean;
  readonly recoveryActor?: RulesRecoveryActor;
}
interface RulesValidationErrorLike {
  readonly validation?: boolean;
}
class RulesValidationFailure extends Error {
  readonly validation: boolean = true;
  constructor(message: string) { super(message); }
}
function isRulesValidationError(error: Error): boolean {
  return (error as RulesValidationErrorLike).validation === true;
}
function upsertRuleRow<T>(rows: readonly T[], saved: T, matches: (row: T) => boolean): T[] {
  const index = rows.findIndex(matches);
  return index >= 0 ? rows.map((row: T): T => matches(row) ? saved : row) : rows.concat([saved]);
}
function removeRuleRow<T>(rows: readonly T[], matches: (row: T) => boolean): T[] {
  return rows.filter((row: T): boolean => !matches(row));
}
export interface RulesSubscriptionPreviewApplyFence {
  readonly expectedPlanId?: string;
  readonly expectedReadGeneration?: number;
  readonly expectedSubscriptionId?: number;
}

export interface RulesSubscriptionPreviewValidation {
  readonly ok: boolean;
  readonly reason?: string;
}

export function validateRulesSubscriptionPreviewApply(
  snapshot: RulesManagementSnapshot,
  selectedIds: readonly string[],
  fence?: RulesSubscriptionPreviewApplyFence,
  nowMs: number = Date.now(),
): RulesSubscriptionPreviewValidation {
  const preview = snapshot.preview;
  if (preview === undefined) {
    return { ok: false, reason: '订阅预览已关闭' };
  }
  if (snapshot.busy || rulesListWriteBlocked(snapshot)) {
    return { ok: false, reason: '当前有未完成的规则操作' };
  }
  if (fence?.expectedSubscriptionId !== undefined && preview.subscriptionId !== fence.expectedSubscriptionId) {
    return { ok: false, reason: '订阅预览已失效，请重新核对' };
  }
  if (fence?.expectedPlanId !== undefined && preview.planId !== fence.expectedPlanId) {
    return { ok: false, reason: '订阅预览已变化，请重新核对' };
  }
  if (fence?.expectedReadGeneration !== undefined &&
    (snapshot.readGeneration ?? 0) !== fence.expectedReadGeneration) {
    return { ok: false, reason: '订阅列表已刷新，请重新核对' };
  }
  if (nowMs >= preview.expiresAt) {
    return { ok: false, reason: '订阅预览已过期，请重新核对' };
  }
  const expectedType = preview.targetKind === 'replaceRule' ? 2 : 0;
  const subscription = snapshot.subscriptions.find((row: ManagedRuleSubscription): boolean =>
    row.id === preview.subscriptionId);
  if (subscription === undefined || subscription.type !== expectedType) {
    return { ok: false, reason: '对应订阅已变化或移除，请重新核对' };
  }
  if (new Set<string>(selectedIds).size !== selectedIds.length) {
    return { ok: false, reason: '所选规则已失效，请重新选择' };
  }
  const eligible = new Set<string>(
    preview.changes
      .filter((change): boolean => change.kind === 'added' || change.kind === 'update')
      .map((change): string => change.sourceId),
  );
  if (!selectedIds.every((id: string): boolean => eligible.has(id))) {
    return { ok: false, reason: '所选规则已不在可应用预览候选中' };
  }
  return { ok: true };
}

export function emptyRulesManagementSnapshot(): RulesManagementSnapshot {
  return { replaceRules: [], txtTocRules: [], dictRules: [], subscriptions: [], busy: false, message: '', failed: false,
    refreshFailed: false, baselinePending: false, readGeneration: 0, recoveryActor: 'none' };
}

export function rulesListWriteBlocked(snapshot: RulesManagementSnapshot): boolean {
  return snapshot.baselinePending === true || snapshot.mutation?.blocked === true;
}

export function projectRulesPageMessage(snapshot: RulesManagementSnapshot): string {
  if (snapshot.preview !== undefined || snapshot.mutation?.blocked === true) return '';
  return !snapshot.failed || snapshot.refreshFailed === true ? snapshot.message : '';
}

export function projectRulesRecoveryNotice(snapshot: RulesManagementSnapshot): RulesRecoveryNoticeProps {
  const blocked = snapshot.mutation?.blocked === true;
  const refreshOnly = !blocked && snapshot.refreshFailed === true;
  const recoveryMessage = refreshOnly ? (snapshot.refreshMessage ?? '') : snapshot.message;
  const actor = snapshot.recoveryActor ?? 'none';
  return {
    view: {
      visible: true,
      canRetry: true,
      generation: blocked ? (snapshot.mutation?.generation ?? 0) : (snapshot.readGeneration ?? 0),
      message: (blocked ? snapshot.mutation?.message : undefined) || recoveryMessage,
    },
    tag: refreshOnly ? '列表刷新失败' : '规则待处理',
    actionLabel: refreshOnly ? '重新读取' : '核对与刷新',
    secondaryActionLabel: !refreshOnly && snapshot.mutation?.canRetryOriginal === true ? '继续原操作' : '',
    primaryBusy: snapshot.busy && (actor === 'reconcile' || actor === 'refresh'),
    secondaryBusy: snapshot.busy && actor === 'continue',
    actionEnabled: !snapshot.busy,
    secondaryActionEnabled: !snapshot.busy,
    refreshOnly,
  };
}

@Observed
export class RulesManagementPresentation {
  snapshot: RulesManagementSnapshot = emptyRulesManagementSnapshot();
  identity: string = '';
  private opening: RulesOpening | undefined;
  private readGeneration: number = 0;
  private writeGeneration: number = 0;
  private pendingDelete: PendingRuleDelete | undefined;

  open(owner: ReaderRuntimeOwner, identity: string, current: () => boolean, input: () => boolean = current): void {
    if (identity.length === 0 || this.operations(identity) !== undefined || !current() || !ReaderRuntimeOwner.isCurrent(owner)) return;
    const reset = this.opening?.owner !== owner;
    this.opening = { owner, identity, current, input, gateway: new RulesManagementGateway(owner) };
    if (reset) {
      this.readGeneration = 0;
      this.writeGeneration = 0;
      this.pendingDelete = undefined;
      this.snapshot = emptyRulesManagementSnapshot();
    }
    this.identity = identity;
    this.reconcile(identity);
  }
  operations(identity: string): RulesManagementPresentation | undefined { return this.current(this.opening, identity) ? this : undefined; }
  inputAllowed(identity: string): boolean { return this.current(this.opening, identity) && this.opening?.input() === true; }
  inputOperations(identity: string): RulesManagementPresentation | undefined { return this.inputAllowed(identity) ? this : undefined; }
  retire(): void { this.identity = ''; this.opening = undefined; }

  reconcile(identity: string, retry: boolean = false, expectedGeneration?: number): void {
    const opening = this.opening;
    const before = opening?.gateway.mutationSnapshot();
    const beforeBlocked = before?.blocked === true;
    const beforeGeneration = before?.generation ?? 0;
    if (expectedGeneration !== undefined && before !== undefined) {
      const currentGeneration = beforeBlocked ? beforeGeneration : this.readGeneration;
      if (expectedGeneration !== currentGeneration) return;
    }
    void this.perform(identity, async (active: RulesOpening, current: () => boolean): Promise<string> => {
      const state = await active.gateway.recoverMutation(current, retry);
      const pending = this.pendingDelete;
      if (!state.blocked) this.pendingDelete = undefined;
      const reconciled = beforeBlocked || state.generation !== beforeGeneration;
      if (reconciled && !state.blocked && state.confirmation === 'confirmed' && current()) {
        // Recovery confirms the operation, but only a matching delete can be
        // projected without its saved row. Never edit the pre-recovery list.
        if (beforeBlocked && pending !== undefined && pending.operationId === state.operationId) {
          this.publish(pending.apply());
        } else {
          this.publish({ baselinePending: true });
        }
      }
      return (reconciled || state.blocked) ? state.message : '';
    }, {
      refresh: true,
      recovery: true,
      recoveryActor: expectedGeneration !== undefined ? (retry ? 'continue' : 'reconcile') : 'none',
    });
  }
  saveReplaceRule(draft: ReplaceRuleDraft, identity: string, errorTarget: RulesErrorTarget = 'page'): Promise<string | undefined> {
    return this.saveRuleAndApply(identity, '已保存替换规则', errorTarget,
      (gateway: RulesManagementGateway): Promise<ManagedReplaceRule> => gateway.saveReplaceRule(draft),
      (saved: ManagedReplaceRule): RulesSnapshotUpdate => ({
        replaceRules: upsertRuleRow(this.snapshot.replaceRules, saved, (row: ManagedReplaceRule): boolean => row.id === saved.id),
      }));
  }
  deleteReplaceRule(id: number, identity: string): void {
    this.deleteRuleAndApply(identity, '已删除替换规则',
      (gateway: RulesManagementGateway): Promise<void> => gateway.deleteReplaceRule(id),
      (): RulesSnapshotUpdate => ({
        replaceRules: removeRuleRow(this.snapshot.replaceRules, (row: ManagedReplaceRule): boolean => row.id === id),
      }));
  }
  saveTxtTocRule(draft: TxtTocRuleDraft, identity: string, errorTarget: RulesErrorTarget = 'page'): Promise<string | undefined> {
    return this.saveRuleAndApply(identity, '已保存目录规则', errorTarget,
      (gateway: RulesManagementGateway): Promise<ManagedTxtTocRule> => gateway.saveTxtTocRule(draft),
      (saved: ManagedTxtTocRule): RulesSnapshotUpdate => ({
        txtTocRules: upsertRuleRow(this.snapshot.txtTocRules, saved, (row: ManagedTxtTocRule): boolean => row.id === saved.id),
      }));
  }
  deleteTxtTocRule(id: number, identity: string): void {
    this.deleteRuleAndApply(identity, '已删除目录规则',
      (gateway: RulesManagementGateway): Promise<void> => gateway.deleteTxtTocRule(id),
      (): RulesSnapshotUpdate => ({
        txtTocRules: removeRuleRow(this.snapshot.txtTocRules, (row: ManagedTxtTocRule): boolean => row.id === id),
      }));
  }
  saveDictRule(draft: DictRuleDraft, identity: string, errorTarget: RulesErrorTarget = 'page'): Promise<string | undefined> {
    return this.saveRuleAndApply(identity, '已保存词典规则', errorTarget,
      async (gateway: RulesManagementGateway): Promise<ManagedDictRule> => {
        await gateway.saveDictRule(draft);
        return {
          name: draft.name.trim(), urlRule: draft.urlRule, showRule: draft.showRule,
          enabled: draft.enabled, sortNumber: draft.sortNumber,
        };
      },
      (saved: ManagedDictRule): RulesSnapshotUpdate => ({
        dictRules: upsertRuleRow(this.snapshot.dictRules, saved, (row: ManagedDictRule): boolean => row.name === saved.name),
      }));
  }
  deleteDictRule(name: string, identity: string): void {
    this.deleteRuleAndApply(identity, '已删除词典规则',
      (gateway: RulesManagementGateway): Promise<void> => gateway.deleteDictRule(name),
      (): RulesSnapshotUpdate => ({
        dictRules: removeRuleRow(this.snapshot.dictRules, (row: ManagedDictRule): boolean => row.name === name),
      }));
  }
  saveRuleSubscription(draft: RuleSubscriptionDraft, identity: string, errorTarget: RulesErrorTarget = 'page'): Promise<string | undefined> {
    return this.saveRuleAndApply(identity, '已保存规则订阅', errorTarget,
      (gateway: RulesManagementGateway): Promise<ManagedRuleSubscription> => {
        const previous = this.snapshot.subscriptions.find((row: ManagedRuleSubscription): boolean => row.id === draft.id);
        if (draft.type === 1 && previous?.type !== 1) throw new RulesValidationFailure('当前版本暂未开放 RSS 订阅');
        return gateway.saveRuleSubscription(draft);
      },
      (saved: ManagedRuleSubscription): RulesSnapshotUpdate => ({
        subscriptions: upsertRuleRow(this.snapshot.subscriptions, saved, (row: ManagedRuleSubscription): boolean => row.id === saved.id),
      }));
  }
  deleteRuleSubscription(id: number, identity: string): void {
    this.deleteRuleAndApply(identity, '已删除规则订阅',
      (gateway: RulesManagementGateway): Promise<void> => gateway.deleteRuleSubscription(id),
      (): RulesSnapshotUpdate => ({
        subscriptions: removeRuleRow(this.snapshot.subscriptions, (row: ManagedRuleSubscription): boolean => row.id === id),
      }));
  }
  refreshRuleSubscription(subscription: ManagedRuleSubscription, identity: string): void {
    void this.perform(identity, async (opening: RulesOpening, current: () => boolean): Promise<string> => {
      if (subscription.type === 1) throw new RulesValidationFailure('当前版本暂未开放 RSS 订阅');
      const expected = await opening.gateway.captureSourceSubscription(subscription, current);
      const document = await opening.owner.jsonDocuments.loadOnlineJsonDocument(subscription.url);
      if (!current()) return '';
      const preview = subscription.type === 2
        ? await opening.gateway.previewReplaceRuleSubscription(subscription.id, document.text, expected, current)
        : await opening.gateway.previewSourceSubscription(subscription.id, document.text, expected, current);
      if (current()) {
        this.publish({
          busy: true,
          message: subscription.type === 2 ? '请选择需要更新的替换规则' : '请选择需要更新的书源',
          failed: false,
          mutation: opening.gateway.mutationSnapshot(),
          preview,
        });
      }
      return '';
    }, { refresh: true, showValidationMessage: true });
  }
  applySubscriptionPreview(ids: string[], identity: string, fence?: RulesSubscriptionPreviewApplyFence): void {
    const preview = this.snapshot.preview;
    if (preview === undefined) return;
    const validation = validateRulesSubscriptionPreviewApply(this.snapshot, ids, fence);
    if (!validation.ok) {
      if (this.current(this.opening, identity) && !this.snapshot.busy &&
        !rulesListWriteBlocked(this.snapshot)) {
        this.publish({
          busy: false,
          message: validation.reason ?? '请重新核对订阅更新预览',
        });
      }
      return;
    }
    const selectedIds = ids.slice();
    void this.perform(identity, async (opening: RulesOpening, current: () => boolean): Promise<string> => {
      if (preview.targetKind === 'replaceRule') {
        const applied = await opening.gateway.applyReplaceRuleSubscription(preview, selectedIds, current);
        this.writeGeneration += 1;
        const summary = `已更新 ${applied.length} 项替换规则`;
        if (current()) this.publish({ baselinePending: true, message: summary });
        return summary;
      }
      const applied = await opening.gateway.applySourceSubscription(preview, selectedIds, current);
      this.writeGeneration += 1;
      const summary = `已更新 ${applied.length} 项书源`;
      if (current()) this.publish({ baselinePending: true, message: summary });
      return summary;
    }, { refresh: true, showValidationMessage: true, validationPreview: preview });
  }
  dismissSubscriptionPreview(identity: string): void {
    if (this.inputAllowed(identity)) {
      this.publish({
        busy: false, message: '', failed: this.snapshot.refreshFailed === true, clearPreview: true,
      });
    }
  }
  exportBundle(identity: string): void {
    void this.perform(identity, async (opening: RulesOpening, current: () => boolean): Promise<string> => {
      const bundle = await opening.gateway.exportBundle(current);
      if (!current()) return '';
      const saved = await opening.owner.jsonDocuments.saveRuleBundleJson(bundle.json, `reader-rules-${Date.now()}.json`);
      return saved === undefined ? '' : `已导出 ${bundle.summary}`;
    }, { refresh: false });
  }
  importBundle(onlineUrl: string | undefined, identity: string): void {
    let cancelled = false;
    void this.perform(identity, async (opening: RulesOpening, current: () => boolean): Promise<string> => {
      const document = onlineUrl === undefined ? await opening.owner.jsonDocuments.selectRuleBundleJson() :
        await opening.owner.jsonDocuments.loadOnlineJsonDocument(onlineUrl);
      if (document === undefined || !current()) {
        cancelled = true;
        return '';
      }
      const summary = await opening.gateway.importBundle(document.text, false);
      this.writeGeneration += 1;
      if (current()) this.publish({ baselinePending: true, message: summary });
      return summary;
    }, { refresh: true, importOverlay: true, shouldRefresh: (): boolean => !cancelled });
  }
  async refreshLists(identity: string, expectedGeneration?: number): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.current(opening, identity) || this.snapshot.busy ||
      opening.gateway.mutationSnapshot().blocked) return;
    if (expectedGeneration !== undefined && expectedGeneration !== this.snapshot.readGeneration) return;
    const current = (): boolean => this.current(opening, identity);
    this.publish({
      busy: true,
      message: this.snapshot.message,
      failed: this.snapshot.failed,
      mutation: opening.gateway.mutationSnapshot(),
      preview: this.snapshot.preview,
      refreshFailed: this.snapshot.refreshFailed === true,
      baselinePending: this.snapshot.baselinePending === true,
      recoveryActor: 'refresh',
    });
    const ok = await this.reload(opening, current);
    if (!current()) return;
    this.publish({
      busy: false,
      message: '',
      failed: !ok,
      mutation: opening.gateway.mutationSnapshot(),
      preview: this.snapshot.preview,
      refreshFailed: !ok,
      refreshMessage: ok ? undefined : '列表刷新失败，请重试',
      baselinePending: ok ? false : this.snapshot.baselinePending === true,
      recoveryActor: 'none',
    });
  }
  private saveRuleAndApply<T>(
    identity: string,
    success: string,
    errorTarget: RulesErrorTarget,
    persist: (gateway: RulesManagementGateway) => Promise<T>,
    apply: (saved: T) => RulesSnapshotUpdate,
  ): Promise<string | undefined> {
    return this.write(identity, success, persist, apply, { refresh: true, refreshFailureMessage: '已保存，列表刷新失败', errorTarget });
  }
  private deleteRuleAndApply(
    identity: string,
    success: string,
    remove: (gateway: RulesManagementGateway) => Promise<void>,
    apply: () => RulesSnapshotUpdate,
  ): void {
    void this.write(identity, success, remove, apply, {
      refresh: true, refreshFailureMessage: '已删除，列表刷新失败', pendingDeleteApply: apply,
    });
  }
  private write<T>(
    identity: string,
    success: string,
    mutate: (gateway: RulesManagementGateway) => Promise<T>,
    apply: (result: T) => RulesSnapshotUpdate,
    options: RulesPerformOptions,
  ): Promise<string | undefined> {
    return this.perform(identity, async (opening: RulesOpening, current: () => boolean): Promise<string> => {
      const result = await mutate(opening.gateway);
      this.pendingDelete = undefined;
      this.writeGeneration += 1;
      if (current()) this.publish(apply(result));
      return success;
    }, options);
  }
  private perform(identity: string, work: (opening: RulesOpening, current: () => boolean) => Promise<string>,
    options: RulesPerformOptions): Promise<string | undefined> {
    const recovery = options.recovery === true;
    const importOverlay = options.importOverlay === true;
    const recoveryActor = options.recoveryActor ?? 'none';
    const opening = this.opening;
    if (opening === undefined || !this.current(opening, identity) || this.snapshot.busy ||
      (!recovery && !importOverlay && !opening.input()) || (!recovery && opening.gateway.mutationSnapshot().blocked) ||
      (!recovery && options.refresh && this.snapshot.baselinePending === true)) {
      return Promise.resolve('当前有未完成的规则操作');
    }
    const current = (): boolean => this.current(opening, identity);
    const evidence = new ReaderWriteEvidence();
    opening.gateway.observeWrites(evidence, current);
    const keepRecovery = this.snapshot.baselinePending === true || this.snapshot.refreshFailed === true ||
      recovery && (this.snapshot.failed || opening.gateway.mutationSnapshot().blocked);
    this.publish({
      busy: true,
      message: keepRecovery && this.snapshot.refreshFailed !== true ? this.snapshot.message : '',
      failed: keepRecovery ? this.snapshot.failed : false,
      mutation: opening.gateway.mutationSnapshot(),
      clearPreview: options.validationPreview === undefined,
      refreshFailed: keepRecovery && this.snapshot.refreshFailed === true,
      recoveryActor,
    });
    return work(opening, current).then(async (message: string): Promise<string | undefined> => {
      if (!current()) return '页面已切换';
      const preview = options.validationPreview !== undefined ? undefined : this.snapshot.preview;
      let reloadOk = true;
      const shouldReload = options.refresh && preview === undefined && (options.shouldRefresh?.() ?? true);
      if (shouldReload) {
        reloadOk = await this.reload(opening, current);
        if (!current()) return '页面已切换';
      }
      const mutation = opening.gateway.mutationSnapshot();
      if (!reloadOk) {
        const failureText = options.refreshFailureMessage ??
          (message.length > 0 ? `${message}，列表刷新失败` : '列表刷新失败');
        this.publish({
          busy: false,
          message: '',
          failed: true,
          mutation,
          preview,
          clearPreview: options.validationPreview !== undefined,
          refreshFailed: true,
          refreshMessage: failureText,
          recoveryActor: 'none',
        });
        return undefined;
      }
      // Read-only export can succeed while the list still needs a new baseline.
      const baselinePending = !shouldReload && this.snapshot.baselinePending === true;
      const refreshFailed = !shouldReload && this.snapshot.refreshFailed === true;
      this.publish({
        busy: false,
        message: baselinePending ? this.snapshot.message : (message || (preview !== undefined ? this.snapshot.message : '')),
        failed: baselinePending || refreshFailed,
        mutation,
        preview,
        clearPreview: options.validationPreview !== undefined,
        refreshFailed,
        baselinePending,
        recoveryActor: 'none',
      });
      return undefined;
    }).catch((error: Error): string => {
      if (current()) {
        const mutation = opening.gateway.mutationSnapshot();
        const validation = isRulesValidationError(error);
        const definiteRejection = error instanceof RulesMutationError && error.coreRejected && !error.writeUncertain && !mutation.blocked;
        const keepLocal = validation || definiteRejection;
        const hideMessage = (definiteRejection && options.errorTarget === 'editor') ||
          (validation && options.showValidationMessage !== true);
        const preserveRecovery = keepRecovery && (this.snapshot.baselinePending === true || this.snapshot.refreshFailed === true);
        if (options.pendingDeleteApply !== undefined && mutation.blocked && mutation.operationId !== undefined) {
          this.pendingDelete = { operationId: mutation.operationId, apply: options.pendingDeleteApply };
        } else if (!mutation.blocked) {
          this.pendingDelete = undefined;
        }
        this.publish({
          busy: false,
          message: hideMessage ? '' : error.message,
          failed: preserveRecovery || !keepLocal,
          mutation,
          preview: keepLocal ? options.validationPreview : undefined,
          clearPreview: !keepLocal || options.validationPreview === undefined,
          refreshFailed: keepRecovery && this.snapshot.refreshFailed === true,
          recoveryActor: 'none',
        });
      }
      return error.message;
    }).finally((): void => { opening.gateway.observeWrites(undefined); });
  }
  private async reload(opening: RulesOpening, current: () => boolean): Promise<boolean> {
    const gateway = opening.gateway;
    const writeGeneration = this.writeGeneration;
    const results = await Promise.allSettled([
      gateway.listReplaceRules(current), gateway.listTxtTocRules(current),
      gateway.listDictRules(current), gateway.listRuleSubscriptions(current),
    ]);
    if (!current() || writeGeneration !== this.writeGeneration) return false;
    this.readGeneration += 1;
    this.publish({
      replaceRules: results[0].status === 'fulfilled' ? results[0].value : undefined,
      txtTocRules: results[1].status === 'fulfilled' ? results[1].value : undefined,
      dictRules: results[2].status === 'fulfilled' ? results[2].value : undefined,
      subscriptions: results[3].status === 'fulfilled' ? results[3].value : undefined,
    });
    return results.every((entry): boolean => entry.status === 'fulfilled');
  }
  private current(opening: RulesOpening | undefined, identity: string): boolean {
    return identity.length > 0 && opening !== undefined && this.opening === opening && opening.identity === identity &&
      ReaderRuntimeOwner.isCurrent(opening.owner) && opening.current();
  }
  private publish(update: RulesSnapshotUpdate): void {
    const state = this.snapshot;
    const refreshFailed = update.refreshFailed ?? (state.refreshFailed === true);
    this.snapshot = {
      replaceRules: update.replaceRules ?? state.replaceRules,
      txtTocRules: update.txtTocRules ?? state.txtTocRules,
      dictRules: update.dictRules ?? state.dictRules,
      subscriptions: update.subscriptions ?? state.subscriptions,
      busy: update.busy ?? state.busy,
      message: update.message ?? state.message,
      failed: update.failed ?? state.failed,
      refreshFailed,
      refreshMessage: refreshFailed ? (update.refreshMessage ?? state.refreshMessage) : undefined,
      baselinePending: update.baselinePending ?? (state.baselinePending === true),
      readGeneration: this.readGeneration,
      recoveryActor: update.recoveryActor ?? state.recoveryActor ?? 'none',
      mutation: update.mutation ?? state.mutation,
      preview: update.clearPreview === true ? undefined : (update.preview ?? state.preview),
    };
  }
}
