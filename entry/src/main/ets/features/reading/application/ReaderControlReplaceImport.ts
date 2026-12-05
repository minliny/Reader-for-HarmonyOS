/** Pure import-boundary decisions shared by ReaderControlReplaceGateway and
 * its Node-executable contract tests. No ArkUI or platform IO is involved. */
export type ReaderControlReplaceNativeImportRequest = {
  json: string;
  format: 'auto';
  replaceExisting: false;
};

export function readerControlReplaceIsNativeDocument(value: unknown): boolean {
  return Array.isArray(value) || (value !== null && typeof value === 'object' &&
    (value as Record<string, unknown>)['schemaVersion'] !== 1);
}

export function readerControlReplaceNativeImportRequest(json: string): ReaderControlReplaceNativeImportRequest {
  return { json, format: 'auto', replaceExisting: false };
}

const ALLOWED_NATIVE_REPLACE_FIELDS = new Set<string>([
  'name',
  'pattern',
  'replacement',
  'isRegex',
  'scope',
  'scopeTitle',
  'scopeContent',
  'excludeScope',
  'isEnabled',
  'order',
  'timeoutMillisecond',
  'id',
  'group',
]);

const DISALLOWED_NON_REPLACE_FIELDS = new Set<string>([
  'dictRules',
  'txtTocRules',
  'ruleSubscriptions',
  'urlRule',
  'rule',
  'sourceUrl',
  'rssUrl',
  'bookSourceUrl',
  'ruleSearch',
  'ruleToc',
  'ruleContent',
  'ruleBookInfo',
  'tocRule',
  'showRule',
]);

export function readerControlReplaceAssertNativeOnlyReplacements(value: unknown): number {
  if (value === null || typeof value !== 'object') {
    throw new Error('替换规则文档必须是 JSON 对象或数组');
  }
  const entries: unknown[] = Array.isArray(value) ? value : [value];
  if (!Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (DISALLOWED_NON_REPLACE_FIELDS.has(key)) {
        throw new Error('阅读内导入只接受替换规则，不修改其他规则集合');
      }
    }
  }
  for (const item of entries) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('替换规则条目格式无效');
    }
    const row = item as Record<string, unknown>;
    for (const key of Object.keys(row)) {
      if (DISALLOWED_NON_REPLACE_FIELDS.has(key) || !ALLOWED_NATIVE_REPLACE_FIELDS.has(key)) {
        throw new Error(`阅读内导入只接受替换规则字段（发现非法字段：${key}）`);
      }
    }
    if (typeof row['pattern'] !== 'string' || row['pattern'].length === 0) {
      throw new Error('替换规则条目缺少有效的 pattern');
    }
  }
  return entries.length;
}

export function readerControlReplaceAssertSchemaV1OnlyReplacements(bundle: Record<string, unknown>): void {
  for (const key of ['dictRules', 'txtTocRules', 'ruleSubscriptions']) {
    const rows = bundle[key];
    if (rows !== undefined && (!Array.isArray(rows) || rows.length > 0)) {
      throw new Error('阅读内导入只接受替换规则，不修改其他规则集合');
    }
  }
}
