import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SDK_KEYS } from '../../scripts/lib/development-environment.mjs';
import {
  DEFAULT_FIX_INVARIANT_BASELINE_PATH,
  TRANSIENT_INPUT_TOKENS,
  isOuterChromeBarFile,
  runFixInvariantProbes,
} from '../../scripts/lib/fix-invariant-probes.mjs';
import { resolveHarmonyTool } from '../../scripts/lib/harmony-toolchain.mjs';
import { isHermeticHarmonyT0Ci } from '../../scripts/lib/workspace-repositories.mjs';
import { readerAppColor } from '../../entry/src/main/ets/ui/foundation/ReaderAppColors.ts';

const ETS_ROOT = fileURLToPath(new URL('../../entry/src/main/ets', import.meta.url));

function collectEtsAndTs(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectEtsAndTs(full));
    } else if (entry.name.endsWith('.ets') || entry.name.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

const ALL_FILES = collectEtsAndTs(ETS_ROOT);
const SHARED_UI_FILES = ALL_FILES.filter((file) => path.relative(ETS_ROOT, file).startsWith(`ui${path.sep}`));

test('removed legacy control switch and motion stage files must not exist or be referenced', () => {
  assert.equal(
    fs.existsSync(path.join(ETS_ROOT, 'features/reading/ui/ReaderControlSwitchTrack.ets')),
    false,
    'ReaderControlSwitchTrack.ets must stay deleted',
  );
  assert.equal(
    fs.existsSync(path.join(ETS_ROOT, 'features/reading/ui/ReaderControlMotionStage.ets')),
    false,
    'ReaderControlMotionStage.ets must stay deleted',
  );

  for (const file of ALL_FILES) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(
      content.includes('ReaderControlSwitchTrack'),
      false,
      `${path.relative(ETS_ROOT, file)} must not reference removed ReaderControlSwitchTrack`,
    );
    assert.equal(
      content.includes('ReaderControlMotionStage'),
      false,
      `${path.relative(ETS_ROOT, file)} must not reference removed ReaderControlMotionStage`,
    );
  }
});

test('direct requestOverlayChrome is restricted to ReaderWindowCoordinator and active reader session hosts', () => {
  const allowed = new Set([
    'app/ReaderWindowCoordinator.ts',
    'app/ReaderWindowChromeCoordinator.ts',
    'features/manga/ui/MangaReadingSurface.ets',
    'features/reading/ui/ReaderViewportAndPrefsController.ets',
  ]);
  for (const file of ALL_FILES) {
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    if (allowed.has(rel)) continue;
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(
      /requestOverlayChrome\s*\(/.test(content),
      false,
      `${rel} must use acquireAppOverlayChrome instead of direct requestOverlayChrome`,
    );
  }
});

test('all app overlay callers use acquireAppOverlayChrome lease handles instead of legacy claim/release token calls', () => {
  for (const file of ALL_FILES) {
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(
      /\bclaimAppOverlayChrome\b/.test(content),
      false,
      `${rel} must use acquireAppOverlayChrome instead of claimAppOverlayChrome`,
    );
    assert.equal(
      /\breleaseAppOverlayChrome\b/.test(content),
      false,
      `${rel} must release via ReaderOverlayChromeLease.release() instead of token-only releaseAppOverlayChrome`,
    );
  }
});

test('manga reading exit releases its offline probe through the direct sub-owner port', () => {
  const mangaPath = path.join(ETS_ROOT, 'features/manga/ui/MangaReadingSurface.ets');
  const manga = fs.readFileSync(mangaPath, 'utf8');
  const lifecycleStart = manga.indexOf('  aboutToDisappear(): void {');
  assert.notEqual(lifecycleStart, -1);
  const lifecycleEnd = manga.indexOf('\n  }\n', lifecycleStart);
  assert.notEqual(lifecycleEnd, -1);
  const lifecycle = manga.slice(lifecycleStart, lifecycleEnd);
  assert.match(lifecycle, /const retain = this\.retainPreparationOnDisappear\(\);/);
  assert.match(lifecycle,
    /if \(!retain\) this\.runtime\?\.mangaProbes\?\.network\?\.finish\(this\.sourceId, this\.bookId\);/);
  assert.doesNotMatch(lifecycle, /finishMangaOfflineProbe/);

  const runtimePort = fs.readFileSync(
    path.join(ETS_ROOT, 'features/reading/application/ReadingGatewayRuntime.ts'), 'utf8');
  assert.match(runtimePort,
    /readonly mangaProbes\?: \{[\s\S]*?readonly network\?: \{ finish\(sourceId: string, bookId: string\): void \};[\s\S]*?\};/);
  for (const file of ALL_FILES) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    assert.equal(content.includes('subscribeMangaOfflineProbe'), false,
      `${rel} must not restore the retired Owner-level probe subscription proxy`);
    assert.equal(content.includes('finishMangaOfflineProbe'), false,
      `${rel} must call the cohesive manga probe port directly`);
  }
});

test('shared ui components must not mix fp fontSize strings with bare numeric lineHeight', () => {
  for (const file of SHARED_UI_FILES) {
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const window = lines.slice(i, Math.min(lines.length, i + 3)).join(' ');
      if (/\.fontSize\(\s*['"][^'"]*fp['"]\s*\)/.test(window) && /\.lineHeight\(\s*\d+(?:\.\d+)?\s*\)/.test(window)) {
        assert.fail(`${rel}:${i + 1} mixes fp fontSize string with bare numeric lineHeight`);
      }
    }
  }
});

test('every non-undefined backgroundEffect in shipping code is preceded by backgroundColor on its chain', () => {
  for (const file of ALL_FILES) {
    if (!file.endsWith('.ets')) continue;
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    const content = fs.readFileSync(file, 'utf8');
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (!/\.backgroundEffect\s*\(/.test(line)) continue;
      if (/\.backgroundEffect\s*\(\s*undefined\s*\)/.test(line)) continue;
      const contextStart = Math.max(0, i - 6);
      const snippet = lines.slice(contextStart, i + 1).join('\n');
      assert.match(
        snippet,
        /\.backgroundColor\s*\(/,
        `${rel}:${i + 1} calls .backgroundEffect(...) without a preceding .backgroundColor(...) in its modifier chain`,
      );
    }
  }
});

function extractBalancedParenBody(source: string, openParenIndex: number): string {
  let depth = 0;
  for (let i = openParenIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return source.slice(openParenIndex + 1, i);
    }
  }
  return source.slice(openParenIndex + 1);
}

function splitTopLevelArgumentSpans(argList: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < argList.length; i += 1) {
    const ch = argList[i];
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      spans.push([start, i]);
      start = i + 1;
    }
  }
  spans.push([start, argList.length]);
  return spans;
}

function lineNumberAt(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i += 1) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

interface ScopedGuardrailHelpers {
  topLevel: Map<string, string>;
  owners: Array<{ start: number; end: number; methods: Map<string, string>; getters: Set<string> }>;
}

function collectMethodsInOwnerBody(ownerBody: string): { methods: Map<string, string>; getters: Set<string> } {
  const methods = new Map<string, string>();
  const getters = new Set<string>();
  const memberHeaderRe = /(?:^|\n)[ \t]*(?:(?:private|public|protected|readonly|static)\s+)*(?:(get)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:\([^)]*\)(?:\s*:[^{=]+)?|(?::[^=]+)?=\s*(?:async\s*)?\([^)]*\)(?:\s*:[^{=]+)?\s*=>)\s*$/;
  let stmtStart = 0;
  for (let i = 0; i < ownerBody.length; i += 1) {
    const ch = ownerBody[i];
    if (ch === ';') {
      stmtStart = i + 1;
    } else if (ch === '{') {
      const header = ownerBody.slice(stmtStart, i);
      const body = extractBalancedBraceBodyForGuardrail(ownerBody, i);
      const m = memberHeaderRe.exec(header);
      if (m !== null && !['if', 'for', 'while', 'switch', 'catch', 'constructor'].includes(m[2])) {
        methods.set(m[2], body);
        if (m[1] !== undefined) getters.add(m[2]);
      }
      i += body.length + 1;
      stmtStart = i + 1;
    }
  }
  return { methods, getters };
}

