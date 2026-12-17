import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const BUTTON_SOURCE = readFileSync(fileURLToPath(new URL(
  '../../entry/src/main/ets/ui/controls/ReaderButton.ets', import.meta.url)), 'utf8');
const ICON_BUTTON_SOURCE = readFileSync(fileURLToPath(new URL(
  '../../entry/src/main/ets/ui/controls/ReaderIconButton.ets', import.meta.url)), 'utf8');

const TYPOGRAPHY_NAMES = [
  'TYPE_DISCOVER_CATEGORY', 'TYPE_SYNC_BACKUP_ACTION', 'TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_INPUT',
  'TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_PLACEHOLDER', 'TYPE_FORM_HINT', 'TYPE_SOURCE_TOOLS_ACTION',
  'TYPE_SOURCE_TOOLS_COMPACT_ACTION', 'TYPE_RULES_MANAGEMENT_ACTION', 'TYPE_RULES_COMPACT_ACTION',
  'TYPE_APP_COMPACT_PRIMARY_ACTION', 'TYPE_FORM_BODY_INPUT', 'TYPE_FORM_LABEL_ACTION', 'TYPE_FORM_COMPACT_ACTION',
  'TYPE_FORM_URL_INPUT', 'TYPE_APP_SMALL_LABEL', 'TYPE_RSS_STATE_ACTION', 'TYPE_RSS_LINK_ACTION',
  'TYPE_SHELF_MANAGEMENT_BUTTON', 'TYPE_SHELF_MANAGEMENT_SMALL_ACTION', 'TYPE_SHELF_MANAGEMENT_ROW_ACTION',
  'TYPE_RSS_BOTTOM_ACTION', 'TYPE_SOURCE_TOOLS_CODE_INPUT',
];

const STUBS: Record<string, string> = {
  '/ReaderMotionPolicy': `
    export function readerMotionAnimateParam(id, reduceMotion, onFinish) {
      return { id, duration: reduceMotion ? 0 : 160, onFinish };
    }
    export function readerMotionReducedFadeParam(onFinish) {
      return { id: 'app.motion.reduced.fade', duration: 0, onFinish };
    }
  `,
  '/ReaderDelayedRowPress': `
    export class ReaderRowPressMachine { constructor(publish) { this.publish = publish; } }
    export const ReaderRowPressTouchKind = {};
  `,
  '/ReaderTokens': 'export const TOK_BORDER_W = 1; export const TOK_SPACE_MD = 16; export const TOK_SPACE_SM = 8;',
  '/ReaderLayoutTokens': 'export const SOURCE_FOOTER_ACTION_HEIGHT = 44;',
  '/ReaderTypography': `
    export const ReaderTextStyle = {};
    export const ReaderInheritedTextStyle = {};
    ${TYPOGRAPHY_NAMES.map(name => `export const ${name} = { fontSizeFp: 12, fontWeight: 500, fontFamily: '' };`).join('\n    ')}
  `,
};

registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    '@kit.ArkUI': `
      export const ColorMetrics = {
        resourceColor(value) {
          const item = {
            raw: String(value),
            blendColor(overlay) {
              if (globalThis.__wb03ColorFail === true) throw new Error('blend failed');
              return { color: 'blended:' + item.raw + ':' + overlay.raw };
            },
          };
          return item;
        },
      };
    `,
  },
  suffixes: STUBS,
});

globalThis['TouchType'] = { Down: 0, Up: 1, Move: 2, Cancel: 3 };
globalThis['Color'] = { Transparent: 'transparent' };
globalThis['__wb03ColorFail'] = false;

const press = await import('../../entry/src/main/ets/ui/foundation/ReaderPressMotion.ets');
const feedback = await import('../../entry/src/main/ets/ui/foundation/ReaderPressFeedback.ets');
const specs = await import('../../entry/src/main/ets/ui/controls/ReaderControlSpecs.ets');
const { readerAppColor } = await import('../../entry/src/main/ets/ui/foundation/ReaderAppColors.ts');

