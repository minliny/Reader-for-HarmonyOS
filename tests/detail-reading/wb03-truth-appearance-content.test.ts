import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const APPEARANCE_PATH = fileURLToPath(new URL(
  '../../entry/src/main/ets/features/reading/ui/ReaderControlAppearanceContent.ets', import.meta.url));
const APPEARANCE_SOURCE = readFileSync(APPEARANCE_PATH, 'utf8');

function logicPrefix(source: string, marker: string): string {
  const index = source.indexOf(marker);
  assert.ok(index > 0, `missing logic boundary ${marker}`);
  return source.slice(0, index);
}

const STUBS: Record<string, string> = {
  '/ReaderActionAccessibility': 'export function readerActionTouchRegion() { return { x: 0, y: 0, width: 44, height: 44 }; }',
  '/ReaderSymbolStepButton': 'export function ReaderSymbolStepButton() {}',
  '/ReaderPressFeedback': 'export class ReaderPressFeedback { constructor() {} }',
  '/ReaderControlQuickModuleFrame': 'export const READER_ISLAND_ROW_DIVIDER_HEIGHT = 0.5; export function ReaderControlQuickModuleFrame() {} export function readerIslandSecondaryRowHeight(_a, _b, min) { return min; }',
  '/ReaderPressMotion': `
    export function readerPressOpacity() { return 1; }
    export function readerPressScale() { return { x: 1, y: 1 }; }
    export function readerAnimatePress() {}
    export class ReaderDelayedRowPress {
      constructor() {}
      observe() { return false; }
      cancel() {}
      cancelActive() {}
    }
  `,
  '/ReaderTokens': 'export const TOK_BORDER_W = 1;',
  '/ReaderAppColors': 'export function readerAppColor(role, scheme) { return role + "@" + scheme; }',
  '/ReaderFontFamilies': `
    export const READER_FONT_NOTO_SANS_SC_UI_BOLD = 'bold';
    export const READER_FONT_NOTO_SANS_SC_UI_MEDIUM = 'medium';
  `,
  '/ReaderFonts': `
    export function prepareReaderFontFamily() {}
    export function registerReaderFonts() {}
    export function readerFontFamilyLoaded() { return true; }
    export function readerFontFamilyReady() { return true; }
    export function readerFontFamilyStatus() { return 'loaded'; }
  `,
  '/ReaderActionIconResources': `
    export function readerMoreSymbol() { return 'more'; }
    export function readerUiSymbol(name) { return 'sym:' + name; }
  `,
  '/ReaderSymbolIcon': 'export function ReaderSymbolIcon() {}',
  '/ReaderUiSymbolCatalog': 'export function readerMorePresentation() { return {}; }',
  '/HarmonyCapabilityPolicy': 'export function isReaderNativeChromeStyle() { return false; }',
  '/ReaderSurfaceMaterial': 'export function defaultNavigationPreferences() { return {}; }',
  '/ReaderSurfaceSpecs': 'export function readerSurfaceElevation() { return 0; }',
  '/ReaderSettingsState': 'export function isReaderPageTurnStyleAvailable() { return true; }',
  '/ReaderAppearanceRenderStyle': `
    export function readerAppearanceFontFallbackNotice() { return ''; }
    export function readerAppearanceFontSlotDisplayStatus(slot, status) { return slot === 'import' ? 'action' : status; }
    export function readerAppearanceFontSlotFamily(slot) { return slot; }
    export function readerAppearanceFontSlotLabel(slot) { return slot; }
    export function readerAppearanceRenderFontFamily(family, loaded) { return loaded ? family : 'HarmonyOS Sans'; }
  `,
};

registerStrictHarmonyHooks({
  specifiers: {
    '@kit.ArkUI': 'export const LengthMetrics = { vp: (v) => v, fp: (v) => v };',
  },
  suffixes: STUBS,
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') return undefined;
    if (!parsed.pathname.endsWith('/ReaderControlAppearanceContent.ets')) return undefined;
    const prefix = logicPrefix(APPEARANCE_SOURCE, '\n@Component\nexport struct ReaderPanelChoiceButton');
    const stripped = stripTypeScriptTypes(prefix, { mode: 'strip', sourceUrl: parsed.href });
    return {
      format: 'module',
      source: `${stripped}\nexport { metricLabel, metricValueText, themeSummaryText };\n`,
      shortCircuit: true,
    };
  },
});

const appearance = await import('../../entry/src/main/ets/features/reading/ui/ReaderControlAppearanceContent.ets');
const themes = await import('../../entry/src/main/ets/ui/foundation/ReaderThemeRegistry.ts');
const appearanceState = await import('../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts');

test('ReaderControlAppearanceContent resolves every page-turn style label and falls back to cover', () => {
  const expected: Record<string, string> = {
    cover: '覆盖',
    slide: '平移',
    simulation: '仿真',
    scroll: '滚动',
    none: '无动画',
  };
  for (const [style, label] of Object.entries(expected)) {
    assert.equal(appearance.readerControlPageTurnOptionLabel(style as never), label, style);
  }
  assert.equal(appearance.readerControlPageTurnOptionLabel('unknown' as never), '覆盖');
});

