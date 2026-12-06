import type { JsonObject } from '@reader/core-harmony';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import { RulesManagementGateway, RulesMutationOwner, RulesMutationError, type RulesMutationSnapshot } from '../../settings/application/RulesManagementGateway';
import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { ReaderControlReplaceGatewayError, ReaderReplacePreview, ReaderReplaceQuickGatewayError } from './ReaderReplaceContracts';
import { copyReaderReplaceRule, orderedReaderControlReplaceRules, type ReaderReplaceRule,
  type ReaderControlReplaceDraft } from './ReaderReplaceQuickState';
import { readerControlReplaceAssertNativeOnlyReplacements, readerControlReplaceAssertSchemaV1OnlyReplacements,
  readerControlReplaceIsNativeDocument, readerControlReplaceNativeImportRequest } from './ReaderControlReplaceImport';

export { ReaderControlReplaceGatewayError } from './ReaderReplaceContracts';

export interface ReaderControlReplaceSaveResult { rule: ReaderReplaceRule; changed: boolean; }
interface ReplaceOnlyBundle {
  schemaVersion: number;
  replaceRules: ReaderReplaceRule[];
  dictRules: string[];
  txtTocRules: string[];
  ruleSubscriptions: string[];
}

function changed(params: JsonObject, key: string, value: string | number | boolean,
  previous: string | number | boolean | undefined, creating: boolean): void {
  if (creating || value !== previous) params[key] = value;
}

/** Partial updates cannot overwrite unseen/unmodified Core fields. */
export function readerControlReplaceDraftParams(draft: ReaderControlReplaceDraft): JsonObject {
  const original = draft.original;
  const creating = original === undefined;
  const params: JsonObject = {};
  if (original !== undefined) params['id'] = original.id;
  changed(params, 'name', draft.name, original?.name, creating);
  changed(params, 'pattern', draft.pattern, original?.pattern, creating);
  changed(params, 'replacement', draft.replacement, original?.replacement, creating);
  changed(params, 'group', draft.group, original?.group ?? '', creating);
  changed(params, 'scope', draft.scope, original?.scope ?? '', creating);
  changed(params, 'excludeScope', draft.excludeScope, original?.excludeScope ?? '', creating);
  changed(params, 'scopeTitle', draft.scopeTitle, original?.scopeTitle, creating);
  changed(params, 'scopeSource', draft.scopeSource, original?.scopeSource ?? false, creating);
  changed(params, 'scopeContent', draft.scopeContent, original?.scopeContent, creating);
  changed(params, 'isEnabled', draft.isEnabled, original?.isEnabled, creating);
  changed(params, 'isRegex', draft.isRegex, original?.isRegex, creating);
  changed(params, 'timeoutMillisecond', draft.timeoutMillisecond, original?.timeoutMillisecond, creating);
  changed(params, 'order', draft.order, original?.order, creating);
  return params;
}

/** The reader's replacement panel has one typed Core adapter and shares the durable rules receipt owner. */
export class ReaderControlReplaceGateway {
  private readonly fullRuntime: ReadingGatewayRuntime;

  constructor(runtime: ReadingGatewayRuntime) { this.fullRuntime = runtime; }

  /** The original rule domain gateway qualifies all nine receipt families;
   * Full/Quick never maintain a second journal or infer ACK from current rows. */
  async recoverMutation(isCurrent: () => boolean, retryOriginal: boolean = false): Promise<RulesMutationSnapshot> {
    return new RulesManagementGateway(this.fullRuntime as ReaderRuntimeOwner).recoverMutation(isCurrent, retryOriginal);
  }

  async save(draft: ReaderControlReplaceDraft,
    isCurrent: () => boolean = (): boolean => true): Promise<ReaderControlReplaceSaveResult> {
    this.assertCurrent(isCurrent);
    if (!Number.isSafeInteger(draft.order) || draft.order < -2147483648 || draft.order > 2147483647 ||
      !Number.isSafeInteger(draft.timeoutMillisecond) || draft.timeoutMillisecond <= 0) {
      throw new ReaderControlReplaceGatewayError('排序或超时数值无效');
    }
    const params = readerControlReplaceDraftParams(draft);
    if (draft.original !== undefined && Object.keys(params).length === 1) {
      return { rule: copyReaderReplaceRule(draft.original), changed: false };
    }
    await this.validate(draft, isCurrent, '保存失败：表达式或生效范围格式有误');
    const operation = draft.original === undefined ? 'create' : 'update';
    return { rule: await this.persistRule(operation, params, '保存替换规则', isCurrent), changed: true };
  }

