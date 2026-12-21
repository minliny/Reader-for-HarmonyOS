import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { layoutReceiptProblem } from '../../scripts/lib/vm-journey-evidence.mjs';
import type { LayoutInvariantNode, LayoutInvariantRect } from '../../entry/src/main/ets/ui/layout/LayoutInvariantEvaluator.ts';
import { evaluateLayoutAndNativeInvariants, measureMountedTextEvidence, measuredTextReflowClips, READER_LAYOUT_IMPORT_LABEL_TEXT_ID,
  type LayoutInvariantDensityAudit, type LayoutInvariantNativeNode, type LayoutInvariantNativeSample,
  type LayoutInvariantSurfaceAudit }
  from '../../entry/src/main/ets/app/diagnostics/LayoutInvariantNativeAudit.ts';
import { inspectReaderNativeMaterialPaint } from '../../entry/src/main/ets/ui/layout/ReaderNativeMaterialPaint.ts';
import { createDefaultReaderWindowMetrics } from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';
import { resolveSourceCatalogRowHeight } from '../../entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts';
import { ReaderNativeTextSliceAudit, readerNativeTextSliceAudit } from '../../entry/src/main/ets/ui/layout/ReaderNativeTextSliceAudit.ts';
import { STRICT_PERFORMANCE_KIT_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const rect = (x: number, y: number, width: number, height: number): LayoutInvariantRect => ({ x, y, width, height });
const viewport = rect(0, 0, 320, 600);
const safeViewport = rect(8, 30, 300, 542);

function leaf(type: string, id: string, bounds: LayoutInvariantRect, overrides: Partial<LayoutInvariantNativeNode> = {}): LayoutInvariantNativeNode {
  return { key: id, id, type, bounds, parentKey: 'container', parentType: 'Column', parentBounds: safeViewport,
    scrollClip: false, opacity: 1, interactive: type === 'Button', enabled: true, hitTest: 'default', ...overrides };
}

function panel(overrides: Partial<LayoutInvariantSurfaceAudit> = {}): LayoutInvariantSurfaceAudit {
  return { id: 'popup', bounds: rect(35, 140, 180, 150), anchor: rect(40, 90, 120, 44),
    placement: 'anchor', close: 'visible', contentBounds: rect(45, 185, 160, 70), contentViewport: rect(45, 180, 160, 100),
    naturalHeight: 120, ...overrides };
}

function gate(overrides: Partial<LayoutInvariantNativeSample> = {}, fontScale: number = 1, modalOpen: boolean = true,
  invariantNodes: LayoutInvariantNode[] = []) {
  const native = { viewport, safeViewport, nodes: [leaf('Text', 'title', rect(50, 50, 120, 22)),
    leaf('Image', 'cover-icon', rect(60, 80, 16, 16)), leaf('Button', 'done', rect(60, 200, 44, 44))],
    complete: true, dockBounds: [rect(0, 518, 320, 54)], expectDock: true, surfaces: [panel()],
    density: [{ id: 'search-lane', specId: 'library-search-lane', bounds: rect(0, 80, 320, 48), contentBounds: rect(20, 84, 280, 40) }],
    features: [{ id: 'transport', state: 'pass' as const, detail: 'toggle and peers visible' }], ...overrides };
  return evaluateLayoutAndNativeInvariants({ safeTopVp: 30, fontScale, nodes: invariantNodes, scanComplete: native.complete,
    requiresHeader: false, requiresControl: false, requiresFirstContent: false, modalOpen, recoveryPending: false,
    checkRecovery: false, native });
}

test('independent evidence observes R8–R14 in order', () => {
  const result = gate();
  assert.deepEqual(result.observedRules, ['R8', 'R9', 'R10', 'R11', 'R12', 'R13', 'R14']);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.nativeAudit, { textCount: 1, imageCount: 1, interactiveCount: 1, complete: true });
});

test('R8 detects a bottom action that enters the gesture band', () => {
  assert.deepEqual(gate({ dockBounds: [rect(0, 530, 320, 54)] }).violations.map(issue => issue.rule), ['R8']);
  assert.deepEqual(gate({ dockBounds: [], expectDock: true }).missing, ['R8:footer-bounds']);
});

test('R8 measures the current detail dock even while a source drawer owns input', () => {
  const detail = { route: 'detail', dockBounds: [], expectDock: true };
  assert.ok(gate(detail, 1, false).missing.includes('R8:footer-bounds'));
  const drawer: LayoutInvariantNode = {
    tag: { role: 'modal-overlay', id: 'source-switch:121', active: true }, opacity: 1, bounds: viewport,
  };
  const unrelated = { ...drawer, tag: { ...drawer.tag, id: 'detail-overflow:122' } };
  assert.ok(gate(detail, 1, true, [unrelated]).missing.includes('R8:footer-bounds'));
  assert.ok(gate(detail, 1, true, [drawer]).missing.includes('R8:footer-bounds'));
  const measured = gate({ ...detail, dockBounds: [rect(0, 518, 320, 54)] }, 1, true, [drawer]);
  assert.ok(measured.observedRules.includes('R8'));
  assert.deepEqual(measured.missing, []);
  assert.ok(gate({ ...detail, route: 'bookshelfMultiSelect' }, 1, true, [drawer]).missing.includes('R8:footer-bounds'));
  assert.ok(gate({ ...detail, dockBounds: [rect(0, 530, 320, 54)] }, 1, true, [drawer])
    .violations.some(issue => issue.rule === 'R8'));
});

test('R12 admits one additional subtitle line only with measured large-type reflow', () => {
  const row = (height: number, scale: number, subtitleLines: number) => gate({
    density: [{ id: 'reader-settings-general', specId: 'settings-two-line-row',
      bounds: rect(16, 100, 288, height), contentBounds: rect(16, 100, 288, height),
      titleText: rect(56, 106, 210, 21 * scale), subtitleText: rect(56, 108 + 21 * scale, 210, 18 * scale * subtitleLines) }],
  }, scale).violations.filter(issue => issue.rule === 'R12');
  assert.equal(row(62, 1, 1).length, 0);
  assert.equal(row(63, 1, 1).length, 1);
  assert.equal(row(128, 2, 2).length, 0);
  assert.equal(row(128, 2, 1).length, 1);
  assert.equal(row(135, 2, 2).length, 1);
  assert.equal(row(165, 2, 3).length, 1);
});

test('R12 measures a group-member count separately from the full source filter', () => {
  const audit = (specId: string, height: number, scale: number = 1, inset: number = 16) => {
    const frame = rect(inset, 100, 320 - inset * 2, height);
    return gate({ density: [{ id: 'reader-source-filter-block', specId, bounds: frame, contentBounds: frame,
      insetLeft: inset, insetRight: inset, viewportWidth: 320 }] }, scale);
  };
  const summary = 'source-group-member-summary';
  const simpleGroup = audit(summary, 18);
  assert.ok(simpleGroup.observedRules.includes('R12'));
  assert.deepEqual(simpleGroup.violations, []);
  assert.deepEqual(simpleGroup.missing, []);
  for (const [height, scale] of [[34, 1], [34, 2], [54, 2]]) {
    assert.deepEqual(audit(summary, height, scale).violations, []);
  }
  assert.equal(audit(summary, 88).violations[0]?.rule, 'R12');
  assert.equal(audit(summary, 18, 1, 20).violations[0]?.rule, 'R12');
  assert.equal(audit('source-filter-block', 18).violations[0]?.rule, 'R12');
  assert.deepEqual(audit('source-filter-block', 88).violations, []);
});

test('R13 detects a transparent default container intercepting a lower Stack branch', () => {
  const area = rect(210, 240, 84, 120);
  const target = leaf('Button', 'next-chapter', rect(230, 260, 44, 44), { parentKey: 'dock', parentType: 'Stack' });
  const carrier = leaf('Stack', 'rail-slot', area,
    { parentKey: 'dock', parentType: 'Stack', opacity: 0, hitTest: 'none' });
  const cover = leaf('Column', 'rail-inner', area,
    { parentKey: carrier.key, parentType: 'Stack', opacity: 0, inputAdmissionSuppressed: true });
  const issues = (nodes: LayoutInvariantNativeNode[]) => gate({ nodes }).violations.filter(issue => issue.rule === 'R13');
  assert.deepEqual(issues([target, carrier, cover]).map(issue => issue.nodeId), ['next-chapter']);
  assert.deepEqual(issues([carrier, target, cover]), []);
  assert.deepEqual(issues([target, { ...carrier, hitTest: 'transparent' }, cover]), []);
  assert.deepEqual(issues([target, carrier, { ...cover, enabled: false }]), []);
  assert.deepEqual(issues([target, carrier, { ...cover, hitTest: 'none' }]), []);
  assert.deepEqual(issues([target, carrier, { ...cover, bounds: rect(100, 240, 100, 120) }]), []);
  assert.deepEqual(issues([target, { ...carrier, enabled: false }, { ...cover, inputSubtreeDisabled: true }]), []);
  const clippedTarget = { ...target, scrollClip: true, clip: rect(210, 220, 84, 45) };
  const outsideClip = { ...cover, bounds: rect(220, 270, 60, 36) };
  assert.deepEqual(issues([clippedTarget, carrier, outsideClip]), []);
});

test('R9 fails clipped short rows and missing close, but admits a reachable long scrolling list', () => {
  const clipped = panel({ contentBounds: rect(45, 185, 160, 115), close: 'absent' });
  assert.deepEqual(gate({ surfaces: [clipped] }).violations.map(issue => [issue.rule, issue.detail]), [
    ['R9', 'no reachable close action'], ['R9', 'short list clipped despite room for its natural layout'],
  ]);
  assert.deepEqual(gate({ surfaces: [panel({ contentBounds: rect(45, 185, 160, 700), naturalHeight: 760,
    close: 'scroll-reachable' })] }).violations, []);
});

