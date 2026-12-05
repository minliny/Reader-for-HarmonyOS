import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readerControlReplaceAssertNativeOnlyReplacements, readerControlReplaceAssertSchemaV1OnlyReplacements,
  readerControlReplaceIsNativeDocument, readerControlReplaceNativeImportRequest } from '../../entry/src/main/ets/features/reading/application/ReaderControlReplaceImport.ts';

test('native Legado arrays and single rows use rule-bundle.import auto dispatch', () => {
  const array = [{ name: 'zero width', pattern: '[\\u200B]', replacement: '', isRegex: true }];
  const single = { name: 'ad', pattern: '广告', replacement: '', isRegex: false };
  assert.equal(readerControlReplaceIsNativeDocument(array), true);
  assert.equal(readerControlReplaceIsNativeDocument(single), true);
  const arrayJson = JSON.stringify(array);
  const singleJson = JSON.stringify(single);
  assert.deepEqual(readerControlReplaceNativeImportRequest(arrayJson), {
    json: arrayJson, format: 'auto', replaceExisting: false,
  });
  assert.deepEqual(readerControlReplaceNativeImportRequest(singleJson), {
    json: singleJson, format: 'auto', replaceExisting: false,
  });
});

test('schemaVersion 1 remains the replace-only protection boundary', () => {
  const replaceOnly = { schemaVersion: 1, replaceRules: [], dictRules: [], txtTocRules: [], ruleSubscriptions: [] };
  assert.equal(readerControlReplaceIsNativeDocument(replaceOnly), false);
  assert.doesNotThrow(() => readerControlReplaceAssertSchemaV1OnlyReplacements(replaceOnly));
  assert.throws(() => readerControlReplaceAssertSchemaV1OnlyReplacements({
    ...replaceOnly, dictRules: [{ name: 'dict' }],
  }), /只接受替换规则/);
});

test('native pre-write validation rejects dictRules, txtTocRules, ruleSubscriptions, and non-replace fields', () => {
  assert.equal(readerControlReplaceAssertNativeOnlyReplacements([
    { name: 'zero width', pattern: '[\\u200B]', replacement: '', isRegex: true },
  ]), 1);
  assert.throws(() => readerControlReplaceAssertNativeOnlyReplacements({
    dictRules: [{ name: 'dict', urlRule: 'https://example.test' }],
  }), /只接受替换规则/);
  assert.throws(() => readerControlReplaceAssertNativeOnlyReplacements([
    { name: 'toc', rule: '//div', enable: true },
  ]), /非法字段/);
  assert.throws(() => readerControlReplaceAssertNativeOnlyReplacements({
    name: 'empty pattern', pattern: '', replacement: '',
  }), /pattern/);
});