  async toggle(rule: ReaderReplaceRule, enabled: boolean,
    isCurrent: () => boolean = (): boolean => true): Promise<ReaderControlReplaceSaveResult> {
    this.assertCurrent(isCurrent);
    if (rule.isEnabled === enabled) return { rule: copyReaderReplaceRule(rule), changed: false };
    if (!Number.isSafeInteger(rule.id)) throw new ReaderControlReplaceGatewayError('ruleId must be a safe integer');
    return { rule: await this.persistRule('update', { id: rule.id, isEnabled: enabled }, '切换替换规则', isCurrent), changed: true };
  }

  async deleteRule(id: number, isCurrent: () => boolean = (): boolean => true): Promise<number> {
    this.assertCurrent(isCurrent);
    if (!Number.isSafeInteger(id)) throw new ReaderControlReplaceGatewayError('规则身份无效');
    return this.mutate('删除替换规则', 'replace.persist', { operation: 'delete', params: { id } }, isCurrent, (data): number => {
      const result = this.checkedObject(data['data']);
      if (data['operation'] !== 'delete' || result['id'] !== id || result['deleted'] !== true)
        throw new Error('未能确认删除指定规则');
      return id;
    });
  }

  private persistRule(operation: 'create' | 'update', params: JsonObject, label: string,
    isCurrent: () => boolean): Promise<ReaderReplaceRule> {
    return this.mutate(label, 'replace.persist', { operation, params }, isCurrent, (data): ReaderReplaceRule => {
      if (data['operation'] !== operation) throw new Error('保存结果与请求不符');
      const rawRule = this.checkedObject(this.checkedObject(data['data'])['rule']);
      const rule = this.decodeRule(rawRule, 'replace.persist');
      for (const key of Object.keys(params)) {
        if (rawRule[key] !== params[key]) throw new Error(`保存内容与请求不符：${key}`);
      }
      return rule;
    });
  }

  private async validate(rule: ReaderControlReplaceDraft | ReaderReplaceRule, isCurrent: () => boolean,
    failure: string): Promise<void> {
    const scope: string[] = [];
    if (rule.scopeTitle) scope.push('title');
    if (rule.scopeSource === true) scope.push('source');
    if (rule.scopeContent) scope.push('chapter');
    this.assertCurrent(isCurrent);
    const result = await this.fullRuntime.request('replace.validate', { pattern: rule.pattern, isRegex: rule.isRegex, scope },
      { shouldCancel: (): boolean => !isCurrent() });
    this.assertCurrent(isCurrent);
    if (result.data['valid'] !== true) throw new ReaderControlReplaceGatewayError(failure);
  }

  private async mutate<Result>(label: string, method: string, params: JsonObject, isCurrent: () => boolean,
    read: (data: JsonObject) => Result): Promise<Result> {
    try {
      return await RulesMutationOwner.forRuntime(this.fullRuntime).run(label, isCurrent, async (request, confirmed) => {
        const receipt = await request(method, params);
        const result = read(receipt.data);
        confirmed();
        return result;
      });
    } catch (error) { throw this.uncertain(error); }
  }

  /** Export the Core-returned replace collection only; no arbitrary external file writes. */
  async exportJson(isCurrent: () => boolean = (): boolean => true): Promise<string> {
    this.assertCurrent(isCurrent);
    const result = await this.fullRuntime.request('rule-bundle.export', {},
      { shouldCancel: (): boolean => !isCurrent() });
    this.assertCurrent(isCurrent);
    if (result.data['schemaVersion'] !== 1 || typeof result.data['json'] !== 'string') {
      throw new ReaderControlReplaceGatewayError('规则导出结果无效');
    }
    const bundle = this.checkedObject(JSON.parse(result.data['json'] as string));
    if (bundle['schemaVersion'] !== 1) throw new ReaderControlReplaceGatewayError('规则文档版本无效');
    return this.replaceOnlyJson(this.decodeBundleRules(bundle));
  }

