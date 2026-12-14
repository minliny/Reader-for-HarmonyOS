import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ETS_ROOT = path.join(ROOT, 'entry/src/main/ets');
const CASES_PATH = path.join(ROOT, 'scripts/lib/vm-journey-cases.mjs');

const TODO_BATCH4_ALLOWLIST = new Set<string>([]);

const VERIFIED_DYNAMIC_PREFIXES: readonly string[] = [
  'reader-control-entry-',
  'reader-control-appearance-metric-step-',
  'reader-control-appearance-metric-value-',
  'reader-detail-shelf-action:',
  'reader-main-tab-',
  'reader-source-batch-row:',
  'reader-source-check:',
  'reader-source-v9-import-origin-',
];

const VERIFIED_SYMBOL_BINDINGS = new Map<string, string>([
  ['reader-session-launch-leading-icon', 'READER_LAUNCH_LEADING_ICON'],
]);

function collectTsEtsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTsEtsFiles(full, out);
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.ets')) {
      out.push(full);
    }
  }
  return out;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractFixedJourneyIds(casesSource: string): string[] {
  const ids = new Set<string>();
  for (const m of casesSource.matchAll(/\bid\(\s*'([^']+)'\s*\)/g)) ids.add(m[1]);
  for (const m of casesSource.matchAll(/\bid:\s*'([^']+)'/g)) ids.add(m[1]);
  for (const m of casesSource.matchAll(/\bentry\(\s*'([^']+)'\s*\)/g)) ids.add(`reader-control-entry-${m[1]}`);
  for (const m of casesSource.matchAll(/\bmoduleId\(\s*'([^']+)'\s*\)/g)) ids.add(`reader-control-module-${m[1]}`);
  for (const m of casesSource.matchAll(/\benabled\(\s*'([^']+)'\s*\)/g)) ids.add(m[1]);
  for (const m of casesSource.matchAll(/\btab\(\s*'([^']+)'\s*\)/g)) ids.add(`reader-main-tab-${m[1]}`);
  for (const m of casesSource.matchAll(/\bstageMode\(\s*'([^']+)'\s*\)/g)) ids.add(`reader-reading-interaction-host-${m[1]}`);
  for (const m of casesSource.matchAll(/\btransport\(\s*'([^']+)'\s*,\s*'([^']+)'/g)) {
    ids.add(`reader-control-${m[1]}-transport-${m[2]}`);
  }
  return [...ids].sort();
}

function collectReachableUiFiles(): Set<string> {
  const allFiles = collectTsEtsFiles(ETS_ROOT);
  const fileSet = new Set(allFiles.map(file => path.relative(ETS_ROOT, file).split(path.sep).join('/')));
  const resolveRel = (fromRel: string, spec: string): string | undefined => {
    const baseDir = path.posix.dirname(fromRel);
    const norm = path.posix.normalize(baseDir === '.' ? spec : path.posix.join(baseDir, spec));
    const candidates = [norm, `${norm}.ets`, `${norm}.ts`, `${norm}/index.ets`, `${norm}/index.ts`];
    return candidates.find(candidate => fileSet.has(candidate));
  };
  const seeds = ['entryability/EntryAbility.ets'];
  const mainPagesPath = path.join(ROOT, 'entry/src/main/resources/base/profile/main_pages.json');
  assert.equal(fs.existsSync(mainPagesPath), true, `Missing main_pages.json at ${mainPagesPath}`);
  const pages = JSON.parse(fs.readFileSync(mainPagesPath, 'utf8'))?.src;
  assert.ok(Array.isArray(pages) && pages.length > 0, `main_pages.json must list non-empty src pages: ${mainPagesPath}`);
  for (const page of pages) {
    for (const ext of ['.ets', '.ts']) {
      if (fileSet.has(`${page}${ext}`)) seeds.push(`${page}${ext}`);
    }
  }
  const visited = new Set<string>();
  const queue = [...seeds.filter(s => fileSet.has(s))];
  const importRe = /(?:import|export)\s+(?:[\s\S]*?\bfrom\s+)?['"](\.[^'"]+)['"]|import\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g;
  while (queue.length > 0) {
    const rel = queue.pop()!;
    if (visited.has(rel)) continue;
    visited.add(rel);
    const src = fs.readFileSync(path.join(ETS_ROOT, rel), 'utf8');
    let m: RegExpExecArray | null;
    importRe.lastIndex = 0;
    while ((m = importRe.exec(src)) !== null) {
      const spec = m[1] ?? m[2];
      const next = resolveRel(rel, spec);
      if (next && !visited.has(next)) queue.push(next);
    }
  }
  return visited;
}

function isUiBindingSource(filePath: string, reachable: Set<string>): boolean {
  const rel = path.relative(ETS_ROOT, filePath).split(path.sep).join('/');
  return reachable.has(rel) &&
    !rel.startsWith('app/diagnostics/') &&
    rel !== 'ui/foundation/ReaderTransitionSignals.ets' &&
    rel !== 'pages/AppReadingRouteSurface.ets';
}

function loadUiBindingContext(): {
  uiText: string;
  bookshelfScene: string;
  optionGroup: string;
  localBookDetail: string;
  localBookDetailModel: string;
  actionMenuSurface: string;
} {
  const reachable = collectReachableUiFiles();
  const uiText = collectTsEtsFiles(ETS_ROOT)
    .filter(file => isUiBindingSource(file, reachable))
    .map(file => fs.readFileSync(file, 'utf8'))
    .join('\n');
  const bookshelfScene = fs.readFileSync(path.join(ETS_ROOT, 'features/bookshelf/ui/BookshelfScene.ets'), 'utf8');
  const optionGroup = fs.readFileSync(path.join(ETS_ROOT, 'ui/controls/ReaderOptionGroup.ets'), 'utf8');
  const localBookDetail = fs.readFileSync(path.join(ETS_ROOT, 'features/reading/ui/LocalBookDetail.ets'), 'utf8');
  const localBookDetailModel = fs.readFileSync(path.join(ETS_ROOT, 'features/reading/ui/LocalBookDetailModel.ets'), 'utf8');
  const actionMenuSurface = fs.readFileSync(path.join(ETS_ROOT, 'ui/surfaces/ReaderActionMenuSurface.ets'), 'utf8');
  return { uiText, bookshelfScene, optionGroup, localBookDetail, localBookDetailModel, actionMenuSurface };
}

function hasUiIdBinding(
  id: string,
  ctx: {
    uiText: string;
    bookshelfScene: string;
    optionGroup: string;
    localBookDetail: string;
    localBookDetailModel: string;
    actionMenuSurface: string;
  },
): boolean {
  // Bookshelf toolbar uses `${this.idPrefix}-cover` / `-list`, and ReaderOptionGroup builds `${this.idPrefix}-${choice.id}`.
  if (id === 'reader-bookshelf-view-cover' || id === 'reader-bookshelf-view-list') {
    const choice = id.slice('reader-bookshelf-view-'.length);
    return /idPrefix:\s*'reader-bookshelf-view'/.test(ctx.bookshelfScene) &&
      (ctx.bookshelfScene.includes(`\`\${this.idPrefix}-${choice}\``) ||
        (new RegExp(`id:\\s*'${escapeRegExp(choice)}'`).test(ctx.bookshelfScene) &&
          ctx.optionGroup.includes('`${this.idPrefix}-${choice.id}`')));
  }
  if (id === 'reader-bookshelf-filter-source-all' || id === 'reader-bookshelf-filter-source-local') {
    const choice = id.slice('reader-bookshelf-filter-source-'.length);
    return new RegExp(`id:\\s*'${escapeRegExp(choice)}'`).test(ctx.bookshelfScene) &&
      /idPrefix:\s*`reader-bookshelf-filter-\$\{(?:\$\$\.)?axis\}`/.test(ctx.bookshelfScene) &&
      ctx.optionGroup.includes('`${this.idPrefix}-${choice.id}`');
  }
  if (id === 'reader-detail-share-book' || id === 'reader-detail-share-copy' || id === 'reader-detail-share-file') {
    const actionId = id.slice('reader-detail-'.length);
    return ctx.localBookDetail.includes("actionIdPrefix: 'reader-detail-'") &&
      new RegExp(`new ReaderMenuActionView\\('${escapeRegExp(actionId)}'`).test(ctx.localBookDetailModel) &&
      ctx.actionMenuSurface.includes('this.actionIdPrefix + id');
  }
  if (id === 'reader-source-v9-open-groups') {
    const actionId = id.slice('reader-source-'.length);
    return ctx.uiText.includes("actionIdPrefix: 'reader-source-'") &&
      new RegExp(`new ReaderMenuActionView\\('${escapeRegExp(actionId)}'`).test(ctx.uiText) &&
      ctx.actionMenuSurface.includes('this.actionIdPrefix + id');
  }

  if (id.startsWith('reader-download:sheet-action:')) {
    const actionId = id.slice('reader-download:sheet-action:'.length);
    return ctx.uiText.includes("actionIdPrefix: 'reader-download:sheet-action:'") &&
      new RegExp(`new ReaderMenuActionView\\(\\s*'${escapeRegExp(actionId)}'`).test(ctx.uiText) &&
      ctx.actionMenuSurface.includes('this.actionIdPrefix + id');
  }

  if (new RegExp(`['"\`]${escapeRegExp(id)}['"\`]`).test(ctx.uiText)) {
    return true;
  }
  const symbol = VERIFIED_SYMBOL_BINDINGS.get(id);
  if (symbol !== undefined && new RegExp(`\\b${escapeRegExp(symbol)}\\b`).test(ctx.uiText)) {
    return true;
  }
  return VERIFIED_DYNAMIC_PREFIXES.some(prefix => id.startsWith(prefix) && ctx.uiText.includes(prefix));
}

test('VM journey fixed UI IDs resolve to real ETS UI bindings (excluding Batch 4 allowlist)', () => {
  const casesSource = fs.readFileSync(CASES_PATH, 'utf8');
  const fixedIds = extractFixedJourneyIds(casesSource);
  assert.ok(fixedIds.length > 0, 'Expected fixed UI IDs in vm-journey-cases.mjs');

  const ctx = loadUiBindingContext();
  const missing = fixedIds.filter(id => !TODO_BATCH4_ALLOWLIST.has(id) && !hasUiIdBinding(id, ctx));
  assert.deepEqual(
    missing,
    [],
    `Unbound VM journey UI IDs in entry/src/main/ets: ${missing.join(', ')}`,
  );
});

test('TODO_BATCH4_ALLOWLIST contains only currently unbound IDs', () => {
  const ctx = loadUiBindingContext();
  const resolved = [...TODO_BATCH4_ALLOWLIST].filter(id => hasUiIdBinding(id, ctx));
  assert.deepEqual(
    resolved,
    [],
    `Remove resolved IDs from TODO_BATCH4_ALLOWLIST: ${resolved.join(', ')}`,
  );
});
