import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveDetailSynopsis } from '../../entry/src/main/ets/features/reading/presentation/DetailSynopsisPolicy.ts';

test('synopsis policy hides empty text and preserves complete short and regular text', () => {
  assert.deepEqual(resolveDetailSynopsis(undefined), { text: '', kind: 'hidden' });
  assert.deepEqual(resolveDetailSynopsis(' \n\u00a0 '), { text: '', kind: 'hidden' });
  assert.deepEqual(resolveDetailSynopsis('一段\t简介', 2), { text: '一段 简介', kind: 'short' });
  assert.deepEqual(resolveDetailSynopsis('常规简介', 4), { text: '常规简介', kind: 'regular' });
});

test('only introductory text past four lines can collapse', () => {
  assert.deepEqual(resolveDetailSynopsis('超长简介', 5), { text: '超长简介', kind: 'long' });
  assert.deepEqual(resolveDetailSynopsis('汉'.repeat(80), undefined, 20), { text: '汉'.repeat(80), kind: 'regular' });
  assert.deepEqual(resolveDetailSynopsis('a'.repeat(21), undefined, 20), { text: 'a'.repeat(21), kind: 'short' });
  assert.deepEqual(resolveDetailSynopsis('甲\r\n乙\n丙', undefined, 20), { text: '甲\n乙\n丙', kind: 'regular' });
});

test('native line measurement determines whether the complete introductory text needs to collapse', () => {
  const text = '汉'.repeat(100);
  assert.deepEqual(resolveDetailSynopsis(text, undefined, 20), { text, kind: 'long' });
  assert.deepEqual(resolveDetailSynopsis(text, 4, 20), { text, kind: 'regular' });
  assert.deepEqual(resolveDetailSynopsis(text, 5, 20), { text, kind: 'long' });
});
