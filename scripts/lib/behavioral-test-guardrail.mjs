import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Legacy behavioral host test files that run real production code AND still contain
 * legacy source-text / regex assertions against production `.ets` / `.ts` files.
 *
 * Monotonic ratchet: never add new entries here. As tests are migrated to pure
 * behavioral execution (or split into L0 static vs L1 behavioral), remove them from
 * this set so it monotonically shrinks toward zero.
 */
export const LEGACY_MIXED_SOURCE_REGEX_TESTS = new Set([
  'tests/bookshelf/detail-removal-membership.test.ts',
  'tests/bookshelf/w6-h4-bookshelf-covers.test.ts',
  'tests/detail-reading/stale-catalog-recovery.test.ts',
  'tests/detail-reading/w6-h1-recovery-and-reading.test.ts',
  'tests/detail-reading/w6-h2-control-and-directory.test.ts',
  'tests/detail-reading/w65-error-diagnostics.test.ts',
  'tests/detail-reading/w7-h4-switch-and-detail-hero.test.ts',
  'tests/detail-reading/wb03-truth-brightness-consumer.test.ts',
  'tests/downloads/w7-h2-downloads-and-option-group.test.ts',
  'tests/manga/w6-h4-manga-restore.test.ts',
  'tests/manga/w65-manga-error-diagnostics.test.ts',
  'tests/navigation-geometry/button-geometry-decoupling.test.ts',
  'tests/navigation-geometry/w6-h3-chrome-web-controls.test.ts',
  'tests/settings-sync-rss/wb12-webdav-configuration-form.test.ts',
  'tests/source-management/w6-h6-source-webdav.test.ts',
  'tests/source-management/w7-h3-source-dialogs-webdav.test.ts',
]);

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete', 'await', 'yield', 'else', 'new', 'do',
]);

function isIdentStartCode(c) {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36;
}

function isIdentPartCode(c) {
  return isIdentStartCode(c) || (c >= 48 && c <= 57);
}

function isWsCode(c) {
  return c === 32 || c === 9 || c === 10 || c === 13 || c === 11 || c === 12;
}

function canStartRegex(prevChar, prevWord) {
  if (prevWord.length > 0) return REGEX_PRECEDING_KEYWORDS.has(prevWord);
  if (prevChar === '') return true;
  const code = prevChar.charCodeAt(0);
  return !')]}\'"`'.includes(prevChar) && !(code >= 48 && code <= 57);
}

/**
 * Strip comments while preserving string, template literal, and regex literal tokens
 * so regex literals containing quotes, `//`, or `[/*]` cannot desync comment stripping.
 */
