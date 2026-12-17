import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  SCANNER_INSTANTIATION_LIMIT,
  SCANNER_TRUNCATION_SPECIFIER,
  affectedHostSelection,
  buildHostTestGraph,
  clearHostTestSelectionCache,
  extractDirectModuleImports,
} from './host-test-selection.mjs';

function withFixture(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'wb04-host-selection-'));
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const full = join(dir, relPath);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('variable directory roots, fs read families, shadowing and drift produce exact scanner scopes', () => {
  withFixture({
    'entry/src/main/ets/features/reading/application/Runtime.ts': 'export const runtime = 1;\n',
    'entry/src/main/ets/features/reading/application/View.ets': 'export const view = 1;\n',
    'tests/reading/var-tests-root.test.ts': [
      "import { readdirSync } from 'node:fs';",
      "import test from 'node:test';",
      "test('variable root', () => {",
      "  const root = 'tests';",
      '  return readdirSync(root);',
      '});',
      '',
    ].join('\n'),
    'tests/reading/assigned-tests-root.test.ts': [
      "import { readdirSync as readDir } from 'node:fs';",
      'export function list(): string[] {',
      '  let root: string;',
      "  root = 'tests';",
      '  return readDir(root);',
      '}',
      '',
    ].join('\n'),
    'tests/reading/fs-namespace-tests-root.test.ts': [
      "import * as fs from 'node:fs';",
      "export async function open(): Promise<unknown> { return fs.promises.opendir('tests'); }",
      '',
    ].join('\n'),
    'tests/reading/ets-ets-scanner.test.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { join, resolve } from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      "const repoRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));",
      'function collectEts(dir: string): string[] {',
      '  const out: string[] = [];',
      '  for (const entry of readdirSync(dir, { withFileTypes: true })) {',
      '    const full = join(dir, entry.name);',
      '    if (entry.isDirectory()) out.push(...collectEts(full));',
      "    else if (entry.name.endsWith('.ets')) out.push(full);",
      '  }',
      '  return out;',
      '}',
      "export const files = collectEts(join(repoRoot, 'entry/src/main/ets'));",
      '',
    ].join('\n'),
    'tests/reading/ets-all-scanner.test.ts': [
      "import fs from 'node:fs';",
      "import path from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      "const ETS_ROOT = fileURLToPath(new URL('../../entry/src/main/ets', import.meta.url));",
      'function collectAll(dir: string): string[] {',
      '  const out: string[] = [];',
      '  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {',
      '    const full = path.join(dir, entry.name);',
      '    if (entry.isDirectory()) out.push(...collectAll(full));',
      "    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.ets')) out.push(full);",
      '  }',
      '  return out;',
      '}',
      'export const files = collectAll(ETS_ROOT);',
      '',
    ].join('\n'),
    'tests/reading/shadowed-root.test.ts': [
      "import { readdirSync } from 'node:fs';",
      'export function outer() {',
      "  const root = 'tests';",
      '  return function inner() {',
      "    const root = 'somewhere-else';",
      '    return readdirSync(root);',
      '  };',
      '}',
      '',
    ].join('\n'),
    'tests/reading/drift-away.test.ts': [
      "import { readdirSync } from 'node:fs';",
      'export function list(): string[] {',
      "  let root = 'tests';",
      "  root = 'tests/helpers';",
      '  return readdirSync(root);',
      '}',
      '',
    ].join('\n'),
    'tests/reading/plain-file-read.test.ts': [
      "import { existsSync, readFileSync, statSync } from 'node:fs';",
      'export function probe(): boolean {',
      "  const root = 'tests';",
      '  statSync(root);',
      "  return existsSync(root) && readFileSync('tests/reading/var-tests-root.test.ts', 'utf8').length > 0;",
      '}',
      '',
    ].join('\n'),
    'tests/reading/cli-skip-list.test.ts': [
      "import { readdirSync } from 'node:fs';",
      'export function newest(root: string): number {',
      '  let count = 0;',
      '  for (const entry of readdirSync(root, { withFileTypes: true })) {',
      "    if (entry.name === 'tests' || entry.name === 'target') continue;",
      '    count += 1;',
      '  }',
      '  return count;',
      '}',
      '',
    ].join('\n'),
    'tests/reading/comment-and-template.test.ts': [
      "import { readFileSync } from 'node:fs';",
      "// import { readdirSync } from 'node:fs';",
      'const sample = `',
      "import x from '../../entry/src/main/ets/features/reading/application/Runtime.ts';",
      "const root = 'tests';",
      'readdirSync(root);',
      '`;',
      "export const text = readFileSync('tests/reading/comment-and-template.test.ts', 'utf8');",
      '',
    ].join('\n'),
    'tests/reading/subdir-root.test.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { join } from 'node:path';",
      'export function list(): string[] {',
      "  const root = 'tests';",
      "  return readdirSync(join(root, 'reading'));",
      '}',
      '',
    ].join('\n'),
    'tests/search/other-domain.test.ts': "import test from 'node:test';\ntest('other domain', () => {});\n",
  }, (dir) => {
    const graph = buildHostTestGraph(dir, { useCache: false });
    assert.deepEqual([...graph.scannerTestsByScope.get('tests-all')].sort(), [
      'tests/reading/assigned-tests-root.test.ts',
      'tests/reading/fs-namespace-tests-root.test.ts',
      'tests/reading/var-tests-root.test.ts',
    ]);
    assert.deepEqual([...graph.scannerTestsByScope.get('ets-all')].sort(), [
      'tests/reading/ets-all-scanner.test.ts',
    ]);
    assert.deepEqual([...graph.scannerTestsByScope.get('ets-ets')].sort(), [
      'tests/reading/ets-ets-scanner.test.ts',
    ]);

    const etsChange = affectedHostSelection(
      ['entry/src/main/ets/features/reading/application/View.ets'],
      { rootDir: dir, graph, useCache: false },
    );
    assert.deepEqual(etsChange.globalStructuralTests, [
      'tests/reading/ets-all-scanner.test.ts',
      'tests/reading/ets-ets-scanner.test.ts',
    ]);
    assert.deepEqual(etsChange.selectedFiles, [
      'tests/reading/ets-all-scanner.test.ts',
      'tests/reading/ets-ets-scanner.test.ts',
    ]);

    const tsChange = affectedHostSelection(
      ['entry/src/main/ets/features/reading/application/Runtime.ts'],
      { rootDir: dir, graph, useCache: false },
    );
    assert.deepEqual(tsChange.globalStructuralTests, [
      'tests/reading/ets-all-scanner.test.ts',
    ]);
    assert.equal(tsChange.selectedFiles.includes('tests/reading/comment-and-template.test.ts'), false,
      tsChange.selectedFiles.join(', '));

    const testsChange = affectedHostSelection(
      ['tests/reading/var-tests-root.test.ts'],
      { rootDir: dir, graph, useCache: false },
    );
    assert.deepEqual(testsChange.globalStructuralTests, [
      'tests/reading/assigned-tests-root.test.ts',
      'tests/reading/fs-namespace-tests-root.test.ts',
      'tests/reading/var-tests-root.test.ts',
    ]);
    for (const excluded of [
      'tests/reading/shadowed-root.test.ts',
      'tests/reading/drift-away.test.ts',
      'tests/reading/plain-file-read.test.ts',
      'tests/reading/cli-skip-list.test.ts',
      'tests/reading/comment-and-template.test.ts',
      'tests/reading/subdir-root.test.ts',
    ]) {
      assert.equal(testsChange.selectedFiles.includes(excluded), false, `${excluded}: ${testsChange.selectedFiles.join(', ')}`);
    }

    const otherDomainChange = affectedHostSelection(
      ['tests/search/other-domain.test.ts'],
      { rootDir: dir, graph, useCache: false },
    );
    assert.deepEqual(otherDomainChange.globalStructuralTests, [
      'tests/reading/assigned-tests-root.test.ts',
      'tests/reading/fs-namespace-tests-root.test.ts',
      'tests/reading/var-tests-root.test.ts',
    ]);
    assert.deepEqual(otherDomainChange.selectedFiles, [
      'tests/reading/assigned-tests-root.test.ts',
      'tests/reading/fs-namespace-tests-root.test.ts',
      'tests/reading/var-tests-root.test.ts',
      'tests/search/other-domain.test.ts',
    ]);
    assert.deepEqual(otherDomainChange.domains, ['reading', 'search']);
  });
});

