import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  resolveSearchResultRowSlots,
  SEARCH_RESULT_CARD_PADDING,
  SEARCH_RESULT_COLUMN_GAP,
  SEARCH_RESULT_COVER_HEIGHT,
  SEARCH_RESULT_SOURCE_MARGIN_TOP,
} from '../../entry/src/main/ets/features/search/presentation/SearchResultRowLayout.ts';

const TITLE = '一个足够长的搜索书名用来测试换行';
const EXCERPT_VARIANTS = [
  { name: 'intro', intro: '这是一段较长的书籍简介内容用于占据两行摘要槽位', chapter: '' },
  { name: 'chapter', intro: '', chapter: '第一百二十三章 新的开始' },
  { name: 'none', intro: '', chapter: '' },
];

test('search result row height budget stays invariant across excerpt, source, and in-shelf states', () => {
  for (const scale of [1, 1.25, 1.5, 1.6, 1.75, 2]) {
    const baseline = resolveSearchResultRowSlots({
      systemFontScale: scale, inBookshelf: false, title: TITLE, intro: '', chapter: '', sourceCount: 1,
    });
    for (const excerpt of EXCERPT_VARIANTS) {
      for (const sourceCount of [1, 3]) {
        for (const inBookshelf of [false, true]) {
          const slots = resolveSearchResultRowSlots({
            systemFontScale: scale, inBookshelf, title: TITLE,
            intro: excerpt.intro, chapter: excerpt.chapter, sourceCount,
          });
          const label = `scale=${scale} excerpt=${excerpt.name} source=${sourceCount} inShelf=${inBookshelf}`;
          assert.equal(slots.cardHeight, baseline.cardHeight, `${label} cardHeight`);
          assert.equal(slots.contentHeight, baseline.contentHeight, `${label} contentHeight`);
          assert.equal(slots.titleSlotHeight, baseline.titleSlotHeight, `${label} titleSlotHeight`);
          assert.equal(slots.authorSlotHeight, baseline.authorSlotHeight, `${label} authorSlotHeight`);
          assert.equal(slots.excerptSlotHeight, baseline.excerptSlotHeight, `${label} excerptSlotHeight`);
          assert.equal(slots.sourceRowHeight, baseline.sourceRowHeight, `${label} sourceRowHeight`);
          assert.equal(slots.sourceSlotHeight, baseline.sourceSlotHeight, `${label} sourceSlotHeight`);
        }
      }
    }
  }
});

test('search result row slots match the cover and padding budget through every entry point', () => {
  for (const scale of [1, 1.5, 2]) {
    for (const inBookshelf of [false, true]) {
      for (const intro of ['', '简介内容']) {
        for (const sourceCount of [1, 2]) {
          const slots = resolveSearchResultRowSlots({
            systemFontScale: scale, inBookshelf, title: TITLE, intro, chapter: intro.length === 0 ? '第一章' : '',
            sourceCount,
          });
          assert.equal(
            slots.contentHeight,
            slots.titleSlotHeight + slots.authorSlotHeight + slots.excerptSlotHeight + slots.sourceSlotHeight +
              3 * SEARCH_RESULT_COLUMN_GAP,
            `content sum scale=${scale} inShelf=${inBookshelf}`,
          );
          assert.equal(
            slots.cardHeight,
            2 * SEARCH_RESULT_CARD_PADDING + Math.max(SEARCH_RESULT_COVER_HEIGHT, slots.contentHeight),
            `card height scale=${scale} inShelf=${inBookshelf}`,
          );
          assert.ok(slots.cardHeight >= SEARCH_RESULT_COVER_HEIGHT + 2 * SEARCH_RESULT_CARD_PADDING);
          assert.ok(slots.excerptSlotHeight >= 2 * Math.ceil(18 * scale));
          assert.ok(slots.sourceSlotHeight >= Math.ceil(14 * scale) + 4 + SEARCH_RESULT_SOURCE_MARGIN_TOP);
          assert.equal(slots.titleLines, 2, `title lines scale=${scale}`);
          assert.equal(slots.excerptLines, 2, `excerpt lines scale=${scale}`);
        }
      }
    }
  }
});

test('title and tag slots stay fixed across stacked and inline font scales', () => {
  for (const scale of [1, 1.25, 1.5]) {
    const withoutTag = resolveSearchResultRowSlots({
      systemFontScale: scale, inBookshelf: false, title: TITLE, intro: '', chapter: '', sourceCount: 1,
    });
    const withTag = resolveSearchResultRowSlots({
      systemFontScale: scale, inBookshelf: true, title: TITLE, intro: '', chapter: '', sourceCount: 1,
    });
    assert.equal(withoutTag.titleSlotHeight, withTag.titleSlotHeight, `inline scale=${scale}`);
    assert.equal(withoutTag.tagReserved, true, `inline tag slot reserved scale=${scale}`);
    assert.equal(withoutTag.excerptSlotHeight, 2 * Math.ceil(18 * scale));
  }
  for (const scale of [1.6, 2]) {
    const withoutTag = resolveSearchResultRowSlots({
      systemFontScale: scale, inBookshelf: false, title: TITLE, intro: '', chapter: '', sourceCount: 1,
    });
    const withTag = resolveSearchResultRowSlots({
      systemFontScale: scale, inBookshelf: true, title: TITLE, intro: '', chapter: '', sourceCount: 1,
    });
    assert.equal(withoutTag.titleSlotHeight, withTag.titleSlotHeight, `stacked scale=${scale}`);
    assert.ok(withoutTag.titleSlotHeight >= 2 * Math.ceil(21 * scale), `stacked title slot scale=${scale}`);
  }
});

test('source metadata retains one inline lane at normal scale and reserves both lines at large scale', () => {
  for (const [systemFontScale, sourceRowHeight] of [[1, 18], [1.5, 25], [1.6, 56], [1.75, 60], [2, 66]]) {
    for (const sourceCount of [1, 2]) {
      const slots = resolveSearchResultRowSlots({
        systemFontScale, inBookshelf: true, title: TITLE, intro: '', chapter: '', sourceCount,
      });
      const label = `scale=${systemFontScale} sourceCount=${sourceCount}`;
      assert.equal(slots.sourceRowHeight, sourceRowHeight, label);
      assert.equal(slots.sourceSlotHeight, sourceRowHeight + SEARCH_RESULT_SOURCE_MARGIN_TOP, label);
    }
  }
});
