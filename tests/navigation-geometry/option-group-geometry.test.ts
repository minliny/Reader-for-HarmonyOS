import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  compactOptionChipWidth,
  COMPACT_OPTION_CHIP_PADDING,
  COMPACT_OPTION_CHIP_BORDER,
  estimateOptionLabelUnits,
  maxOptionLabelUnits,
  optionGroupMinRowWidth,
  optionItemMinWidth,
  shouldStackOptionGroup,
  searchFilterAxisInline,
  type ReaderOptionChoice,
} from '../../entry/src/main/ets/ui/controls/ReaderOptionGroupGeometry.ts';

test('FB-10 compact filter axis budgets both chip borders and the native eight-vp gap', () => {
  const options = [{ id: 'a', label: '书源类型' }, { id: 'b', label: '离线书籍' }];
  assert.equal(searchFilterAxisInline(189, 1, options, options), false);
  assert.equal(searchFilterAxisInline(190, 1, options, options), true);
});

test('compact chip width estimates keep narrow count labels inline while reserving space for wide glyphs', () => {
  const insets = 2 * (COMPACT_OPTION_CHIP_PADDING + COMPACT_OPTION_CHIP_BORDER);
  for (const scale of [1, 1.6, 2]) {
    assert.ok(compactOptionChipWidth('EPUB', scale) - insets >= 32 * scale, `EPUB at ${scale}x`);
    assert.ok(compactOptionChipWidth('999', scale) - insets >= 23 * scale, `999 at ${scale}x`);
    assert.ok(compactOptionChipWidth('AZMW', scale) - insets >= 39 * scale, `AZMW at ${scale}x`);
    assert.ok(compactOptionChipWidth('mwm', scale) - insets >= 33 * scale, `mwm at ${scale}x`);
    assert.ok(compactOptionChipWidth('全部', scale) - insets >= 24 * scale, `全部 at ${scale}x`);
    const countLabelWidth = compactOptionChipWidth('全部 99+', scale) - insets;
    assert.ok(countLabelWidth >= 50 * scale && countLabelWidth <= 55 * scale, `全部 99+ at ${scale}x`);
  }
});

const MIXED_CHOICES: readonly ReaderOptionChoice[] = [
  { id: 'all', label: '全部' },
  { id: 'novel', label: '小说' },
  { id: 'local-books', label: '本地导入书籍' },
];

const VIEWPORTS = [320, 360, 390];
const SCALES = [1.0, 1.3, 1.6, 2.0];

function gapTotalFor(choices: readonly ReaderOptionChoice[], isChip: boolean): number {
  return isChip ? Math.max(0, choices.length - 1) * 6 : 6;
}

test('equal-width option groups never claim single-line fit when an equal slot is narrower than the longest label', () => {
  const maxUnits = maxOptionLabelUnits(MIXED_CHOICES);
  assert.equal(maxUnits, estimateOptionLabelUnits('本地导入书籍'));

  for (const isChip of [true, false]) {
    for (const fontScale of SCALES) {
      const minRowWidth = optionGroupMinRowWidth(MIXED_CHOICES, fontScale, isChip, true);
      const gapTotal = gapTotalFor(MIXED_CHOICES, isChip);
      const requiredSlot = optionItemMinWidth(maxUnits, fontScale);
      assert.equal(minRowWidth, requiredSlot * MIXED_CHOICES.length + gapTotal,
        `equal-width row must reserve one max-label slot per choice (isChip=${isChip}, scale=${fontScale})`);

      for (const availableWidth of VIEWPORTS) {
        const stacked = shouldStackOptionGroup(fontScale, availableWidth, minRowWidth);
        if (!stacked) {
          const equalSlotWidth = (availableWidth - gapTotal) / MIXED_CHOICES.length;
          assert.ok(equalSlotWidth >= requiredSlot,
            `single-line fit at ${availableWidth}vp x${fontScale} leaves slot ${equalSlotWidth} < ${requiredSlot} (isChip=${isChip})`);
        }
      }
    }
  }
});