test('URL relative directory roots in helpers resolve to exact repository roots and CLI walkers keep real dependencies', () => {
  withFixture({
    'entry/src/main/ets/features/reading/application/Runtime.ts': 'export const runtime = 1;\n',
    'tests/helpers/url-tests-root.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { fileURLToPath } from 'node:url';",
      'export function listTestsRoot(): string[] {',
      "  return readdirSync(fileURLToPath(new URL('../', import.meta.url)));",
      '}',
      '',
    ].join('\n'),
    'tests/helpers/url-repo-root.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { fileURLToPath } from 'node:url';",
      'export function listRepoRoot(): string[] {',
      "  return readdirSync(fileURLToPath(new URL('../../', import.meta.url)));",
      '}',
      '',
    ].join('\n'),
    'tests/helpers/url-nested-tests.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { fileURLToPath } from 'node:url';",
      'export function listNestedTests(): string[] {',
      "  return readdirSync(fileURLToPath(new URL('tests/', import.meta.url)));",
      '}',
      '',
    ].join('\n'),
    'tests/helpers/url-child.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { fileURLToPath } from 'node:url';",
      'export function listChild(): string[] {',
      "  return readdirSync(fileURLToPath(new URL('../child/', import.meta.url)));",
      '}',
      '',
    ].join('\n'),
    'tests/helpers/deep/url-deep-tests.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { fileURLToPath } from 'node:url';",
      'export function listTests(): string[] {',
      "  return readdirSync(fileURLToPath(new URL('../../', import.meta.url)));",
      '}',
      '',
    ].join('\n'),
    'tests/helpers/url-ets.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { fileURLToPath } from 'node:url';",
      'export function collectEts(dir: string): string[] {',
      '  const out: string[] = [];',
      '  for (const entry of readdirSync(dir, { withFileTypes: true })) {',
      "    if (entry.name.endsWith('.ets')) out.push(entry.name);",
      '  }',
      '  return out;',
      '}',
      'export function listEts(): string[] {',
      "  return collectEts(fileURLToPath(new URL('../../entry/src/main/ets', import.meta.url)));",
      '}',
      '',
    ].join('\n'),
    'tests/helpers/wb04-chain-a.ts': "export { list } from './nested/wb04-chain-b.ts';\n",
    'tests/helpers/nested/wb04-chain-b.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { fileURLToPath } from 'node:url';",
      'export function list(): string[] {',
      "  return readdirSync(fileURLToPath(new URL('../../', import.meta.url)));",
      '}',
      '',
    ].join('\n'),
    'tests/helpers/cli-walker.ts': [
      "import { readdirSync } from 'node:fs';",
      'export function newestSource(dir: string): number {',
      '  const stack = [dir];',
      '  let max = 0;',
      '  while (stack.length > 0) {',
      '    const current = stack.pop() as string;',
      '    for (const entry of readdirSync(current, { withFileTypes: true })) {',
      "      if (entry.name === 'tests' || entry.name === 'target') continue;",
      '      const full = `${current}/${entry.name}`;',
      '      if (entry.isDirectory()) stack.push(full); else max += 1;',
      '    }',
      '  }',
      '  return max;',
      '}',
      '',
    ].join('\n'),
    'tests/helpers/plain-read.ts': [
      "import { readFileSync } from 'node:fs';",
      "import { join } from 'node:path';",
      'export function readTestsFile(root: string): string {',
      "  return readFileSync(join(root, 'tests/reading/unrelated.test.ts'), 'utf8');",
      '}',
      '',
    ].join('\n'),
    'tests/reading/url-tests-consumer.test.ts': "import { listTestsRoot } from '../helpers/url-tests-root.ts';\nexport const listed = listTestsRoot;\n",
    'tests/reading/url-repo-consumer.test.ts': "import { listRepoRoot } from '../helpers/url-repo-root.ts';\nexport const listed = listRepoRoot;\n",
    'tests/reading/url-nested-consumer.test.ts': "import { listNestedTests } from '../helpers/url-nested-tests.ts';\nexport const listed = listNestedTests;\n",
    'tests/reading/url-child-consumer.test.ts': "import { listChild } from '../helpers/url-child.ts';\nexport const listed = listChild;\n",
    'tests/reading/url-deep-consumer.test.ts': "import { listTests } from '../helpers/deep/url-deep-tests.ts';\nexport const listed = listTests;\n",
    'tests/reading/url-chain-consumer.test.ts': "import { list } from '../helpers/wb04-chain-a.ts';\nexport const listed = list;\n",
    'tests/reading/url-ets-consumer.test.ts': "import { listEts } from '../helpers/url-ets.ts';\nexport const listed = listEts;\n",
    'tests/reading/cli-skip-consumer.test.ts': "import { newestSource } from '../helpers/cli-walker.ts';\nexport const count = newestSource;\n",
    'tests/reading/cli-real-dependency.test.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { runtime } from '../../entry/src/main/ets/features/reading/application/Runtime.ts';",
      'export function scan(root: string): number {',
      '  let count = 0;',
      '  for (const entry of readdirSync(root, { withFileTypes: true })) {',
      "    if (entry.name === 'tests') continue;",
      '    count += 1;',
      '  }',
      '  return count + runtime;',
      '}',
      '',
    ].join('\n'),
    'tests/reading/plain-consumer.test.ts': "import { readTestsFile } from '../helpers/plain-read.ts';\nexport const read = readTestsFile;\n",
    'tests/reading/unrelated.test.ts': "import test from 'node:test';\ntest('unrelated', () => {});\n",
  }, (dir) => {
    const graph = buildHostTestGraph(dir, { useCache: false });
    assert.deepEqual([...graph.scannerTestsByScope.get('tests-all')].sort(), [
      'tests/reading/url-chain-consumer.test.ts',
      'tests/reading/url-deep-consumer.test.ts',
      'tests/reading/url-tests-consumer.test.ts',
    ]);
    assert.deepEqual([...graph.scannerTestsByScope.get('ets-ets')].sort(), [
      'tests/reading/url-ets-consumer.test.ts',
    ]);
    assert.deepEqual([...graph.scannerTestsByScope.get('ets-all')].sort(), []);

    const selection = affectedHostSelection(
      ['tests/reading/unrelated.test.ts'],
      { rootDir: dir, graph, useCache: false },
    );
    assert.deepEqual(selection.globalStructuralTests, [
      'tests/reading/url-chain-consumer.test.ts',
      'tests/reading/url-deep-consumer.test.ts',
      'tests/reading/url-tests-consumer.test.ts',
    ]);
    assert.deepEqual(selection.selectedFiles, [
      'tests/reading/unrelated.test.ts',
      'tests/reading/url-chain-consumer.test.ts',
      'tests/reading/url-deep-consumer.test.ts',
      'tests/reading/url-tests-consumer.test.ts',
    ]);
    assert.deepEqual(selection.domains, ['reading']);

    const runtimeSelection = affectedHostSelection(
      ['entry/src/main/ets/features/reading/application/Runtime.ts'],
      { rootDir: dir, graph, useCache: false },
    );
    assert.ok(runtimeSelection.targetedTests.includes('tests/reading/cli-real-dependency.test.ts'),
      runtimeSelection.targetedTests.join(', '));
    assert.equal(runtimeSelection.globalStructuralTests.includes('tests/reading/cli-real-dependency.test.ts'), false,
      runtimeSelection.globalStructuralTests.join(', '));

    const etsSelection = affectedHostSelection(
      ['entry/src/main/ets/features/reading/application/View.ets'],
      { rootDir: dir, graph, useCache: false },
    );
    assert.ok(etsSelection.globalStructuralTests.includes('tests/reading/url-ets-consumer.test.ts'),
      etsSelection.globalStructuralTests.join(', '));
  });
});

