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

test('downloads UI removes private TOK_DOWNLOAD_* tokens and keeps ButtonType.Normal borderRadius after border', () => {
  const downloadUiFiles = [
    'features/downloads/ui/SharedDownloadBookList.ets',
    'features/downloads/ui/SharedDownloadChapterList.ets',
    'features/downloads/ui/SharedDownloadSheets.ets',
    'features/downloads/ui/SharedDownloadPage.ets',
  ];

  for (const rel of downloadUiFiles) {
    const content = fs.readFileSync(path.join(ETS_ROOT, rel), 'utf8');
    assert.equal(content.includes('downloadVisualColor('), false, `${rel} must not call downloadVisualColor(`);
    assert.equal(/TOK_DOWNLOAD_/.test(content), false, `${rel} must not reference TOK_DOWNLOAD_* tokens`);

    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (!/Button\s*\([^)]*ButtonType\.Normal/.test(lines[i])) continue;
      let depth = 0;
      let borderRadiusLine = -1;
      let borderLine = -1;
      for (let j = i; j < Math.min(lines.length, i + 45); j += 1) {
        for (const ch of lines[j]) {
          if (ch === '{') depth += 1;
          else if (ch === '}') depth -= 1;
        }
        if (depth === 0 && j > i) {
          if (/\.borderRadius\s*\(/.test(lines[j])) borderRadiusLine = j;
          if (/\.border\s*\(/.test(lines[j])) borderLine = j;
          if (/;\s*$/.test(lines[j])) break;
        }
      }
      if (borderRadiusLine !== -1 && borderLine !== -1) {
        assert.ok(
          borderRadiusLine > borderLine,
          `${rel}:${borderRadiusLine + 1} applies .borderRadius(...) before .border(...) on ButtonType.Normal`,
        );
      }
    }
  }

  const bookList = fs.readFileSync(path.join(ETS_ROOT, 'features/downloads/ui/SharedDownloadBookList.ets'), 'utf8');
  assert.match(bookList, /function DownloadStatusButton[\s\S]*Button\(\{\s*type:\s*ButtonType\.Capsule/);
  assert.match(bookList, /CheckBoxShape\.CIRCLE/);
  assert.match(bookList, /book\(\)\.stateLabel === '下载失败'\s*\?\s*'TOK_DANGER'\s*:\s*'TOK_PRIMARY_DARK'/);
  assert.match(bookList, /variant:\s*'danger'/);

  const chapterList = fs.readFileSync(path.join(ETS_ROOT, 'features/downloads/ui/SharedDownloadChapterList.ets'), 'utf8');
  assert.match(chapterList, /function DownloadChapterSummaryCard/);
  assert.match(chapterList, /CheckBoxShape\.CIRCLE/);
  assert.match(chapterList, /function DownloadChapterRow[\s\S]*Button\(\{\s*type:\s*ButtonType\.Capsule/);

  const sheets = fs.readFileSync(path.join(ETS_ROOT, 'features/downloads/ui/SharedDownloadSheets.ets'), 'utf8');
  assert.match(sheets, /function DownloadClearStorageButton[\s\S]*variant:\s*'danger'/);
});

function lineNumberAt(content: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i += 1) {
    if (content.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function extractBalancedCallArgs(content: string, startRegex: RegExp): Array<{ line: number; args: string }> {
  const results: Array<{ line: number; args: string }> = [];
  const flags = startRegex.flags.includes('g') ? startRegex.flags : `${startRegex.flags}g`;
  const regex = new RegExp(startRegex.source, flags);
  let match: RegExpExecArray | null = null;
  while ((match = regex.exec(content)) !== null) {
    let i = match.index + match[0].length;
    let depth = 1;
    let quote: string | null = null;
    let inLineComment = false;
    let inBlockComment = false;
    while (i < content.length && depth > 0) {
      const ch = content[i];
      const next = i + 1 < content.length ? content[i + 1] : '';
      if (inLineComment) {
        if (ch === '\n') inLineComment = false;
        i += 1;
        continue;
      }
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i += 2;
          continue;
        }
        i += 1;
        continue;
      }
      if (quote !== null) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '/' && next === '/') {
        inLineComment = true;
        i += 2;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        i += 2;
        continue;
      }
      if (ch === '\'' || ch === '"' || ch === '`') {
        quote = ch;
        i += 1;
        continue;
      }
      if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
      i += 1;
    }
    if (depth === 0) {
      const args = content.slice(match.index + match[0].length, i - 1).trim();
      if (args.length > 0) {
        results.push({ line: lineNumberAt(content, match.index), args });
      }
    }
  }
  return results;
}

function splitTopLevelArgs(argList: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;
  for (let i = 0; i < argList.length; i += 1) {
    const ch = argList[i];
    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth -= 1;
    else if (ch === '{') braceDepth += 1;
    else if (ch === '}') braceDepth -= 1;
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth -= 1;
    else if (ch === ',' && parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) {
      parts.push(argList.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(argList.slice(start).trim());
  return parts;
}

test('ArkUI .enabled(...) and ReaderActionAccessibility must not bind transient input-gating flags', () => {
  const transientGatePatterns: ReadonlyArray<{ name: string; regex: RegExp }> = [
    { name: 'exitRequested', regex: /\bexitRequested\b/ },
    { name: 'exiting', regex: /\bexiting\b/ },
    { name: 'laneAcceptsInput', regex: /\blaneAcceptsInput\b/ },
    { name: 'topBarInputEnabled', regex: /\btopBarInputEnabled\b/ },
    { name: 'shortWindowActionInput', regex: /\bshortWindowActionInput\b/ },
    { name: 'readerPanelInputEnabled', regex: /\breaderPanelInputEnabled\b/ },
    { name: 'acceptsInput', regex: /\bacceptsInput\b/ },
    { name: 'inputEnabled', regex: /\binputEnabled\b/ },
    { name: 'inputAllowed', regex: /\binputAllowed\b/ },
    { name: 'inputCurrent', regex: /\binputCurrent\b/ },
    { name: 'panelOwnsInput', regex: /\bpanelOwnsInput\b/ },
    { name: 'modalBlocking', regex: /\bmodalBlocking\b/ },
    { name: 'modalVisible', regex: /\bmodalVisible\b/ },
    { name: 'groupClosing', regex: /\bgroupClosing\b/ },
    { name: 'closing', regex: /\bclosing\b/ },
    { name: 'closeInFlight', regex: /\bcloseInFlight\b/ },
    { name: 'popping', regex: /\bpopping\b/ },
    { name: 'resetDialogTicket', regex: /\bresetDialogTicket\b/ },
    { name: 'dialogTicket', regex: /\bdialogTicket\b/ },
    { name: 'feedbackEnabled', regex: /\bfeedbackEnabled\b/ },
    { name: 'selectionInputEnabled', regex: /\bselectionInputEnabled\b/ },
    { name: 'resultAcceptsInput', regex: /\bresultAcceptsInput\b/ },
    { name: 'filterInputCurrent', regex: /\bfilterInputCurrent\b/ },
    { name: 'canClose', regex: /\bcanClose\b/ },
    { name: 'pageEditable', regex: /\bpageEditable\b/ },
    { name: 'dialogEditable', regex: /\bdialogEditable\b/ },
    { name: 'sourceActionEnabled', regex: /\bsourceActionEnabled\b/ },
    { name: 'sourceDetectEnabled', regex: /\bsourceDetectEnabled\b/ },
    { name: 'interactionEnabled', regex: /\binteractionEnabled\b/ },
    { name: 'interactive', regex: /\binteractive\b/ },
    { name: 'appForeground', regex: /\bappForeground\b/ },
    { name: 'foreground', regex: /\bforeground\b/ },
    { name: 'presented', regex: /\bpresented\b/ },
    { name: 'temporary.layer', regex: /\btemporary\.layer\b/ },
    { name: 'menuVisible', regex: /\bmenuVisible\b/ },
    { name: 'openSelect', regex: /\bopenSelect\b/ },
    { name: 'configOpen', regex: /\bconfigOpen\b/ },
    { name: 'panelPhase', regex: /\bpanelPhase\b/ },
    { name: 'detailGroupId', regex: /\bdetailGroupId\b/ },
    { name: 'dialog === none', regex: /\bdialog\s*===\s*['"]none['"]/ },
    { name: 'bookmarkInputEnabled', regex: /\bbookmarkInputEnabled\b/ },
    { name: 'bookshelfAcceptsInput', regex: /\bbookshelfAcceptsInput\b/ },
    { name: 'detailDirectoryActive', regex: /\bdetailDirectoryActive\b/ },
    { name: 'arkWebCapturesInput', regex: /\barkWebCapturesInput\b/ },
    { name: 'json.opening', regex: /\bjson\.opening\b/ },
    { name: 'overlayVisible', regex: /\boverlayVisible\b/ },
    { name: 'listIsInteractive', regex: /\blistIsInteractive\b/ },
    { name: 'historyInteractive', regex: /\bhistoryInteractive\b/ },
    { name: 'actionInteractive', regex: /\bactionInteractive\b/ },
    { name: 'moreInteractive', regex: /\bmoreInteractive\b/ },
  ];

  // Explicit, structural exceptions where .enabled(...) lives only on invisible (opacity 0),
  // 1x1 virtual accessibility nodes, or an empty hit-only Button whose chrome is sibling-painted.
  const allowedEnabledExceptions = new Set<string>([
    'features/reading/ui/ReaderControlHeaderChrome.ets:265',
    'features/reading/ui/ReaderRecoveryOverlay.ets:61',
    'features/reading/ui/ReaderContinuousReadingStage.ets:307',
    'features/reading/ui/ReaderSessionCapsule.ets:292',
    'features/reading/ui/ReaderSessionLaunchStage.ets:154',
  ]);

  const violations: string[] = [];

  for (const file of ALL_FILES) {
    if (!file.endsWith('.ets')) continue;
    const rel = path.relative(ETS_ROOT, file).split(path.sep).join('/');
    const content = fs.readFileSync(file, 'utf8');

    for (const call of extractBalancedCallArgs(content, /\.enabled\s*\(/g)) {
      const normalized = call.args.replace(/\s+/g, ' ');
      const matched = transientGatePatterns.filter((p) => p.regex.test(normalized)).map((p) => p.name);
      if (matched.length === 0) continue;
      if (allowedEnabledExceptions.has(`${rel}:${call.line}`)) continue;
      violations.push(`${rel}:${call.line} .enabled(${normalized}) uses transient gate [${matched.join(', ')}]`);
    }

    for (const call of extractBalancedCallArgs(content, /\bReaderActionAccessibility\s*\(/g)) {
      const parts = splitTopLevelArgs(call.args);
      if (parts.length < 2) continue;
      const enabledArg = parts[1].replace(/\s+/g, ' ');
      const matched = transientGatePatterns.filter((p) => p.regex.test(enabledArg)).map((p) => p.name);
      if (matched.length === 0) continue;
      violations.push(`${rel}:${call.line} ReaderActionAccessibility(..., ${enabledArg}, ...) uses transient gate [${matched.join(', ')}]`);
    }
  }

  assert.deepEqual(violations, [], `Found transient input gates driving ArkUI .enabled / disabled styling:\n${violations.join('\n')}`);
});

test('high-risk navigation, reading chrome, directory, and source surfaces keep .enabled decoupled from transient exit/transition gates', () => {
  const readEts = (rel: string): string => fs.readFileSync(path.join(ETS_ROOT, rel), 'utf8');

  const routeStack = readEts('app/navigation/ReaderRouteStackSurface.ets');
  assert.equal(routeStack.includes('.enabled(this.laneAcceptsInput(route))'), false);
  assert.match(routeStack, /\.hitTestBehavior\(this\.laneAcceptsInput\(route\)\s*\?\s*HitTestMode\.Default\s*:\s*HitTestMode\.None\)/);

  const bottomTab = readEts('ui/patterns/ReaderBottomTabBar.ets');
  assert.equal(bottomTab.includes('.enabled(this.inputEnabled)'), false);

  const systemNav = readEts('app/navigation/ReaderSystemNavigationBar.ets');
  assert.equal(systemNav.includes('.enabled(this.inputEnabled)'), false);

  const retainedScene = readEts('app/composition/RetainedReaderScene.ets');
  assert.equal(retainedScene.includes('.enabled(this.inputAllowed)'), false);

  const readingTopBar = readEts('ui/chrome/ReaderReadingTopBar.ets');
  assert.equal(readingTopBar.includes('.enabled(this.inputEnabled)'), false);
  assert.match(readingTopBar, /\.hitTestBehavior\(this\.inputEnabled\s*\?\s*HitTestMode\.Default\s*:\s*HitTestMode\.None\)/);

  const controlTopBar = readEts('features/reading/ui/ReaderControlTopBar.ets');
  assert.match(controlTopBar, /\.enabled\(!\$\$\.owner\.isLocalBook\(\)\)/);
  assert.equal(controlTopBar.includes('.enabled($$.owner.topBarInputEnabled()'), false);
  assert.equal(controlTopBar.includes('.enabled($$.owner.shortWindowActionInput()'), false);

  const mangaChrome = readEts('features/manga/ui/MangaReaderChrome.ets');
  assert.equal(mangaChrome.includes('.enabled($$.host.readerPanelInputEnabled())'), false);
  assert.equal(mangaChrome.includes('.enabled(host.readerPanelInputEnabled())'), false);
  assert.equal(mangaChrome.includes(".enabled(host.state.panelPhase === 'open' || host.state.panelPhase === 'dragging')"), false);
  assert.equal(mangaChrome.includes("actionEnabled: host.state.panelPhase === 'open' || host.state.panelPhase === 'dragging'"), false);

  const fullDirectory = readEts('features/reading/ui/ReaderFullDirectory.ets');
  assert.equal(fullDirectory.includes('.enabled(!this.exitRequested)'), false);
  assert.match(fullDirectory, /\.hitTestBehavior\(this\.exitRequested\s*\?\s*HitTestMode\.None\s*:\s*HitTestMode\.Default\)/);

  const sourceSwitchPanel = readEts('features/source/ui/SourceSwitchPanel.ets');
  assert.equal(sourceSwitchPanel.includes('.enabled(this.acceptsInput())'), false);

  const selectPanel = readEts('ui/controls/ReaderSelectPanel.ets');
  assert.equal(selectPanel.includes('.enabled(!this.closing)'), false);
  assert.equal(selectPanel.includes('actionEnabled: !this.closeInFlight'), false);

  const transferPage = readEts('features/source/ui/SourceV9TransferPage.ets');
  assert.match(transferPage, /private canParseVisual\(/);
  assert.match(transferPage, /\.enabled\(this\.canParseVisual\(\)\)/);
  assert.equal(transferPage.includes('.enabled(this.inputCurrent())'), false);

  const checkDialog = readEts('features/source/ui/SourceV9CheckDialog.ets');
  assert.equal(/\.enabled\([^)]*this\.inputEnabled/.test(checkDialog), false);
  assert.equal(/actionEnabled:[^,\n]*this\.inputEnabled/.test(checkDialog), false);
});
