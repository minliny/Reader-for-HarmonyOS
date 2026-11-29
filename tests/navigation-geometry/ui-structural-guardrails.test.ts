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