test('dynamic imports keep runtime edges, drop type-only edges, and mark unresolved ranges conservatively', () => {
  withFixture({
    'entry/src/main/ets/features/reading/application/Runtime.ts': 'export const runtime = 1;\n',
    'entry/src/main/ets/features/reading/application/TypeOnly.ts': 'export type Row = number;\n',
    'tests/reading/dynamic-resolved.test.ts': [
      "import { join } from 'node:path';",
      "import { pathToFileURL } from 'node:url';",
      'export async function load() {',
      "  const root = join('entry', 'src/main/ets/features/reading/application');",
      "  const target = pathToFileURL(join(root, 'Runtime.ts')).href;",
      '  return import(target);',
      '}',
      '',
    ].join('\n'),
    'tests/reading/dynamic-variable-spec.test.ts': [
      "const RUNTIME_SPEC = '../../entry/src/main/ets/features/reading/application/Runtime.ts';",
      'export async function load() {',
      '  return import(RUNTIME_SPEC);',
      '}',
      '',
    ].join('\n'),
    'tests/reading/runtime-dynamic-template.test.ts': [
      'export async function load() {',
      '  return import(`../../entry/src/main/ets/features/reading/application/Runtime.ts`,);',
      '}',
      '',
    ].join('\n'),
    'tests/reading/dynamic-unresolved.test.ts': [
      "import { join } from 'node:path';",
      "import { pathToFileURL } from 'node:url';",
      'export function load(dir: string) {',
      "  const mod = join(dir, 'runtime.ts');",
      '  return import(pathToFileURL(mod).href);',
      '}',
      '',
    ].join('\n'),
    'tests/reading/dynamic-mkdtemp-unresolved.test.ts': [
      "import { mkdtemp } from 'node:fs/promises';",
      "import { tmpdir } from 'node:os';",
      "import { join } from 'node:path';",
      "import { pathToFileURL } from 'node:url';",
      'export async function load() {',
      "  const dir = await mkdtemp(join(tmpdir(), 'wb04-'));",
      "  const mod = join(dir, 'runtime.ts');",
      '  return import(pathToFileURL(mod).href);',
      '}',
      '',
    ].join('\n'),
    'tests/reading/type-only-dynamic.test.ts': [
      "type Picked = import('../../entry/src/main/ets/features/reading/application/TypeOnly.ts').Row;",
      "type Shape = typeof import('../../entry/src/main/ets/features/reading/application/TypeOnly.ts');",
      'export const value: Picked | Shape | undefined = undefined;',
      '',
    ].join('\n'),
    'tests/reading/type-only-clause.test.ts': [
      "import type { Row } from '../../entry/src/main/ets/features/reading/application/TypeOnly.ts';",
      'export type Value = Row;',
      '',
    ].join('\n'),
    'tests/reading/plain-unrelated.test.ts': "import test from 'node:test';\ntest('plain', () => {});\n",
  }, (dir) => {
    const read = relPath => readFileSync(join(dir, relPath), 'utf8');
    assert.deepEqual(extractDirectModuleImports(dir, 'tests/reading/dynamic-resolved.test.ts',
      read('tests/reading/dynamic-resolved.test.ts')), []);
    assert.deepEqual(extractDirectModuleImports(dir, 'tests/reading/dynamic-variable-spec.test.ts',
      read('tests/reading/dynamic-variable-spec.test.ts')), []);
    assert.deepEqual(extractDirectModuleImports(dir, 'tests/reading/type-only-dynamic.test.ts',
      read('tests/reading/type-only-dynamic.test.ts')), []);
    assert.deepEqual(extractDirectModuleImports(dir, 'tests/reading/type-only-clause.test.ts',
      read('tests/reading/type-only-clause.test.ts')), []);
    assert.deepEqual(extractDirectModuleImports(dir, 'tests/reading/runtime-dynamic-template.test.ts',
      read('tests/reading/runtime-dynamic-template.test.ts')), [
      'entry/src/main/ets/features/reading/application/Runtime.ts',
    ]);

    const graph = buildHostTestGraph(dir, { useCache: false });
    assert.deepEqual(
      (graph.unresolvedDynamicImportsByTest.get('tests/reading/dynamic-unresolved.test.ts') ?? []).map(item => item.specifier),
      ['pathToFileURL(mod).href'],
    );
    assert.deepEqual(
      (graph.unresolvedDynamicImportsByTest.get('tests/reading/dynamic-mkdtemp-unresolved.test.ts') ?? []).map(item => item.specifier),
      ['pathToFileURL(mod).href'],
    );
    assert.deepEqual(graph.unresolvedDynamicImportsByTest.get('tests/reading/dynamic-resolved.test.ts'), []);

    const runtimeSelection = affectedHostSelection(
      ['entry/src/main/ets/features/reading/application/Runtime.ts'],
      { rootDir: dir, graph, useCache: false },
    );
    assert.deepEqual(runtimeSelection.targetedTests, [
      'tests/reading/dynamic-resolved.test.ts',
      'tests/reading/dynamic-variable-spec.test.ts',
      'tests/reading/runtime-dynamic-template.test.ts',
    ]);
    assert.deepEqual(runtimeSelection.selectedFiles, runtimeSelection.targetedTests);

    const typeOnlySelection = affectedHostSelection(
      ['entry/src/main/ets/features/reading/application/TypeOnly.ts'],
      { rootDir: dir, graph, useCache: false },
    );
    assert.deepEqual(typeOnlySelection.selectedFiles, []);

    const unresolvedSelection = affectedHostSelection(
      ['tests/reading/dynamic-unresolved.test.ts'],
      { rootDir: dir, graph, useCache: false },
    );
    assert.deepEqual(unresolvedSelection.unresolvedDynamicImports, [{
      test: 'tests/reading/dynamic-unresolved.test.ts',
      file: 'tests/reading/dynamic-unresolved.test.ts',
      specifier: 'pathToFileURL(mod).href',
      domain: 'reading',
    }]);
    assert.deepEqual(unresolvedSelection.conservativeImpactDomains, ['reading']);
    assert.deepEqual(unresolvedSelection.domains, ['reading']);

    const plainSelection = affectedHostSelection(
      ['tests/reading/plain-unrelated.test.ts'],
      { rootDir: dir, graph, useCache: false },
    );
    assert.deepEqual(plainSelection.unresolvedDynamicImports, []);
    assert.deepEqual(plainSelection.conservativeImpactDomains, []);
    assert.deepEqual(plainSelection.selectedFiles, ['tests/reading/plain-unrelated.test.ts']);
  });
});

