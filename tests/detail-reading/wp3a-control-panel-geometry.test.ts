import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateLayoutAndNativeInvariants } from '../../entry/src/main/ets/app/diagnostics/LayoutInvariantNativeAudit.ts';
import {
  READER_CONTROL_BRIGHTNESS_RAIL_WIDTH,
  READER_CONTROL_HOME_QUICK_ACTION_HEIGHT,
  READER_CONTROL_HOME_SECTION_GAP,
  READER_CONTROL_REGULAR_DOCK_HEIGHT,
  ReaderControlMotionFrameCache,
  readerControlSettingsPageTurnStacked,
  readerControlSettingsTimeoutStacked,
} from '../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts';
import { auditDumpLayout } from '../../scripts/lib/layout-size-budget-audit.mjs';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

function stripEtsDecorators(source: string): string {
  return source.replace(
    /@(?:Observed|Track|State|Prop|Link|Provide|Consume|Watch|StorageLink|StorageProp|Local|Param|Once|Event|Builder|Component)\b(?:\([^)\n]*\))?[ \t]*(?:\r?\n)?/g,
    '',
  );
}

function logicPrefix(source: string, marker: string): string {
  const index = source.indexOf(marker);
  assert.ok(index >= 0, `Missing marker: ${marker}`);
  return source.slice(0, index);
}

registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.curves':
      'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }), initCurve: () => ({ interpolate: (p) => p }), springMotion: () => ({}), responsiveSpringMotion: () => ({}) };',
  },
  suffixes: {
    '/ReaderPressMotion': `
      export function readerPressAnimation() { return undefined; }
      export function readerPressOpacity() { return 1; }
      export function readerPressPointer(_e, current) { return current; }
      export function readerPressScale() { return 1; }
    `,
    '/ReaderAccessibilityActions': 'export class ReaderAccessibilityActions { constructor() {} }',
    '/ReaderTouchHaptic': 'export function triggerReaderHaptic() {}',
    '/ReaderSurfaceSpecs': `
      export function readerFrostedInnerSurfaceColor() { return ''; }
      export function readerSurfaceLayerSpec() { return { fill: '', outline: '' }; }
    `,
    '/ReaderLayoutInvariantSignals': 'export const READER_LAYOUT_DEBUG_BUILD = false; export const READER_LAYOUT_INPUT_SUBTREE_BLOCKED = "readerLayoutInputSubtreeBlocked";',
    '/ReaderPanelFrame': 'export class ReaderPanelFrame { constructor() {} }',
    '/ReaderAppColors': 'export function readerAppColor() { return "#000000"; }',
    '/ReaderActionIconResources': 'export function readerUiSymbol(name) { return name; }',
    '/ReaderSymbolIcon': 'export function ReaderSymbolIcon() {}',
    '/ReaderPostLayoutFrame': 'export class ReaderPostLayoutFrame {}',
    '/ReaderTokens': 'export const TOK_BORDER_W = 1;',
    '/ReaderTypography': `
      export const TYPE_READER_CONTROL_CHAPTER_TITLE = { fontSizeFp: 13, lineHeightFp: 16.25 };
      export const TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL = { fontSizeFp: 12, lineHeightFp: 16 };
    `,
    '/ReaderControlState': `
      export function readerControlCanSeekProgress() { return true; }
      export function readerControlCanStepChapter() { return true; }
    `,
  },
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:' || !parsed.pathname.endsWith('/ReaderControlQuickHome.ets') &&
      !parsed.pathname.endsWith('/ReaderControlQuickModuleFrame.ets')) return undefined;
    const raw = readFileSync(fileURLToPath(parsed), 'utf8');
    const marker = parsed.pathname.endsWith('/ReaderControlQuickModuleFrame.ets')
      ? '\n/**\n * Shared outer frame'
      : '\ninterface ReaderQuickHomeProps';
    const logic = logicPrefix(raw, marker);
    return {
      format: 'module',
      source: stripTypeScriptTypes(stripEtsDecorators(logic), { mode: 'strip', sourceUrl: parsed.href }),
      shortCircuit: true,
    };
  },
});

const { ReaderControlQuickHomeOwner, ReaderControlQuickHomePaint } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderControlQuickHome.ets'
);
const { readerIslandRowSpacing, READER_ISLAND_ROW_DIVIDER_HEIGHT } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderControlQuickModuleFrame.ets'
);

