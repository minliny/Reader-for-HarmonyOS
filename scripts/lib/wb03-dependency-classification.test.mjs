import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  affectedHostSelection,
  buildHostTestGraph,
  extractDirectModuleImports,
} from './host-test-selection.mjs';

function withFixture(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'wb03-dependency-'));
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const full = join(dir, relPath);
      mkdirSync(join(full, '..'), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('test selector keeps runtime dynamic imports and rejects type-position dynamic imports and type-only clauses', () => {
  withFixture({
    'entry/src/main/ets/features/reading/application/Runtime.ts': 'export const runtime = 1;\n',
    'entry/src/main/ets/features/reading/application/TypeOnly.ts': 'export type Row = number;\n',
    'entry/src/main/ets/features/reading/application/TypeAlias.ts': 'export const type = 1;\n',
    'entry/src/main/ets/features/reading/application/Spread.ts': 'export const spread = 1;\n',
    'tests/reading/consumer.test.ts': [
      "import { type as typeKey } from '../../entry/src/main/ets/features/reading/application/TypeAlias.ts';",
      "export const value = typeKey;",
      'export async function load() {',
      "  const runtime = await import('../../entry/src/main/ets/features/reading/application/Runtime.ts');",
      '  const trailing = await import(`../../entry/src/main/ets/features/reading/application/Runtime.ts`,);',
      "  const spread = { ...import('../../entry/src/main/ets/features/reading/application/Spread.ts') };",
      '  return { runtime, trailing, spread };',
      '}',
      '',
    ].join('\n'),
    'tests/reading/type-only.test.ts': [
      "type Picked = import('../../entry/src/main/ets/features/reading/application/TypeOnly.ts').Row;",
      "type Shape = typeof import('../../entry/src/main/ets/features/reading/application/TypeOnly.ts');",
      'export const value: Picked | Shape | undefined = undefined;',
      '',
    ].join('\n'),
  }, (dir) => {
    const runtimeImports = extractDirectModuleImports(dir, 'tests/reading/consumer.test.ts',
      [
        "export const value = 1;",
        "import { type as typeKey } from '../../entry/src/main/ets/features/reading/application/TypeAlias.ts';",
        "export const alias = typeKey;",
        "export async function load() {",
        "  const a = await import('../../entry/src/main/ets/features/reading/application/Runtime.ts');",
        '  const b = await import(`../../entry/src/main/ets/features/reading/application/Runtime.ts`,);',
        "  const c = { ...import('../../entry/src/main/ets/features/reading/application/Spread.ts') };",
        '  return { a, b, c };',
        '}',
        '',
      ].join('\n'));
    assert.deepEqual(runtimeImports, [
      'entry/src/main/ets/features/reading/application/Runtime.ts',
      'entry/src/main/ets/features/reading/application/Spread.ts',
      'entry/src/main/ets/features/reading/application/TypeAlias.ts',
    ]);

    const typeOnlyImports = extractDirectModuleImports(dir, 'tests/reading/type-only.test.ts',
      [
        "import type { Row } from '../../entry/src/main/ets/features/reading/application/TypeOnly.ts';",
        "export type Picked = import('../../entry/src/main/ets/features/reading/application/TypeOnly.ts').Row;",
        "export type Shape = typeof import('../../entry/src/main/ets/features/reading/application/TypeOnly.ts');",
        'export const row: Row | Picked | Shape | undefined = undefined;',
        '',
      ].join('\n'));
    assert.deepEqual(typeOnlyImports, []);

    const graph = buildHostTestGraph(dir, { useCache: false });
    const selection = affectedHostSelection(
      ['entry/src/main/ets/features/reading/application/Runtime.ts'],
      { rootDir: dir, graph, useCache: false },
    );
    assert.ok(selection.targetedTests.includes('tests/reading/consumer.test.ts'), selection.targetedTests.join(', '));
    assert.equal(selection.selectedFiles.includes('tests/reading/type-only.test.ts'), false);
  });
});

test('test selector discovers a directory scanner delegated to tests/helpers', () => {
  withFixture({
    'entry/src/main/ets/features/reading/application/Runtime.ts': 'export const runtime = 1;\n',
    'tests/helpers/directory-scan.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { join } from 'node:path';",
      'export function collect(root: string): string[] {',
      "  return readdirSync(join(root, 'entry/src/main/ets'))",
      "    .filter(name => name.endsWith('.ts') || name.endsWith('.ets'));",
      '}',
      '',
    ].join('\n'),
    'tests/reading/helper-scanner.test.ts': [
      "import { test } from 'node:test';",
      "import { collect } from '../helpers/directory-scan.ts';",
      "test('delegated scanner', () => { collect(process.cwd()); });",
      '',
    ].join('\n'),
  }, (dir) => {
    const graph = buildHostTestGraph(dir, { useCache: false });
    assert.ok(graph.scannerTestsByScope.get('ets-all').has('tests/reading/helper-scanner.test.ts'),
      [...graph.scannerTestsByScope.get('ets-all')].join(', '));
    const selection = affectedHostSelection(
      ['entry/src/main/ets/features/reading/application/Runtime.ts'],
      { rootDir: dir, graph, useCache: false },
    );
    assert.ok(selection.globalStructuralTests.includes('tests/reading/helper-scanner.test.ts'),
      selection.globalStructuralTests.join(', '));
  });
});

