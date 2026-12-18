import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FEATURE_DOMAINS = new Map([
  ['bookshelf', {
    hostDomains: ['bookshelf', 'contracts', 'search', 'detail-reading', 'downloads', 'navigation-geometry', 'settings-sync-rss', 'source-management'],
    vmJourneys: ['J1', 'J2', 'J3', 'J14'],
  }],
  ['discover', { hostDomains: ['search', 'bookshelf'], vmJourneys: ['J7', 'J8'] }],
  ['downloads', { hostDomains: ['contracts', 'delivery', 'detail-reading', 'downloads', 'manga', 'navigation-geometry', 'settings-sync-rss'], vmJourneys: ['J5'] }],
  ['manga', {
    hostDomains: ['delivery', 'manga', 'detail-reading', 'source-management', 'source-switch', 'downloads', 'navigation-geometry'],
    vmJourneys: ['J6'],
  }],
  ['reading', {
    hostDomains: ['delivery', 'detail-reading', 'bookshelf', 'contracts', 'manga', 'downloads', 'source-management', 'source-switch', 'settings-sync-rss', 'navigation-geometry'],
    vmJourneys: ['J2', 'J4', 'J6', 'J8', 'J9', 'J10', 'J11', 'J12', 'J14'],
  }],
  ['search', {
    hostDomains: ['delivery', 'search', 'bookshelf', 'contracts', 'detail-reading', 'source-switch', 'navigation-geometry'],
    vmJourneys: ['J2', 'J3', 'J6', 'J8'],
  }],
  ['settings', { hostDomains: ['delivery', 'detail-reading', 'settings-sync-rss', 'source-management', 'navigation-geometry'], vmJourneys: ['J7', 'J8', 'J11', 'J12', 'J14'] }],
  ['source', {
    hostDomains: ['bookshelf', 'contracts', 'detail-reading', 'navigation-geometry', 'search', 'settings-sync-rss', 'source-management', 'source-switch'],
    vmJourneys: ['J2', 'J6', 'J7', 'J12', 'J13'],
  }],
  ['sync', { hostDomains: ['detail-reading', 'settings-sync-rss', 'source-management'], vmJourneys: ['J7', 'J8', 'J14'] }],
]);

export const SCANNER_INSTANTIATION_LIMIT = 300;
export const SCANNER_PASS_LIMIT = 1000;
export const SCANNER_TRUNCATION_SPECIFIER = '[scanner-analysis-truncated]';

export function normalizeRepoPath(filePath) {
  return String(filePath).replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isHostDocument(filePath) {
  const rel = normalizeRepoPath(filePath);
  return rel.endsWith('.md') || rel.startsWith('docs/') || rel.startsWith('.reader-artifacts/');
}

export function domainOfHostTest(testFile) {
  const match = /^tests\/([^/]+)\//.exec(normalizeRepoPath(testFile));
  if (!match || match[1] === 'helpers') return undefined;
  return match[1];
}

export function listHostTestsByDomain(rootDir) {
  const testsRoot = join(rootDir, 'tests');
  if (!existsSync(testsRoot)) return new Map();
  const entries = readdirSync(testsRoot, { withFileTypes: true });
  return new Map(
    entries
      .filter(entry => entry.isDirectory() && entry.name !== 'helpers')
      .map(entry => [
        entry.name,
        readdirSync(join(testsRoot, entry.name))
          .filter(name => name.endsWith('.test.ts'))
          .sort()
          .map(name => `tests/${entry.name}/${name}`),
      ])
      .filter(([, files]) => files.length > 0)
      .sort(([left], [right]) => left.localeCompare(right)),
  );
}

/**
 * Strip JS/TS/ArkTS comments while keeping string and template literals intact
 * so module specifiers and path literals remain scannable.
 */
function stripCommentsPreservingStrings(source) {
  if (!source.includes('//') && !source.includes('/*')) return source;
  const out = [];
  let copyFrom = 0;
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = i + 1 < source.length ? source[i + 1] : '';
    if (ch === '/' && next === '/') {
      if (i > copyFrom) out.push(source.slice(copyFrom, i));
      const nl = source.indexOf('\n', i + 2);
      i = nl === -1 ? source.length : nl;
      out.push(' ');
      copyFrom = i;
      continue;
    }
    if (ch === '/' && next === '*') {
      if (i > copyFrom) out.push(source.slice(copyFrom, i));
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? source.length : end + 2;
      const chunk = source.slice(i, stop);
      out.push(chunk.includes('\n') ? chunk.replace(/[^\n]/g, ' ') : ' ');
      i = stop;
      copyFrom = i;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      const quote = ch;
      i += 1;
      while (i < source.length) {
        const sc = source[i];
        i += 1;
        if (sc === '\\') {
          i += 1;
          continue;
        }
        if (sc === quote) break;
      }
      continue;
    }
    i += 1;
  }
  if (copyFrom === 0) return source;
  if (copyFrom < source.length) out.push(source.slice(copyFrom));
  return out.join('');
}

function isTypeOnlySpecifier(part) {
  return /^type\s+[A-Za-z_$]/.test(part) && !/^type\s+as\s+[A-Za-z_$][A-Za-z0-9_$]*$/.test(part);
}

function isTypeOnlyImportClause(rawClause) {
  const clause = rawClause.replace(/\s+/g, ' ').trim();
  if (/^type(?:\s+\*|\s*\{|\s+[A-Za-z_$])/.test(clause)) return true;
  if (clause.startsWith('{') && clause.endsWith('}')) {
    const parts = clause.slice(1, -1).split(',').map(part => part.trim()).filter(Boolean);
    return parts.length > 0 && parts.every(isTypeOnlySpecifier);
  }
  return false;
}

function isTypeOnlyExportClause(rawClause) {
  const clause = rawClause.replace(/\s+/g, ' ').trim();
  if (/^type\b/.test(clause)) return true;
  if (clause.startsWith('{') && clause.endsWith('}')) {
    const parts = clause.slice(1, -1).split(',').map(part => part.trim()).filter(Boolean);
    return parts.length > 0 && parts.every(isTypeOnlySpecifier);
  }
  return false;
}

function isRegularFile(rootDir, relPath) {
  const full = join(rootDir, relPath);
  if (!existsSync(full)) return false;
  try {
    return statSync(full).isFile();
  } catch {
    return false;
  }
}

function collectRelativeTargets(rootDir, fromRel, specifier, targets, includeMissing) {
  if (!specifier.startsWith('.')) return;
  const cleanSpec = specifier.split(/[?#]/)[0];
  const base = posix.normalize(posix.join(posix.dirname(fromRel), cleanSpec));
  if (base.startsWith('..')) return;
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.ets`,
    `${base}.mts`,
    `${base}.mjs`,
    `${base}.cjs`,
    `${base}.js`,
    `${base}/index.ts`,
    `${base}/index.ets`,
    `${base}/index.mjs`,
  ];
  // --no-renames supplies deleted paths even though HEAD can no longer
  // resolve them. Keep the literal or the missing extensionless candidates
  // up to the current match, including a removed higher-priority module.
  const directory = cleanSpec.endsWith('/') || ['.', '..'].includes(posix.basename(cleanSpec));
  const extensionless = !posix.extname(base);
  if (includeMissing && !directory && !extensionless) targets.add(base);
  for (const candidate of candidates) {
    const exists = isRegularFile(rootDir, candidate);
    if (exists || (includeMissing && !directory && extensionless && candidate !== base)) targets.add(candidate);
    if (exists) break;
  }
}

const IDENT = '[A-Za-z_$][A-Za-z0-9_$]*';
const NAMED_CLAUSE = '\\{[^;{}]*\\}';
const NAMESPACE_CLAUSE = `\\*\\s+as\\s+${IDENT}`;
const IMPORT_CLAUSE = `(?:(?:type|lazy)\\s+)?(?:${IDENT}(?:\\s*,\\s*(?:${NAMESPACE_CLAUSE}|${NAMED_CLAUSE}))?|${NAMESPACE_CLAUSE}|${NAMED_CLAUSE})`;
const EXPORT_CLAUSE = `(?:type\\s+)?(?:\\*(?:\\s+as\\s+${IDENT})?|${NAMED_CLAUSE})`;
const IMPORT_FROM_RE = new RegExp(`(?:^|[\\n;])[ \\t]*import\\s+(${IMPORT_CLAUSE})\\s*\\bfrom\\s+['"]([^'"]+)['"]`, 'g');
const EXPORT_FROM_RE = new RegExp(`(?:^|[\\n;])[ \\t]*export\\s+(${EXPORT_CLAUSE})\\s*\\bfrom\\s+['"]([^'"]+)['"]`, 'g');
const SIDE_EFFECT_IMPORT_RE = /(?:^|[\n;])[ \t]*import\s+['"]([^'"]+)['"]/g;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*(['"`])([^'"`]+)\1\s*,?\s*\)/gd;
const NEW_URL_RE = /\bnew\s+URL\s*\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g;

function typeAwareDynamicView(relPath, cleaned) {
  if (!/\.(?:ts|mts|cts)$/.test(relPath)) return null;
  try {
    const stripped = stripTypeScriptTypes(cleaned, { mode: 'strip' });
    return stripped.length === cleaned.length ? stripped : null;
  } catch {
    return null;
  }
}

export function extractDirectModuleImports(rootDir, relPath, sourceText, { includeMissing = false } = {}) {
  const cleaned = stripCommentsPreservingStrings(sourceText);
  const literalInteriors = collectLiteralInteriorRanges(cleaned);
  const insideLiteral = (index) => indexInsideRanges(literalInteriors, index);
  const resolved = new Set();

  for (const [re, isExport] of [[IMPORT_FROM_RE, false], [EXPORT_FROM_RE, true]]) {
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(cleaned)) !== null) {
      const keywordOffset = match[0].indexOf(isExport ? 'export' : 'import');
      if (keywordOffset !== -1 && insideLiteral(match.index + keywordOffset)) continue;
      const clause = match[1];
      const spec = match[2];
      if (isExport ? isTypeOnlyExportClause(clause) : isTypeOnlyImportClause(clause)) continue;
      collectRelativeTargets(rootDir, relPath, spec, resolved, includeMissing);
    }
  }
  for (const re of [SIDE_EFFECT_IMPORT_RE, NEW_URL_RE]) {
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(cleaned)) !== null) {
      if (insideLiteral(match.index)) continue;
      collectRelativeTargets(rootDir, relPath, match[1], resolved, includeMissing);
    }
  }
  const dynamicMatches = [];
  for (const match of cleaned.matchAll(DYNAMIC_IMPORT_RE)) {
    if (insideLiteral(match.index)) continue;
    const prev = match.index > 0 ? cleaned[match.index - 1] : '';
    const spread = prev === '.' && cleaned.slice(Math.max(0, match.index - 3), match.index) === '...';
    if ((prev === '.' && !spread) || /[A-Za-z0-9_$]/.test(prev)) continue;
    if (match[1] === '`' && match[2].includes('${')) continue;
    dynamicMatches.push(match);
  }
  if (dynamicMatches.length > 0) {
    const stripped = typeAwareDynamicView(relPath, cleaned);
    for (const match of dynamicMatches) {
      if (stripped !== null && stripped.slice(match.index, match.index + 6) !== 'import') continue;
      collectRelativeTargets(rootDir, relPath, match[2], resolved, includeMissing);
    }
  }
  return [...resolved].sort();
}