function quickHomeOwnerFor(slotHeight: number, fontScale: number, topBarVisible: boolean = true) {
  const paint = new ReaderControlQuickHomePaint();
  return new ReaderControlQuickHomeOwner({
    geometry: {
      fontScale: () => fontScale,
      reducedMotion: () => false,
      frosted: () => false,
      scheme: () => 'day',
      topBarVisible: () => topBarVisible,
      contentWidth: () => 316,
      brightnessFrame: () => ({ height: slotHeight, opacity: 1 }),
    },
    reading: {
      brightness: () => ({ percent: 50, automatic: false }),
      document: () => ({ progressPercent: 40, chapterIndex: 2, readableChapterPosition: 2, totalChapters: 12 }),
      directoryEntries: () => [],
    },
    input: {
      mounted: () => true,
      location: () => ({ level: 'home' }),
      temporaryLayer: () => '',
      menuVisible: () => false,
      lifecycle: () => 'active',
      openRevision: () => 1,
      runtimeTicket: () => 1,
      canUseContent: () => true,
    },
    effects: {
      uiContext: () => ({ animateTo: (_p: unknown, cb: () => void) => cb() }),
      captureAction: () => () => true,
      intent: () => ({}),
      navigateDirectory: () => {},
      navigateSearch: () => {},
      placementChanged: () => {},
    },
    paint: () => paint,
    metrics: () => ({ actionHeight: READER_CONTROL_HOME_QUICK_ACTION_HEIGHT, actionLabelHeight: 13 }),
  });
}

function rect(x: number, y: number, width: number, height: number) {
  return { x, y, width, height };
}

function dumpNode(
  type: string,
  id: string,
  bounds: [number, number, number, number],
  children: unknown[] = [],
  extra: Record<string, unknown> = {},
) {
  const [x1, y1, x2, y2] = bounds.map(v => Math.round(v * 3.5));
  return {
    attributes: {
      type,
      id,
      text: '',
      bounds: `[${x1},${y1}][${x2},${y2}]`,
      ...extra,
    },
    children,
  };
}

function buildQuickHomeDumpTree(cardHeight: number, titleHeight: number, bookmarkHeight: number, progressHeight: number, brightnessHeight: number) {
  const dockBounds: [number, number, number, number] = [12, 460, 354, 790];
  const contentBounds: [number, number, number, number] = [25, 483, 280, 677];
  const cardTop = 569;
  const cardBottom = cardTop + cardHeight;
  const titleBottom = cardTop + titleHeight;
  const bookmarkBottom = titleBottom + bookmarkHeight;
  const progressBottom = bookmarkBottom + progressHeight;
  const cardPx = [25, cardTop, 280, cardBottom].map(v => Math.round(v * 3.5));
  const cardClippedBottom = Math.min(cardBottom, 677);
  return dumpNode('Stack', 'root', [0, 0, 390, 844], [
    dumpNode('Stack', 'reader-control-motion-dock', dockBounds, [
      dumpNode('Stack', 'reader-control-motion-shell', dockBounds, [
        dumpNode('Stack', '', dockBounds, [], { clip: 'true' }),
      ], { clip: 'false', hitTestBehavior: 'HitTestMode.None' }),
      dumpNode('Stack', 'reader-control-motion-content-clip', contentBounds, [
        dumpNode('Stack', 'reader-control-content-host', contentBounds, [
          dumpNode('Scroll', 'reader-control-module-home', contentBounds, [
            dumpNode('Row', 'reader-control-quick-actions', [25, 483, 280, 559]),
            dumpNode('Column', 'reader-control-chapter-progress-card', [25, cardTop, 280, cardClippedBottom], [
              dumpNode('Row', 'reader-control-chapter-title-lane', [25, cardTop, 280, titleBottom]),
              dumpNode('Row', 'reader-control-chapter-bookmark-lane', [25, titleBottom, 280, bookmarkBottom]),
              dumpNode('Row', 'reader-control-chapter-progress-lane', [25, bookmarkBottom, 280, progressBottom]),
            ], {
              origBounds: `[${cardPx[0]},${cardPx[1]}][${cardPx[2]},${cardPx[3]}]`,
            }),
          ]),
        ]),
      ], { clip: 'true' }),
      dumpNode('Row', 'reader-control-island-grabber', [165, 471, 201, 475]),
      dumpNode('Stack', 'reader-control-brightness-rail', [290, 483, 290 + READER_CONTROL_BRIGHTNESS_RAIL_WIDTH, 483 + brightnessHeight]),
      dumpNode('Row', '', [25, 687, 341, 765], [
        dumpNode('Button', 'reader-control-entry-autoPage', [25, 694, 104, 758], [
          dumpNode('Stack', '', [44, 697.5, 86, 739.5]),
        ]),
        dumpNode('Button', 'reader-control-entry-tts', [104, 694, 183, 758], [
          dumpNode('Stack', '', [123, 697.5, 165, 739.5]),
        ]),
        dumpNode('Button', 'reader-control-entry-appearance', [183, 694, 262, 758], [
          dumpNode('Stack', '', [202, 697.5, 244, 739.5]),
        ]),
        dumpNode('Button', 'reader-control-entry-settings', [262, 694, 341, 758], [
          dumpNode('Stack', '', [281, 697.5, 323, 739.5]),
        ]),
      ]),
    ]),
  ]);
}

