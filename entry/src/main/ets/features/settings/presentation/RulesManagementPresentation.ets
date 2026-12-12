import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { RulesManagementGateway, type RulesMutationSnapshot } from '../application/RulesManagementGateway';
import type { DictRuleDraft, ManagedDictRule, ManagedReplaceRule, ManagedRuleSubscription, ManagedTxtTocRule,
  ReplaceRuleDraft, RuleSourceSubscriptionPreview, RuleSubscriptionDraft, TxtTocRuleDraft } from '../../../common/RulesManagementContracts';

export interface RulesManagementSnapshot {
  replaceRules: ManagedReplaceRule[];
  txtTocRules: ManagedTxtTocRule[];
  dictRules: ManagedDictRule[];
  subscriptions: ManagedRuleSubscription[];
  busy: boolean;
  message: string;
  failed: boolean;
  mutation?: RulesMutationSnapshot;
  preview?: RuleSourceSubscriptionPreview;
}
interface RulesOpening { owner: ReaderRuntimeOwner; gateway: RulesManagementGateway; identity: string; current: () => boolean; input: () => boolean; }
export function emptyRulesManagementSnapshot(): RulesManagementSnapshot {
  return { replaceRules: [], txtTocRules: [], dictRules: [], subscriptions: [], busy: false, message: '', failed: false };
}

@Observed
export class RulesManagementPresentation {
  snapshot: RulesManagementSnapshot = emptyRulesManagementSnapshot();
  identity: string = '';
  private opening: RulesOpening | undefined;

  open(owner: ReaderRuntimeOwner, identity: string, current: () => boolean, input: () => boolean = current): void {
    if (identity.length === 0 || this.operations(identity) !== undefined || !current() || !ReaderRuntimeOwner.isCurrent(owner)) return;
    const reset = this.opening?.owner !== owner;
    this.opening = { owner, identity, current, input, gateway: new RulesManagementGateway(owner) };
    if (reset) this.snapshot = emptyRulesManagementSnapshot();
    this.identity = identity;
    this.reconcile(identity);
  }
  operations(identity: string): RulesManagementPresentation | undefined { return this.current(this.opening, identity) ? this : undefined; }
  inputAllowed(identity: string): boolean { return this.current(this.opening, identity) && this.opening?.input() === true; }
  inputOperations(identity: string): RulesManagementPresentation | undefined { return this.inputAllowed(identity) ? this : undefined; }
  retire(): void { this.identity = ''; this.opening = undefined; }

