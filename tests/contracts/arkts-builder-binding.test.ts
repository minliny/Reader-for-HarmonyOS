import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

export interface ArktsSourceFile {
  readonly path: string;
  readonly content: string;
}

export interface GlobalBuilderDef {
  readonly name: string;
  readonly file: string;
  readonly exported: boolean;
}

export interface BuilderBindingViolation {
  readonly file: string;
  readonly line: number;
  readonly kind: 'arrow-wrapped-global-builder' | 'bare-global-builder-ref';
  readonly builder: string;
  readonly snippet: string;
}

export interface BuilderBindingAuditResult {
  readonly filesScanned: number;
  readonly globalBuilders: ReadonlyArray<GlobalBuilderDef>;
  readonly violations: ReadonlyArray<BuilderBindingViolation>;
}

const REGEX_PREFIX_KEYWORDS = new Set([
  'return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete', 'await', 'yield', 'new', 'else',
]);

function previousNonWhitespaceIndex(source: string, index: number): number {
  for (let i = index - 1; i >= 0; i--) {
    const ch = source[i];
    if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') return i;
  }
  return -1;
}

function readIdentifierEndingAt(source: string, endIndex: number): string {
  let start = endIndex;
  while (start >= 0 && /[A-Za-z0-9_$]/.test(source[start])) start--;
  return source.slice(start + 1, endIndex + 1);
}

function canStartRegexLiteral(source: string, slashIndex: number): boolean {
  const prev = previousNonWhitespaceIndex(source, slashIndex);
  if (prev < 0) return true;
  const ch = source[prev];
  if ('=([{,:;!&|?+-*%^~<>'.includes(ch)) return true;
  if (/[A-Za-z0-9_$]/.test(ch)) {
    return REGEX_PREFIX_KEYWORDS.has(readIdentifierEndingAt(source, prev));
  }
  return false;
}

/** Replace comments and string/template text with spaces while preserving `\n` and template `${...}` expressions. */
export function stripCommentsAndStrings(source: string): string {
  const out: string[] = [];
  const pushBlank = (ch: string): void => {
    out.push(ch === '\n' ? '\n' : ' ');
  };

  interface TemplateState {
    kind: 'template';
    braceDepth: number;
  }
  const stack: Array<TemplateState> = [];
  let braceDepth = 0;
  let i = 0;

  const consumeQuoted = (quote: string): void => {
    pushBlank(source[i++]);
    while (i < source.length) {
      const ch = source[i];
      if (ch === '\\' && i + 1 < source.length) {
        pushBlank(source[i++]);
        pushBlank(source[i++]);
        continue;
      }
      pushBlank(source[i++]);
      if (ch === quote) break;
    }
  };

  const consumeTemplateChunk = (): void => {
    while (i < source.length) {
      const ch = source[i];
      if (ch === '\\' && i + 1 < source.length) {
        pushBlank(source[i++]);
        pushBlank(source[i++]);
        continue;
      }
      if (ch === '$' && i + 1 < source.length && source[i + 1] === '{') {
        out.push('${');
        i += 2;
        braceDepth++;
        stack.push({ kind: 'template', braceDepth });
        return;
      }
      pushBlank(source[i++]);
      if (ch === '`') return;
    }
  };

  while (i < source.length) {
    const ch = source[i];
    const next = i + 1 < source.length ? source[i + 1] : '';

    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') pushBlank(source[i++]);
      continue;
    }
    if (ch === '/' && next === '*') {
      pushBlank(source[i++]);
      pushBlank(source[i++]);
      while (i < source.length) {
        if (source[i] === '*' && i + 1 < source.length && source[i + 1] === '/') {
          pushBlank(source[i++]);
          pushBlank(source[i++]);
          break;
        }
        pushBlank(source[i++]);
      }
      continue;
    }
    if (ch === '/' && canStartRegexLiteral(out.join(''), i)) {
      pushBlank(source[i++]);
      let inClass = false;
      while (i < source.length) {
        const rc = source[i];
        if (rc === '\\' && i + 1 < source.length) {
          pushBlank(source[i++]);
          pushBlank(source[i++]);
          continue;
        }
        if (rc === '[') inClass = true;
        else if (rc === ']') inClass = false;
        pushBlank(source[i++]);
        if (rc === '/' && !inClass) break;
        if (rc === '\n') break;
      }
      continue;
    }
    if (ch === '\'' || ch === '"') {
      consumeQuoted(ch);
      continue;
    }
    if (ch === '`') {
      pushBlank(source[i++]);
      consumeTemplateChunk();
      continue;
    }
    if (ch === '{') {
      braceDepth++;
      out.push(ch);
      i++;
      continue;
    }
    if (ch === '}') {
      const top = stack[stack.length - 1];
      out.push(ch);
      i++;
      if (top !== undefined && top.braceDepth === braceDepth) {
        stack.pop();
        braceDepth--;
        consumeTemplateChunk();
      } else if (braceDepth > 0) {
        braceDepth--;
      }
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join('');
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text[i] === '\n') line++;
  }
  return line;
}