test('WP-3A QuickHome production natural heights (1.0x/1.3x/1.6x/2.0x) cross-verify with independent R12 & Host audit', () => {
  const frame = new ReaderControlMotionFrameCache().sample(
    1, 0, 390, READER_CONTROL_REGULAR_DOCK_HEIGHT, 0, READER_CONTROL_REGULAR_DOCK_HEIGHT, undefined, 'home', false,
  );
  const slotHeight = frame.brightness.height;
  assert.equal(slotHeight, 194);

  // 1.0x natural baseline: 76 + 10 + 108 = 194vp, exact fit in the 194vp slot.
  const owner1x = quickHomeOwnerFor(slotHeight, 1.0);
  assert.equal(owner1x.homeChapterCardHeight(), 108);
  assert.equal(owner1x.homeContentMinimumHeight(), 194);
  assert.equal(owner1x.brightnessContentHeight(), 194);
  assert.ok(owner1x.brightnessTrackHeight() >= 44);

  const expectedByScale: Array<[number, number, number, number, number, number]> = [
    [1.0, 108, 36, 34, 36, 194],
    [1.3, 124, 44, 34, 44, 194],
    [1.6, 126, 44, 36, 44, 194],
    [2.0, 132, 44, 42, 44, 194],
  ];

  for (const [scale, cardH, titleH, bookmarkH, progressH, brightH] of expectedByScale) {
    const owner = quickHomeOwnerFor(slotHeight, scale);
    assert.equal(owner.chapterTitleLaneHeight(), titleH, `title@${scale}`);
    assert.equal(owner.bookmarkLaneHeight(), bookmarkH, `bookmark@${scale}`);
    assert.equal(owner.progressLaneHeight(), progressH, `progress@${scale}`);
    assert.equal(owner.homeChapterCardHeight(), cardH, `card@${scale}`);
    assert.equal(owner.brightnessContentHeight(), brightH, `brightness@${scale}`);

    const nativeResult = evaluateLayoutAndNativeInvariants({
      safeTopVp: 30,
      fontScale: scale,
      nodes: [],
      scanComplete: true,
      requiresHeader: false,
      requiresControl: false,
      requiresFirstContent: false,
      modalOpen: false,
      recoveryPending: false,
      checkRecovery: false,
      native: {
        viewport: rect(0, 0, 390, 844),
        safeViewport: rect(0, 30, 390, 814),
        nodes: [],
        complete: true,
        dockBounds: [],
        expectDock: false,
        surfaces: [],
        features: [],
        density: [
          { specId: 'reader-control-chapter-card', id: 'reader-control-chapter-progress-card', bounds: rect(25, 580, 255, cardH) },
          { specId: 'reader-control-bookmark-lane', id: 'reader-control-chapter-bookmark-lane', bounds: rect(25, 580 + titleH, 255, bookmarkH) },
        ],
      },
    });
    assert.deepEqual(nativeResult.violations, [], `R12 @ ${scale}x`);

    const hostResult = auditDumpLayout(buildQuickHomeDumpTree(cardH, titleH, bookmarkH, progressH, brightH), {
      density: 3.5,
      fontScale: scale,
    });
    assert.equal(hostResult.status, 'PASS', `Host audit @ ${scale}x: ${JSON.stringify(hostResult.violations)}`);
  }

  // Falsifiable 1.0x regression: Wave 7's 128vp stretch still FAILS both independent gates.
  const stretchedNative = evaluateLayoutAndNativeInvariants({
    safeTopVp: 30,
    fontScale: 1.0,
    nodes: [],
    scanComplete: true,
    requiresHeader: false,
    requiresControl: false,
    requiresFirstContent: false,
    modalOpen: false,
    recoveryPending: false,
    checkRecovery: false,
    native: {
      viewport: rect(0, 0, 390, 844),
      safeViewport: rect(0, 30, 390, 814),
      nodes: [],
      complete: true,
      dockBounds: [],
      expectDock: false,
      surfaces: [],
      features: [],
      density: [
        { specId: 'reader-control-chapter-card', id: 'reader-control-chapter-progress-card', bounds: rect(25, 580, 255, 128) },
        { specId: 'reader-control-bookmark-lane', id: 'reader-control-chapter-bookmark-lane', bounds: rect(25, 616, 255, 34) },
      ],
    },
  });
  assert.deepEqual(stretchedNative.violations.map(v => v.rule), ['R12']);
  const stretchedHost = auditDumpLayout(buildQuickHomeDumpTree(128, 36, 34, 36, 214), { density: 3.5, fontScale: 1.0 });
  assert.equal(stretchedHost.status, 'FAIL');
  assert.ok(stretchedHost.violations.some(v => v.ruleId === 'readerControl.chapterProgressCard'));

  // Negative fixture: visible height clipped to 60vp WITHOUT enclosing Scroll viewport explaining the clip MUST FAIL.
  const crushedUnexplained = buildQuickHomeDumpTree(108, 36, 34, 36, 194);
  const crushedScroll = crushedUnexplained.children[0].children[1].children[0].children[0];
  const crushedCard = crushedScroll.children[1];
  crushedCard.attributes.bounds = `[${Math.round(25 * 3.5)},${Math.round(569 * 3.5)}][${Math.round(280 * 3.5)},${Math.round(629 * 3.5)}]`;
  const crushedResult = auditDumpLayout(crushedUnexplained, { density: 3.5, fontScale: 1.0 });
  assert.equal(crushedResult.status, 'FAIL');
  assert.ok(crushedResult.violations.some(v => v.ruleId === 'readerControl.chapterProgressCard'));
});