test('R10 detects detached, overlapping and falsely centered popovers', () => {
  assert.deepEqual(gate({ surfaces: [panel({ bounds: rect(35, 220, 180, 150) })] }).violations.map(issue => issue.rule), ['R10']);
  assert.deepEqual(gate({ surfaces: [panel({ bounds: rect(40, 90, 180, 150) })] }).violations.map(issue => issue.rule), ['R10']);
  assert.deepEqual(gate({ surfaces: [panel({ placement: 'center' })] }).violations.map(issue => issue.rule), ['R10']);
});

test('R10 uses the measured arrow bubble while R9 still checks the menu scroll viewport', () => {
  const anchor = rect(250, 54, 44, 44);
  const bubble = rect(100, 106, 200, 174);
  const scrollViewport = rect(112, 118.25, 176, 150);
  const moreMenu = panel({ id: 'reader-control-more-menu', anchor, bounds: bubble, close: 'native-dismiss',
    contentBounds: scrollViewport, contentViewport: scrollViewport, naturalHeight: bubble.height,
    expectsContentMeasurement: true, scrollable: true });

  assert.deepEqual(gate({ surfaces: [moreMenu] }).violations, []);
  assert.deepEqual(gate({ surfaces: [{ ...moreMenu, bounds: scrollViewport }] }).violations.map(issue => issue.rule), ['R10']);
  assert.deepEqual(gate({ surfaces: [{ ...moreMenu, contentBounds: rect(112, 118.25, 176, 156) }] })
    .violations.map(issue => issue.rule), ['R9']);
  assert.ok(gate({ surfaces: [{ ...moreMenu, bounds: undefined }], requiredRules: ['R10'] })
    .missing.includes('R10:no-applicable-evidence'));
});

test('source group panel measures its positioned surface against the saved trigger, and audits its chevron envelope', () => {
  const group = panel({ id: 'reader-source-group-panel', placement: 'anchor-overlap',
    bounds: rect(162, 115, 140, 172), anchor: rect(195, 115, 90, 40), close: 'visible' });
  const chevron = leaf('Image', 'reader-source-group-collapse-chevron', rect(275, 127, 15, 15),
    { parentBounds: rect(275, 127, 15, 15), parentType: 'Stack', clip: group.bounds });
  const measured = gate({ surfaces: [group], nodes: [chevron], requiredRules: ['R9', 'R10', 'R13'] });
  assert.deepEqual(measured.violations, []);
  assert.deepEqual(measured.missing, []);
  assert.ok(gate({ surfaces: [{ ...group, anchor: undefined }] }).missing.includes('R10:anchor:reader-source-group-panel'));
  const outside = gate({ surfaces: [group], nodes: [{ ...chevron, bounds: rect(291, 127, 15, 15),
    parentBounds: rect(291, 127, 15, 15) }] });
  assert.deepEqual(outside.violations.map(issue => issue.rule), ['R13']);
});

test('paged native text projects admitted glyphs instead of the retained full paragraph and preserves R13 clipping', () => {
  const audit = new ReaderNativeTextSliceAudit();
  const textFrame = rect(30, -500, 240, 900);
  const owner = rect(30, 100, 240, 200);
  audit.publish(2, 3, rect(1, 601, 241, 195), 4);
  assert.equal(audit.project(2, '4', textFrame, owner), undefined);
  const slice = audit.project(2, '3', textFrame, owner);
  assert.deepEqual(slice, { bounds: rect(31, 101, 241, 195), parentBounds: rect(30, 100, 244, 200) });
  assert.ok(slice);
  const leafInSlice = leaf('Text', 'paged-paragraph', slice.bounds,
    { parentBounds: slice.parentBounds, clip: rect(30, 100, 244, 200) });
  assert.deepEqual(gate({ nodes: [leafInSlice] }).violations, []);
  const clipped = gate({ nodes: [{ ...leafInSlice, clip: rect(30, 100, 244, 180) },
    leaf('Text', 'chapter-title', rect(30, 60, 100, 16), { textClipped: true })] });
  assert.deepEqual(clipped.violations.map(issue => [issue.rule, issue.nodeId]), [
    ['R13', 'paged-paragraph'], ['R13', 'chapter-title'],
  ]);
  audit.retire(2);
  assert.equal(audit.project(2, '3', textFrame, owner), undefined);
});

test('native glyph evidence retries an unavailable layout and caches only a measured owner', () => {
  const audit = new ReaderNativeTextSliceAudit();
  const frame = rect(30, 100, 240, 200);
  let queries = 0;
  audit.publish(2, 3, () => {
    queries++;
    if (queries === 1) throw Error('layout manager temporarily unavailable');
    if (queries === 2) return undefined;
    return rect(1, 2, 238, 190);
  }, 0);
  assert.equal(audit.project(2, '4', frame, frame), undefined);
  assert.equal(queries, 0);
  assert.equal(audit.project(2, '3', frame, frame), undefined);
  assert.equal(audit.project(2, '3', frame, frame), undefined);
  assert.deepEqual(audit.project(2, '3', frame, frame), { bounds: rect(31, 102, 238, 190), parentBounds: frame });
  assert.ok(audit.project(2, '3', frame, frame));
  assert.equal(queries, 3);
  audit.retire(2);
  assert.equal(audit.project(2, '3', frame, frame), undefined);
});

test('the mounted source check sheet yields measured R9 and R10 for its actual close and placement', async () => {
  const hooks = registerStrictHarmonyHooks({
    loadEts: true,
    specifiers: { '@kit.ArkGraphics2D': 'export const text = {};' },
  });
  const { ReaderNativeLayoutAudit } = await import('../../entry/src/main/ets/app/diagnostics/ReaderNativeLayoutAudit.ets')
    .finally(() => hooks.deregister());
  const oldHitModes = globalThis.HitTestMode;
  globalThis.HitTestMode = { Default: 0, Block: 1, Transparent: 2, None: 3, BLOCK_DESCENDANTS: 4 };
  try {
    const reportId = 'reader-source-v9-check-sheet';
    const screen = rect(0, 0, 320, 708);
    const safe = rect(0, 34, 320, 650);
    const fixture = (panel: LayoutInvariantRect, addsClose = true) => {
      const collector = new ReaderNativeLayoutAudit();
      const frame = nativeId => ({
        getInspectorInfo: () => ({ $ID: nativeId, $attrs: { enabled: true, hitTestBehavior: 0 } }),
        getCustomProperty: () => undefined,
      });
      const report = collector.record({}, frame(7), 7, reportId, 'Column', 1, panel, screen, screen, undefined, false);
      if (addsClose) collector.record({}, frame(8), 8, 'reader-source-v9-check-close', 'Button', 1,
        rect(256, 134, 44, 44), panel, panel, { key: report.key, type: report.type, bounds: panel, scrollClip: false,
          suppressInput: false, inputSubtreeDisabled: false, insideDock: false }, true);
      return gate({ viewport: screen, safeViewport: safe, surfaces: collector['surfaces'](safe, screen),
        requiredRules: ['R9', 'R10'] }, 1.75);
    };
    const normal = fixture(rect(0, 113, 320, 595));
    for (const rule of ['R9', 'R10']) assert.ok(normal.observedRules.includes(rule));
    assert.deepEqual(normal.violations, []);
    assert.ok(fixture(rect(0, 113, 320, 595), false).violations.some(issue => issue.rule === 'R9' && issue.nodeId === reportId));
    assert.ok(fixture(rect(16, 113, 320, 595)).violations.some(issue => issue.rule === 'R10' && issue.nodeId === reportId));
  } finally {
    if (oldHitModes === undefined) delete globalThis.HitTestMode;
    else globalThis.HitTestMode = oldHitModes;
  }
});

test('native download cover audit measures the real cover when the edit badge comes first', async () => {
  const hooks = registerStrictHarmonyHooks({
    loadEts: true,
    specifiers: { '@kit.ArkGraphics2D': 'export const text = {};' },
  });
  const { ReaderNativeLayoutAudit } = await import('../../entry/src/main/ets/app/diagnostics/ReaderNativeLayoutAudit.ets')
    .finally(() => hooks.deregister());
  const oldHitModes = globalThis.HitTestMode;
  globalThis.HitTestMode = { Default: 0, Block: 1, Transparent: 2, None: 3, BLOCK_DESCENDANTS: 4 };
  try {
    const coverId = 'reader-download:book-cover:fixture-book';
    const fixture = (height: number, id = coverId, duplicateHeight?: number) => {
      const collector = new ReaderNativeLayoutAudit();
      const nativeFrame = (nodeId: number) => ({
        getInspectorInfo: () => ({ $ID: nodeId, $attrs: { enabled: true, hitTestBehavior: 0 } }),
        getCustomProperty: () => undefined,
      });
      const rowBounds = rect(16, 225, 288, 110);
      const row = collector.record({}, nativeFrame(7), 7, 'reader-download:book-title:fixture-book', 'Row', 1,
        rowBounds, viewport, viewport, undefined, false);
      const owner = { key: row.key, type: row.type, bounds: rowBounds, scrollClip: false,
        suppressInput: false, inputSubtreeDisabled: false, insideDock: false };
      collector.record({}, nativeFrame(8), 8, '', 'Stack', 1, rect(29, 259, 20, 20), viewport, viewport, owner, true);
      collector.record({}, nativeFrame(9), 9, id, 'Stack', 1, rect(61, 237, 48, height), viewport, viewport, owner, false);
      if (duplicateHeight !== undefined) {
        collector.record({}, nativeFrame(10), 10, coverId, 'Stack', 1, rect(61, 237, 48, duplicateHeight),
          viewport, viewport, owner, false);
      }
      return gate({ density: collector['density'](viewport) });
    };
    const normal = fixture(66);
    assert.ok(normal.observedRules.includes('R12'), 'the visible book cover must be measured');
    assert.deepEqual(normal.violations, []);
    assert.deepEqual(normal.missing, []);
    const stretched = fixture(90);
    assert.deepEqual(stretched.violations.filter(issue => issue.rule === 'R12').map(issue => issue.nodeId), [coverId]);
    assert.match(stretched.violations.find(issue => issue.nodeId === coverId)?.detail ?? '', /height=90/);
    const detached = fixture(66, 'reader-download:book-cover:other-book');
    assert.ok(detached.missing.includes(`R12:density:${coverId}`));
    const duplicated = fixture(66, coverId, 90);
    assert.ok(duplicated.missing.includes(`R12:density:${coverId}`), 'two covers cannot supply a unique size witness');
    const duplicateWithoutFrameArea = fixture(66, coverId, 0);
    assert.ok(duplicateWithoutFrameArea.missing.includes(`R12:density:${coverId}`));
  } finally {
    if (oldHitModes === undefined) delete globalThis.HitTestMode;
    else globalThis.HitTestMode = oldHitModes;
  }
});