function extractExplicitFileReferences(rootDir, relPath, sourceText) {
  const cleaned = stripCommentsPreservingStrings(sourceText);
  const literalInteriors = collectLiteralInteriorRanges(cleaned);
  const insideLiteral = (index) => indexInsideRanges(literalInteriors, index);
  const tokens = lexSource(cleaned);
  const tokenIndexByStart = new Map();
  for (let idx = 0; idx < tokens.length; idx += 1) tokenIndexByStart.set(tokens[idx].start, idx);
  // Module specifiers are value edges only when extractDirectModuleImports keeps them.
  // Type-only clauses and type-position import() queries must not become fs-read edges.
  const isModuleSpecifier = (index) => {
    const idx = tokenIndexByStart.get(index);
    if (idx === undefined) return false;
    const tok = tokens[idx];
    if (tok.type !== 'str' && tok.type !== 'template') return false;
    const prev = tokens[idx - 1];
    if (!prev) return false;
    if (prev.type === 'id' && (prev.value === 'from' || prev.value === 'import')) return true;
    if (prev.type === 'punct' && prev.value === '(') {
      const before = tokens[idx - 2];
      if (before && before.type === 'id' && before.value === 'import') return true;
    }
    return false;
  };
  const refs = new Set();

  const tryAdd = (candidate) => {
    const norm = posix.normalize(candidate);
    if (!norm.startsWith('..')) refs.add(norm);
  };

  // Relative paths inside repo (e.g. '../../entry/src/main/ets/...' or '../contracts/rpc-projections.json').
  const relLitRe = /['"`](\.\.?\/[^'"`\s$]+(?:\.(?:ets|ts|mts|mjs|cjs|js|json|svg|png))?)['"`]/g;
  for (const match of cleaned.matchAll(relLitRe)) {
    if (insideLiteral(match.index) || isModuleSpecifier(match.index)) continue;
    // Runtime imports above handle extension inference. A literal file
    // read cannot fall back to other extensions when its target disappears.
    collectRelativeTargets(rootDir, relPath, match[1], refs, Boolean(posix.extname(match[1])));
  }

  // Repo-root or entry/src/main/ets-relative path literals used by fs.readFileSync helpers.
  const repoLitRe = /['"`]((?:entry\/src\/main\/(?:ets|resources)|scripts|tools|\.github\/workflows)\/[A-Za-z0-9_./-]+\.(?:ets|ts|mts|mjs|cjs|js|json|sh|ya?ml|svg|png))['"`]/g;
  for (const match of cleaned.matchAll(repoLitRe)) {
    if (insideLiteral(match.index) || isModuleSpecifier(match.index)) continue;
    tryAdd(match[1]);
  }

  const etsSubLitRe = /['"`]((?:app|backup|common|entryability|features|pages|platform|ui)\/[A-Za-z0-9_./-]+\.(?:ets|ts))['"`]/g;
  for (const match of cleaned.matchAll(etsSubLitRe)) {
    if (insideLiteral(match.index) || isModuleSpecifier(match.index)) continue;
    tryAdd(`entry/src/main/ets/${match[1]}`);
  }

  // Template dir prefixes paired with standalone filenames in the same test file (e.g. `features/search/ui/${file}`).
  const templatePrefixes = [...cleaned.matchAll(/`((?:app|backup|common|entryability|features|pages|platform|ui)\/[A-Za-z0-9_./-]*\/)\$\{[^}]+\}`/g)]
    .filter(match => !insideLiteral(match.index) && !isModuleSpecifier(match.index))
    .map(match => `entry/src/main/ets/${match[1]}`);
  if (templatePrefixes.length > 0) {
    const fileNames = [...cleaned.matchAll(/['"]([A-Za-z0-9_.-]+\.(?:ets|ts))['"]/g)]
      .filter(match => !insideLiteral(match.index) && !isModuleSpecifier(match.index))
      .map(match => match[1]);
    for (const prefix of templatePrefixes) {
      for (const fileName of fileNames) {
        tryAdd(`${prefix}${fileName}`);
      }
    }
  }

  return [...refs].sort();
}

const TEST_RUNNER_INFRA_SCRIPTS = new Set([
  'scripts/test-host.mjs',
  'scripts/lib/host-test-selection.mjs',
]);

// ---------------------------------------------------------------------------
// Static directory-root evaluator for scanner scope detection.
//
// A tiny tokenizer and expression evaluator follow local bindings, imports and
// aliases so directory reads are only counted when their first argument
// resolves to an actual repository directory root. Comments, string/template
// text and unrelated file operations never produce directory dependencies.
// ---------------------------------------------------------------------------

const V_UNKNOWN = Object.freeze({ kind: 'unknown' });
const V_EXTERNAL = Object.freeze({ kind: 'external' });

function normalizeRelPath(value) {
  let norm = posix.normalize(String(value).replace(/\\/g, '/'));
  if (norm === '.' || norm === './') norm = '';
  while (norm.startsWith('./')) norm = norm.slice(2);
  norm = norm.replace(/\/+$/, '');
  return norm;
}

function canStartRegexAfter(prev) {
  if (!prev) return true;
  if (prev.type === 'punct') return ![')', ']', '}', '++', '--'].includes(prev.value);
  if (prev.type === 'id') {
    return ['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'case', 'do', 'else', 'yield', 'await', 'throw'].includes(prev.value);
  }
  return false;
}

function scanBalancedBrace(source, openIndex) {
  const n = source.length;
  let depth = 0;
  let i = openIndex;
  while (i < n) {
    const ch = source[i];
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      i += 1;
      while (i < n) {
        if (source[i] === '\\') { i += 2; continue; }
        if (source[i] === quote) { i += 1; break; }
        if (source[i] === '\n') break;
        i += 1;
      }
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < n) {
        if (source[i] === '\\') { i += 2; continue; }
        if (source[i] === '`') { i += 1; break; }
        if (source[i] === '$' && source[i + 1] === '{') {
          const close = scanBalancedBrace(source, i + 1);
          i = close === -1 ? n : close + 1;
          continue;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < n && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i = Math.min(n, i + 2);
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

function lexSource(source) {
  const tokens = [];
  const n = source.length;
  let i = 0;
  let prev = null;
  const push = (token) => {
    tokens.push(token);
    prev = token;
  };
  while (i < n) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\v') {
      i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < n && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i = Math.min(n, i + 2);
      continue;
    }
    if (ch === '\'' || ch === '"') {
      const start = i;
      const quote = ch;
      i += 1;
      let value = '';
      while (i < n) {
        const c = source[i];
        if (c === '\\') {
          const next = source[i + 1];
          if (next === undefined) { i += 1; break; }
          if (next === 'n') value += '\n';
          else if (next === 'r') value += '\r';
          else if (next === 't') value += '\t';
          else if (next === '\\') value += '\\';
          else if (next === quote) value += quote;
          else if (next !== '\n') value += next;
          i += 2;
          continue;
        }
        if (c === quote) { i += 1; break; }
        if (c === '\n') break;
        value += c;
        i += 1;
      }
      push({ type: 'str', value, start, end: i });
      continue;
    }
    if (ch === '`') {
      const start = i;
      i += 1;
      const parts = [];
      const exprRanges = [];
      let textStart = i;
      let closed = false;
      while (i < n) {
        const c = source[i];
        if (c === '\\') { i += 2; continue; }
        if (c === '`') {
          parts.push({ kind: 'text', text: source.slice(textStart, i) });
          i += 1;
          closed = true;
          break;
        }
        if (c === '$' && source[i + 1] === '{') {
          parts.push({ kind: 'text', text: source.slice(textStart, i) });
          const exprStart = i + 2;
          const close = scanBalancedBrace(source, i + 1);
          const exprEnd = close === -1 ? n : close;
          exprRanges.push([exprStart, exprEnd]);
          parts.push({ kind: 'expr', source: source.slice(exprStart, exprEnd) });
          i = close === -1 ? n : close + 1;
          textStart = i;
          continue;
        }
        i += 1;
      }
      if (!closed) parts.push({ kind: 'text', text: source.slice(textStart, Math.min(i, n)) });
      push({ type: 'template', parts, exprRanges, start, end: i });
      continue;
    }
    if (ch === '/' && canStartRegexAfter(prev)) {
      const start = i;
      i += 1;
      let inClass = false;
      let closed = false;
      while (i < n) {
        const c = source[i];
        if (c === '\\') { i += 2; continue; }
        if (c === '\n') break;
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) { i += 1; closed = true; break; }
        i += 1;
      }
      if (closed) {
        while (i < n && /[A-Za-z]/.test(source[i])) i += 1;
        push({ type: 'regex', value: source.slice(start, i), start, end: i });
        continue;
      }
      i = start + 1;
      push({ type: 'punct', value: '/', start, end: i });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < n && /[A-Za-z0-9_$]/.test(source[i])) i += 1;
      push({ type: 'id', value: source.slice(start, i), start, end: i });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < n && /[0-9A-Za-z_.]/.test(source[i])) i += 1;
      push({ type: 'num', value: source.slice(start, i), start, end: i });
      continue;
    }
    const three = source.slice(i, i + 3);
    if (three === '===' || three === '!==' || three === '...' || three === '>>>') {
      push({ type: 'punct', value: three, start: i, end: i + 3 });
      i += 3;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (['=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '<<', '>>', '**', '&=', '|=', '^='].includes(two)) {
      push({ type: 'punct', value: two, start: i, end: i + 2 });
      i += 2;
      continue;
    }
    push({ type: 'punct', value: ch, start: i, end: i + 1 });
    i += 1;
  }
  return tokens;
}

function collectLiteralInteriorRanges(text) {
  const ranges = [];
  for (const token of lexSource(text)) {
    if (token.type === 'str') {
      if (token.end - token.start > 2) ranges.push([token.start + 1, token.end - 1]);
    } else if (token.type === 'template') {
      let cursor = token.start + 1;
      for (const [exprStart, exprEnd] of token.exprRanges ?? []) {
        if (exprStart > cursor) ranges.push([cursor, exprStart]);
        cursor = exprEnd + 1;
      }
      if (token.end - 1 > cursor) ranges.push([cursor, token.end - 1]);
    } else if (token.type === 'regex') {
      if (token.end - token.start > 2) ranges.push([token.start + 1, token.end - 1]);
    }
  }
  return ranges;
}

function indexInsideRanges(ranges, index) {
  for (const [start, end] of ranges) {
    if (index >= start && index < end) return true;
  }
  return false;
}

function isFsModuleSpec(spec) {
  return spec === 'node:fs' || spec === 'fs';
}

function isFsPromisesSpec(spec) {
  return spec === 'node:fs/promises' || spec === 'fs/promises';
}

function isPathModuleSpec(spec) {
  return spec === 'node:path' || spec === 'path';
}

function isUrlModuleSpec(spec) {
  return spec === 'node:url' || spec === 'url';
}

function importBindingValue(moduleSpec, name) {
  if (isFsModuleSpec(moduleSpec)) {
    if (name === 'default' || name === '*') return { kind: 'fs', flavor: 'default' };
    if (name === 'promises') return { kind: 'fs', flavor: 'promises' };
    if (name === 'readdir' || name === 'readdirSync' || name === 'opendir' || name === 'opendirSync') return { kind: 'fsFn', name };
    return { kind: 'otherFn' };
  }
  if (isFsPromisesSpec(moduleSpec)) {
    if (name === 'default' || name === '*') return { kind: 'fs', flavor: 'promises' };
    if (name === 'readdir' || name === 'opendir') return { kind: 'fsFn', name };
    return { kind: 'otherFn' };
  }
  if (isPathModuleSpec(moduleSpec)) {
    if (name === 'default' || name === '*') return { kind: 'path', flavor: 'path' };
    if (name === 'posix') return { kind: 'path', flavor: 'posix' };
    if (name === 'win32') return { kind: 'otherFn' };
    if (['join', 'resolve', 'dirname', 'normalize', 'basename', 'extname', 'relative', 'isAbsolute'].includes(name)) return { kind: 'pathFn', name };
    return { kind: 'otherFn' };
  }
  if (isUrlModuleSpec(moduleSpec)) {
    if (name === 'default' || name === '*') return { kind: 'urlNs' };
    if (name === 'fileURLToPath' || name === 'pathToFileURL') return { kind: 'urlFn', name };
    if (name === 'URL') return { kind: 'urlCtor' };
    return { kind: 'otherFn' };
  }
  return { kind: 'otherFn' };
}

function parseImportClause(tokens, start, end, moduleSpec, vars) {
  let i = start;
  if (tokens[i]?.type === 'id' && tokens[i].value === 'type' && tokens[i + 1]?.value !== 'as') return;
  const bindNamed = (importedName, localName) => {
    if (importedName && localName) vars.set(localName, importBindingValue(moduleSpec, importedName));
  };
  while (i < end) {
    const tok = tokens[i];
    if (!tok) break;
    if (tok.type === 'punct' && tok.value === ',') { i += 1; continue; }
    if (tok.type === 'punct' && tok.value === '*') {
      if (tokens[i + 1]?.value === 'as' && tokens[i + 2]?.type === 'id') {
        vars.set(tokens[i + 2].value, importBindingValue(moduleSpec, '*'));
        i += 3;
        continue;
      }
      i += 1;
      continue;
    }
    if (tok.type === 'punct' && tok.value === '{') {
      let j = i + 1;
      let depth = 1;
      let part = [];
      const flush = () => {
        if (part.length === 0) return;
        const p = 0;
        if (part[p]?.type === 'id' && part[p].value === 'type' && part[p + 1]?.value !== 'as') return;
        const imported = part[p]?.type === 'id' ? part[p].value : null;
        let local = imported;
        if (part[p + 1]?.value === 'as' && part[p + 2]?.type === 'id') local = part[p + 2].value;
        bindNamed(imported, local);
      };
      while (j < end) {
        const t = tokens[j];
        if (t.value === '{') depth += 1;
        else if (t.value === '}') {
          depth -= 1;
          if (depth === 0) { flush(); j += 1; break; }
        }
        if (t.value === ',' && depth === 1) { flush(); part = []; j += 1; continue; }
        part.push(t);
        j += 1;
      }
      i = j;
      continue;
    }
    if (tok.type === 'id') {
      vars.set(tok.value, importBindingValue(moduleSpec, 'default'));
      i += 1;
      continue;
    }
    i += 1;
  }
}

function collectImportBindings(tokens) {
  const vars = new Map();
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.type !== 'id' || tok.value !== 'import') continue;
    if (tokens[i - 1] && (tokens[i - 1].value === '.' || tokens[i - 1].value === '?.')) continue;
    if (tokens[i + 1]?.value === '(' || tokens[i + 1]?.value === '.') continue;
    if (tokens[i + 1]?.type === 'str') {
      i += 1;
      continue;
    }
    const clauseStart = i + 1;
    let depth = 0;
    let fromIndex = -1;
    for (let k = clauseStart; k < tokens.length; k += 1) {
      const t = tokens[k];
      if (t.value === '{') depth += 1;
      else if (t.value === '}') depth = Math.max(0, depth - 1);
      if (depth === 0 && t.type === 'id' && t.value === 'from') { fromIndex = k; break; }
      if (depth === 0 && t.value === ';') break;
    }
    if (fromIndex === -1) continue;
    const specTok = tokens[fromIndex + 1];
    if (!specTok || specTok.type !== 'str') continue;
    parseImportClause(tokens, clauseStart, fromIndex, specTok.value, vars);
    i = fromIndex + 1;
  }
  return vars;
}

function makeChildEnv(parent) {
  return { parent: parent ?? null, vars: new Map() };
}

function declareValue(env, name, value) {
  if (env && env.vars && name) env.vars.set(name, value);
}

function assignValue(env, name, value) {
  let scope = env;
  while (scope) {
    if (scope.vars && scope.vars.has(name)) {
      scope.vars.set(name, value);
      return;
    }
    scope = scope.parent;
  }
  if (env && env.vars) env.vars.set(name, value);
}

function lookupValue(ctx, env, name) {
  let scope = env;
  while (scope) {
    if (scope.vars && scope.vars.has(name)) return scope.vars.get(name);
    scope = scope.parent;
  }
  if (name === 'process') return { kind: 'process' };
  if (name === 'URL') return { kind: 'urlCtor' };
  if (name === '__dirname') return { kind: 'abs', rel: normalizeRelPath(posix.dirname(ctx.rel)) };
  if (name === '__filename') return { kind: 'abs', rel: normalizeRelPath(ctx.rel) };
  return V_UNKNOWN;
}

function getPropertyValue(ctx, value, name) {
  if (!value) return V_UNKNOWN;
  if (value.kind === 'external') return V_EXTERNAL;
  if (value.kind === 'fs') {
    if (name === 'promises') return { kind: 'fs', flavor: 'promises' };
    if (name === 'readdir' || name === 'readdirSync' || name === 'opendir' || name === 'opendirSync') return { kind: 'fsFn', name };
    return V_UNKNOWN;
  }
  if (value.kind === 'path') {
    if (name === 'posix') return { kind: 'path', flavor: 'posix' };
    if (name === 'win32') return V_UNKNOWN;
    if (['join', 'resolve', 'dirname', 'normalize', 'basename', 'extname', 'relative', 'isAbsolute'].includes(name)) return { kind: 'pathFn', name };
    return V_UNKNOWN;
  }
  if (value.kind === 'urlNs') {
    if (name === 'fileURLToPath' || name === 'pathToFileURL') return { kind: 'urlFn', name };
    if (name === 'URL') return { kind: 'urlCtor' };
    return V_UNKNOWN;
  }
  if (value.kind === 'url') {
    if (value.external) return V_EXTERNAL;
    if (name === 'href') {
      const result = { kind: 'urlString', rel: value.rel };
      if (value.fromUnknownBase) result.fromUnknownBase = true;
      return result;
    }
    return V_UNKNOWN;
  }
  if (value.kind === 'process') {
    if (name === 'cwd') return { kind: 'processCwd' };
    return V_UNKNOWN;
  }
  if (value.kind === 'importMeta') {
    if (name === 'url') return { kind: 'url', rel: normalizeRelPath(ctx.rel) };
    if (name === 'dirname') return { kind: 'abs', rel: normalizeRelPath(posix.dirname(ctx.rel)) };
    if (name === 'filename') return { kind: 'abs', rel: normalizeRelPath(ctx.rel) };
    return V_UNKNOWN;
  }
  return V_UNKNOWN;
}

function combinePathArgs(args, mode) {
  let anchored = mode === 'resolve';
  let rel = anchored ? '' : null;
  let unknownBase = false;
  for (let idx = 0; idx < args.length; idx += 1) {
    const arg = args[idx] ?? V_UNKNOWN;
    if (!arg) return V_EXTERNAL;
    if (arg.kind === 'external') return V_EXTERNAL;
    if (arg.kind === 'abs') {
      if (mode === 'resolve' || !anchored) {
        rel = arg.rel;
        anchored = true;
        unknownBase = Boolean(arg.fromUnknownBase);
      } else {
        rel = rel === '' ? arg.rel : posix.join(rel ?? '', arg.rel);
      }
      continue;
    }
    if (arg.kind === 'url' || arg.kind === 'urlString') return V_EXTERNAL;
    if (arg.kind === 'str') {
      const piece = arg.value;
      if (piece.startsWith('/')) return V_EXTERNAL;
      if (!anchored) {
        rel = piece;
        anchored = true;
        unknownBase = false;
      } else {
        rel = rel === '' ? piece : posix.join(rel ?? '', piece);
      }
      continue;
    }
    if (arg.kind === 'unknown') {
      if (!anchored) {
        anchored = true;
        rel = '';
        unknownBase = true;
        continue;
      }
      if (mode === 'resolve' && idx === 0 && rel === '' && !unknownBase) {
        unknownBase = true;
        continue;
      }
      return V_EXTERNAL;
    }
    return V_EXTERNAL;
  }
  if (!anchored) {
    rel = '';
    unknownBase = true;
  }
  const norm = normalizeRelPath(rel ?? '');
  if (norm === '..' || norm.startsWith('../')) return V_EXTERNAL;
  const result = { kind: 'abs', rel: norm };
  if (unknownBase) result.fromUnknownBase = true;
  return result;
}

function constructUrl(ctx, args) {
  const specVal = args[0] ?? V_UNKNOWN;
  if (!specVal) return V_EXTERNAL;
  if (specVal.kind === 'external') return V_EXTERNAL;
  if (specVal.kind === 'url' || specVal.kind === 'urlString') {
    if (specVal.external) return V_EXTERNAL;
    const result = { kind: 'url', rel: normalizeRelPath(specVal.rel) };
    if (specVal.fromUnknownBase) result.fromUnknownBase = true;
    return result;
  }
  if (specVal.kind !== 'str') return V_EXTERNAL;
  const spec = specVal.value;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(spec)) return V_EXTERNAL;
  const baseVal = args[1];
  let baseRel = null;
  let baseUnknown = false;
  if (baseVal && (baseVal.kind === 'url' || baseVal.kind === 'urlString')) {
    if (baseVal.external) return V_EXTERNAL;
    baseRel = normalizeRelPath(baseVal.rel);
    baseUnknown = Boolean(baseVal.fromUnknownBase);
  } else if (baseVal && baseVal.kind === 'unknown') {
    baseUnknown = true;
  } else {
    return V_EXTERNAL;
  }
  const cleanSpec = spec.split(/[?#]/)[0];
  if (cleanSpec.startsWith('/')) return V_EXTERNAL;
  if (baseUnknown) {
    const target = normalizeRelPath(cleanSpec);
    if (!target || target === '..' || target.startsWith('../')) return V_EXTERNAL;
    return { kind: 'url', rel: target, fromUnknownBase: true };
  }
  if (cleanSpec === '') return { kind: 'url', rel: baseRel };
  const target = posix.normalize(posix.join(posix.dirname(baseRel), cleanSpec));
  if (target === '..' || target.startsWith('../')) return V_EXTERNAL;
  return { kind: 'url', rel: normalizeRelPath(target) };
}

function evaluatePathFn(name, args) {
  if (name === 'join') return combinePathArgs(args, 'join');
  if (name === 'resolve') return combinePathArgs(args, 'resolve');
  if (name === 'dirname') {
    const arg = args[0] ?? V_UNKNOWN;
    if (arg.kind === 'abs') {
      const result = { kind: 'abs', rel: normalizeRelPath(posix.dirname(arg.rel === '' ? '' : arg.rel)) };
      if (arg.fromUnknownBase) result.fromUnknownBase = true;
      return result;
    }
    if (arg.kind === 'url') {
      if (arg.external) return V_EXTERNAL;
      const result = { kind: 'url', rel: normalizeRelPath(posix.dirname(arg.rel)) };
      if (arg.fromUnknownBase) result.fromUnknownBase = true;
      return result;
    }
    if (arg.kind === 'str') {
      if (arg.value.startsWith('/')) return V_EXTERNAL;
      return { kind: 'abs', rel: normalizeRelPath(posix.dirname(arg.value)) };
    }
    return V_EXTERNAL;
  }
  if (name === 'normalize') {
    const arg = args[0] ?? V_UNKNOWN;
    if (arg.kind === 'abs') {
      const result = { kind: 'abs', rel: normalizeRelPath(arg.rel) };
      if (arg.fromUnknownBase) result.fromUnknownBase = true;
      return result;
    }
    if (arg.kind === 'str') {
      if (arg.value.startsWith('/')) return V_EXTERNAL;
      const norm = normalizeRelPath(arg.value);
      if (norm === '..' || norm.startsWith('../')) return V_EXTERNAL;
      return { kind: 'abs', rel: norm };
    }
    return V_EXTERNAL;
  }
  return V_UNKNOWN;
}

function evaluateUrlFn(name, args) {
  if (name === 'fileURLToPath') {
    const arg = args[0] ?? V_UNKNOWN;
    if ((arg.kind === 'url' || arg.kind === 'urlString') && !arg.external) {
      const result = { kind: 'abs', rel: normalizeRelPath(arg.rel) };
      if (arg.fromUnknownBase) result.fromUnknownBase = true;
      return result;
    }
    return V_EXTERNAL;
  }
  if (name === 'pathToFileURL') {
    const arg = args[0] ?? V_UNKNOWN;
    if (arg.kind === 'abs') {
      if (arg.rel === '..' || arg.rel.startsWith('../')) return V_EXTERNAL;
      const result = { kind: 'url', rel: normalizeRelPath(arg.rel) };
      if (arg.fromUnknownBase) result.fromUnknownBase = true;
      return result;
    }
    if (arg.kind === 'str') {
      if (arg.value.startsWith('/')) return V_EXTERNAL;
      const norm = normalizeRelPath(arg.value);
      if (norm === '..' || norm.startsWith('../')) return V_EXTERNAL;
      return { kind: 'url', rel: norm, fromUnknownBase: true };
    }
    return V_EXTERNAL;
  }
  return V_UNKNOWN;
}

function eventRepoPath(value) {
  if (!value) return null;
  if (value.kind === 'abs') {
    const norm = normalizeRelPath(value.rel);
    return norm === '..' || norm.startsWith('../') ? null : norm;
  }
  if (value.kind === 'url' || value.kind === 'urlString') {
    if (value.external) return null;
    const norm = normalizeRelPath(value.rel);
    return norm === '..' || norm.startsWith('../') ? null : norm;
  }
  if (value.kind === 'str') {
    const raw = value.value.split(/[?#]/)[0];
    if (raw.startsWith('/')) return null;
    const norm = normalizeRelPath(raw);
    if (norm === '..' || norm.startsWith('../')) return null;
    return norm;
  }
  if (value.kind === 'unknown') return '';
  return null;
}

function findMatching(tokens, openIndex, end, open, close) {
  let depth = 0;
  for (let j = openIndex; j < end; j += 1) {
    const v = tokens[j].value;
    if (v === open) depth += 1;
    else if (v === close) {
      depth -= 1;
      if (depth === 0) return j;
    }
  }
  return -1;
}

function skipAngleGroup(tokens, i, end) {
  if (tokens[i]?.value !== '<') return i;
  let depth = 0;
  let j = i;
  while (j < end) {
    const v = tokens[j].value;
    if (v === '<') depth += 1;
    else if (v === '>') {
      depth -= 1;
      if (depth === 0) return j + 1;
    } else if (v === '>>') {
      depth -= 2;
      if (depth <= 0) return j + 1;
    } else if (v === '>>>') {
      depth -= 3;
      if (depth <= 0) return j + 1;
    }
    j += 1;
  }
  return i;
}

function skipTypeExpression(tokens, i, end) {
  let j = i;
  let depth = 0;
  while (j < end) {
    const t = tokens[j];
    if (t.type === 'punct') {
      if (t.value === '(' || t.value === '[' || t.value === '{' || t.value === '<') depth += 1;
      else if (t.value === ')' || t.value === ']' || t.value === '}' || t.value === '>') {
        if (depth === 0) break;
        depth -= 1;
      } else if (t.value === '>>') {
        if (depth === 0) break;
        depth = Math.max(0, depth - 2);
      } else if (t.value === '>>>') {
        if (depth === 0) break;
        depth = Math.max(0, depth - 3);
      } else if (depth === 0 && [',', ';', '=', '&&', '||', '??', '?', ':', '==', '!=', '===', '!==', '+', '-', '*', '/'].includes(t.value)) {
        break;
      }
    }
    j += 1;
  }
  return Math.max(j, i);
}

function skipTypeUntilDelimiter(tokens, i, end, forHeader) {
  let j = i;
  let depth = 0;
  while (j < end) {
    const t = tokens[j];
    if (t.type === 'punct') {
      if (t.value === '(' || t.value === '[' || t.value === '{' || t.value === '<') depth += 1;
      else if (t.value === ')' || t.value === ']' || t.value === '}' || t.value === '>') {
        if (depth === 0) return j;
        depth -= 1;
      } else if (t.value === '>>') {
        if (depth === 0) return j;
        depth = Math.max(0, depth - 2);
      } else if (t.value === '>>>') {
        if (depth === 0) return j;
        depth = Math.max(0, depth - 3);
      } else if (depth === 0 && (t.value === '=' || t.value === ',' || t.value === ';')) {
        return j;
      }
    } else if (t.type === 'id' && depth === 0 && forHeader && (t.value === 'of' || t.value === 'in')) {
      return j;
    }
    j += 1;
  }
  return j;
}

function skipReturnType(tokens, j, end, stopAtArrow = false) {
  let depth = 0;
  while (j < end) {
    const t = tokens[j];
    if (t.value === '(' || t.value === '[' || t.value === '<') { depth += 1; j += 1; continue; }
    if (t.value === ')' || t.value === ']' || t.value === '>') {
      if (depth > 0) depth -= 1;
      j += 1;
      continue;
    }
    if (t.value === '>>') { depth = Math.max(0, depth - 2); j += 1; continue; }
    if (t.value === '>>>') { depth = Math.max(0, depth - 3); j += 1; continue; }
    if (depth === 0) {
      if (stopAtArrow && t.value === '=>') return j;
      if (!stopAtArrow && t.value === '{') {
        const prev = tokens[j - 1];
        const prevVal = prev ? prev.value : '';
        const typeBrace = Boolean(prev) && ((prev.type === 'punct' && [':', '|', '&', '<', '(', ',', '=>'].includes(prevVal)) || (prev.type === 'id' && ['keyof', 'typeof', 'readonly', 'extends', 'infer'].includes(prevVal)));
        if (typeBrace) {
          const close = findMatching(tokens, j, end, '{', '}');
          j = close === -1 ? end : close + 1;
          continue;
        }
        return j;
      }
      if (t.value === ';') return j;
    }
    j += 1;
  }
  return j;
}

function findArrowExpressionEnd(tokens, start, end) {
  let depth = 0;
  for (let j = start; j < end; j += 1) {
    const t = tokens[j];
    if (t.type !== 'punct') continue;
    if (t.value === '(' || t.value === '[' || t.value === '{') { depth += 1; continue; }
    if (t.value === ')' || t.value === ']' || t.value === '}') {
      if (depth === 0) return j;
      depth -= 1;
      continue;
    }
    if (depth === 0 && (t.value === ',' || t.value === ';')) return j;
  }
  return end;
}

function parseParams(tokens, start, end) {
  const params = [];
  if (start >= end) return params;
  const parts = [];
  let depth = 0;
  let angle = 0;
  let partStart = start;
  for (let j = start; j < end; j += 1) {
    const t = tokens[j];
    if (t.value === '(' || t.value === '[' || t.value === '{') depth += 1;
    else if (t.value === ')' || t.value === ']' || t.value === '}') depth = Math.max(0, depth - 1);
    else if (t.value === '<') angle += 1;
    else if (t.value === '>') angle = Math.max(0, angle - 1);
    else if (t.value === '>>') angle = Math.max(0, angle - 2);
    else if (t.value === '>>>') angle = Math.max(0, angle - 3);
    else if (t.value === ',' && depth === 0 && angle === 0) {
      parts.push([partStart, j]);
      partStart = j + 1;
    }
  }
  parts.push([partStart, end]);
  for (const [s, e] of parts) {
    if (s >= e) continue;
    let p = s;
    if (tokens[p]?.value === '...') p += 1;
    while (p + 1 < e && tokens[p]?.type === 'id' && ['public', 'private', 'protected', 'readonly', 'override'].includes(tokens[p].value) && tokens[p + 1]?.value !== ':' && tokens[p + 1]?.value !== '=') {
      p += 1;
    }
    let name = null;
    let defaultRange = null;
    if (tokens[p]?.type === 'id') {
      name = tokens[p].value;
      p += 1;
    } else if (tokens[p]?.value === '{' || tokens[p]?.value === '[') {
      const open = tokens[p].value;
      const close = findMatching(tokens, p, e, open, open === '{' ? '}' : ']');
      p = close === -1 ? p + 1 : close + 1;
    } else {
      p += 1;
    }
    let d = 0;
    let a = 0;
    for (let j = p; j < e; j += 1) {
      const t = tokens[j];
      if (t.value === '(' || t.value === '[' || t.value === '{') d += 1;
      else if (t.value === ')' || t.value === ']' || t.value === '}') d = Math.max(0, d - 1);
      else if (t.value === '<') a += 1;
      else if (t.value === '>') a = Math.max(0, a - 1);
      else if (t.value === '>>') a = Math.max(0, a - 2);
      else if (t.value === '>>>') a = Math.max(0, a - 3);
      else if (t.value === '=' && d === 0 && a === 0) {
        defaultRange = [j + 1, e];
        break;
      }
    }
    params.push({ name, defaultRange });
  }
  return params;
}

function createFunctionDef(ctx, spec, closureEnv) {
  return {
    id: ctx.nextFunctionId++,
    name: spec.name ?? null,
    params: spec.params,
    bodyStart: spec.bodyStart,
    bodyEnd: spec.bodyEnd,
    bodyIsBlock: spec.bodyIsBlock,
    closureEnv,
  };
}

function describeValue(value) {
  if (!value) return 'none';
  switch (value.kind) {
    case 'str': return `s:${value.value.slice(0, 64)}`;
    case 'abs': return `a:${value.rel}:${value.fromUnknownBase ? 'u' : 'k'}`;
    case 'url': return `u:${value.external ? 'x' : value.rel}:${value.fromUnknownBase ? 'u' : 'k'}`;
    case 'urlString': return `h:${value.external ? 'x' : value.rel}:${value.fromUnknownBase ? 'u' : 'k'}`;
    case 'array': return `arr:${value.items.map(describeValue).join(',')}`;
    case 'localFn': return `fn:${value.def?.id}`;
    default: return value.kind;
  }
}

function computeScansTs(ctx, def, env) {
  const tokens = ctx.rootTokens ?? ctx.tokens;
  const start = def ? def.bodyStart : 0;
  const end = def ? def.bodyEnd : tokens.length;
  let hasEndsWith = false;
  let scansTs = false;
  for (let i = start; i < end; i += 1) {
    const t = tokens[i];
    if (t.type !== 'id' || t.value !== 'endsWith') continue;
    hasEndsWith = true;
    const open = tokens[i + 1];
    const arg = tokens[i + 2];
    const close = tokens[i + 3];
    if (!open || !arg || !close || open.value !== '(' || close.value !== ')') continue;
    let literal = null;
    if (arg.type === 'str') literal = arg.value;
    else if (arg.type === 'template' && (arg.exprRanges?.length ?? 0) === 0) literal = (arg.parts ?? []).map(part => part.text ?? '').join('');
    if (literal === '.ts') { scansTs = true; break; }
  }
  if (!scansTs) {
    for (let i = start; i < end; i += 1) {
      if (tokens[i].value !== '[') continue;
      const close = findMatching(tokens, i, end, '[', ']');
      if (close === -1) continue;
      let hasTs = false;
      let hasEts = false;
      for (let k = i + 1; k < close; k += 1) {
        const t = tokens[k];
        let literal = null;
        if (t.type === 'str') literal = t.value;
        else if (t.type === 'template' && (t.exprRanges?.length ?? 0) === 0) literal = (t.parts ?? []).map(part => part.text ?? '').join('');
        if (literal === '.ts') hasTs = true;
        else if (literal === '.ets') hasEts = true;
      }
      if (hasTs && hasEts) { scansTs = true; break; }
    }
  }
  if (!scansTs && hasEndsWith && env) {
    let scope = env;
    while (scope && scope !== ctx.moduleEnv) {
      for (const value of scope.vars.values()) {
        if (value && value.kind === 'array' && value.items.some(item => item && item.kind === 'str' && item.value === '.ts')) {
          scansTs = true;
          break;
        }
      }
      if (scansTs) break;
      scope = scope.parent;
    }
  }
  return scansTs;
}

function recordReadEvent(ctx, value, env) {
  const path = eventRepoPath(value);
  if (path === null) return;
  if (path === 'entry/src/main/ets') {
    const scansTs = computeScansTs(ctx, ctx.currentFunctionDef, env);
    ctx.scopes.add(scansTs ? 'ets-all' : 'ets-ets');
    return;
  }
  if (path === 'tests') { ctx.scopes.add('tests-all'); return; }
  if (path === 'entry/src/main/resources/base/media') { ctx.scopes.add('media-dir'); return; }
  if (path === '.github/workflows') { ctx.scopes.add('workflows-dir'); return; }
  if (path === 'scripts/lib') { ctx.scopes.add('scripts-lib-inventory'); return; }
}

function callValue(ctx, callee, args, env) {
  if (!callee) return V_EXTERNAL;
  if (callee.kind === 'fsFn') {
    recordReadEvent(ctx, args[0] ?? V_UNKNOWN, env);
    return V_UNKNOWN;
  }
  if (callee.kind === 'pathFn') return evaluatePathFn(callee.name, args);
  if (callee.kind === 'urlFn') return evaluateUrlFn(callee.name, args);
  if (callee.kind === 'urlCtor') return constructUrl(ctx, args);
  if (callee.kind === 'processCwd') return { kind: 'abs', rel: '' };
  if (callee.kind === 'localFn') {
    ctx.pending.push({ def: callee.def, args });
    return V_UNKNOWN;
  }
  // An unrecognized callee or a non-directory fs/path helper yields an opaque value,
  // not a known external one, so downstream path joins stay explicitly unresolved.
  if (callee.kind === 'unknown' || callee.kind === 'otherFn') return V_UNKNOWN;
  return V_EXTERNAL;
}

function parseTemplateValue(ctx, env, token) {
  const exprRanges = token.exprRanges ?? [];
  if (exprRanges.length === 0) {
    const text = (token.parts ?? []).map(part => part.text ?? '').join('');
    return { kind: 'str', value: text };
  }
  const evaluated = [];
  for (const part of token.parts ?? []) {
    if (part.kind === 'text') {
      evaluated.push({ kind: 'text', text: part.text ?? '' });
    } else {
      const subTokens = lexSource(part.source ?? '');
      const subCtx = { ...ctx, tokens: subTokens };
      const r = parseExpression(subCtx, env, 0, subTokens.length);
      evaluated.push({ kind: 'value', value: r.value });
    }
  }
  let allStatic = true;
  let concat = '';
  for (const part of evaluated) {
    if (part.kind === 'text') concat += part.text;
    else if (part.value && part.value.kind === 'str') concat += part.value.value;
    else allStatic = false;
  }
  if (allStatic) return { kind: 'str', value: concat };
  const firstText = evaluated[0]?.kind === 'text' ? evaluated[0].text : (evaluated[0]?.kind === 'value' && evaluated[0].value?.kind === 'str' ? evaluated[0].value.value : '');
  if (/^\s*(?:data|https?|node):/.test(firstText)) return V_EXTERNAL;
  const firstValueIndex = evaluated.findIndex(part => part.kind === 'value');
  if (firstValueIndex !== -1) {
    const firstValue = evaluated[firstValueIndex].value;
    if (firstValue && firstValue.kind === 'external') return V_EXTERNAL;
    if (firstValue && (firstValue.kind === 'urlString' || firstValue.kind === 'url') && !firstValue.external) {
      let suffix = '';
      let ok = true;
      for (let k = firstValueIndex + 1; k < evaluated.length; k += 1) {
        const part = evaluated[k];
        if (part.kind === 'text') suffix += part.text;
        else if (part.value && part.value.kind === 'str') suffix += part.value.value;
        else { ok = false; break; }
      }
      const prefixOk = evaluated.slice(0, firstValueIndex).every(part => part.kind === 'text' ? part.text === '' : (part.value && part.value.kind === 'str' && part.value.value === ''));
      if (ok && prefixOk) {
        if (suffix === '' || suffix.startsWith('?') || suffix.startsWith('#')) {
          const result = { kind: 'urlString', rel: firstValue.rel };
          if (firstValue.fromUnknownBase) result.fromUnknownBase = true;
          return result;
        }
        return V_UNKNOWN;
      }
    }
    if (firstValue && firstValue.kind === 'abs' && !firstValue.fromUnknownBase) {
      let suffix = '';
      let ok = true;
      for (let k = firstValueIndex + 1; k < evaluated.length; k += 1) {
        const part = evaluated[k];
        if (part.kind === 'text') suffix += part.text;
        else if (part.value && part.value.kind === 'str') suffix += part.value.value;
        else { ok = false; break; }
      }
      const prefixOk = evaluated.slice(0, firstValueIndex).every(part => part.kind === 'text' ? part.text === '' : (part.value && part.value.kind === 'str' && part.value.value === ''));
      if (ok && prefixOk) {
        const joined = normalizeRelPath(posix.join(firstValue.rel, suffix));
        if (joined === '..' || joined.startsWith('../')) return V_EXTERNAL;
        return { kind: 'abs', rel: joined };
      }
    }
  }
  return V_UNKNOWN;
}

function trySkipTypeArguments(tokens, i, end) {
  if (tokens[i]?.value !== '<') return -1;
  let depth = 0;
  let j = i;
  while (j < end) {
    const v = tokens[j].value;
    if (v === '<') depth += 1;
    else if (v === '>') {
      depth -= 1;
      if (depth === 0) { j += 1; break; }
    } else if (v === '>>') {
      depth -= 2;
      if (depth <= 0) { j += 1; break; }
    } else if (v === '>>>') {
      depth -= 3;
      if (depth <= 0) { j += 1; break; }
    } else if (v === ';' || v === '{' || v === '}') {
      return -1;
    }
    j += 1;
  }
  if (depth > 0) return -1;
  return tokens[j]?.value === '(' ? j : -1;
}

function parseArguments(ctx, env, openIndex, end) {
  const tokens = ctx.tokens;
  const args = [];
  let j = openIndex + 1;
  let guard = 0;
  while (j < end && guard < 10000) {
    guard += 1;
    if (tokens[j].value === ')') { j += 1; break; }
    if (tokens[j].value === ',') { j += 1; continue; }
    const start = j;
    if (tokens[j].value === '...') {
      const r = parseExpression(ctx, env, j + 1, end);
      args.push(V_UNKNOWN);
      j = Math.max(r.next, j + 1);
    } else {
      const r = parseExpression(ctx, env, j, end);
      args.push(r.value);
      j = Math.max(r.next, j + 1);
    }
    if (j <= start) j = start + 1;
    let depth = 0;
    while (j < end) {
      const v = tokens[j].value;
      if (v === '(' || v === '[' || v === '{') depth += 1;
      else if (v === ')' || v === ']' || v === '}') {
        if (v === ')' && depth === 0) break;
        depth = Math.max(0, depth - 1);
      } else if (v === ',' && depth === 0) {
        break;
      }
      j += 1;
    }
  }
  return { args, next: j };
}

const BINARY_PRECEDENCE = {
  '??': 1, '||': 2, '&&': 3, '|': 4, '^': 5, '&': 6,
  '==': 7, '!=': 7, '===': 7, '!==': 7,
  '<': 8, '>': 8, '<=': 8, '>=': 8, in: 8, instanceof: 8,
  '<<': 9, '>>': 9, '>>>': 9,
  '+': 10, '-': 10, '*': 11, '/': 11, '%': 11, '**': 12,
};

function parseExpression(ctx, env, index, end, minPrec = 0) {
  const unary = parseUnary(ctx, env, index, end);
  let value = unary.value;
  let i = unary.next;
  let guard = 0;
  while (i < end && guard < 10000) {
    guard += 1;
    const tok = ctx.tokens[i];
    if (!tok) break;
    if (tok.type === 'id' && (tok.value === 'as' || tok.value === 'satisfies')) {
      i = skipTypeExpression(ctx.tokens, i + 1, end);
      continue;
    }
    const op = tok.type === 'id' ? tok.value : (tok.type === 'punct' ? tok.value : null);
    if (op === '?') {
      const cons = parseExpression(ctx, env, i + 1, end);
      let j = cons.next;
      if (j < end && ctx.tokens[j].value === ':') {
        const alt = parseExpression(ctx, env, j + 1, end);
        i = Math.max(alt.next, j + 1);
      } else {
        i = Math.max(j, i + 1);
      }
      value = V_UNKNOWN;
      continue;
    }
    if (op === null || !Object.prototype.hasOwnProperty.call(BINARY_PRECEDENCE, op)) break;
    const prec = BINARY_PRECEDENCE[op];
    if (prec < minPrec) break;
    const rhs = parseExpression(ctx, env, i + 1, end, prec + 1);
    if (op === '+' && value && value.kind === 'str' && rhs.value && rhs.value.kind === 'str') {
      value = { kind: 'str', value: value.value + rhs.value.value };
    } else if (op === '+' && value && value.kind === 'abs' && rhs.value && rhs.value.kind === 'str') {
      const suffix = rhs.value.value;
      if (suffix === '') {
        value = value;
      } else if (suffix.startsWith('/')) {
        const joined = normalizeRelPath(value.rel === '' ? suffix.replace(/^\/+/, '') : `${value.rel}${suffix}`);
        if (joined === '..' || joined.startsWith('../')) {
          value = V_EXTERNAL;
        } else {
          const result = { kind: 'abs', rel: joined };
          if (value.fromUnknownBase) result.fromUnknownBase = true;
          value = result;
        }
      } else {
        value = V_UNKNOWN;
      }
    } else {
      value = V_UNKNOWN;
    }
    i = Math.max(rhs.next, i + 1);
  }
  return { value, next: i };
}

function parseUnary(ctx, env, index, end) {
  const tokens = ctx.tokens;
  let i = index;
  let guard = 0;
  while (i < end && guard < 1000) {
    guard += 1;
    const tok = tokens[i];
    if (tok.type === 'id' && (tok.value === 'await' || tok.value === 'void' || tok.value === 'typeof' || tok.value === 'delete' || tok.value === 'yield')) {
      i += 1;
      continue;
    }
    if (tok.type === 'punct' && (tok.value === '!' || tok.value === '~' || tok.value === '+' || tok.value === '-' || tok.value === '++' || tok.value === '--' || tok.value === '...')) {
      const operand = parseUnary(ctx, env, i + 1, end);
      if (tok.value === '...') return operand;
      return { value: V_UNKNOWN, next: operand.next };
    }
    break;
  }
  if (i >= end) return { value: V_UNKNOWN, next: i };
  return parsePostfix(ctx, env, i, end);
}

function parsePostfix(ctx, env, index, end) {
  const tokens = ctx.tokens;
  const primary = parsePrimary(ctx, env, index, end);
  let value = primary.value;
  let i = primary.next;
  let guard = 0;
  while (i < end && guard < 10000) {
    guard += 1;
    const tok = tokens[i];
    if (tok.type === 'punct' && (tok.value === '.' || tok.value === '?.')) {
      const next = tokens[i + 1];
      if (next && next.type === 'id') {
        value = getPropertyValue(ctx, value, next.value);
        i += 2;
        continue;
      }
      if (next && (next.value === '(' || next.value === '[')) {
        i += 1;
        continue;
      }
      break;
    }
    if (tok.type === 'punct' && tok.value === '<') {
      const afterTypeArgs = trySkipTypeArguments(tokens, i, end);
      if (afterTypeArgs !== -1) { i = afterTypeArgs; continue; }
      break;
    }
    if (tok.type === 'punct' && tok.value === '(') {
      const argRes = parseArguments(ctx, env, i, end);
      value = callValue(ctx, value, argRes.args, env);
      i = Math.max(argRes.next, i + 1);
      continue;
    }
    if (tok.type === 'punct' && tok.value === '[') {
      const close = findMatching(tokens, i, end, '[', ']');
      i = close === -1 ? i + 1 : close + 1;
      value = V_UNKNOWN;
      continue;
    }
    if (tok.type === 'punct' && tok.value === '!') {
      i += 1;
      continue;
    }
    if (tok.type === 'id' && (tok.value === 'as' || tok.value === 'satisfies')) {
      i = skipTypeExpression(tokens, i + 1, end);
      continue;
    }
    if (tok.type === 'punct' && (tok.value === '++' || tok.value === '--')) {
      i += 1;
      value = V_UNKNOWN;
      continue;
    }
    break;
  }
  return { value, next: i };
}

function parsePrimary(ctx, env, index, end) {
  const tokens = ctx.tokens;
  if (index >= end) return { value: V_UNKNOWN, next: index };
  const tok = tokens[index];
  if (tok.type === 'str') return { value: { kind: 'str', value: tok.value }, next: index + 1 };
  if (tok.type === 'num' || tok.type === 'regex') return { value: V_UNKNOWN, next: index + 1 };
  if (tok.type === 'template') return { value: parseTemplateValue(ctx, env, tok), next: index + 1 };
  if (tok.type === 'punct' && tok.value === '(') {
    const fn = parseFunctionDefinition(ctx, index, end, env, 'expression');
    if (fn) return { value: V_UNKNOWN, next: fn.next };
    const close = findMatching(tokens, index, end, '(', ')');
    const limit = close === -1 ? end : close;
    const inner = parseExpression(ctx, env, index + 1, limit);
    if (inner.next < limit) scanBlockRange(ctx, inner.next, limit, env);
    return { value: inner.value, next: close === -1 ? Math.max(inner.next, index + 1) : close + 1 };
  }
  if (tok.type === 'punct' && tok.value === '[') {
    let j = index + 1;
    const items = [];
    let guard = 0;
    while (j < end && guard < 10000) {
      guard += 1;
      if (tokens[j].value === ']') { j += 1; break; }
      if (tokens[j].value === ',') { j += 1; continue; }
      const start = j;
      const r = parseExpression(ctx, env, j, end);
      items.push(r.value);
      j = Math.max(r.next, j + 1);
      if (j <= start) j = start + 1;
      let depth = 0;
      while (j < end) {
        const v = tokens[j].value;
        if (v === '(' || v === '[' || v === '{') depth += 1;
        else if (v === ')' || v === ']' || v === '}') {
          if (v === ']' && depth === 0) break;
          depth = Math.max(0, depth - 1);
        } else if (v === ',' && depth === 0) break;
        j += 1;
      }
    }
    return { value: { kind: 'array', items }, next: j };
  }
  if (tok.type === 'punct' && tok.value === '{') {
    const close = findMatching(tokens, index, end, '{', '}');
    return { value: V_UNKNOWN, next: close === -1 ? index + 1 : close + 1 };
  }
  if (tok.type === 'id') {
    if (tok.value === 'function' || tok.value === 'async') {
      const fn = parseFunctionDefinition(ctx, index, end, env, 'expression');
      if (fn) return { value: V_UNKNOWN, next: fn.next };
      if (tok.value === 'function') return { value: V_UNKNOWN, next: index + 1 };
    }
    if (tok.value === 'new') {
      let j = index + 1;
      let callee = V_UNKNOWN;
      if (tokens[j]?.type === 'id') {
        const baseName = tokens[j].value;
        let value = lookupValue(ctx, env, baseName);
        let member = baseName;
        j += 1;
        while (tokens[j]?.value === '.' && tokens[j + 1]?.type === 'id') {
          member = tokens[j + 1].value;
          value = getPropertyValue(ctx, value, member);
          j += 2;
        }
        callee = value;
        if (baseName === 'URL' && member === 'URL') callee = { kind: 'urlCtor' };
      }
      if (tokens[j]?.value === '<') {
        const after = skipAngleGroup(tokens, j, end);
        if (after > j) j = after;
      }
      if (tokens[j]?.value === '(') {
        const argRes = parseArguments(ctx, env, j, end);
        let result = V_EXTERNAL;
        if (callee && (callee.kind === 'urlCtor' || (callee.kind === 'urlFn' && callee.name === 'URL'))) {
          result = constructUrl(ctx, argRes.args);
        } else if (callee && callee.kind === 'localFn') {
          ctx.pending.push({ def: callee.def, args: argRes.args });
          result = V_UNKNOWN;
        }
        return { value: result, next: argRes.next };
      }
      return { value: V_UNKNOWN, next: j };
    }
    if (tok.value === 'class') {
      const close = skipClassStatement(tokens, index, end);
      return { value: V_UNKNOWN, next: close };
    }
    if (tok.value === 'import') {
      if (tokens[index + 1]?.value === '(') {
        const openIdx = index + 1;
        const argRes = parseArguments(ctx, env, openIdx, end);
        const closeIdx = argRes.next - 1;
        const raw = closeIdx > openIdx && tokens[closeIdx]?.value === ')'
          ? ctx.source.slice(tokens[openIdx].end, tokens[closeIdx].start).trim()
          : '';
        ctx.dynamicEvents.push({ raw, arg: argRes.args[0] ?? V_UNKNOWN, literal: isLiteralDynamicSpecifier(tokens, openIdx, argRes.next) });
        return { value: V_UNKNOWN, next: argRes.next };
      }
      if (tokens[index + 1]?.value === '.' && tokens[index + 2]?.value === 'meta') {
        return { value: { kind: 'importMeta' }, next: index + 3 };
      }
      return { value: V_UNKNOWN, next: index + 1 };
    }
    if (tok.value === 'this' || tok.value === 'super' || tok.value === 'true' || tok.value === 'false' || tok.value === 'null' || tok.value === 'undefined') {
      return { value: V_UNKNOWN, next: index + 1 };
    }
    return { value: lookupValue(ctx, env, tok.value), next: index + 1 };
  }
  return { value: V_UNKNOWN, next: index + 1 };
}

function isLiteralDynamicSpecifier(tokens, openIdx, nextIdx) {
  let j = openIdx + 1;
  if (tokens[j]?.value === ',') return false;
  if (tokens[j]?.type === 'str') {
    let k = j + 1;
    if (tokens[k]?.value === ',') k += 1;
    return tokens[k]?.value === ')';
  }
  if (tokens[j]?.type === 'template' && (tokens[j].exprRanges?.length ?? 0) === 0) {
    let k = j + 1;
    if (tokens[k]?.value === ',') k += 1;
    return tokens[k]?.value === ')';
  }
  return false;
}

function parseFunctionDefinition(ctx, index, end, env, mode) {
  const tokens = ctx.tokens;
  let i = index;
  if (tokens[i]?.type === 'id' && tokens[i].value === 'async') {
    const next = tokens[i + 1];
    if (next && ((next.type === 'id' && next.value === 'function') || next.value === '(' || (next.type === 'id' && tokens[i + 2]?.value === '=>'))) {
      i += 1;
    } else {
      return null;
    }
  }
  if (tokens[i]?.type === 'id' && tokens[i].value === 'function') {
    i += 1;
    if (tokens[i]?.value === '*') i += 1;
    let name = null;
    if (tokens[i]?.type === 'id') {
      name = tokens[i].value;
      i += 1;
    }
    if (tokens[i]?.value === '<') {
      const after = skipAngleGroup(tokens, i, end);
      if (after > i) i = after;
    }
    if (tokens[i]?.value !== '(') return null;
    const closeParen = findMatching(tokens, i, end, '(', ')');
    if (closeParen === -1) return null;
    const params = parseParams(tokens, i + 1, closeParen);
    let j = closeParen + 1;
    if (tokens[j]?.value === ':') j = skipReturnType(tokens, j + 1, end, false);
    if (tokens[j]?.value !== '{') return null;
    const closeBody = findMatching(tokens, j, end, '{', '}');
    const def = createFunctionDef(ctx, { name, params, bodyStart: j + 1, bodyEnd: closeBody === -1 ? end : closeBody, bodyIsBlock: true }, env);
    const next = closeBody === -1 ? end : closeBody + 1;
    if (mode === 'expression') scanAnonymousFunction(ctx, def, env);
    else ctx.functions.push(def);
    return { def, next };
  }
  let params = [];
  let j = i;
  if (tokens[j]?.value === '(') {
    const closeParen = findMatching(tokens, j, end, '(', ')');
    if (closeParen === -1) return null;
    params = parseParams(tokens, j + 1, closeParen);
    j = closeParen + 1;
    if (tokens[j]?.value === ':') j = skipReturnType(tokens, j + 1, end, true);
    if (tokens[j]?.value !== '=>') return null;
    j += 1;
  } else if (tokens[j]?.type === 'id') {
    const paramName = tokens[j].value;
    if (tokens[j + 1]?.value !== '=>') return null;
    params = [{ name: paramName, defaultRange: null }];
    j += 2;
  } else {
    return null;
  }
  let bodyStart;
  let bodyEnd;
  let bodyIsBlock;
  if (tokens[j]?.value === '{') {
    const closeBody = findMatching(tokens, j, end, '{', '}');
    bodyStart = j + 1;
    bodyEnd = closeBody === -1 ? end : closeBody;
    bodyIsBlock = true;
    j = closeBody === -1 ? end : closeBody + 1;
  } else {
    bodyStart = j;
    bodyEnd = findArrowExpressionEnd(tokens, j, end);
    bodyIsBlock = false;
    j = bodyEnd;
  }
  const def = createFunctionDef(ctx, { name: null, params, bodyStart, bodyEnd, bodyIsBlock }, env);
  if (mode === 'expression') scanAnonymousFunction(ctx, def, env);
  else ctx.functions.push(def);
  return { def, next: j };
}

function scanAnonymousFunction(ctx, def, closureEnv) {
  const fnEnv = makeChildEnv(closureEnv);
  for (const param of def.params) {
    if (!param.name) continue;
    if (param.defaultRange) {
      const r = parseExpression(ctx, fnEnv, param.defaultRange[0], param.defaultRange[1]);
      fnEnv.vars.set(param.name, r.value);
    } else {
      fnEnv.vars.set(param.name, V_UNKNOWN);
    }
  }
  const prevDef = ctx.currentFunctionDef;
  ctx.currentFunctionDef = def;
  try {
    if (def.bodyIsBlock) scanBlockRange(ctx, def.bodyStart, def.bodyEnd, fnEnv);
    else scanExpressionRange(ctx, def.bodyStart, def.bodyEnd, fnEnv);
  } finally {
    ctx.currentFunctionDef = prevDef;
  }
}

function instantiateFunction(ctx, def, args) {
  if (!def || ctx.instantiationCount >= SCANNER_INSTANTIATION_LIMIT) return false;
  const signature = `${def.id}|${args.map(describeValue).join('|')}`;
  if (ctx.instantiations.has(signature)) return false;
  ctx.instantiations.set(signature, true);
  ctx.instantiationCount += 1;
  const fnEnv = makeChildEnv(def.closureEnv ?? ctx.moduleEnv);
  for (let idx = 0; idx < def.params.length; idx += 1) {
    const param = def.params[idx];
    if (!param.name) continue;
    let value;
    if (idx < args.length) value = args[idx];
    else if (param.defaultRange) {
      const r = parseExpression(ctx, fnEnv, param.defaultRange[0], param.defaultRange[1]);
      value = r.value;
    } else {
      value = V_UNKNOWN;
    }
    fnEnv.vars.set(param.name, value);
  }
  const prevDef = ctx.currentFunctionDef;
  ctx.currentFunctionDef = def;
  try {
    if (def.bodyIsBlock) scanBlockRange(ctx, def.bodyStart, def.bodyEnd, fnEnv);
    else scanExpressionRange(ctx, def.bodyStart, def.bodyEnd, fnEnv);
  } finally {
    ctx.currentFunctionDef = prevDef;
  }
  return true;
}

function scanExpressionRange(ctx, start, end, env) {
  if (start >= end) return;
  const prevEnv = ctx.currentEnv;
  ctx.currentEnv = env;
  try {
    const r = parseExpression(ctx, env, start, end);
    if (r.next < end) scanBlockRange(ctx, r.next, end, env);
  } finally {
    ctx.currentEnv = prevEnv;
  }
}

function scanBlockRange(ctx, start, end, env) {
  const prevEnv = ctx.currentEnv;
  ctx.currentEnv = env;
  let i = start;
  let guard = 0;
  try {
    while (i < end && guard < 500000) {
      guard += 1;
      const next = scanStatement(ctx, i, end, env);
      i = next > i ? next : i + 1;
    }
  } finally {
    ctx.currentEnv = prevEnv;
  }
}

function scanStatementBody(ctx, j, end, env) {
  const tokens = ctx.tokens;
  if (j >= end) return j;
  if (tokens[j].value === '{') {
    const close = findMatching(tokens, j, end, '{', '}');
    const child = makeChildEnv(env);
    scanBlockRange(ctx, j + 1, close === -1 ? end : close, child);
    return close === -1 ? end : close + 1;
  }
  if (tokens[j].value === ';') return j + 1;
  return scanStatement(ctx, j, end, env);
}

function findTopLevelEquals(tokens, start, end) {
  let depth = 0;
  for (let j = start; j < end; j += 1) {
    const v = tokens[j].value;
    if (v === '(' || v === '[' || v === '{' || v === '<') depth += 1;
    else if (v === ')' || v === ']' || v === '}' || v === '>') {
      if (depth === 0) return -1;
      depth -= 1;
    } else if (v === '>>') {
      depth = Math.max(0, depth - 2);
    } else if (v === '>>>') {
      depth = Math.max(0, depth - 3);
    } else if (depth === 0) {
      if (v === '=') return j;
      if (v === ';' || v === ',' || v === ')') return -1;
    }
  }
  return -1;
}

function collectObjectPatternBindings(tokens, start, end) {
  const bindings = [];
  let depth = 0;
  let part = [];
  const flush = () => {
    if (part.length === 0) return;
    const p = 0;
    if (part[p]?.value === '...') {
      if (part[p + 1]?.type === 'id') bindings.push({ property: part[p + 1].value, local: part[p + 1].value });
      return;
    }
    const property = part[p]?.type === 'id' ? part[p].value : null;
    if (!property) return;
    let local = property;
    if (part[p + 1]?.value === ':' && part[p + 2]?.type === 'id') local = part[p + 2].value;
    bindings.push({ property, local });
  };
  for (let j = start; j < end; j += 1) {
    const t = tokens[j];
    if (t.value === '(' || t.value === '[' || t.value === '{') depth += 1;
    else if (t.value === ')' || t.value === ']' || t.value === '}') depth = Math.max(0, depth - 1);
    if (t.value === ',' && depth === 0) {
      flush();
      part = [];
      continue;
    }
    part.push(t);
  }
  flush();
  return bindings;
}

function parseVariableDeclaration(ctx, i, end, env, { forHeader = false } = {}) {
  const tokens = ctx.tokens;
  let j = i + 1;
  let guard = 0;
  while (j < end && guard < 1000) {
    guard += 1;
    const tok = tokens[j];
    if (!tok) break;
    if (tok.type === 'punct' && tok.value === '{') {
      const close = findMatching(tokens, j, end, '{', '}');
      const patternNames = collectObjectPatternBindings(tokens, j + 1, close === -1 ? end : close);
      j = close === -1 ? end : close + 1;
      const eq = findTopLevelEquals(tokens, j, end);
      if (eq !== -1) {
        const rhs = parseExpression(ctx, env, eq + 1, end);
        const rhsVal = rhs.value;
        for (const binding of patternNames) {
          let value = V_UNKNOWN;
          if (rhsVal && (rhsVal.kind === 'fs' || rhsVal.kind === 'path' || rhsVal.kind === 'urlNs')) {
            value = getPropertyValue(ctx, rhsVal, binding.property);
          }
          declareValue(env, binding.local, value);
        }
        j = Math.max(rhs.next, eq + 2);
      } else {
        for (const binding of patternNames) declareValue(env, binding.local, V_UNKNOWN);
      }
    } else if (tok.type === 'punct' && tok.value === '[') {
      const close = findMatching(tokens, j, end, '[', ']');
      j = close === -1 ? end : close + 1;
      const eq = findTopLevelEquals(tokens, j, end);
      if (eq !== -1) {
        const rhs = parseExpression(ctx, env, eq + 1, end);
        j = Math.max(rhs.next, eq + 2);
      }
    } else if (tok.type === 'id') {
      const name = tok.value;
      j += 1;
      if (tokens[j]?.value === '!') j += 1;
      if (tokens[j]?.value === '?') j += 1;
      if (tokens[j]?.value === ':') j = skipTypeUntilDelimiter(tokens, j + 1, end, forHeader);
      if (tokens[j]?.value === '=') {
        const rhsStart = j + 1;
        const fn = parseFunctionDefinition(ctx, rhsStart, end, env, 'definition');
        if (fn) {
          if (!fn.def.name) fn.def.name = name;
          declareValue(env, name, { kind: 'localFn', def: fn.def });
          j = fn.next;
        } else {
          const rhs = parseExpression(ctx, env, rhsStart, end);
          declareValue(env, name, rhs.value);
          j = Math.max(rhs.next, rhsStart);
        }
      } else if (tokens[j]?.value === 'of' || tokens[j]?.value === 'in') {
        declareValue(env, name, V_UNKNOWN);
        const iter = parseExpression(ctx, env, j + 1, end);
        return Math.max(iter.next, j + 2);
      } else {
        declareValue(env, name, V_UNKNOWN);
      }
    } else {
      j += 1;
    }
    if (tokens[j]?.value === ',') { j += 1; continue; }
    if (tokens[j]?.value === ';') { j += 1; break; }
    break;
  }
  return Math.max(j, i + 1);
}

function skipImportStatement(tokens, i, end) {
  let j = i + 1;
  if (tokens[j]?.type === 'str') {
    j += 1;
    if (tokens[j]?.value === ';') j += 1;
    return j;
  }
  let depth = 0;
  while (j < end) {
    const t = tokens[j];
    if (t.value === '{') depth += 1;
    else if (t.value === '}') depth = Math.max(0, depth - 1);
    if (depth === 0 && t.value === ';') return j + 1;
    if (depth === 0 && t.type === 'str' && tokens[j - 1]?.value === 'from') {
      j += 1;
      if (tokens[j]?.value === ';') j += 1;
      return j;
    }
    j += 1;
  }
  return j;
}

function skipTsDeclaration(tokens, i, end) {
  const kw = tokens[i].value;
  if (kw === 'declare') {
    let j = i + 1;
    if (tokens[j]?.type === 'id' && ['namespace', 'module', 'interface', 'enum', 'class', 'function', 'type', 'const', 'let', 'var'].includes(tokens[j].value)) {
      return skipTsDeclaration(tokens, j, end);
    }
  }
  if (kw === 'interface' || kw === 'enum' || kw === 'namespace' || kw === 'module' || kw === 'class') {
    let j = i + 1;
    while (j < end) {
      if (tokens[j].value === '{') {
        const close = findMatching(tokens, j, end, '{', '}');
        return close === -1 ? end : close + 1;
      }
      if (tokens[j].value === ';') return j + 1;
      j += 1;
    }
    return end;
  }
  let j = i + 1;
  let depth = 0;
  let saw = false;
  while (j < end) {
    const t = tokens[j];
    if (t.value === '(' || t.value === '[' || t.value === '{' || t.value === '<') depth += 1;
    else if (t.value === ')' || t.value === ']' || t.value === '}' || t.value === '>') depth = Math.max(0, depth - 1);
    else if (t.value === '>>') depth = Math.max(0, depth - 2);
    else if (t.value === '>>>') depth = Math.max(0, depth - 3);
    if (depth === 0) {
      if (t.value === ';') return j + 1;
      if (saw && t.type === 'id' && ['export', 'import', 'function', 'const', 'let', 'var', 'test', 'describe', 'class', 'interface', 'type', 'enum'].includes(t.value)) return j;
    }
    saw = true;
    j += 1;
  }
  return end;
}

function skipClassStatement(tokens, i, end) {
  let j = i + 1;
  if (tokens[j]?.type === 'id' && tokens[j].value !== 'extends' && tokens[j].value !== 'implements') j += 1;
  while (j < end) {
    if (tokens[j].value === '{') {
      const close = findMatching(tokens, j, end, '{', '}');
      return close === -1 ? end : close + 1;
    }
    if (tokens[j].value === ';') return j + 1;
    j += 1;
  }
  return end;
}

function parseForStatement(ctx, i, end, env) {
  const tokens = ctx.tokens;
  let j = i + 1;
  if (tokens[j]?.value === 'await') j += 1;
  if (tokens[j]?.value !== '(') return j;
  const close = findMatching(tokens, j, end, '(', ')');
  if (close === -1) return j + 1;
  const loopEnv = makeChildEnv(env);
  const headerStart = j + 1;
  if (tokens[headerStart] && ['const', 'let', 'var'].includes(tokens[headerStart].value)) {
    const afterDecl = parseVariableDeclaration(ctx, headerStart, close, loopEnv, { forHeader: true });
    if (afterDecl < close) scanBlockRange(ctx, afterDecl, close, loopEnv);
  } else {
    scanBlockRange(ctx, headerStart, close, loopEnv);
  }
  let bodyStart = close + 1;
  if (tokens[bodyStart]?.value === ';') bodyStart += 1;
  if (tokens[bodyStart]?.value === '{') {
    const bodyClose = findMatching(tokens, bodyStart, end, '{', '}');
    scanBlockRange(ctx, bodyStart + 1, bodyClose === -1 ? end : bodyClose, loopEnv);
    return bodyClose === -1 ? end : bodyClose + 1;
  }
  return bodyStart < end ? scanStatement(ctx, bodyStart, end, loopEnv) : bodyStart;
}

function parseControlStatement(ctx, i, end, env) {
  const tokens = ctx.tokens;
  const kw = tokens[i].value;
  let j = i + 1;
  if (kw === 'switch') {
    if (tokens[j]?.value === '(') {
      const close = findMatching(tokens, j, end, '(', ')');
      if (close !== -1) scanBlockRange(ctx, j + 1, close, env);
      j = close === -1 ? j + 1 : close + 1;
    }
    if (tokens[j]?.value === '{') {
      const close = findMatching(tokens, j, end, '{', '}');
      const child = makeChildEnv(env);
      scanBlockRange(ctx, j + 1, close === -1 ? end : close, child);
      return close === -1 ? end : close + 1;
    }
    return j;
  }
  if (tokens[j]?.value === '(') {
    const close = findMatching(tokens, j, end, '(', ')');
    if (close !== -1) scanBlockRange(ctx, j + 1, close, env);
    j = close === -1 ? j + 1 : close + 1;
  }
  let next = scanStatementBody(ctx, j, end, env);
  if (kw === 'if') {
    let k = next;
    if (tokens[k]?.value === ';') k += 1;
    if (tokens[k]?.type === 'id' && tokens[k].value === 'else') {
      let e = k + 1;
      if (tokens[e]?.value === ';') e += 1;
      next = scanStatementBody(ctx, e, end, env);
    } else {
      next = k;
    }
  }
  return next;
}

function parseTryStatement(ctx, i, end, env) {
  const tokens = ctx.tokens;
  let j = scanStatementBody(ctx, i + 1, end, env);
  while (j < end && tokens[j]?.type === 'id' && tokens[j].value === 'catch') {
    let k = j + 1;
    const catchEnv = makeChildEnv(env);
    if (tokens[k]?.value === '(') {
      const close = findMatching(tokens, k, end, '(', ')');
      if (close !== -1) {
        for (let m = k + 1; m < close; m += 1) {
          if (tokens[m]?.type === 'id' && tokens[m + 1]?.value !== ':') {
            catchEnv.vars.set(tokens[m].value, V_UNKNOWN);
            break;
          }
        }
      }
      k = close === -1 ? k + 1 : close + 1;
    }
    if (tokens[k]?.value === '{') {
      const close = findMatching(tokens, k, end, '{', '}');
      scanBlockRange(ctx, k + 1, close === -1 ? end : close, catchEnv);
      j = close === -1 ? end : close + 1;
    } else {
      j = scanStatement(ctx, k, end, catchEnv);
    }
  }
  if (j < end && tokens[j]?.type === 'id' && tokens[j].value === 'finally') {
    j = scanStatementBody(ctx, j + 1, end, env);
  }
  return j;
}

function scanStatement(ctx, i, end, env) {
  const tokens = ctx.tokens;
  const tok = tokens[i];
  if (!tok) return i + 1;
  if (tok.type === 'punct' && (tok.value === ';' || tok.value === ',')) return i + 1;
  if (tok.type === 'id') {
    switch (tok.value) {
      case 'export': {
        const nextTok = tokens[i + 1];
        if (nextTok && (nextTok.value === '{' || nextTok.value === '*')) {
          let j = i + 1;
          if (tokens[j]?.value === '*') {
            j += 1;
            if (tokens[j]?.value === 'as') j += 2;
          } else {
            const close = findMatching(tokens, j, end, '{', '}');
            j = close === -1 ? j + 1 : close + 1;
          }
          if (tokens[j]?.value === 'from' && tokens[j + 1]?.type === 'str') j += 2;
          if (tokens[j]?.value === ';') j += 1;
          return j;
        }
        return scanStatement(ctx, i + 1, end, env);
      }
      case 'default':
        return scanStatement(ctx, i + 1, end, env);
      case 'declare':
      case 'type':
      case 'interface':
      case 'enum':
      case 'namespace':
      case 'module':
        return skipTsDeclaration(tokens, i, end);
      case 'import': {
        if (tokens[i + 1]?.value === '(' || tokens[i + 1]?.value === '.') {
          const r = parseExpression(ctx, env, i, end);
          return Math.max(r.next, i + 1);
        }
        return skipImportStatement(tokens, i, end);
      }
      case 'function': {
        const fn = parseFunctionDefinition(ctx, i, end, env, 'definition');
        if (fn) {
          if (fn.def.name) declareValue(env, fn.def.name, { kind: 'localFn', def: fn.def });
          return fn.next;
        }
        return i + 1;
      }
      case 'async': {
        if (tokens[i + 1]?.type === 'id' && tokens[i + 1].value === 'function') {
          const fn = parseFunctionDefinition(ctx, i, end, env, 'definition');
          if (fn) {
            if (fn.def.name) declareValue(env, fn.def.name, { kind: 'localFn', def: fn.def });
            return fn.next;
          }
        }
        break;
      }
      case 'class':
      case 'abstract': {
        if (tok.value === 'abstract' && tokens[i + 1]?.value !== 'class') break;
        const classIndex = tok.value === 'abstract' ? i + 1 : i;
        if (tokens[classIndex + 1]?.type === 'id') declareValue(env, tokens[classIndex + 1].value, V_UNKNOWN);
        return skipClassStatement(tokens, classIndex, end);
      }
      case 'const':
      case 'let':
      case 'var':
        return parseVariableDeclaration(ctx, i, end, env, { forHeader: false });
      case 'for':
        return parseForStatement(ctx, i, end, env);
      case 'if':
      case 'while':
      case 'switch':
      case 'with':
        return parseControlStatement(ctx, i, end, env);
      case 'do': {
        let j = scanStatementBody(ctx, i + 1, end, env);
        if (tokens[j]?.type === 'id' && tokens[j].value === 'while') {
          j += 1;
          if (tokens[j]?.value === '(') {
            const close = findMatching(tokens, j, end, '(', ')');
            if (close !== -1) scanBlockRange(ctx, j + 1, close, env);
            j = close === -1 ? j + 1 : close + 1;
          }
          if (tokens[j]?.value === ';') j += 1;
        }
        return j;
      }
      case 'try':
        return parseTryStatement(ctx, i, end, env);
      case 'return':
      case 'throw': {
        const r = parseExpression(ctx, env, i + 1, end);
        let j = Math.max(r.next, i + 1);
        if (tokens[j]?.value === ';') j += 1;
        return j;
      }
      case 'break':
      case 'continue':
      case 'debugger': {
        let j = i + 1;
        if (tokens[j]?.type === 'id') j += 1;
        if (tokens[j]?.value === ';') j += 1;
        return j;
      }
      case 'else':
      case 'finally':
      case 'catch':
        return i + 1;
    }
    if (tokens[i + 1]?.type === 'punct' && tokens[i + 1].value === '=') {
      const r = parseExpression(ctx, env, i + 2, end);
      assignValue(env, tok.value, r.value);
      return Math.max(r.next, i + 2);
    }
    if (tokens[i + 1]?.type === 'punct' && ['+=', '-=', '*=', '/=', '**=', '&&=', '||=', '??='].includes(tokens[i + 1].value)) {
      const r = parseExpression(ctx, env, i + 2, end);
      assignValue(env, tok.value, V_UNKNOWN);
      return Math.max(r.next, i + 2);
    }
  }
  if (tok.type === 'punct' && tok.value === '{') {
    const close = findMatching(tokens, i, end, '{', '}');
    const child = makeChildEnv(env);
    scanBlockRange(ctx, i + 1, close === -1 ? end : close, child);
    return close === -1 ? end : close + 1;
  }
  if (tok.type === 'punct' && tok.value === '@') {
    let j = i + 1;
    while (j < end && (tokens[j].type === 'id' || tokens[j].value === '.')) j += 1;
    if (tokens[j]?.value === '(') {
      const close = findMatching(tokens, j, end, '(', ')');
      j = close === -1 ? j + 1 : close + 1;
    }
    return j;
  }
  const r = parseExpression(ctx, env, i, end);
  return Math.max(r.next, i + 1);
}

function classifyDynamicImport(rootDir, rel, event) {
  if (event.literal) return [];
  const raw = event.raw;
  const value = event.arg;
  if (!value || value.kind === 'unknown') {
    if (/^\s*[`'"]?\s*(?:data|https?|node|file):/.test(raw)) return [{ specifier: raw, kind: 'external' }];
    return [{ specifier: raw, kind: 'unresolved' }];
  }
  if (value.kind === 'external') return [{ specifier: raw, kind: 'external' }];
  if (value.kind === 'url' || value.kind === 'urlString') {
    if (value.external) return [{ specifier: raw, kind: 'external' }];
    if (value.fromUnknownBase) return [{ specifier: raw, kind: 'unresolved' }];
    const target = normalizeRelPath(value.rel);
    if (!target || target === '..' || target.startsWith('../')) return [{ specifier: raw, kind: 'external' }];
    return [{ specifier: raw, kind: 'resolved', target }];
  }
  if (value.kind === 'abs') {
    if (value.fromUnknownBase) return [{ specifier: raw, kind: 'unresolved' }];
    const target = normalizeRelPath(value.rel);
    if (!target || target === '..' || target.startsWith('../')) return [{ specifier: raw, kind: 'external' }];
    return [{ specifier: raw, kind: 'resolved', target }];
  }
  if (value.kind === 'str') {
    const spec = value.value;
    if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(spec)) return [{ specifier: raw, kind: 'external' }];
    if (spec.startsWith('.')) {
      const targets = new Set();
      collectRelativeTargets(rootDir, rel, spec, targets, false);
      if (targets.size > 0) return [...targets].sort().map(target => ({ specifier: raw, kind: 'resolved', target }));
      return [{ specifier: raw, kind: 'unresolved' }];
    }
    return [{ specifier: raw, kind: 'external' }];
  }
  return [{ specifier: raw, kind: 'unresolved' }];
}

function analyzeScannerEntry(rel, sourceText) {
  const tokens = lexSource(sourceText);
  const importVars = collectImportBindings(tokens);
  const moduleEnv = { parent: null, vars: importVars };
  const ctx = {
    rel,
    source: sourceText,
    tokens,
    rootTokens: tokens,
    moduleEnv,
    functions: [],
    pending: [],
    pendingIndex: 0,
    scopes: new Set(),
    dynamicEvents: [],
    currentFunctionDef: null,
    currentEnv: null,
    instantiations: new Map(),
    instantiationCount: 0,
    nextFunctionId: 1,
  };
  scanBlockRange(ctx, 0, tokens.length, moduleEnv);
  const evaluatedUnknown = new Set();
  let guard = 0;
  let lastProgressed = false;
  let truncated = false;
  while (guard < SCANNER_PASS_LIMIT) {
    guard += 1;
    lastProgressed = false;
    for (const def of ctx.functions) {
      if (!evaluatedUnknown.has(def.id)) {
        const instantiated = instantiateFunction(ctx, def, []);
        if (instantiated || ctx.instantiationCount < SCANNER_INSTANTIATION_LIMIT) {
          evaluatedUnknown.add(def.id);
        }
        if (ctx.instantiationCount >= SCANNER_INSTANTIATION_LIMIT) {
          truncated = ctx.pendingIndex < ctx.pending.length ||
            ctx.functions.some(candidate => !evaluatedUnknown.has(candidate.id));
          break;
        }
        if (instantiated) lastProgressed = true;
      }
    }
    if (!truncated) {
      while (ctx.pendingIndex < ctx.pending.length) {
        const call = ctx.pending[ctx.pendingIndex];
        ctx.pendingIndex += 1;
        if (ctx.instantiationCount >= SCANNER_INSTANTIATION_LIMIT) {
          truncated = true;
          break;
        }
        instantiateFunction(ctx, call.def, call.args);
        lastProgressed = true;
        if (ctx.instantiationCount >= SCANNER_INSTANTIATION_LIMIT) {
          truncated = ctx.pendingIndex < ctx.pending.length ||
            ctx.functions.some(candidate => !evaluatedUnknown.has(candidate.id));
          break;
        }
      }
    }
    if (truncated || !lastProgressed) break;
  }
  if (!truncated && guard >= SCANNER_PASS_LIMIT && lastProgressed) truncated = true;
  return { scopes: [...ctx.scopes].sort(), dynamicEvents: ctx.dynamicEvents, truncated };
}

function detectScannerScopes(testRel, sourceText, transitiveScriptTexts) {
  const scopes = new Set();
  const entries = [{ rel: testRel, text: sourceText }, ...transitiveScriptTexts];
  for (const { rel, text } of entries) {
    const analysis = analyzeScannerEntry(rel, text ?? '');
    for (const scope of analysis.scopes) scopes.add(scope);
  }
  return scopes;
}

const graphCache = new Map();

export function buildHostTestGraph(rootDir, { useCache = true } = {}) {
  const resolvedRoot = resolve(rootDir);
  if (useCache && graphCache.has(resolvedRoot)) {
    return graphCache.get(resolvedRoot);
  }

  const testsByDomain = listHostTestsByDomain(resolvedRoot);
  const allTests = [...testsByDomain.values()].flat().sort();
  const fileTextCache = new Map();
  const readText = (relPath) => {
    if (!fileTextCache.has(relPath)) {
      const full = join(resolvedRoot, relPath);
      fileTextCache.set(relPath, isRegularFile(resolvedRoot, relPath) ? readFileSync(full, 'utf8') : '');
    }
    return fileTextCache.get(relPath);
  };

  const directImportsCache = new Map();
  const getDirectImports = (relPath) => {
    if (!directImportsCache.has(relPath)) {
      const text = readText(relPath);
      directImportsCache.set(relPath, text ? extractDirectModuleImports(resolvedRoot, relPath, text, { includeMissing: true }) : []);
    }
    return directImportsCache.get(relPath);
  };

  const transitiveImportsByTest = new Map();
  const testsByImportedOrReadFile = new Map();
  const unresolvedDynamicImportsByTest = new Map();
  const scannerTestsByScope = new Map([
    ['ets-all', new Set()],
    ['ets-ets', new Set()],
    ['tests-all', new Set()],
    ['media-dir', new Set()],
    ['workflows-dir', new Set()],
    ['scripts-lib-inventory', new Set()],
  ]);

  const recordFileConsumer = (filePath, testFile) => {
    let set = testsByImportedOrReadFile.get(filePath);
    if (!set) {
      set = new Set();
      testsByImportedOrReadFile.set(filePath, set);
    }
    set.add(testFile);
  };

  function transitiveImports(testFile) {
    const visited = new Set([testFile]);
    const queue = [testFile];
    const transitiveDeps = new Set();
    while (queue.length > 0) {
      const current = queue.pop();
      for (const dep of getDirectImports(current)) {
        transitiveDeps.add(dep);
        if (!visited.has(dep) && (dep.endsWith('.ts') || dep.endsWith('.ets') || dep.endsWith('.mts') || dep.endsWith('.mjs') || dep.endsWith('.cjs') || dep.endsWith('.js'))) {
          visited.add(dep);
          queue.push(dep);
        }
      }
    }

    return transitiveDeps;
  }

  for (const testFile of allTests) {
    const directScriptTexts = getDirectImports(testFile)
      .filter(dep => (dep.startsWith('scripts/') || dep.startsWith('tools/')) && !TEST_RUNNER_INFRA_SCRIPTS.has(dep))
      .map(dep => ({ rel: dep, text: readText(dep) }));
    const transitiveDeps = transitiveImports(testFile);
    for (const dep of transitiveDeps) recordFileConsumer(dep, testFile);
    const testText = readText(testFile);
    for (const ref of extractExplicitFileReferences(resolvedRoot, testFile, testText)) {
      recordFileConsumer(ref, testFile);
    }

    // Also include explicit file references inside transitive helper modules under tests/helpers/.
    for (const dep of transitiveDeps) {
      if (dep.startsWith('tests/helpers/')) {
        for (const ref of extractExplicitFileReferences(resolvedRoot, dep, readText(dep))) {
          recordFileConsumer(ref, testFile);
        }
      }
    }

    const helperTexts = [...transitiveDeps]
      .filter(dep => dep.startsWith('tests/helpers/'))
      .map(dep => ({ rel: dep, text: readText(dep) }));
    const scannerEntries = [{ rel: testFile, text: testText }, ...directScriptTexts, ...helperTexts];
    const unresolvedForTest = [];
    const seenUnresolved = new Set();
    const resolvedDynamicTargets = new Set();
    for (const entry of scannerEntries) {
      const analysis = analyzeScannerEntry(entry.rel, entry.text ?? '');
      if (analysis.truncated) {
        const key = `${entry.rel}\u0000${SCANNER_TRUNCATION_SPECIFIER}`;
        if (!seenUnresolved.has(key)) {
          seenUnresolved.add(key);
          unresolvedForTest.push({ file: entry.rel, specifier: SCANNER_TRUNCATION_SPECIFIER, truncated: true });
        }
      }
      for (const scope of analysis.scopes) {
        scannerTestsByScope.get(scope)?.add(testFile);
      }
      for (const event of analysis.dynamicEvents) {
        for (const item of classifyDynamicImport(resolvedRoot, entry.rel, event)) {
          if (item.kind === 'resolved') {
            resolvedDynamicTargets.add(item.target);
          } else if (item.kind === 'unresolved') {
            const key = `${entry.rel}\u0000${item.specifier}`;
            if (!seenUnresolved.has(key)) {
              seenUnresolved.add(key);
              unresolvedForTest.push({ file: entry.rel, specifier: item.specifier });
            }
          }
        }
      }
    }
    for (const target of resolvedDynamicTargets) recordFileConsumer(target, testFile);
    unresolvedForTest.sort((a, b) => (a.file === b.file ? a.specifier.localeCompare(b.specifier) : a.file.localeCompare(b.file)));
    unresolvedDynamicImportsByTest.set(testFile, unresolvedForTest);
    transitiveImportsByTest.set(testFile, transitiveDeps);
  }

  // Trace modules without loading the Core-dependent pipeline in a T0 checkout.
  // The CLI exercised through spawn is an input even without a static import.
  const toolchainInputs = new Set(['scripts/test-toolchain-portability.mjs', 'scripts/deveco-build.mjs']);
  for (const file of [...toolchainInputs]) {
    for (const dep of transitiveImports(file)) toolchainInputs.add(dep);
  }
  // The workflow and the lock choose the checkout supplying the Core modules.
  toolchainInputs.add('scripts/core-dependency.json');
  toolchainInputs.add('.github/workflows/ci.yml');
  const graph = {
    rootDir: resolvedRoot,
    toolchainInputs,
    testsByDomain,
    allTests,
    transitiveImportsByTest,
    testsByImportedOrReadFile,
    scannerTestsByScope,
    unresolvedDynamicImportsByTest,
  };
  if (useCache) graphCache.set(resolvedRoot, graph);
  return graph;
}

export function clearHostTestSelectionCache() {
  graphCache.clear();
}

function defaultFeatureImpact(filePath) {
  const feature = /^entry\/src\/main\/ets\/features\/([^/]+)\//.exec(filePath)?.[1];
  return FEATURE_DOMAINS.get(feature);
}

export function filterHostTestFiles(fileList, {
  layerMode = 'all',
  tier = 'all',
  isStaticHostTest = () => false,
  isCoreCliHostTest = () => false,
  wave0HostTriageTest = 'tests/delivery/w0-host-triage.test.ts',
} = {}) {
  const byLayer = layerMode === 'static'
    ? fileList.filter(file => isStaticHostTest(file))
    : layerMode === 'behavioral'
      ? fileList.filter(file => !isStaticHostTest(file))
      : fileList;
  if (tier === 't0') {
    return byLayer.filter(file => file === wave0HostTriageTest || !isCoreCliHostTest(file));
  }
  if (tier === 't1') {
    return byLayer.filter(file => isCoreCliHostTest(file));
  }
  return byLayer;
}

/**
 * Compute complete Host test selection for changed paths, cleanly separating:
 * - behavioralDomains: full domain suites selected by feature/behavioral impact
 * - globalStructuralTests: cross-directory scanner tests covering the changed paths
 * - targetedTests: individual tests in non-selected domains linked via import/fs-read
 * - selectedFiles: exact sorted union (with optional tier/layer filters)
 * - domains: sorted unique domains of selectedFiles
 * - unresolvedDynamicImports / conservativeImpactDomains: explicit conservative markers for
 *   non-literal dynamic imports whose target could not be statically resolved
 */
export function affectedHostSelection(paths, options = {}) {
  const {
    rootDir = fileURLToPath(new URL('../../', import.meta.url)),
    graph: providedGraph,
    tier = 'all',
    layerMode = 'all',
    isStaticHostTest = () => false,
    isCoreCliHostTest = () => false,
    wave0HostTriageTest = 'tests/delivery/w0-host-triage.test.ts',
    useCache = false,
  } = options;

  const graph = providedGraph ?? buildHostTestGraph(rootDir, { useCache });
  const { testsByDomain, allTests, testsByImportedOrReadFile, scannerTestsByScope } = graph;
  let toolchainPortability = false;

  const behavioralDomains = new Set();
  const globalStructuralTests = new Set();
  const targetedTests = new Set();
  let selectAllBehavioral = false;

  const addGlobalScope = (scope) => {
    for (const testFile of scannerTestsByScope.get(scope) ?? []) {
      globalStructuralTests.add(testFile);
    }
  };

  for (const rawPath of paths) {
    const filePath = normalizeRepoPath(rawPath);
    if (!filePath || isHostDocument(filePath)) continue;
    if (filePath.startsWith('tools/') || graph.toolchainInputs.has(filePath)) toolchainPortability = true;

    // Direct or transitive import / explicit fs consumers always apply regardless of path category.
    for (const consumer of testsByImportedOrReadFile.get(filePath) ?? []) {
      targetedTests.add(consumer);
    }

    // Global scanner scope triggers based on file tree & extension.
    if (filePath.startsWith('entry/src/main/ets/')) {
      if (filePath.endsWith('.ts') || filePath.endsWith('.ets')) {
        addGlobalScope('ets-all');
      }
      if (filePath.endsWith('.ets')) {
        addGlobalScope('ets-ets');
      }
    }
    if (filePath.startsWith('tests/') && (filePath.endsWith('.ts') || filePath.endsWith('.mts') || filePath.endsWith('.ets'))) {
      addGlobalScope('tests-all');
    }
    if (filePath.startsWith('entry/src/main/resources/base/media/')) {
      addGlobalScope('media-dir');
    }
    if (filePath.startsWith('.github/workflows/') && (filePath.endsWith('.yml') || filePath.endsWith('.yaml'))) {
      addGlobalScope('workflows-dir');
    }
    if (filePath.startsWith('scripts/lib/') && filePath.endsWith('.test.mjs')) {
      addGlobalScope('scripts-lib-inventory');
    }

    if (filePath.startsWith('tests/helpers/')) {
      selectAllBehavioral = true;
      continue;
    }

    const ownDomain = domainOfHostTest(filePath);
    if (ownDomain && testsByDomain.has(ownDomain)) {
      if (filePath.endsWith('.test.ts') && testsByDomain.get(ownDomain).includes(filePath)) {
        targetedTests.add(filePath);
      } else {
        // Non-test fixture/helper inside a domain directory can affect any test in that domain.
        behavioralDomains.add(ownDomain);
      }
      continue;
    }

    const impact = defaultFeatureImpact(filePath);
    if (impact === undefined) {
      selectAllBehavioral = true;
      continue;
    }
    for (const domain of impact.hostDomains) {
      if (testsByDomain.has(domain)) behavioralDomains.add(domain);
    }
  }

  if (selectAllBehavioral) {
    for (const domain of testsByDomain.keys()) {
      behavioralDomains.add(domain);
    }
  }

  const rawSelected = new Set();
  for (const domain of behavioralDomains) {
    for (const testFile of testsByDomain.get(domain) ?? []) {
      rawSelected.add(testFile);
    }
  }
  for (const testFile of globalStructuralTests) rawSelected.add(testFile);
  for (const testFile of targetedTests) rawSelected.add(testFile);

  const selectedFiles = filterHostTestFiles([...rawSelected].filter(file => allTests.includes(file)).sort(), {
    layerMode,
    tier,
    isStaticHostTest,
    isCoreCliHostTest,
    wave0HostTriageTest,
  });
  const selectedSet = new Set(selectedFiles);
  const filteredGlobal = [...globalStructuralTests].filter(file => selectedSet.has(file)).sort();
  const filteredTargeted = [...targetedTests].filter(file => selectedSet.has(file) && !globalStructuralTests.has(file)).sort();
  const domains = [...new Set(selectedFiles.map(domainOfHostTest).filter(Boolean))].sort();

  // Non-literal dynamic import specifiers that the static evaluator cannot resolve are
  // reported explicitly with their conservative impact domain (the owning test domain)
  // instead of silently widening or dropping the selection.
  const unresolvedDynamicImports = [];
  const conservativeDomains = new Set();
  for (const testFile of selectedFiles) {
    const entries = graph.unresolvedDynamicImportsByTest?.get(testFile) ?? [];
    const domain = domainOfHostTest(testFile) ?? null;
    for (const entry of entries) {
      unresolvedDynamicImports.push({
        test: testFile,
        file: entry.file,
        specifier: entry.specifier,
        domain,
      });
      if (domain) conservativeDomains.add(domain);
    }
  }
  unresolvedDynamicImports.sort((a, b) => (a.test === b.test
    ? (a.file === b.file ? a.specifier.localeCompare(b.specifier) : a.file.localeCompare(b.file))
    : a.test.localeCompare(b.test)));

  return {
    toolchainPortability,
    behavioralDomains: [...behavioralDomains].sort(),
    globalStructuralTests: filteredGlobal,
    targetedTests: filteredTargeted,
    selectedFiles,
    domains,
    unresolvedDynamicImports,
    conservativeImpactDomains: [...conservativeDomains].sort(),
  };
}

export function validateHostTestReport(report, expectedSelection, { requireNonEmpty = true } = {}) {
  if (!report || typeof report !== 'object') {
    return { ok: false, reason: 'missing or invalid test report JSON' };
  }
  if (report.status !== 'PASS') {
    return { ok: false, reason: `host test report status is ${String(report.status)}` };
  }
  if (!Array.isArray(report.selectedFiles) || !Array.isArray(report.executedFiles)) {
    return { ok: false, reason: 'invalid test report: selectedFiles and executedFiles must be arrays' };
  }
  for (const field of ['totalTests', 'passedTests', 'failedTests', 'skippedTests']) {
    const val = report[field];
    if (!Number.isInteger(val) || val < 0) {
      return { ok: false, reason: `invalid test report: ${field} must be a non-negative integer (got ${String(val)})` };
    }
  }

  const expectedDomains = [...new Set(expectedSelection?.domains ?? [])].sort();
  const expectedFiles = [...new Set(expectedSelection?.selectedFiles ?? [])].sort();
  const reportedSelectedFiles = [...new Set(report.selectedFiles)].sort();
  const executedFiles = [...new Set(report.executedFiles)].sort();
  if (reportedSelectedFiles.length !== report.selectedFiles.length || executedFiles.length !== report.executedFiles.length) {
    return { ok: false, reason: 'duplicate entry in selectedFiles or executedFiles' };
  }
  const executedDomains = [...new Set(executedFiles.map(domainOfHostTest).filter(Boolean))].sort();

  if (requireNonEmpty && (expectedFiles.length === 0 || executedFiles.length === 0)) {
    return {
      ok: false,
      reason: `zero-hit selection or execution (expected ${expectedFiles.length} files, executed ${executedFiles.length} files)`,
    };
  }

  const expectedDomainSet = new Set(expectedDomains);
  const executedDomainSet = new Set(executedDomains);
  const missingDomains = expectedDomains.filter(domain => !executedDomainSet.has(domain));
  const unexpectedDomains = executedDomains.filter(domain => !expectedDomainSet.has(domain));
  if (missingDomains.length > 0 || unexpectedDomains.length > 0) {
    const parts = [];
    if (missingDomains.length > 0) parts.push(`missing domains [${missingDomains.join(', ')}]`);
    if (unexpectedDomains.length > 0) parts.push(`unexpected domains [${unexpectedDomains.join(', ')}]`);
    return {
      ok: false,
      reason: `domain mismatch (${parts.join('; ')}): expected [${expectedDomains.join(', ')}], executed [${executedDomains.join(', ')}]`,
    };
  }

  const expectedFileSet = new Set(expectedFiles);
  const reportedSelectedSet = new Set(reportedSelectedFiles);
  const missingReportedSelected = expectedFiles.filter(file => !reportedSelectedSet.has(file));
  const unexpectedReportedSelected = reportedSelectedFiles.filter(file => !expectedFileSet.has(file));
  if (missingReportedSelected.length > 0 || unexpectedReportedSelected.length > 0) {
    const parts = [];
    if (missingReportedSelected.length > 0) parts.push(`missing selectedFiles [${missingReportedSelected.join(', ')}]`);
    if (unexpectedReportedSelected.length > 0) parts.push(`unexpected selectedFiles [${unexpectedReportedSelected.join(', ')}]`);
    return {
      ok: false,
      reason: `selected file set mismatch (${parts.join('; ')})`,
    };
  }

  const executedFileSet = new Set(executedFiles);
  const missingFiles = expectedFiles.filter(file => !executedFileSet.has(file));
  const missingSelectedFiles = reportedSelectedFiles.filter(file => !executedFileSet.has(file));
  const unexpectedFiles = executedFiles.filter(file => !expectedFileSet.has(file));
  if (missingFiles.length > 0 || missingSelectedFiles.length > 0 || unexpectedFiles.length > 0) {
    const parts = [];
    const allMissing = [...new Set([...missingFiles, ...missingSelectedFiles])].sort();
    if (allMissing.length > 0) parts.push(`missed files [${allMissing.join(', ')}]`);
    if (unexpectedFiles.length > 0) parts.push(`unexpected files [${unexpectedFiles.join(', ')}]`);
    return {
      ok: false,
      reason: `executed file set mismatch (${parts.join('; ')})`,
    };
  }

  const { totalTests, passedTests, failedTests, skippedTests } = report;
  if (totalTests <= 0) {
    return { ok: false, reason: 'executed 0 test cases across selected files' };
  }
  if (failedTests > 0) {
    return { ok: false, reason: `${failedTests} test case(s) failed` };
  }
  if (skippedTests >= totalTests) {
    return { ok: false, reason: `all ${totalTests} executed test case(s) were skipped` };
  }
  if (passedTests <= 0) {
    return { ok: false, reason: `executed ${totalTests} test case(s) with 0 passed (all skipped, todo, or cancelled)` };
  }
  if (passedTests + skippedTests > totalTests) {
    return { ok: false, reason: 'passed and skipped counts exceed the total' };
  }

  return { ok: true };
}
