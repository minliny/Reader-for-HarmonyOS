import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const contractNames = [
  'ReadingOfflineContract',
  'ReaderSmartGesturePolicy',
  'ReaderTtsPlaybackRates',
  'ReaderOnlineTtsProfile',
  'ReaderTtsHostContract',
  'ReaderKeyboardShortcuts',
  'ReaderShareHostContract',
  'ReaderTtsVoiceContract',
];
const read = path => readFileSync(resolve(root, path), 'utf8');
const json = path => JSON.parse(read(path));

test('foundation contracts are a first-party HAR with a stable public entry', () => {
  const packageManifest = json('foundation-contracts/oh-package.json5');
  const moduleManifest = json('foundation-contracts/src/main/module.json5');
  assert.equal(packageManifest.name, '@reader/foundation-contracts');
  assert.equal(packageManifest.main, 'Index.ts');
  assert.equal(moduleManifest.module.type, 'har');
  assert.equal(moduleManifest.module.name, 'foundation-contracts');
  for (const name of contractNames) {
    assert.match(read(`foundation-contracts/src/main/ets/contracts/${name}.ts`), /export/);
    assert.match(read('foundation-contracts/Index.ts'), new RegExp(`\\./src/main/ets/contracts/${name}\\.ts`));
  }
});

test('foundation contract sources have no Entry, ArkUI or platform dependency', () => {
  for (const name of contractNames) {
    const source = read(`foundation-contracts/src/main/ets/contracts/${name}.ts`);
    assert.doesNotMatch(source, /(?:entry\/|features\/|platform\/|@ohos\/|@kit\.)/);
  }
});

test('Entry keeps compatibility shims for every extracted contract', () => {
  for (const name of contractNames) {
    const shim = read(`entry/src/main/ets/platform/contracts/${name}.ts`).trim();
    assert.equal(shim, "export * from '@reader/foundation-contracts';");
  }
  const entry = json('entry/oh-package.json5');
  assert.equal(entry.dependencies['@reader/foundation-contracts'], 'file:../foundation-contracts');
});
