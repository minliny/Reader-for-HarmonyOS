#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ETS_SRC_ROOT = join(ROOT, 'entry/src/main/ets');
const COMPILED_CACHE_ROOT = join(ROOT, 'entry/build/default/cache/default/default@CompileArkTS/esmodule/debug/entry/src/main/ets');

const BUILTIN_ARKUI_CONTAINERS = [
  'Text', 'Span', 'ImageSpan', 'SymbolSpan',
  'Column', 'Row', 'Stack', 'Flex', 'RelativeContainer', 'GridRow', 'GridCol',
  'Button', 'Image', 'SymbolGlyph', 'Toggle', 'Checkbox', 'CheckboxGroup', 'Radio', 'Slider', 'Select',
  'TextInput', 'TextArea', 'Search', 'Progress', 'LoadingProgress', 'Divider', 'Blank', 'Spacer',
  'List', 'ListItem', 'ListItemGroup', 'Scroll', 'Grid', 'GridItem', 'WaterFlow', 'FlowItem', 'Swiper',
  'Tabs', 'TabContent', 'ForEach', 'LazyForEach', 'If', 'NavDestination',
];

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

export function scanCompiledArkTsLowering(rootDir = ROOT) {
  const etsSrc = join(rootDir, 'entry/src/main/ets');
  const cacheRoot = join(rootDir, 'entry/build/default/cache/default/default@CompileArkTS/esmodule/debug/entry/src/main/ets');
  if (!existsSync(cacheRoot)) {
    throw new Error(`Missing compiled ArkTS cache directory: ${cacheRoot}. Run scripts/deveco-build.mjs --compile-only first.`);
  }

  const structNames = collectComponentStructNames(etsSrc);
  const structPattern = [...structNames].sort().join('|');
  const builtinPattern = BUILTIN_ARKUI_CONTAINERS.join('|');

  // Un-lowered ArkUI primitives in compiled JS lack `.create(` / `.pop()` lowering
  // or call custom `@Component` structs without `new ComponentName(this, ...)`.
  const unloweredBuiltinRe = new RegExp(`(?<![A-Za-z0-9_.$])(?:${builtinPattern})\\s*\\(`);
  const unloweredStructRe = structPattern.length > 0
    ? new RegExp(`(?<!new\\s+)(?<![A-Za-z0-9_.$])(?:${structPattern})\\s*\\(\\s*\\{`)
    : null;

  const findings = [];
  for (const file of collectFiles(cacheRoot, '.ts')) {
    const rel = relative(cacheRoot, file).split('\\').join('/');
    const liveEts = join(etsSrc, rel.replace(/\.ts$/, '.ets'));
    const liveTs = join(etsSrc, rel);
    if (!existsSync(liveEts) && !existsSync(liveTs)) continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    let inBlockComment = false;
    for (let i = 0; i < lines.length; i += 1) {
      let line = lines[i];
      if (inBlockComment) {
        const end = line.indexOf('*/');
        if (end < 0) continue;
        line = line.slice(end + 2);
        inBlockComment = false;
      }
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('/*')) {
        if (trimmed.startsWith('/*') && !trimmed.includes('*/')) inBlockComment = true;
        continue;
      }
      // Strip inline strings and line comments before checking call expressions
      const sanitized = line
        .replace(/\/\/.*$/, '')
        .replace(/'(?:\\.|[^'\\])*'/g, "''")
        .replace(/"(?:\\.|[^"\\])*"/g, '""')
        .replace(/`(?:\\.|[^`\\$])*`/g, '``');

      if (/^\s*(?:export\s+)?(?:function|class|interface|type|declare)\b/.test(sanitized)) continue;
      if (/\b(?:If|ForEach|LazyForEach|Text|Column|Row|Stack|Flex|Button|Image|SymbolGlyph|List|ListItem|Scroll|Grid|GridItem|Toggle|TextInput|TextArea|Search|Progress|Divider|Blank|Tabs|TabContent)\.create\b/.test(sanitized)) continue;

      const builtinMatch = unloweredBuiltinRe.exec(sanitized);
      if (builtinMatch) {
        // Ignore legitimate JS method definitions like `Text(): string` or `Stack(...)` if not standalone call
        const afterParen = sanitized.slice(builtinMatch.index);
        if (!/^\s*(?:Text|Column|Row|Stack|Flex|Button|Image|SymbolGlyph)\s*\([^)]*\)\s*:\s*/.test(afterParen)) {
          findings.push({ file: rel, line: i + 1, kind: 'unlowered-builtin', snippet: trimmed });
          continue;
        }
      }
      if (unloweredStructRe) {
        const structMatch = unloweredStructRe.exec(sanitized);
        if (structMatch) {
          findings.push({ file: rel, line: i + 1, kind: 'unlowered-struct', snippet: trimmed });
        }
      }
    }
  }
  return findings;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const findings = scanCompiledArkTsLowering(ROOT);
  if (findings.length > 0) {
    console.error(`FAIL — found ${findings.length} un-lowered ArkUI DSL call(s) in compiled ArkTS output:`);
    for (const f of findings.slice(0, 60)) {
      console.error(`  ${f.file}:${f.line} [${f.kind}] ${f.snippet}`);
    }
    if (findings.length > 60) {
      console.error(`  ... and ${findings.length - 60} more`);
    }
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify({ status: 'PASS', cacheRoot: COMPILED_CACHE_ROOT, unloweredCount: 0 }));
  }
}