test('native source batch dock actions measure R12 when the filter and ordinary toggles are scrolled out', async () => {
  const hooks = registerStrictHarmonyHooks({
    loadEts: true,
    specifiers: { '@kit.ArkGraphics2D': 'export const text = {};' },
  });
  const { ReaderNativeLayoutAudit } = await import('../../entry/src/main/ets/app/diagnostics/ReaderNativeLayoutAudit.ets')
    .finally(() => hooks.deregister());
  const oldHitModes = globalThis.HitTestMode;
  globalThis.HitTestMode = { Default: 0, Block: 1, Transparent: 2, None: 3, BLOCK_DESCENDANTS: 4 };
  try {
    const id = 'reader-source-batch-delete';
    const viewport = rect(0, 0, 365.7, 809.1);
    const dock = rect(16, 700, 333.7, 64);
    const fixture = (scale: number, width: number, height: number, inDock = true) => {
      const collector = new ReaderNativeLayoutAudit();
      const nativeFrame = (nodeId: number) => ({
        getInspectorInfo: () => ({ $ID: nodeId, $attrs: { enabled: true, hitTestBehavior: 0 } }),
        getCustomProperty: () => undefined,
      });
      const footer = collector.record({}, nativeFrame(7), 7, 'reader-source-footer', 'Column', 1, dock,
        viewport, viewport, undefined, false);
      const owner = { key: footer.key, type: footer.type, bounds: dock, scrollClip: false,
        suppressInput: false, inputSubtreeDisabled: false, insideDock: true };
      collector.record({}, nativeFrame(8), 8, id, 'Button', 1, rect(283, 703, width, height),
        viewport, viewport, inDock ? owner : undefined, true);
      return gate({ viewport, density: collector['density'](viewport) }, scale);
    };
    for (const [scale, height] of [[1, 52], [1.75, 57], [2, 57]]) {
      const normal = fixture(scale, 60, height);
      assert.ok(normal.observedRules.includes('R12'), 'real batch dock action must be measured at this scale');
      assert.deepEqual(normal.violations, []);
      assert.ok(fixture(scale, 60, height + 4).violations.some(issue => issue.rule === 'R12' && issue.nodeId === id));
      assert.ok(fixture(scale, 40, height).violations.some(issue => issue.rule === 'R12' && issue.nodeId === id));
    }
    assert.ok(!fixture(1, 60, 52, false).observedRules.includes('R12'));
  } finally {
    if (oldHitModes === undefined) delete globalThis.HitTestMode;
    else globalThis.HitTestMode = oldHitModes;
  }
});

test('native whole paragraphs with ink beyond the Text frame audit the real owner clip', async () => {
  const hooks = registerStrictHarmonyHooks({
    loadEts: true,
    specifiers: {
      '@ohos.arkui.node': `export class NodeController {}
        export class FrameNode {
          commonAttribute = { width: () => this.commonAttribute, clip() {}, height() {},
            clipShape: shape => { this.shape = shape; } };
          getUniqueId() { return 7; }
          appendChild() {}
          removeChild() {}
          dispose() {}
        }
        export const LengthMetrics = {};
        export const typeNode = {};`,
      '@ohos.arkui.UIContext': 'export class UIContext {}',
      '@ohos.arkui.shape': `export class RectShape {
        width(value) { this.widthValue = value; return this; }
        height(value) { this.heightValue = value; return this; }
      }`,
      '@kit.ArkGraphics2D': 'export const text = { RectWidthStyle: { TIGHT: 0 }, RectHeightStyle: { TIGHT: 0 } };',
      '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
      './ReaderSharePresentation': 'export function readerQuoteSelection() {} export function readerShareSelectionMenu() {}',
      './ReaderNativeTextMeasurement': `export class ReaderNativeTextMeasurement {}
        export function readerNativeTextGeometryKey() {}
        export function readerNativeTextNodeGeometry() {}
        export function readerNativeTextNodeContent() { return 'Reader 公开验证章节。'; }
        export function readerNativeTextRightPaintOutset(node) { return node.rightPaintOutset ?? 0; }`,
      '../../../ui/foundation/ReaderLayoutInvariantSignals': 'export const READER_LAYOUT_DEBUG_BUILD = true;',
    },
  });
  const { ReaderNativeTextWindow } =
    await import('../../entry/src/main/ets/features/reading/ui/ReaderNativeParagraph.ets').finally(() => hooks.deregister());
  const line = (startIndex: number, endIndex: number, topHeight: number) =>
    ({ startIndex, endIndex, topHeight, baseline: topHeight + 160, width: 1120, height: 222 });
  const lines = [line(0, 9, 0), line(9, 14, 222)];
  let measuredHeight = 370;
  let inkQueries = 0;
  const layout = {
    getLineCount: () => lines.length,
    getLineMetrics: (index: number) => lines[index],
    getRectsForRange(range: { start: number; end: number }) {
      assert.deepEqual(range, { start: 0, end: 14 });
      inkQueries++;
      return [{ rect: { top: 52, left: 4, bottom: 160, right: 1050 } },
        { rect: { top: 270, left: 4, bottom: 385, right: 980 } }];
    },
  };
  const context = { vp2px: (value: number) => value * 4, fp2px: (value: number) => value * 7,
    px2vp: (value: number) => value / 4 };
  const nativeText = { getUniqueId: () => 8, getMeasuredSize: () => ({ width: 1122, height: measuredHeight }),
    commonAttribute: { translate() {} }, dispose() {} };
  const window = new ReaderNativeTextWindow(context, nativeText, { getLayoutManager: () => layout }, 1122);
  try {
    window.configure(0, 1, 0);
    const frame = rect(18, 149.25, 280.5, 92.5);
    const owner = rect(18, 149.25, 280.5, 111);
    const projected = readerNativeTextSliceAudit.project(8, '7', frame, owner);
    assert.deepEqual(projected, { bounds: rect(19, 162.25, 261.5, 83.25), parentBounds: owner });
    const paragraph = leaf('Text', 'complete-paragraph', projected!.bounds, {
      parentBounds: projected!.parentBounds, clip: owner,
    });
    assert.deepEqual(gate({ nodes: [paragraph] }, 1.75).violations, []);
    const shortened = rect(18, 149.25, 280.5, 92.5);
    assert.deepEqual(gate({ nodes: [{ ...paragraph, clip: shortened }] }, 1.75).violations.map(issue => issue.rule), ['R13']);
    measuredHeight = 444;
    window.configure(0, 1, 0);
    assert.equal(inkQueries, 1);
    assert.deepEqual(readerNativeTextSliceAudit.project(8, '7', owner, owner), projected);
    assert.equal(inkQueries, 2);
    assert.deepEqual(readerNativeTextSliceAudit.project(8, '7', owner, owner), projected);
    assert.equal(inkQueries, 2);
  } finally {
    window.close();
  }

  const hangingLayout = { ...layout, getRectsForRange(range: { start: number; end: number }) {
    assert.deepEqual(range, { start: 0, end: 14 });
    return [{ rect: { top: 52, left: 0, bottom: 160, right: 1050 } },
      { rect: { top: 270, left: 0, bottom: 385, right: 1218 } }];
  } };
  const hangingWindow = new ReaderNativeTextWindow(context, { ...nativeText, rightPaintOutset: 140 },
    { getLayoutManager: () => hangingLayout }, 1122);
  const frame = rect(19.5, 199.5, 280.5, 111);
  const viewport = rect(0, 0, 320, 708);
  const check = (clip: LayoutInvariantRect) => {
    const result = readerNativeTextSliceAudit.project(8, '7', frame, frame);
    assert.ok(result);
    const paragraph = leaf('Text', 'hanging-period', result.bounds, { parentBounds: result.parentBounds, clip });
    return gate({ nodes: [paragraph], viewport }, 1.75).violations.map(issue => issue.rule);
  };
  try {
    hangingWindow.configure(0, 1, 0);
    assert.deepEqual(check(viewport), ['R13']);
    assert.deepEqual(check(rect(0, 0, 301, 708)), ['R13']);
    assert.deepEqual(check(rect(0, 0, 335, 708)), []);
  } finally {
    hangingWindow.close();
  }

  const justifiedLayout = { ...hangingLayout, getRectsForRange(range: { start: number; end: number }) {
    assert.deepEqual(range, { start: 0, end: 14 });
    return [{ rect: { top: 52, left: 0, bottom: 385, right: 1170 } }];
  } };
  const justifiedWindow = new ReaderNativeTextWindow(context, { ...nativeText, rightPaintOutset: 78 },
    { getLayoutManager: () => justifiedLayout }, 1122);
  try {
    justifiedWindow.configure(0, 1, 0);
    assert.deepEqual(check(viewport), [], 'the native range fits inside the actual right paper margin');
    const actualClip = justifiedWindow.frame() as unknown as { shape: { widthValue: string; heightValue: string } };
    assert.equal(actualClip.shape.widthValue, '1200px');
    assert.equal(actualClip.shape.heightValue, '444px');
    assert.deepEqual(check(rect(0, 0, 309, 708)), ['R13']);
  } finally {
    justifiedWindow.close();
  }
});