test('scanner instantiation limit emits an explicit truncation marker and conservative impact domain', () => {
  const functions = Array.from({ length: SCANNER_INSTANTIATION_LIMIT + 5 }, (_, index) =>
    `function fn${index}() { return ${index}; }`).join('\n');
  withFixture({
    'tests/reading/truncated-scanner.test.ts': [
      "import { readdirSync } from 'node:fs';",
      "const root = 'tests';",
      'function list() { return readdirSync(root); }',
      functions,
      '',
    ].join('\n'),
  }, (dir) => {
    const graph = buildHostTestGraph(dir, { useCache: false });
    const unresolved = graph.unresolvedDynamicImportsByTest.get('tests/reading/truncated-scanner.test.ts') ?? [];
    assert.ok(unresolved.some(item => item.specifier === SCANNER_TRUNCATION_SPECIFIER && item.truncated === true),
      JSON.stringify(unresolved));
    const selection = affectedHostSelection(['tests/reading/truncated-scanner.test.ts'], {
      rootDir: dir, graph, useCache: false,
    });
    assert.ok(selection.unresolvedDynamicImports.some(item =>
      item.test === 'tests/reading/truncated-scanner.test.ts' &&
      item.file === 'tests/reading/truncated-scanner.test.ts' &&
      item.specifier === SCANNER_TRUNCATION_SPECIFIER), JSON.stringify(selection.unresolvedDynamicImports));
    assert.deepEqual(selection.conservativeImpactDomains, ['reading']);
    assert.ok(selection.domains.includes('reading'));
  });
});

