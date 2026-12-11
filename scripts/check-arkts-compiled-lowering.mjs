#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_BUILD_MODE = 'debug';
const VALID_BUILD_MODES = new Set(['debug', 'release']);

export function resolveCompiledCacheRoot(rootDir = ROOT, buildMode = DEFAULT_BUILD_MODE) {
  if (!VALID_BUILD_MODES.has(buildMode)) {
    throw new Error(`Invalid ArkTS lowering build mode: ${buildMode}. Expected debug or release.`);
  }
  return join(rootDir, `entry/build/default/cache/default/default@CompileArkTS/esmodule/${buildMode}/entry/src/main/ets`);
}

function parseCliArgs(argv) {
  let rootDir = ROOT;
  let cacheRoot;
  let buildMode = DEFAULT_BUILD_MODE;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') {
      const value = argv[i + 1];
      if (!value) throw new Error('--root requires a directory path');
      rootDir = resolve(value);
      i += 1;
    } else if (arg === '--cache-root') {
      const value = argv[i + 1];
      if (!value) throw new Error('--cache-root requires a directory path');
      cacheRoot = resolve(value);
      i += 1;
    } else if (arg === '--build-mode') {
      const value = argv[i + 1];
      if (!value) throw new Error('--build-mode requires debug or release');
      buildMode = value;
      i += 1;
    } else {
      throw new Error(`Unknown argument for check-arkts-compiled-lowering.mjs: ${arg}`);
    }
  }
  return { rootDir, cacheRoot, buildMode };
}

const BUILTIN_ARKUI_CONTAINERS = [
  'Text', 'Span', 'ImageSpan', 'SymbolSpan',
  'Column', 'Row', 'Stack', 'Flex', 'RelativeContainer', 'GridRow', 'GridCol',
  'Button', 'Image', 'SymbolGlyph', 'Toggle', 'Checkbox', 'CheckboxGroup', 'Radio', 'Slider', 'Select',
  'TextInput', 'TextArea', 'Search', 'Progress', 'LoadingProgress', 'Divider', 'Blank', 'Spacer',
  'List', 'ListItem', 'ListItemGroup', 'Scroll', 'Grid', 'GridItem', 'WaterFlow', 'FlowItem', 'Swiper',
  'Tabs', 'TabContent', 'ForEach', 'LazyForEach', 'If', 'NavDestination', 'HdsNavDestination',
];
const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete', 'await', 'yield', 'else', 'new', 'do',
]);

function canStartRegex(prevChar, prevWord) {
  if (prevWord.length > 0) return REGEX_PRECEDING_KEYWORDS.has(prevWord);
  if (prevChar === '') return true;
  return !')]}\'"`'.includes(prevChar) && !/[0-9]/.test(prevChar);
}