test('2.0x source rows contain the measured two-line label and two-line domain within the row border', () => {
  const check = (height: number) => gate({ nodes: [
    leaf('Text', 'source-display-domain', rect(71, 294, 121, 60), { scrollClip: true,
      parentBounds: rect(71, 216, 130, height - 2), clip: rect(16, 86, 288, 597.5) }),
  ] }, 2).violations.map(issue => issue.rule);
  assert.deepEqual(check(136), ['R13']);
  assert.deepEqual(check(resolveSourceCatalogRowHeight(2, 1)), []);
  assert.equal(resolveSourceCatalogRowHeight(2, 1), 140);
  assert.equal(resolveSourceCatalogRowHeight(1.75, 1), 123);
  assert.equal(resolveSourceCatalogRowHeight(1, 1), 56);
});

test('complete mounted text evidence supersedes independent reflow while R13 still rejects clipped ink and missing text', () => {
  const frame = rect(59, 381, 248, 16.5);
  const parentBounds = rect(59, 360, 248, 37.5);
  const clip = rect(16, 222, 299, 320);
  const ink = rect(91, 384, 183, 11);
  const tail = rect(269, 384, 5, 11);
  const length = '支持多选 TXT、EPUB、MOBI、AZW3'.length;
  const line = { start: 0, end: length };
  const hint = leaf('Text', 'local-import-hint', frame, { parentBounds, clip, scrollClip: true, textClipped: true });
  const withLayout = (mountedText: LayoutInvariantNativeNode['mountedText']) =>
    gate({ nodes: [{ ...hint, mountedText }] });

  assert.deepEqual(gate({ nodes: [hint] }).violations.map(issue => issue.rule), ['R13']);
  const proven = measureMountedTextEvidence(length, [line], [ink], [tail]);
  const complete = withLayout(proven);
  assert.deepEqual(complete.violations, []);
  assert.deepEqual(complete.missing, []);
  assert.ok(complete.observedRules.includes('R13'));

  const outside = rect(91, 384, 220, 11);
  const clippedInk = withLayout(measureMountedTextEvidence(length, [line], [outside], [rect(305, 384, 5, 11)]));
  assert.deepEqual(clippedInk.violations.map(issue => [issue.rule, issue.nodeId]), [['R13', hint.id]]);

  const clippedText = withLayout(measureMountedTextEvidence(length, [{ start: 0, end: length - 1 }], [ink], []));
  assert.deepEqual(clippedText.violations.map(issue => [issue.rule, issue.nodeId]), [['R13', hint.id]]);

  const missing = withLayout(measureMountedTextEvidence(length, [line], [ink], []));
  assert.deepEqual(missing.missing, ['R13:native-text-layout:local-import-hint']);
  assert.equal(missing.observedRules.includes('R13'), false);

  const ancestorClipped = gate({ nodes: [{ ...hint, mountedText: proven, scrollClip: false, clip: rect(60, 381, 210, 16.5) }] });
  assert.deepEqual(ancestorClipped.violations.map(issue => [issue.rule, issue.nodeId]), [['R13', hint.id]]);

  const wrapped = measureMountedTextEvidence(length, [{ start: 0, end: 12 }, { start: 12, end: length }],
    [rect(91, 384, 90, 11), rect(91, 402, 95, 11)], [rect(180, 402, 6, 11)]);
  const tallFrame = rect(59, 381, 248, 35);
  assert.deepEqual(gate({ nodes: [{ ...hint, bounds: tallFrame, parentBounds: rect(59, 360, 248, 57), mountedText: wrapped }] })
    .violations, []);
});

test('R13 clipping evidence identifies the native node and the reason without exporting its text', () => {
  const frame = rect(59, 381, 248, 16.5);
  const parent = rect(30, 360, 300, 45);
  const clip = rect(16, 222, 250, 320);
  const measuredText = leaf('Text', 'Text:1502', frame, { key: '1502', parentBounds: parent,
    clip, textClipped: true, textReflow: { independentHeightVp: 33, matchedStyleHeightVp: 16.5,
      style: { fontSize: '11.00fp', lineHeight: '16.50fp' } } });
  const result = gate({ nodes: [measuredText] });
  assert.deepEqual(result.violations.map(issue => [issue.rule, issue.nodeId]), [['R13', 'Text:1502']]);
  assert.ok(result.nativeAudit);
  assert.deepEqual(JSON.parse(JSON.stringify(result.nativeAudit.clippingOffenders)), [{
    key: '1502', id: 'Text:1502', type: 'Text', frame, parentBounds: parent, clip, scrollClip: false,
    reasons: ['independent-text-height', 'ancestor-clips-frame'],
    reflow: { independentHeightVp: 33, matchedStyleHeightVp: 16.5,
      style: { fontSize: '11.00fp', lineHeight: '16.50fp' } },
  }]);
  const multiple = gate({ nodes: Array.from({ length: 5 }, (_, index) => ({
    ...measuredText, id: `text:${index}`, key: `text:${index}`, parentKey: `parent:${index}`,
  })) });
  assert.equal(multiple.violations.length, 5);
  assert.ok(multiple.nativeAudit);
  assert.equal(multiple.nativeAudit.clippingOffenderCount, 5);
  assert.equal(multiple.nativeAudit.clippingOffenders?.length, 3);
});

test('the local import label uses matched native reflow without weakening R13 clipping', () => {
  // Round 8 FrameNode 1502 was one fully drawn line at this measured width.
  // Repeating the measurement with the exact inspector style and px width
  // returns one line, while reflow with the omitted style returns two.
  const singleLine = 19.428571428571427;
  const twoLines = 38.857142857142854;
  const measured = { independentHeightVp: twoLines, matchedStyleHeightVp: singleLine };
  assert.equal(measuredTextReflowClips(READER_LAYOUT_IMPORT_LABEL_TEXT_ID, singleLine, measured), false);
  assert.equal(measuredTextReflowClips(READER_LAYOUT_IMPORT_LABEL_TEXT_ID, singleLine, {
    ...measured, matchedStyleHeightVp: twoLines,
  }), true);
  assert.equal(measuredTextReflowClips(READER_LAYOUT_IMPORT_LABEL_TEXT_ID, singleLine, {
    independentHeightVp: twoLines,
  }), true);
  assert.equal(measuredTextReflowClips('other-text', singleLine, measured), true);
});

test('a long scroll-backed dialog can reach its close action while a bounded drawer must meet the correct window edge', () => {
  const longDialog = panel({ placement: 'center', bounds: rect(66, 30, 184, 800), scrollable: true,
    viewport: safeViewport, close: 'scroll-reachable' });
  const sideDrawer = panel({ placement: 'side-end', bounds: rect(140, 0, 180, 600), viewport, windowEdge: true });
  assert.deepEqual(gate({ surfaces: [longDialog, sideDrawer] }).violations, []);
  assert.deepEqual(gate({ surfaces: [{ ...sideDrawer, bounds: rect(130, 0, 180, 600) }] }).violations
    .map(issue => issue.rule), ['R10']);
  assert.deepEqual(gate({ surfaces: [{ ...longDialog, bounds: rect(0, 30, 184, 800) }] }).violations
    .map(issue => issue.rule), ['R9', 'R10']);
});

test('R9, R10 and R13 require actual evidence for the off-tree backup, restore, and confirmation dialogs', () => {
  const requiredRules = ['R9', 'R10', 'R13'] as const;
  for (const id of ['local-recovery-export', 'local-recovery-inspect', 'local-recovery-confirm', 'book-removal']) {
    const surface: LayoutInvariantSurfaceAudit = { id, bounds: rect(40, 211, 236, 180),
      viewport: safeViewport, placement: 'center', close: 'visible' };
    const input = leaf('Button', `${id}-cancel`, rect(65, 315, 88, 44), { parentBounds: surface.bounds, closeAction: true });
    const good = gate({ surfaces: [surface], nodes: [input], requiredRules: [...requiredRules] });
    assert.deepEqual(good.missing, [], id);
    assert.deepEqual(good.violations, [], id);
    assert.deepEqual(good.observedRules.filter(rule => rule === 'R9' || rule === 'R10' || rule === 'R13'),
      requiredRules, id);
    assert.equal(layoutReceiptProblem({ ...good, status: 'measured' }, { requiredRules }), '', id);
    const omitted = gate({ complete: false, surfaces: [], nodes: [], requiredRules: [...requiredRules] });
    for (const rule of requiredRules) assert.ok(omitted.missing.includes(`${rule}:no-applicable-evidence`), id);
    assert.match(layoutReceiptProblem({ ...omitted, status: 'incomplete' }, { requiredRules }), /缺失/, id);
    const broken = gate({ surfaces: [{ ...surface, bounds: rect(0, 250, 236, 180), close: 'absent' }],
      nodes: [{ ...input, id: `${id}-hidden-interceptor`, opacity: 0, hitTest: 'block' }],
      requiredRules: [...requiredRules] });
    assert.deepEqual([...new Set(broken.violations.map(issue => issue.rule))], requiredRules, id);
    assert.match(layoutReceiptProblem({ ...broken, status: 'measured' }, { requiredRules }), /违规/, id);
  }
});

test('a dynamically keyed native popup reports clipping separately from a missing measured anchor', () => {
  const selector: LayoutInvariantSurfaceAudit = { ...panel(), id: 'reader-layout-overlay:select-panel:42',
    close: 'native-dismiss' };
  assert.deepEqual(gate({ surfaces: [selector] }).violations, []);
  const clipped = { ...selector, anchor: undefined, contentBounds: rect(45, 180, 160, 124) };
  const result = gate({ surfaces: [clipped], requiredRules: ['R9', 'R10'] });
  assert.ok(result.missing.includes(`R10:anchor:${selector.id}`));
  assert.deepEqual(result.violations.map(issue => [issue.rule, issue.nodeId]), [['R9', selector.id]]);
});

test('R11 evaluates a supplied runtime palette check once', () => {
  const result = gate({ readingPaletteChecks: [{ id: 'native-edge-paint', actual: 0, minimum: 1 }] });
  assert.deepEqual(result.violations.map(issue => [issue.rule, issue.nodeId]), [['R11', 'native-edge-paint']]);
});

