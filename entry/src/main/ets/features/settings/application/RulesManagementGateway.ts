import type { RuleSubscriptionStep } from './RulesMutationIntentStore';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { RulesMutationOwner, type RulesMutationSnapshot } from './RulesMutationOwner';

export interface ManagedReplaceRule {
  id: number;
  name: string;
  group?: string;
  pattern: string;
  replacement: string;
  scope?: string;
  scopeTitle: boolean;
  scopeSource: boolean;
  scopeContent: boolean;
  excludeScope?: string;
  isEnabled: boolean;
  isRegex: boolean;
  timeoutMillisecond: number;
  order: number;
}

export interface ManagedTxtTocRule {
  id: number;
  name: string;
  rule: string;
  example: string;
  enable: boolean;
  serialNumber: number;
}

export interface ManagedDictRule {
  name: string;
  urlRule: string;
  showRule: string;
  enabled: boolean;
  sortNumber: number;
}

export interface ManagedRuleSubscription {
  id: number;
  name: string;
  url: string;
  type: RuleSubscriptionType;
  autoUpdate: boolean;
  customOrder: number;
  update: number;
}

export type RuleSubscriptionType = 0 | 1 | 2;

export interface ReplaceRuleDraft {
  id?: number;
  name: string;
  group?: string;
  pattern: string;
  replacement: string;
  scope?: string;
  scopeTitle?: boolean;
  scopeSource?: boolean;
  scopeContent?: boolean;
  excludeScope?: string;
  isEnabled: boolean;
  isRegex: boolean;
  timeoutMillisecond?: number;
  order: number;
}