test('readerPressPointer tracks only the admitted pointer and releases on its up, cancel or disabled state', () => {
  const down = { type: 0, changedTouches: [{ id: 7 }] };
  assert.equal(press.readerPressPointer(down, -1, true), 7);
  assert.equal(press.readerPressPointer(down, -1, false), -1);
  assert.equal(press.readerPressPointer(down, 3, true), 3);
  assert.equal(press.readerPressPointer({ type: 2, changedTouches: [{ id: 9 }] }, 7, true), 7);
  assert.equal(press.readerPressPointer({ type: 1, changedTouches: [{ id: 9 }] }, 7, true), 7);
  assert.equal(press.readerPressPointer({ type: 1, changedTouches: [{ id: 7 }] }, 7, true), -1);
  assert.equal(press.readerPressPointer({ type: 3, changedTouches: [{ id: 7 }] }, 7, true), -1);
  assert.equal(press.readerPressPointer({ type: 0, changedTouches: [] }, -1, true), -1);
});

test('readerPressTarget keeps one visual owner across sibling touches', () => {
  const downA = { type: 0, changedTouches: [{ id: 4 }] };
  const first = press.readerPressTarget(downA, undefined, 'row-a', true);
  assert.equal(first?.key, 'row-a');
  assert.equal(first?.pointer, 4);

  const same = press.readerPressTarget({ type: 0, changedTouches: [{ id: 9 }] }, first, 'row-a', true);
  assert.equal(same, first);
  const sibling = press.readerPressTarget({ type: 0, changedTouches: [{ id: 9 }] }, first, 'row-b', true);
  assert.equal(sibling, first);
  const released = press.readerPressTarget({ type: 1, changedTouches: [{ id: 4 }] }, first, 'row-a', true);
  assert.equal(released, undefined);
  assert.equal(press.readerPressTarget(downA, undefined, 'row-a', false), undefined);
});

test('press scale and opacity separate normal press geometry from reduced-motion opacity', () => {
  assert.deepEqual(press.readerPressScale(true, false), { x: 0.978, y: 0.978 });
  assert.deepEqual(press.readerPressScale(true, true), { x: 1, y: 1 });
  assert.deepEqual(press.readerPressScale(false, false), { x: 1, y: 1 });

  assert.equal(press.readerPressOpacity(true, false), 1);
  assert.equal(press.readerPressOpacity(true, true), 0.92);
  assert.ok(Math.abs(press.readerPressOpacity(true, true, 0.5) - 0.46) < 1e-12);
  assert.equal(press.readerPressOpacity(false, true), 1);
  assert.equal(press.readerPressOpacity(false, true, 0.5), 0.5);

  assert.deepEqual(press.readerPressAnimation(false), { id: 'app.control.press', duration: 160, onFinish: undefined });
  assert.deepEqual(press.readerPressAnimation(true), { id: 'app.motion.reduced.fade', duration: 0, onFinish: undefined });
});

test('readerAnimatePress animates through the UI context and still paints when animateTo throws', () => {
  const seen: string[] = [];
  press.readerAnimatePress({
    animateTo(param: unknown, paint: () => void): void {
      seen.push((param as { id: string }).id);
      paint();
    },
  }, false, () => seen.push('paint'));
  assert.deepEqual(seen, ['app.control.press', 'paint']);

  seen.length = 0;
  press.readerAnimatePress({
    animateTo(): void { throw new Error('no animation'); },
  }, true, () => seen.push('paint'));
  assert.deepEqual(seen, ['paint']);
});

function paintRecorder() {
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const instance = new Proxy({}, {
    get(_target, prop) {
      return (...args: unknown[]): unknown => {
        calls.push({ name: String(prop), args });
        return instance;
      };
    },
  });
  return { instance: instance as never, calls };
}