test('R11 requires a paper witness when a visible text reader was measured', () => {
  const result = gate({ readingPaletteChecks: [{ id: 'shell-outline', actual: 4, minimum: 3 }],
    readingPaperEvidenceMissing: true });
  assert.ok(result.missing.includes('R11:reading-paper'));
});

test('R11 rejects visible native material whose border, outline and shadow are all absent', () => {
  const material = leaf('Column', 'native-sheet', rect(24, 120, 260, 200), {
    nativeMaterialPaint: { border: false, outline: false, shadow: false },
  });
  const result = gate({ nodes: [material] });
  assert.deepEqual(result.violations.map(issue => [issue.rule, issue.nodeId]), [['R11', 'native-sheet']]);
  for (const paint of [{ outline: true }, { border: true }, { shadow: true }]) {
    assert.deepEqual(gate({ nodes: [{ ...material, nativeMaterialPaint: paint }] }).violations, []);
  }
  const unobserved = gate({ nodes: [{ ...material, nativeMaterialPaint: { border: false } }] });
  assert.ok(unobserved.missing.includes('R11:native-edge:native-sheet'));
});

test('R11 native paint receipt reads the actual outline, border and shadow from inspector attributes', () => {
  const base = {
    outlineWidth: '0.00vp', outlineColor: '#FF867A6E',
    borderWidth: '0.00vp', borderColor: '#FF000000',
    shadow: { radius: '0.000000', color: '#00000000' },
  };
  assert.deepEqual(inspectReaderNativeMaterialPaint(base), { outline: false, border: false, shadow: false });
  assert.deepEqual(inspectReaderNativeMaterialPaint({ ...base,
    outlineWidth: { top: '1.50vp' }, outlineStyle: 'OutlineStyle.SOLID' }),
  { outline: true, border: false, shadow: false });
  assert.equal(inspectReaderNativeMaterialPaint({ ...base, borderWidth: '1vp', borderStyle: 'BorderStyle.None' }).border, false);
  assert.equal(inspectReaderNativeMaterialPaint({ ...base, borderWidth: '1vp', borderColor: '#00867A6E' }).border, false);
  assert.equal(inspectReaderNativeMaterialPaint({ ...base, shadow: 'ShadowStyle.OuterDefaultSM' }).shadow, true);
  assert.equal(inspectReaderNativeMaterialPaint({ ...base, shadow: { radius: '8', color: '#7F332C25' } }).shadow, true);
  assert.equal(inspectReaderNativeMaterialPaint({ outlineWidth: '1.50vp' }).outline, undefined);
});

test('R12 rejects inflated empty area without any authored tag height', () => {
  const result = gate({ density: [{ specId: 'library-search-lane', id: 'search-lane', bounds: rect(0, 60, 320, 64),
    contentBounds: rect(12, 77, 296, 30) }] });
  assert.deepEqual(result.violations.map(issue => issue.rule), ['R12']);
});

test('R12 catches historical control-island, chip, inset and stretched-cover size regressions and passes Paper & Pine 2.0', () => {
  const phoneViewport = rect(0, 0, 365.7, 809.1);
  const badControl = gate({
    viewport: phoneViewport,
    density: [
      { specId: 'reader-control-island-quick', id: 'reader-control-motion-dock',
        bounds: rect(12.3, 418.3, 341.4, 372), contentBounds: rect(12.3, 418.3, 341.4, 372), maxChildGap: 60.6 },
      { specId: 'source-status-chip', id: 'reader-source-status-all', bounds: rect(19.1, 162.9, 78.3, 44) },
      { specId: 'source-footer-action', id: 'source-back:1:import:footer', bounds: rect(138, 741.1, 211.7, 40) },
      { specId: 'bookshelf-viewport-inset', id: 'reader.bookshelf.viewport:0',
        bounds: rect(19, 39.1, 327.7, 770), insetLeft: 19, insetRight: 19, viewportWidth: 365.7 },
      { specId: 'download-book-cover', id: 'dl-cover', bounds: rect(16, 286.6, 48, 90) },
    ],
  });
  assert.deepEqual(badControl.violations.map(issue => issue.nodeId), [
    'reader-control-motion-dock',
    'reader-source-status-all',
    'source-back:1:import:footer',
    'reader.bookshelf.viewport:0',
    'dl-cover',
  ]);

  const goodPhone = gate({
    viewport: phoneViewport,
    density: [
      { specId: 'reader-control-island-quick', id: 'reader-control-motion-dock',
        bounds: rect(12.3, 460.3, 341.4, 330), contentBounds: rect(12.3, 460.3, 341.4, 330), maxChildGap: 21.1 },
      { specId: 'reader-control-chapter-card', id: 'reader-control-chapter-progress-card', bounds: rect(25.4, 574.3, 267.4, 108) },
      { specId: 'reader-control-bookmark-lane', id: 'reader-control-chapter-bookmark-lane', bounds: rect(26.3, 611.1, 265.7, 34) },
      { specId: 'reader-control-grabber', id: 'reader-control-island-grabber', bounds: rect(165.1, 471.4, 36, 4) },
      { specId: 'source-status-chip', id: 'reader-source-status-all', bounds: rect(16, 162.9, 79.7, 28) },
      { specId: 'source-footer-action', id: 'source-back:1:import:footer', bounds: rect(138, 745.1, 211.7, 44) },
      { specId: 'bookshelf-viewport-inset', id: 'reader.bookshelf.viewport:0',
        bounds: rect(16, 39.1, 333.7, 770), insetLeft: 16, insetRight: 16, viewportWidth: 365.7 },
      { specId: 'download-book-cover', id: 'dl-cover', bounds: rect(16, 286.6, 48, 66) },
    ],
  });
  assert.deepEqual(goodPhone.violations, []);
  assert.deepEqual(goodPhone.missing, []);
  assert.ok(goodPhone.observedRules.includes('R12'));

  // Phone outer inset check does not reject centered max-width frames on wide tablet canvases (>= 600vp),
  // and fontScale 1.6 permits scaled chip growth without false failures.
  const tabletLargeFont = evaluateLayoutAndNativeInvariants({
    safeTopVp: 30, fontScale: 1.6, nodes: [], scanComplete: true,
    requiresHeader: false, requiresControl: false, requiresFirstContent: false,
    modalOpen: false, recoveryPending: false, checkRecovery: false,
    native: {
      viewport: rect(0, 0, 800, 1000), safeViewport: rect(0, 30, 800, 950),
      nodes: [], complete: true, dockBounds: [], expectDock: false, surfaces: [], features: [],
      density: [
        { specId: 'bookshelf-viewport-inset', id: 'reader.bookshelf.viewport:0',
          bounds: rect(80, 30, 640, 970), insetLeft: 80, insetRight: 80, viewportWidth: 800 },
        { specId: 'source-status-chip', id: 'reader-source-status-all', bounds: rect(80, 160, 110, 37) },
      ],
    },
  });
  assert.deepEqual(tabletLargeFont.violations, []);
});

test('R12 independently admits the scaled control chapter card and rejects missing or excess lane space', () => {
  for (const [scale, cardHeight, bookmarkHeight] of [[1.3, 124, 34], [1.6, 126, 36], [2.0, 132, 42]]) {
    const card = { specId: 'reader-control-chapter-card', id: 'reader-control-chapter-progress-card',
      bounds: rect(27, 345, 250, cardHeight) };
    const bookmark = { specId: 'reader-control-bookmark-lane', id: 'reader-control-chapter-bookmark-lane',
      bounds: rect(27, 405, 250, bookmarkHeight) };
    const valid = gate({ density: [card, bookmark] }, scale);
    assert.ok(valid.observedRules.includes('R12'));
    assert.deepEqual(valid.missing, []);
    assert.deepEqual(valid.violations, []);

    for (const height of [cardHeight - 5, cardHeight + 5]) {
      const result = gate({ density: [{ ...card, bounds: { ...card.bounds, height } }, bookmark] }, scale);
      assert.deepEqual(result.violations.map(v => [v.rule, v.nodeId]), [['R12', card.id]]);
    }
    for (const height of [bookmarkHeight - 5, bookmarkHeight + 5]) {
      const result = gate({ density: [card, { ...bookmark, bounds: { ...bookmark.bounds, height } }] }, scale);
      assert.deepEqual(result.violations.map(v => [v.rule, v.nodeId]), [['R12', bookmark.id]]);
    }
    const blank = gate({ density: [{ ...card, contentBounds: rect(27, 345, 250, 6) }, bookmark] }, scale);
    assert.deepEqual(blank.violations.map(v => [v.rule, v.nodeId]), [['R12', card.id]]);
  }
});

test('R12 checks the fixed 44vp source action near 2x independently of the dock wrapper', () => {
  const footer = { specId: 'source-footer-action', id: 'source-back:1:import:footer', bounds: rect(138, 500, 128, 58) };
  const valid = gate({ density: [{ ...footer, bounds: { ...footer.bounds, height: 44 } }] }, 1.95);
  const stretched = gate({ density: [footer] }, 1.95);
  assert.deepEqual(stretched.violations.map(v => [v.rule, v.nodeId]), [['R12', footer.id]]);
  assert.ok(valid.observedRules.includes('R12'));
  assert.deepEqual(valid.missing, []);
  assert.deepEqual(valid.violations, []);
  const oversized = gate({ density: [{ ...footer, bounds: { ...footer.bounds, height: 62 } }] }, 1.95);
  assert.deepEqual(oversized.violations.map(v => [v.rule, v.nodeId]), [['R12', footer.id]]);
});