export function parseRulesIntegerDraft(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

export function isReplaceRuleDraftChanged(existing: ManagedReplaceRule, draft: ReplaceRuleDraft): boolean {
  const scopeTitle = draft.scopeTitle ?? existing.scopeTitle;
  const scopeSource = draft.scopeSource ?? existing.scopeSource;
  const scopeContent = draft.scopeContent ?? existing.scopeContent;
  const timeoutMillisecond = draft.timeoutMillisecond ?? existing.timeoutMillisecond;
  return existing.name.trim() !== draft.name.trim() ||
    existing.pattern !== draft.pattern ||
    existing.replacement !== draft.replacement ||
    existing.isEnabled !== draft.isEnabled ||
    existing.isRegex !== draft.isRegex ||
    existing.order !== draft.order ||
    existing.scopeTitle !== scopeTitle ||
    existing.scopeSource !== scopeSource ||
    existing.scopeContent !== scopeContent ||
    existing.timeoutMillisecond !== timeoutMillisecond ||
    existing.group !== draft.group ||
    existing.scope !== draft.scope ||
    existing.excludeScope !== draft.excludeScope;
}

export interface TxtTocRuleDraft {
  id?: number;
  name: string;
  rule: string;
  example: string;
  enable: boolean;
  serialNumber: number;
}

export interface DictRuleDraft {
  name: string;
  urlRule: string;
  showRule: string;
  enabled: boolean;
  sortNumber: number;
}

export interface RuleSubscriptionDraft {
  id?: number;
  name: string;
  url: string;
  type: RuleSubscriptionType;
  autoUpdate: boolean;
  customOrder: number;
  update?: number;
}

export interface RuleBundleExport {
  json: string;
  summary: string;
}

export type RuleSourceChangeKind = 'added' | 'update' | 'conflict' | 'removedRemote' | 'unchanged' | 'localOnly';
export interface RuleSourceChange {
  sourceId: string;
  name: string;
  kind: RuleSourceChangeKind;
}
export interface RuleSourceSubscriptionPreview {
  subscriptionId: number;
  planId: string;
  remoteDigest: string;
  expiresAt: number;
  changes: RuleSourceChange[];
}

/** Typed boundary for the four Core-owned rule entity families. */
export class RulesManagementGateway {
  private readonly owner: ReaderRuntimeOwner;
  private writeEvidence: ReaderWriteEvidence | undefined;
  private mutationAdmission: (() => boolean) | undefined;

  observeWrites(evidence: ReaderWriteEvidence | undefined, admission?: () => boolean): void {
    this.writeEvidence = evidence; this.mutationAdmission = admission;
  }

  mutationSnapshot(): RulesMutationSnapshot { return RulesMutationOwner.forRuntime(this.owner).snapshot(); }

  async recoverMutation(current: () => boolean, retryOriginal: boolean = false,
    expectedOperationId?: string): Promise<RulesMutationSnapshot> {
    return RulesMutationOwner.forRuntime(this.owner).recoverOriginal(current,
      (method: string, params: JsonObject, data: JsonObject): void => this.qualifyMutation(method, params, data),
      retryOriginal, undefined, undefined, expectedOperationId);
  }

  constructor(owner: ReaderRuntimeOwner = ReaderRuntimeOwner.current()) {
    this.owner = owner;
  }

  async listReplaceRules(): Promise<ManagedReplaceRule[]> {
    const result = await this.owner.request('replace-rule.list', {});
    return this.requireArray(result.data['rules'], 'replace-rule.list')
      .map((value: unknown): ManagedReplaceRule => this.decodeReplaceRule(value));
  }

  async saveReplaceRule(draft: ReplaceRuleDraft): Promise<void> {
    const scopeTitle = draft.scopeTitle ?? false;
    const scopeSource = draft.scopeSource ?? false;
    const scopeContent = draft.scopeContent ?? true;
    const timeoutMillisecond = draft.timeoutMillisecond ?? 3000;
    const validateScope: string[] = [];
    if (scopeContent) validateScope.push('chapter');
    if (scopeTitle) validateScope.push('title');
    if (scopeSource) validateScope.push('source');
    if (validateScope.length === 0) validateScope.push('chapter');
    const validation = await this.owner.request('replace.validate', {
      pattern: draft.pattern,
      isRegex: draft.isRegex,
      scope: validateScope,
    });
    if (validation.data['valid'] !== true) {
      throw new Error('保存失败：替换规则格式有误');
    }
    const params: JsonObject = {
      name: draft.name.trim(),
      pattern: draft.pattern,
      replacement: draft.replacement,
      scopeTitle,
      scopeSource,
      scopeContent,
      isEnabled: draft.isEnabled,
      isRegex: draft.isRegex,
      timeoutMillisecond,
      order: draft.order,
    };
    if (draft.group !== undefined) params['group'] = draft.group;
    if (draft.scope !== undefined) params['scope'] = draft.scope;
    if (draft.excludeScope !== undefined) params['excludeScope'] = draft.excludeScope;
    if (draft.id !== undefined) {
      params['id'] = draft.id;
    }
    await this.requestMutation('replace.persist', {
      operation: draft.id === undefined ? 'create' : 'update',
      params,
    });
  }

  async deleteReplaceRule(id: number): Promise<void> {
    this.assertSafeInteger(id, 'replace rule id');
    await this.requestMutation('replace.persist', { operation: 'delete', params: { id } });
  }

  async listTxtTocRules(): Promise<ManagedTxtTocRule[]> {
    const result = await this.owner.request('txt-toc-rule.list', {});
    return this.requireArray(result.data['rules'], 'txt-toc-rule.list')
      .map((value: unknown): ManagedTxtTocRule => this.decodeTxtTocRule(value));
  }

  async saveTxtTocRule(draft: TxtTocRuleDraft): Promise<void> {
    const params: JsonObject = {
      name: draft.name.trim(),
      rule: draft.rule,
      example: draft.example,
      serialNumber: draft.serialNumber,
      enable: draft.enable,
    };
    if (draft.id === undefined) {
      await this.requestMutation('txt-toc-rule.create', params);
    } else {
      params['id'] = draft.id;
      await this.requestMutation('txt-toc-rule.update', params);
    }
  }

  async deleteTxtTocRule(id: number): Promise<void> {
    this.assertSafeInteger(id, 'TXT TOC rule id');
    await this.requestMutation('txt-toc-rule.delete', { id });
  }

  async listDictRules(): Promise<ManagedDictRule[]> {
    const result = await this.owner.request('dict-rule.list', {});
    return this.requireArray(result.data['rules'], 'dict-rule.list')
      .map((value: unknown): ManagedDictRule => this.decodeDictRule(value));
  }

  async saveDictRule(draft: DictRuleDraft): Promise<void> {
    await this.requestMutation('dict-rule.put', {
      name: draft.name.trim(),
      urlRule: draft.urlRule,
      showRule: draft.showRule,
      enabled: draft.enabled,
      sortNumber: draft.sortNumber,
    });
  }

  async deleteDictRule(name: string): Promise<void> {
    await this.requestMutation('dict-rule.delete', { name });
  }

  async listRuleSubscriptions(current?: () => boolean): Promise<ManagedRuleSubscription[]> {
    const result = await this.owner.request('rule-sub.list', {}, { canDispatch: current, canContinue: current });
    return this.requireArray(result.data['subs'], 'rule-sub.list')
      .map((value: unknown): ManagedRuleSubscription => this.decodeRuleSubscription(value));
  }

  async saveRuleSubscription(draft: RuleSubscriptionDraft, admit?: (id: number) => Promise<void>): Promise<ManagedRuleSubscription> {
    const params = this.ruleSubscriptionParams(draft);
    const prepare = admit === undefined ? undefined : (): Promise<void> => admit(params['id'] as number);
    const result = await this.requestMutation('rule-sub.put', params, prepare);
    return this.decodeRuleSubscription(result.data['sub']);
  }

  /** Capture the original provider and rule lineage before opening Host HTTP. */
  async captureSourceSubscription(sub: ManagedRuleSubscription, current: () => boolean): Promise<JsonObject> {
    if (sub.type !== 0 || this.owner.supportsCoreCapability('rules.mutation.subscription.v1') !== true) {
      throw new Error('当前版本不支持书源订阅差异预览');
    }
    const result = await this.owner.request('rules.mutation.query', {}, { canDispatch: current, canContinue: current });
    const head = result.data['head'];
    if (head !== null) {
      const headData = this.requireObject(head, '规则流水');
      if (this.requireString(headData, 'operationId').length === 0 || this.requireCount(headData, 'sequence') === 0 ||
        !/^[a-f0-9]{64}$/.test(this.requireString(headData, 'payloadFingerprint'))) {
        throw new Error('规则流水不完整');
      }
    }
    return { subscription: this.ruleSubscriptionParams(sub), rulesHead: head };
  }

  async previewSourceSubscription(id: number, document: string, expected: JsonObject,
    current: () => boolean): Promise<RuleSourceSubscriptionPreview> {
    this.assertSafeInteger(id, 'subscription id');
    const response = await this.owner.request('rule-sub.update.preview.v1', { subscriptionId: id, remoteJson: document, expected },
      { canDispatch: current, canContinue: current, shouldCancel: (): boolean => !current() });
    const data = response.data;
    const planId = this.requireString(data, 'planId');
    const remoteDigest = this.requireString(data, 'remoteDigest');
    const expiresAt = this.requireCount(data, 'expiresAt');
    if (this.requireInteger(data, 'subscriptionId') !== id || !planId.startsWith(`${id}:`) ||
      !/^[a-f0-9]{64}$/.test(remoteDigest) || expiresAt <= Date.now()) {
      throw new Error('订阅预览标识无效');
    }
    const found = new Set<string>();
    const changes = this.requireArray(data['changes'], '订阅差异').map((raw: unknown): RuleSourceChange => {
      const item = this.requireObject(raw, '订阅差异项');
      const sourceId = this.requireString(item, 'sourceId');
      const kind = this.requireString(item, 'kind');
      if (!sourceId.length || found.has(sourceId) ||
        !['added', 'update', 'conflict', 'removedRemote', 'unchanged', 'localOnly'].includes(kind)) {
        throw new Error('订阅差异数据不完整');
      }
      found.add(sourceId);
      return { sourceId, name: this.requireString(item, 'name'), kind: kind as RuleSourceChangeKind };
    });
    return { subscriptionId: id, planId, remoteDigest, expiresAt, changes };
  }

  async applySourceSubscription(preview: RuleSourceSubscriptionPreview, sourceIds: string[],
    current: () => boolean): Promise<string[]> {
    const ids = new Set(sourceIds);
    if (ids.size !== sourceIds.length || !sourceIds.every((id: string): boolean =>
      preview.changes.some((change: RuleSourceChange): boolean => change.sourceId === id &&
        (change.kind === 'added' || change.kind === 'update')))) {
      throw new Error('订阅更新包含预览之外的条目');
    }
    return RulesMutationOwner.forRuntime(this.owner).run('应用书源订阅差异', current, async (request, confirmed) => {
      const params: JsonObject = { planId: preview.planId, sourceIds };
      const data = (await request('rule-sub.update.apply.v1', params)).data;
      const applied = this.readSourceSubscriptionApply(params, data);
      if (data['subscriptionId'] !== preview.subscriptionId || data['remoteDigest'] !== preview.remoteDigest) {
        throw new Error('订阅更新结果与预览不一致');
      }
      confirmed();
      return applied;
    }, this.writeEvidence);
  }

  private readSourceSubscriptionApply(params: JsonObject, data: JsonObject): string[] {
    const expected = this.requireArray(params['sourceIds'], '订阅应用请求');
    const planId = this.requireString(params, 'planId');
    const applied = this.requireArray(data['appliedSourceIds'], '订阅应用结果');
    const skipped = this.requireArray(data['skippedSourceIds'], '订阅跳过结果');
    if (!planId.startsWith(`${this.requireInteger(data, 'subscriptionId')}:`) ||
      !/^[a-f0-9]{64}$/.test(this.requireString(data, 'remoteDigest')) || this.requireCount(data, 'updatedAt') === 0 ||
      applied.length !== expected.length || new Set(applied).size !== applied.length ||
      !applied.every((id: unknown): boolean => typeof id === 'string' && expected.includes(id)) ||
      new Set(skipped).size !== skipped.length ||
      !skipped.every((id: unknown): boolean => typeof id === 'string' && !applied.includes(id))) {
      throw new Error('订阅更新结果不完整');
    }
    return applied as string[];
  }

  private ruleSubscriptionParams(draft: RuleSubscriptionDraft): JsonObject {
    const name = draft.name.trim();
    const subscriptionUrl = draft.url.trim();
    const update = draft.update ?? 0;
    if (name.length === 0) {
      throw new Error('规则订阅名称不能为空');
    }
    const lowerUrl = subscriptionUrl.toLowerCase();
    if (!lowerUrl.startsWith('https://') && !lowerUrl.startsWith('http://')) {
      throw new Error('规则订阅 URL 仅支持 HTTP/HTTPS');
    }
    this.requireRuleSubscriptionType(draft.type);
    this.assertSafeInteger(draft.customOrder, 'rule subscription customOrder');
    this.assertSafeInteger(update, 'rule subscription update');
    if (update < 0) {
      throw new Error('rule subscription update must not be negative');
    }
    return {
      id: draft.id ?? Date.now(),
      name,
      url: subscriptionUrl,
      type: draft.type,
      customOrder: draft.customOrder,
      autoUpdate: draft.autoUpdate,
      update,
    };
  }

  /**
   * Adapt a public Legado ReplaceRule object/array into Core's existing
   * portable bundle envelope. Host/UI do not decode rule fields: Rust Core
   * remains responsible for strict schema validation and atomic merge.
   */
  async importReplaceRuleDocument(json: string): Promise<string> {
    return this.importBundle(this.replaceRuleDocumentBundle(json), false);
  }
  private replaceRuleDocumentBundle(json: string): string {
    const document = json.trim();
    if (document.length === 0) {
      throw new Error('替换规则订阅返回空文档');
    }
    let rulesJson: string;
    if (document.startsWith('[')) {
      rulesJson = document;
    } else if (document.startsWith('{')) {
      rulesJson = `[${document}]`;
    } else {
      throw new Error('替换规则订阅必须返回 JSON 对象或数组');
    }
    const bundle = `{"schemaVersion":1,"replaceRules":${rulesJson},` +
      `"dictRules":[],"txtTocRules":[],"ruleSubscriptions":[]}`;
    return bundle;
  }

  async deleteRuleSubscription(id: number): Promise<void> {
    this.assertSafeInteger(id, 'rule subscription id');
    await this.requestMutation('rule-sub.delete', { id });
  }

  async exportBundle(current?: () => boolean): Promise<RuleBundleExport> {
    const result = await this.owner.request('rule-bundle.export', {}, { canDispatch: current, canContinue: current });
    const json = result.data['json'];
    const counts = this.requireObject(result.data['counts'], 'rule-bundle.export counts');
    if (typeof json !== 'string' || result.data['schemaVersion'] !== 1) {
      throw new Error('rule-bundle.export returned invalid data');
    }
    return {
      json,
      summary: `${this.requireCount(counts, 'replaceRules')} 替换 / ` +
        `${this.requireCount(counts, 'dictRules')} 字典 / ` +
        `${this.requireCount(counts, 'txtTocRules')} TXT / ` +
        `${this.requireCount(counts, 'ruleSubscriptions')} 订阅`,
    };
  }

  async importBundle(json: string, replaceExisting: boolean): Promise<string> {
    const result = await this.requestMutation('rule-bundle.import', { json, replaceExisting });
    const counts = this.requireObject(result.data['counts'], 'rule-bundle.import counts');
    if (result.data['schemaVersion'] !== 1 || result.data['replaceExisting'] !== replaceExisting) {
      throw new Error('rule-bundle.import returned mismatched data');
    }
    const status = `已导入 ${this.requireCount(counts, 'replaceRules') + this.requireCount(counts, 'dictRules') +
      this.requireCount(counts, 'txtTocRules') + this.requireCount(counts, 'ruleSubscriptions')} 条 Core 规则实体`;
    return status;
  }

  async refreshSubscription(subscription: ManagedRuleSubscription, document: string,
    sourcePlan: { items: { index: number; sourceId: string; bookSource: JsonObject }[];
      failures: { index: number; message: string }[] } | undefined,
    current: () => boolean, onReplaceCount?: (count: number) => void, prepare?: () => Promise<void>): Promise<string> {
    const steps: RuleSubscriptionStep[] = [];
    const localFailures: { index: number; message: string }[] = [];
    if (subscription.type === 0) {
      if (sourcePlan === undefined) throw new Error('书源订阅缺少原准入计划');
      for (const item of sourcePlan.items) steps.push({ method:'source.import',
        params:{sourceId:item.sourceId,bookSource:item.bookSource}, sourceIndex:item.index });
      localFailures.push(...sourcePlan.failures);
      if (steps.length === 0) throw new Error(`书源订阅没有可导入项；${localFailures.length} 个未完成`);
    } else if (subscription.type === 1) steps.push({ method:'rss-source.import',params:{json:document,replaceExisting:false} });
    else if (subscription.type === 2) steps.push({ method:'rule-bundle.import',params:{json:this.replaceRuleDocumentBundle(document),replaceExisting:false} });
    else throw new Error('未登记的订阅类型');
    steps.push({ method:'rule-sub.put',params:this.ruleSubscriptionParams({...subscription,update:Date.now()}) });
    const state = await RulesMutationOwner.forRuntime(this.owner).runSubscription(subscription.type,steps,localFailures,current,
      (method:string,params:JsonObject,data:JsonObject):void=>{
        this.qualifyMutation(method,params,data);
        if (method === 'rule-bundle.import') {
          const counts = this.requireObject(data['counts'], '规则导入回执');
          onReplaceCount?.(this.requireCount(counts, 'replaceRules'));
        }
      },this.writeEvidence,undefined,undefined,prepare);
    const journey = state.subscription;
    if (journey?.metadataConfirmed !== true) throw new Error(state.message || '导入已核定但订阅更新时间未保存');
    return `订阅更新已确认；${Math.max(0,journey.confirmedParts-1)} 个导入步骤已确认` +
      (journey.failedParts > 0 ? `；${journey.failedParts} 个未完成` : '') + '；订阅更新时间已保存';
  }

  private async requestMutation(method: string, params: JsonObject, prepare?: () => Promise<void>): Promise<ReaderCoreResultEvent> {
    const admission = this.mutationAdmission;
    return RulesMutationOwner.forRuntime(this.owner).run('规则写入',
      (): boolean => ReaderRuntimeOwner.isCurrent(this.owner) && (admission?.() ?? true),
      async (request, confirmed) => {
        if (prepare !== undefined) await prepare();
        const result = await request(method, params);
        this.qualifyMutation(method, params, result.data);
        confirmed(); return result;
      }, this.writeEvidence);
  }

  /** Qualification is over this original returned ACK, never a later list. */
  private qualifyMutation(method: string, params: JsonObject, data: JsonObject): void {
    if (method === 'rule-sub.update.apply.v1') {
      this.readSourceSubscriptionApply(params, data);
      return;
    }
    if (method === 'source.import') {
      if (data['imported'] !== true || data['sourceId'] !== params['sourceId'] ||
        typeof data['name'] !== 'string' || (data['name'] as string).trim().length === 0) throw new Error('书源导入结果无效');
      return;
    }
    if (method === 'rss-source.import') {
      if (data['schemaVersion'] !== 1 || data['replaceExisting'] !== params['replaceExisting']) throw new Error('RSS 导入结果无效');
      this.requireCount(data,'imported'); return;
    }
    if (method === 'reader.chinese-conversion.put') {
      const config=this.requireObject(data['config'],'转换结果');
      if (config['mode'] !== params['mode'] || config['configId'] !== 1) throw new Error('转换结果无效'); return;
    }
    if (method === 'rule-bundle.import') {
      if (data['schemaVersion'] !== 1 || data['replaceExisting'] !== params['replaceExisting'])
        throw new Error('rule-bundle.import returned mismatched data');
      const counts = this.requireObject(data['counts'], 'rule import counts');
      for (const key of ['replaceRules', 'dictRules', 'txtTocRules', 'ruleSubscriptions']) this.requireCount(counts, key);
      return;
    }
    let expected: JsonObject = params;
    let returned: JsonObject;
    if (method === 'replace.persist') {
      if (data['operation'] !== params['operation']) throw new Error('replace operation ACK mismatch');
      expected = this.requireObject(params['params'], 'replace params');
      const body = this.requireObject(data['data'], 'replace ACK data');
      if (params['operation'] === 'delete') {
        if (body['id'] !== expected['id'] || typeof body['deleted'] !== 'boolean') throw new Error('replace deletion ACK mismatch');
        return;
      }
      returned = this.requireObject(body['rule'], 'replace ACK rule');
      this.decodeReplaceRule(returned);
    } else if (method.endsWith('.delete')) {
      const key = method === 'dict-rule.delete' ? 'name' : 'id';
      if (data[key] !== params[key] || typeof data['deleted'] !== 'boolean') throw new Error('rule deletion ACK mismatch');
      return;
    } else if (method === 'rule-sub.put') {
      returned = this.requireObject(data['sub'], 'subscription ACK'); this.decodeRuleSubscription(returned);
    } else {
      returned = this.requireObject(data['rule'], 'rule ACK');
      if (method === 'dict-rule.put') this.decodeDictRule(returned); else this.decodeTxtTocRule(returned);
    }
    for (const key of Object.keys(expected)) if (returned[key] !== expected[key])
      throw new Error(`rule field ACK mismatch: ${key}`);
  }

  private decodeReplaceRule(value: unknown): ManagedReplaceRule {
    const row = this.requireObject(value, 'replace rule');
    const group = this.optionalString(row, 'group');
    const scope = this.optionalString(row, 'scope');
    const excludeScope = this.optionalString(row, 'excludeScope');
    const scopeTitle = typeof row['scopeTitle'] === 'boolean' ? row['scopeTitle'] as boolean : false;
    const scopeSource = typeof row['scopeSource'] === 'boolean' ? row['scopeSource'] as boolean : false;
    const scopeContent = typeof row['scopeContent'] === 'boolean' ? row['scopeContent'] as boolean : true;
    const timeoutMillisecond = typeof row['timeoutMillisecond'] === 'number' && Number.isSafeInteger(row['timeoutMillisecond']) ?
      row['timeoutMillisecond'] as number : 3000;
    const decoded: ManagedReplaceRule = {
      id: this.requireInteger(row, 'id'),
      name: this.requireString(row, 'name'),
      pattern: this.requireString(row, 'pattern'),
      replacement: this.requireString(row, 'replacement'),
      scopeTitle,
      scopeSource,
      scopeContent,
      isEnabled: this.requireBoolean(row, 'isEnabled'),
      isRegex: this.requireBoolean(row, 'isRegex'),
      timeoutMillisecond,
      order: this.requireInteger(row, 'order'),
    };
    if (group !== undefined) decoded.group = group;
    if (scope !== undefined) decoded.scope = scope;
    if (excludeScope !== undefined) decoded.excludeScope = excludeScope;
    return decoded;
  }

  private decodeTxtTocRule(value: unknown): ManagedTxtTocRule {
    const row = this.requireObject(value, 'TXT TOC rule');
    const example = row['example'];
    if (example !== undefined && example !== null && typeof example !== 'string') {
      throw new Error('TXT TOC rule returned invalid example');
    }
    return {
      id: this.requireInteger(row, 'id'),
      name: this.requireString(row, 'name'),
      rule: this.requireString(row, 'rule'),
      example: typeof example === 'string' ? example : '',
      enable: this.requireBoolean(row, 'enable'),
      serialNumber: this.requireInteger(row, 'serialNumber'),
    };
  }

  private decodeDictRule(value: unknown): ManagedDictRule {
    const row = this.requireObject(value, 'dict rule');
    return {
      name: this.requireString(row, 'name'),
      urlRule: this.requireString(row, 'urlRule'),
      showRule: this.requireString(row, 'showRule'),
      enabled: this.requireBoolean(row, 'enabled'),
      sortNumber: this.requireInteger(row, 'sortNumber'),
    };
  }

  private decodeRuleSubscription(value: unknown): ManagedRuleSubscription {
    const row = this.requireObject(value, 'rule subscription');
    const type = this.requireRuleSubscriptionType(this.requireInteger(row, 'type'));
    return {
      id: this.requireInteger(row, 'id'),
      name: this.requireString(row, 'name'),
      url: this.requireString(row, 'url'),
      type,
      autoUpdate: this.requireBoolean(row, 'autoUpdate'),
      customOrder: this.requireInteger(row, 'customOrder'),
      update: this.requireInteger(row, 'update'),
    };
  }

  private requireArray(value: unknown, context: string): unknown[] {
    if (!Array.isArray(value)) throw new Error(`${context} returned invalid data`);
    return value;
  }

  private requireObject(value: unknown, context: string): JsonObject {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`${context} is not an object`);
    }
    return value as JsonObject;
  }

  private requireString(row: JsonObject, key: string): string {
    const value = row[key];
    if (typeof value !== 'string') throw new Error(`invalid ${key}`);
    return value;
  }

  private optionalString(row: JsonObject, key: string): string | undefined {
    const value = row[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string') throw new Error(`invalid ${key}`);
    return value;
  }

  private requireBoolean(row: JsonObject, key: string): boolean {
    const value = row[key];
    if (typeof value !== 'boolean') throw new Error(`invalid ${key}`);
    return value;
  }

  private requireInteger(row: JsonObject, key: string): number {
    const value = row[key];
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new Error(`invalid ${key}`);
    return value;
  }

  private requireCount(row: JsonObject, key: string): number {
    const value = this.requireInteger(row, key);
    if (value < 0) throw new Error(`invalid ${key}`);
    return value;
  }

  private assertSafeInteger(value: number, label: string): void {
    if (!Number.isSafeInteger(value)) throw new Error(`${label} must be a safe integer`);
  }

  private requireRuleSubscriptionType(value: number): RuleSubscriptionType {
    if (value !== 0 && value !== 1 && value !== 2) {
      throw new Error('规则订阅类型仅支持书源、RSS 源或替换规则');
    }
    return value as RuleSubscriptionType;
  }
}
