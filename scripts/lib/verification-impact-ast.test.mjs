import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHarmonyEtsParser } from './harmony-ets-source.mjs';
import { affectedHostDomains } from '../test-host.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { ts, parse } = createHarmonyEtsParser({ cwd: REPO_ROOT });

function walkTestFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTestFiles(full));
    else if (entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out.sort();
}

function isTypeOnlyImportClause(clause) {
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  if (clause.name || !clause.namedBindings) return false;
  if (ts.isNamedImports(clause.namedBindings) && clause.namedBindings.elements.length > 0) {
    return clause.namedBindings.elements.every(el => el.isTypeOnly);
  }
  return false;
}

function isTypeOnlyExportClause(node) {
  if (node.isTypeOnly) return true;
  if (node.exportClause && ts.isNamedExports(node.exportClause) && node.exportClause.elements.length > 0) {
    return node.exportClause.elements.every(el => el.isTypeOnly);
  }
  return false;
}

/** Collect direct feature->domain runtime test dependencies via TypeScript AST. */
export function collectDirectFeatureTestDependencies(rootDir) {
  const testsRoot = join(rootDir, 'tests');
  const dependencies = [];
  for (const fullPath of walkTestFiles(testsRoot)) {
    const rel = relative(rootDir, fullPath).replace(/\\/g, '/');
    const domainMatch = /^tests\/([^/]+)\//.exec(rel);
    if (!domainMatch || domainMatch[1] === 'helpers') continue;
    const domain = domainMatch[1];
    const sourceFile = parse(rel, readFileSync(fullPath, 'utf8'));
    const dir = posix.dirname(rel);
    const seen = new Set();

    const recordSpecifier = (specifier, kind) => {
      if (!specifier.startsWith('.')) return;
      const resolved = posix.normalize(posix.join(dir, specifier));
      const featMatch = /^entry\/src\/main\/ets\/features\/([^/]+)\//.exec(resolved);
      if (!featMatch) return;
      const key = `${featMatch[1]}->${domain}`;
      if (seen.has(key)) return;
      seen.add(key);
      dependencies.push({ feature: featMatch[1], domain, testFile: rel, kind });
    };

    const visit = (node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && !isTypeOnlyImportClause(node.importClause)) {
        recordSpecifier(node.moduleSpecifier.text, 'static');
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) && !isTypeOnlyExportClause(node)) {
        recordSpecifier(node.moduleSpecifier.text, 'reexport');
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length >= 1 &&
        ts.isStringLiteralLike(node.arguments[0])
      ) {
        recordSpecifier(node.arguments[0].text, 'dynamic');
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }
  return dependencies;
}

export function findUncoveredFeatureTestDependencies(rootDir, resolveAffected = affectedHostDomains) {
  const deps = collectDirectFeatureTestDependencies(rootDir);
  const missing = [];
  for (const dep of deps) {
    const selected = new Set(resolveAffected([`entry/src/main/ets/features/${dep.feature}/Example.ts`]));
    if (!selected.has(dep.domain)) missing.push(dep);
  }
  return missing;
}

test('featureDomains achieves 100% TypeScript AST direct dependency coverage across all Host tests', () => {
  const missing = findUncoveredFeatureTestDependencies(REPO_ROOT);
  assert.deepEqual(
    missing,
    [],
    `Uncovered direct feature->test domain dependencies: ${missing.map(d => `${d.feature}->${d.domain} (${d.kind}: ${d.testFile})`).join('; ')}`,
  );
});

test('AST direct dependency audit catches unmapped static/dynamic imports and ignores type-only imports on isolated fixtures', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harmony-impact-ast-'));
  try {
    mkdirSync(join(dir, 'tests/delivery'), { recursive: true });
    mkdirSync(join(dir, 'tests/search'), { recursive: true });
    mkdirSync(join(dir, 'tests/manga'), { recursive: true });
    mkdirSync(join(dir, 'entry/src/main/ets/features/settings'), { recursive: true });
    mkdirSync(join(dir, 'entry/src/main/ets/features/reading'), { recursive: true });

    writeFileSync(
      join(dir, 'tests/delivery/sample.test.ts'),
      [
        "import type { OnlyType } from '../../entry/src/main/ets/features/reading/Contract.ts';",
        "import { realRuntime } from '../../entry/src/main/ets/features/settings/Policy.ts';",
        'void realRuntime;',
      ].join('\n'),
    );
    writeFileSync(
      join(dir, 'tests/search/dynamic.test.ts'),
      [
        'async function run() {',
        "  return await import('../../entry/src/main/ets/features/manga/Helper.ts');",
        '}',
        'void run;',
      ].join('\n'),
    );
    writeFileSync(
      join(dir, 'tests/manga/template-dynamic.test.ts'),
      [
        'async function run() {',
        '  return await import(`../../entry/src/main/ets/features/downloads/Helper.ts`);',
        '}',
        'void run;',
      ].join('\n'),
    );
    writeFileSync(
      join(dir, 'tests/delivery/type-dynamic.test.ts'),
      [
        "type Picked = import('../../entry/src/main/ets/features/reading/Contract.ts').Row;",
        'const value: Picked | undefined = undefined;',
        'void value;',
      ].join('\n'),
    );

    const parsedMissing = findUncoveredFeatureTestDependencies(dir, (paths) => {
      if (paths[0].includes('/settings/')) return ['settings-sync-rss'];
      if (paths[0].includes('/manga/')) return ['manga'];
      if (paths[0].includes('/downloads/')) return ['detail-reading'];
      return ['detail-reading'];
    });
    assert.deepEqual(
      parsedMissing.map(d => `${d.feature}->${d.domain}:${d.kind}`).sort(),
      ['downloads->manga:dynamic', 'manga->search:dynamic', 'settings->delivery:static'],
    );

    const parsedCovered = findUncoveredFeatureTestDependencies(dir, (paths) => {
      if (paths[0].includes('/settings/')) return ['delivery', 'settings-sync-rss'];
      if (paths[0].includes('/manga/')) return ['manga', 'search'];
      if (paths[0].includes('/downloads/')) return ['manga'];
      return [];
    });
    assert.deepEqual(parsedCovered, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