test('R12 matches the 42-46vp source footer action window at default scale and large fonts', () => {
  const footer = (height: number) => ({ specId: 'source-footer-action', id: 'source-back:1:import:footer',
    bounds: rect(138, 500, 128, height) });
  for (const height of [42, 44, 46]) {
    const valid = gate({ density: [footer(height)] });
    assert.deepEqual(valid.violations, [], `${height}vp`);
  }
  for (const height of [40, 41, 47, 48]) {
    const invalid = gate({ density: [footer(height)] });
    assert.deepEqual(invalid.violations.map(v => [v.rule, v.nodeId]), [['R12', 'source-back:1:import:footer']], `${height}vp`);
  }
  for (const scale of [1.6, 2.0]) {
    const valid = gate({ density: [footer(44)] }, scale);
    assert.deepEqual(valid.violations, [], `${scale}x`);
    const undersized = gate({ density: [footer(40)] }, scale);
    assert.deepEqual(undersized.violations.map(v => [v.rule, v.nodeId]), [['R12', 'source-back:1:import:footer']], `${scale}x undersized`);
    for (const height of [42, 46, 47, 52]) {
      const measured = gate({ density: [footer(height)] }, scale);
      assert.deepEqual(measured.violations.map(v => [v.rule, v.nodeId]),
        height <= 46 ? [] : [['R12', 'source-back:1:import:footer']], `${scale}x ${height}vp`);
    }
    const oversized = gate({ density: [footer(scale === 1.6 ? 56 : 63)] }, scale);
    assert.deepEqual(oversized.violations.map(v => [v.rule, v.nodeId]), [['R12', 'source-back:1:import:footer']], `${scale}x oversized`);
  }
});

test('R12 requires mounted two-line title boxes before allowing taller detail rows', () => {
  const issues = (height: number, titleText?: LayoutInvariantRect, scale = 2) =>
    gate({ density: [{ specId: 'detail-preview-row', id: 'latest', bounds: rect(16, 100, 288, height),
      titleText }] }, scale).violations.map(v => v.rule);
  const title = rect(72, 109, 180, 72);
  assert.deepEqual(issues(90, title), []);
  assert.deepEqual(issues(76, rect(72, 109, 180, 58), 1.6), []);
  assert.deepEqual(issues(91, title), ['R12']);
  assert.deepEqual(issues(71), ['R12']);
  assert.deepEqual(issues(71, rect(72, 109, 180, 36)), ['R12']);
  assert.deepEqual(issues(90, rect(72, 209, 180, 72)), ['R12']);
  assert.deepEqual(issues(90, rect(72, 109, 180, 64)), ['R12']);
  assert.deepEqual(issues(73, rect(72, 109, 180, 54), 1.5), ['R12']);
});

test('R12 counts reading title and stacked metadata independently, retaining the progress budget', () => {
  const issues = (height: number, evidence: Partial<LayoutInvariantDensityAudit>, progress = false) =>
    gate({ density: [{ specId: progress ? 'detail-reading-card-progress' : 'detail-reading-card',
      id: 'reading', bounds: rect(28, 100, 264, height), ...evidence }] }, 2).violations.map(v => v.rule);
  const title = { titleText: rect(40, 152, 200, 80) };
  const stacked = { readingLabel: rect(40, 112, 92, 32), readingMeta: rect(40, 144, 140, 30) };
  assert.deepEqual(issues(144, title), []);
  assert.deepEqual(issues(145, title), ['R12']);
  assert.deepEqual(issues(134, stacked), []);
  assert.deepEqual(issues(135, stacked), ['R12']);
  assert.deepEqual(issues(185, { ...stacked, titleText: rect(40, 182, 200, 80) }, true), []);
  assert.deepEqual(issues(105, { readingMeta: stacked.readingMeta }), ['R12']);
  assert.deepEqual(issues(105, { ...stacked, readingMeta: rect(138, 113, 140, 30) }), ['R12']);
  assert.deepEqual(issues(105, { ...stacked, readingMeta: rect(40, 166, 140, 30) }), ['R12']);
});

test('R12 counts actual filter rows and wrapped labels, never empty Flex space', () => {
  const issues = (height: number, filterTexts?: LayoutInvariantRect[]) =>
    gate({ density: [{ specId: 'source-filter-block', id: 'filters', bounds: rect(16, 100, 288, height),
      filterTexts }] }, 2).violations.map(v => v.rule);
  const select = rect(28, 253, 108, 36);
  const group = rect(176, 251, 86, 40);
  const count = rect(16, 308, 92, 32);
  assert.deepEqual(issues(240, [select, group, count]), []);
  assert.deepEqual(issues(241, [select, group, count]), ['R12']);
  assert.deepEqual(issues(282, [rect(28, 250, 108, 36), rect(28, 302, 170, 80), rect(226, 326, 70, 32)]), []);
  assert.deepEqual(issues(201), ['R12']);
  assert.deepEqual(issues(201, [select, rect(176, 255, 86, 32)]), ['R12']);
  assert.deepEqual(issues(240, [select, group, rect(16, 308, 92, 48)]), ['R12']);
  assert.deepEqual(issues(240, [select, group, rect(16, 398, 92, 32)]), ['R12']);
});

test('R12 separates the detail source target, painted pill, reading card and latest rows', () => {
  const detail = (specId: string, height: number, inset: number, width: number = 320 - inset * 2) => ({
    specId, id: specId, bounds: rect(inset, 100, width, height), insetLeft: inset, insetRight: 320 - inset - width,
  });
  const valid = gate({ density: [
    detail('detail-inline-source-target', 44, 228, 63), detail('detail-inline-source-action', 30, 228, 63),
    detail('detail-reading-card', 67, 29), detail('detail-reading-card-progress', 78, 29),
    detail('detail-preview-row', 44, 17),
  ] });
  assert.deepEqual(valid.missing, []);
  assert.deepEqual(valid.violations, []);
  const regressed = [
    detail('detail-inline-source-target', 32, 228, 63), detail('detail-inline-source-target', 44, 228, 38),
    detail('detail-inline-source-action', 44, 228, 63), detail('detail-reading-card', 78, 29),
    detail('detail-reading-card-progress', 67, 29), detail('detail-reading-card-progress', 78, 16),
    detail('detail-preview-row', 40, 17), detail('detail-preview-row', 77, 17), detail('detail-preview-row', 44, 29),
  ];
  assert.deepEqual(gate({ density: regressed }).violations.map(v => [v.rule, v.nodeId]),
    regressed.map(d => ['R12', d.id]));
  const large = gate({ density: [detail('detail-reading-card', 85, 29), detail('detail-reading-card-progress', 96, 29),
    detail('detail-inline-source-action', 38, 228, 75)] }, 1.5);
  assert.deepEqual(large.violations, []);
  assert.deepEqual(large.missing, []);
});

test('R13 scans untagged child text, image, and painted waveform geometry', () => {
  const result = gate({ nodes: [
    leaf('Text', 'wrapped', rect(12, 60, 140, 15), { textClipped: true }),
    leaf('Image', 'cover', rect(20, 93, 83, 30), { clip: rect(21, 90, 70, 40) }),
    leaf('Row', 'wave-bars', rect(30, 130, 28, 26), { parentBounds: rect(30, 135, 28, 12), paintedLeaf: true }),
  ] });
  assert.deepEqual(result.violations.map(issue => [issue.rule, issue.nodeId]), [
    ['R13', 'wrapped'], ['R13', 'cover'], ['R13', 'wave-bars'],
  ]);
});

test('R13 catches naked sibling collision and transparent hit blockers, preserving clipped scroll rows', () => {
  const result = gate({ nodes: [
    leaf('Button', 'first', rect(40, 160, 44, 44)), leaf('Button', 'second', rect(58, 160, 44, 44)),
    leaf('Button', 'different-paint-layer', rect(58, 160, 44, 44), { zIndex: 4 }),
    leaf('Stack', 'ghost', rect(20, 50, 244, 350), { opacity: 0, hitTest: 'block' }),
    leaf('Stack', 'disabled-buffer', rect(20, 50, 244, 350), { opacity: 0, hitTest: 'block', inputAdmissionSuppressed: true }),
    leaf('Text', 'offscreen-list-row', rect(12, 240, 110, 35), { scrollClip: true, clip: rect(8, 120, 280, 100) }),
  ] });
  assert.deepEqual(result.violations.map(issue => [issue.rule, issue.nodeId]), [['R13', 'second'], ['R13', 'ghost']]);
});

test('R14 cannot pass a requested feature missing companion or scan evidence', () => {
  const result = gate({ complete: false, nodes: [], requiredFeatures: ['appearance'], requiredRules: ['R13', 'R14'],
    features: [{ id: 'feature', state: 'missing', detail: 'no snapshot' }] });
  assert.ok(result.missing.includes('R13:native-tree'));
  assert.ok(result.missing.includes('R14:feature:appearance'));
  assert.ok(result.missing.includes('R14:no-applicable-evidence'));
  assert.ok(!result.observedRules.includes('R14'));
  assert.deepEqual(gate({ features: [{ id: 'feature', state: 'fail', detail: 'selected value never changed' }] })
    .violations.map(issue => issue.rule), ['R14']);
});

test('bottom-center windowEdge sheets dock flush at window bottom even with asymmetric horizontal cutouts', () => {
  const edgeViewport = {
    x: safeViewport.x,
    y: safeViewport.y,
    width: safeViewport.width,
    height: viewport.y + viewport.height - safeViewport.y,
  };
  for (const sheetId of ['reader-bookshelf-more-sheet', 'reader-control-more-menu', 'reader-detail-more-sheet']) {
    const dockedSheet = panel({
      id: sheetId,
      placement: 'bottom-center',
      bounds: rect(safeViewport.x, 320, safeViewport.width, 280),
      viewport: edgeViewport,
      windowEdge: true,
      close: 'native-dismiss',
    });
    assert.deepEqual(gate({ surfaces: [dockedSheet] }).violations, []);

    const hollowCavitySheet = {
      ...dockedSheet,
      bounds: rect(safeViewport.x, 320, safeViewport.width, 252),
    };
    assert.deepEqual(gate({ surfaces: [hollowCavitySheet] }).violations.map(issue => issue.rule), ['R10']);
  }
});