test('ReaderPressFeedback composes the pressed surface through ColorMetrics and keeps resting fallback', () => {
  const pressedColor = readerAppColor('app.interaction.press', 'day');
  assert.ok(pressedColor.length > 0);

  const resting = paintRecorder();
  const modifier = new feedback.ReaderPressFeedback('surfaceA', 'day', 10, 12, true, false, true);
  modifier.applyNormalAttribute(resting.instance);
  assert.deepEqual(resting.calls, [
    { name: 'backgroundColor', args: ['surfaceA'] },
    { name: 'borderRadius', args: [10] },
  ]);

  const pressed = paintRecorder();
  modifier.applyPressedAttribute(pressed.instance);
  assert.deepEqual(pressed.calls, [
    { name: 'backgroundColor', args: [`blended:surfaceA:${pressedColor}`] },
    { name: 'borderRadius', args: [12] },
  ]);

  const paintedPressed = paintRecorder();
  new feedback.ReaderPressFeedback('surfaceA', 'day', 10, 12, true, true, true).applyNormalAttribute(paintedPressed.instance);
  assert.deepEqual(paintedPressed.calls, [
    { name: 'backgroundColor', args: [`blended:surfaceA:${pressedColor}`] },
    { name: 'borderRadius', args: [12] },
  ]);

  const disabled = paintRecorder();
  new feedback.ReaderPressFeedback('surfaceA', 'day', 10, 12, false, false, true).applyPressedAttribute(disabled.instance);
  assert.deepEqual(disabled.calls, [
    { name: 'backgroundColor', args: ['surfaceA'] },
    { name: 'borderRadius', args: [10] },
  ]);
  assert.equal(new feedback.ReaderPressFeedback('surfaceA', 'day', 10, 12, false).pressedSurface(), 'surfaceA');

  const noNative = paintRecorder();
  new feedback.ReaderPressFeedback('surfaceA', 'day', 10, 12, true, false, false).applyPressedAttribute(noNative.instance);
  assert.deepEqual(noNative.calls, [
    { name: 'backgroundColor', args: ['surfaceA'] },
    { name: 'borderRadius', args: [10] },
  ]);

  const nativeRadius = paintRecorder();
  new feedback.ReaderPressFeedback('surfaceA', 'day', 'native', 'native').applyNormalAttribute(nativeRadius.instance);
  assert.deepEqual(nativeRadius.calls, [{ name: 'backgroundColor', args: ['surfaceA'] }]);

  globalThis['__wb03ColorFail'] = true;
  assert.equal(modifier.pressedSurface(), 'surfaceA');
  const fallback = paintRecorder();
  modifier.applyPressedAttribute(fallback.instance);
  assert.deepEqual(fallback.calls, [
    { name: 'backgroundColor', args: ['surfaceA'] },
    { name: 'borderRadius', args: [10] },
  ]);
  globalThis['__wb03ColorFail'] = false;

  assert.equal(press.readerPressSurface('surfaceA', 'day', true, false), `blended:surfaceA:${pressedColor}`);
  assert.equal(press.readerPressSurface('surfaceA', 'day', false, false), 'surfaceA');
  assert.equal(press.readerPressSurface('surfaceA', 'day', true, true), 'surfaceA');
});

test('ReaderIconButton specifications keep the 34vp shelf visuals and 44vp minimum touch targets', () => {
  assert.deepEqual(specs.resolveReaderIconButtonSpec('toolbar-standard'), { boxSize: 44, iconSize: 24, radius: 22, pressedRadius: 12 });
  assert.deepEqual(specs.resolveReaderIconButtonSpec('toolbar-wide'), { boxSize: 44, iconSize: 44, radius: 22, pressedRadius: 12 });
  assert.deepEqual(specs.resolveReaderIconButtonSpec('navigation-back'), { boxSize: 32, iconSize: 20, radius: 16, pressedRadius: 12 });
  assert.deepEqual(specs.resolveReaderIconButtonSpec('toolbar-compact'), { boxSize: 44, iconSize: 20, radius: 22, pressedRadius: 12 });
  assert.deepEqual(specs.resolveReaderIconButtonSpec('floating-more'), { boxSize: 44, iconSize: 24, radius: 0, pressedRadius: 12 });
  assert.deepEqual(specs.resolveReaderIconButtonSpec('manga-reader-action'), { boxSize: 44, iconSize: 22, radius: 22, pressedRadius: 12 });
  assert.deepEqual(specs.resolveReaderIconButtonSpec('manga-dock-step'), {
    boxSize: 44, paintSize: 32, iconSize: 20, radius: 16, pressedRadius: 16,
  });
  assert.deepEqual(specs.resolveReaderIconButtonSpec('reader-chapter-step'), { boxSize: 34, iconSize: 20, radius: 999, pressedRadius: 999 });
  assert.deepEqual(specs.resolveReaderIconButtonSpec('form-primary-icon'), { boxSize: 40, iconSize: 18, radius: 12, pressedRadius: 12 });
  assert.deepEqual(specs.resolveReaderIconButtonSpec('shelf-view-segment'), {
    boxSize: 34, paintSize: 28, iconSize: 15, radius: 14, pressedRadius: 14,
  });
  assert.deepEqual(specs.resolveReaderIconButtonSpec('shelf-section'), {
    boxSize: 34, iconSize: 15, radius: 17, pressedRadius: 17,
    restingFill: 'TOK_CARD_BG', restingBorder: 'TOK_LINE',
    activeFill: 'TOK_PRIMARY_SOFT', activeBorder: 'TOK_PRIMARY_BORDER',
  });
  assert.deepEqual(specs.resolveReaderIconButtonSpec('shelf-list-more'), { boxSize: 18, iconSize: 18, radius: 9, pressedRadius: 9 });
  assert.throws(() => specs.resolveReaderIconButtonSpec('unknown' as never));
});

