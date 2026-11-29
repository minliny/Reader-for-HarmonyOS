import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  sourceSwitchNovelBookHeight,
  sourceSwitchNovelFilterHeight,
  sourceSwitchNovelFilterRowHeight,
  sourceSwitchNovelToolbarHeight,
} from '../../entry/src/main/ets/features/source/ui/SourceSwitchNovelPresentation.ts';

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
