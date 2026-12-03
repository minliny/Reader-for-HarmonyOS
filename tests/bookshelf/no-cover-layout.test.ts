import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bookContentKindLabel,
  bookCoverKindLabel,
} from '../../entry/src/main/ets/app/library/BookCoverDisplay.ts';
import {
  coverProgressArcCommands,
  coverProgressBadgeText,
  coverProgressIsComplete,
} from '../../entry/src/main/ets/ui/patterns/CoverProgressRing.ts';
import {
  computeNoCoverLayout,
  estimateNoCoverTitleUnits,
  noCoverCleanAuthor,
  noCoverDisplayTitle,
  noCoverFooterInsets,
  noCoverFooterText,
  noCoverHeroGlyph,
  noCoverResolvedKindLabel,
  noCoverTopTag,
  noCoverVariant,
} from '../../entry/src/main/ets/ui/patterns/NoCoverLayout.ts';

interface CoverSizeSample {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly expectedRadius: number;
}

const COVER_SIZES: CoverSizeSample[] = [
  { name: 'source-switch-compact', width: 44, height: 62, expectedRadius: 5 },
  { name: 'discover-row', width: 52, height: 74, expectedRadius: 5 },
  { name: 'download-row', width: 54, height: 80, expectedRadius: 5 },
  { name: 'continue-compact', width: 56, height: 78, expectedRadius: 6 },
  { name: 'source-switch-wide', width: 60, height: 84, expectedRadius: 6 },
  { name: 'shelf-list', width: 62, height: 88, expectedRadius: 6 },
  { name: 'shelf-list-tall', width: 62, height: 134, expectedRadius: 6 },
  { name: 'search-compact', width: 67, height: 100.5, expectedRadius: 6 },
  { name: 'search-wide', width: 80, height: 120, expectedRadius: 8 },
  { name: 'detail-compact', width: 86, height: 118, expectedRadius: 8 },
  { name: 'shelf-grid-phone', width: 96.7, height: 132, expectedRadius: 8 },
  { name: 'detail-wide', width: 104, height: 142, expectedRadius: 8 },
  { name: 'shelf-grid-tablet', width: 186.7, height: 255, expectedRadius: 8 },
];

const SAMPLE_TITLES: string[] = [
  '终宋',
  '诡秘之主',
  '《关于我在末日靠囤货苟成满级大佬这件事（精校全本）》',
  '在地下城寻求邂逅是否搞错了什么外传剑姬神圣谭特别篇',
  'The Chronicles of an Unlikely Hero in the Floating Archipelago',
  'Re:Zero 异世界生活 — 第十三卷：星之彼端（修订版）',
];

