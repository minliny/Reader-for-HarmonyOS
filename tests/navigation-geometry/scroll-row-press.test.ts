import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  ROW_PRESS_DELAY_MS,
  ROW_PRESS_RELEASE_MS,
  ROW_PRESS_SLOP_VP,
  ReaderRowPressMachine,
} from '../../entry/src/main/ets/ui/foundation/ReaderDelayedRowPress.ts';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readEntrySource(relativePath: string): string {
  return readFileSync(new URL(`../../entry/src/main/ets/${relativePath}`, import.meta.url), 'utf8');
}

function assertEveryPressFeedbackDisablesNativePress(source: string, label: string): void {
  const token = 'new ReaderPressFeedback(';
  let index = source.indexOf(token);
  assert.ok(index >= 0, `${label} must instantiate ReaderPressFeedback`);
  while (index >= 0) {
    let depth = 1;
    let cursor = index + token.length;
    while (cursor < source.length && depth > 0) {
      const ch = source[cursor];
      if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
      cursor += 1;
    }
    assert.equal(depth, 0, `${label} has unbalanced ReaderPressFeedback call`);
    const callArgs = source.slice(index + token.length, cursor - 1).trim();
    assert.ok(/,\s*false\s*$/.test(callArgs),
      `${label} scrollable row ReaderPressFeedback must pass nativePress = false, got: ${callArgs}`);
    index = source.indexOf(token, cursor);
  }
}

test('ReaderRowPressMachine suppresses highlight on initial touch down and drag beyond slop', async () => {
  const seen: string[] = [];
  const machine = new ReaderRowPressMachine((key: string): void => { seen.push(key); });

  const admitted = machine.observe('down', 1, 100, 200, 1, 'row-1', true);
  assert.equal(admitted, true);
  assert.deepEqual(seen, []);

  // Dragging vertically past ROW_PRESS_SLOP_VP before 90ms must cancel cleanly.
  machine.observe('move', 1, 100, 200 + ROW_PRESS_SLOP_VP + 1, 1, 'row-1', true);
  await sleep(ROW_PRESS_DELAY_MS + 35);
  assert.deepEqual(seen, []);
});

test('ReaderRowPressMachine cancels on touch cancel and multi-touch without flashing highlight', async () => {
  const seen: string[] = [];
  const machine = new ReaderRowPressMachine((key: string): void => { seen.push(key); });

  machine.observe('down', 2, 50, 120, 1, 'row-cancel', true);
  machine.observe('cancel', 2, 50, 120, 0, 'row-cancel', true);
  await sleep(ROW_PRESS_DELAY_MS + 35);
  assert.deepEqual(seen, []);

  machine.observe('down', 3, 50, 120, 1, 'row-multi', true);
  machine.observe('move', 3, 50, 121, 2, 'row-multi', true);
  await sleep(ROW_PRESS_DELAY_MS + 35);
  assert.deepEqual(seen, []);
});

test('ReaderRowPressMachine reveals highlight after delay and clears immediately on drag or scroll cancel', async () => {
  const seen: string[] = [];
  const machine = new ReaderRowPressMachine((key: string): void => { seen.push(key); });

  machine.observe('down', 1, 80, 300, 1, 'row-hold', true);
  assert.deepEqual(seen, []);
  await sleep(ROW_PRESS_DELAY_MS + 35);
  assert.deepEqual(seen, ['row-hold']);

  machine.observe('move', 1, 80, 300 + ROW_PRESS_SLOP_VP + 2, 1, 'row-hold', true);
  assert.deepEqual(seen, ['row-hold', '']);

  // Holding again then cancelling via Scroll/List onScrollStart.
  seen.length = 0;
  machine.observe('down', 1, 80, 300, 1, 'row-scroll', true);
  await sleep(ROW_PRESS_DELAY_MS + 35);
  assert.deepEqual(seen, ['row-scroll']);
  machine.cancel();
  assert.deepEqual(seen, ['row-scroll', '']);
});

test('ReaderRowPressMachine paints a brief release flash for quick taps and clears automatically', async () => {
  const seen: string[] = [];
  const machine = new ReaderRowPressMachine((key: string): void => { seen.push(key); });

  machine.observe('down', 1, 40, 100, 1, 'row-tap', true);
  assert.deepEqual(seen, []);
  machine.observe('up', 1, 41, 101, 0, 'row-tap', true);
  assert.deepEqual(seen, ['row-tap']);

  await sleep(ROW_PRESS_RELEASE_MS + 40);
  assert.deepEqual(seen, ['row-tap', '']);
});

test('rebinding a pressed directory row clears its release timer without animating lifecycle paint', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const animated: string[] = [];
  const machine = new ReaderRowPressMachine(key => { animated.push(key); });

  assert.equal(machine.observe('down', 1, 40, 100, 1, 'chapter', true), true);
  machine.observe('up', 1, 40, 100, 0, 'chapter', true);
  assert.deepEqual(animated, ['chapter']);
  t.mock.timers.tick(ROW_PRESS_RELEASE_MS - 1);
  machine.cancel(false);
  assert.equal(machine.activePointer(), -1);
  assert.deepEqual(animated, ['chapter']);

  // The next chapter can reuse the same logical press key. The prior timer
  // must not clear this new tap at the old release deadline.
  assert.equal(machine.observe('down', 2, 40, 100, 1, 'chapter', true), true);
  machine.observe('up', 2, 40, 100, 0, 'chapter', true);
  assert.deepEqual(animated, ['chapter', 'chapter']);
  t.mock.timers.tick(1);
  assert.deepEqual(animated, ['chapter', 'chapter']);
  t.mock.timers.tick(ROW_PRESS_RELEASE_MS - 1);
  assert.deepEqual(animated, ['chapter', 'chapter', '']);
});

