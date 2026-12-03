import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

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
    'features/reading/ui/ReaderReadingPreferencesHost.ets',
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

function splitTopLevelArguments(argList: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < argList.length; i += 1) {
    const ch = argList[i];
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      args.push(argList.slice(start, i));
      start = i + 1;
    }
  }
  args.push(argList.slice(start));
  return args;
}

function lineNumberAt(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i += 1) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

test('transient input gating must not be wired into .enabled(...) or ReaderActionAccessibility', () => {
  const transientInputTokens =
    /\b(inputCurrent|interactionEnabled|inputEnabled|foreground|showing|panelPhase|exitRequested|closing|isInputAllowed|canAcceptInput|inputAllowed|controlsInteractive|chromeInteractive)\b/;
  const allowedEnabledExceptions = new Set<string>([
    'features/reading/ui/ReaderContinuousReadingStage.ets:this.interactionEnabled',
    'features/reading/ui/ReaderRecoveryOverlay.ets:this.interactionEnabled',
    'features/reading/ui/ReaderSessionCapsule.ets:this.interactionEnabled',
    'features/reading/ui/ReaderSessionLaunchStage.ets:this.interactionEnabled && this.sample.pauseOpacity > 0',
  ]);

  for (const file of ALL_FILES) {
    if (!file.endsWith('.ets')) continue;
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    const content = fs.readFileSync(file, 'utf8');

    const enabledPattern = /\.enabled\s*\(/g;
    for (let match = enabledPattern.exec(content); match !== null; match = enabledPattern.exec(content)) {
      const openIdx = match.index + match[0].length - 1;
      const arg = extractBalancedParenBody(content, openIdx).trim();
      if (!transientInputTokens.test(arg)) continue;
      if (allowedEnabledExceptions.has(`${rel}:${arg}`)) continue;
      const line = lineNumberAt(content, match.index);
      assert.fail(`${rel}:${line} couples transient input gating to .enabled(${arg})`);
    }

    const a11yPattern = /new\s+ReaderActionAccessibility\s*\(/g;
    for (let match = a11yPattern.exec(content); match !== null; match = a11yPattern.exec(content)) {
      const openIdx = match.index + match[0].length - 1;
      const args = splitTopLevelArguments(extractBalancedParenBody(content, openIdx));
      if (args.length < 2) continue;
      const enabledArg = args[1].trim();
      if (!transientInputTokens.test(enabledArg)) continue;
      const line = lineNumberAt(content, match.index);
      assert.fail(`${rel}:${line} couples transient input gating to ReaderActionAccessibility(..., ${enabledArg})`);
    }
  }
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

  const mangaChrome = readRel('features/manga/ui/MangaReaderChrome.ets');
  assert.equal(/(\.enabled|actionEnabled:)\s*\(?\s*host\.state\.panelPhase/.test(mangaChrome), false);
  assert.match(mangaChrome, /actionEnabled:\s*true/);

  const fullDirectory = readRel('features/reading/ui/ReaderFullDirectory.ets');
  assert.match(fullDirectory, /\.hitTestBehavior\(this\.exitRequested\s*\?\s*HitTestMode\.None\s*:\s*HitTestMode\.Default\)/);
  assert.equal(/\.enabled\([^)]*exitRequested/.test(fullDirectory), false);

  const sourceSwitchPanel = readRel('features/source/ui/SourceSwitchPanel.ets');
  assert.match(sourceSwitchPanel, /\.hitTestBehavior\(this\.acceptsInput\(\)\s*\?\s*HitTestMode\.Default\s*:\s*HitTestMode\.None\)/);
  assert.equal(/\.enabled\([^)]*acceptsInput/.test(sourceSwitchPanel), false);

  const selectPanel = readRel('ui/controls/ReaderSelectPanel.ets');
  assert.equal(/actionEnabled:\s*this\.inputCurrent/.test(selectPanel), false);
  assert.match(selectPanel, /actionEnabled:\s*true/);

  const transferPage = readRel('features/source/ui/SourceV9TransferPage.ets');
  assert.equal(/\.enabled\(this\.inputCurrent\(\)\)/.test(transferPage), false);
  assert.equal(/\.opacity\(this\.inputCurrent\(\)\s*\?/.test(transferPage), false);

  const checkDialog = readRel('features/source/ui/SourceV9CheckDialog.ets');
  assert.match(checkDialog, /actionEnabled:\s*true/);
  assert.equal(/actionEnabled:\s*this\.isInputCurrent/.test(checkDialog), false);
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

test('IDataSource implementations must not mix onDatasetChange with legacy DataChangeListener methods', () => {
  const legacyListenerCall = /\.(onDataReloaded|onDataAdd|onDataChange|onDataDelete|onDataMove)\s*\(/;
  for (const file of ALL_FILES) {
    if (!file.endsWith('.ets')) continue;
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    const content = fs.readFileSync(file, 'utf8');
    if (!/\bimplements\s+IDataSource\b/.test(content)) continue;
    const usesBatchDataset = /\.(onDatasetChange)\s*\(|\bnotifyKeyedListDiff\s*\(/.test(content);
    if (usesBatchDataset && legacyListenerCall.test(content)) {
      const legacyMatch = legacyListenerCall.exec(content);
      const line = legacyMatch ? lineNumberAt(content, legacyMatch.index) : 1;
      assert.fail(
        `${rel}:${line} mixes onDatasetChange/notifyKeyedListDiff with ${legacyMatch?.[1] ?? 'legacy listener API'} on an IDataSource`,
      );
    }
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