function importedSymbolSet(stripped: string): Set<string> {
  const imported = new Set<string>();
  const importRe = /\bimport\s+([\s\S]*?)\s+from\s+/g;
  let match: RegExpExecArray | null;
  while ((match = importRe.exec(stripped)) !== null) {
    const clause = match[1].replace(/\btype\b/g, ' ');
    const braceStart = clause.indexOf('{');
    const braceEnd = clause.lastIndexOf('}');
    if (braceStart >= 0 && braceEnd > braceStart) {
      for (const part of clause.slice(braceStart + 1, braceEnd).split(',')) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        const asParts = trimmed.split(/\s+as\s+/);
        const localName = (asParts[asParts.length - 1] ?? '').trim();
        if (/^[A-Za-z0-9_$]+$/.test(localName)) imported.add(localName);
      }
    }
    const defaultPart = (braceStart >= 0 ? clause.slice(0, braceStart) : clause).replace(/,/g, '').trim();
    if (/^[A-Za-z0-9_$]+$/.test(defaultPart)) imported.add(defaultPart);
  }
  return imported;
}

function collectGlobalBuilders(strippedFiles: ReadonlyArray<{ path: string; stripped: string }>): GlobalBuilderDef[] {
  const defs: GlobalBuilderDef[] = [];
  for (const file of strippedFiles) {
    const text = file.stripped;
    let braceDepth = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '{') {
        braceDepth++;
        continue;
      }
      if (ch === '}') {
        if (braceDepth > 0) braceDepth--;
        continue;
      }
      if (braceDepth !== 0) continue;
      if (text.startsWith('@Builder', i)) {
        const afterPrev = i === 0 || !/[A-Za-z0-9_$]/.test(text[i - 1]);
        const afterNext = i + 8 >= text.length || !/[A-Za-z0-9_$]/.test(text[i + 8]);
        if (!afterPrev || !afterNext) continue;
        const tail = text.slice(i + 8);
        const fnMatch = tail.match(/^\s+(export\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/);
        if (fnMatch) {
          defs.push({
            name: fnMatch[2],
            file: file.path,
            exported: Boolean(fnMatch[1]),
          });
        }
      }
    }
  }
  return defs;
}

function enclosingCallCalleeBeforeOpenParen(text: string, openParenPos: number): string {
  const prev = previousNonWhitespaceIndex(text, openParenPos);
  if (prev < 0 || !/[A-Za-z0-9_$]/.test(text[prev])) return '';
  return readIdentifierEndingAt(text, prev);
}

function arrowBodyRange(text: string, arrowPos: number): { start: number; end: number } | undefined {
  let pos = arrowPos + 2;
  while (pos < text.length && /\s/.test(text[pos])) pos++;
  if (pos >= text.length) return undefined;

  if (text[pos] === '{') {
    const start = pos;
    let depth = 0;
    while (pos < text.length) {
      if (text[pos] === '{') depth++;
      else if (text[pos] === '}') {
        depth--;
        if (depth === 0) return { start, end: pos + 1 };
      }
      pos++;
    }
    return { start, end: text.length };
  }

  const start = pos;
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  while (pos < text.length) {
    const ch = text[pos];
    if (ch === '(') paren++;
    else if (ch === ')') {
      if (paren === 0) break;
      paren--;
    } else if (ch === '{') {
      // A concise arrow expression cannot start a bare `{` block at top level;
      // seeing `{` at zero depth means `=> Type {` (return type before function/method body).
      if (paren === 0 && brace === 0 && bracket === 0) break;
      brace++;
    } else if (ch === '}') {
      if (brace === 0) break;
      brace--;
    } else if (ch === '[') bracket++;
    else if (ch === ']') {
      if (bracket === 0) break;
      bracket--;
    } else if (paren === 0 && brace === 0 && bracket === 0 && (ch === ',' || ch === ';')) {
      break;
    }
    pos++;
  }
  return { start, end: pos };
}

