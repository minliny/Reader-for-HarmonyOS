import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isHermeticHarmonyT0Ci, resolveSiblingRepository } from '../../scripts/lib/workspace-repositories.mjs';
import {
  DIRECTORY_SHEET_FIELD_HEIGHT,
  DIRECTORY_SHEET_TOOL_GAP,
  DIRECTORY_SHEET_TOOL_SIZE,
  DIRECTORY_SHEET_TOOLBAR_CHROME_Y,
  readerDirectorySheetToolbarBudget, resolveReaderDirectoryNavigationRowMetrics,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryProjection.ts';
import {
  READER_CONTROL_BRIGHTNESS_RAIL_WIDTH, READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT,
  READER_CONTROL_REGULAR_DOCK_HEIGHT, ReaderControlPanelLayoutGeometry,
} from '../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts';
import { resolveReaderControlLayout } from '../../entry/src/main/ets/features/reading/ui/ReaderLayoutGeometry.ts';
import { readerStandardPageContentFrame } from '../../entry/src/main/ets/ui/layout/ReaderPageShell.ts';
import { ReaderWindowMetricsSnapshot } from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';
import { SOURCE_SWITCH_VISUAL } from '../../entry/src/main/ets/ui/patterns/SourceSwitchVisual.ts';
import { TOK_SCREEN_INSET } from '../../entry/src/main/ets/ui/foundation/ReaderLayoutTokens.ts';
import { readerAppColor, type ReaderAppColorRole } from '../../entry/src/main/ets/ui/foundation/ReaderThemeRegistry.ts';
import { auditDumpLayout } from '../../scripts/lib/layout-size-budget-audit.mjs';

interface DesignSizeContract {
  schemaVersion: number;
  specName: string;
  narrowViewportWidthVp: number;
  dumpLayoutBudgets: {
    bookshelf: Array<{ id: string; width?: [number, number]; height?: [number, number] }>;
    readerControlQuick: Array<{ id: string; width?: [number, number]; height?: [number, number] }>;
    sourceManagement: Array<{ id: string; height?: [number, number] }>;
  };
  theme: {
    day: Record<string, string>;
    night: Record<string, string>;
    distinctSurfacePairs: [string, string][];
  };
  constants: {
    TOK_SCREEN_INSET: number;
    READER_CONTROL_REGULAR_DOCK_HEIGHT: number;
    READER_CONTROL_BRIGHTNESS_RAIL_WIDTH: number;
    READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT: number;
    sourceManagement: {
      rowMaxMinHeightInlineAt366: number;
      footerHeight: number;
    };
    sourceSwitchVisual: Record<string, number>;
    directorySheet: {
      tabTrackHeight: number;
      tabFontSize: number;
      searchFieldHeight: number;
      searchFontSize: number;
      toolButtonSize: number;
      toolButtonGap: number;
      toolIconSize: number;
      toolbarChromeY: number;
      rowHeight: number;
      rowFontSize: number;
      bookmarkRowHeight: number;
      footerHeight: number;
    };
  };
}

const hostContractPath = fileURLToPath(new URL('./design-size-contract.json', import.meta.url));
const contractRaw = readFileSync(hostContractPath, 'utf8');
const contract = JSON.parse(contractRaw) as DesignSizeContract;

test('host design-size-contract.json stays byte-identical to Reader-UI authoritative source when present', t => {
  const pillIds = ['bookshelf.viewCoverPill', 'bookshelf.viewListPill'];
  for (const id of pillIds) {
    const pill = contract.dumpLayoutBudgets.bookshelf.find(rule => rule.id === id);
    assert.deepEqual(pill?.width, [33, 35], id);
    assert.deepEqual(pill?.height, [33, 35], id);
  }
  const footer = contract.dumpLayoutBudgets.sourceManagement.find(rule => rule.id === 'sourceManagement.footerButtons');
  assert.deepEqual(footer?.height, [42, 46], 'sourceManagement.footerButtons');
  assert.equal(contract.constants.sourceManagement.footerHeight, 44);
  assert.ok(
    footer?.height !== undefined &&
      contract.constants.sourceManagement.footerHeight >= footer.height[0] &&
      contract.constants.sourceManagement.footerHeight <= footer.height[1],
    'constants.sourceManagement.footerHeight must lie within sourceManagement.footerButtons.height',
  );
  const dock = contract.dumpLayoutBudgets.readerControlQuick.find(rule => rule.id === 'readerControl.dockHeight');
  assert.deepEqual(dock?.height, [326, 334], 'readerControl.dockHeight');
  assert.equal(contract.constants.READER_CONTROL_REGULAR_DOCK_HEIGHT, 330);
  const chapterCard = contract.dumpLayoutBudgets.readerControlQuick.find(
    rule => rule.id === 'readerControl.chapterProgressCard',
  );
  assert.deepEqual(chapterCard?.height, [104, 112], 'readerControl.chapterProgressCard');
  assert.equal(contract.constants.READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT, 108);
  assert.equal(contract.schemaVersion, 1);
  assert.equal(contract.specName, '墨纸青松 2.0');
  const uiResolution = resolveSiblingRepository('Reader-UI');
  const authoritativePath = resolve(
    uiResolution.root,
    'design/harmonyos-ui-redesign/design-size-contract.json',
  );
  if (!existsSync(authoritativePath)) {
    const requireUiContract = process.env.READER_REQUIRE_UI_CONTRACT === '1';
    if (!requireUiContract && isHermeticHarmonyT0Ci({ explicitKey: uiResolution.explicitKey })) {
      t.skip(`Reader-UI design contract absent in hermetic T0 CI: ${authoritativePath}`);
      return;
    }
    assert.fail(`Missing Reader-UI design-size-contract.json at ${authoritativePath}`);
  }
  assert.equal(contractRaw, readFileSync(authoritativePath, 'utf8'));
});

test('production layout tokens and geometry constants match the single-source design contract', () => {
  const expected = contract.constants;
  assert.equal(TOK_SCREEN_INSET, expected.TOK_SCREEN_INSET);
  assert.equal(READER_CONTROL_REGULAR_DOCK_HEIGHT, expected.READER_CONTROL_REGULAR_DOCK_HEIGHT);
  for (const expanded of [false, true]) {
    const layout = resolveReaderControlLayout(expanded ? 820 : 390, 844, expanded, new ReaderWindowMetricsSnapshot());
    assert.equal(layout.isExpanded(), expanded);
    const unused = (): never => assert.fail('base dock sizing must only read layout');
    const geometry = new ReaderControlPanelLayoutGeometry({
      layout: () => layout,
      visualVisibilityProgress: unused, visualExpansionProgress: unused, visualDirectSheet: unused,
      controlPresented: unused, directSheetEnabled: unused, reduceMotion: unused, dockAlignment: unused,
      directSheetTranslateY: unused, dockTranslateY: unused, editingOffset: unused, contentLocation: unused,
      baseContentLocation: unused, rootScreenX: unused, rootScreenY: unused, nativeMotionActive: unused,
      launchActive: unused, launchFrame: unused,
    });
    assert.equal(geometry.basePanelHeight(), expected.READER_CONTROL_REGULAR_DOCK_HEIGHT);
  }
  assert.equal(READER_CONTROL_BRIGHTNESS_RAIL_WIDTH, expected.READER_CONTROL_BRIGHTNESS_RAIL_WIDTH);
  assert.equal(READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT, expected.READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT);
  for (const [key, value] of Object.entries(expected.sourceSwitchVisual)) {
    assert.equal(SOURCE_SWITCH_VISUAL[key as keyof typeof SOURCE_SWITCH_VISUAL], value, `SOURCE_SWITCH_VISUAL.${key}`);
  }
});

test('compact directory sheet constants match the single-source design contract', () => {
  const expected = contract.constants.directorySheet;
  assert.equal(DIRECTORY_SHEET_FIELD_HEIGHT, expected.searchFieldHeight);
  assert.equal(DIRECTORY_SHEET_TOOL_SIZE, expected.toolButtonSize);
  assert.equal(DIRECTORY_SHEET_TOOL_GAP, expected.toolButtonGap);
  assert.equal(DIRECTORY_SHEET_TOOLBAR_CHROME_Y, expected.toolbarChromeY);
  const toolbar = readerDirectorySheetToolbarBudget(336, true, expected.searchFieldHeight, 69);
  assert.equal(toolbar.stacked, false);
  assert.equal(toolbar.height, expected.searchFieldHeight + expected.toolbarChromeY);
  assert.equal(resolveReaderDirectoryNavigationRowMetrics(expected.rowHeight, false, true).rowHeight, expected.rowHeight);
});

test('source management keeps shared insets at the narrow phone design width', () => {
  const width = contract.narrowViewportWidthVp;
  const frame = readerStandardPageContentFrame('sourceManagement', new ReaderWindowMetricsSnapshot(), width);
  assert.equal(frame.left, contract.constants.TOK_SCREEN_INSET);
  assert.equal(frame.right, contract.constants.TOK_SCREEN_INSET);
});

test('Paper & Pine 2.0 day and night surface tokens match contract and preserve elevation separation', () => {
  for (const scheme of ['day', 'night'] as const) {
    const tokens = contract.theme[scheme];
    for (const [role, expectedHex] of Object.entries(tokens)) {
      assert.equal(readerAppColor(role as ReaderAppColorRole, scheme), expectedHex, `${scheme}.${role}`);
    }
    for (const [roleA, roleB] of contract.theme.distinctSurfacePairs) {
      assert.notEqual(
        readerAppColor(roleA as ReaderAppColorRole, scheme),
        readerAppColor(roleB as ReaderAppColorRole, scheme),
        `${scheme} surface elevation collapsed: ${roleA} === ${roleB}`,
      );
    }
  }
});

test('bookshelf.topBarInset allows both native edge-to-edge (0vp) and classic floating (14vp) symmetric insets', () => {
  const makeTree = (insetVp: number) => {
    const x1 = Math.round(insetVp * 3.5);
    const x2 = Math.round((365.7 - insetVp) * 3.5);
    return {
      attributes: { bounds: '[0,0][1280,2832]' },
      children: [
        {
          attributes: { type: 'Column', bounds: '[0,0][1280,2832]' },
          children: [
            {
              attributes: { type: 'Row', bounds: `[${x1},136][${x2},338]` },
              children: [
                { attributes: { type: 'Row', id: 'reader-bookshelf-search-bar', bounds: `[${x1},140][${x2},300]` }, children: [] },
              ],
            },
            { attributes: { type: 'List', id: 'reader.bookshelf.viewport:0', bounds: '[56,338][1224,2832]' }, children: [] },
          ],
        },
      ],
    };
  };

  for (const inset of [0, 14]) {
    const report = auditDumpLayout(makeTree(inset), { screen: 'bookshelf', density: 3.5 });
    const topBarCheck = report.checks.find((c: { id: string }) => c.id === 'bookshelf.topBarInset');
    assert.ok(topBarCheck?.passed, `Expected inset ${inset}vp to pass bookshelf.topBarInset: ${JSON.stringify(topBarCheck)}`);
  }

  const badReport = auditDumpLayout(makeTree(7), { screen: 'bookshelf', density: 3.5 });
  const badCheck = badReport.checks.find((c: { id: string }) => c.id === 'bookshelf.topBarInset');
  assert.equal(badCheck?.passed, false, 'Expected asymmetric/midway inset 7vp to fail bookshelf.topBarInset');
});
