import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  sourceSwitchNovelBookHeight,
  sourceSwitchNovelFilterHeight,
  sourceSwitchNovelFilterRowHeight,
  sourceSwitchNovelToolbarHeight,
} from '../../entry/src/main/ets/features/source/ui/SourceSwitchNovelPresentation.ts';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function collectEtsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) results.push(...collectEtsFiles(full));
    else if (name.endsWith('.ets')) results.push(full);
  }
  return results;
}

test('source switch Plan 2 cover, search, and toolbar geometry scale cleanly with zero sweep jump', () => {
  assert.equal(sourceSwitchNovelFilterRowHeight(1), 32);
  assert.equal(sourceSwitchNovelFilterRowHeight(2), 36);
  assert.equal(sourceSwitchNovelToolbarHeight(1), 36);
  assert.equal(sourceSwitchNovelToolbarHeight(2), 52);
  assert.equal(sourceSwitchNovelFilterHeight(1, false), 38);
  assert.equal(sourceSwitchNovelFilterHeight(1, true), 38);
  assert.equal(sourceSwitchNovelFilterHeight(2, false), 54);
  assert.equal(sourceSwitchNovelBookHeight(1), 110);
  assert.ok(sourceSwitchNovelBookHeight(2) > sourceSwitchNovelBookHeight(1));
});

test('source switch drawer avoids layout feedback loops, heightless Flex in rows, and shows no abrupt scrollbar', () => {
  const source = readFileSync(resolve(repoRoot, 'entry/src/main/ets/features/source/ui/SourceSwitchWindow.ets'), 'utf8');
  const toolbarMatch = /private novelToolbar\(\)\s*\{[\s\S]*?\n  \}/.exec(source);
  assert.ok(toolbarMatch, 'novelToolbar builder must exist');
  assert.doesNotMatch(toolbarMatch[0], /minHeight:\s*this\.toolbarHeight\(/,
    'novelToolbar must not feed measured toolbarHeight back into its own minHeight constraint');
  assert.doesNotMatch(toolbarMatch[0], /\bFlex\s*\(/,
    'novelToolbar must not use FlexWrap.Wrap with weighted children');

  const rowMatch = /struct SourceSwitchNovelRow\s*\{[\s\S]*?\n\}/.exec(source);
  assert.ok(rowMatch, 'SourceSwitchNovelRow struct must exist');
  assert.doesNotMatch(rowMatch[0], /\bFlex\s*\(/,
    'SourceSwitchNovelRow must not place an unbounded Flex inside a minHeight ListItem');

  assert.match(source, /\.width\('100%'\)\.height\('100%'\)\.scrollBar\(BarState\.Off\)/,
    'SourceSwitchWindow candidate List must keep scroll bar hidden');
});

test('every linear Progress in ArkUI sets an explicit height', () => {
  const etsFiles = collectEtsFiles(resolve(repoRoot, 'entry/src/main/ets'));
  for (const file of etsFiles) {
    const content = readFileSync(file, 'utf8');
    const matches = content.matchAll(/Progress\([\s\S]*?ProgressType\.Linear[\s\S]*?\);/g);
    for (const match of matches) {
      assert.match(match[0], /\.height\(/, `${file} has a linear Progress without explicit .height()`);
    }
  }
});