function sanitizePreservingLines(rawSource) {
  let out = '';
  let i = 0;
  let state = 'code';
  let regexCharClass = false;
  let identBuf = '';
  let prevChar = '';
  let prevWord = '';
  while (i < rawSource.length) {
    const ch = rawSource[i];
    const next = rawSource[i + 1];
    if (state === 'line_comment') {
      if (ch === '\n') {
        state = 'code';
        out += '\n';
      } else {
        out += ' ';
      }
      i += 1;
      continue;
    }
    if (state === 'block_comment') {
      if (ch === '*' && next === '/') {
        state = 'code';
        out += '  ';
        i += 2;
      } else {
        out += ch === '\n' ? '\n' : ' ';
        i += 1;
      }
      continue;
    }
    if (state === 'regex') {
      if (ch === '\\' && next !== undefined && next !== '\n') {
        out += '  ';
        i += 2;
      } else if (ch === '\n') {
        state = 'code';
        regexCharClass = false;
        out += '\n';
        i += 1;
      } else if (ch === '[' && !regexCharClass) {
        regexCharClass = true;
        out += ' ';
        i += 1;
      } else if (ch === ']' && regexCharClass) {
        regexCharClass = false;
        out += ' ';
        i += 1;
      } else if (ch === '/' && !regexCharClass) {
        state = 'code';
        prevChar = '/';
        prevWord = '';
        out += '/';
        i += 1;
      } else {
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (state === 'single' || state === 'double' || state === 'template') {
      const quote = state === 'single' ? "'" : state === 'double' ? '"' : '`';
      if (ch === '\\' && next !== undefined) {
        out += next === '\n' ? ' \n' : '  ';
        i += 2;
      } else if (ch === quote) {
        state = 'code';
        prevChar = quote;
        prevWord = '';
        out += quote;
        i += 1;
      } else {
        out += ch === '\n' ? '\n' : ' ';
        i += 1;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      if (identBuf) { prevWord = identBuf; identBuf = ''; }
      state = 'line_comment';
      out += '  ';
      i += 2;
    } else if (ch === '/' && next === '*') {
      if (identBuf) { prevWord = identBuf; identBuf = ''; }
      state = 'block_comment';
      out += '  ';
      i += 2;
    } else if (ch === '/' && canStartRegex(identBuf ? '' : prevChar, identBuf || prevWord)) {
      if (identBuf) { prevWord = identBuf; identBuf = ''; }
      state = 'regex';
      regexCharClass = false;
      out += '/';
      i += 1;
    } else if (ch === "'") {
      identBuf = '';
      prevChar = "'";
      prevWord = '';
      state = 'single';
      out += "'";
      i += 1;
    } else if (ch === '"') {
      identBuf = '';
      prevChar = '"';
      prevWord = '';
      state = 'double';
      out += '"';
      i += 1;
    } else if (ch === '`') {
      identBuf = '';
      prevChar = '`';
      prevWord = '';
      state = 'template';
      out += '`';
      i += 1;
    } else {
      if (/[A-Za-z0-9_$]/.test(ch)) {
        identBuf += ch;
      } else if (!/\s/.test(ch)) {
        prevWord = identBuf;
        identBuf = '';
        prevChar = ch;
      } else if (identBuf) {
        prevWord = identBuf;
        identBuf = '';
        prevChar = '';
      }
      out += ch;
      i += 1;
    }
  }
  return out;
}

function splitTopLevelParams(paramsText) {
  const params = [];
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let angleDepth = 0;
  let start = 0;
  for (let i = 0; i < paramsText.length; i += 1) {
    const ch = paramsText[i];
    if (ch === '(') parenDepth += 1;
    else if (ch === ')' && parenDepth > 0) parenDepth -= 1;
    else if (ch === '{') braceDepth += 1;
    else if (ch === '}' && braceDepth > 0) braceDepth -= 1;
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']' && bracketDepth > 0) bracketDepth -= 1;
    else if (ch === '<') angleDepth += 1;
    else if (ch === '>' && paramsText[i - 1] !== '=' && angleDepth > 0) angleDepth -= 1;
    else if (ch === ',' && parenDepth === 0 && braceDepth === 0 && bracketDepth === 0 && angleDepth === 0) {
      params.push(paramsText.slice(start, i));
      start = i + 1;
    }
  }
  params.push(paramsText.slice(start));
  return params;
}

function areValidMethodParams(paramsText) {
  const trimmed = paramsText.trim();
  if (trimmed.length === 0) return true;
  const parts = splitTopLevelParams(paramsText);
  return parts.every((part, idx) => {
    const item = part.trim();
    if (item.length === 0) return idx === parts.length - 1;
    return /^(?:(?:public|private|protected|readonly|override)\s+)*(?:\.\.\.\s*)?[A-Za-z_$][A-Za-z0-9_$]*(?:\s*\?)?\s*(?:$|[:=])/.test(item);
  });
}

function hasDisallowedPrecedingExpressionToken(sanitized, lineStart) {
  let prev = lineStart - 1;
  while (prev >= 0 && /\s/.test(sanitized[prev])) prev -= 1;
  if (prev < 0) return false;
  if ('?=,:+(&|!*/-'.includes(sanitized[prev])) return true;
  const sliceBefore = sanitized.slice(Math.max(0, prev - 16), prev + 1);
  return /\b(?:return|throw|await|yield|else|typeof|void)$/.test(sliceBefore);
}

function isMethodDeclarationAt(sanitized, matchIndex, openParenIndex) {
  const lineStart = sanitized.lastIndexOf('\n', matchIndex - 1) + 1;
  const beforeMatch = sanitized.slice(lineStart, matchIndex);
  if (!/^[ \t]*(?:(?:public|private|protected|static|async|override|abstract|declare)[ \t]+)*$/.test(beforeMatch)) {
    return false;
  }
  if (hasDisallowedPrecedingExpressionToken(sanitized, lineStart)) {
    return false;
  }

  let parenDepth = 0;
  let closeParenIndex = -1;
  for (let i = openParenIndex; i < sanitized.length; i += 1) {
    const ch = sanitized[i];
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth === 0) {
        closeParenIndex = i;
        break;
      }
    }
  }
  if (closeParenIndex < 0) return false;

  const paramsText = sanitized.slice(openParenIndex + 1, closeParenIndex);
  if (!areValidMethodParams(paramsText)) return false;

  let cursor = closeParenIndex + 1;
  while (cursor < sanitized.length && /\s/.test(sanitized[cursor])) cursor += 1;
  if (sanitized[cursor] !== ':') return false;
  cursor += 1;
  while (cursor < sanitized.length && /\s/.test(sanitized[cursor])) cursor += 1;

  // Reject literal strings/numbers that indicate a ternary expression branch rather than a TS return type.
  if (cursor >= sanitized.length || `'"\`0123456789`.includes(sanitized[cursor])) return false;

  let retParen = 0;
  let retBrace = 0;
  let retBracket = 0;
  let retAngle = 0;
  const typeStart = cursor;
  const allowSemicolon = /\b(?:abstract|declare)\b/.test(beforeMatch);
  while (cursor < sanitized.length) {
    const ch = sanitized[cursor];
    if (ch === '(') retParen += 1;
    else if (ch === ')' && retParen > 0) retParen -= 1;
    else if (ch === '[') retBracket += 1;
    else if (ch === ']' && retBracket > 0) retBracket -= 1;
    else if (ch === '<') retAngle += 1;
    else if (ch === '>' && sanitized[cursor - 1] !== '=' && retAngle > 0) retAngle -= 1;
    else if (ch === '{' && retParen === 0 && retBrace === 0 && retBracket === 0 && retAngle === 0) {
      // Distinguish a type-literal return type `{ ... } {` from an object literal ternary branch `{ ... } ;`.
      if (cursor === typeStart) {
        retBrace += 1;
      } else {
        return sanitized.slice(typeStart, cursor).trim().length > 0;
      }
    } else if (ch === '{') {
      retBrace += 1;
    } else if (ch === '}' && retBrace > 0) {
      retBrace -= 1;
      if (retBrace === 0 && cursor === sanitized.length - 1) return false;
    } else if (ch === ';' && retParen === 0 && retBrace === 0 && retBracket === 0 && retAngle === 0) {
      return allowSemicolon && sanitized.slice(typeStart, cursor).trim().length > 0;
    } else if ((ch === '?' || ch === ':') && retParen === 0 && retBrace === 0 && retBracket === 0 && retAngle === 0 && ch === '?') {
      return false;
    }
    cursor += 1;
  }
  return false;
}