test('fixed playback and 50vp actions split surplus around dividers and can scroll at their natural size', () => {
  assert.equal(READER_ISLAND_ROW_DIVIDER_HEIGHT, 0.5);
  const space = readerIslandRowSpacing(192, 76, 50, false);
  assert.equal(space, 3.25);
  assert.equal(1 + 76 + space * 2 + 0.5 + 25, 109, 'middle slider aligned to the rendered reference');
  assert.equal(1 + 76 + space * 4 + 1 + 50 + 25, 166, 'lower row stays within the single shared border');
  assert.equal(readerIslandRowSpacing(194, 76, 50, false), 3.75);
  assert.equal(readerIslandRowSpacing(193, 76, 50, false), 3.5);
  assert.equal(readerIslandRowSpacing(116, 76, 50, false), 0);
  assert.equal(readerIslandRowSpacing(194, 76, 50, true), 0);
  assert.equal(readerIslandRowSpacing(0, 76, 50, false), 0);
  assert.equal(readerIslandRowSpacing(Number.NaN, 76, 50, false), 0);
});

test('WP-3A Settings responsive stacking follows panel availableWidth rather than global window width', () => {
  // 820vp tablet window with narrow 322vp quick panel dock MUST stack 5 page-turn choices (2 rows) & timeouts.
  assert.equal(readerControlSettingsPageTurnStacked(322, 1.0), true);
  assert.equal(readerControlSettingsTimeoutStacked(322, 1.0), true);

  // 360vp narrow phone quick panel content (334vp) stacks page-turn choices; 390vp phone (364vp) fits 1 row at 1.0x.
  assert.equal(readerControlSettingsPageTurnStacked(334, 1.0), true);
  assert.equal(readerControlSettingsPageTurnStacked(364, 1.0), false);
  assert.equal(readerControlSettingsPageTurnStacked(364, 1.3), true);

  // Tablet More Sheet (~688vp net width) fits single-row PageTurn & Timeouts at 1.0x; stacks Timeouts at 1.15x.
  assert.equal(readerControlSettingsPageTurnStacked(688, 1.0), false);
  assert.equal(readerControlSettingsTimeoutStacked(688, 1.0), false);
  assert.equal(readerControlSettingsTimeoutStacked(688, 1.15), true);
  assert.equal(readerControlSettingsPageTurnStacked(688, 1.15), false);
  assert.equal(readerControlSettingsPageTurnStacked(688, 1.3), true);
});