test('filter axes with an all choice share one delay without releasing the other axis', () => {
  const content = 'reader-bookshelf-filter-content-all';
  const source = 'reader-bookshelf-filter-source-all';
  const seen: string[] = [];
  const machine = new ReaderRowPressMachine((key: string): void => { seen.push(key); });
  machine.observe('down', 1, 40, 100, 1, content, true);
  machine.observe('up', 1, 40, 100, 0, source, true);
  assert.deepEqual(seen, []);
  machine.observe('up', 1, 40, 100, 0, content, true);
  assert.deepEqual(seen, [content]);
  machine.observe('down', 2, 40, 150, 1, source, true);
  assert.deepEqual(seen, [content, '']);
  machine.observe('up', 2, 40, 150, 0, source, false);
  assert.deepEqual(seen, [content, '']);
  assert.equal(machine.activePointer(), -1);
});

test('all managed scrollable row surfaces use ReaderDelayedRowPress and avoid immediate press regressions', () => {
  const delayedPressFiles = [
    'ui/controls/ReaderFormRow.ets',
    'features/bookshelf/ui/BookshelfScene.ets',
    'features/bookshelf/ui/BookshelfSecondary.ets',
    'features/reading/ui/ReaderDirectoryChapterRow.ets',
    'features/reading/ui/ReaderDirectoryNavigationSurface.ets',
    'ui/patterns/MangaDirectoryEntryRow.ets',
    'features/source/ui/SourceSwitchPanel.ets',
    'features/source/ui/SourceJourneySurface.ets',
    'features/source/ui/SourceCatalogRow.ets',
    'features/source/ui/SourceCheckSheet.ets',
  ];

  for (const file of delayedPressFiles) {
    const source = readEntrySource(file);
    assert.match(source, /\bReaderDelayedRowPress\b/, `${file} must wire ReaderDelayedRowPress`);
    assert.doesNotMatch(source, /\breaderPressPointer\b/, `${file} must not regress to immediate readerPressPointer`);
  }

  for (const file of ['ReaderLibrarySearchSurface.ets', 'LibrarySearchResults.ets']) {
    const search = readEntrySource(`features/search/ui/${file}`);
    assert.doesNotMatch(search, /\breaderPressPointer\b/, `${file} must not immediately highlight scrollable rows`);
  }

  const multiSelectSource = readEntrySource('features/bookshelf/ui/BookshelfSecondary.ets');
  assert.match(multiSelectSource, /onNativeListScrollStart:.*rowPress\.cancel\(/);
  assert.match(multiSelectSource, /this\.rowPress\.observe\(event, selectionKey\(book\), this\.inputAllowed\(\)\)/);

  const directory = readEntrySource('features/reading/ui/ReaderDirectoryNavigationSurface.ets');
  assert.match(directory, /ReaderDirectoryChapterRow\(\{/);
  assert.match(directory, /onPress:[^;]*this\.observeChapterPress\(event, key, this\.mangaRowActionUsed\(node\)\)/);
  const chapterRow = readEntrySource('features/reading/ui/ReaderDirectoryChapterRow.ets');
  assert.match(chapterRow, /this\.press\.observe\(event, 'chapter', this\.current\(\)\)/);
  assert.match(chapterRow, /this\.pressed === 'chapter', false/);
  assert.match(directory, /this\.chapterDelayedPress\.observe\(event, key, this\.mounted && enabled\)/);
  assert.match(directory, /this\.chapterDelayedPress\.cancel\(\)/);
  assert.equal([...directory.matchAll(/\.onScrollStart\(\(\): void => this\.clearChapterPress\(\)\)/g)].length, 2,
    'native grid and list scrolling must both cancel pending directory row press');
  const mangaPaint = directory.slice(directory.indexOf('struct ReaderMangaDirectoryPaintRow'));
  assert.match(mangaPaint, /\.onTouch\(\(event: TouchEvent\): void => this\.onPress\(/);
  assert.doesNotMatch(mangaPaint, /\bButton\s*\(/, 'the manga selection cell delegates press state instead of using a native press effect');

  for (const file of [
    'features/reading/ui/ReaderDirectoryChapterRow.ets',
    'ui/patterns/MangaDirectoryEntryRow.ets',
    'features/source/ui/SourceCatalogRow.ets',
  ]) {
    assertEveryPressFeedbackDisablesNativePress(readEntrySource(file), file);
  }
});

test('closing a panel retires the held filter pointer and keeps a completed toolbar flash', async () => {
  const seen: string[] = [];
  const machine = new ReaderRowPressMachine(key => { seen.push(key); });
  assert.ok(machine.observe('down', 7, 10, 30, 1, 'reset', true));
  machine.cancelActive();
  assert.equal(machine.activePointer(), -1);
  await sleep(ROW_PRESS_DELAY_MS + 35);
  assert.deepEqual(seen, []);
  assert.ok(machine.observe('down', 8, 10, 30, 1, 'filter', true));
  machine.observe('up', 8, 10, 30, 0, 'filter', true);
  machine.cancelActive();
  assert.deepEqual(seen, ['filter']);
  await sleep(ROW_PRESS_RELEASE_MS + 35);
  assert.deepEqual(seen, ['filter', '']);
});