test('ReaderButton matrix and named specs keep press geometry, busy opacity and disabled paint contracts', () => {
  assert.deepEqual(specs.resolveReaderButtonMatrixSize('large'), { height: 44, horizontalPadding: 24, fontSize: 14, lineHeight: 20 });
  assert.deepEqual(specs.resolveReaderButtonMatrixSize('medium'), { height: 38, horizontalPadding: 16, fontSize: 13, lineHeight: 20 });
  assert.deepEqual(specs.resolveReaderButtonMatrixSize('small'), { height: 30, horizontalPadding: 12, fontSize: 12, lineHeight: 18 });
  assert.deepEqual(specs.READER_DIALOG_FORM_ACTION_SIZE, { height: 44, horizontalPadding: 16, fontSize: 13, lineHeight: 20 });

  assert.deepEqual(specs.resolveReaderButtonMatrixPaint('primary', true), { surface: 'TOK_PRIMARY_DARK', ink: 'TOK_ON_PRIMARY' });
  assert.deepEqual(specs.resolveReaderButtonMatrixPaint('tonal', true), { surface: 'TOK_PRIMARY_SOFT', ink: 'TOK_PRIMARY_DARK' });
  assert.deepEqual(specs.resolveReaderButtonMatrixPaint('reader-tonal', true), { surface: 'TOK_READ_ACTIVE_SOFT', ink: 'TOK_READ_PRIMARY' });
  assert.deepEqual(specs.resolveReaderButtonMatrixPaint('subtle', true), { surface: 'TOK_SURFACE_FIELD', ink: 'TOK_INK' });
  assert.deepEqual(specs.resolveReaderButtonMatrixPaint('danger', true), { surface: 'app.action.destructiveSoft', ink: 'app.action.destructive' });
  assert.deepEqual(specs.resolveReaderButtonMatrixPaint('primary', false), { surface: 'TOK_SURFACE_FIELD', ink: 'TOK_MUTED' });
  assert.deepEqual(specs.resolveReaderButtonMatrixPaint('reader-island', true), {
    surface: 'app.readerIsland.controlSurface',
    border: 'app.readerIsland.controlBorder',
    ink: 'app.readerIsland.controlInk',
  });
  assert.deepEqual(specs.resolveReaderButtonMatrixPaint('reader-island', false), {
    surface: 'app.readerIsland.controlDisabledSurface',
    border: 'app.readerIsland.controlDisabledBorder',
    ink: 'app.readerIsland.controlDisabledInk',
  });
  assert.deepEqual(specs.resolveReaderButtonMatrixPaint('reader-island-selected', false), {
    surface: 'app.readerIsland.controlDisabledSurface',
    border: 'app.readerIsland.controlDisabledBorder',
    ink: 'app.readerIsland.controlDisabledInk',
  });

  const sourceAction = specs.resolveReaderButtonSpec('source-action');
  assert.equal(sourceAction.height, 44);
  assert.equal(sourceAction.minWidth, 44);
  assert.equal(sourceAction.radius, 8);
  assert.equal(sourceAction.horizontalPadding, 14);
  assert.equal(sourceAction.hasBorder, true);
  assert.equal(sourceAction.primaryHasBorder, true);
  assert.equal(sourceAction.hasSurface, true);
  assert.equal(sourceAction.busyOpacity, 1);

  const sourceCompact = specs.resolveReaderButtonSpec('source-compact');
  assert.equal(sourceCompact.height, 30);
  assert.equal(sourceCompact.minWidth, 44);
  assert.equal(sourceCompact.radius, 7);
  assert.equal(sourceCompact.horizontalPadding, 10);

  const toolsAction = specs.resolveReaderButtonSpec('source-tools-action');
  assert.equal(toolsAction.height, undefined);
  assert.equal(toolsAction.minHeight, 44);
  assert.equal(toolsAction.minWidth, 44);
  assert.equal(toolsAction.verticalPadding, 12);
  assert.equal(toolsAction.horizontalPadding, 10);

  const toolsCompact = specs.resolveReaderButtonSpec('source-tools-compact');
  assert.equal(toolsCompact.height, 30);
  assert.equal(toolsCompact.fixedWidth, 44);
  assert.equal(toolsCompact.scaleWidth, true);
  assert.equal(toolsCompact.minWidth, 44);

  const formBusy = specs.resolveReaderButtonSpec('form-busy-action');
  assert.equal(formBusy.height, 44);
  assert.equal(formBusy.hasBorder, false);
  assert.equal(formBusy.busyOpacity, 0.62);
  assert.equal(specs.resolveReaderButtonSpec('form-action').busyOpacity, 1);
  assert.equal(specs.resolveReaderButtonSpec('discover-page').busyOpacity, 0.6);
  assert.equal(specs.resolveReaderButtonSpec('source-management-detect').busyOpacity, 0.62);
});