function lineNumberAt(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi + 1;
}

function collectFiles(dir, ext, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, ext, out);
    else if (entry.isFile() && entry.name.endsWith(ext)) out.push(full);
  }
  return out;
}

function collectComponentStructNames(etsRoot) {
  const names = new Set();
  for (const file of collectFiles(etsRoot, '.ets')) {
    const src = readFileSync(file, 'utf8');
    const re = /@(?:Component|ComponentV2|CustomDialog|Entry)\b(?:\s*\([^)]*\))?\s*(?:export\s+)?struct\s+([A-Za-z_][A-Za-z0-9_]*)/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      names.add(m[1]);
    }
  }
  return names;
}

export function scanCompiledArkTsLowering(options = {}) {
  const normalized = typeof options === 'string' ? { rootDir: options } : (options ?? {});
  const rootDir = resolve(normalized.rootDir ?? ROOT);
  const buildMode = normalized.buildMode ?? DEFAULT_BUILD_MODE;
  const etsSrc = join(rootDir, 'entry/src/main/ets');
  const cacheRoot = normalized.cacheRoot
    ? resolve(normalized.cacheRoot)
    : resolveCompiledCacheRoot(rootDir, buildMode);
  if (!existsSync(cacheRoot)) {
    throw new Error(`Missing compiled ArkTS cache directory: ${cacheRoot}. Run scripts/deveco-build.mjs --compile-only first.`);
  }

  const structNames = collectComponentStructNames(etsSrc);
  const structPattern = [...structNames].sort().join('|');
  const builtinPattern = BUILTIN_ARKUI_CONTAINERS.join('|');

  // Un-lowered ArkUI primitives in compiled JS lack `.create(` / `.pop()` lowering
  // or call custom `@Component` structs without `new ComponentName(this, ...)`.
  const unloweredBuiltinRe = new RegExp(`(?<![A-Za-z0-9_.$])(?:${builtinPattern})\\s*\\(`, 'g');
  const unloweredStructRe = structPattern.length > 0
    ? new RegExp(`(?<!new\\s+)(?<![A-Za-z0-9_.$])(?:${structPattern})\\s*\\(\\s*\\{`, 'g')
    : null;

  const findings = [];
  let scannedFiles = 0;
  for (const file of collectFiles(cacheRoot, '.ts')) {
    const rel = relative(cacheRoot, file).split('\\').join('/');
    const liveEts = join(etsSrc, rel.replace(/\.ts$/, '.ets'));
    const liveTs = join(etsSrc, rel);
    if (!existsSync(liveEts) && !existsSync(liveTs)) continue;
    scannedFiles += 1;
    const rawSource = readFileSync(file, 'utf8');
    const rawLines = rawSource.split('\n');
    const sanitized = sanitizePreservingLines(rawSource);
    const sanitizedLines = sanitized.split('\n');
    const lineStarts = [0];
    for (let idx = 0; idx < sanitized.length; idx += 1) {
      if (sanitized[idx] === '\n') lineStarts.push(idx + 1);
    }

    const recordFindings = (regex, kind, filterMatch) => {
      regex.lastIndex = 0;
      let match;
      while ((match = regex.exec(sanitized)) !== null) {
        const line = lineNumberAt(lineStarts, match.index);
        if (/^\s*(?:export\s+)?(?:function|class|interface|type|declare)\b/.test(sanitizedLines[line - 1] ?? '')) {
          continue;
        }
        if (filterMatch && !filterMatch(match)) continue;
        findings.push({ file: rel, line, kind, snippet: (rawLines[line - 1] ?? '').trim() });
      }
    };

    recordFindings(unloweredBuiltinRe, 'unlowered-builtin', (match) => {
      const openParenIndex = sanitized.indexOf('(', match.index);
      return !isMethodDeclarationAt(sanitized, match.index, openParenIndex);
    });
    if (unloweredStructRe) {
      recordFindings(unloweredStructRe, 'unlowered-struct');
    }
  }
  return { cacheRoot, scannedFiles, findings };
}