test('equal-width and compact content-sized modes agree on wide single rows and stack on narrow or large fonts', () => {
  const maxUnits = maxOptionLabelUnits(MIXED_CHOICES);
  for (const isChip of [true, false]) {
    const gapTotal = gapTotalFor(MIXED_CHOICES, isChip);
    const compactRow = optionGroupMinRowWidth(MIXED_CHOICES, 1.0, isChip, false);
    let perItemSum = 0;
    for (const choice of MIXED_CHOICES) {
      perItemSum += optionItemMinWidth(estimateOptionLabelUnits(choice.label), 1.0);
    }
    assert.equal(compactRow, perItemSum + gapTotal,
      `content-sized chips sum each item's own minimum width (isChip=${isChip})`);
    assert.ok(optionGroupMinRowWidth(MIXED_CHOICES, 1.0, isChip, true) > compactRow,
      'mixed labels need a wider equal-width row than content-sized row');

    const equalRow1x = optionGroupMinRowWidth(MIXED_CHOICES, 1.0, isChip, true);
    const compactRow1x = compactRow;
    assert.equal(shouldStackOptionGroup(1.0, 390, equalRow1x), false,
      `wide equal-width row stays single line (isChip=${isChip})`);
    assert.equal(shouldStackOptionGroup(1.0, 390, compactRow1x), false,
      `wide compact row stays single line (isChip=${isChip})`);
    assert.equal(shouldStackOptionGroup(1.0, 150, equalRow1x), true,
      `narrow equal-width row stacks (isChip=${isChip})`);
    assert.equal(shouldStackOptionGroup(1.0, 150, compactRow1x), true,
      `narrow compact row stacks (isChip=${isChip})`);

    // At 1.3x on 320vp the per-item sum still fits (212vp) but equal slots would truncate the longest label.
    const compactRow13 = optionGroupMinRowWidth(MIXED_CHOICES, 1.3, isChip, false);
    const equalRow13 = optionGroupMinRowWidth(MIXED_CHOICES, 1.3, isChip, true);
    assert.equal(shouldStackOptionGroup(1.3, 320, compactRow13), false,
      `compact row fits at 320vp x1.3 (isChip=${isChip})`);
    assert.equal(shouldStackOptionGroup(1.3, 320, equalRow13), true,
      `equal-width row must stack at 320vp x1.3 because slot ${(320 - gapTotal) / MIXED_CHOICES.length} < ${optionItemMinWidth(maxUnits, 1.3)} (isChip=${isChip})`);

    for (const fontScale of [1.75, 2.0]) {
      assert.equal(shouldStackOptionGroup(fontScale, 1200, optionGroupMinRowWidth(MIXED_CHOICES, fontScale, isChip, true)), true,
        `equal-width row stacks from 1.75x (isChip=${isChip}, scale=${fontScale})`);
      assert.equal(shouldStackOptionGroup(fontScale, 1200, optionGroupMinRowWidth(MIXED_CHOICES, fontScale, isChip, false)), true,
        `compact row stacks from 1.75x (isChip=${isChip}, scale=${fontScale})`);
    }
  }
});

test('optionGroupMinRowWidth defaults keep groove equal-width and compact chips content-sized', () => {
  const grooveDefault = optionGroupMinRowWidth(MIXED_CHOICES, 1.0, false);
  const grooveEqual = optionGroupMinRowWidth(MIXED_CHOICES, 1.0, false, true);
  assert.equal(grooveDefault, grooveEqual);

  const chipDefault = optionGroupMinRowWidth(MIXED_CHOICES, 1.0, true);
  const chipCompact = optionGroupMinRowWidth(MIXED_CHOICES, 1.0, true, false);
  assert.equal(chipDefault, chipCompact);
});

test('compact filter chips agree with searchFilterAxisInline at 390vp x1.5 and 1.0x 208vp boundary', () => {
  const filters: readonly ReaderOptionChoice[] = [
    { id: 'all', label: '全部内容' },
    { id: 'text', label: '小说' },
    { id: 'manga', label: '漫画' },
  ];
  // 390vp phone at 1.5x -> filterCardContentWidth = 332, axis chipsWidth = 273
  const compactWidth15 = optionGroupMinRowWidth(filters, 1.5, true, false);
  assert.equal(shouldStackOptionGroup(1.5, 273, compactWidth15), false);
  // 1.0x at 208vp -> axis chipsWidth = 208 - 42 = 166
  const compactWidth10 = optionGroupMinRowWidth(filters, 1.0, true, false);
  assert.equal(shouldStackOptionGroup(1.0, 166, compactWidth10), false);
  assert.equal(shouldStackOptionGroup(1.0, 165, compactWidth10), true);
});