function stripCommentsPreservingStrings(source) {
  const chunks = [];
  let copyFrom = 0;
  let i = 0;
  let state = 'code';
  const templateBraceStack = [];
  let braceDepth = 0;
  let regexCharClass = false;
  let identBuf = '';
  let prevChar = '';
  let prevWord = '';

  const flushCode = (end) => {
    if (end > copyFrom) chunks.push(source.slice(copyFrom, end));
  };

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (state === 'line_comment') {
      if (ch === '\n') {
        chunks.push('\n');
        i += 1;
        copyFrom = i;
        state = 'code';
        prevChar = '';
        prevWord = '';
      } else {
        i += 1;
      }
      continue;
    }

    if (state === 'block_comment') {
      if (ch === '*' && next === '/') {
        i += 2;
        copyFrom = i;
        state = 'code';
        prevChar = '';
        prevWord = '';
      } else {
        if (ch === '\n') chunks.push('\n');
        i += 1;
      }
      continue;
    }

    if (state === 'regex') {
      if (ch === '\\' && i + 1 < source.length) {
        i += 2;
      } else if (ch === '[') {
        regexCharClass = true;
        i += 1;
      } else if (ch === ']' && regexCharClass) {
        regexCharClass = false;
        i += 1;
      } else if (ch === '/' && !regexCharClass) {
        i += 1;
        while (i < source.length && /[a-z]/i.test(source[i])) i += 1;
        flushCode(i);
        copyFrom = i;
        state = 'code';
        prevChar = '/';
        prevWord = '';
      } else if (ch === '\n') {
        flushCode(i);
        copyFrom = i;
        state = 'code';
        prevChar = '';
        prevWord = '';
      } else {
        i += 1;
      }
      continue;
    }

    if (state === 'single' || state === 'double') {
      const quote = state === 'single' ? '\'' : '"';
      while (i < source.length) {
        const sc = source[i];
        if (sc === '\\' && i + 1 < source.length) {
          i += 2;
        } else if (sc === quote) {
          i += 1;
          flushCode(i);
          copyFrom = i;
          state = 'code';
          prevChar = quote;
          prevWord = '';
          break;
        } else {
          i += 1;
        }
      }
      if (state !== 'code') {
        flushCode(i);
        copyFrom = i;
        state = 'code';
      }
      continue;
    }

    if (state === 'template') {
      let hitInterpolation = false;
      while (i < source.length) {
        const tc = source[i];
        if (tc === '\\' && i + 1 < source.length) {
          i += 2;
        } else if (tc === '$' && source[i + 1] === '{') {
          templateBraceStack.push(braceDepth);
          braceDepth += 1;
          i += 2;
          flushCode(i);
          copyFrom = i;
          state = 'code';
          prevChar = '{';
          prevWord = '';
          hitInterpolation = true;
          break;
        } else if (tc === '`') {
          i += 1;
          flushCode(i);
          copyFrom = i;
          state = 'code';
          prevChar = '`';
          prevWord = '';
          break;
        } else {
          i += 1;
        }
      }
      if (!hitInterpolation && state === 'template') {
        flushCode(i);
        copyFrom = i;
        state = 'code';
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      flushCode(i);
      if (identBuf) { prevWord = identBuf; identBuf = ''; }
      i += 2;
      copyFrom = i;
      state = 'line_comment';
    } else if (ch === '/' && next === '*') {
      flushCode(i);
      if (identBuf) { prevWord = identBuf; identBuf = ''; }
      i += 2;
      copyFrom = i;
      state = 'block_comment';
    } else if (ch === '/' && canStartRegex(identBuf ? '' : prevChar, identBuf || prevWord)) {
      flushCode(i);
      if (identBuf) { prevWord = identBuf; identBuf = ''; }
      i += 1;
      state = 'regex';
      regexCharClass = false;
    } else if (ch === '\'') {
      identBuf = '';
      prevChar = '\'';
      prevWord = '';
      i += 1;
      state = 'single';
    } else if (ch === '"') {
      identBuf = '';
      prevChar = '"';
      prevWord = '';
      i += 1;
      state = 'double';
    } else if (ch === '`') {
      identBuf = '';
      prevChar = '`';
      prevWord = '';
      i += 1;
      state = 'template';
    } else {
      if (ch === '{') {
        braceDepth += 1;
      } else if (ch === '}') {
        if (braceDepth > 0) braceDepth -= 1;
        if (templateBraceStack.length > 0 && braceDepth === templateBraceStack[templateBraceStack.length - 1]) {
          templateBraceStack.pop();
          identBuf = '';
          prevChar = '}';
          prevWord = '';
          i += 1;
          state = 'template';
          continue;
        }
      }
      const chCode = ch.charCodeAt(0);
      if (isIdentPartCode(chCode)) {
        identBuf += ch;
      } else if (!isWsCode(chCode)) {
        prevWord = identBuf;
        identBuf = '';
        prevChar = ch;
      } else if (identBuf) {
        prevWord = identBuf;
        identBuf = '';
        prevChar = '';
      }
      i += 1;
    }
  }

  flushCode(source.length);
  return chunks.join('');
}

function collectTestFiles(dir, repoRoot) {
  if (!existsSync(dir)) return [];
  const results = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === 'helpers' || entry.name === 'node_modules') continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.name.endsWith('.test.ts')) {
        results.push(relative(repoRoot, full).replace(/\\/g, '/'));
      }
    }
  }
  return results.sort();
}

function extractBalancedCallArgs(source, callStartIndex) {
  const openParen = source.indexOf('(', callStartIndex);
  if (openParen < 0) return null;
  let depth = 1;
  let quote = null;
  let escaped = false;
  for (let i = openParen + 1; i < source.length; i += 1) {
    const ch = source[i];
    if (quote !== null) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        return { argsText: source.slice(openParen + 1, i), endIndex: i + 1 };
      }
    }
  }
  return null;
}