export function runCompiledArkTsLoweringCheck(options = {}) {
  const report = scanCompiledArkTsLowering(options);
  if (report.scannedFiles === 0) {
    throw new Error(`FAIL — compiled ArkTS lowering scanned 0 matching files under ${report.cacheRoot}`);
  }
  if (report.findings.length > 0) {
    const preview = report.findings.slice(0, 10).map(f => `${f.file}:${f.line} [${f.kind}] ${f.snippet}`).join('; ');
    throw new Error(`FAIL — found ${report.findings.length} un-lowered ArkUI DSL call(s): ${preview}`);
  }
  return { status: 'PASS', cacheRoot: report.cacheRoot, scannedFiles: report.scannedFiles, unloweredCount: 0 };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cli = parseCliArgs(process.argv.slice(2));
  const { cacheRoot, scannedFiles, findings } = scanCompiledArkTsLowering(cli);
  if (scannedFiles === 0) {
    console.error(`FAIL — scanned 0 compiled ArkTS files under ${cacheRoot} (empty or mismatched cache).`);
    process.exitCode = 1;
  } else if (findings.length > 0) {
    console.error(`FAIL — found ${findings.length} un-lowered ArkUI DSL call(s) across ${scannedFiles} file(s) under ${cacheRoot}:`);
    for (const f of findings.slice(0, 60)) {
      console.error(`  ${f.file}:${f.line} [${f.kind}] ${f.snippet}`);
    }
    if (findings.length > 60) {
      console.error(`  ... and ${findings.length - 60} more`);
    }
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify({ status: 'PASS', cacheRoot, scannedFiles, unloweredCount: 0 }));
  }
}