function collectSameFileHelperBodies(cleanedSource: string): ScopedGuardrailHelpers {
  const topLevel = new Map<string, string>();
  const owners: ScopedGuardrailHelpers['owners'] = [];
  const ownerRe = /(?:^|\n)[ \t]*(?:export\s+)?(?:abstract\s+)?(?:class|struct)\s+[A-Za-z_][A-Za-z0-9_]*(?:\s*<[^>{}]*>)?(?:\s+(?:extends|implements)[^{]+)?\s*\{/g;
  for (let m = ownerRe.exec(cleanedSource); m !== null; m = ownerRe.exec(cleanedSource)) {
    const openBrace = m.index + m[0].length - 1;
    const body = extractBalancedBraceBodyForGuardrail(cleanedSource, openBrace);
    const { methods, getters } = collectMethodsInOwnerBody(body);
    const end = openBrace + body.length + 1;
    owners.push({ start: openBrace, end, methods, getters });
    ownerRe.lastIndex = end + 1;
  }
  const fnRe = /(?:^|\n)[ \t]*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)\s*\([^)]*\)\s*(?::[^{=]+)?\{/g;
  for (let m = fnRe.exec(cleanedSource); m !== null; m = fnRe.exec(cleanedSource)) {
    const openBrace = m.index + m[0].length - 1;
    const inOwner = owners.some(owner => openBrace >= owner.start && openBrace <= owner.end);
    if (inOwner) continue;
    const body = extractBalancedBraceBodyForGuardrail(cleanedSource, openBrace);
    topLevel.set(m[1], body);
    fnRe.lastIndex = openBrace + body.length + 1;
  }
  return { topLevel, owners };
}

function referencesTransientToken(
  arg: string,
  helpers: ScopedGuardrailHelpers,
  callOffset: number,
  tokenRe: RegExp,
  visited: Set<string> = new Set<string>(),
): string | undefined {
  if (tokenRe.test(arg)) return 'direct';
  const owner = helpers.owners.find(entry => callOffset >= entry.start && callOffset <= entry.end);
  const thisAccessRe = /\bthis\.([A-Za-z_][A-Za-z0-9_]*)(\s*\()?/g;
  for (let m = thisAccessRe.exec(arg); m !== null; m = thisAccessRe.exec(arg)) {
    const name = m[1];
    const isCall = m[2] !== undefined;
    if (owner !== undefined && (isCall || owner.getters.has(name))) {
      const visitKey = `owner:${owner.start}:${name}`;
      if (visited.has(visitKey)) continue;
      const body = owner.methods.get(name);
      if (body !== undefined) {
        visited.add(visitKey);
        if (tokenRe.test(body)) return `helper:${name}`;
        const nested = referencesTransientToken(body, helpers, callOffset, tokenRe, visited);
        if (nested !== undefined) return `helper:${name}->${nested}`;
      }
    }
  }
  const dollarAccessRe = /\$\$\.[A-Za-z_][A-Za-z0-9_]*\.([A-Za-z_][A-Za-z0-9_]*)(\s*\()?/g;
  for (let m = dollarAccessRe.exec(arg); m !== null; m = dollarAccessRe.exec(arg)) {
    const name = m[1];
    const isCall = m[2] !== undefined;
    for (const candidateOwner of helpers.owners) {
      if (!isCall && !candidateOwner.getters.has(name)) continue;
      const visitKey = `dollar:${candidateOwner.start}:${name}`;
      if (visited.has(visitKey)) continue;
      const body = candidateOwner.methods.get(name);
      if (body !== undefined) {
        visited.add(visitKey);
        if (tokenRe.test(body)) return `helper:$$.${name}`;
        const nested = referencesTransientToken(body, helpers, candidateOwner.start + 1, tokenRe, visited);
        if (nested !== undefined) return `helper:$$.${name}->${nested}`;
      }
    }
  }
  const bareCallRe = /(?<!\.)\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  for (let m = bareCallRe.exec(arg); m !== null; m = bareCallRe.exec(arg)) {
    const visitKey = `top:${m[1]}`;
    if (visited.has(visitKey)) continue;
    const body = helpers.topLevel.get(m[1]);
    if (body !== undefined) {
      visited.add(visitKey);
      if (tokenRe.test(body)) return `helper:${m[1]}`;
      const nested = referencesTransientToken(body, helpers, callOffset, tokenRe, visited);
      if (nested !== undefined) return `helper:${m[1]}->${nested}`;
    }
  }
  return undefined;
}

function checkEnabledCallSites(
  rel: string,
  rawContent: string,
  cleaned: string,
  helpers: ScopedGuardrailHelpers,
  allowed: Set<string>,
  tokenRe: RegExp,
): void {
  const enabledPattern = new RegExp('[.]enabled\\s*\\(', 'g');
  for (let match = enabledPattern.exec(cleaned); match !== null; match = enabledPattern.exec(cleaned)) {
    const openIdx = match.index + match[0].length - 1;
    const cleanedArg = extractBalancedParenBody(cleaned, openIdx);
    const rawArg = rawContent.slice(openIdx + 1, openIdx + 1 + cleanedArg.length).trim();
    const via = referencesTransientToken(cleanedArg, helpers, match.index, tokenRe);
    if (via === undefined || allowed.has(`${rel}:${rawArg}`)) continue;
    assert.fail(`${rel}:${lineNumberAt(rawContent, match.index)} couples transient input gating (${via}) to enabled(${rawArg})`);
  }
}

function checkAccessibilityCallSites(
  rel: string,
  rawContent: string,
  cleaned: string,
  helpers: ScopedGuardrailHelpers,
  allowed: Set<string>,
  tokenRe: RegExp,
): void {
  const a11yPattern = /new\s+ReaderActionAccessibility\s*\(/g;
  for (let match = a11yPattern.exec(cleaned); match !== null; match = a11yPattern.exec(cleaned)) {
    const openIdx = match.index + match[0].length - 1;
    const cleanedBody = extractBalancedParenBody(cleaned, openIdx);
    const rawBody = rawContent.slice(openIdx + 1, openIdx + 1 + cleanedBody.length);
    const spans = splitTopLevelArgumentSpans(cleanedBody);
    if (spans.length < 2) continue;
    const [argStart, argEnd] = spans[1];
    const cleanedArg = cleanedBody.slice(argStart, argEnd).trim();
    const rawArg = rawBody.slice(argStart, argEnd).trim();
    const via = referencesTransientToken(cleanedArg, helpers, match.index, tokenRe);
    if (via === undefined || allowed.has(`${rel}:${rawArg}`)) continue;
    assert.fail(`${rel}:${lineNumberAt(rawContent, match.index)} couples transient input gating (${via}) to ReaderActionAccessibility(..., ${rawArg})`);
  }
}

test('transient input gating must not be wired into .enabled(...) or ReaderActionAccessibility', () => {
  const transientEnabledTokens = new RegExp(
    `\\b(${[
      ...TRANSIENT_INPUT_TOKENS,
      'surfaceActive',
      'directSheetVisible',
      'topBarPresented',
      'visualVisibilityProgress',
      'directSheetClosing',
      '[A-Za-z_][A-Za-z0-9_]*InputEnabled',
    ].join('|')})\\b`,
  );
  const baseline = JSON.parse(fs.readFileSync(DEFAULT_FIX_INVARIANT_BASELINE_PATH, 'utf8')) as {
    transientInputGatingExceptions: string[];
  };
  const allowedEnabledExceptions = new Set<string>(baseline.transientInputGatingExceptions);

  for (const file of ALL_FILES) {
    if (!file.endsWith('.ets')) continue;
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    const rawContent = fs.readFileSync(file, 'utf8');
    const cleaned = stripCommentsAndStringsForGuardrail(rawContent);
    if (isOuterChromeBarFile(rel)) {
      assert.equal(/\bhasDestination\b/.test(cleaned), false, `${rel} outer chrome bar must not consume transient hasDestination`);
    }
    const helpers = collectSameFileHelperBodies(cleaned);
    checkEnabledCallSites(rel, rawContent, cleaned, helpers, allowedEnabledExceptions, transientEnabledTokens);
    checkAccessibilityCallSites(rel, rawContent, cleaned, helpers, allowedEnabledExceptions, transientEnabledTokens);
  }
});

test('P1-P4 AST invariant probes pass on shipping source when Harmony SDK grammar is available', (t) => {
  const repoRoot = path.resolve(ETS_ROOT, '../../../..');
  const etsLoader = resolveHarmonyTool('etsLoader', { cwd: repoRoot, required: false });
  if (etsLoader === undefined && isHermeticHarmonyT0Ci({
    repoRoot,
    explicitKeys: [...SDK_KEYS, 'READER_ETS_LOADER_ROOT', 'READER_DEVECO_HOME', 'DEVECO_HOME'],
  })) {
    t.skip('NOT_RUN: Harmony SDK etsLoader unavailable in hermetic CI T0');
    return;
  }
  const summary = runFixInvariantProbes({
    rootDir: repoRoot,
    probe: 'all',
    baselinePath: DEFAULT_FIX_INVARIANT_BASELINE_PATH,
  });
  assert.equal(summary.ok, true, summary.violations.join('\n'));
});

test('critical chrome, overlay, and modal surfaces enforce non-greying transient input contracts', () => {
  const readRel = (rel: string): string => fs.readFileSync(path.join(ETS_ROOT, rel), 'utf8');

  const routeStack = readRel('app/navigation/ReaderRouteStackSurface.ets');
  assert.match(routeStack, /\.hitTestBehavior\(this\.laneAcceptsInput\(route\)\s*\?\s*HitTestMode\.Default\s*:\s*HitTestMode\.None\)/);
  assert.equal(/\.enabled\(this\.laneAcceptsInput\(/.test(routeStack), false);

  const bottomTabBar = readRel('ui/patterns/ReaderBottomTabBar.ets');
  assert.match(bottomTabBar, /\.hitTestBehavior\(this\.inputEnabled\s*\?\s*HitTestMode\.Default\s*:\s*HitTestMode\.None\)/);
  assert.equal(/\.enabled\(this\.inputEnabled\)/.test(bottomTabBar), false);

  const sysNavBar = readRel('app/navigation/ReaderSystemNavigationBar.ets');
  assert.match(sysNavBar, /\.hitTestBehavior\(this\.inputEnabled\s*\?\s*HitTestMode\.Default\s*:\s*HitTestMode\.None\)/);
  assert.equal(/\.enabled\(this\.inputEnabled\)/.test(sysNavBar), false);

  const retainedScene = readRel('app/composition/RetainedReaderScene.ets');
  assert.match(retainedScene, /\.hitTestBehavior\(this\.inputAllowed\s*\?\s*HitTestMode\.Default\s*:\s*HitTestMode\.None\)/);
  assert.equal(/\.enabled\(this\.inputAllowed\)/.test(retainedScene), false);

  const readingTopBar = readRel('ui/chrome/ReaderReadingTopBar.ets');
  assert.match(readingTopBar, /\.hitTestBehavior\(this\.inputEnabled\s*\?\s*HitTestMode\.Default\s*:\s*HitTestMode\.None\)/);
  assert.equal(/\.enabled\(this\.inputEnabled\)/.test(readingTopBar), false);

  const controlTopBar = readRel('features/reading/ui/ReaderControlTopBar.ets');
  assert.match(controlTopBar, /\.hitTestBehavior\([^;]*topBarInputEnabled\(\)/);
  assert.match(controlTopBar, /\.enabled\(!\$\$\.owner\.isLocalBook\(\)\)/);
  assert.equal(/\.enabled\([^)]*topBarInputEnabled/.test(controlTopBar), false);

  const manga = readRel('features/manga/ui/MangaReadingSurface.ets');
  const mangaTools = manga.slice(manga.indexOf('private tools()'), manga.indexOf('private downloadPopup()'));
  assert.match(mangaTools, /ReaderReadingTopBar\(\{ variant: 'manga',[\s\S]*?inputEnabled: this\.canAct\(\)/);
  assert.match(mangaTools, /\.accessibilityText\('换源'\)\s*\.onClick\([^\n]*this\.act\([^\n]*this\.onSwitchSource\(/);
  assert.doesNotMatch(mangaTools, /(?:\.enabled\(|actionEnabled:\s*)this\.canAct\(\)/);

  const fullDirectory = readRel('features/reading/ui/ReaderFullDirectory.ets');
  assert.match(fullDirectory, /\.hitTestBehavior\(this\.leaving \|\| !this\.interactive \? HitTestMode\.None : HitTestMode\.Default\)/);
  assert.match(fullDirectory, /\.accessibilityLevel\(this\.leaving \|\| !this\.interactive \? 'no-hide-descendants' : 'auto'\)/);
  assert.match(fullDirectory, /this\.mounted && !this\.leaving && this\.interactive && this\.isOpeningCurrent\(\)/);
  assert.doesNotMatch(fullDirectory, /\.enabled\([^)]*(?:leaving|interactive)/);

  const sourceSwitchPanel = readRel('features/source/ui/SourceSwitchPanel.ets');
  assert.match(sourceSwitchPanel, /\.hitTestBehavior\(this\.acceptsInput\(\)\s*\?\s*HitTestMode\.Default\s*:\s*HitTestMode\.None\)/);
  assert.equal(/\.enabled\([^)]*acceptsInput/.test(sourceSwitchPanel), false);

  const selectPanel = readRel('ui/controls/ReaderSelectPanel.ets');
  assert.equal(/actionEnabled:\s*this\.inputCurrent/.test(selectPanel), false);
  assert.match(selectPanel, /actionEnabled:\s*true/);

  const source = readRel('features/source/ui/SourceJourneySurface.ets');
  assert.match(source, /\.hitTestBehavior\(this\.paneMoving \? HitTestMode\.None : HitTestMode\.Default\)/);
  assert.match(source, /SourceCheckSheet\(\{/);
  assert.match(source, /if \(this\.actionEnabled && this\.acceptsAction\(\)\) this\.onAction\(\);/);
  assert.doesNotMatch(source, /(?:\.enabled\(|\.opacity\(|actionEnabled:)[^\n]*this\.(?:current|acceptsAction)\(\)/);
});

test('no ArkUI component modifier chain attaches both bindSheet and bindContentCover on the same host node', () => {
  const chainedModifierAfter = (source: string, openParenIdx: number): string[] => {
    const names: string[] = [];
    let cursor = openParenIdx + 1 + extractBalancedParenBody(source, openParenIdx).length + 1;
    while (cursor < source.length) {
      while (cursor < source.length && /\s/.test(source[cursor])) cursor += 1;
      if (source[cursor] !== '.') break;
      cursor += 1;
      while (cursor < source.length && /\s/.test(source[cursor])) cursor += 1;
      const identMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(cursor));
      if (!identMatch) break;
      const name = identMatch[0];
      cursor += name.length;
      while (cursor < source.length && /\s/.test(source[cursor])) cursor += 1;
      if (source[cursor] !== '(') break;
      names.push(name);
      const argBody = extractBalancedParenBody(source, cursor);
      cursor += argBody.length + 2;
    }
    return names;
  };

  for (const file of ALL_FILES) {
    if (!file.endsWith('.ets')) continue;
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    const content = fs.readFileSync(file, 'utf8');
    const modalPattern = /\.(bindSheet|bindContentCover)\s*\(/g;
    for (let match = modalPattern.exec(content); match !== null; match = modalPattern.exec(content)) {
      const first = match[1];
      const paired = first === 'bindSheet' ? 'bindContentCover' : 'bindSheet';
      const openIdx = content.indexOf('(', match.index);
      const following = chainedModifierAfter(content, openIdx);
      if (following.includes(paired)) {
        const line = lineNumberAt(content, match.index);
        assert.fail(
          `${rel}:${line} chains .${first}(...) and .${paired}(...) on the same host node; split them onto separate sibling hosts`,
        );
      }
    }
  }
});

test('all IDataSource implementations extend ReaderBaseDataSource/ReaderArrayDataSource and use batch notifications without legacy DataChangeListener calls', () => {
  const legacyListenerCall = /\.(onDataReloaded|onDataAdd|onDataChange|onDataDelete|onDataMove)\s*\(/;
  for (const file of ALL_FILES) {
    if (!file.endsWith('.ets')) continue;
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    const content = fs.readFileSync(file, 'utf8');
    const directImplements = /\bimplements\s+IDataSource\b/.test(content);
    if (directImplements && rel !== 'ui/foundation/ReaderKeyedListDiffArkUI.ets') {
      assert.fail(`${rel} directly implements IDataSource; extend ReaderBaseDataSource or ReaderArrayDataSource instead`);
    }
    if (!directImplements && !/\bextends\s+Reader(?:Base|Array)DataSource\b/.test(content)) continue;
    if (legacyListenerCall.test(content)) {
      const legacyMatch = legacyListenerCall.exec(content);
      const line = legacyMatch ? lineNumberAt(content, legacyMatch.index) : 1;
      assert.fail(
        `${rel}:${line} uses legacy DataChangeListener API ${legacyMatch?.[1] ?? ''} on an IDataSource`,
      );
    }
    const usesBatchDataset = /\.(onDatasetChange)\s*\(|\b(?:notifyKeyedListDiff|this\.notifyDiff|this\.notifyReload)\s*\(/.test(content);
    assert.ok(usesBatchDataset, `${rel} implements IDataSource and must notify via onDatasetChange/notifyKeyedListDiff/notifyDiff`);
  }
});

test('production UI code must not reintroduce opaque bottom fade veil overlays or retired fade tokens', () => {
  const bannedTokens = [
    'app.detail.footerFadeSolid',
    'app.detail.footerFadeSoft',
    'app.detail.footerFadeTransparent',
    'app.directory.edgeFade',
    'app.directory.edgeFadeTransparent',
  ];
  // ReaderAppColors.ts is generated from cross-platform Reader-UI/theme/registry.json.
  const generatedColorsRel = 'ui/foundation/ReaderAppColors.ts';
  const opaqueLinearGradientPattern = /\.linearGradient\s*\(\s*\{[\s\S]{0,400}?\b(?:TOK_PAPER|TOK_SURFACE_SOLID|app\.surface\.dock)\b/;
  for (const file of ALL_FILES) {
    if (!file.endsWith('.ets') && !file.endsWith('.ts')) continue;
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    if (rel === generatedColorsRel) continue;
    const content = fs.readFileSync(file, 'utf8');
    for (const token of bannedTokens) {
      const idx = content.indexOf(token);
      if (idx >= 0) {
        const line = lineNumberAt(content, idx);
        assert.fail(`${rel}:${line} uses retired fade token '${token}'`);
      }
    }
    if (file.endsWith('.ets')) {
      const gradMatch = opaqueLinearGradientPattern.exec(content);
      if (gradMatch !== null) {
        const line = lineNumberAt(content, gradMatch.index);
        assert.fail(`${rel}:${line} uses opaque TOK_PAPER/TOK_SURFACE_SOLID/app.surface.dock in .linearGradient()`);
      }
    }
  }
});

test('footer surface is owned by ReaderFooterHost without solid+frosted contradictions or position+TOK_PAPER overlays', () => {
  const readRel = (rel: string): string => fs.readFileSync(path.join(ETS_ROOT, rel), 'utf8');
  const scaffold = fs.readFileSync(path.join(ETS_ROOT, 'ui/layout/ReaderPageScaffold.ets'), 'utf8');
  assert.match(scaffold, /\bReaderFooterHost\s*\(\s*\{/, 'ReaderPageScaffold must host footers via ReaderFooterHost');
  assert.match(scaffold, /@BuilderParam\s+subHeader\s*:\s*\(\)\s*=>\s*void/, 'ReaderPageScaffold must declare @BuilderParam subHeader');

  const source = fs.readFileSync(path.join(ETS_ROOT, 'features/source/ui/SourceJourneySurface.ets'), 'utf8');
  assert.match(source, /SourceJourneyPageChrome\(\{[^;]*?bottomSafeInset: this\.bottomSafeInset\(\)/);
  assert.match(source, /@StorageProp\('readerWindowMetricsRevision'\) private metricsRevision\b/);
  assert.match(source, /bottomSafeInset\(\): number \{\s*this\.metricsRevision;\s*const metrics = ReaderWindowCoordinator\.metrics\(\);\s*return Math\.max\(readerInteractiveSafeBottom\(metrics\), readerStableInteractiveSafeBottom\(metrics\)\)/);
  assert.match(source, /contentEndOffset\(\(this\.catalogDockVisible\(\) \? 92 : 16\) \+ this\.bottomSafeInset\(\)\)/);
  assert.doesNotMatch(readRel('features/source/ui/SourceJourneyPageChrome.ets'), /bottom: this\.bottomSafeInset\b/);
  assert.match(source, /\.id\('reader-source-footer'\)/);
  assert.doesNotMatch(source, /\.id\('reader-source-footer'\)[^;]*(?:TOK_PAPER|\.backgroundEffect\()/);

  const shelf = fs.readFileSync(path.join(ETS_ROOT, 'features/bookshelf/ui/BookshelfSecondary.ets'), 'utf8');
  assert.match(shelf, /ReaderStandardPage\(\{[\s\S]*?footerMode: 'floatingActionBar'[\s\S]*?footer:\s*\(\): void => \{ this\.selectionFooter\(\); \}/);

  const directoryPage = fs.readFileSync(path.join(ETS_ROOT, 'features/reading/ui/BookDirectoryPage.ets'), 'utf8');
  assert.match(directoryPage, /ReaderFullDirectory\(\{ manga: true,/);
  const directory = fs.readFileSync(path.join(ETS_ROOT, 'features/reading/ui/ReaderFullDirectory.ets'), 'utf8');
  assert.match(directory, /ReaderPageScaffold\(\{ frameStyle: this\.frameStyle\(\), geometry: this\.geometry/);
  assert.match(directory, /bottom: readerInteractiveSafeBottom\(readerWindowMetrics\(\)\)/);
  assert.match(directory, /ReaderCatalogContent\(\{[\s\S]*?onOpenCacheManagement: this\.manga && this\.mangaDownloadEnabled/);

  const catalog = fs.readFileSync(path.join(ETS_ROOT, 'features/reading/ui/ReaderCatalogContent.ets'), 'utf8');
  assert.match(catalog, /if \(this\.showTools\) this\.catalogTools\(\);[\s\S]*?this\.chapterList\(\)[\s\S]*?\.layoutWeight\(1\);[\s\S]*?(?:label: '定位当前章节'|this\.quickActionDock\(\))/);
  assert.doesNotMatch(catalog, /\.position\(|TOK_PAPER|\.backgroundEffect\(/,
    'catalog toolbar and locate action participate in the normal safe-area flow');

  const standardPage = fs.readFileSync(path.join(ETS_ROOT, 'ui/layout/ReaderStandardPage.ets'), 'utf8');
  assert.match(standardPage, /applyReaderPageChromeFooter\(input, this\.footerMode, this\.footerHeight\(\), 0\)/);

});

test('custom containers must not use native-host material decision or ReaderImmersiveMaterialModifier', () => {
  // Native-host material is only legal on a real ArkUI Button host: column,
  // row, stack and scroll containers fall back to the custom-surface path.
  const nativeHostAllowlist = new Set<string>([
    'ui/surfaces/ReaderSurfaceMaterial.ets',
    'app/navigation/ReaderSystemNavigationBar.ets',
    'ui/controls/ReaderInlineSelect.ets',
    'ui/controls/ReaderFloatingGlassButton.ets',
    'ui/surfaces/ReaderBottomSheet.ets',
    'app/diagnostics/ReaderJourneyEnvironment.ets',
  ]);
  for (const file of ALL_FILES) {
    if (!file.endsWith('.ets') && !file.endsWith('.ts')) continue;
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    const content = fs.readFileSync(file, 'utf8');
    if (rel !== 'ui/surfaces/ReaderSurfaceMaterial.ets' && /\breaderSurfaceMaterialDecision\b/.test(content)) {
      assert.fail(`${rel} must not call readerSurfaceMaterialDecision directly`);
    }
    if (!nativeHostAllowlist.has(rel)) {
      for (const symbol of ['readerNativeHostMaterial', 'ReaderImmersiveMaterialModifier', 'applyReaderImmersiveMaterial']) {
        if (new RegExp(`\\b${symbol}\\b`).test(content)) {
          assert.fail(`${rel} is a custom container/caller and must use readerCustomSurfacePaint instead of ${symbol}`);
        }
      }
    }
  }
});

test('Index route stack wires extendsToWindowEdges from ReaderRouteChromePolicy and retired write-only AppStorage keys stay deleted', () => {
  const indexSrc = fs.readFileSync(path.join(ETS_ROOT, 'pages/Index.ets'), 'utf8');
  assert.match(indexSrc, /extendsToWindowEdges:\s*this\.chromePolicy\(this\.appRouteLane\(\)\)\.nestedStackExtendsEdges/);
  assert.equal(/extendsToWindowEdges:\s*true\b/.test(indexSrc), false,
    'Index.ets must not hardcode extendsToWindowEdges: true');

  const retiredKeys = [
    'readerBookshelfReadingFilter',
    'readerThemeRestoreFallback',
    'readerWindowChromeOwner',
    'readerWindowChromeTone',
    'readerWindowExtendIntoCutout',
    'readerWindowHideNavigationBar',
    'readerWindowHideStatusBar',
    'readerWindowKeepScreenOn',
    'readerWindowOrientation',
  ];
  for (const file of ALL_FILES) {
    if (!file.endsWith('.ets') && !file.endsWith('.ts')) continue;
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    const content = fs.readFileSync(file, 'utf8');
    for (const key of retiredKeys) {
      if (content.includes(key)) {
        assert.fail(`${rel} references retired write-only AppStorage key '${key}'`);
      }
    }
  }
});

test('ReaderDialogSurface overlay callers converge on ReaderDialogHost, zIndex aligns with Back order, and group dialog respects modal mutex', () => {
  const dialogHostCallers = [
    'app/composition/JsonImportDialog.ets',
    'features/bookshelf/ui/BookshelfDialogs.ets',
    'features/bookshelf/ui/LocalRecoveryPanel.ets',
    'features/downloads/ui/SharedDownloadScene.ets',
    'features/settings/ui/RulesManagementPage.ets',
    'features/source/ui/SourceJourneySurface.ets',
  ];
  for (const rel of dialogHostCallers) {
    const src = fs.readFileSync(path.join(ETS_ROOT, rel), 'utf8');
    assert.match(src, /\bReaderDialogHost\s*\(/, `${rel} must mount dialogs via ReaderDialogHost`);
    assert.equal(/\bReaderModalScrimModifier\b/.test(src), false,
      `${rel} must delegate dialog scrim to ReaderDialogHost instead of instantiating ReaderModalScrimModifier`);
  }

  for (const file of ALL_FILES) {
    if (!file.endsWith('.ets') && !file.endsWith('.ts')) continue;
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(/\bSourceV9TransferModalScrim\b/.test(content), false,
      `${rel} must not reference retired SourceV9TransferModalScrim`);
  }

  const overlayHostSrc = fs.readFileSync(path.join(ETS_ROOT, 'pages/AppOverlayHost.ets'), 'utf8');
  assert.match(overlayHostSrc, /appOverlayZIndex\('bookshelfGroup'\)/);
  assert.match(overlayHostSrc, /appOverlayZIndex\('bookshelfImport'\)/);
  assert.match(overlayHostSrc, /appOverlayZIndex\('jsonImport'\)/);
  assert.match(overlayHostSrc, /appOverlayZIndex\('sourceSwitch'\)/);

  const jsonDialogSrc = fs.readFileSync(path.join(ETS_ROOT, 'app/composition/JsonImportDialog.ets'), 'utf8');
  assert.equal(/\.zIndex\s*\(\s*200\s*\)/.test(jsonDialogSrc), false,
    'JsonImportDialog.ets must not hardcode .zIndex(200) outside AppOverlayHost');

  const indexSrc = fs.readFileSync(path.join(ETS_ROOT, 'pages/Index.ets'), 'utf8');
  assertStrictGroupInputExclusivity(indexSrc);

  // Verify the strict validator rejects broken boolean logic (|| instead of && or missing negation)
  assert.throws(() => assertStrictGroupInputExclusivity(
    indexSrc.replace(
      '!this.journeys.bookRemovalConfirmation.isOpen() &&',
      '!this.journeys.bookRemovalConfirmation.isOpen() ||',
    ),
  ));
  assert.throws(() => assertStrictGroupInputExclusivity(
    indexSrc.replace(
      '!this.sourceSwitchPresentation.isSurfacePresented()',
      'this.sourceSwitchPresentation.isSurfacePresented()',
    ),
  ));
  assert.throws(() => assertStrictGroupInputExclusivity(
    indexSrc.replace(
      'this.jsonImportPresentation.opening === undefined',
      'this.jsonImportPresentation.opening !== undefined',
    ),
  ));
});

function assertStrictGroupInputExclusivity(indexSrc: string): void {
  const match = indexSrc.match(/groupInput:\s*\(\):\s*boolean\s*=>\s*([\s\S]*?),\s*\n\s*canRestoreImportFocus:/);
  assert.ok(match, 'Index.ets must define groupInput callback immediately before canRestoreImportFocus');
  const expr = match[1].replace(/\s+/g, ' ').trim();
  const parts = expr.split(' && ').map((part) => part.trim());
  const requiredClauses = [
    '!this.journeys.bookRemovalConfirmation.isOpen()',
    'this.jsonImportPresentation.opening === undefined',
    'this.shelfMutations.snapshot.importPresentation === undefined',
    '!this.sourceSwitchPresentation.isSurfacePresented()',
    '!this.mangaSourceSwitch.selectionVisible',
  ];
  for (const clause of requiredClauses) {
    assert.ok(parts.includes(clause), `groupInput must require overlay-closed clause via top-level &&: ${clause}`);
  }
  const nonRouteParts = parts.filter((part) => !(part.startsWith('(') && part.endsWith(')') && part.includes('this.route ===')));
  for (const part of nonRouteParts) {
    assert.equal(part.includes('||'), false, `groupInput non-route guard must not contain ||: ${part}`);
  }
}

test('keyed list diff ArkUI adapter snapshots listeners and forwards CHANGE render keys, slot measurement binds external nodeId, and search bar consumes frosted material', () => {
  const arkuiDiff = fs.readFileSync(path.join(ETS_ROOT, 'ui/foundation/ReaderKeyedListDiffArkUI.ets'), 'utf8');
  assert.match(arkuiDiff, /listeners\.slice\(\)/);
  assert.match(arkuiDiff, /DataOperationType\.CHANGE[\s\S]*key:\s*op\.key/);

  const slotMeasurement = fs.readFileSync(path.join(ETS_ROOT, 'ui/layout/ReaderNativeSlotMeasurement.ets'), 'utf8');
  assert.match(slotMeasurement, /mount\([\s\S]*?nodeId\?:\s*string/);
  assert.match(slotMeasurement, /request\([\s\S]*?nodeId\?:\s*string/);
  const footerHost = fs.readFileSync(path.join(ETS_ROOT, 'ui/layout/ReaderFooterHost.ets'), 'utf8');
  assert.match(footerHost, /nativeMeasurement\.mount\([\s\S]*this\.resolvedId\(\)\)/);
  assert.match(footerHost, /nativeMeasurement\.request\([\s\S]*this\.resolvedId\(\)\)/);
  const headerHost = fs.readFileSync(path.join(ETS_ROOT, 'ui/layout/ReaderFixedHeaderHost.ets'), 'utf8');
  assert.match(headerHost, /\.id\(this\.resolvedId\(\)\)/);
  assert.match(headerHost, /nativeMeasurement\.mount\([\s\S]*this\.resolvedId\(\)\)/);

  const searchSurface = fs.readFileSync(path.join(ETS_ROOT, 'features/search/ui/ReaderLibrarySearchSurface.ets'), 'utf8');
  assert.match(searchSurface, /\bReaderFixedHeaderHost\s*\(/);
  assert.match(searchSurface, /return new ReaderHeaderFrameStyle\(true, '', 0, '', '', 1, 1, this\.topInset\(\)\);/);
});

test('unbounded search, download and discover lists use LazyForEach and hot-path modifiers are memoized on fine-grained fontScale', () => {
  const searchResults = fs.readFileSync(path.join(ETS_ROOT, 'features/search/ui/LibrarySearchResults.ets'), 'utf8');
  assert.match(searchResults, /new ReaderArrayDataSource</);
  assert.match(searchResults, /\bLazyForEach\s*\(/);
  assert.match(searchResults, /reader-search-result:/);

  const downloads = fs.readFileSync(path.join(ETS_ROOT, 'features/downloads/ui/SharedDownloadScene.ets'), 'utf8');
  assert.match(downloads, /new ReaderArrayDataSource/);
  assert.equal(downloads.match(/\bLazyForEach\s*\(/g)?.length, 2, 'Downloads must virtualize both book and chapter lists');

  const discoverPage = fs.readFileSync(path.join(ETS_ROOT, 'features/discover/ui/DiscoverPage.ets'), 'utf8');
  assert.match(discoverPage, /\bLazyForEach\s*\(/);
  assert.equal(/ForEach\s*\(\s*this\.presentation\.books\b/.test(discoverPage), false);

  const scaffold = fs.readFileSync(path.join(ETS_ROOT, 'ui/layout/ReaderPageScaffold.ets'), 'utf8');
  assert.match(scaffold, /\.attributeModifier\(this\.frameModifier\(\)\)/);
  assert.equal(/\.attributeModifier\(new\s+ReaderPageFrameModifier\s*\(/.test(scaffold), false);

  const button = fs.readFileSync(path.join(ETS_ROOT, 'ui/controls/ReaderButton.ets'), 'utf8');
  assert.match(button, /@StorageProp\('readerSystemFontScale'\)/);
  assert.equal(button.includes('readerWindowMetricsRevision'), false);
  assert.equal(/\.attributeModifier\(new\s+ReaderButton(?:Label|Frame|Text|Selection)Modifier\s*\(/.test(button), false);

  const coordinator = fs.readFileSync(path.join(ETS_ROOT, 'app/ReaderWindowCoordinator.ts'), 'utf8');
  assert.match(coordinator, /AppStorage\.setOrCreate<number>\('readerSystemFontScale'/);
});

const GUARDRAIL_DSL_RE =
  /\b(?:Text|Column|Row|Stack|Flex|Button|Image|SymbolGlyph|Toggle|TextInput|TextArea|List|ListItem|Scroll|Grid|GridItem|ForEach|LazyForEach|PageBackBar|ReaderButton|ReaderIconButton|ReaderDialogSurface|ReaderActionMenuSurface|ReaderBoundedSurfaceHeader|ReaderRecoveryNotice|SourceCheckSheet|ReaderOptionGroup|ReaderSegmentedControl|ReaderToggle)\s*\(|(?:^|[^\w$.])if\s*\(/;
const GUARDRAIL_BUILDER_PARAMS = new Set([
  'header', 'content', 'body', 'footer', 'overlayContent', 'boundedOverlayContent',
  'empty', 'controls', 'accessory', 'trailing', 'leading', 'pane', 'detail',
]);

function stripCommentsAndStringsForGuardrail(src: string): string {
  return src.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g,
    (match) => match.replace(/[^\n]/g, ' '),
  );
}

function extractBalancedBraceBodyForGuardrail(source: string, openBraceIndex: number): string {
  let depth = 0;
  for (let i = openBraceIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(openBraceIndex + 1, i);
    }
  }
  return source.slice(openBraceIndex + 1);
}

test('named @BuilderParam arrows delegate to @Builder methods without inline UI DSL or if/ForEach', () => {
  const violations: string[] = [];
  const arrowPropRe = /\b([A-Za-z_][A-Za-z0-9_]*)\s*:\s*\([^)]*\)\s*(?::\s*void)?\s*=>\s*\{/g;
  for (const file of ALL_FILES) {
    if (!file.endsWith('.ets')) continue;
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    const cleaned = stripCommentsAndStringsForGuardrail(fs.readFileSync(file, 'utf8'));
    arrowPropRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = arrowPropRe.exec(cleaned)) !== null) {
      if (!GUARDRAIL_BUILDER_PARAMS.has(m[1])) continue;
      const body = extractBalancedBraceBodyForGuardrail(cleaned, m.index + m[0].length - 1);
      if (GUARDRAIL_DSL_RE.test(body)) {
        violations.push(`${rel}:${lineNumberAt(cleaned, m.index)} property '${m[1]}'`);
      }
    }
  }
  assert.deepEqual(violations, [], `Un-lowered UI DSL or control flow in @BuilderParam arrow(s):\n${violations.join('\n')}`);
});

test('@Builder helpers called with reactive this.* values use zero-arg @Builder, $$ proxy, or @Component/@Prop', () => {
  const violations: string[] = [];
  const builderDeclRe = /@Builder\s+(?:private\s+|public\s+|protected\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/g;
  for (const file of ALL_FILES) {
    if (!file.endsWith('.ets')) continue;
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    const cleaned = stripCommentsAndStringsForGuardrail(fs.readFileSync(file, 'utf8'));
    const parameterized = new Map<string, number>();
    builderDeclRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = builderDeclRe.exec(cleaned)) !== null) {
      const name = m[1];
      const params = m[2].trim();
      if (params.length === 0 || /^\$\$?\s*:/.test(params)) continue;
      parameterized.set(name, lineNumberAt(cleaned, m.index));
    }
    if (parameterized.size === 0) continue;
    for (const [name, declLine] of parameterized.entries()) {
      const callRe = new RegExp(`\\bthis\\.${name}\\s*\\(`, 'g');
      let cm: RegExpExecArray | null;
      while ((cm = callRe.exec(cleaned)) !== null) {
        const args = extractBalancedParenBody(cleaned, cm.index + cm[0].length - 1);
        if (/\bthis\./.test(args)) {
          violations.push(`${rel}:${lineNumberAt(cleaned, cm.index)} this.${name}(...) declared at :${declLine}`);
        }
      }
    }
  }
  assert.deepEqual(violations, [], `Reactive pass-by-value @Builder call(s):\n${violations.join('\n')}`);
});

test('every ReaderSegmentedControl call provides explicit optionIds and inputIdentity', () => {
  const violations: string[] = [];
  const callRe = /\bReaderSegmentedControl\s*\(\s*\{/g;
  for (const file of ALL_FILES) {
    if (!file.endsWith('.ets')) continue;
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    if (rel === 'ui/controls/ReaderSegmentedControl.ets') continue;
    const cleaned = stripCommentsAndStringsForGuardrail(fs.readFileSync(file, 'utf8'));
    callRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = callRe.exec(cleaned)) !== null) {
      const body = extractBalancedBraceBodyForGuardrail(cleaned, m.index + m[0].length - 1);
      const hasOptionIds = /\boptionIds\s*:/.test(body);
      const hasIdentity = /\binputIdentity\s*:/.test(body);
      if (!hasOptionIds || !hasIdentity) {
        violations.push(`${rel}:${lineNumberAt(cleaned, m.index)} missing ${!hasOptionIds ? 'optionIds' : ''}${!hasOptionIds && !hasIdentity ? ' & ' : ''}${!hasIdentity ? 'inputIdentity' : ''}`);
      }
    }
  }
  assert.deepEqual(violations, [], `ReaderSegmentedControl missing required props:\n${violations.join('\n')}`);
});

test('ReaderButton follows readerAppScheme by default, bordered/surfaced unfixed specs keep horizontalPadding > 0, and island controls avoid double disabled dimming', () => {
  const readRel = (rel: string): string => fs.readFileSync(path.join(ETS_ROOT, rel), 'utf8');

  const buttonSource = readRel('ui/controls/ReaderButton.ets');
  assert.match(buttonSource, /@StorageProp\('readerAppScheme'\)\s+private\s+\w+\s*:\s*string\s*=/);
  assert.match(buttonSource, /@Prop\s+scheme\s*:\s*string\s*=\s*'auto'/);

  const specsSource = readRel('ui/controls/ReaderControlSpecs.ets');
  const sourceActionMatch = specsSource.match(/const\s+SOURCE_ACTION:\s*ReaderButtonSpec\s*=\s*\{([\s\S]*?)\};/);
  assert.ok(sourceActionMatch, 'SOURCE_ACTION spec must exist');
  const sourceActionBody = sourceActionMatch[1];
  const padMatch = sourceActionBody.match(/horizontalPadding:\s*([0-9.]+)/);
  assert.ok(padMatch && Number(padMatch[1]) > 0, 'SOURCE_ACTION must keep non-zero horizontalPadding');
  const opacityMatch = sourceActionBody.match(/disabledOpacity:\s*([0-9.]+)/);
  assert.ok(opacityMatch && Number(opacityMatch[1]) >= 0.8, 'SOURCE_ACTION must not compound low disabledOpacity');

  const islandSource = readRel('features/reading/ui/ReaderIslandRefinedControls.ets');
  const playbackStruct = islandSource.slice(
    islandSource.indexOf('struct ReaderIslandPlaybackControlButton'),
    islandSource.indexOf('export struct ReaderIslandC1PlaybackStrip'),
  );
  const controlOpacityMatch = playbackStruct.match(/private\s+controlOpacity\s*\(\s*\)\s*:\s*number\s*\{([\s\S]*?)\n\s*\}/);
  assert.ok(controlOpacityMatch, 'ReaderIslandPlaybackControlButton.controlOpacity() must exist');
  const opacityNumbers = [...controlOpacityMatch[1].matchAll(/\b0\.[0-9]+\b/g)].map(m => Number(m[0]));
  for (const alpha of opacityNumbers) {
    assert.ok(alpha >= 0.8, `ReaderIslandPlaybackControlButton.controlOpacity() compounds low alpha ${alpha}`);
  }
});

test('ReaderBottomSheet clears modal state when unmounted and ReaderControlTtsContent unmounts morph actor on detach', () => {
  const readRel = (rel: string): string => fs.readFileSync(path.join(ETS_ROOT, rel), 'utf8');

  const sheetSource = readRel('ui/surfaces/ReaderBottomSheet.ets');
  assert.match(
    sheetSource,
    /private\s+reportLayoutModal\s*\(\s*\)\s*:\s*void\s*\{[\s\S]*?const\s+active\s*=\s*this\.mounted\s*&&\s*this\.visible;[\s\S]*?const\s+presented\s*=\s*this\.mounted\s*&&\s*\(this\.coverVisible\s*\|\|\s*this\.coverReady\s*\|\|\s*this\.nativeSheetVisible\);[\s\S]*?publishReaderLayoutModal\s*\(\s*this\.layoutModalId,\s*active,\s*presented/,
  );

  const ttsContent = readRel('features/reading/ui/ReaderControlTtsContent.ets');
  const morphIdx = ttsContent.indexOf('private morphActorPlayback()');
  assert.ok(morphIdx >= 0, 'ReaderControlTtsContent.morphActorPlayback must exist');
  const morphSlice = ttsContent.slice(morphIdx, morphIdx + 900);
  assert.match(morphSlice, /if\s*\(\s*!this\.sourceDetached\s*\)/);
  assert.doesNotMatch(morphSlice, /\.opacity\(\s*this\.sourceDetached/);
  assert.doesNotMatch(morphSlice, /Blank\(\)[\s\S]*onMorphActorVisible/);

  const moduleContent = readRel('features/reading/ui/ReaderControlPanelModuleContent.ets');
  assert.match(
    moduleContent,
    /function\s+sourceDetached[\s\S]*?launch\.ownsControls/,
  );
  assert.match(
    moduleContent,
    /ReaderControlTtsContent\s*\(\s*\{[\s\S]*?sourceDetached:\s*sourceDetached\(\$\$\.launch,\s*'tts'\),[\s\S]*?sourceHandoffPending:\s*\$\$\.launch\.recovering,/,
  );

  const surfaceHost = readRel('features/reading/ui/ReaderReadingSurfaceHost.ets');
  assert.match(
    surfaceHost,
    /\.id\('reader-session-launch-fade-owner'\)[\s\S]{0,200}?\.hitTestBehavior\(HitTestMode\.Transparent\)/,
  );
});

test('primary native shelves replace their fixed chrome without adding classic effects', () => {
  const read = (relative: string): string => fs.readFileSync(path.join(ETS_ROOT, relative), 'utf8');
  const shelf = read('features/bookshelf/ui/BookshelfScene.ets');
  const search = read('features/search/ui/ReaderLibrarySearchSurface.ets');
  const veil = read('ui/layout/ReaderImmersiveTopVeil.ets');
  const action = read('ui/controls/ReaderFloatingGlassButton.ets');
  const shell = read('app/navigation/MainTabShell.ets');
  const observer = read('app/diagnostics/ReaderVmLayoutObserver.ets');
  assert.match(observer, /const reportTag: LayoutInvariantTag = \{[^\n]*\n[\s\S]*?floatingActionId: tag\.floatingActionId/);
  assert.match(shelf, /private nativeChrome\(\)[^}]*return isReaderNativeChromeStyle\(this\.appearance\)/);
  assert.match(shelf, /private immersiveTop\(\)[^}]*return this\.nativeChrome\(\) && this\.searchIdle/);
  assert.match(shelf, /content: \(\): void => \{ this\.shelfBody\(\); \}/);
  assert.match(shelf, /ReaderImmersiveTopContent\(\{ immersiveEnabled: this\.immersiveTop\(\)/);
  assert.match(shelf, /if \(this\.immersiveTop\(\)\) \{\s*ListItem\(\) \{\s*ReaderTabLargeTitle\(/);
  assert.match(search, /if \(this\.nativeChrome\(\) && this\.mode === 'idle'\) \{\s*if \(this\.floatingActionsHost === 'floatingFallback'\) \{\s*this\.floatingIdleActions\(\);\s*\}\s*\} else \{[\s\S]*?ReaderFixedHeaderHost\(/);
  assert.match(search, /else \{\s*Column\(\) \{\s*if \(this\.mode === 'idle'\) this\.classicLibraryBar\(\)/);
  assert.match(veil, /this\.immersiveEnabled && this\.effects\s*\? readerTopGradientBlurOptions/);
  assert.match(action, /const material = inNativeTitleBar\s*\? readerNativeHostMaterial\('navigationBar',[^;]*: undefined/);
  assert.match(action, /@Prop symbol: Resource/);
  assert.match(action, /ReaderSymbolIcon\(\{/);
  assert.match(action, /Button\(\{ type: ButtonType\.Circle, stateEffect: false \}\)/);
  for (const caller of [search, read('features/discover/ui/DiscoverPage.ets')]) {
    assert.doesNotMatch(caller, /inNativeTitleBar:/);
  }
  assert.match(action, /interactive: true[\s\S]*?ReaderImmersiveMaterialModifier/);
  assert.match(action, /this\.applyFallback\(instance, true\);\s*return;\s*\}\s*new ReaderImmersiveMaterialModifier\(undefined\)\.applyMaterial\(instance\);\s*this\.applyFallback\(instance, this\.frosted\);/);
  assert.match(action, /if \(frosted\) \{[\s\S]*?instance\.backgroundEffect\(readerFrostedFloatingButtonMaterial\(this\.scheme\), READER_EFFECT_SYS_OPTIONS\)/);
  assert.match(action, /instance\.backgroundColor\(readerClassicFloatingSurface\(this\.scheme\)\)/);
  assert.match(action, /app\.navigation\.floatingBorder/);
  assert.doesNotMatch(action, /feedback\.pressedSurface\(\)/);
  assert.match(shell, /overlayContent: /);
});

test('native header actions publish audit identities and keep their material paint', () => {
  const read = (relative: string): string => fs.readFileSync(path.join(ETS_ROOT, relative), 'utf8');
  const action = read('ui/controls/ReaderFloatingGlassButton.ets');
  const observer = read('app/diagnostics/ReaderVmLayoutObserver.ets');
  const specs = read('ui/surfaces/ReaderSurfaceSpecs.ets');
  assert.match(action, /\.id\(this\.identity\)\s*\.accessibilityText\(this\.label\)\s*\.accessibilityRole\(AccessibilityRoleType\.BUTTON\)\s*\.customProperty\([^;]+role: 'key-control'[^;]+\.onTouch\(/);
  assert.match(action, /hitTargetVp: READER_CIRCULAR_ACTION_TARGET_VP/);
  assert.match(observer, /projectLayoutInvariantHitTarget\(invariantBounds, invariantTag\?\.hitTargetVp\)/);
  assert.match(observer, /const targetBounds = hitTarget \?\? bounds;\s*if \(targetBounds !== undefined && clip !== undefined\) \{\s*const effective = this\.intersectBounds\(targetBounds, clip\);/);
  assert.match(observer, /invariantNodes\.push\(\{ tag: reportTag, bounds, hitTarget,/);
  assert.match(action, /instance\.backgroundColor\(readerClassicFloatingSurface\(this\.scheme\)\)/);
  assert.match(action, /\.border\(\{ width: 0\.75, color: readerFrostedFloatingButtonBorder\(this\.scheme\) \}\)\s*\.borderRadius\(READER_CIRCULAR_ACTION_RADIUS_VP\)\s*\.shadow\(readerFrostedFloatingButtonShadow\(this\.scheme\)\)/);
  assert.match(action, /else \{[\s\S]*?instance\.backgroundColor\(readerClassicFloatingSurface\(this\.scheme\)\)\s*\.backgroundEffect\(undefined\)\s*\.backdropBlur\(0\)\s*\.border\(\{ width: 0\.75, color: readerAppColor\('app\.navigation\.floatingBorder', this\.scheme\) \}\)\s*\.borderRadius\(READER_CIRCULAR_ACTION_RADIUS_VP\)\s*\.shadow\(readerSurfaceElevation\('raised', this\.scheme\)\)/);
  assert.match(specs, /function readerFrostedFloatingButtonMaterial\([^)]*\): BackgroundEffectOptions \{\s*if \(scheme === 'night'\) \{\s*return \{ radius: 24, saturation: 1\.3, brightness: 1\.05, color: '#8C242B27',\s*policy: BlurStyleActivePolicy\.ALWAYS_ACTIVE \};\s*\}\s*return \{ radius: 24, saturation: 1\.35, brightness: 1\.06, color: '#80FFFDF9',\s*policy: BlurStyleActivePolicy\.ALWAYS_ACTIVE \};/);
  assert.match(specs, /function readerFrostedFloatingButtonBorder\([^)]*\): string \{[^}]*return scheme === 'night' \? '#33FFFFFF' : '#5CFFFFFF';/);
  const shadow = specs.slice(specs.indexOf('export function readerFrostedFloatingButtonShadow'),
    specs.indexOf('export function readerClassicFloatingSurface'));
  assert.match(shadow, /^export function readerFrostedFloatingButtonShadow\(scheme: string\): ShadowOptions/);
  assert.match(shadow, /radius: \(scheme === 'night' \? 14 : 12\) \* density,\s*offsetX: 0,\s*offsetY: 4 \* density,\s*color: scheme === 'night' \? '#47000000' : '#14181A18',\s*type: ShadowType\.COLOR,\s*fill: false/);
});

test('classic floating chrome resolves the same solid surface in each scheme', () => {
  const read = (relative: string): string => fs.readFileSync(path.join(ETS_ROOT, relative), 'utf8');
  assert.equal(readerAppColor('TOK_SURFACE_SOLID', 'day'), '#FFFFFDF9');
  assert.equal(readerAppColor('TOK_SURFACE_SOLID', 'night'), '#FF272C28');
  assert.match(read('ui/surfaces/ReaderSurfaceSpecs.ets'), /function readerClassicFloatingSurface\(scheme: string\): string \{\s*return readerSurfaceLayerSpec\('chromeBar', scheme, 'solid'\)\.fill;\s*\}/);
  const appTop = read('ui/chrome/AppTopBar.ets');
  assert.match(appTop, /instance\.backgroundColor\(readerClassicFloatingSurface\(this\.scheme\)\)/);
  assert.match(appTop, /this\.effectiveFloating\(\) \?\s*readerClassicFloatingSurface\(this\.appThemeScheme\)/);
  const pageBack = read('ui/chrome/PageBackBar.ets');
  assert.match(pageBack, /this\.surfaceMaterial\(\)\?\.frosted !== true \?\s*readerClassicFloatingSurface\(this\.appThemeScheme\) : Color\.Transparent/);
  assert.match(pageBack, /readerSurfaceElevation\(this\.raised\(\) \|\| \(this\.effectiveFloating\(\) && this\.effectiveElevation\(\) === 'floating'\) \?\s*'raised' : 'fixed', this\.appThemeScheme\)/);
  for (const [source, scheme] of [
    [read('ui/patterns/ReaderBottomTabBar.ets'), 'scheme'],
    [read('app/navigation/MainTabBar.ets'), 'appThemeScheme'],
  ]) {
    assert.ok(source.includes('this.material().frosted ? Color.Transparent : readerClassicFloatingSurface(this.' + scheme + ')'));
  }
  for (const source of [appTop, pageBack, read('ui/patterns/ReaderBottomTabBar.ets'),
    read('app/navigation/MainTabBar.ets'), read('ui/controls/ReaderFloatingGlassButton.ets')]) {
    assert.doesNotMatch(source, /app\.navigation\.floatingSurface|['"]#(?:FF)?FFFFFF['"]/i);
  }
});

test('chrome supplies system adaptation options only for real background effects', () => {
  const read = (relative: string): string => fs.readFileSync(path.join(ETS_ROOT, relative), 'utf8');
  for (const rel of ['ui/patterns/ReaderBottomTabBar.ets', 'ui/chrome/PageBackBar.ets',
    'ui/layout/ReaderFixedHeaderHost.ets', 'app/navigation/MainTabBar.ets', 'ui/surfaces/ReaderBottomActionDock.ets']) {
    const source = read(rel);
    assert.match(source, /\.attributeModifier\(new ReaderBackgroundEffectModifier\(/, rel);
    assert.doesNotMatch(source, /\.backgroundEffect\s*\(/, rel);
  }
  const action = read('ui/controls/ReaderFloatingGlassButton.ets');
  const nativeApply = 'if (new ReaderImmersiveMaterialModifier(interactiveMaterial).applyMaterial(instance))';
  const nativeStart = action.indexOf('if (this.material?.native === true)');
  const applyAt = action.indexOf(nativeApply);
  const fallbackAt = action.indexOf('this.applyFallback(instance, true);', applyAt + nativeApply.length);
  assert.ok(nativeStart >= 0 && applyAt > nativeStart && fallbackAt > applyAt);
  const nativeBranch = action.slice(nativeStart, applyAt);
  assert.match(nativeBranch, /instance\.backgroundColor\(Color\.Transparent\)\s*\.backgroundEffect\(undefined\)\s*\.border\(\{ width: 0, color: Color\.Transparent \}\)\s*\.borderRadius\(READER_CIRCULAR_ACTION_RADIUS_VP\)\s*\.shadow\(undefined\)\s*\.outline\(undefined\)/);
  assert.doesNotMatch(nativeBranch, /\.backdropBlur\(/);
  const afterNativeApply = action.slice(applyAt + nativeApply.length, fallbackAt);
  assert.doesNotMatch(afterNativeApply, /\.\s*(?:backgroundColor|backgroundEffect|backdropBlur|border|borderRadius|shadow|outline)\s*\(/,
    'native material owns the final paint and shadow');
  assert.match(afterNativeApply, /^\s*(?:return;|\{\s*return;\s*\})\s*$/);
  assert.match(action, /private applyFallback\(instance: CommonAttribute, frosted: boolean\): void \{[\s\S]*?else \{[\s\S]*?\.backgroundEffect\(undefined\)\s*\.backdropBlur\(0\)/);
  assert.doesNotMatch(action, /\.backgroundEffect\(undefined,/, 'solid and native paths clear with one argument');
});

test('appearance icon step buttons retain their accessible names', () => {
  const appearance = fs.readFileSync(
    path.join(ETS_ROOT, 'features/reading/ui/ReaderControlAppearanceContent.ets'), 'utf8');
  const stepBtn = fs.readFileSync(
    path.join(ETS_ROOT, 'ui/controls/ReaderSymbolStepButton.ets'), 'utf8');
  assert.match(appearance, /\.id\(this\.buttonId\)\s*\.accessibilityText\(this\.label\)/);
  assert.match(stepBtn, /\.accessibilityText\(this\.accessibilityLabel\)/);
  assert.match(appearance, /accessibilityLabel: '减少' \+ metricLabel\(metric\)/);
  assert.match(appearance, /accessibilityLabel: '增加' \+ metricLabel\(metric\)/);
});

test('secondary fixed headers and shared surfaces retain their existing ownership', () => {
  const read = (relative: string): string => fs.readFileSync(path.join(ETS_ROOT, relative), 'utf8');
  assert.doesNotMatch(read('ui/layout/ReaderFixedHeaderHost.ets'), /\.animation\s*\(/);
  for (const host of ['ui/layout/ReaderStandardPage.ets', 'features/bookshelf/ui/BookshelfScene.ets']) {
    assert.match(read(host), /readerScrollHeaderScrolled\(/);
  }
  const search = read('features/search/presentation/LibrarySearchPresentation.ets');
  const observed = search.slice(search.indexOf('@Observed'));
  assert.doesNotMatch(observed, /^ {2}(?:private )?(?:readonly )?card[?!]?:/m);
  assert.match(observed, /this\.model\.card/);
  const dialog = read('ui/surfaces/ReaderDialogHost.ets');
  assert.match(dialog, /@StorageProp\('readerNavigationAppearancePreferences'\) @Watch\('syncOverlayChrome'\)/);
  assert.match(dialog, /private syncOverlayChrome\(\)[\s\S]*?(?:resolvedScrimColor\(|overlayChromeSpec\()/);
  assert.match(read('ui/controls/ReaderSelectPanel.ets'), /readerFrostedSurfaceElevation\('popover'/);
  assert.match(read('features/reading/ui/ReaderCatalogContent.ets'), /readerCustomSurfacePaint\('floatingDock'/);
  const capsule = read('features/reading/ui/ReaderSessionCapsule.ets');
  assert.match(capsule, /new ReaderPressFeedback/);
  assert.match(capsule, /readerPressPointer\(event, this\.pressPointer/);
  assert.match(read('features/bookshelf/ui/BookshelfSecondary.ets'), /ReaderStandardPage\(\{[^}]*chromeMode: this\.chromeMode/);
  assert.match(read('features/reading/ui/ReaderFullDirectory.ets'), /resolveReaderPageChromeFrameStyle\(\{[^}]*scrolled: this\.headerScrolled/);
});

test('Round 2 Guardrails B & C: PanelSurface keys AttributeModifier cache by direct and MoreDetailsSheet scopes shared IDs', () => {
  const read = (relative: string): string => fs.readFileSync(path.join(ETS_ROOT, relative), 'utf8');

  // Guardrail B: direct vs base shells never share one AttributeModifier instance, and ReaderFrostedSurfaceModifier guards undefined border before borderRadius
  const host = read('features/reading/ui/ReaderControlPanelHost.ets');
  const paintFn = host.slice(host.indexOf('private panelSurfacePaint('), host.indexOf('private surfaceActive('));
  assert.match(paintFn, /direct:\s*boolean/);
  assert.match(paintFn, /\$\{direct\s*\?\s*1\s*:\s*0\}/, 'shellPaintCache key must isolate direct vs base dock AttributeModifiers');
  assert.match(paintFn, /style:\s*OutlineStyle\.SOLID/, 'PanelSurface outer outline must specify OutlineStyle.SOLID');

  const material = read('ui/surfaces/ReaderSurfaceMaterial.ets');
  const frostedApply = material.slice(material.indexOf('export class ReaderFrostedSurfaceModifier'), material.indexOf('export function readerClearSurfaceEffect'));
  assert.match(frostedApply, /if\s*\(\s*this\.border\s*!==\s*undefined\s*\)\s*instance\.border\(this\.border\);[\s\S]*?instance\.borderRadius\(this\.radius\)\.clip\(this\.clip\);/,
    'ReaderFrostedSurfaceModifier must guard non-undefined border before borderRadius().clip()');

  // Guardrail C: Appearance and Settings isolate duplicated IDs when moreSheetMode is active
  const appearance = read('features/reading/ui/ReaderControlAppearanceContent.ets');
  assert.match(appearance, /private\s+scopedId\(\s*baseId:\s*string\s*\)\s*:\s*string\s*\{\s*return\s+this\.moreSheetMode\s*\?\s*`\$\{baseId\}-more`\s*:\s*baseId;\s*\}/);
  for (const prefix of [
    'reader-control-theme-',
    'reader-control-font-',
    'reader-control-font-grid',
    'reader-control-appearance-metric-step-',
    'reader-control-appearance-metric-value-',
  ]) {
    assert.ok(appearance.includes(`this.scopedId('${prefix}`), `ReaderControlAppearanceContent must scope ${prefix} with scopedId`);
  }

  const settings = read('features/reading/ui/ReaderControlSettingsContent.ets');
  assert.match(settings, /private\s+scopedId\(\s*baseId:\s*string\s*\)\s*:\s*string\s*\{\s*return\s+this\.moreSheetMode\s*\?\s*`\$\{baseId\}-more`\s*:\s*baseId;\s*\}/);
  assert.ok(settings.includes('this.scopedId(`reader-control-settings:${option.key}`'));
  assert.ok(settings.includes("this.scopedId('reader-control-settings-pageTurn-' + style)"));
});

test('download rows use in-place @ObjectLink models, stable track geometry, and zero-rebuild KeyedListRows callbacks', () => {
  const read = (relative: string): string => fs.readFileSync(path.join(ETS_ROOT, relative), 'utf8');

  const bookRow = read('features/downloads/ui/SharedDownloadBookRow.ets');
  assert.match(bookRow, /@ObjectLink\s+(?:@Watch\([^)]+\)\s+)?model:\s*DownloadBookRowModel\b/);
  assert.match(bookRow, /\bdownloadBookRowHasTrack\s*\(/);
  assert.match(bookRow, /\bDOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP\b/);
  assert.match(bookRow, /\.maxLines\s*\(\s*this\.systemFontScale\s*>=\s*1\.6\s*\?\s*2\s*:\s*1\s*\)/);
  assert.match(bookRow, /\benableSmoothEffect\s*:\s*!this\.reduceMotion\b/);

  const chapterRow = read('features/downloads/ui/SharedDownloadChapterRow.ets');
  assert.match(chapterRow, /@ObjectLink\s+model:\s*DownloadChapterRowModel\b/);

  const scene = read('features/downloads/ui/SharedDownloadScene.ets');
  assert.match(scene, /this\.books\.syncRows\([\s\S]*?\(\s*\)\s*:\s*boolean\s*=>\s*false\s*\)/);
  assert.match(scene, /this\.chapters\.syncRows\([\s\S]*?\(\s*\)\s*:\s*boolean\s*=>\s*false\s*\)/);
  assert.match(scene, /onOpen:\s*\(\s*\)\s*:\s*void\s*=>\s*this\.openBookByKey\s*\(\s*row\.key\s*\)/);
  assert.match(scene, /onActions:\s*\(\s*\)\s*:\s*void\s*=>\s*this\.openBookActionsByKey\s*\(\s*row\.key\s*\)/);
  assert.match(scene, /onRead:\s*\(\s*control:\s*SharedDownloadReadingControl\s*\)\s*:\s*void\s*=>\s*this\.activateChapterByKey\s*\(\s*row\.index\s*,\s*row\.key\s*,\s*control\s*\)/);
  assert.match(scene, /this\.paint\.hydratingKeys\.includes\s*\(/);
  assert.match(scene, /private\s+detailSavedSummary\s*\([\s\S]*?if\s*\(\s*this\.paint\.hydratingKeys\.includes\s*\(\s*book\.key\s*\)\s*\)\s*return\s*'正在读取章节';[\s\S]*?'暂无可显示的章节'/);
});