test('appearance metric labels and values match the real appearance snapshot formatter', () => {
  const snapshot = appearanceState.createDefaultReaderAppearanceSnapshot();
  const labels: Array<[string, string]> = [
    ['fontSize', '字号'],
    ['lineHeightMultiplier', '行距'],
    ['paragraphSpacing', '段距'],
    ['letterSpacing', '字距'],
    ['pageMarginOffset', '页边距'],
  ];
  for (const [metric, label] of labels) {
    assert.equal(appearance.metricLabel(metric as never), label, metric);
    assert.equal(
      appearance.metricValueText(snapshot, metric as never),
      appearanceState.formatReaderAppearanceMetricValue(snapshot, metric as never),
      metric,
    );
  }
  const custom = {
    ...snapshot,
    fontSize: 22,
    lineHeightMultiplier: 1.5,
    paragraphSpacing: 18,
    letterSpacing: 0.6,
    pageMarginOffset: 8,
  };
  assert.deepEqual(
    labels.map(([metric]) => appearance.metricValueText(custom, metric as never)),
    ['22', '1.50', '18', '0.6', '8'],
  );
});

test('appearance theme summary uses registered display names and falls back to raw ids', () => {
  const snapshot = appearanceState.createDefaultReaderAppearanceSnapshot();
  assert.equal(appearance.themeSummaryText(snapshot), '日间 日间 · 夜间 夜间');

  const warm = { ...snapshot, dayTheme: 'warm', nightTheme: 'greenNight' };
  assert.equal(
    appearance.themeSummaryText(warm),
    `日间 ${themes.findReaderTheme('warm')?.displayName} · 夜间 ${themes.findReaderTheme('greenNight')?.displayName}`,
  );
  assert.equal(appearance.themeSummaryText(warm), '日间 暖白 · 夜间 林夜');

  const unknown = { ...snapshot, dayTheme: 'legacy-day', nightTheme: 'legacy-night' };
  assert.equal(appearance.themeSummaryText(unknown), '日间 legacy-day · 夜间 legacy-night');
});

test('every registered theme exposes a paper swatch or paperStart for the appearance tile', () => {
  assert.equal(themes.READER_THEME_DEFINITIONS.length, 8);
  for (const theme of themes.READER_THEME_DEFINITIONS) {
    assert.ok(theme.displayName.length > 0, theme.id);
    assert.ok((theme.swatch || theme.paperStart).length > 0, theme.id);
    assert.ok(theme.scheme === 'day' || theme.scheme === 'night', theme.id);
  }
  assert.equal(themes.READER_THEME_DEFINITIONS.filter(theme => theme.scheme === 'day').length, 4);
  assert.equal(themes.READER_THEME_DEFINITIONS.filter(theme => theme.scheme === 'night').length, 4);
});

test('appearance paper tiles, quick/more slices and day/night assignment stay wired to theme state', () => {
  assert.match(APPEARANCE_SOURCE, /\.backgroundColor\(theme\.swatch \|\| theme\.paperStart\)/);
  assert.match(APPEARANCE_SOURCE, /width: this\.snapshot\.activeTheme === theme\.id \? 2 : TOK_BORDER_W/);
  assert.match(
    APPEARANCE_SOURCE,
    /readerAppColor\(this\.snapshot\.activeTheme === theme\.id \? 'TOK_READ_PRIMARY' : 'TOK_LINE', this\.appScheme\)/,
  );
  assert.match(
    APPEARANCE_SOURCE,
    /readerAppColor\(this\.snapshot\.activeTheme === theme\.id \? 'TOK_READ_PRIMARY' : 'TOK_READ_MUTED', this\.appScheme\)/,
  );
  assert.match(APPEARANCE_SOURCE, /\.accessibilitySelected\(this\.snapshot\.activeTheme === theme\.id\)/);
  assert.match(APPEARANCE_SOURCE, /\.id\(this\.scopedId\('reader-control-theme-' \+ theme\.id\)\)/);
  assert.match(
    APPEARANCE_SOURCE,
    /resolveReaderAppearancePaperColumns\(this\.availableWidth, this\.systemFontScale\) === 2 \? '46%' : '22%'/,
  );
  assert.match(APPEARANCE_SOURCE, /minWidth: 44,\s*minHeight: this\.paperTileHeight\(\)/);
  assert.equal((APPEARANCE_SOURCE.match(/READER_THEME_DEFINITIONS\.slice\(0, 8\)/g) ?? []).length, 2);
  assert.match(APPEARANCE_SOURCE, /Text\(themeSummaryText\(this\.snapshot\)\)/);
  assert.match(
    APPEARANCE_SOURCE,
    /buttonId: 'reader-control-appearance-set-day-theme',[\s\S]*?selected: this\.snapshot\.dayTheme === this\.snapshot\.activeTheme,[\s\S]*?available: findReaderTheme\(this\.snapshot\.activeTheme\)\?\.scheme === 'day'/,
  );
  assert.match(
    APPEARANCE_SOURCE,
    /buttonId: 'reader-control-appearance-set-night-theme',[\s\S]*?selected: this\.snapshot\.nightTheme === this\.snapshot\.activeTheme,[\s\S]*?available: findReaderTheme\(this\.snapshot\.activeTheme\)\?\.scheme === 'night'/,
  );
  assert.match(APPEARANCE_SOURCE, /\.accessibilitySelected\(this\.selected\)\.enabled\(this\.actionEnabled && this\.available\)/);
  assert.match(APPEARANCE_SOURCE, /\.accessibilityDescription\(this\.available \? '' : this\.disabledReason\)/);
});