test('R13 catches cross-zIndex painted veil occlusion and non-dock control occluded by footer dock', () => {
  const veiled = gate({
    nodes: [
      leaf('Text', 'covered-label', rect(40, 200, 120, 24), { zIndex: 0 }),
      leaf('Column', 'opaque-veil', rect(20, 180, 200, 60), {
        interactive: false, hitTest: 'none', paintedCover: true, zIndex: 5,
      }),
    ],
  });
  assert.deepEqual(veiled.violations.map(issue => [issue.rule, issue.nodeId]), [['R13', 'covered-label']]);

  const occludedAction = gate({
    dockBounds: [rect(0, 518, 320, 54)],
    nodes: [
      leaf('Button', 'list-row-action', rect(40, 520, 80, 44), { zIndex: 0, insideDock: false }),
      leaf('Button', 'dock-action', rect(160, 520, 80, 44), { zIndex: 20, insideDock: true }),
    ],
  });
  assert.deepEqual(occludedAction.violations.map(issue => [issue.rule, issue.nodeId]), [['R13', 'list-row-action']]);

  const nestedVeiled = gate({
    nodes: [
      leaf('Stack', 'scaffold', rect(0, 0, 320, 600), { parentKey: '', interactive: false }),
      leaf('Stack', 'content-host', rect(0, 0, 320, 600), { parentKey: 'scaffold', zIndex: 0, interactive: false }),
      leaf('Text', 'nested-label', rect(40, 540, 120, 24), { parentKey: 'content-host' }),
      leaf('Column', 'footer-carrier', rect(0, 518, 320, 82), { parentKey: 'scaffold', zIndex: 20, interactive: false }),
      leaf('Stack', 'veil-wrapper', rect(0, 518, 320, 82), { parentKey: 'footer-carrier', interactive: false }),
      leaf('Column', 'nested-veil', rect(0, 518, 320, 82), {
        parentKey: 'veil-wrapper', interactive: false, hitTest: 'none', paintedCover: true,
      }),
    ],
  });
  assert.deepEqual(nestedVeiled.violations.map(issue => [issue.rule, issue.nodeId]), [['R13', 'nested-label']]);

  const ancestorPaintedContainer = gate({
    nodes: [
      leaf('Column', 'card-container', rect(20, 180, 200, 60), {
        interactive: false, hitTest: 'none', paintedCover: true, zIndex: 5,
      }),
      leaf('Text', 'card-title', rect(40, 200, 120, 24), { parentKey: 'card-container', zIndex: 0 }),
    ],
  });
  assert.deepEqual(ancestorPaintedContainer.violations, []);

  const clippedScrollCover = gate({
    nodes: [
      leaf('Text', 'external-label', rect(40, 200, 120, 24), { zIndex: 0 }),
      leaf('Column', 'offscreen-scroll-cover', rect(20, 180, 200, 60), {
        interactive: false, hitTest: 'none', paintedCover: true, zIndex: 5,
        scrollClip: true, clip: rect(0, 400, 320, 100),
      }),
    ],
  });
  assert.deepEqual(clippedScrollCover.violations, []);

  const elevatedOverlayButton = gate({
    dockBounds: [rect(0, 518, 320, 54)],
    nodes: [
      leaf('Stack', 'overlay-carrier', rect(0, 0, 320, 600), { parentKey: '', zIndex: 30, interactive: false }),
      leaf('Button', 'overlay-action', rect(40, 520, 80, 44), {
        parentKey: 'overlay-carrier', zIndex: 0, insideDock: false,
      }),
    ],
  });
  assert.deepEqual(elevatedOverlayButton.violations, []);
});

test('ReaderNativeLayoutAudit expectDock uses real ReaderRoute names and compact settings home', () => {
  const auditPath = fileURLToPath(new URL('../../entry/src/main/ets/app/diagnostics/ReaderNativeLayoutAudit.ets', import.meta.url));
  const source = fs.readFileSync(auditPath, 'utf8');
  assert.equal(source.includes("route === 'sourceManagement'"), false);
  assert.equal(source.includes("route === 'rssEntryDetail'"), false);
  assert.equal(source.includes('sourceManagementVisible'), false);
  assert.match(source, /settingsHomeVisible/);
  assert.match(source, /reader-settings-home-group:/);
  assert.match(source, /paintedCover:\s*leaf\s*&&/);
  assert.match(source, /insideSystemTabs\s*===\s*true/);
});

test('bookshelf toolbar R12 bounds enforce Paper & Pine 2.0 sizes and systemTabPlaceholder skips R13:native-bounds', () => {
  const pass = gate({
    density: [
      { id: 'reader-bookshelf-filter-toggle', specId: 'bookshelf-filter-toggle', bounds: rect(362, 178, 34, 34), contentBounds: rect(362, 178, 34, 34) },
      { id: 'reader-bookshelf-view-list', specId: 'bookshelf-view-pill', bounds: rect(326, 178, 34, 34), contentBounds: rect(326, 178, 34, 34) },
      { id: 'reader-bookshelf-view-cover', specId: 'bookshelf-view-pill', bounds: rect(292, 178, 34, 34), contentBounds: rect(292, 178, 34, 34) },
    ],
    nodes: [
      leaf('Image', 'tab-icon', rect(60, 80, 24, 24)),
      leaf('Image', 'Image:134', rect(0, 0, 0, 0), { opacity: 1, systemTabPlaceholder: true }),
    ],
  });
  assert.deepEqual(pass.violations, []);
  assert.deepEqual(pass.missing, []);
  assert.equal(pass.nativeAudit?.imageCount, 1);

  const undersizedPills = gate({
    density: [
      { id: 'reader-bookshelf-view-list', specId: 'bookshelf-view-pill', bounds: rect(326, 178, 30, 34), contentBounds: rect(326, 178, 30, 34) },
      { id: 'reader-bookshelf-view-cover', specId: 'bookshelf-view-pill', bounds: rect(292, 178, 34, 30), contentBounds: rect(292, 178, 34, 30) },
    ],
  });
  assert.deepEqual(undersizedPills.violations.map(issue => [issue.rule, issue.nodeId]), [
    ['R12', 'reader-bookshelf-view-list'], ['R12', 'reader-bookshelf-view-cover'],
  ]);

  // R12 measures the id-bearing 34x34 drawn control box; its 44x44 hit region and 34x28 selected thumb are separate layers.
  for (const [width, height] of [[33, 33], [33, 35], [35, 33], [35, 35]]) {
    const bounded = gate({ density: [{ id: 'reader-bookshelf-view-cover', specId: 'bookshelf-view-pill',
      bounds: rect(292, 178, width, height), contentBounds: rect(292, 178, width, height) }] });
    assert.deepEqual(bounded.violations, [], `${width}x${height}`);
  }
  for (const [width, height] of [[32, 34], [36, 34], [34, 32], [34, 36]]) {
    const bounded = gate({ density: [{ id: 'reader-bookshelf-view-cover', specId: 'bookshelf-view-pill',
      bounds: rect(292, 178, width, height), contentBounds: rect(292, 178, width, height) }] });
    assert.deepEqual(bounded.violations.map(issue => [issue.rule, issue.nodeId]), [['R12', 'reader-bookshelf-view-cover']], `${width}x${height}`);
  }

  // A 123px painted box at 3.5px/vp exceeds the 35.1vp upper bound.
  for (const scale of [1, 1.6, 2]) {
    const pill = gate({ density: [{ id: 'reader-bookshelf-view-cover', specId: 'bookshelf-view-pill',
      bounds: rect(292, 178, 123 / 3.5, 34) }] }, scale);
    assert.deepEqual(pill.violations.map(issue => [issue.rule, issue.nodeId]),
      [['R12', 'reader-bookshelf-view-cover']], String(scale));
  }

  const oversizedTextButton = gate({
    density: [
      { id: 'reader-bookshelf-view-cover', specId: 'bookshelf-view-pill', bounds: rect(238, 178, 163.86, 34), contentBounds: rect(238, 178, 163.86, 34) },
    ],
    nodes: [
      leaf('Image', 'Image:unmeasured', rect(0, 0, 0, 0), { opacity: 1 }),
    ],
  });
  assert.ok(oversizedTextButton.violations.some(issue => issue.rule === 'R12' && issue.nodeId === 'reader-bookshelf-view-cover'));
  assert.ok(oversizedTextButton.missing.includes('R13:native-bounds:Image:unmeasured'));
});

test('scrollClip ignores outer scroll viewport clip while still enforcing nested nonScrollClip', () => {
  const passScrolledCard = gate({
    nodes: [
      leaf('Text', 'card-monogram', rect(58, 532, 24, 34), {
        scrollClip: true,
        clip: rect(28, 491, 56, 71),
        nonScrollClip: rect(28, 491, 56, 78),
        parentBounds: rect(28, 491, 56, 78),
      }),
    ],
  });
  assert.deepEqual(passScrolledCard.violations, []);

  const failNestedClip = gate({
    nodes: [
      leaf('Text', 'card-monogram-bad', rect(58, 532, 24, 34), {
        scrollClip: true,
        clip: rect(28, 491, 56, 60),
        nonScrollClip: rect(28, 491, 56, 60),
        parentBounds: rect(28, 491, 56, 78),
      }),
    ],
  });
  assert.equal(failNestedClip.violations.length, 1);
  assert.equal(failNestedClip.violations[0].rule, 'R13');
  assert.equal(failNestedClip.violations[0].nodeId, 'card-monogram-bad');
});