test('ReaderButton and ReaderIconButton keep press, busy and scope admission wired to real helpers', () => {
  assert.match(
    BUTTON_SOURCE,
    /private observePress\(event: TouchEvent\): void \{\s*this\.pressPointer = readerPressPointer\(event, this\.pressPointer, this\.mounted && this\.effectiveEnabled\(\)\);/,
  );
  assert.match(BUTTON_SOURCE, /private commit\(\): void \{ if \(this\.mounted && this\.effectiveEnabled\(\)\) this\.onAction\(\); \}/);
  assert.match(BUTTON_SOURCE, /return resolveReaderButtonEffectiveEnabled\(this\.actionEnabled, this\.isBusy\);/);
  assert.match(BUTTON_SOURCE, /const effectiveOpacity = this\.busy && spec\.busyOpacity < 1 \? spec\.busyOpacity : 1;/);
  assert.match(BUTTON_SOURCE, /\.enabled\(this\.effectiveEnabled\(\)\)/);
  assert.match(BUTTON_SOURCE, /\.onTouch\(\(event: TouchEvent\): void => this\.observePress\(event\)\)/);

  assert.match(ICON_BUTTON_SOURCE, /private canAct\(\): boolean \{ return this\.mounted && this\.actionEnabled && this\.interactive; \}/);
  assert.match(ICON_BUTTON_SOURCE, /private commit\(\): void \{ if \(this\.canAct\(\)\) this\.onTap\(\); \}/);
  assert.match(
    ICON_BUTTON_SOURCE,
    /return \(\): void => \{ if \(scope === this\.actionScope\) this\.commit\(\); \};/,
  );
  assert.match(ICON_BUTTON_SOURCE, /\.responseRegion\(this\.hitRegion\(\)\)/);
  assert.match(ICON_BUTTON_SOURCE, /\.accessibilitySelected\(this\.selectionState === 'selected'\)/);
  assert.match(
    ICON_BUTTON_SOURCE,
    /resolveReaderIconResponseRegion\(resolveReaderIconButtonSpec\(this\.specId\)\.boxSize,/,
  );
});