  /** Merge only replacement rules. Replacing all rule families is never allowed here. */
  async importJson(json: string, isCurrent: () => boolean = (): boolean => true): Promise<number> {
    this.assertCurrent(isCurrent);
    const value: unknown = JSON.parse(json);
    const native = readerControlReplaceIsNativeDocument(value);
    let expectedCount: number | undefined;
    let params: JsonObject;
    if (native) {
      let nativeCount: number;
      try { nativeCount = readerControlReplaceAssertNativeOnlyReplacements(value); }
      catch (error) { throw new ReaderControlReplaceGatewayError(errorMessageOf(error)); }
      if (nativeCount === 0) return 0;
      expectedCount = nativeCount;
      // Core accepts native arrays, single rows and legacy field aliases.
      params = readerControlReplaceNativeImportRequest(json);
    } else {
      const bundle = this.checkedObject(value);
      try { readerControlReplaceAssertSchemaV1OnlyReplacements(bundle); }
      catch (error) { throw new ReaderControlReplaceGatewayError(errorMessageOf(error)); }
      const rules = orderedReaderControlReplaceRules(this.decodeBundleRules(bundle));
      expectedCount = rules.length;
      if (expectedCount === 0) return 0;
      for (const rule of rules) {
        if (rule.order < -2147483648 || rule.order > 2147483647 || rule.timeoutMillisecond <= 0)
          throw new ReaderControlReplaceGatewayError(`规则数值无效：${rule.name}`);
        await this.validate(rule, isCurrent, `规则校验失败：${rule.name}`);
      }
      params = { json: this.replaceOnlyJson(rules), replaceExisting: false };
    }
    return this.mutate('导入替换规则', 'rule-bundle.import', params, isCurrent, (data): number => {
      const counts = this.checkedObject(data['counts']);
      const count = counts['replaceRules'];
      if (data['schemaVersion'] !== 1 || data['replaceExisting'] !== false || counts['dictRules'] !== 0 ||
        counts['txtTocRules'] !== 0 || counts['ruleSubscriptions'] !== 0 || typeof count !== 'number' || count < 0 ||
        (expectedCount !== undefined && count !== expectedCount)) {
        throw new Error(native ? '未能确认原生 Legado 文档仅导入替换规则' : '导入结果与预期数量不符');
      }
      return count;
    });
  }

  private decodeBundleRules(bundle: JsonObject): ReaderReplaceRule[] {
    const rows = bundle['replaceRules'];
    if (!Array.isArray(rows)) throw new ReaderControlReplaceGatewayError('规则文档缺少 replaceRules');
    const rules: ReaderReplaceRule[] = [];
    for (const row of rows) rules.push(this.decodeRule(row, 'rule-bundle'));
    return rules;
  }

  private replaceOnlyJson(rules: ReaderReplaceRule[]): string {
    const bundle: ReplaceOnlyBundle = { schemaVersion: 1, replaceRules: rules,
      dictRules: [], txtTocRules: [], ruleSubscriptions: [] };
    return JSON.stringify(bundle, null, 2);
  }