function scanInScopeBuilders(
  file: ArktsSourceFile,
  stripped: string,
  defs: ReadonlyArray<GlobalBuilderDef>,
): BuilderBindingViolation[] {
  const imported = importedSymbolSet(stripped);
  const inScope = defs.filter(def => def.file === file.path || (def.exported && imported.has(def.name)));
  if (inScope.length === 0) return [];

  const inScopeNames = new Set(inScope.map(d => d.name));
  const rawLines = file.content.split('\n');
  const violations: BuilderBindingViolation[] = [];
  const seen = new Set<string>();

  const record = (pos: number, kind: BuilderBindingViolation['kind'], builder: string): void => {
    const line = lineNumberAt(stripped, pos);
    const key = `${kind}:${builder}:${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    violations.push({
      file: file.path,
      line,
      kind,
      builder,
      snippet: (rawLines[line - 1] ?? '').trim(),
    });
  };

  // Rule 1: Scan all arrow functions outside direct ForEach/LazyForEach arguments.
  interface OpenDelimiter {
    kind: '(' | '{' | '[';
    callee: string;
  }
  const delimStack: OpenDelimiter[] = [];
  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (ch === '(') {
      delimStack.push({ kind: '(', callee: enclosingCallCalleeBeforeOpenParen(stripped, i) });
      continue;
    }
    if (ch === '{' || ch === '[') {
      delimStack.push({ kind: ch, callee: '' });
      continue;
    }
    if (ch === ')' || ch === '}' || ch === ']') {
      const expected = ch === ')' ? '(' : ch === '}' ? '{' : '[';
      if (delimStack.length > 0 && delimStack[delimStack.length - 1].kind === expected) delimStack.pop();
      continue;
    }
    if (ch === '=' && i + 1 < stripped.length && stripped[i + 1] === '>') {
      const top = delimStack[delimStack.length - 1];
      const inForEachArg = top?.kind === '(' && (top.callee === 'ForEach' || top.callee === 'LazyForEach');
      if (inForEachArg) continue;
      const range = arrowBodyRange(stripped, i);
      if (range === undefined) continue;
      const body = stripped.slice(range.start, range.end);
      const callRe = /(?<![A-Za-z0-9_$.])([A-Za-z0-9_$]+)\s*\(/g;
      let cm: RegExpExecArray | null;
      while ((cm = callRe.exec(body)) !== null) {
        const name = cm[1];
        if (!inScopeNames.has(name)) continue;
        const absPos = range.start + cm.index;
        const prefix = stripped.slice(Math.max(0, absPos - 24), absPos);
        if (/\bwrapBuilder\s*\(\s*$/.test(prefix) || /\bfunction\s+$/.test(prefix)) continue;
        record(absPos, 'arrow-wrapped-global-builder', name);
      }
    }
  }

  // Rule 2: Scan bare global @Builder references (assignments / property values without call parens or wrapBuilder).
  for (const name of inScopeNames) {
    const refRe = new RegExp(`(?<![A-Za-z0-9_$.])${name}(?![A-Za-z0-9_$(])`, 'g');
    let rm: RegExpExecArray | null;
    while ((rm = refRe.exec(stripped)) !== null) {
      const absPos = rm.index;
      const prevIdx = previousNonWhitespaceIndex(stripped, absPos);
      if (prevIdx < 0) continue;
      const prevCh = stripped[prevIdx];
      // Only flag value assignments (`= GlobalBuilder`) or property values (`: GlobalBuilder`), skipping imports/exports/types.
      if (prevCh !== '=' && prevCh !== ':') continue;
      if (prevCh === '=' && prevIdx > 0 && (stripped[prevIdx - 1] === '=' || stripped[prevIdx - 1] === '!')) continue;
      const lineStart = stripped.lastIndexOf('\n', absPos) + 1;
      const linePrefix = stripped.slice(lineStart, absPos);
      if (/^\s*(?:import|export)\b/.test(linePrefix)) continue;
      const after = stripped.slice(absPos + name.length).trimStart();
      if (!/^[;,}\n)]/.test(after) && after.length > 0) continue;
      record(absPos, 'bare-global-builder-ref', name);
    }
  }

  violations.sort((a, b) =>
    a.file.localeCompare(b.file) || a.line - b.line || a.kind.localeCompare(b.kind) || a.builder.localeCompare(b.builder),
  );
  return violations;
}

export function auditArktsBuilderBindings(files: ReadonlyArray<ArktsSourceFile>): BuilderBindingAuditResult {
  const strippedFiles = files.map(file => ({
    path: file.path,
    raw: file,
    stripped: stripCommentsAndStrings(file.content),
  }));
  const globalBuilders = collectGlobalBuilders(strippedFiles);
  const violations: BuilderBindingViolation[] = [];
  for (const entry of strippedFiles) {
    violations.push(...scanInScopeBuilders(entry.raw, entry.stripped, globalBuilders));
  }
  return { filesScanned: files.length, globalBuilders, violations };
}

function collectEtsFiles(dir: string, root: string, out: ArktsSourceFile[] = []): ArktsSourceFile[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) collectEtsFiles(full, root, out);
    else if (entry.name.endsWith('.ets')) {
      out.push({ path: relative(root, full), content: readFileSync(full, 'utf8') });
    }
  }
  return out;
}

test('auditArktsBuilderBindings catches arrow-wrapped and bare global @Builder violations (regression & self-test)', () => {
  const fixture: ArktsSourceFile = {
    path: 'SyntheticBad.ets',
    content: `
      @Builder
      function GlobalSheetHeader(title: string) {}

      @Builder
      export function GlobalPopupBody() {}

      @Builder
      function GlobalDefaultSlot() {}

      @Builder
      function OuterGlobalSheet() {
        ReaderBoundedSurface({
          header: (): void => { GlobalSheetHeader('更多'); },
          actions: (): void => GlobalSheetHeader('快捷'),
        });
      }

      @Component
      struct BadHost {
        @BuilderParam slot: () => void = GlobalDefaultSlot;
        private opts: CustomPopupOptions = { builder: GlobalPopupBody };
        build() {}
      }
    `,
  };

  const result = auditArktsBuilderBindings([fixture]);
  assert.deepEqual(
    result.violations.map(v => `${v.kind}:${v.builder}`),
    [
      'arrow-wrapped-global-builder:GlobalSheetHeader',
      'arrow-wrapped-global-builder:GlobalSheetHeader',
      'bare-global-builder-ref:GlobalDefaultSlot',
      'bare-global-builder-ref:GlobalPopupBody',
    ],
  );
});

test('auditArktsBuilderBindings allows direct global @Builder calls, ForEach, member @Builders, type arrows, and wrapBuilder', () => {
  const fixture: ArktsSourceFile = {
    path: 'SyntheticSafe.ets',
    content: `
      @Builder
      function GlobalRow(item: string) {}

      @Builder
      export function GlobalWrapped() {}

      @Builder
      function ParentGlobal() {
        GlobalRow('direct');
      }

      @Component
      struct SafeHost {
        private items: string[] = ['a'];
        private wrapped = wrapBuilder(GlobalWrapped);
        onWebBack: (handler: (() => boolean) | undefined) => void = (_h): void => {};
        private headerCb = (): void => { /* GlobalRow('in-comment') */ const s = "GlobalRow('in-string')"; };

        @Builder
        private sheetHeader() {}

        build() {
          ForEach(this.items, (item: string): void => { GlobalRow(item); });
          ReaderBoundedSurface({
            header: (): void => { this.sheetHeader(); },
            onWebBack: (handler: (() => boolean) | undefined): void => { GlobalRow; },
          });
        }
      }
    `,
  };

  const result = auditArktsBuilderBindings([fixture]);
  assert.deepEqual(result.violations, []);
});

test('all entry/src/main/ets ArkTS files avoid arrow-wrapped or bare global @Builder references', () => {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const etsRoot = resolve(repoRoot, 'entry/src/main/ets');
  const files = collectEtsFiles(etsRoot, etsRoot);
  assert.ok(files.length > 300, `Expected >300 .ets files under entry/src/main/ets, got ${files.length}`);

  const result = auditArktsBuilderBindings(files);
  assert.ok(result.globalBuilders.length > 100,
    `Expected >100 global @Builder definitions, got ${result.globalBuilders.length}`);
  assert.deepEqual(
    result.violations,
    [],
    result.violations.map(v => `${v.file}:${v.line} [${v.kind}] ${v.builder} -> ${v.snippet}`).join('\n'),
  );
});