const PROD_PATH_HINT_RE = /entry\/src\/main\/ets|\.ets['"`]|\b(?:ETS_ROOT|ENTRY_ROOT|APP_ROOT)\b/;
const PURE_HOOK_READ_RE = /\breadFileSync\s*\(\s*fileURLToPath\s*\(\s*[A-Za-z_$][A-Za-z0-9_$]*\s*\)\s*,\s*['"]utf-?8['"]\s*\)/g;
const STATIC_IMPORT_FROM_RE = /^[ \t]*(?:import|export)\s+(?:type\s+)?(?:\*\s+as\s+[A-Za-z_$][A-Za-z0-9_$]*|[A-Za-z_$][A-Za-z0-9_$]*(?:\s*,\s*\{[^}]*\})?|\{[^}]*\})\s+from\s+['"][^'"]+['"]\s*;?/gm;
const DYNAMIC_IMPORT_SPECIFIER_RE = /\bimport\s*\(\s*['"][^'"]+['"]\s*\)/g;

/**
 * Determine whether any remaining `readFileSync(...)` call (or a wrapper helper
 * calling `readFileSync`) actually reads a production source path rather than
 * unrelated temp/JSON files alongside subprocess `new URL(...)` references.
 */
function hasProdSourceReadFileSync(source) {
  const varInits = new Map();
  const varDeclRe = /\b(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*([^;]+);/g;
  for (const m of source.matchAll(varDeclRe)) {
    const prev = varInits.get(m[1]) ?? '';
    varInits.set(m[1], `${prev}\n${m[2]}`);
  }

  const readHelpers = new Set();
  const fnRe = /\bfunction\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\([^)]*\)\s*(?::[^{=]+)?\{/g;
  for (const m of source.matchAll(fnRe)) {
    const fnName = m[1];
    const openBrace = m.index + m[0].length - 1;
    let depth = 1;
    let i = openBrace + 1;
    let quote = null;
    let escaped = false;
    while (i < source.length && depth > 0) {
      const ch = source[i];
      if (quote !== null) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '\'' || ch === '"' || ch === '`') {
        quote = ch;
        i += 1;
        continue;
      }
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      i += 1;
    }
    const body = source.slice(openBrace + 1, i - 1);
    if (/\breadFileSync\b/.test(body)) {
      if (PROD_PATH_HINT_RE.test(body)) return true;
      readHelpers.add(fnName);
    }
  }

  const readCallRe = /\breadFileSync\s*\(/g;
  for (const m of source.matchAll(readCallRe)) {
    const call = extractBalancedCallArgs(source, m.index);
    if (!call) continue;
    if (PROD_PATH_HINT_RE.test(call.argsText)) return true;
    for (const idMatch of call.argsText.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*)\b/g)) {
      const init = varInits.get(idMatch[1]);
      if (init && PROD_PATH_HINT_RE.test(init)) return true;
    }
  }

  for (const helper of readHelpers) {
    const helperCallRe = new RegExp(`\\b${helper}\\s*\\(`, 'g');
    for (const m of source.matchAll(helperCallRe)) {
      const call = extractBalancedCallArgs(source, m.index);
      if (!call) continue;
      if (PROD_PATH_HINT_RE.test(call.argsText)) return true;
      for (const idMatch of call.argsText.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*)\b/g)) {
        const init = varInits.get(idMatch[1]);
        if (init && PROD_PATH_HINT_RE.test(init)) return true;
      }
    }
  }

  return false;
}

/**
 * Scan behavioral tests (all `.test.ts` under `tests/` except `tests/helpers/` and `staticTestSet`)
 * for production-source `readFileSync` inspection outside pure module-execution loaders.
 */
export function scanBehavioralSourceRegexTests(repoRoot, staticTestSet = new Set()) {
  const testsDir = join(repoRoot, 'tests');
  const testFiles = collectTestFiles(testsDir, repoRoot);
  const flagged = [];

  for (const relPath of testFiles) {
    if (staticTestSet.has(relPath)) continue;
    const raw = readFileSync(join(repoRoot, relPath), 'utf8');
    const stripped = stripCommentsPreservingStrings(raw);

    const withoutImports = stripped
      .replace(STATIC_IMPORT_FROM_RE, '')
      .replace(DYNAMIC_IMPORT_SPECIFIER_RE, '')
      .replace(/\.pathname\.endsWith\s*\(\s*['"][^'"]+['"]\s*\)/g, '.pathname.endsWith("")');

    const usesModuleLoader = withoutImports.includes('stripTypeScriptTypes');
    const remaining = usesModuleLoader ? withoutImports.replace(PURE_HOOK_READ_RE, '') : withoutImports;

    if (!/\breadFileSync\b/.test(remaining)) continue;
    if (!hasProdSourceReadFileSync(remaining)) continue;

    flagged.push({
      file: relPath,
      reason: usesModuleLoader
        ? 'mixed behavioral + production-source readFileSync outside pure module loader'
        : 'behavioral test reads production source via readFileSync instead of executing runtime code',
    });
  }

  return flagged;
}

/**
 * Enforce that no behavioral host test (outside `STATIC_HOST_TESTS` and the shrinking legacy
 * mixed allowlist) reads production `.ets`/`.ts` source text via `readFileSync`.
 */
export function checkBehavioralTestGuardrail(
  repoRoot,
  staticTestSet = new Set(),
  legacySet = LEGACY_MIXED_SOURCE_REGEX_TESTS,
) {
  const flagged = scanBehavioralSourceRegexTests(repoRoot, staticTestSet);
  const violations = [];

  for (const entry of flagged) {
    if (!legacySet.has(entry.file)) {
      violations.push(
        `New/unclassified behavioral test reads production source text (${entry.reason}): ${entry.file}. ` +
          'Move pure source-regex assertions into STATIC_HOST_TESTS or execute real TS/ArkTS code directly.',
      );
    }
  }

  for (const legacyFile of legacySet) {
    if (staticTestSet.has(legacyFile)) {
      violations.push(
        `LEGACY_MIXED_SOURCE_REGEX_TESTS entry ${legacyFile} is already in STATIC_HOST_TESTS; remove it from legacySet.`,
      );
    } else if (!existsSync(join(repoRoot, legacyFile))) {
      violations.push(`LEGACY_MIXED_SOURCE_REGEX_TESTS entry does not exist on disk: ${legacyFile}`);
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    flagged,
    legacyCount: legacySet.size,
  };
}