test('evaluateLayoutAndNativeInvariants handles native: undefined and combines R1-R7 with R8-R14', () => {
  const header: LayoutInvariantNode = {
    tag: { role: 'floating-header', id: 'header', expectedHeightVp: 52, expectedTopGapVp: 8, scope: 'shelf' },
    bounds: rect(12, 38, 296, 52), opacity: 1,
  };
  const title: LayoutInvariantNode = {
    tag: { role: 'header-content', id: 'title' }, headerId: 'header',
    bounds: rect(64, 50, 180, 28), opacity: 1,
  };
  const body: LayoutInvariantNode = {
    tag: { role: 'scroll-content', id: 'first', scope: 'shelf', expectedContentGapVp: 8 },
    bounds: rect(16, 98, 288, 36), opacity: 1,
  };
  const action1: LayoutInvariantNode = {
    tag: { role: 'key-control', id: 'more' },
    bounds: rect(260, 42, 44, 44), opacity: 1, enabled: true,
  };
  const action2: LayoutInvariantNode = {
    tag: { role: 'key-control', id: 'filter' },
    bounds: rect(208, 42, 44, 44), opacity: 1, enabled: true,
  };
  const baseSample = {
    safeTopVp: 30, fontScale: 1,
    nodes: [header, title, body, action1, action2],
    scanComplete: true, requiresHeader: true, requiresControl: true, requiresFirstContent: true,
    modalOpen: false, recoveryPending: false, checkRecovery: true, mainInputEnabled: true,
  };

  const withoutNative = evaluateLayoutAndNativeInvariants(baseSample);
  assert.deepEqual(withoutNative.violations, []);
  assert.deepEqual(withoutNative.missing, []);
  assert.deepEqual(withoutNative.observedRules, ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7']);
  assert.equal(withoutNative.nativeAudit, undefined);
  assert.equal(withoutNative.features, undefined);

  const combined = evaluateLayoutAndNativeInvariants({
    ...baseSample,
    native: {
      viewport, safeViewport, complete: true,
      nodes: [leaf('Text', 'title', rect(50, 50, 120, 22)),
        leaf('Image', 'cover-icon', rect(60, 80, 16, 16)), leaf('Button', 'done', rect(60, 200, 44, 44))],
      dockBounds: [rect(0, 518, 320, 54)], expectDock: true, surfaces: [panel()],
      density: [{ id: 'search-lane', specId: 'library-search-lane', bounds: rect(0, 80, 320, 48), contentBounds: rect(20, 84, 280, 40) }],
      features: [{ id: 'transport', state: 'pass', detail: 'toggle and peers visible' }],
    },
  });
  assert.deepEqual(combined.violations, []);
  assert.deepEqual(combined.missing, []);
  assert.deepEqual(combined.observedRules, [
    'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10', 'R11', 'R12', 'R13', 'R14',
  ]);
  assert.deepEqual(combined.nativeAudit, { textCount: 1, imageCount: 1, interactiveCount: 1, complete: true });
  assert.deepEqual(combined.features, [{ id: 'transport', state: 'pass', detail: 'toggle and peers visible' }]);

  const combinedMissing = evaluateLayoutAndNativeInvariants({
    ...baseSample,
    nodes: [header, title, body, { ...action1, enabled: undefined }],
    native: {
      viewport, safeViewport, complete: true,
      nodes: [leaf('Text', 'title', rect(50, 50, 120, 22))],
      dockBounds: [], expectDock: true, surfaces: [],
      density: [], features: [],
    },
  });
  assert.deepEqual(combinedMissing.missing, ['control-enabled:more', 'R8:footer-bounds']);

  const pinnedRulesSatisfied = evaluateLayoutAndNativeInvariants({
    ...baseSample,
    native: {
      viewport, safeViewport, complete: true,
      nodes: [leaf('Text', 'title', rect(50, 50, 120, 22))],
      dockBounds: [rect(0, 518, 320, 54)], expectDock: true, surfaces: [],
      density: [], features: [],
      requiredRules: ['R1', 'R8'],
    },
  });
  assert.deepEqual(pinnedRulesSatisfied.missing, []);
  assert.ok(pinnedRulesSatisfied.observedRules.includes('R1'));
  assert.ok(pinnedRulesSatisfied.observedRules.includes('R8'));

  const pinnedRulesMissing = evaluateLayoutAndNativeInvariants({
    ...baseSample,
    safeTopVp: undefined,
    nodes: [],
    requiresHeader: false,
    requiresControl: false,
    requiresFirstContent: false,
    checkRecovery: false,
    native: {
      viewport, safeViewport, complete: true,
      nodes: [leaf('Text', 'title', rect(50, 50, 120, 22))],
      dockBounds: [], expectDock: false, surfaces: [],
      density: [], features: [],
      requiredRules: ['R1', 'R8'],
    },
  });
  assert.ok(pinnedRulesMissing.missing.includes('R1:no-applicable-evidence'));
  assert.ok(pinnedRulesMissing.missing.includes('R8:no-applicable-evidence'));

  const combinedViolations = evaluateLayoutAndNativeInvariants({
    ...baseSample,
    nodes: [
      { ...header, bounds: rect(12, 20, 296, 52) },
      { ...title, bounds: rect(64, 32, 180, 28) },
      { ...body, bounds: rect(16, 80, 288, 36) },
      action1,
      action2,
    ],
    native: {
      viewport, safeViewport, complete: true,
      nodes: [leaf('Text', 'title', rect(50, 50, 120, 22))],
      dockBounds: [rect(0, 530, 320, 54)], expectDock: true, surfaces: [],
      density: [], features: [],
    },
  });
  assert.deepEqual(combinedViolations.violations.map(issue => issue.rule), ['R1', 'R8']);
});

test('ReaderNativeLayoutAudit requires detail switching to stay bound inside its own source-switch drawer', async () => {
  const hooks = registerStrictHarmonyHooks({
    loadEts: true,
    specifiers: { '@kit.ArkGraphics2D': 'export const text = {};' },
  });
  const { ReaderNativeLayoutAudit } = await import('../../entry/src/main/ets/app/diagnostics/ReaderNativeLayoutAudit.ets')
    .finally(() => hooks.deregister());
  const oldHitModes = globalThis.HitTestMode;
  const oldAppStorage = globalThis.AppStorage;
  globalThis.HitTestMode = { Default: 0, Block: 1, Transparent: 2, None: 3, BLOCK_DESCENDANTS: 4 };
  globalThis.AppStorage = { get: () => undefined };
  try {
    const screen = rect(0, 0, 360, 780);
    const drawerBounds = rect(0, 180, 360, 600);
    const baseMetrics = createDefaultReaderWindowMetrics();
    const metrics = {
      ...baseMetrics,
      ready: true,
      windowRect: { left: 0, top: 0, width: screen.width, height: screen.height },
      densityPixels: 3,
      fontScale: 1,
    };
    const build = (mode: 'valid' | 'screen-clip' | 'unrelated-bounded' | 'outside' | 'mismatched-scope' |
      'missing-close' | 'with-progress' | 'overflow-clipped-bounds' | 'disjoint-clip') => {
      const collector = new ReaderNativeLayoutAudit();
      const nativeFrame = (nodeId: number) => ({
        getInspectorInfo: () => ({ $ID: nodeId, $attrs: { enabled: true, hitTestBehavior: 0 } }),
        getCustomProperty: () => undefined,
      });
      const bounded = collector.record({}, nativeFrame(1), 1, 'reader-transition-bounded:8', 'Column', 1, drawerBounds,
        screen, screen, undefined, false);
      const boundedOwner = { key: bounded.key, type: bounded.type, bounds: drawerBounds, scrollClip: false,
        suppressInput: false, inputSubtreeDisabled: false, insideDock: false };
      const drawer = collector.record({}, nativeFrame(2), 2, 'reader-source-drawer:2:3:0', 'Column', 1, drawerBounds,
        screen, screen, boundedOwner, false);
      const drawerOwner = { key: drawer.key, type: drawer.type, bounds: drawerBounds, scrollClip: false,
        suppressInput: false, inputSubtreeDisabled: false, insideDock: false };
      if (mode !== 'missing-close') {
        collector.record({}, nativeFrame(3), 3, 'reader-source-close:2:3:0', 'Button', 1, rect(300, 196, 32, 32),
          drawerBounds, drawerBounds, drawerOwner, true);
      }
      const switchingId = mode === 'mismatched-scope' ? 'reader-source-detail-switching:1' : 'reader-source-detail-switching:2';
      const switchingParent = mode === 'unrelated-bounded' ? boundedOwner : mode === 'outside' ? undefined : drawerOwner;
      const switchingBounds = mode === 'overflow-clipped-bounds' ? rect(0, 100, 360, 700) : rect(16, 280, 328, 120);
      const switchingClip = mode === 'screen-clip' ? screen :
        mode === 'disjoint-clip' ? rect(0, 0, 360, 100) : drawerBounds;
      collector.record({}, nativeFrame(4), 4, switchingId, 'Column', 1, switchingBounds,
        switchingClip, switchingClip, switchingParent, false);
      if (mode === 'with-progress') {
        collector.record({}, nativeFrame(5), 5, 'reader-source-progress:2:3:0', 'Column', 1, screen,
          screen, screen, undefined, false);
      }
      const sample = collector.build(metrics, 'detail', [], true, 'day');
      return evaluateLayoutAndNativeInvariants({
        safeTopVp: 30, fontScale: 1, nodes: [], scanComplete: sample.complete,
        requiresHeader: false, requiresControl: false, requiresFirstContent: false,
        modalOpen: true, recoveryPending: false, checkRecovery: false,
        native: { ...sample, viewport, safeViewport, dockBounds: [rect(0, 518, 320, 54)], expectDock: true,
          surfaces: [panel()],
          density: [{ id: 'search-lane', specId: 'library-search-lane', bounds: rect(0, 80, 320, 48), contentBounds: rect(20, 84, 280, 40) }] },
      });
    };
    for (const passing of ['valid', 'screen-clip'] as const) {
      const checked = build(passing);
      assert.deepEqual(checked.violations, [], `expected no violations for ${passing}`);
      assert.ok(checked.observedRules.includes('R14'));
    }
    for (const faulty of ['unrelated-bounded', 'outside', 'mismatched-scope', 'missing-close', 'with-progress',
      'overflow-clipped-bounds', 'disjoint-clip'] as const) {
      const checked = build(faulty);
      assert.ok(checked.violations.some(issue => issue.rule === 'R14' && issue.nodeId === 'source-switch-detail-inline'),
        `expected R14 violation for ${faulty}`);
    }
  } finally {
    if (oldHitModes === undefined) delete globalThis.HitTestMode;
    else globalThis.HitTestMode = oldHitModes;
    if (oldAppStorage === undefined) delete globalThis.AppStorage;
    else globalThis.AppStorage = oldAppStorage;
  }
});
