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

export function readerControlReplaceAssertSchemaV1OnlyReplacements(bundle: Record<string, unknown>): void {
  for (const key of ['dictRules', 'txtTocRules', 'ruleSubscriptions']) {
    const rows = bundle[key];
    if (rows !== undefined && (!Array.isArray(rows) || rows.length > 0)) {
      throw new Error('阅读内导入只接受替换规则，不修改其他规则集合');
    }
  }
}
