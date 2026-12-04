import type { JsonObject } from '@reader/core-harmony';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import { RulesMutationOwner, RulesMutationError, type RulesMutationSnapshot } from '../../../app/services/RulesMutationOwner';
import { RulesManagementGateway } from '../../../app/services/RulesManagementService';
import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { ReaderControlReplaceGatewayError, ReaderReplacePreview, ReaderReplaceQuickGatewayError } from './ReaderReplaceContracts';
import { copyReaderReplaceRule, orderedReaderControlReplaceRules, type ReaderReplaceRule,
  type ReaderControlReplaceDraft } from './ReaderReplaceQuickState';
import { readerControlReplaceAssertSchemaV1OnlyReplacements, readerControlReplaceIsNativeDocument,
  readerControlReplaceNativeImportRequest } from './ReaderControlReplaceImport';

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
    const scope: string[] = [];
    if (draft.scopeTitle) scope.push('title');
    if (draft.scopeSource) scope.push('source');
    if (draft.scopeContent) scope.push('chapter');
    const validation = await this.fullRuntime.request('replace.validate',
      { pattern: draft.pattern, isRegex: draft.isRegex, scope },
      { shouldCancel: (): boolean => !isCurrent() });
    this.assertCurrent(isCurrent);
    if (validation.data['valid'] !== true) {
      throw new ReaderControlReplaceGatewayError('保存失败：表达式或生效范围格式有误');
    }
    const operation = draft.original === undefined ? 'create' : 'update';
    try {
      // After dispatch, UI closure must not cancel a real write or discard its
      // result. The Host separately guards presentation and invalidates the
      // original book's processed content after every confirmed mutation.
      return await RulesMutationOwner.forRuntime(this.fullRuntime).run('保存替换规则', isCurrent, async (request, confirmed) => {
      const result = await request('replace.persist', { operation, params });
      if (result.data['operation'] !== operation) throw new Error('保存结果与请求不符');
      const data = this.checkedObject(result.data['data']);
      const rawRule = this.checkedObject(data['rule']);
      const rule = this.decodeRule(rawRule, 'replace.persist');
      for (const key of Object.keys(params)) {
        if (rawRule[key] !== params[key]) throw new Error(`保存内容与请求不符：${key}`);
      }
      confirmed(); return { rule, changed: true };
      });
    } catch (error) {
      throw this.uncertain(error);
    }
  }

  async toggle(rule: ReaderReplaceRule, enabled: boolean,
    isCurrent: () => boolean = (): boolean => true): Promise<ReaderControlReplaceSaveResult> {
    this.assertCurrent(isCurrent);
    if (rule.isEnabled === enabled) return { rule: copyReaderReplaceRule(rule), changed: false };
    try {
      return { rule: await this.setRuleEnabled(rule.id, enabled, isCurrent), changed: true };
    } catch (error) { throw this.uncertain(error); }
  }

  async deleteRule(id: number, isCurrent: () => boolean = (): boolean => true): Promise<number> {
    this.assertCurrent(isCurrent);
    if (!Number.isSafeInteger(id)) throw new ReaderControlReplaceGatewayError('规则身份无效');
    try {
      return await RulesMutationOwner.forRuntime(this.fullRuntime).run('删除替换规则', isCurrent, async (request, confirmed) => {
      const result = await request('replace.persist', { operation: 'delete', params: { id } });
      const data = this.checkedObject(result.data['data']);
      if (result.data['operation'] !== 'delete' || data['id'] !== id || data['deleted'] !== true) {
        throw new Error('未能确认删除指定规则');
      }
      confirmed(); return id;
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
    const bundle = Array.isArray(value) ? undefined : this.checkedObject(value);
    const nativeLegado = readerControlReplaceIsNativeDocument(value);
    if (nativeLegado) {
      // Native Legado exports are normalized and validated by Core. Keeping
      // this boundary permissive allows arrays, single rows, legacy aliases,
      // and mixed scalar representations without a second Host parser.
      try {
        return await RulesMutationOwner.forRuntime(this.fullRuntime).run('导入替换规则', isCurrent, async (request, confirmed) => {
          const result = await request('rule-bundle.import', readerControlReplaceNativeImportRequest(json));
          const counts = this.checkedObject(result.data['counts']);
          if (result.data['schemaVersion'] !== 1 || result.data['replaceExisting'] !== false ||
            counts['dictRules'] !== 0 || counts['txtTocRules'] !== 0 || counts['ruleSubscriptions'] !== 0) {
            throw new Error('原生 Legado 文档不只包含替换规则');
          }
          const count = counts['replaceRules'];
          if (typeof count !== 'number' || count < 0) throw new Error('导入结果数量无效');
          confirmed(); return count;
        });
      } catch (error) { throw this.uncertain(error); }
    }
    if (bundle === undefined) throw new ReaderControlReplaceGatewayError('规则文档无效');
    try {
      readerControlReplaceAssertSchemaV1OnlyReplacements(bundle);
    } catch (error) {
      throw new ReaderControlReplaceGatewayError(error instanceof Error ? error.message : '规则文档无效');
    }
    const rules = orderedReaderControlReplaceRules(this.decodeBundleRules(bundle));
    if (rules.length === 0) return 0;
    for (const rule of rules) {
      if (rule.order < -2147483648 || rule.order > 2147483647 || rule.timeoutMillisecond <= 0) {
        throw new ReaderControlReplaceGatewayError(`规则数值无效：${rule.name}`);
      }
      const scope: string[] = [];
      if (rule.scopeTitle) scope.push('title');
      if (rule.scopeSource === true) scope.push('source');
      if (rule.scopeContent) scope.push('chapter');
      const validation = await this.fullRuntime.request('replace.validate',
        { pattern: rule.pattern, isRegex: rule.isRegex, scope },
        { shouldCancel: (): boolean => !isCurrent() });
      this.assertCurrent(isCurrent);
      if (validation.data['valid'] !== true) throw new ReaderControlReplaceGatewayError(`规则校验失败：${rule.name}`);
    }
    try {
      return await RulesMutationOwner.forRuntime(this.fullRuntime).run('导入替换规则', isCurrent, async (request, confirmed) => {
      const result = await request('rule-bundle.import',
        { json: this.replaceOnlyJson(rules), replaceExisting: false });
      const counts = this.checkedObject(result.data['counts']);
      if (result.data['schemaVersion'] !== 1 || result.data['replaceExisting'] !== false ||
        counts['replaceRules'] !== rules.length || counts['dictRules'] !== 0 ||
        counts['txtTocRules'] !== 0 || counts['ruleSubscriptions'] !== 0) throw new Error('导入结果与预期数量不符');
      confirmed(); return rules.length;
      });
    } catch (error) { throw this.uncertain(error); }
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

  /**
   * Persists a real switch transition. The caller keeps its previous visible
   * state on failure and applies only this confirmed returned rule.
   */
  private async setRuleEnabled(ruleId: number, isEnabled: boolean,
    isCurrent: () => boolean = (): boolean => true): Promise<ReaderReplaceRule> {
    this.assertSafeInteger(ruleId, 'ruleId');
    try {
      return await RulesMutationOwner.forRuntime(this.fullRuntime).run('切换替换规则', isCurrent, async (request, confirmed) => {
      const result = await request('replace.persist', {
        operation: 'update',
        params: {
          id: ruleId,
          isEnabled,
        },
      });
      if (result.data['operation'] !== 'update') {
        throw new ReaderReplaceQuickGatewayError(
          'invalidResponse',
          'replace.persist returned an unexpected operation',
        );
      }
      const data = this.requireObject(result.data['data'], 'replace.persist data');
      const rule = this.decodeRule(data['rule'], 'replace.persist');
      if (rule.id !== ruleId || rule.isEnabled !== isEnabled) {
        throw new ReaderReplaceQuickGatewayError(
          'identityMismatch',
          'replace.persist returned a mismatched rule update',
        );
      }
      confirmed(); return rule;
      });
    } catch (error) {
      if (error instanceof ReaderReplaceQuickGatewayError) {
        throw error;
      }
      const message = errorMessageOf(error);
      throw new ReaderReplaceQuickGatewayError('commandFailed', `replace.persist failed: ${message}`,
        error instanceof RulesMutationError && error.writeUncertain);
    }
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