test('D2 title cleaning, hero monogram extraction, variant, top tag, and author fallback are deterministic', () => {
  assert.equal(noCoverDisplayTitle(undefined), '未命名');
  assert.equal(noCoverDisplayTitle('   '), '未命名');
  assert.equal(noCoverDisplayTitle('  《雪中悍刀行》  '), '雪中悍刀行');
  assert.equal(noCoverDisplayTitle('《剑来》（修订版）'), '剑来');
  assert.equal(noCoverDisplayTitle('《剑来（修订版）》'), '剑来');
  assert.equal(noCoverDisplayTitle('《诡秘之主（精校典藏版）》'), '诡秘之主');
  assert.equal(noCoverDisplayTitle('Re:Zero 异世界生活（修订版）'), 'Re:Zero 异世界生活');

  assert.equal(noCoverHeroGlyph('《剑来》'), '剑');
  assert.equal(noCoverHeroGlyph('Re:Zero 异世界生活'), '异');
  assert.equal(noCoverHeroGlyph('The Chronicles'), 'T');
  assert.equal(noCoverHeroGlyph('Spider-Man: Homecoming!'), 'S');
  assert.equal(noCoverHeroGlyph('Spider-Man: Homecoming！'), 'S');
  assert.equal(noCoverHeroGlyph('   '), '书');

  assert.equal(noCoverVariant('漫画'), 'comic');
  assert.equal(noCoverVariant(' MANGA '), 'comic');
  assert.equal(noCoverVariant('小说'), 'novel');
  assert.equal(noCoverVariant('EPUB'), 'novel');
  assert.equal(noCoverVariant('TXT'), 'novel');
  assert.equal(noCoverVariant('有声'), 'novel');
  assert.equal(noCoverVariant(''), 'novel');
  assert.equal(noCoverVariant(undefined), 'novel');

  assert.equal(noCoverTopTag('漫画', 'comic'), 'MANGA');
  assert.equal(noCoverTopTag('EPUB', 'novel'), 'EPUB');
  assert.equal(noCoverTopTag('本地 TXT', 'novel'), 'TXT');
  assert.equal(noCoverTopTag('MOBI', 'novel'), 'MOBI');
  assert.equal(noCoverTopTag('有声', 'novel'), 'AUDIO');
  assert.equal(noCoverTopTag('小说', 'novel'), 'NOVEL');
  assert.equal(noCoverTopTag('', 'novel'), 'NOVEL');

  assert.equal(noCoverResolvedKindLabel('漫画', 'comic'), '漫画');
  assert.equal(noCoverResolvedKindLabel('本地 EPUB', 'novel'), 'EPUB');
  assert.equal(noCoverResolvedKindLabel('小说', 'novel'), '小说');

  assert.equal(noCoverCleanAuthor(' 作者：爱潜水的乌贼 '), '爱潜水的乌贼');
  assert.equal(noCoverCleanAuthor('未知'), '');
  assert.equal(noCoverCleanAuthor('未知作者'), '');
  assert.equal(noCoverCleanAuthor('佚名'), '');
  assert.equal(noCoverCleanAuthor('unknown'), '');

  assert.equal(noCoverFooterText('爱潜水的乌贼', 'EPUB', 'novel'), '爱潜水的乌贼');
  assert.equal(noCoverFooterText('未知', 'EPUB', 'novel'), 'EPUB');
  assert.equal(noCoverFooterText('', '小说', 'novel'), '小说');
  assert.equal(noCoverFooterText('', '漫画', 'comic'), '漫画');

  assert.equal(bookContentKindLabel('local', 'text'), '小说');
  assert.equal(bookCoverKindLabel('local', 'text', 'local'), 'TXT');
  assert.equal(bookCoverKindLabel('local', 'text', 'epub'), 'EPUB');
  assert.equal(bookCoverKindLabel('https://example.org', 'manga', 'comic'), '漫画');
  assert.equal(bookCoverKindLabel('https://example.org', 'text', undefined), '小说');
});