test('test selector keeps real tests-directory helper scanners but ignores CLI skip-list tests literals', () => {
  withFixture({
    'entry/src/main/ets/features/reading/application/Runtime.ts': 'export const runtime = 1;\n',
    'tests/helpers/tests-directory-scan.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { join } from 'node:path';",
      'export function listTests(root: string): string[] {',
      "  return readdirSync(join(root, 'tests')).filter(name => name.endsWith('.ts'));",
      '}',
      '',
    ].join('\n'),
    'tests/helpers/real-core-cli-style.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { join } from 'node:path';",
      'export function newestSource(dir: string): number {',
      '  const stack = [dir];',
      '  let max = 0;',
      '  while (stack.length > 0) {',
      '    const current = stack.pop()!;',
      '    for (const entry of readdirSync(current, { withFileTypes: true })) {',
      "      if (entry.name === 'target' || entry.name === 'tests' || entry.name === 'benches') continue;",
      '      const full = join(current, entry.name);',
      '      if (entry.isDirectory()) stack.push(full); else max += 1;',
      '    }',
      '  }',
      '  return max;',
      '}',
      '',
    ].join('\n'),
    'tests/helpers/real-core-cli-url-style.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { fileURLToPath } from 'node:url';",
      'export function listRepoRoot(): string[] {',
      "  return readdirSync(fileURLToPath(new URL('../..', import.meta.url)));",
      '}',
      '',
    ].join('\n'),
    'tests/helpers/deep/tests-url-scan.ts': [
      "import { readdirSync } from 'node:fs';",
      "import { fileURLToPath } from 'node:url';",
      'export function listTests(): string[] {',
      "  return readdirSync(fileURLToPath(new URL('../../', import.meta.url)));",
      '}',
      '',
    ].join('\n'),
    'tests/reading/tests-scanner.test.ts': [
      "import { test } from 'node:test';",
      "import { listTests } from '../helpers/tests-directory-scan.ts';",
      "test('tests scanner', () => { listTests(process.cwd()); });",
      '',
    ].join('\n'),
    'tests/reading/cli-consumer.test.ts': [
      "import { test } from 'node:test';",
      "import { newestSource } from '../helpers/real-core-cli-style.ts';",
      "test('cli consumer', () => { newestSource(process.cwd()); });",
      '',
    ].join('\n'),
    'tests/reading/cli-url-consumer.test.ts': [
      "import { test } from 'node:test';",
      "import { listRepoRoot } from '../helpers/real-core-cli-url-style.ts';",
      "test('cli url consumer', () => { listRepoRoot(); });",
      '',
    ].join('\n'),
    'tests/reading/deep-tests-url.test.ts': [
      "import { test } from 'node:test';",
      "import { listTests } from '../helpers/deep/tests-url-scan.ts';",
      "test('deep tests url scanner', () => { listTests(); });",
      '',
    ].join('\n'),
    'tests/reading/unrelated.test.ts': [
      "import { test } from 'node:test';",
      "test('unrelated', () => {});",
      '',
    ].join('\n'),
  }, (dir) => {
    const graph = buildHostTestGraph(dir, { useCache: false });
    const testsAll = graph.scannerTestsByScope.get('tests-all');
    assert.ok(testsAll.has('tests/reading/tests-scanner.test.ts'), [...testsAll].join(', '));
    assert.ok(testsAll.has('tests/reading/deep-tests-url.test.ts'), [...testsAll].join(', '));
    assert.equal(testsAll.has('tests/reading/cli-consumer.test.ts'), false, [...testsAll].join(', '));
    assert.equal(testsAll.has('tests/reading/cli-url-consumer.test.ts'), false, [...testsAll].join(', '));
    const selection = affectedHostSelection(
      ['tests/reading/unrelated.test.ts'],
      { rootDir: dir, graph, useCache: false },
    );
    assert.equal(selection.globalStructuralTests.includes('tests/reading/cli-consumer.test.ts'), false,
      selection.globalStructuralTests.join(', '));
    assert.equal(selection.selectedFiles.includes('tests/reading/cli-consumer.test.ts'), false,
      selection.selectedFiles.join(', '));
    assert.equal(selection.globalStructuralTests.includes('tests/reading/cli-url-consumer.test.ts'), false,
      selection.globalStructuralTests.join(', '));
    assert.equal(selection.selectedFiles.includes('tests/reading/cli-url-consumer.test.ts'), false,
      selection.selectedFiles.join(', '));
    assert.ok(selection.globalStructuralTests.includes('tests/reading/tests-scanner.test.ts'),
      selection.globalStructuralTests.join(', '));
    assert.ok(selection.globalStructuralTests.includes('tests/reading/deep-tests-url.test.ts'),
      selection.globalStructuralTests.join(', '));
  });
});

