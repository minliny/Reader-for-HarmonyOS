import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateSourceV9GroupName } from '../../entry/src/main/ets/features/source/presentation/SourceManagementV9.ts';

test('source v9 group names enforce empty, Unicode length, reserved, duplicate, and rename exceptions', () => {
  assert.equal(validateSourceV9GroupName('  ', ['现有']), '请输入分组名称');
  assert.equal(validateSourceV9GroupName('组'.repeat(33), []), '分组名称最多 32 个字符');
  assert.equal(validateSourceV9GroupName('全部分组', []), '该名称由系统保留');
  assert.equal(validateSourceV9GroupName('未分组', []), '该名称由系统保留');
  assert.equal(validateSourceV9GroupName('现有', ['现有']), '已存在同名分组');
  assert.equal(validateSourceV9GroupName('现有', ['现有'], '现有'), '');
  assert.equal(validateSourceV9GroupName(' 新组 ', ['现有']), '');
});