  private checkedObject(value: unknown): JsonObject {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new ReaderControlReplaceGatewayError('规则返回结果无效');
    }
    return value as JsonObject;
  }

  private assertCurrent(isCurrent: () => boolean): void {
    if (!isCurrent()) throw new ReaderControlReplaceGatewayError('规则请求已过期');
  }

  private uncertain(error: unknown): ReaderControlReplaceGatewayError {
    return new ReaderControlReplaceGatewayError(
      errorMessageOf(error), (error instanceof RulesMutationError || error instanceof ReaderReplaceQuickGatewayError) && error.writeUncertain);
  }

  async loadRules(isCurrent: () => boolean = (): boolean => true): Promise<ReaderReplaceRule[]> {
    this.assertCurrent(isCurrent);
    const result = await this.fullRuntime.request('replace-rule.list', {},
      { shouldCancel: (): boolean => !isCurrent() });
    this.assertCurrent(isCurrent);
    const rawRules = result.data['rules'];
    if (!Array.isArray(rawRules)) {
      throw new ReaderReplaceQuickGatewayError('invalidResponse', 'replace-rule.list returned invalid rules');
    }
    const rules: ReaderReplaceRule[] = [];
    for (const rawRule of rawRules) rules.push(this.decodeRule(rawRule, 'replace-rule.list'));
    return orderedReaderControlReplaceRules(rules);
  }

  async preview(
    sourceId: string,
    bookId: string,
    chapterIndex: number,
    maxScalars: number = 160,
  ): Promise<ReaderReplacePreview> {
    if (sourceId.trim().length === 0 || bookId.trim().length === 0) {
      throw new ReaderReplaceQuickGatewayError('invalidInput', 'preview identity must not be blank');
    }
    this.assertSafeInteger(chapterIndex, 'chapterIndex');
    this.assertSafeInteger(maxScalars, 'maxScalars');
    if (chapterIndex < 0 || maxScalars < 1 || maxScalars > 2048) {
      throw new ReaderReplaceQuickGatewayError('invalidInput', 'preview bounds are invalid');
    }
    try {
      const result = await this.fullRuntime.request('replace.preview', {
        sourceId,
        bookId,
        chapterIndex,
        maxScalars,
      });
      const data = result.data;
      const returnedSourceId = this.requireString(data, 'sourceId', 'replace.preview');
      const returnedBookId = this.requireString(data, 'bookId', 'replace.preview');
      const returnedChapterIndex = this.requireSafeInteger(data, 'chapterIndex', 'replace.preview');
      if (returnedSourceId !== sourceId || returnedBookId !== bookId || returnedChapterIndex !== chapterIndex) {
        throw new ReaderReplaceQuickGatewayError('identityMismatch', 'replace.preview returned another chapter');
      }
      const storedRuleCount = this.requireSafeInteger(data, 'storedRuleCount', 'replace.preview');
      const enabledRuleCount = this.requireSafeInteger(data, 'enabledRuleCount', 'replace.preview');
      if (storedRuleCount < 0 || enabledRuleCount < 0 || enabledRuleCount > storedRuleCount) {
        throw new ReaderReplaceQuickGatewayError('invalidResponse', 'replace.preview returned invalid rule counts');
      }
      return new ReaderReplacePreview(
        returnedSourceId,
        returnedBookId,
        returnedChapterIndex,
        this.requireString(data, 'chapterTitle', 'replace.preview'),
        this.requireString(data, 'before', 'replace.preview'),
        this.requireString(data, 'after', 'replace.preview'),
        this.requireBoolean(data, 'changed', 'replace.preview'),
        this.requireBoolean(data, 'truncated', 'replace.preview'),
        storedRuleCount,
        enabledRuleCount,
      );
    } catch (error) {
      if (error instanceof ReaderReplaceQuickGatewayError) {
        throw error;
      }
      const message = errorMessageOf(error);
      throw new ReaderReplaceQuickGatewayError('commandFailed', `replace.preview failed: ${message}`);
    }
  }

  private decodeRule(value: unknown, context: string): ReaderReplaceRule {
    const raw = this.requireObject(value, `${context} rule`);
    const rule: ReaderReplaceRule = {
      id: this.requireSafeInteger(raw, 'id', context),
      name: this.requireString(raw, 'name', context),
      pattern: this.requireString(raw, 'pattern', context),
      replacement: this.requireString(raw, 'replacement', context),
      scopeTitle: this.requireBoolean(raw, 'scopeTitle', context),
      scopeContent: this.requireBoolean(raw, 'scopeContent', context),
      isEnabled: this.requireBoolean(raw, 'isEnabled', context),
      isRegex: this.requireBoolean(raw, 'isRegex', context),
      timeoutMillisecond: this.requireSafeInteger(raw, 'timeoutMillisecond', context),
      order: this.requireSafeInteger(raw, 'order', context),
    };
    const group = this.optionalString(raw, 'group', context);
    const scope = this.optionalString(raw, 'scope', context);
    const excludeScope = this.optionalString(raw, 'excludeScope', context);
    if (raw['scopeSource'] !== undefined) {
      rule.scopeSource = this.requireBoolean(raw, 'scopeSource', context);
    }
    if (group !== undefined) {
      rule.group = group;
    }
    if (scope !== undefined) {
      rule.scope = scope;
    }
    if (excludeScope !== undefined) {
      rule.excludeScope = excludeScope;
    }
    return rule;
  }

  private requireObject(value: unknown, context: string): JsonObject {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new ReaderReplaceQuickGatewayError('invalidResponse', `${context} is not an object`);
    }
    return value as JsonObject;
  }

  private requireString(value: JsonObject, key: string, context: string): string {
    const candidate = value[key];
    if (typeof candidate !== 'string') {
      throw new ReaderReplaceQuickGatewayError('invalidResponse', `${context} returned invalid ${key}`);
    }
    return candidate;
  }

  private optionalString(value: JsonObject, key: string, context: string): string | undefined {
    const candidate = value[key];
    if (candidate === undefined || candidate === null) {
      return undefined;
    }
    if (typeof candidate !== 'string') {
      throw new ReaderReplaceQuickGatewayError('invalidResponse', `${context} returned invalid ${key}`);
    }
    return candidate;
  }

  private requireBoolean(value: JsonObject, key: string, context: string): boolean {
    const candidate = value[key];
    if (typeof candidate !== 'boolean') {
      throw new ReaderReplaceQuickGatewayError('invalidResponse', `${context} returned invalid ${key}`);
    }
    return candidate;
  }

  private requireSafeInteger(value: JsonObject, key: string, context: string): number {
    const candidate = value[key];
    if (typeof candidate !== 'number' || !Number.isSafeInteger(candidate)) {
      throw new ReaderReplaceQuickGatewayError('invalidResponse', `${context} returned invalid ${key}`);
    }
    return candidate;
  }

  private assertSafeInteger(value: number, key: string): void {
    if (!Number.isSafeInteger(value)) {
      throw new ReaderReplaceQuickGatewayError('invalidInput', `${key} must be a safe integer`);
    }
  }
}