test('all cover sizes, title lengths, formats, and badge modes stay bounded without clipping or overlap', () => {
  for (const size of COVER_SIZES) {
    for (const title of SAMPLE_TITLES) {
      for (const kindLabel of ['小说', 'EPUB', 'TXT', '漫画', '']) {
        for (const reserveTopBadge of [false, true]) {
          for (const author of ['烽火戏诸侯', '']) {
            const layout = computeNoCoverLayout(size.width, size.height, title, kindLabel, 8, reserveTopBadge, author);
            assert.equal(layout.cornerRadius, size.expectedRadius, `${size.name} radius`);
            assert.ok(layout.topBarHeightVp >= 3 && layout.topBarHeightVp <= 4.5);
            assert.ok(layout.spineCreaseWidthVp >= 5 && layout.spineCreaseWidthVp <= 10);
            assert.equal(layout.title.textAlign, 'start');
            assert.equal(layout.title.opticalPaddingTopVp, 0);
            assert.equal(layout.title.fontWeight, layout.variant === 'comic' ? 800 : 700);
            assert.equal(layout.watermark.rotationDeg, layout.variant === 'comic' ? -6 : 0);
            assert.ok(layout.watermark.show);

            assert.ok(Number.isFinite(layout.title.fontSizeVp) && layout.title.fontSizeVp > 0);
            assert.ok(Number.isFinite(layout.title.lineHeightVp) && layout.title.lineHeightVp > 0);
            assert.ok(layout.title.box.x >= 0 && layout.title.box.y >= 0);
            assert.ok(layout.title.box.x + layout.title.box.width <= size.width + 0.01,
              `${size.name} ${kindLabel} title box exceeds width`);
            assert.ok(layout.title.box.y + layout.title.box.height <= size.height + 0.01,
              `${size.name} ${kindLabel} title box exceeds height`);
            assert.ok(layout.title.maxLines * layout.title.lineHeightVp <= layout.title.box.height + 0.5,
              `${size.name} ${kindLabel} maxLines * lineHeight overflows title box`);

            if (layout.topTag.show) {
              assert.ok(layout.topTag.box.y >= layout.topBarHeightVp);
              assert.ok(layout.title.box.y >= layout.topTag.box.y + layout.topTag.box.height - 0.01,
                `${size.name} title overlaps top tag`);
            }

            if (reserveTopBadge && size.width >= 76) {
              if (layout.topTag.show) {
                assert.ok(layout.topTag.box.y >= 29,
                  `${size.name} ${kindLabel} topTag (${layout.topTag.box.y}) must clear top-right update badge`);
              }
              assert.ok(layout.title.box.y >= 30,
                `${size.name} ${kindLabel} title (${layout.title.box.y}) must clear top-right update badge`);
            }

            if (size.width < 68) {
              // Tier S: compact covers hide author text and retain only a crisp short divider rule.
              assert.equal(layout.footer.showText, false, `${size.name} compact cover must hide footer text`);
              assert.equal(layout.footer.showRule, true, `${size.name} compact cover keeps short accent rule`);
              assert.ok(layout.title.box.y + layout.title.box.height <= layout.footer.rule.y + 0.01,
                `${size.name} title overlaps short footer rule`);
            } else {
              // Tier M/L: regular & large covers show divider hairline + 1-line author/fallback.
              assert.equal(layout.footer.showText, true, `${size.name} regular/large cover shows footer text`);
              assert.equal(layout.footer.showRule, true, `${size.name} regular/large cover shows divider rule`);
              assert.ok(layout.title.box.y + layout.title.box.height <= layout.footer.rule.y + 0.01,
                `${size.name} title overlaps footer divider rule`);
              assert.ok(layout.footer.rule.y + layout.footer.rule.height <= layout.footer.textBox.y + 0.01,
                `${size.name} footer divider overlaps footer text`);
              assert.ok(layout.footer.textBox.x + layout.footer.textBox.width <= size.width * 0.58 + 0.01,
                `${size.name} footer stays clear of bottom-right progress/selection slot`);
            }
          }
        }
      }
    }
  }
});

test('D2 responsive typography scales cleanly between short and long titles and preserves word-break rules', () => {
  const shortNovel = computeNoCoverLayout(96.7, 132, '终宋', '小说', 8, false, '怪诞的表哥');
  assert.equal(shortNovel.topTag.text, 'NOVEL');
  assert.equal(shortNovel.footer.text, '怪诞的表哥');
  assert.ok(shortNovel.topTag.box.y < 16, 'unbadged phone cover places micro tag near top rule');

  const badgedShortNovel = computeNoCoverLayout(96.7, 132, '终宋', '小说', 8, true, '怪诞的表哥');
  assert.ok(badgedShortNovel.topTag.box.y >= 29);
  assert.ok(badgedShortNovel.title.box.y >= 30);

  const localEpubNoAuthor = computeNoCoverLayout(86, 118, '诡秘之主', 'EPUB', 8, false, '未知');
  assert.equal(localEpubNoAuthor.topTag.text, 'EPUB');
  assert.equal(localEpubNoAuthor.footer.text, 'EPUB');

  const listCompact = computeNoCoverLayout(62, 88, '剑来', 'TXT', 6, false, '烽火戏诸侯');
  assert.equal(listCompact.footer.showText, false);
  assert.equal(listCompact.footer.showRule, true);
  assert.equal(listCompact.topTag.text, 'TXT');

  const longNovel = computeNoCoverLayout(96.7, 132, SAMPLE_TITLES[3], '小说');
  assert.ok(longNovel.title.fontSizeVp < shortNovel.title.fontSizeVp);
  assert.equal(longNovel.title.wordBreak, 'break-all');

  const englishComic = computeNoCoverLayout(86, 118, SAMPLE_TITLES[4], '漫画', 8, false, 'Author');
  assert.equal(englishComic.variant, 'comic');
  assert.equal(englishComic.topTag.text, 'MANGA');
  assert.equal(englishComic.title.wordBreak, 'break-word');
  const mixedUnits = estimateNoCoverTitleUnits('Re:Zero 123');
  assert.ok(mixedUnits.preferWordBreak);
  assert.ok(mixedUnits.visualUnits < 11);
});

