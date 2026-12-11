import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { resolveReaderControlLayout } from '../../entry/src/main/ets/features/reading/ui/ReaderLayoutGeometry.ts';
import { createDefaultReaderWindowMetrics } from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';
import {
  READER_TOP_BAR_SOURCE_SEPARATOR,
  resolveReaderReadingTopBarSubtitle,
} from '../../entry/src/main/ets/ui/chrome/ReaderReadingTopBarSubtitle.ts';

function measureFixedWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    if (ch === ' ') {
      width += 4;
    } else if (ch === '·' || ch === '…') {
      width += 6;
    } else if (ch.codePointAt(0)! <= 0x7f) {
      width += 7;
    } else {
      width += 12;
    }
  }
  return width;
}

test('empty chapter falls back to source only without separator', () => {
  const result = resolveReaderReadingTopBarSubtitle('   ', '  起点中文  ', 200, measureFixedWidth);
  assert.deepEqual(result, {
    primary: '起点中文',
    sourceTail: '',
    showSource: false,
  });
});

test('empty source shows chapter only', () => {
  const result = resolveReaderReadingTopBarSubtitle('第1章 初遇', '   ', 200, measureFixedWidth);
  assert.deepEqual(result, {
    primary: '第1章 初遇',
    sourceTail: '',
    showSource: false,
  });
});

test('shows full chapter and source when both fit inside available width', () => {
  const chapter = '第1章 初遇';
  const source = '起点';
  const exactFit = measureFixedWidth(chapter) + measureFixedWidth(READER_TOP_BAR_SOURCE_SEPARATOR + source);
  const result = resolveReaderReadingTopBarSubtitle(chapter, source, exactFit, measureFixedWidth);
  assert.deepEqual(result, {
    primary: chapter,
    sourceTail: `${READER_TOP_BAR_SOURCE_SEPARATOR}${source}`,
    showSource: true,
  });
});

test('keeps source visible when chapter fits completely and remaining space fits at least two source glyphs plus ellipsis', () => {
  const chapter = '第12章 破晓时分';
  const source = '笔趣阁超长书源站点';
  const minWidth = measureFixedWidth(chapter) + measureFixedWidth(`${READER_TOP_BAR_SOURCE_SEPARATOR}笔趣…`);
  const result = resolveReaderReadingTopBarSubtitle(chapter, source, minWidth, measureFixedWidth);
  assert.deepEqual(result, {
    primary: chapter,
    sourceTail: `${READER_TOP_BAR_SOURCE_SEPARATOR}${source}`,
    showSource: true,
  });
});

test('hides source when chapter fits tightly and remaining space is too narrow for readable source', () => {
  const chapter = '第12章 破晓时分';
  const source = '笔趣阁超长书源站点';
  const tooNarrowForMinTail = measureFixedWidth(chapter) + measureFixedWidth(`${READER_TOP_BAR_SOURCE_SEPARATOR}笔趣…`) - 1;
  const result = resolveReaderReadingTopBarSubtitle(chapter, source, tooNarrowForMinTail, measureFixedWidth);
  assert.deepEqual(result, {
    primary: chapter,
    sourceTail: '',
    showSource: false,
  });
});

test('hides short 1-2 char source when full tail does not fit', () => {
  const chapter = '第12章 破晓';
  for (const source of ['源', '起点']) {
    const fullWidth = measureFixedWidth(chapter) + measureFixedWidth(`${READER_TOP_BAR_SOURCE_SEPARATOR}${source}`);
    const result = resolveReaderReadingTopBarSubtitle(chapter, source, fullWidth - 1, measureFixedWidth);
    assert.deepEqual(result, {
      primary: chapter,
      sourceTail: '',
      showSource: false,
    });
  }
});

test('hides source when chapter itself exceeds available width', () => {
  const chapter = '第1280章 这是一个非常长的章节标题用于测试挤压';
  const source = '起点';
  const narrowWidth = measureFixedWidth(chapter) - 10;
  const result = resolveReaderReadingTopBarSubtitle(chapter, source, narrowWidth, measureFixedWidth);
  assert.deepEqual(result, {
    primary: chapter,
    sourceTail: '',
    showSource: false,
  });
});

test('invalid width or unavailable measurer safely hides source', () => {
  for (const width of [0, -10, Number.NaN]) {
    const result = resolveReaderReadingTopBarSubtitle('第1章', '起点', width, measureFixedWidth);
    assert.deepEqual(result, { primary: '第1章', sourceTail: '', showSource: false });
  }
  const unmeasured = resolveReaderReadingTopBarSubtitle('第1章', '起点', 200, () => undefined);
  assert.deepEqual(unmeasured, { primary: '第1章', sourceTail: '', showSource: false });
});

