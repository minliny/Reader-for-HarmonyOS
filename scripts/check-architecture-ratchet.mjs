#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ETS_ROOT_RELATIVE = 'entry/src/main/ets';
export const DEFAULT_BASELINE_RELATIVE = 'scripts/architecture-ratchet-baseline.json';
const BYPASS_STORE_FILE_RE = /(?:IntentStore|IntentPreferences|IntentFile|ProgressJournal|SnapshotStore|LocalConfigurationReset)\.(?:ts|ets)$/;
const UI_COMPONENT_DECORATOR_RE = /@(?:Component|ComponentV2|Builder|Entry|CustomDialog)\b/;
const MUTABLE_STATIC_RE = /(?:^|\n|[;{])[ \t]*(?:(?:public|private|protected|declare|override)[ \t]+)*static[ \t]+(?!readonly\b|async\b|get\b|set\b|\{)([A-Za-z_$][A-Za-z0-9_$]*)[ \t]*(?:[?!][ \t]*)?(?:[:=;]|(?=\r?\n))/g;

const IDENT = '[A-Za-z_$][A-Za-z0-9_$]*';
const NAMED_CLAUSE = '\\{[^;{}]*\\}';
const NAMESPACE_CLAUSE = `\\*\\s*as\\s+${IDENT}`;
const IMPORT_CLAUSE = `(?:(?:type|lazy)\\b\\s*)?(?:${IDENT}(?:\\s*,\\s*(?:${NAMESPACE_CLAUSE}|${NAMED_CLAUSE}))?|${NAMESPACE_CLAUSE}|${NAMED_CLAUSE})`;
const EXPORT_CLAUSE = `(?:type\\b\\s*)?(?:\\*|${NAMESPACE_CLAUSE}|${NAMED_CLAUSE})`;
const STATIC_MODULE_RE = new RegExp(
  `\\b(?:import\\b(?:\\s*(${IMPORT_CLAUSE})\\s*\\bfrom\\b)?|export\\b\\s*(${EXPORT_CLAUSE})\\s*\\bfrom\\b)\\s*['"]([ \\n]*)['"]`,
  'dg',
);
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*(['"`])([ \n]*)\1\s*,?\s*\)/dg;

const BUILD_PROFILE_TARGET_RE = /(?:^|\/)build\/default\/generated\/profile\/default\/BuildProfile(?:\.(?:e)?ts)?$/;
const READING_CTX_CONTROLLERS_RE = /\bthis\.ctx\.controllers\./g;
const ARKTS_STATIC_BLOCK_RE = /(?:^|\n)[ \t]*static[ \t]*\{/;
const NON_ARKTS_RUNTIME_GLOBALS_RE = /\b(?:AbortController|structuredClone)\b/;
const RAW_FILE_URI_STAT_RE = /\bfileIo\.(?:lstat|stat)\(\s*(?:uri|fileUri|documentUri|sourceUri)\b/;
const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete', 'await', 'yield', 'else', 'new', 'do',
]);
const READONLY_TYPE_RE = /\b(?:ReadonlyMap|ReadonlySet|ReadonlyArray|Readonly)\b|\breadonly\s+/;
const IMMUTABLE_WRAPPER_RE = /\bObject\.freeze\b|\bas\s+const\b/;
const COLLECTION_MUTATOR_RE = /^(?:set|add|delete|clear|push|pop|shift|unshift|splice|sort|reverse|fill)$/;
const COLLECTION_ACCESSOR_RE = /^(?:get|values|keys|entries)$/;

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
 * Strip comments, regex bodies, and string contents while preserving exact line breaks
 * and optionally keeping `${...}` template interpolation expressions intact.
 */
function sanitizeSource(rawSource, { preserveTemplateExpressions = true } = {}) {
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

  const flushCode = (endIdx) => {
    if (endIdx > copyFrom) chunks.push(rawSource.slice(copyFrom, endIdx));
  };
  const pushBlanked = (startIdx, endIdx) => {
    const slice = rawSource.slice(startIdx, endIdx);
    chunks.push(slice.includes('\n') ? slice.replace(/[^\n]/g, ' ') : ' '.repeat(slice.length));
  };

  while (i < rawSource.length) {
    const ch = rawSource[i];
    const next = rawSource[i + 1];

    if (state === 'line_comment') {
      const nl = rawSource.indexOf('\n', i);
      const stop = nl === -1 ? rawSource.length : nl;
      pushBlanked(i, stop);
      i = stop;
      copyFrom = i;
      state = 'code';
      continue;
    }
    if (state === 'block_comment') {
      const end = rawSource.indexOf('*/', i);
      const stop = end === -1 ? rawSource.length : end + 2;
      pushBlanked(i, stop);
      i = stop;
      copyFrom = i;
      state = 'code';
      continue;
    }
    if (state === 'regex') {
      const start = i;
      while (i < rawSource.length) {
        const rc = rawSource[i];
        if (rc === '\\' && i + 1 < rawSource.length && rawSource[i + 1] !== '\n') {
          i += 2;
        } else if (rc === '\n') {
          regexCharClass = false;
          state = 'code';
          break;
        } else if (rc === '[' && !regexCharClass) {
          regexCharClass = true;
          i += 1;
        } else if (rc === ']' && regexCharClass) {
          regexCharClass = false;
          i += 1;
        } else if (rc === '/' && !regexCharClass) {
          pushBlanked(start, i);
          chunks.push('/');
          i += 1;
          copyFrom = i;
          state = 'code';
          prevChar = '/';
          prevWord = '';
          break;
        } else {
          i += 1;
        }
      }
      if (state === 'regex') {
        pushBlanked(start, i);
        copyFrom = i;
        state = 'code';
      }
      continue;
    }
    if (state === 'single' || state === 'double') {
      const quote = state === 'single' ? "'" : '"';
      const start = i;
      while (i < rawSource.length) {
        const sc = rawSource[i];
        if (sc === '\\' && i + 1 < rawSource.length) {
          i += 2;
        } else if (sc === quote) {
          pushBlanked(start, i);
          chunks.push(quote);
          i += 1;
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
        pushBlanked(start, i);
        copyFrom = i;
        state = 'code';
      }
      continue;
    }
    if (state === 'template') {
      const start = i;
      let hitInterpolation = false;
      while (i < rawSource.length) {
        const tc = rawSource[i];
        if (tc === '\\' && i + 1 < rawSource.length) {
          i += 2;
        } else if (preserveTemplateExpressions && tc === '$' && rawSource[i + 1] === '{') {
          pushBlanked(start, i);
          chunks.push('${');
          templateBraceStack.push(braceDepth);
          braceDepth += 1;
          i += 2;
          copyFrom = i;
          state = 'code';
          prevChar = '{';
          prevWord = '';
          hitInterpolation = true;
          break;
        } else if (tc === '`') {
          pushBlanked(start, i);
          chunks.push('`');
          i += 1;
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
        pushBlanked(start, i);
        copyFrom = i;
        state = 'code';
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      flushCode(i);
      if (identBuf) { prevWord = identBuf; identBuf = ''; }
      chunks.push('  ');
      i += 2;
      copyFrom = i;
      state = 'line_comment';
    } else if (ch === '/' && next === '*') {
      flushCode(i);
      if (identBuf) { prevWord = identBuf; identBuf = ''; }
      chunks.push('  ');
      i += 2;
      copyFrom = i;
      state = 'block_comment';
    } else if (ch === '/' && canStartRegex(identBuf ? '' : prevChar, identBuf || prevWord)) {
      flushCode(i);
      if (identBuf) { prevWord = identBuf; identBuf = ''; }
      chunks.push('/');
      i += 1;
      copyFrom = i;
      state = 'regex';
      regexCharClass = false;
    } else if (ch === "'") {
      flushCode(i);
      chunks.push("'");
      identBuf = '';
      prevChar = "'";
      prevWord = '';
      i += 1;
      copyFrom = i;
      state = 'single';
    } else if (ch === '"') {
      flushCode(i);
      chunks.push('"');
      identBuf = '';
      prevChar = '"';
      prevWord = '';
      i += 1;
      copyFrom = i;
      state = 'double';
    } else if (ch === '`') {
      flushCode(i);
      chunks.push('`');
      identBuf = '';
      prevChar = '`';
      prevWord = '';
      i += 1;
      copyFrom = i;
      state = 'template';
    } else {
      if (ch === '{') {
        braceDepth += 1;
      } else if (ch === '}') {
        if (braceDepth > 0) braceDepth -= 1;
        if (templateBraceStack.length > 0 && braceDepth === templateBraceStack[templateBraceStack.length - 1]) {
          templateBraceStack.pop();
          flushCode(i);
          chunks.push('}');
          identBuf = '';
          prevChar = '}';
          prevWord = '';
          i += 1;
          copyFrom = i;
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
  flushCode(rawSource.length);
  return chunks.join('');
}

// Match syntax only on the equal-length mask. Only the specifier needs its original text.
function staticModuleStatements(text, sanitized) {
  const statements = [];
  let pureReexport = true;
  let end = 0;
  for (const match of sanitized.matchAll(STATIC_MODULE_RE)) {
    const [, importClause, exportClause] = match;
    const [start, stop] = match.indices[3];
    const spec = text.slice(start, stop);
    const isExport = exportClause !== undefined;
    const clause = importClause ?? exportClause;
    statements.push({ spec, isExport, sideEffect: clause === undefined, typeOnly: isTypeOnlyImportClause(clause ?? '') });
    pureReexport &&= isExport && spec.startsWith('.') && !/[^;\s]/.test(sanitized.slice(end, match.index));
    end = match.index + match[0].length;
  }
  return { statements, pureReexport: pureReexport && !/[^;\s]/.test(sanitized.slice(end)) };
}

function countLines(text) {
  if (text.length === 0) return 0;
  return text.endsWith('\n') ? text.slice(0, -1).split('\n').length : text.split('\n').length;
}

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

function isTypeOnlyImportClause(rawClause) {
  const clause = rawClause.trim();
  if (/^type(?:\s*[{*]|\s+[A-Za-z_$])/.test(clause)) {
    return true;
  }
  if (clause.startsWith('{') && clause.endsWith('}')) {
    const specs = clause
      .slice(1, -1)
      .split(',')
      .map(part => part.trim())
      .filter(Boolean);
    // `{ type as key }` aliases a value named "type".
    return specs.length > 0 && specs.every(spec => /^type\s+\S/.test(spec) && !/^type\s+as\s+\S+$/.test(spec));
  }
  return false;
}

const ETS_STRUCT_KEYWORD_RE = /\bstruct\b/g;
const ETS_DECORATOR_RE = /@[A-Za-z_$][A-Za-z0-9_$]*(?:[ \t]*\([^()\n]*\))?/g;
const ETS_ENUM_KEYWORD_RE = /\benum\b/g;

function blankPreservingLines(slice) {
  return slice.includes('\n') ? slice.replace(/[^\n]/g, ' ') : ' '.repeat(slice.length);
}

function applyEqualLengthEdits(text, edits) {
  if (edits.length === 0) return text;
  edits.sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const edit of edits) {
    if (edit.start < cursor) continue;
    out += text.slice(cursor, edit.start) + edit.replacement;
    cursor = edit.end;
  }
  return out + text.slice(cursor);
}

// ArkTS-only declarations are rewritten in place (same length) so TypeScript syntax stripping can
// still provide an equal-length value view: decorators become whitespace and `struct` becomes `class `.
function toStrippableSource(text, sanitized) {
  const edits = [];
  for (const match of sanitized.matchAll(ETS_DECORATOR_RE)) {
    const end = match.index + match[0].length;
    edits.push({ start: match.index, end, replacement: blankPreservingLines(text.slice(match.index, end)) });
  }
  for (const match of sanitized.matchAll(ETS_STRUCT_KEYWORD_RE)) {
    const before = match.index > 0 ? sanitized[match.index - 1] : '';
    if (before === '.' || isIdentPartCode(before.charCodeAt(0))) continue;
    let next = match.index + match[0].length;
    while (next < sanitized.length && isWsCode(sanitized.charCodeAt(next))) next += 1;
    if (!isIdentStartCode(sanitized.charCodeAt(next))) continue;
    edits.push({ start: match.index, end: match.index + match[0].length, replacement: 'class ' });
  }
  return applyEqualLengthEdits(text, edits);
}

// Strip-only TypeScript rejects enum declarations, which would otherwise force the whole file into
// the conservative fallback and turn pure type-position import() queries into value edges. Rewrite
// each enum declaration in place to an equal-length erasable `let` binding; enum initializers cannot
// contain literal dynamic imports, and the subsequent strip erases every type reference to it.
function rewriteErasableEnums(sanitized) {
  const edits = [];
  for (const match of sanitized.matchAll(ETS_ENUM_KEYWORD_RE)) {
    const start = match.index;
    const before = start > 0 ? sanitized[start - 1] : '';
    if (before === '.' || isIdentPartCode(before.charCodeAt(0))) continue;
    let cursor = start + match[0].length;
    while (cursor < sanitized.length && isWsCode(sanitized.charCodeAt(cursor))) cursor += 1;
    if (!isIdentStartCode(sanitized.charCodeAt(cursor))) continue;
    while (cursor < sanitized.length && isIdentPartCode(sanitized.charCodeAt(cursor))) cursor += 1;
    while (cursor < sanitized.length && isWsCode(sanitized.charCodeAt(cursor))) cursor += 1;
    if (sanitized[cursor] !== '{') continue;
    let depth = 0;
    let end = -1;
    for (let i = cursor; i < sanitized.length; i += 1) {
      if (sanitized[i] === '{') depth += 1;
      else if (sanitized[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end === -1) continue;
    const block = sanitized.slice(cursor, end + 1);
    if (/\bimport\b/.test(block)) continue;
    edits.push({ start, end: start + match[0].length, replacement: 'let ' });
    edits.push({ start: cursor, end: end + 1, replacement: ';' + blankPreservingLines(block.slice(1)) });
    let wordEnd = start - 1;
    while (wordEnd >= 0 && isWsCode(sanitized.charCodeAt(wordEnd))) wordEnd -= 1;
    if (wordEnd >= 0) {
      let wordStart = wordEnd;
      while (wordStart >= 0 && isIdentPartCode(sanitized.charCodeAt(wordStart))) wordStart -= 1;
      const modifier = sanitized.slice(wordStart + 1, wordEnd + 1);
      if (modifier === 'const' || modifier === 'declare') {
        edits.push({
          start: wordStart + 1,
          end: wordEnd + 1,
          replacement: blankPreservingLines(sanitized.slice(wordStart + 1, wordEnd + 1)),
        });
      }
    }
  }
  return applyEqualLengthEdits(sanitized, edits);
}

function stripTypeScriptView(text, sanitized) {
  try {
    // Comments and string/template text are already masked to spaces, so only type syntax remains
    // for Node to erase; its equal-length output keeps every original offset stable.
    const erasable = rewriteErasableEnums(sanitized);
    const stripped = stripTypeScriptTypes(toStrippableSource(erasable, erasable), { mode: 'strip' });
    return stripped.length === text.length ? stripped : null;
  } catch {
    return null;
  }
}

// Only literal relative specifiers are statically determinable. For erasable ts/ets, the
// equal-length stripped view tells which `import(...)` calls remain in value positions; comments,
// strings and non-literal specifiers never match. Other non-standard ETS and non-erasable
// TypeScript keep the previous literal dynamic and static edges instead of silently dropping the file.
function dynamicModuleSpecs(text, sanitized) {
  const candidates = [];
  for (const match of sanitized.matchAll(DYNAMIC_IMPORT_RE)) {
    const prevCode = match.index > 0 ? sanitized.charCodeAt(match.index - 1) : 0;
    const spread = prevCode === 46 && sanitized.slice(Math.max(0, match.index - 3), match.index) === '...';
    if ((prevCode === 46 && !spread) || isIdentPartCode(prevCode)) continue;
    candidates.push(match);
  }
  if (candidates.length === 0) return [];
  const stripped = stripTypeScriptView(text, sanitized);
  const specs = [];
  for (const match of candidates) {
    if (stripped !== null && stripped.slice(match.index, match.index + 6) !== 'import') continue;
    const [start, stop] = match.indices[2];
    const spec = text.slice(start, stop);
    if (spec.startsWith('.')) specs.push(spec);
  }
  return specs;
}

function resolveEtsModule(target, etsFileSet) {
  const candidates = [
    target,
    `${target}.ts`,
    `${target}.ets`,
    `${target}/index.ts`,
    `${target}/index.ets`,
  ];
  for (const candidate of candidates) {
    if (etsFileSet.has(candidate)) return candidate;
  }
  return undefined;
}

function findStronglyConnectedCycles(nodes, adjacency) {
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const stack = [];
  const onStack = new Set();
  const cycles = [];

  function strongConnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adjacency.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const component = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      if (component.length > 1) {
        cycles.push(component.sort((a, b) => a.localeCompare(b)));
      }
    }
  }

  for (const node of nodes) {
    if (!indices.has(node)) {
      strongConnect(node);
    }
  }
  return cycles.sort((a, b) => a.join(' -> ').localeCompare(b.join(' -> ')));
}

function collectSourceFiles(etsRoot, dir = etsRoot, acc = []) {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(etsRoot, fullPath, acc);
    } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.ets'))) {
      acc.push(fullPath);
    }
  }
  return acc;
}

function toPosixRelative(etsRoot, fullPath) {
  return posix.normalize(fullPath.slice(etsRoot.length + 1).replaceAll('\\', '/'));
}

function sortedRecord(map) {
  const out = {};
  for (const key of [...map.keys()].sort((a, b) => a.localeCompare(b))) {
    out[key] = map.get(key);
  }
  return out;
}

function sortedNestedRecord(map) {
  const out = {};
  for (const key of [...map.keys()].sort((a, b) => a.localeCompare(b))) {
    out[key] = sortedRecord(map.get(key));
  }
  return out;
}

function extractBalancedStatement(code, startIdx) {
  let depth = 0;
  for (let i = startIdx; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if ((ch === ')' || ch === ']' || ch === '}') && depth > 0) depth -= 1;
    else if (ch === ';' && depth === 0) return { text: code.slice(startIdx, i + 1), endIdx: i + 1 };
  }
  const endIdx = Math.min(code.length, startIdx + 400);
  return { text: code.slice(startIdx, endIdx), endIdx };
}

function extractBalancedBraceBody(source, openBraceIdx) {
  let depth = 0;
  for (let i = openBraceIdx; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return { body: source.slice(openBraceIdx + 1, i), closeIdx: i };
    }
  }
  return { body: source.slice(openBraceIdx + 1), closeIdx: source.length - 1 };
}

function isAssignmentOperatorAt(code, idx) {
  const ch = code[idx];
  if (ch === '=' && code[idx + 1] !== '=' && code[idx + 1] !== '>') return true;
  if ((ch === '+' && code[idx + 1] === '+') || (ch === '-' && code[idx + 1] === '-')) return true;
  if ('+-*/%&|^'.includes(ch) && code[idx + 1] === '=') return true;
  if ((code.startsWith('<<=', idx) || code.startsWith('>>=', idx) || code.startsWith('??=', idx)) ||
    code.startsWith('>>>=', idx)) {
    return true;
  }
  return false;
}

function skipWs(code, idx) {
  let i = idx;
  while (i < code.length && isWsCode(code.charCodeAt(i))) i += 1;
  return i;
}

function skipParens(code, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < code.length; i += 1) {
    if (code[i] === '(') depth += 1;
    else if (code[i] === ')') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return openIdx + 1;
}

function skipBrackets(code, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < code.length; i += 1) {
    if (code[i] === '[') depth += 1;
    else if (code[i] === ']') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return openIdx + 1;
}

/**
 * Detect whether the token ending at `end` has a postfix write/mutator:
 * `=`, `++`, `.set(...)`, `.get(...).set(...)`, `.prop =`, or `[...] =`.
 */
function hasPostfixMutation(code, end) {
  let cursor = skipWs(code, end);
  if (isAssignmentOperatorAt(code, cursor)) return true;
  if (code[cursor] === '?' && code[cursor + 1] === '.') cursor += 1;
  if (code[cursor] === '.') {
    const memberAfter = skipWs(code, cursor + 1);
    const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(code.slice(memberAfter, memberAfter + 60));
    if (!m) return false;
    const member = m[0];
    let mAfter = skipWs(code, memberAfter + member.length);
    if (COLLECTION_ACCESSOR_RE.test(member) && code[mAfter] === '(') {
      mAfter = skipWs(code, skipParens(code, mAfter));
      if (code[mAfter] === '?' && code[mAfter + 1] === '.') mAfter += 1;
      if (code[mAfter] !== '.') return false;
      const chained = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(code.slice(mAfter + 1, mAfter + 61));
      return Boolean(chained && COLLECTION_MUTATOR_RE.test(chained[0]));
    }
    return (COLLECTION_MUTATOR_RE.test(member) && code[mAfter] === '(') || isAssignmentOperatorAt(code, mAfter);
  }
  if (code[cursor] === '[') {
    const afterBracket = skipWs(code, skipBrackets(code, cursor));
    return isAssignmentOperatorAt(code, afterBracket);
  }
  return false;
}

/**
 * Single-pass O(N) mutation profiler per file.
 * Records:
 * - braceDepths: depth at each character offset
 * - directWrites: identifier -> [{offset, depth}] for writes (`x =`, `++x`, `x.set(...)`, `x.prop =`, etc.)
 * - propWrites: property name -> [{offset, isThis}] for `.prop.set(...)`, `.prop[k] =`, `.prop.sub =`, etc.
 * - escapedRefs: set of static field names passed into value expressions (`= Cls.field`, `: Cls.field`, etc.)
 */
function buildMutationProfile(sanitizedCode) {
  const len = sanitizedCode.length;
  const braceDepths = new Int32Array(len);
  const directWrites = new Map();
  const propWrites = new Map();
  const escapedRefs = new Set();

  const addDirect = (name, offset, depth) => {
    let list = directWrites.get(name);
    if (!list) {
      list = [];
      directWrites.set(name, list);
    }
    list.push({ offset, depth });
  };
  const addProp = (name, offset, isThis) => {
    let list = propWrites.get(name);
    if (!list) {
      list = [];
      propWrites.set(name, list);
    }
    list.push({ offset, isThis });
  };

  let depth = 0;
  for (let i = 0; i < len; i += 1) {
    const ch = sanitizedCode[i];
    braceDepths[i] = depth;
    if (ch === '{') {
      depth += 1;
      continue;
    }
    if (ch === '}') {
      if (depth > 0) depth -= 1;
      continue;
    }

    // Prefix ++ / --
    if ((ch === '+' && sanitizedCode[i + 1] === '+') || (ch === '-' && sanitizedCode[i + 1] === '-')) {
      const after = skipWs(sanitizedCode, i + 2);
      const idMatch = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(sanitizedCode.slice(after, after + 80));
      if (idMatch) {
        if (idMatch[0] === 'this' && sanitizedCode[after + 4] === '.') {
          const propMatch = /^\.([A-Za-z_$][A-Za-z0-9_$]*)/.exec(sanitizedCode.slice(after + 4, after + 84));
          if (propMatch) addProp(propMatch[1], i, true);
        } else {
          addDirect(idMatch[0], after, depth);
        }
      }
      i += 1;
      continue;
    }

    const chCode = ch.charCodeAt(0);
    if (!isIdentStartCode(chCode)) continue;
    const prevCode = i > 0 ? sanitizedCode.charCodeAt(i - 1) : 0;
    if (isIdentPartCode(prevCode)) continue;
    const prev = i > 0 ? sanitizedCode[i - 1] : '';

    let end = i + 1;
    while (end < len && isIdentPartCode(sanitizedCode.charCodeAt(end))) end += 1;
    const ident = sanitizedCode.slice(i, end);

    if (prev === '.') {
      let dotIdx = i - 1;
      while (dotIdx > 0 && isWsCode(sanitizedCode.charCodeAt(dotIdx - 1))) dotIdx -= 1;
      const isOptional = sanitizedCode[dotIdx - 1] === '?';
      const recvEnd = isOptional ? dotIdx - 1 : dotIdx;
      const isThis = recvEnd >= 4 && sanitizedCode.slice(recvEnd - 4, recvEnd) === 'this' &&
        (recvEnd === 4 || !isIdentPartCode(sanitizedCode.charCodeAt(recvEnd - 5)));
      let recvStart = recvEnd;
      while (recvStart > 0 && isIdentPartCode(sanitizedCode.charCodeAt(recvStart - 1))) recvStart -= 1;
      const recvName = sanitizedCode.slice(recvStart, recvEnd);
      const recvFirst = recvName.charCodeAt(0);
      const isPascalRecv = recvFirst >= 65 && recvFirst <= 90 && (recvStart === 0 || sanitizedCode[recvStart - 1] !== '.');

      if (hasPostfixMutation(sanitizedCode, end)) {
        addProp(ident, i, isThis);
        if (isPascalRecv) addDirect(ident, i, depth);
      }
      if (isPascalRecv) {
        const beforeRecv = recvStart > 0 ? sanitizedCode.slice(Math.max(0, recvStart - 20), recvStart).trimEnd() : '';
        const lastChar = beforeRecv[beforeRecv.length - 1] ?? '';
        if (lastChar === ':' || lastChar === '=' || lastChar === ',' || lastChar === '(') {
          escapedRefs.add(ident);
        }
      }
      i = end - 1;
      continue;
    }

    if (hasPostfixMutation(sanitizedCode, end)) {
      addDirect(ident, i, depth);
    }
    i = end - 1;
  }

  return { braceDepths, directWrites, propWrites, escapedRefs };
}

function hasMutableStaticField(sanitizedCode) {
  MUTABLE_STATIC_RE.lastIndex = 0;
  let match;
  while ((match = MUTABLE_STATIC_RE.exec(sanitizedCode)) !== null) {
    const afterName = sanitizedCode.slice(match.index + match[0].length);
    if (/^\s*(?:<[^>]*>\s*)?\(/.test(afterName)) continue;
    return true;
  }
  return false;
}

function hasDirectWrite(profile, name, { minDepth = 0, excludeRange } = {}) {
  const hits = profile.directWrites.get(name);
  if (!hits) return false;
  return hits.some(hit => {
    if (hit.depth < minDepth) return false;
    if (excludeRange && hit.offset >= excludeRange[0] && hit.offset <= excludeRange[1]) return false;
    return true;
  });
}

function countModuleMutableState(sanitizedCode, profile, importerEntries) {
  let count = 0;
  const topDeclRe = /(?:^|\n)[ \t]*(export[ \t]+)?(?:(declare)[ \t]+)?(let|var|const)[ \t]+([A-Za-z_$][A-Za-z0-9_$]*|\{[^}\n]+\}|\[[^\]\n]+\])/g;
  let match;
  while ((match = topDeclRe.exec(sanitizedCode)) !== null) {
    if (match[2] === 'declare') continue;
    if (profile.braceDepths[match.index] !== 0) continue;
    const isExported = Boolean(match[1]);
    const kind = match[3];
    const target = match[4];
    const names = (target.startsWith('{') || target.startsWith('['))
      ? [...target.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*)\b/g)].map(m => m[1])
      : [target];
    const { text: stmt, endIdx } = extractBalancedStatement(sanitizedCode, match.index);
    const afterDecl = stmt.slice(match[0].length);

    if (kind === 'let' || kind === 'var') {
      for (const name of names) {
        if (hasDirectWrite(profile, name, { excludeRange: [match.index, endIdx - 1] })) {
          count += 1;
        }
      }
      continue;
    }

    // const: classified strictly by real write (runtime depth > 0 in declaring file or any importing file).
    const colonIdx = afterDecl.indexOf(':');
    const eqIdx = afterDecl.indexOf('=');
    const typeAnn = colonIdx >= 0 && (eqIdx < 0 || colonIdx < eqIdx)
      ? afterDecl.slice(colonIdx + 1, eqIdx >= 0 ? eqIdx : undefined)
      : '';
    const rhs = eqIdx >= 0 ? afterDecl.slice(eqIdx + 1) : '';
    if (READONLY_TYPE_RE.test(typeAnn) || IMMUTABLE_WRAPPER_RE.test(rhs)) continue;

    for (const name of names) {
      const localRuntimeWrite = hasDirectWrite(profile, name, { minDepth: 1 });
      const importerWrite = isExported && importerEntries.some(imp => hasDirectWrite(imp.profile, name, { minDepth: 0 }));
      if (localRuntimeWrite || importerWrite) {
        count += 1;
      }
    }
  }
  return count;
}

function collectClassAndStructSpans(sanitizedCode) {
  const spans = [];
  const ownerRe = /(?:^|\n)[ \t]*(export(?:[ \t]+default)?[ \t]+)?(?:abstract[ \t]+)?(?:class|struct)[ \t]+([A-Za-z_$][A-Za-z0-9_$]*)(?:[^{};]*)\{/g;
  let match;
  while ((match = ownerRe.exec(sanitizedCode)) !== null) {
    const openBraceIdx = match.index + match[0].length - 1;
    const { body, closeIdx } = extractBalancedBraceBody(sanitizedCode, openBraceIdx);
    let ctorRange;
    const ctorRe = /\bconstructor\s*\(/g;
    let cm;
    while ((cm = ctorRe.exec(body)) !== null) {
      const parenStart = openBraceIdx + 1 + cm.index + cm[0].length - 1;
      const afterParams = skipWs(sanitizedCode, skipParens(sanitizedCode, parenStart));
      if (sanitizedCode[afterParams] === '{') {
        const ctorEnd = extractBalancedBraceBody(sanitizedCode, afterParams).closeIdx;
        ctorRange = [afterParams, ctorEnd];
        break;
      }
    }
    spans.push({
      exported: Boolean(match[1]),
      ownerName: match[2],
      openBraceIdx,
      closeIdx,
      ctorRange,
    });
  }
  return spans;
}

function findAssignmentEqualsIndex(text) {
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '=' && text[i + 1] !== '=' && text[i + 1] !== '>') {
      return i;
    }
  }
  return -1;
}

function parseReadonlyDecl(afterName) {
  const eqIdx = findAssignmentEqualsIndex(afterName);
  const typeAnn = eqIdx >= 0 ? afterName.slice(0, eqIdx) : afterName;
  const rhs = eqIdx >= 0 ? afterName.slice(eqIdx + 1) : '';
  const isExplicitReadonly = READONLY_TYPE_RE.test(typeAnn) || IMMUTABLE_WRAPPER_RE.test(rhs);
  const isCallback = /=>/.test(typeAnn);
  const isCollection = /^\s*(?:new\s+(?:Map|Set|WeakMap|WeakSet|Array)\b|\[|\{)/.test(rhs) ||
    /\b(?:Map|Set|WeakMap|WeakSet|Array)\s*</.test(typeAnn) ||
    /\[\]\s*$/.test(typeAnn.trim());
  const isObjectSingleton = /^\s*new\s+[A-Z][A-Za-z0-9_$]*(?:\s*<[^>]*>)?\s*\(/.test(rhs);
  return { isExplicitReadonly, isCallback, isCollection, isObjectSingleton };
}

function countReadonlyMutableState(sanitizedCode, profile, importerEntries) {
  let count = 0;
  const staticReadonlyRe = /(?:^|\n|[;{])[ \t]*(?:(?:public|private|protected)[ \t]+)?static[ \t]+readonly[ \t]+([A-Za-z_$][A-Za-z0-9_$]*)\b/g;
  let match;
  while ((match = staticReadonlyRe.exec(sanitizedCode)) !== null) {
    const name = match[1];
    const { text: stmt } = extractBalancedStatement(sanitizedCode, match.index);
    const afterName = stmt.slice(match[0].length);
    const { isExplicitReadonly, isCollection, isObjectSingleton } = parseReadonlyDecl(afterName);
    if (isExplicitReadonly || (!isCollection && !isObjectSingleton)) continue;

    const mutatedLocally = hasDirectWrite(profile, name) || (profile.propWrites.get(name)?.length ?? 0) > 0;
    const escapedLocally = profile.escapedRefs.has(name);
    const isSingletonHolder = isObjectSingleton &&
      /^(?:instance|state|store|runtime|handoff|writer|coordinator|sequence|lane|pool|measurement|chromeCoordinator)$/i.test(name);
    if (mutatedLocally || escapedLocally || isSingletonHolder) {
      count += 1;
    }
  }

  const ownerSpans = collectClassAndStructSpans(sanitizedCode);
  for (const owner of ownerSpans) {
    if (!owner.exported) continue;
    const ownerBody = sanitizedCode.slice(owner.openBraceIdx + 1, owner.closeIdx);
    const propRe = /(?:^|\n|[;{])[ \t]*(?:(public|private|protected)[ \t]+)?readonly[ \t]+([A-Za-z_$][A-Za-z0-9_$]*)\b/g;
    let pm;
    while ((pm = propRe.exec(ownerBody)) !== null) {
      if (pm[1] === 'private') continue;
      const lineStart = ownerBody.lastIndexOf('\n', pm.index) + 1;
      const prefix = ownerBody.slice(lineStart, pm.index + pm[0].length);
      if (/\bstatic\b/.test(prefix)) continue;
      const absIdx = owner.openBraceIdx + 1 + pm.index;
      const name = pm[2];
      const { text: stmt } = extractBalancedStatement(sanitizedCode, absIdx);
      const afterName = stmt.slice(pm[0].length);
      const { isExplicitReadonly, isCallback, isCollection } = parseReadonlyDecl(afterName);
      if (isCallback || isExplicitReadonly || !isCollection) continue;

      const localPropWrites = profile.propWrites.get(name) ?? [];
      const mutOutsideCtorLocally = localPropWrites.some(w =>
        !owner.ctorRange || w.offset < owner.ctorRange[0] || w.offset > owner.ctorRange[1],
      );
      const mutInImporters = importerEntries.some(imp => (imp.profile.propWrites.get(name)?.length ?? 0) > 0);
      if (mutOutsideCtorLocally || mutInImporters) {
        count += 1;
      }
    }
  }
  return count;
}

function scanCatchBlocks(rawText, sanitizedText) {
  let bareEmptyCount = 0;
  let silentVoidCount = 0;
  const catchHeaderRe = /\bcatch\s*(?:\([^)]*\))?\s*\{/g;
  let match;
  while ((match = catchHeaderRe.exec(sanitizedText)) !== null) {
    const openIdx = match.index + match[0].length - 1;
    const { body: sanitizedBody } = extractBalancedBraceBody(sanitizedText, openIdx);
    const rawBody = rawText.slice(openIdx + 1, openIdx + 1 + sanitizedBody.length);
    const hasRationaleComment = /\/\/|\/\*/.test(rawBody);
    const trimmedCode = sanitizedBody.trim();
    const withoutParamVoid = trimmedCode
      .replace(/^(?:;\s*)+/, '')
      .replace(/\bvoid\s+[A-Za-z_$][A-Za-z0-9_$]*\s*;?/g, '')
      .replace(/;/g, '')
      .trim();

    if (withoutParamVoid.length === 0) {
      if (!hasRationaleComment) {
        bareEmptyCount += 1;
      }
      continue;
    }
    if (/^return\s*;?$/.test(trimmedCode) && !hasRationaleComment) {
      silentVoidCount += 1;
    }
  }
  return { bareEmptyCount, silentVoidCount };
}

function layerDomainOf(rel) {
  const top = rel.split('/')[0];
  if (top === 'features') {
    const feat = rel.split('/')[1];
    return feat ? `features/${feat}` : 'features';
  }
  return top;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function symbolIdentRegex(name, flags = '') {
  return new RegExp(`(?:^|[^A-Za-z0-9_$])${escapeRegExp(name)}(?![A-Za-z0-9_$])`, flags);
}

const EXPORT_DECL_SYMBOL_RE =
  /^[ \t]*export\s+(?:(?:abstract\s+)?class|(?:async\s+)?function|(?:const|let|var)|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/gm;
const EXPORT_STRUCT_SYMBOL_RE = /^[ \t]*export\s+struct\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/gm;
const EXPORT_LOCAL_LIST_RE = /^[ \t]*export\s+\{([^}]+)\}(?!\s*from\b)/gm;
const TEST_FILE_IMPORT_RE = /(?:from\s+|import\s*\(\s*)['"]([^'"]*entry\/src\/main\/ets\/[^'"]+)['"]/g;
const TEST_HOOK_ETS_BASENAME_RE = /['"`][^'"`]*\/([A-Za-z0-9_-]+\.ets)['"`]/g;

function collectTestSpecFiles(dir) {
  if (!existsSync(dir)) return [];
  const results = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === 'node_modules') continue;
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.name.endsWith('.test.ts')) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

function resolveRelativeProdTarget(fromRel, spec, etsFileSet) {
  if (!spec.startsWith('.')) return null;
  const relDir = posix.dirname(fromRel);
  const target = posix.normalize(relDir === '.' ? spec : posix.join(relDir, spec));
  if (target === '..' || target.startsWith('../')) return null;
  return resolveEtsModule(target, etsFileSet);
}

/**
 * Find exported runtime value symbols in `entry/src/main/ets` that have zero
 * production callers/consumers (cross-file or intra-file) while still referenced by
 * `tests/` (`*.test.ts`). Prevents disconnected dead production guards from masking
 * regressions under passing unit tests.
 */
export function scanTestOnlyProductionExports(repoRoot, relEntries, etsFileSet) {
  const testsRoot = join(repoRoot, 'tests');
  if (!existsSync(testsRoot)) {
    return { count: 0, entries: [] };
  }

  const exportsByRel = new Map();
  const reexportNamed = new Map();
  const reexportStar = new Map();

  for (const { rel, text, sanitized } of relEntries) {
    const syms = new Set();
    for (const match of sanitized.matchAll(EXPORT_DECL_SYMBOL_RE)) {
      syms.add(match[1]);
    }
    for (const match of sanitized.matchAll(EXPORT_STRUCT_SYMBOL_RE)) {
      const pre = sanitized.slice(Math.max(0, match.index - 120), match.index);
      if (!/@Entry\b/.test(pre)) {
        syms.add(match[1]);
      }
    }

    const importedLocalBindings = new Map();
    for (const match of sanitized.matchAll(STATIC_MODULE_RE)) {
      const importClause = match[1];
      if (importClause !== undefined && !isTypeOnlyImportClause(importClause)) {
        const [start, stop] = match.indices[3];
        const spec = text.slice(start, stop);
        const target = resolveRelativeProdTarget(rel, spec, etsFileSet);
        const braceMatch = /\{([^}]*)\}/.exec(importClause);
        if (braceMatch) {
          for (const part of braceMatch[1].split(',')) {
            const item = part.trim();
            if (!item || /^type\b/.test(item)) continue;
            const asMatch = /^([A-Za-z_$][A-Za-z0-9_$]*)\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(item);
            const origName = asMatch ? asMatch[1] : item;
            const localName = asMatch ? asMatch[2] : item;
            importedLocalBindings.set(localName, target ? { targetRel: target, origName } : null);
          }
        }
      }
    }

    for (const match of sanitized.matchAll(EXPORT_LOCAL_LIST_RE)) {
      for (const part of match[1].split(',')) {
        const trimmed = part.trim();
        if (!trimmed || /^type\b/.test(trimmed)) continue;
        const asMatch = /^([A-Za-z_$][A-Za-z0-9_$]*)\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(trimmed);
        const localName = asMatch ? asMatch[1] : trimmed;
        const exportName = asMatch ? asMatch[2] : trimmed;
        if (importedLocalBindings.has(localName)) {
          const importedOrigin = importedLocalBindings.get(localName);
          if (importedOrigin) {
            if (!reexportNamed.has(rel)) reexportNamed.set(rel, new Map());
            reexportNamed.get(rel).set(exportName, importedOrigin);
          }
          continue;
        }
        syms.add(exportName);
      }
    }
    exportsByRel.set(rel, syms);
  }

  for (const { rel, text, sanitized } of relEntries) {
    for (const match of sanitized.matchAll(STATIC_MODULE_RE)) {
      const exportClause = match[2];
      if (exportClause === undefined || isTypeOnlyImportClause(exportClause)) continue;
      const [start, stop] = match.indices[3];
      const spec = text.slice(start, stop);
      const target = resolveRelativeProdTarget(rel, spec, etsFileSet);
      if (!target || target === rel) continue;
      const trimmed = exportClause.trim();
      if (trimmed === '*') {
        if (!reexportStar.has(rel)) reexportStar.set(rel, new Set());
        reexportStar.get(rel).add(target);
      } else if (trimmed.startsWith('{')) {
        const inner = trimmed.slice(1, -1);
        if (!reexportNamed.has(rel)) reexportNamed.set(rel, new Map());
        for (const part of inner.split(',')) {
          const item = part.trim();
          if (!item || /^type\b/.test(item)) continue;
          const asMatch = /^([A-Za-z_$][A-Za-z0-9_$]*)\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(item);
          reexportNamed.get(rel).set(asMatch ? asMatch[2] : item, {
            targetRel: target,
            origName: asMatch ? asMatch[1] : item,
          });
        }
      }
    }
  }

  const resolveSymbolOrigins = (rel, sym, seen = new Set()) => {
    const key = `${rel}#${sym}`;
    if (seen.has(key)) return [];
    seen.add(key);
    if (exportsByRel.get(rel)?.has(sym)) return [{ rel, sym }];
    const named = reexportNamed.get(rel)?.get(sym);
    if (named) return resolveSymbolOrigins(named.targetRel, named.origName, seen);
    const out = [];
    for (const nextRel of reexportStar.get(rel) ?? []) {
      out.push(...resolveSymbolOrigins(nextRel, sym, seen));
    }
    return out;
  };

  const collectStarSymbols = (rel, seen = new Set()) => {
    if (seen.has(rel)) return [];
    seen.add(rel);
    const out = [];
    for (const sym of exportsByRel.get(rel) ?? []) {
      out.push({ exportName: sym, originRel: rel, originSym: sym });
    }
    for (const [expName] of reexportNamed.get(rel) ?? []) {
      for (const origin of resolveSymbolOrigins(rel, expName)) {
        out.push({ exportName: expName, originRel: origin.rel, originSym: origin.sym });
      }
    }
    for (const nextRel of reexportStar.get(rel) ?? []) {
      out.push(...collectStarSymbols(nextRel, seen));
    }
    return out;
  };

  const prodUsed = new Set();
  const prodNamespaceUsed = new Set();
  for (const { rel, text, sanitized } of relEntries) {
    for (const match of sanitized.matchAll(STATIC_MODULE_RE)) {
      const importClause = match[1];
      if (importClause === undefined || isTypeOnlyImportClause(importClause)) continue;
      const [start, stop] = match.indices[3];
      const spec = text.slice(start, stop);
      const target = resolveRelativeProdTarget(rel, spec, etsFileSet);
      if (!target) continue;

      const starMatch = /\*\s*as\s+([A-Za-z_$][A-Za-z0-9_$]*)/.exec(importClause);
      if (starMatch) {
        const ns = starMatch[1];
        const escNs = escapeRegExp(ns);
        const propRe = new RegExp(`(?:^|[^A-Za-z0-9_$])${escNs}\\.([A-Za-z_$][A-Za-z0-9_$]*)`, 'g');
        for (const propMatch of sanitized.matchAll(propRe)) {
          for (const origin of resolveSymbolOrigins(target, propMatch[1])) {
            prodUsed.add(`${origin.rel}#${origin.sym}`);
          }
        }
        const nsAll = sanitized.match(symbolIdentRegex(ns, 'g'))?.length ?? 0;
        const nsDots = sanitized.match(new RegExp(`(?:^|[^A-Za-z0-9_$])${escNs}\\.`, 'g'))?.length ?? 0;
        if (nsAll - 1 > nsDots) {
          prodNamespaceUsed.add(target);
        }
      }

      const braceMatch = /\{([^}]*)\}/.exec(importClause);
      if (braceMatch) {
        for (const part of braceMatch[1].split(',')) {
          const item = part.trim();
          if (!item || /^type\b/.test(item)) continue;
          const asMatch = /^([A-Za-z_$][A-Za-z0-9_$]*)\s+as\b/.exec(item);
          const origName = asMatch ? asMatch[1] : item;
          for (const origin of resolveSymbolOrigins(target, origName)) {
            prodUsed.add(`${origin.rel}#${origin.sym}`);
          }
        }
      }
    }

    const sanitizedWithoutLocalExportList = sanitized.replace(EXPORT_LOCAL_LIST_RE, 'export {}');
    for (const sym of exportsByRel.get(rel) ?? []) {
      const count = sanitizedWithoutLocalExportList.match(symbolIdentRegex(sym, 'g'))?.length ?? 0;
      if (count > 1) {
        prodUsed.add(`${rel}#${sym}`);
      }
    }
  }

  const byBasename = new Map();
  for (const { rel } of relEntries) {
    const base = posix.basename(rel);
    if (!byBasename.has(base)) byBasename.set(base, []);
    byBasename.get(base).push(rel);
  }

  const testFiles = collectTestSpecFiles(testsRoot);
  const testUsed = new Set();
  for (const testFile of testFiles) {
    const raw = readFileSync(testFile, 'utf8');
    const clean = sanitizeSource(raw, { preserveTemplateExpressions: true });
    const importedTargets = new Set();
    for (const match of raw.matchAll(TEST_FILE_IMPORT_RE)) {
      const idx = match[1].indexOf('entry/src/main/ets/');
      if (idx < 0) continue;
      const sub = match[1].slice(idx + 'entry/src/main/ets/'.length);
      const resolved = resolveEtsModule(sub, etsFileSet);
      if (resolved) importedTargets.add(resolved);
    }
    for (const match of raw.matchAll(TEST_HOOK_ETS_BASENAME_RE)) {
      for (const rel of byBasename.get(match[1]) ?? []) {
        importedTargets.add(rel);
      }
    }
    if (importedTargets.size === 0) continue;
    for (const target of importedTargets) {
      for (const item of collectStarSymbols(target)) {
        if (symbolIdentRegex(item.exportName).test(clean)) {
          testUsed.add(`${item.originRel}#${item.originSym}`);
        }
      }
    }
  }

  const entries = [...testUsed]
    .filter(key => {
      const [rel] = key.split('#');
      return !prodUsed.has(key) && !prodNamespaceUsed.has(rel);
    })
    .map(key => `${ETS_ROOT_RELATIVE}/${key}`)
    .sort((a, b) => a.localeCompare(b));

  return { count: entries.length, entries };
}

export function scanArchitectureMetrics(repoRoot) {
  const root = resolve(repoRoot);
  const etsRoot = join(root, ETS_ROOT_RELATIVE);
  if (!existsSync(etsRoot)) {
    throw new Error(`Missing HarmonyOS source root: ${etsRoot}`);
  }

  const uiToPlatformOrGatewayEdges = new Set();
  const crossFeatureEdges = new Map();
  const crossFeatureEdgesByFile = new Map();
  const bareEmptyCatchByFile = new Map();
  let bareEmptyCatchTotal = 0;
  const silentVoidCatchByFile = new Map();
  let silentVoidCatchTotal = 0;

  const platformToAppEdges = new Set();
  const uiToAppEdges = new Set();
  const uiToPlatformEdges = new Set();
  const commonToFeaturesEdges = new Set();
  const commonToAppEdges = new Set();
  const commonToUiEdges = new Set();
  const commonToPlatformOrOtherEdges = new Set();
  const platformToUpperLayerEdges = new Set();
  const uiToOtherLayerEdges = new Set();
  const featuresToBackupEdges = new Set();
  const featurePresentationToPlatformEdges = new Set();
  const featureApplicationToPresentationEdges = new Set();
  const duplicateImportEntries = new Set();
  const directBuildProfileFiles = new Set();
  let observedMaxLines = 0;
  let observedMaxImports = 0;
  const bypassStoreFiles = new Set();
  const mutableStaticFiles = new Set();
  const nonComponentUiFiles = new Set();
  const preferencesFiles = new Set();
  const moduleMutableByFile = new Map();
  let moduleMutableTotal = 0;
  const readonlyMutableByFile = new Map();
  let readonlyMutableTotal = 0;
  const arktsStaticInitBlocks = new Set();
  const domOrNodeGlobalsInArkTS = new Set();
  const rawFileUriStatCalls = new Set();
  const readingCtxControllersByFile = new Map();
  let readingCtxControllersTotal = 0;

  const files = collectSourceFiles(etsRoot);
  const relEntries = files.map(fullPath => {
    const text = readFileSync(fullPath, 'utf8');
    const sanitized = sanitizeSource(text, { preserveTemplateExpressions: true });
    return {
      fullPath,
      rel: toPosixRelative(etsRoot, fullPath),
      text,
      sanitized,
      ...staticModuleStatements(text, sanitized),
      dynamicSpecs: dynamicModuleSpecs(text, sanitized),
      profile: buildMutationProfile(sanitized),
    };
  });
  const entryByRel = new Map(relEntries.map(entry => [entry.rel, entry]));
  const etsFileSet = new Set(relEntries.map(entry => entry.rel));
  const valueAdjacency = new Map(relEntries.map(entry => [entry.rel, new Set()]));
  const importersByRel = new Map(relEntries.map(entry => [entry.rel, new Set()]));
  const anyImportersByRel = new Map(relEntries.map(entry => [entry.rel, new Set()]));

  // Cross-feature counts attribute only pure barrels to their concrete targets.
  const valueReexports = new Map();
  for (const { rel, statements, pureReexport } of relEntries) {
    const targets = [];
    const dir = posix.dirname(rel);
    for (const { spec, isExport, typeOnly } of statements) {
      if (!isExport || typeOnly || !spec.startsWith('.')) continue;
      const resolved = resolveEtsModule(posix.join(dir, spec), etsFileSet);
      if (resolved && resolved !== rel) targets.push(resolved);
    }
    if (targets.length > 0) valueReexports.set(rel, { targets, pureReexport });
  }
  const expandReexports = (targetRel) => {
    const visited = new Set();
    const out = [];
    const stack = [targetRel];
    while (stack.length > 0) {
      const curr = stack.pop();
      if (!curr || visited.has(curr)) continue;
      visited.add(curr);
      const next = valueReexports.get(curr);
      if (next?.pureReexport) {
        for (const item of next.targets) stack.push(item);
      } else {
        out.push(curr);
      }
    }
    return { visited, concreteTargets: out };
  };

  // Pass 1: collect imports, layer edges, cross-feature edges, catches, and file-local invariants.
  for (const { rel, text, sanitized, statements, dynamicSpecs } of relEntries) {
    const relDir = posix.dirname(rel);

    const lineCount = countLines(text);
    if (lineCount > observedMaxLines) {
      observedMaxLines = lineCount;
    }

    const { bareEmptyCount, silentVoidCount } = scanCatchBlocks(text, sanitized);
    if (bareEmptyCount > 0) {
      bareEmptyCatchByFile.set(rel, bareEmptyCount);
      bareEmptyCatchTotal += bareEmptyCount;
    }
    if (silentVoidCount > 0) {
      silentVoidCatchByFile.set(rel, silentVoidCount);
      silentVoidCatchTotal += silentVoidCount;
    }

    const srcFeatureMatch = /^features\/([^/]+)\//.exec(rel);
    const isFeatureUi = /^features\/[^/]+\/ui\//.test(rel);
    const isFeaturePresentation = /^features\/[^/]+\/presentation\//.test(rel);
    const presentationPrefix = srcFeatureMatch && rel.startsWith(`${srcFeatureMatch[0]}application/`)
      ? `${srcFeatureMatch[0]}presentation/` : undefined;
    const isPlatform = rel.startsWith('platform/');
    const isUi = rel.startsWith('ui/');
    const isAnyUi = isUi || isFeatureUi || rel.startsWith('pages/');
    const isCommon = rel.startsWith('common/');

    if (BYPASS_STORE_FILE_RE.test(rel)) {
      bypassStoreFiles.add(rel);
    }
    if (hasMutableStaticField(sanitized)) {
      mutableStaticFiles.add(rel);
    }
    if (isAnyUi && !UI_COMPONENT_DECORATOR_RE.test(text)) {
      nonComponentUiFiles.add(rel);
    }
    if (text.includes('@ohos.data.preferences')) {
      preferencesFiles.add(rel);
    }

    const codeText = stripComments(text);
    for (const spec of [...statements.map(statement => statement.spec), ...dynamicSpecs]) {
      if (!spec.startsWith('.')) continue;
      const target = posix.normalize(relDir === '.' ? spec : posix.join(relDir, spec));
      if (rel !== 'common/BuildProfileFacade.ets' && BUILD_PROFILE_TARGET_RE.test(target)) {
        directBuildProfileFiles.add(rel);
      }
      if (target === '..' || target.startsWith('../')) {
        continue;
      }

      if (isPlatform && target.startsWith('app/')) {
        platformToAppEdges.add(`${rel} -> ${target}`);
      }
      if (isUi && target.startsWith('app/')) {
        uiToAppEdges.add(`${rel} -> ${target}`);
      }
      if (isUi && target.startsWith('platform/')) {
        uiToPlatformEdges.add(`${rel} -> ${target}`);
      }
      if (isCommon && target.startsWith('features/')) {
        commonToFeaturesEdges.add(`${rel} -> ${target}`);
      }
      if (isFeatureUi && target.startsWith('platform/')) {
        uiToPlatformOrGatewayEdges.add(`${rel} -> ${target}`);
      }
    }

    if (ARKTS_STATIC_BLOCK_RE.test(codeText)) {
      arktsStaticInitBlocks.add(rel);
    }
    if (NON_ARKTS_RUNTIME_GLOBALS_RE.test(codeText)) {
      domOrNodeGlobalsInArkTS.add(rel);
    }
    if (RAW_FILE_URI_STAT_RE.test(codeText)) {
      rawFileUriStatCalls.add(rel);
    }
    if (rel.startsWith('features/reading/ui/')) {
      const ctxMatches = codeText.match(READING_CTX_CONTROLLERS_RE);
      if (ctxMatches && ctxMatches.length > 0) {
        readingCtxControllersByFile.set(rel, ctxMatches.length);
        readingCtxControllersTotal += ctxMatches.length;
      }
    }
    const importsByModule = new Map();
    let fileImportCount = 0;
    for (const { spec, isExport, sideEffect, typeOnly } of statements) {
      if (isExport) continue;
      fileImportCount += 1;
      if (sideEffect) continue;
      const counts = importsByModule.get(spec) ?? { type: 0, value: 0 };
      counts[typeOnly ? 'type' : 'value'] += 1;
      importsByModule.set(spec, counts);
    }
    if (fileImportCount > observedMaxImports) {
      observedMaxImports = fileImportCount;
    }
    for (const [mod, counts] of importsByModule.entries()) {
      if (counts.type > 1 || counts.value > 1 || counts.type + counts.value > 2) {
        duplicateImportEntries.add(`${rel} -> ${mod} (type=${counts.type}, value=${counts.value})`);
      }
    }

    const recordValueTarget = (spec) => {
      const target = posix.normalize(relDir === '.' ? spec : posix.join(relDir, spec));
      if (target === '..' || target.startsWith('../')) return;
      const resolvedTarget = resolveEtsModule(target, etsFileSet);
      const { visited, concreteTargets } = expandReexports(resolvedTarget ?? target);
      const dstDomain = layerDomainOf(target);

      if (isCommon) {
        if (dstDomain === 'app') commonToAppEdges.add(`${rel} -> ${target}`);
        else if (dstDomain === 'ui') commonToUiEdges.add(`${rel} -> ${target}`);
        else if (['platform', 'backup', 'entryability', 'pages'].includes(dstDomain)) {
          commonToPlatformOrOtherEdges.add(`${rel} -> ${target}`);
        }
      }
      if (isPlatform && (dstDomain.startsWith('features/') || ['ui', 'pages', 'backup', 'entryability'].includes(dstDomain))) {
        platformToUpperLayerEdges.add(`${rel} -> ${target}`);
      }
      if (isUi && (dstDomain.startsWith('features/') || ['backup', 'entryability', 'pages'].includes(dstDomain))) {
        uiToOtherLayerEdges.add(`${rel} -> ${target}`);
      }
      if (srcFeatureMatch && dstDomain === 'backup') {
        featuresToBackupEdges.add(`${rel} -> ${target}`);
      }
      if (isFeaturePresentation && dstDomain === 'platform') {
        featurePresentationToPlatformEdges.add(`${rel} -> ${target}`);
      }
      // Mixed modules load their re-exports too. Set iteration visits each added target once, even in cycles.
      if (presentationPrefix) {
        for (const dependency of visited) {
          for (const next of valueReexports.get(dependency)?.targets ?? []) visited.add(next);
          if (dependency.startsWith(presentationPrefix)) {
            featureApplicationToPresentationEdges.add(`${rel} -> ${dependency}`);
          }
        }
      }

      if (resolvedTarget && resolvedTarget !== rel) {
        valueAdjacency.get(rel).add(resolvedTarget);
        importersByRel.get(resolvedTarget)?.add(rel);
      }
      for (const concrete of concreteTargets) {
        if (concrete !== rel) importersByRel.get(concrete)?.add(rel);
        if (!srcFeatureMatch) continue;
        const dstFeatureMatch = /^features\/([^/]+)\//.exec(concrete);
        if (dstFeatureMatch && dstFeatureMatch[1] !== srcFeatureMatch[1]) {
          const edgeKey = `${srcFeatureMatch[1]}->${dstFeatureMatch[1]}`;
          crossFeatureEdges.set(edgeKey, (crossFeatureEdges.get(edgeKey) ?? 0) + 1);
          let filePairs = crossFeatureEdgesByFile.get(rel);
          if (!filePairs) {
            filePairs = new Map();
            crossFeatureEdgesByFile.set(rel, filePairs);
          }
          filePairs.set(edgeKey, (filePairs.get(edgeKey) ?? 0) + 1);
        }
      }
    };

    for (const { spec, sideEffect, typeOnly } of statements) {
      if (!spec.startsWith('.')) continue;
      const target = posix.normalize(relDir === '.' ? spec : posix.join(relDir, spec));
      if (!sideEffect && target !== '..' && !target.startsWith('../')) {
        const resolvedAny = resolveEtsModule(target, etsFileSet);
        if (resolvedAny && resolvedAny !== rel) anyImportersByRel.get(resolvedAny)?.add(rel);
      }
      if (!typeOnly) recordValueTarget(spec);
    }
    for (const spec of dynamicSpecs) {
      const target = posix.normalize(relDir === '.' ? spec : posix.join(relDir, spec));
      if (target !== '..' && !target.startsWith('../')) {
        const resolvedAny = resolveEtsModule(target, etsFileSet);
        if (resolvedAny && resolvedAny !== rel) anyImportersByRel.get(resolvedAny)?.add(rel);
      }
      recordValueTarget(spec);
    }
  }

  // Pass 2: evaluate module-level & readonly mutable state using precomputed mutation profiles + importer graph.
  for (const { rel, sanitized, profile } of relEntries) {
    const importerEntries = [...(importersByRel.get(rel) ?? [])]
      .map(impRel => entryByRel.get(impRel))
      .filter(Boolean);
    const anyImporterEntries = [...(anyImportersByRel.get(rel) ?? [])]
      .map(impRel => entryByRel.get(impRel))
      .filter(Boolean);

    const moduleMutCount = countModuleMutableState(sanitized, profile, importerEntries);
    if (moduleMutCount > 0) {
      moduleMutableByFile.set(rel, moduleMutCount);
      moduleMutableTotal += moduleMutCount;
    }

    const readonlyMutCount = countReadonlyMutableState(sanitized, profile, anyImporterEntries);
    if (readonlyMutCount > 0) {
      readonlyMutableByFile.set(rel, readonlyMutCount);
      readonlyMutableTotal += readonlyMutCount;
    }
  }

  const runtimeValueCycles = findStronglyConnectedCycles(
    relEntries.map(entry => entry.rel).sort((a, b) => a.localeCompare(b)),
    valueAdjacency,
  );
  const testOnlyProductionExports = scanTestOnlyProductionExports(root, relEntries, etsFileSet);
  const sortSet = (set) => [...set].sort((a, b) => a.localeCompare(b));

  return {
    schemaVersion: 3,
    featureUiToPlatform: {
      count: uiToPlatformOrGatewayEdges.size,
      edges: sortSet(uiToPlatformOrGatewayEdges),
    },
    crossFeatureEdges: sortedRecord(crossFeatureEdges),
    crossFeatureEdgesByFile: sortedNestedRecord(crossFeatureEdgesByFile),
    bareEmptyCatches: {
      total: bareEmptyCatchTotal,
      fileCount: bareEmptyCatchByFile.size,
      byFile: sortedRecord(bareEmptyCatchByFile),
    },
    subtractiveMetrics: {
      bypassStoreFiles: { count: bypassStoreFiles.size, files: sortSet(bypassStoreFiles) },
      mutableStaticFiles: { count: mutableStaticFiles.size, files: sortSet(mutableStaticFiles) },
      nonComponentUiFiles: { count: nonComponentUiFiles.size, files: sortSet(nonComponentUiFiles) },
      preferencesFiles: { count: preferencesFiles.size, files: sortSet(preferencesFiles) },
      moduleMutableStateFiles: {
        total: moduleMutableTotal,
        fileCount: moduleMutableByFile.size,
        byFile: sortedRecord(moduleMutableByFile),
      },
      readonlyMutableStateFiles: {
        total: readonlyMutableTotal,
        fileCount: readonlyMutableByFile.size,
        byFile: sortedRecord(readonlyMutableByFile),
      },
      silentVoidCatches: {
        total: silentVoidCatchTotal,
        fileCount: silentVoidCatchByFile.size,
        byFile: sortedRecord(silentVoidCatchByFile),
      },
      readingCtxControllersCalls: {
        total: readingCtxControllersTotal,
        fileCount: readingCtxControllersByFile.size,
        byFile: sortedRecord(readingCtxControllersByFile),
      },
      testOnlyProductionExports,
    },
    invariants: {
      platformToApp: {
        count: platformToAppEdges.size,
        edges: sortSet(platformToAppEdges),
      },
      uiToApp: {
        count: uiToAppEdges.size,
        edges: sortSet(uiToAppEdges),
      },
      uiToPlatform: {
        count: uiToPlatformEdges.size,
        edges: sortSet(uiToPlatformEdges),
      },
      commonToFeatures: {
        count: commonToFeaturesEdges.size,
        edges: sortSet(commonToFeaturesEdges),
      },
      commonToApp: {
        count: commonToAppEdges.size,
        edges: sortSet(commonToAppEdges),
      },
      commonToUi: {
        count: commonToUiEdges.size,
        edges: sortSet(commonToUiEdges),
      },
      commonToPlatformOrOther: {
        count: commonToPlatformOrOtherEdges.size,
        edges: sortSet(commonToPlatformOrOtherEdges),
      },
      platformToUpperLayers: {
        count: platformToUpperLayerEdges.size,
        edges: sortSet(platformToUpperLayerEdges),
      },
      uiToOtherLayers: {
        count: uiToOtherLayerEdges.size,
        edges: sortSet(uiToOtherLayerEdges),
      },
      featuresToBackup: {
        count: featuresToBackupEdges.size,
        edges: sortSet(featuresToBackupEdges),
      },
      featurePresentationToPlatform: {
        count: featurePresentationToPlatformEdges.size,
        edges: sortSet(featurePresentationToPlatformEdges),
      },
      featureApplicationToPresentation: {
        count: featureApplicationToPresentationEdges.size,
        edges: sortSet(featureApplicationToPresentationEdges),
      },
      duplicateImports: {
        count: duplicateImportEntries.size,
        entries: sortSet(duplicateImportEntries),
      },
      directBuildProfileImports: {
        count: directBuildProfileFiles.size,
        files: sortSet(directBuildProfileFiles),
      },
      runtimeValueCycles: {
        count: runtimeValueCycles.length,
        cycles: runtimeValueCycles,
      },
      arktsStaticInitBlocks: {
        count: arktsStaticInitBlocks.size,
        files: sortSet(arktsStaticInitBlocks),
      },
      domOrNodeGlobalsInArkTS: {
        count: domOrNodeGlobalsInArkTS.size,
        files: sortSet(domOrNodeGlobalsInArkTS),
      },
      rawFileUriStatCalls: {
        count: rawFileUriStatCalls.size,
        files: sortSet(rawFileUriStatCalls),
      },
      observedMaxProdFileLines: observedMaxLines,
      observedMaxImportsPerFile: observedMaxImports,
    },
  };
}

function checkByFileMetric(violations, { label, current, baseline }) {
  if (baseline === undefined) return;
  const baselineByFile = baseline.byFile ?? {};
  const baselineTotal = baseline.total ?? 0;
  for (const [file, count] of Object.entries(current.byFile)) {
    const allowed = baselineByFile[file] ?? 0;
    if (!(file in baselineByFile)) {
      violations.push(`${label} introduced in ${file}: ${count}`);
    } else if (count > allowed) {
      violations.push(`${label} count increased in ${file}: ${count} > ${allowed}`);
    }
  }
  if (current.total > baselineTotal) {
    violations.push(`Total ${label} increased: ${current.total} > ${baselineTotal}`);
  }
  if (baseline.fileCount !== undefined && current.fileCount > baseline.fileCount) {
    violations.push(`Files with ${label} increased: ${current.fileCount} > ${baseline.fileCount}`);
  }
}

export function checkArchitectureRatchet(repoRoot, baseline) {
  const metrics = scanArchitectureMetrics(repoRoot);
  const violations = [];

  const baselineUiEdges = new Set(baseline?.featureUiToPlatform?.edges ?? []);
  const baselineUiCount = baseline?.featureUiToPlatform?.count ?? 0;
  for (const edge of metrics.featureUiToPlatform.edges) {
    if (!baselineUiEdges.has(edge)) {
      violations.push(`New UI -> platform/* dependency forbidden by ratchet: ${edge}`);
    }
  }
  if (metrics.featureUiToPlatform.count > baselineUiCount) {
    violations.push(
      `UI -> platform/* edge count increased: ${metrics.featureUiToPlatform.count} > ${baselineUiCount}`,
    );
  }

  const baselineCross = baseline?.crossFeatureEdges ?? {};
  for (const [pair, count] of Object.entries(metrics.crossFeatureEdges)) {
    const allowed = baselineCross[pair] ?? 0;
    if (!(pair in baselineCross)) {
      violations.push(`New cross-feature value dependency pair forbidden by ratchet: ${pair} (${count})`);
    } else if (count > allowed) {
      violations.push(`Cross-feature value dependency count increased for ${pair}: ${count} > ${allowed}`);
    }
  }

  const baselineCrossByFile = baseline?.crossFeatureEdgesByFile;
  if (baselineCrossByFile !== undefined) {
    for (const [file, pairs] of Object.entries(metrics.crossFeatureEdgesByFile)) {
      const allowedPairs = baselineCrossByFile[file] ?? {};
      for (const [pair, count] of Object.entries(pairs)) {
        const allowed = allowedPairs[pair] ?? 0;
        if (!(file in baselineCrossByFile) || !(pair in allowedPairs)) {
          violations.push(`New per-file cross-feature value dependency forbidden by ratchet: ${file} (${pair}: ${count})`);
        } else if (count > allowed) {
          violations.push(`Per-file cross-feature value dependency increased for ${file} (${pair}): ${count} > ${allowed}`);
        }
      }
    }
  }

  const baselineCatchFiles = baseline?.bareEmptyCatches?.byFile ?? {};
  const baselineCatchTotal = baseline?.bareEmptyCatches?.total ?? 0;
  for (const [file, count] of Object.entries(metrics.bareEmptyCatches.byFile)) {
    const allowed = baselineCatchFiles[file] ?? 0;
    if (!(file in baselineCatchFiles)) {
      violations.push(`Bare empty catch block(s) introduced in ${file}: ${count} (add diagnostic log or rationale comment)`);
    } else if (count > allowed) {
      violations.push(`Bare empty catch count increased in ${file}: ${count} > ${allowed}`);
    }
  }
  if (metrics.bareEmptyCatches.total > baselineCatchTotal) {
    violations.push(`Total bare empty catch count increased: ${metrics.bareEmptyCatches.total} > ${baselineCatchTotal}`);
  }

  const subBaseline = baseline?.subtractiveMetrics ?? {};
  for (const key of ['bypassStoreFiles', 'mutableStaticFiles', 'nonComponentUiFiles', 'preferencesFiles']) {
    const currentMetric = metrics.subtractiveMetrics[key];
    const baseMetric = subBaseline[key];
    const allowedCount = baseMetric?.count;
    if (Array.isArray(baseMetric?.files)) {
      const allowedFiles = new Set(baseMetric.files);
      for (const file of currentMetric.files) {
        if (!allowedFiles.has(file)) {
          violations.push(`Subtractive metric ${key} increased with new file ${file}`);
        }
      }
    }
    if (allowedCount !== undefined && currentMetric.count > allowedCount) {
      violations.push(`Subtractive metric ${key} increased: ${currentMetric.count} > ${allowedCount}`);
    }
  }

  checkByFileMetric(violations, {
    label: 'moduleMutableState',
    current: metrics.subtractiveMetrics.moduleMutableStateFiles,
    baseline: subBaseline.moduleMutableStateFiles,
  });
  checkByFileMetric(violations, {
    label: 'readonlyMutableState',
    current: metrics.subtractiveMetrics.readonlyMutableStateFiles,
    baseline: subBaseline.readonlyMutableStateFiles,
  });
  checkByFileMetric(violations, {
    label: 'silentVoidCatch',
    current: metrics.subtractiveMetrics.silentVoidCatches,
    baseline: subBaseline.silentVoidCatches,
  });

  const ctxBaseline = subBaseline.readingCtxControllersCalls;
  const ctxCurrent = metrics.subtractiveMetrics.readingCtxControllersCalls;
  const ctxBaselineTotal = ctxBaseline?.total ?? ctxCurrent.total;
  if (ctxBaseline !== undefined) {
    const baselineByFile = ctxBaseline.byFile ?? {};
    for (const [file, count] of Object.entries(ctxCurrent.byFile)) {
      const allowed = baselineByFile[file] ?? 0;
      if (!(file in baselineByFile)) {
        violations.push(`New features/reading/ui this.ctx.controllers.* dependency forbidden by ratchet in ${file}: ${count}`);
      } else if (count > allowed) {
        violations.push(`this.ctx.controllers.* call count increased in ${file}: ${count} > ${allowed}`);
      }
    }
    if (ctxCurrent.total > ctxBaselineTotal) {
      violations.push(`Total this.ctx.controllers.* calls increased: ${ctxCurrent.total} > ${ctxBaselineTotal}`);
    }
    if (ctxCurrent.fileCount > (ctxBaseline.fileCount ?? ctxCurrent.fileCount)) {
      violations.push(`Files using this.ctx.controllers.* increased: ${ctxCurrent.fileCount} > ${ctxBaseline.fileCount}`);
    }
  }

  const testOnlyBaseline = subBaseline.testOnlyProductionExports;
  const testOnlyCurrent = metrics.subtractiveMetrics.testOnlyProductionExports;
  if (testOnlyBaseline !== undefined) {
    const allowedEntries = new Set(testOnlyBaseline.entries ?? []);
    for (const entry of testOnlyCurrent.entries) {
      if (!allowedEntries.has(entry)) {
        violations.push(`New test-only production export forbidden by ratchet: ${entry}`);
      }
    }
    if (testOnlyCurrent.count > (testOnlyBaseline.count ?? testOnlyCurrent.count)) {
      violations.push(`Test-only production export count increased: ${testOnlyCurrent.count} > ${testOnlyBaseline.count}`);
    }
  }

  const inv = metrics.invariants;
  const invBaseline = baseline?.invariants ?? {};
  const checkInvariant = (name, metric, itemsKey, formatItems) => {
    const baseEntry = invBaseline[name];
    const allowed = baseEntry?.count ?? 0;
    const observedItems = metric[itemsKey] ?? [];
    if (Array.isArray(baseEntry?.[itemsKey])) {
      const allowedSet = new Set(baseEntry[itemsKey].map(item => (Array.isArray(item) ? item.join(' <-> ') : item)));
      const newItems = observedItems.filter(item => !allowedSet.has(Array.isArray(item) ? item.join(' <-> ') : item));
      if (newItems.length > 0) {
        violations.push(`Architectural invariant ${name} introduced new item(s): ${formatItems(newItems)}`);
      }
    }
    if (metric.count > allowed) {
      violations.push(`Architectural invariant ${name} violated (${metric.count} > ${allowed}): ${formatItems(observedItems)}`);
    }
  };
  const joinComma = items => items.join(', ');
  checkInvariant('platformToApp', inv.platformToApp, 'edges', joinComma);
  checkInvariant('uiToApp', inv.uiToApp, 'edges', joinComma);
  checkInvariant('uiToPlatform', inv.uiToPlatform, 'edges', joinComma);
  checkInvariant('commonToFeatures', inv.commonToFeatures, 'edges', joinComma);
  checkInvariant('commonToApp', inv.commonToApp, 'edges', joinComma);
  checkInvariant('commonToUi', inv.commonToUi, 'edges', joinComma);
  checkInvariant('commonToPlatformOrOther', inv.commonToPlatformOrOther, 'edges', joinComma);
  checkInvariant('platformToUpperLayers', inv.platformToUpperLayers, 'edges', joinComma);
  checkInvariant('uiToOtherLayers', inv.uiToOtherLayers, 'edges', joinComma);
  checkInvariant('featuresToBackup', inv.featuresToBackup, 'edges', joinComma);
  checkInvariant('featurePresentationToPlatform', inv.featurePresentationToPlatform, 'edges', joinComma);
  // This direction has no legacy allowance, even in a newly generated baseline.
  if (inv.featureApplicationToPresentation.count > 0) {
    violations.push(`Architectural invariant featureApplicationToPresentation violated: ${joinComma(inv.featureApplicationToPresentation.edges)}`);
  }
  checkInvariant('duplicateImports', inv.duplicateImports, 'entries', joinComma);
  checkInvariant('directBuildProfileImports', inv.directBuildProfileImports, 'files', joinComma);
  checkInvariant('runtimeValueCycles', inv.runtimeValueCycles, 'cycles', cs => cs.map(c => c.join(' <-> ')).join('; '));
  checkInvariant('arktsStaticInitBlocks', inv.arktsStaticInitBlocks, 'files', joinComma);
  checkInvariant('domOrNodeGlobalsInArkTS', inv.domOrNodeGlobalsInArkTS, 'files', joinComma);
  checkInvariant('rawFileUriStatCalls', inv.rawFileUriStatCalls, 'files', joinComma);

  const crossTotalCurrent = Object.values(metrics.crossFeatureEdges).reduce((a, b) => a + b, 0);
  const crossTotalBaseline = Object.values(baselineCross).reduce((a, b) => a + b, 0);

  return {
    ok: violations.length === 0,
    violations,
    summary: {
      featureUiToPlatform: { current: metrics.featureUiToPlatform.count, baseline: baselineUiCount },
      crossFeatureEdges: { current: crossTotalCurrent, baseline: crossTotalBaseline },
      bareEmptyCatches: { current: metrics.bareEmptyCatches.total, baseline: baselineCatchTotal },
      subtractiveMetrics: {
        bypassStoreFiles: { current: metrics.subtractiveMetrics.bypassStoreFiles.count, baseline: subBaseline.bypassStoreFiles?.count ?? metrics.subtractiveMetrics.bypassStoreFiles.count },
        mutableStaticFiles: { current: metrics.subtractiveMetrics.mutableStaticFiles.count, baseline: subBaseline.mutableStaticFiles?.count ?? metrics.subtractiveMetrics.mutableStaticFiles.count },
        nonComponentUiFiles: { current: metrics.subtractiveMetrics.nonComponentUiFiles.count, baseline: subBaseline.nonComponentUiFiles?.count ?? metrics.subtractiveMetrics.nonComponentUiFiles.count },
        preferencesFiles: { current: metrics.subtractiveMetrics.preferencesFiles.count, baseline: subBaseline.preferencesFiles?.count ?? metrics.subtractiveMetrics.preferencesFiles.count },
        moduleMutableStateFiles: {
          current: metrics.subtractiveMetrics.moduleMutableStateFiles.total,
          baseline: subBaseline.moduleMutableStateFiles?.total ?? metrics.subtractiveMetrics.moduleMutableStateFiles.total,
          fileCount: metrics.subtractiveMetrics.moduleMutableStateFiles.fileCount,
        },
        readonlyMutableStateFiles: {
          current: metrics.subtractiveMetrics.readonlyMutableStateFiles.total,
          baseline: subBaseline.readonlyMutableStateFiles?.total ?? metrics.subtractiveMetrics.readonlyMutableStateFiles.total,
          fileCount: metrics.subtractiveMetrics.readonlyMutableStateFiles.fileCount,
        },
        silentVoidCatches: {
          current: metrics.subtractiveMetrics.silentVoidCatches.total,
          baseline: subBaseline.silentVoidCatches?.total ?? metrics.subtractiveMetrics.silentVoidCatches.total,
          fileCount: metrics.subtractiveMetrics.silentVoidCatches.fileCount,
        },
        readingCtxControllersCalls: {
          current: ctxCurrent.total,
          baseline: ctxBaselineTotal,
          fileCount: ctxCurrent.fileCount,
        },
        testOnlyProductionExports: {
          current: testOnlyCurrent.count,
          baseline: testOnlyBaseline?.count ?? testOnlyCurrent.count,
        },
      },
      invariants: {
        platformToApp: inv.platformToApp.count,
        uiToApp: inv.uiToApp.count,
        uiToPlatform: inv.uiToPlatform.count,
        commonToFeatures: inv.commonToFeatures.count,
        commonToApp: inv.commonToApp.count,
        commonToUi: inv.commonToUi.count,
        commonToPlatformOrOther: inv.commonToPlatformOrOther.count,
        platformToUpperLayers: inv.platformToUpperLayers.count,
        uiToOtherLayers: inv.uiToOtherLayers.count,
        featuresToBackup: inv.featuresToBackup.count,
        featurePresentationToPlatform: inv.featurePresentationToPlatform.count,
        featureApplicationToPresentation: inv.featureApplicationToPresentation.count,
        duplicateImports: inv.duplicateImports.count,
        directBuildProfileImports: inv.directBuildProfileImports.count,
        runtimeValueCycles: inv.runtimeValueCycles.count,
        arktsStaticInitBlocks: inv.arktsStaticInitBlocks.count,
        domOrNodeGlobalsInArkTS: inv.domOrNodeGlobalsInArkTS.count,
        rawFileUriStatCalls: inv.rawFileUriStatCalls.count,
        observedMaxProdFileLines: inv.observedMaxProdFileLines,
        observedMaxImportsPerFile: inv.observedMaxImportsPerFile,
      },
    },
    headroom: {
      featureUiToPlatform: baselineUiCount - metrics.featureUiToPlatform.count,
      crossFeatureEdges: crossTotalBaseline - crossTotalCurrent,
      bareEmptyCatches: baselineCatchTotal - metrics.bareEmptyCatches.total,
      readingCtxControllersCalls: ctxBaselineTotal - ctxCurrent.total,
    },
  };
}

function main() {
  const args = process.argv.slice(2);
  const writeBaseline = args.includes('--write-baseline');
  for (const arg of args) {
    if (arg !== '--write-baseline') {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const baselinePath = join(repoRoot, DEFAULT_BASELINE_RELATIVE);

  if (writeBaseline) {
    const metrics = scanArchitectureMetrics(repoRoot);
    writeFileSync(baselinePath, `${JSON.stringify(metrics, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({
      status: 'WROTE_BASELINE',
      baselinePath: DEFAULT_BASELINE_RELATIVE,
      featureUiToPlatform: metrics.featureUiToPlatform.count,
      crossFeatureEdges: Object.values(metrics.crossFeatureEdges).reduce((a, b) => a + b, 0),
      bareEmptyCatches: metrics.bareEmptyCatches.total,
      subtractiveMetrics: {
        bypassStoreFiles: metrics.subtractiveMetrics.bypassStoreFiles.count,
        mutableStaticFiles: metrics.subtractiveMetrics.mutableStaticFiles.count,
        nonComponentUiFiles: metrics.subtractiveMetrics.nonComponentUiFiles.count,
        preferencesFiles: metrics.subtractiveMetrics.preferencesFiles.count,
        moduleMutableStateFiles: metrics.subtractiveMetrics.moduleMutableStateFiles.total,
        readonlyMutableStateFiles: metrics.subtractiveMetrics.readonlyMutableStateFiles.total,
        silentVoidCatches: metrics.subtractiveMetrics.silentVoidCatches.total,
        readingCtxControllersCalls: metrics.subtractiveMetrics.readingCtxControllersCalls.total,
        testOnlyProductionExports: metrics.subtractiveMetrics.testOnlyProductionExports.count,
      },
      invariants: {
        platformToApp: metrics.invariants.platformToApp.count,
        uiToApp: metrics.invariants.uiToApp.count,
        uiToPlatform: metrics.invariants.uiToPlatform.count,
        commonToFeatures: metrics.invariants.commonToFeatures.count,
        commonToApp: metrics.invariants.commonToApp.count,
        commonToUi: metrics.invariants.commonToUi.count,
        commonToPlatformOrOther: metrics.invariants.commonToPlatformOrOther.count,
        platformToUpperLayers: metrics.invariants.platformToUpperLayers.count,
        uiToOtherLayers: metrics.invariants.uiToOtherLayers.count,
        featuresToBackup: metrics.invariants.featuresToBackup.count,
        featurePresentationToPlatform: metrics.invariants.featurePresentationToPlatform.count,
        featureApplicationToPresentation: metrics.invariants.featureApplicationToPresentation.count,
        duplicateImports: metrics.invariants.duplicateImports.count,
        directBuildProfileImports: metrics.invariants.directBuildProfileImports.count,
        runtimeValueCycles: metrics.invariants.runtimeValueCycles.count,
        arktsStaticInitBlocks: metrics.invariants.arktsStaticInitBlocks.count,
        domOrNodeGlobalsInArkTS: metrics.invariants.domOrNodeGlobalsInArkTS.count,
        rawFileUriStatCalls: metrics.invariants.rawFileUriStatCalls.count,
        observedMaxLines: metrics.invariants.observedMaxProdFileLines,
      },
    }));
    return;
  }

  if (!existsSync(baselinePath)) {
    throw new Error(`Missing baseline file: ${DEFAULT_BASELINE_RELATIVE}. Run with --write-baseline first.`);
  }
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  const result = checkArchitectureRatchet(repoRoot, baseline);
  console.log(JSON.stringify({ status: result.ok ? 'PASS' : 'FAIL', ...result }, null, 2));
  if (!result.ok) {
    process.exitCode = 1;
  }
}

function isDirectCliInvocation() {
  if (!process.argv[1]) return false;
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return realpathSync(process.argv[1]) === realpathSync(selfPath);
  } catch {
    return resolve(process.argv[1]) === selfPath;
  }
}

if (isDirectCliInvocation()) {
  try {
    main();
  } catch (error) {
    console.error(`FAIL — architecture ratchet (${error instanceof Error ? error.message : String(error)})`);
    process.exitCode = 1;
  }
}