test('deleted modules keep missing import edges and cached graph matches a cold build', (t) => {
  t.after(() => clearHostTestSelectionCache());
  withFixture({
    'entry/src/main/ets/features/reading/application/Keep.ts': 'export const keep = 1;\n',
    'tests/reading/removed-explicit.test.ts': [
      "import { gone } from '../../entry/src/main/ets/features/reading/application/Removed.ts';",
      'export const value = gone;',
      '',
    ].join('\n'),
    'tests/reading/removed-extensionless.test.ts': [
      "import { gone } from '../../entry/src/main/ets/features/reading/application/RemovedExtensionless';",
      'export const value = gone;',
      '',
    ].join('\n'),
    'tests/reading/cold-start-scanner.test.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { fileURLToPath } from 'node:url';",
      "const root = fileURLToPath(new URL('../../entry/src/main/ets', import.meta.url));",
      'export const entries = readdirSync(root);',
      '',
    ].join('\n'),
    'tests/reading/unrelated.test.ts': "import test from 'node:test';\ntest('unrelated', () => {});\n",
  }, (dir) => {
    clearHostTestSelectionCache();
    const cold = buildHostTestGraph(dir, { useCache: false });
    assert.ok(cold.testsByImportedOrReadFile.get('entry/src/main/ets/features/reading/application/Removed.ts')
      ?.has('tests/reading/removed-explicit.test.ts'));
    assert.ok(cold.testsByImportedOrReadFile.get('entry/src/main/ets/features/reading/application/RemovedExtensionless.ts')
      ?.has('tests/reading/removed-extensionless.test.ts'));

    const removedSelection = affectedHostSelection(
      ['entry/src/main/ets/features/reading/application/Removed.ts'],
      { rootDir: dir, graph: cold, useCache: false },
    );
    assert.deepEqual(removedSelection.targetedTests, ['tests/reading/removed-explicit.test.ts']);
    assert.deepEqual(removedSelection.selectedFiles, ['tests/reading/removed-explicit.test.ts']);

    const extensionlessSelection = affectedHostSelection(
      ['entry/src/main/ets/features/reading/application/RemovedExtensionless.ts'],
      { rootDir: dir, graph: cold, useCache: false },
    );
    assert.deepEqual(extensionlessSelection.targetedTests, ['tests/reading/removed-extensionless.test.ts']);
    assert.deepEqual(extensionlessSelection.selectedFiles, ['tests/reading/removed-extensionless.test.ts']);

    const warm1 = buildHostTestGraph(dir, { useCache: true });
    const warm2 = buildHostTestGraph(dir, { useCache: true });
    assert.equal(warm1, warm2);
    for (const scope of ['ets-all', 'ets-ets', 'tests-all', 'media-dir', 'workflows-dir', 'scripts-lib-inventory']) {
      assert.deepEqual([...warm1.scannerTestsByScope.get(scope)].sort(),
        [...cold.scannerTestsByScope.get(scope)].sort(), scope);
    }
    assert.deepEqual([...warm1.scannerTestsByScope.get('ets-ets')].sort(), [
      'tests/reading/cold-start-scanner.test.ts',
    ]);

    clearHostTestSelectionCache();
    const warm3 = buildHostTestGraph(dir, { useCache: true });
    assert.notEqual(warm3, warm1);
    assert.deepEqual([...warm3.scannerTestsByScope.get('ets-ets')].sort(),
      [...cold.scannerTestsByScope.get('ets-ets')].sort());
  });
});