test('test selector keeps offset stability, mixed clauses, template interpolation and strip fallbacks conservative', () => {
  withFixture({
    'entry/src/main/ets/features/reading/application/Runtime.ts': 'export const runtime = 1;\n',
    'entry/src/main/ets/features/reading/application/Mixed.ts': 'export type Foo = number;\nexport const bar = 1;\n',
    'entry/src/main/ets/features/reading/application/TypeOnly.ts': 'export type Row = number;\n',
    'tests/reading/clauses.test.ts': [
      "import { type Foo, bar } from '../../entry/src/main/ets/features/reading/application/Mixed.ts';",
      "const value = 1; import { type Foo as Alias } from '../../entry/src/main/ets/features/reading/application/TypeOnly.ts';",
      "export { type Foo, bar } from '../../entry/src/main/ets/features/reading/application/Mixed.ts';",
      "export { type Foo as Reexported } from '../../entry/src/main/ets/features/reading/application/TypeOnly.ts';",
      'const key = `${value}`;',
      'export const used = { bar, key };',
      '',
    ].join('\n'),
    'tests/reading/template-escape.test.ts': [
      'export async function load(name: string) {',
      '  const interpolated = await import(`../../entry/src/main/ets/features/reading/application/${name}.ts`);',
      '  const escaped = await import(`../../entry/src/main/ets/features/reading/application/Runtime.ts`,);',
      '  return { interpolated, escaped };',
      '}',
      '',
    ].join('\n'),
    'tests/reading/offset.test.ts': [
      "type Row = import('../../entry/src/main/ets/features/reading/application/TypeOnly.ts').Row;",
      "const value: Row | undefined = undefined; const runtime = await import('../../entry/src/main/ets/features/reading/application/Runtime.ts');",
      'export const used = { value, runtime };',
      '',
    ].join('\n'),
    'tests/reading/namespace.test.ts': [
      'namespace Helper { export const value = 1; }',
      "type Picked = import('../../entry/src/main/ets/features/reading/application/TypeOnly.ts').Row;",
      "const runtime = await import('../../entry/src/main/ets/features/reading/application/Runtime.ts');",
      'export const used = { Helper, runtime };',
      '',
    ].join('\n'),
    'tests/reading/ets-dynamic.test.ets': [
      "const runtime = import('../../entry/src/main/ets/features/reading/application/Runtime.ts');",
      'export const used = { runtime };',
      '',
    ].join('\n'),
  }, (dir) => {
    const read = relPath => readFileSync(join(dir, relPath), 'utf8');
    const importsOf = relPath => extractDirectModuleImports(dir, relPath, read(relPath));

    assert.deepEqual(importsOf('tests/reading/clauses.test.ts'), [
      'entry/src/main/ets/features/reading/application/Mixed.ts',
    ]);
    assert.deepEqual(importsOf('tests/reading/template-escape.test.ts'), [
      'entry/src/main/ets/features/reading/application/Runtime.ts',
    ]);
    assert.deepEqual(importsOf('tests/reading/offset.test.ts'), [
      'entry/src/main/ets/features/reading/application/Runtime.ts',
    ]);
    // Strip-only rejects the runtime namespace, so the selector must stay conservative
    // and keep literal dynamic candidates instead of silently dropping the file.
    assert.deepEqual(importsOf('tests/reading/namespace.test.ts'), [
      'entry/src/main/ets/features/reading/application/Runtime.ts',
      'entry/src/main/ets/features/reading/application/TypeOnly.ts',
    ]);
    assert.deepEqual(importsOf('tests/reading/ets-dynamic.test.ets'), [
      'entry/src/main/ets/features/reading/application/Runtime.ts',
    ]);
  });
});