test('noCoverFooterInsets aligns grid cover progress overlays and handles degenerate sizes', () => {
  const phoneInsets = noCoverFooterInsets(96.7, 132);
  const layout = computeNoCoverLayout(96.7, 132, '终宋', '小说');
  assert.equal(phoneInsets.bottom, layout.footerBottomInsetVp);
  assert.equal(phoneInsets.right, layout.footerRightInsetVp);
  assert.ok(phoneInsets.bottom > 9 && phoneInsets.right > 6);
  assert.ok(phoneInsets.scale >= 0.9 && phoneInsets.scale <= 1.35);

  assert.deepEqual(noCoverFooterInsets(0, 132), { bottom: 0, right: 0, scale: 1 });
  assert.deepEqual(noCoverFooterInsets(-10, Number.NaN), { bottom: 0, right: 0, scale: 1 });

  for (const [w, h] of [[0, 0], [-10, 80], [Number.NaN, 120], [80, Number.POSITIVE_INFINITY]]) {
    const empty = computeNoCoverLayout(w, h, '测试标题', '漫画');
    assert.equal(empty.width, 0);
    assert.equal(empty.height, 0);
    assert.ok(Number.isFinite(empty.title.fontSizeVp));
    assert.ok(Number.isFinite(empty.title.lineHeightVp));
  }
  const clippedRadius = computeNoCoverLayout(96.7, 132, '测试', '小说', 5);
  assert.equal(clippedRadius.cornerRadius, 5);
});

test('CoverProgressRing formats percentages and produces bounded SVG arc paths', () => {
  assert.equal(coverProgressBadgeText(0), '');
  assert.equal(coverProgressBadgeText(-5), '');
  assert.equal(coverProgressBadgeText(Number.NaN), '');
  assert.equal(coverProgressBadgeText(0.4), '<1%');
  assert.equal(coverProgressBadgeText(43.9), '43%');
  assert.equal(coverProgressBadgeText(78), '78%');
  assert.equal(coverProgressBadgeText(100), '100%');
  assert.equal(coverProgressBadgeText(125), '100%');

  assert.equal(coverProgressIsComplete(99.9), false);
  assert.equal(coverProgressIsComplete(100), true);
  assert.equal(coverProgressIsComplete(Number.NaN), false);

  assert.equal(coverProgressArcCommands(0, 7.5, 1.35, 3), '');
  assert.equal(coverProgressArcCommands(100, 7.5, 1.35, 3), '');
  assert.equal(coverProgressArcCommands(-1, 7.5, 1.35, 3), '');
  assert.equal(coverProgressArcCommands(43, 0, 1.35, 3), '');
  assert.equal(coverProgressArcCommands(43, 7.5, 1.35, 0), '');

  const tinyCmd = coverProgressArcCommands(0.4, 7.5, 1.35, 3);
  assert.match(tinyCmd, /^M \d+\.\d+ \d+\.\d+ A \d+\.\d+ \d+\.\d+ 0 0 1 \d+\.\d+ \d+\.\d+$/);

  const midCmd = coverProgressArcCommands(43, 7.5, 1.35, 3);
  assert.match(midCmd, /^M 11\.25 \d+\.\d+ A 9\.23 9\.23 0 0 1 /);

  const largeCmd = coverProgressArcCommands(78, 7.5, 1.35, 3);
  assert.match(largeCmd, / 0 1 1 /);

  const scaledCmd = coverProgressArcCommands(43, 7.5, 1.35, 4);
  assert.match(scaledCmd, /^M 15\.00 /);
});