  reconcile(identity: string, retry: boolean = false): void {
    void this.perform(identity, async (opening: RulesOpening, current: () => boolean): Promise<string> => {
      const state = await opening.gateway.recoverMutation(current, retry);
      return state.message;
    }, true, true);
  }
  saveReplaceRule(draft: ReplaceRuleDraft, identity: string): Promise<string | undefined> {
    return this.write(identity, '已保存替换规则', (gateway: RulesManagementGateway): Promise<void> => gateway.saveReplaceRule(draft));
  }
  deleteReplaceRule(id: number, identity: string): void {
    void this.write(identity, '已删除替换规则', (gateway: RulesManagementGateway): Promise<void> => gateway.deleteReplaceRule(id));
  }
  saveTxtTocRule(draft: TxtTocRuleDraft, identity: string): Promise<string | undefined> {
    return this.write(identity, '已保存目录规则', (gateway: RulesManagementGateway): Promise<void> => gateway.saveTxtTocRule(draft));
  }
  deleteTxtTocRule(id: number, identity: string): void {
    void this.write(identity, '已删除目录规则', (gateway: RulesManagementGateway): Promise<void> => gateway.deleteTxtTocRule(id));
  }
  saveDictRule(draft: DictRuleDraft, identity: string): Promise<string | undefined> {
    return this.write(identity, '已保存词典规则', (gateway: RulesManagementGateway): Promise<void> => gateway.saveDictRule(draft));
  }
  deleteDictRule(name: string, identity: string): void {
    void this.write(identity, '已删除词典规则', (gateway: RulesManagementGateway): Promise<void> => gateway.deleteDictRule(name));
  }
  saveRuleSubscription(draft: RuleSubscriptionDraft, identity: string): Promise<string | undefined> {
    return this.write(identity, '已保存规则订阅', async (gateway: RulesManagementGateway): Promise<void> => {
      const previous = this.snapshot.subscriptions.find((row: ManagedRuleSubscription): boolean => row.id === draft.id);
      if (draft.type === 1 && previous?.type !== 1) throw new Error('当前版本暂未开放 RSS 订阅');
      await gateway.saveRuleSubscription(draft);
    });
  }
  deleteRuleSubscription(id: number, identity: string): void {
    void this.write(identity, '已删除规则订阅', (gateway: RulesManagementGateway): Promise<void> => gateway.deleteRuleSubscription(id));
  }
  refreshRuleSubscription(subscription: ManagedRuleSubscription, identity: string): void {
    void this.perform(identity, async (opening: RulesOpening, current: () => boolean): Promise<string> => {
      if (subscription.type === 1) throw new Error('当前版本暂未开放 RSS 订阅');
      const expected = await opening.gateway.captureSourceSubscription(subscription, current);
      const document = await opening.owner.jsonDocuments.loadOnlineJsonDocument(subscription.url);
      if (!current()) return '';
      const preview = subscription.type === 2
        ? await opening.gateway.previewReplaceRuleSubscription(subscription.id, document.text, expected, current)
        : await opening.gateway.previewSourceSubscription(subscription.id, document.text, expected, current);
      if (current()) {
        this.publish(true, subscription.type === 2 ? '请选择需要更新的替换规则' : '请选择需要更新的书源',
          false, opening.gateway.mutationSnapshot(), preview);
      }
      return '';
    }, true);
  }
  applySubscriptionPreview(ids: string[], identity: string): void {
    const preview = this.snapshot.preview;
    if (preview === undefined) return;
    void this.perform(identity, async (opening: RulesOpening, current: () => boolean): Promise<string> => {
      if (preview.targetKind === 'replaceRule') {
        const applied = await opening.gateway.applyReplaceRuleSubscription(preview, ids, current);
        return `已更新 ${applied.length} 项替换规则`;
      }
      const applied = await opening.gateway.applySourceSubscription(preview, ids, current);
      return `已更新 ${applied.length} 项书源`;
    }, true);
  }
  dismissSubscriptionPreview(identity: string): void {
    if (this.inputAllowed(identity)) this.publish(false, '', false, this.snapshot.mutation);
  }
  exportBundle(identity: string): void {
    void this.perform(identity, async (opening: RulesOpening, current: () => boolean): Promise<string> => {
      const bundle = await opening.gateway.exportBundle(current);
      if (!current()) return '';
      const saved = await opening.owner.jsonDocuments.saveRuleBundleJson(bundle.json, `reader-rules-${Date.now()}.json`);
      return saved === undefined ? '' : `已导出 ${bundle.summary}`;
    }, false);
  }
  importBundle(onlineUrl: string | undefined, identity: string): void {
    void this.perform(identity, async (opening: RulesOpening, current: () => boolean): Promise<string> => {
      const document = onlineUrl === undefined ? await opening.owner.jsonDocuments.selectRuleBundleJson() :
        await opening.owner.jsonDocuments.loadOnlineJsonDocument(onlineUrl);
      return document === undefined || !current() ? '' : opening.gateway.importBundle(document.text, false);
    }, true, false, true);
  }
  private write(identity: string, success: string, invoke: (gateway: RulesManagementGateway) => Promise<void>): Promise<string | undefined> {
    return this.perform(identity, async (opening: RulesOpening): Promise<string> => { await invoke(opening.gateway); return success; }, true);
  }
  private perform(identity: string, work: (opening: RulesOpening, current: () => boolean) => Promise<string>,
    refresh: boolean, recovery: boolean = false, importOverlay: boolean = false): Promise<string | undefined> {
    const opening = this.opening;
    if (opening === undefined || !this.current(opening, identity) || this.snapshot.busy ||
      (!recovery && !importOverlay && !opening.input()) || (!recovery && opening.gateway.mutationSnapshot().blocked)) {
      return Promise.resolve('当前有未完成的规则操作');
    }
    const current = (): boolean => this.current(opening, identity);
    const evidence = new ReaderWriteEvidence();
    opening.gateway.observeWrites(evidence, current);
    this.publish(true, '', false, opening.gateway.mutationSnapshot());
    return work(opening, current).then(async (message: string): Promise<string | undefined> => {
      if (!current()) return '页面已切换';
      const preview = this.snapshot.preview;
      if (refresh && preview === undefined) await this.reload(opening, current);
      if (current()) this.publish(false, message || this.snapshot.message, false, opening.gateway.mutationSnapshot(), preview);
      return undefined;
    }).catch((error: Error): string => {
      if (current()) this.publish(false, error.message, true, opening.gateway.mutationSnapshot());
      return error.message;
    }).finally((): void => { opening.gateway.observeWrites(undefined); });
  }
  private async reload(opening: RulesOpening, current: () => boolean): Promise<void> {
    const gateway = opening.gateway;
    const loaded = await Promise.all([
      gateway.listReplaceRules(current), gateway.listTxtTocRules(current), gateway.listDictRules(current), gateway.listRuleSubscriptions(current),
    ]);
    if (!current()) return;
    this.snapshot = { replaceRules: loaded[0], txtTocRules: loaded[1], dictRules: loaded[2],
      subscriptions: loaded[3], busy: true, failed: false, message: this.snapshot.message };
  }
  private current(opening: RulesOpening | undefined, identity: string): boolean {
    return identity.length > 0 && opening !== undefined && this.opening === opening && opening.identity === identity &&
      ReaderRuntimeOwner.isCurrent(opening.owner) && opening.current();
  }
  private publish(busy: boolean, message: string, failed: boolean, mutation?: RulesMutationSnapshot, preview?: RuleSourceSubscriptionPreview): void {
    const state = this.snapshot;
    this.snapshot = { replaceRules: state.replaceRules, txtTocRules: state.txtTocRules, dictRules: state.dictRules,
      subscriptions: state.subscriptions, busy, message, failed, mutation, preview };
  }
}