test('handles whitespace trimming and surrogate-pair emojis without splitting code points', () => {
  const chapter = '  第1章  ';
  const source = '  📖✨书源名  ';
  const minWidth = measureFixedWidth('第1章') + measureFixedWidth(`${READER_TOP_BAR_SOURCE_SEPARATOR}📖✨…`);
  const fits = resolveReaderReadingTopBarSubtitle(chapter, source, minWidth, measureFixedWidth);
  assert.deepEqual(fits, {
    primary: '第1章',
    sourceTail: `${READER_TOP_BAR_SOURCE_SEPARATOR}📖✨书源名`,
    showSource: true,
  });
  const squeezed = resolveReaderReadingTopBarSubtitle(chapter, source, minWidth - 1, measureFixedWidth);
  assert.deepEqual(squeezed, {
    primary: '第1章',
    sourceTail: '',
    showSource: false,
  });
});

test('compact reading top bar uses 13vp side gaps and scales up to 560vp while preserving expanded 702vp', () => {
  const metrics = createDefaultReaderWindowMetrics();
  assert.equal(resolveReaderControlLayout(360, 800, false, metrics).topBarWidth, 334);
  assert.equal(resolveReaderControlLayout(390, 844, false, metrics).topBarWidth, 364);
  assert.equal(resolveReaderControlLayout(427, 932, false, metrics).topBarWidth, 401);
  assert.equal(resolveReaderControlLayout(590, 400, false, metrics).topBarWidth, 560);
  assert.equal(resolveReaderControlLayout(760, 960, true, metrics).topBarWidth, 702);
});

test('reading top bar gives Back and More matching 44vp layout and touch slots', () => {
  const source = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderControlTopBar.ets', import.meta.url),
    'utf8',
  );
  assert.match(source, /const READER_CONTROL_TOP_BAR_EDGE_ACTION_SIZE = 44;/);
  const edgeSlots = source.match(/\.width\(READER_CONTROL_TOP_BAR_EDGE_ACTION_SIZE\)\s*\.height\(READER_CONTROL_TOP_BAR_EDGE_ACTION_SIZE\)/g);
  assert.equal(edgeSlots?.length, 2);
  assert.doesNotMatch(source, /\.width\(36\)|\.responseRegion\(\{ x: -8/);
  const chrome = readFileSync(
    new URL('../../entry/src/main/ets/ui/chrome/ReaderReadingTopBar.ets', import.meta.url),
    'utf8',
  );
  assert.match(chrome, /Row\(\)\s*\{ this\.leading\(\); \}\s*\.constraintSize\(\{ minWidth: this\.trailingSlotWidthVp \}\)/);
  assert.match(chrome, /Row\(\)\s*\{ this\.trailing\(\); \}\s*\.onAreaChange\([^]*?this\.trailingSlotWidthVp = width;/);
});

test('ReaderReadingTopBar renders subtitle reactively inline and always captures width in onAreaChange', () => {
  const source = readFileSync(
    new URL('../../entry/src/main/ets/ui/chrome/ReaderReadingTopBar.ets', import.meta.url),
    'utf8',
  );
  assert.equal(source.includes('buildSubtitle('), false);
  assert.match(source, /if\s*\(\s*this\.resolvedSubtitle\(\)\.showSource\s*\)/);
  assert.equal(source.includes('this.subtitleSource.trim().length === 0) return;'), false);
});

test('manga top bar aligns left and matches novel top bar source subtitle and trailing controls', () => {
  const topBarSource = readFileSync(
    new URL('../../entry/src/main/ets/ui/chrome/ReaderReadingTopBar.ets', import.meta.url),
    'utf8',
  );
  assert.match(
    topBarSource,
    /function isReadingControlTopBarVariant\(variant: ReaderReadingTopBarVariant\): boolean\s*\{\s*return variant === 'reading' \|\| variant === 'manga';\s*\}/,
  );
  assert.equal(
    topBarSource.includes('isReadingControlTopBarVariant(this.variant) ? HorizontalAlign.Start : HorizontalAlign.Center'),
    true,
  );
  assert.equal(
    topBarSource.includes('isReadingControlTopBarVariant(this.variant) ? { left: 8, right: 8 } : 0'),
    true,
  );
  assert.match(topBarSource, /if\s*\(\s*!isReadingControlTopBarVariant\(this\.variant\)\s*\)\s*return;/);

  const mangaChromeSource = readFileSync(
    new URL('../../entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets', import.meta.url),
    'utf8',
  );
  assert.equal(mangaChromeSource.includes('Blank().width(44)'), false);
  assert.match(mangaChromeSource, /ReaderReadingTopBar\(\{\s*variant: 'manga',[\s\S]*?subtitleSource:\s*this\.sourceName,[\s\S]*?leading:[\s\S]*?this\.topBarBack\(\),?[\s\S]*?trailing:[\s\S]*?this\.topBarActions\(\)/);
  assert.match(mangaChromeSource, /readerUiSymbol\('switchHorizontal'\)/);
  assert.match(mangaChromeSource, /TYPE_READER_CONTROL_SOURCE_ACTION/);
  assert.match(mangaChromeSource, /readerMoreSymbol\(isReaderNativeChromeStyle\(this\.navigationAppearance\)\)/);
});
