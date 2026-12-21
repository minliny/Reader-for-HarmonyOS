import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditDumpLayout, renderLayoutAuditHtml, renderLayoutAuditMarkdown, treesStructurallyStable } from '../../scripts/lib/layout-size-budget-audit.mjs';
import { evaluateLayoutAndNativeInvariants } from '../../entry/src/main/ets/app/diagnostics/LayoutInvariantNativeAudit.ts';

const D = 3.5;

function node(type, id, vpRect, children = [], text = '') {
  const [x1, y1, x2, y2] = vpRect.map(v => Math.round(v * D));
  return {
    attributes: { type, id, text, bounds: `[${x1},${y1}][${x2},${y2}]` },
    children,
  };
}

function checkFixedControl(tree, button, specId: string, rule: string, fontScale: number, passed: boolean) {
  // Feed R12 the same pixel-rounded frame the dump auditor sees, including half-pixel rounding at 3.5px/vp.
  const { id, bounds } = button.attributes;
  const [x, y, right, bottom] = bounds.match(/\d+/g).map(Number);
  const frame = { x: x / D, y: y / D, width: (right - x) / D, height: (bottom - y) / D };
  const viewport = { x: 0, y: 0, width: 1280 / D, height: 2832 / D };
  const native = evaluateLayoutAndNativeInvariants({ safeTopVp: 30, fontScale, nodes: [], scanComplete: true,
    requiresHeader: false, requiresControl: false, requiresFirstContent: false, modalOpen: false,
    recoveryPending: false, checkRecovery: false, native: {
      viewport, safeViewport: viewport, complete: true, nodes: [], features: [], surfaces: [], dockBounds: [], expectDock: false,
      density: [{ id, specId, bounds: frame, contentBounds: frame }],
    } });
  const host = auditDumpLayout(tree, { fontScale });
  const message = `${id} ${bounds} at ${fontScale}x`;
  assert.ok(native.observedRules.includes('R12'), message);
  assert.deepEqual(native.violations.filter(v => v.rule === 'R12').map(v => v.nodeId), passed ? [] : [id], message);
  assert.equal(host.checks.find(c => c.id === rule)?.passed, passed, message);
  assert.equal(host.status, passed ? 'PASS' : 'FAIL', message);
  if (fontScale > 1.05) assert.equal(host.coverage, 'responsive-budgeted', message);
  return host;
}

test('Host and R12 check the same fixed shelf toolbar frames at every font scale', () => {
  for (const [id, spec, rule] of [
    ['reader-bookshelf-view-cover', 'bookshelf-view-pill', 'bookshelf.viewCoverPill'],
    ['reader-bookshelf-view-list', 'bookshelf-view-pill', 'bookshelf.viewListPill'],
    ['reader-bookshelf-filter-toggle', 'bookshelf-filter-toggle', 'bookshelf.filterToggle'],
  ]) {
    for (const [w, h] of [[119, 119], [123, 119], [119, 123], [115, 119]]) {
      const button = node('Button', id, [200, 60, 200 + w / D, 60 + h / D]);
      const tree = node('Stack', 'root', [0, 0, 365.7, 809.1], [
        node('Button', 'reader-main-tab-bookshelf', [0, 730, 90, 774]), button,
      ]);
      for (const scale of [1, 1.3, 1.6, 1.95, 2]) {
        const host = checkFixedControl(tree, button, spec, rule, scale, w === 119 && h === 119);
        if (scale > 1.05) assert.ok(!host.checks.some(c => c.id === 'bookshelf.viewportInset'));
      }
    }
  }
});

test('fixed shelf toolbar checks retain their 34vp box when the native list clips a scrolled header', () => {
  const ids = ['reader-bookshelf-view-cover', 'reader-bookshelf-view-list', 'reader-bookshelf-filter-toggle'];
  const expected = ['bookshelf.viewCoverPill', 'bookshelf.viewListPill', 'bookshelf.filterToggle'];
  const audit = (layoutTop: number, viewportTop: number) => {
    const buttons = ids.map((id, index) => {
      const left = 640 + index * 144;
      return { attributes: { type: 'Button', id, bounds: `[${left},137][${left + 136},249]`,
        origBounds: `[${left},${layoutTop}][${left + 136},249]` } };
    });
    const tree = { attributes: { type: 'Stack', bounds: '[0,0][1280,2832]' }, children: [{
      attributes: { type: 'List', id: 'reader.bookshelf.viewport:0', bounds: `[64,${viewportTop}][1216,2530]` },
      children: buttons,
    }] };
    return auditDumpLayout(tree, { density: 4, fontScale: 1.75 });
  };
  const clipped = audit(113, 137);
  assert.equal(clipped.status, 'PASS');
  const checks = clipped.checks.filter(check => expected.includes(check.id));
  assert.deepEqual(checks.map(check => check.id), expected);
  for (const check of checks) assert.match(check.actual, /^34×34vp /u);
  for (const failure of [audit(137, 137), audit(113, 100)]) {
    assert.equal(failure.status, 'FAIL');
    assert.deepEqual(failure.violations.map(violation => violation.ruleId), expected);
  }
});

test('auditor accepts 34vp bookshelf view pills and blocks stale 30vp dimensions', () => {
  const audit = (width: number, height: number) => auditDumpLayout(node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('List', 'reader.bookshelf.viewport:0', [16, 104, 349.7, 809.1]),
    node('Button', 'reader-bookshelf-view-cover', [200, 60, 200 + width, 60 + height]),
    node('Button', 'reader-bookshelf-view-list', [238, 60, 238 + width, 60 + height]),
    node('Button', 'reader-bookshelf-filter-toggle', [280, 60, 314, 94]),
  ]));
  assert.equal(audit(34, 34).status, 'PASS');
  for (const [width, height] of [[33, 33], [33, 34], [34, 33]]) {
    assert.equal(audit(width, height).status, 'PASS', `${width}x${height}`);
  }
  for (const [width, height] of [[30, 34], [34, 30], [32, 34], [36, 34], [34, 32], [34, 36]]) {
    const result = audit(width, height);
    assert.equal(result.status, 'FAIL');
    assert.deepEqual(result.violations.map(violation => violation.ruleId), [
      'bookshelf.viewCoverPill', 'bookshelf.viewListPill',
    ]);
    assert.ok(result.violations.every(violation => violation.severity === 'BLOCK'));
  }
});

test('auditor enforces the 42-46vp source footer action window around the 44vp dock buttons', () => {
  const audit = (height: number) => auditDumpLayout(node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Column', '', [16, 140, 349.7, 785], [
      node('Column', 'reader-source-filter-block', [16, 140, 349.7, 265]),
      node('List', 'reader-source-content', [16, 265, 349.7, 712]),
      node('Column', 'reader-source-footer', [16, 722, 349.7, 774], [
        node('Button', 'source-back:1:import:footer', [22, 726, 285, 726 + height]),
        node('Button', 'source-back:1:tools:footer', [297, 726, 341, 726 + height]),
      ]),
    ]),
  ]));
  for (const height of [42, 44, 46]) {
    const result = audit(height);
    const check = result.checks.find(entry => entry.id === 'sourceManagement.footerButtons');
    assert.equal(check?.passed, true, `${height}vp: ${JSON.stringify(check)}`);
    assert.equal(result.status, 'PASS', `${height}vp`);
  }
  for (const height of [40, 41, 47, 48]) {
    const check = audit(height).checks.find(entry => entry.id === 'sourceManagement.footerButtons');
    assert.equal(check?.passed, false, `${height}vp`);
  }
});

test('the source filter inset is required unless the native list is already clipped into a source row', () => {
  const filterRule = 'sourceManagement.filterBlockInset';
  const audit = (firstLayoutTop: number, filterInset?: number, ownsSource = true) => {
    const list = node('List', 'reader-source-content', [16, 318 / D, 349.7, 781], [
      ...(filterInset === undefined ? [] : [node('ListItem', '', [16, 91, 349.7, 217], [
        node('Column', 'reader-source-filter-block', [filterInset, 91, 349.7, 217]),
      ])]),
      { ...node('ListItem', '', [16, 91, 349.7, 113], [
        node('Toggle', ownsSource ? 'reader-toggle:source-back:1:https://source.example:0' : 'other-toggle',
          [302, 91, 346, 107]),
      ]), attributes: { type: 'ListItem', bounds: '[56,318][1224,396]', origBounds: `[56,${firstLayoutTop}][1224,396]` } },
      node('ListItem', '', [16, 121, 349.7, 177], [
        node('Toggle', 'reader-toggle:source-back:1:https://next.example:0', [302, 136, 346, 162]),
      ]),
    ]);
    return auditDumpLayout(node('Stack', 'root', [0, 0, 365.7, 809.1], [list]), { density: D });
  };
  const scrolled = audit(200);
  assert.equal(scrolled.status, 'PASS', JSON.stringify(scrolled.violations));
  assert.equal(scrolled.checks.find(check => check.id === 'sourceManagement.sourceRows')?.passed, true);
  assert.equal(audit(318, 16).checks.find(check => check.id === filterRule)?.passed, true);
  for (const invalid of [audit(318), audit(200, 24), audit(200, undefined, false)]) {
    assert.equal(invalid.status, 'FAIL');
    assert.ok(invalid.violations.some(violation => violation.ruleId === filterRule));
  }
});

test('a scrolled default-size batch catalog uses its measured footer and exact clipped batch row', () => {
  // Native J13 frames after batch entry with the filter scrolled well above the viewport.
  const frame = (type, id, bounds, children = [], origBounds = bounds) =>
    ({ attributes: { type, id, bounds, origBounds }, children });
  const clipped = '[56,318][1224,396]';
  const laidOut = '[56,200][1224,396]';
  const batch = frame('Button', 'reader-source-batch-row:https://catalog-gamma.reader-journeys.invalid', clipped, [], laidOut);
  const row = frame('ListItem', '', clipped, [frame('Stack', '', clipped, [batch], laidOut)], laidOut);
  const cancel = frame('Button', 'reader-source-batch-cancel', '[42,150][196,304]');
  const all = frame('Button', 'reader-source-batch-all', '[1084,150][1238,304]');
  const bar = '[0,150][1280,304]';
  const footer = '[56,2489][1224,2671]';
  const actions = [
    ['enable', '[77,2489][302,2671]'], ['disable', '[302,2489][527,2671]'],
    ['group', '[527,2489][753,2671]'], ['check', '[753,2489][978,2671]'], ['delete', '[978,2489][1203,2671]'],
  ].map(([id, bounds]) => frame('Button', `reader-source-batch-${id}`, bounds));
  const audit = ({
    firstRow = row, header = [frame('Row', '', bar, [cancel, all])], footerActions = actions, filter,
  } = {}) => auditDumpLayout(frame('Stack', 'root', '[0,137][1280,2832]', [
    ...header,
    frame('Column', '', '[56,318][1224,2734]', [
      frame('List', 'reader-source-content', '[56,318][1224,2734]', filter ? [filter, firstRow] : [firstRow]),
      frame('Column', 'reader-source-footer', footer, footerActions),
    ]),
  ]), { density: 3.5, fontScale: 1 });

  const filterRule = 'sourceManagement.filterBlockInset';
  const geometry = 'source.batchFooterGeometry';
  const valid = audit();
  auditRule(valid, geometry, true);
  auditRule(valid, filterRule, true);
  assert.equal(valid.status, 'PASS');

  const clippedCancels = ['[42,150][80,304]', '[42,150][42,304]'].map(bounds =>
    audit({ header: [frame('Row', '', bar, [withAttributes(cancel, { bounds }), all])] }));
  assert.deepEqual(clippedCancels.map(result => result.status), ['FAIL', 'FAIL']);
  for (const invalid of [
    ...clippedCancels,
    audit({ firstRow: withAttributes(row, { origBounds: clipped }) }),
    audit({ firstRow: frame('ListItem', '', clipped, [withAttributes(batch, { type: 'Text' })], laidOut) }),
    audit({ firstRow: frame('ListItem', '', clipped, [frame('List', '', clipped, [batch])], laidOut) }),
    audit({ header: [frame('Row', '', bar, [cancel]), frame('Row', '', bar, [all])] }),
    audit({ footerActions: [actions[0], withAttributes(actions[1], { bounds: '[292,2489][527,2671]',
      origBounds: '[292,2489][527,2671]' }), ...actions.slice(2)] }),
  ]) {
    auditRule(invalid, filterRule, false);
    assert.ok(invalid.violations.some(v => v.ruleId === 'structural.noMatchedBudgetRules'));
  }
  const mountedWrongInset = audit({ filter: frame('Column', 'reader-source-filter-block', '[112,318][1224,650]') });
  auditRule(mountedWrongInset, filterRule, false);
});

test('auditor blocks historical reader control regressions and passes fixed 330vp island', () => {
  const regressed = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Stack', 'reader-control-motion-dock', [12.3, 418.3, 353.7, 790.3], [
      node('Stack', 'reader-control-quick-content-surface', [25.4, 447.4, 288.9, 647.4], [
        node('Column', 'reader-control-chapter-progress-card', [25.4, 529.4, 288.9, 647.4], [
          node('Row', 'reader-control-chapter-bookmark-lane', [26.3, 566.3, 288.0, 610.3]),
        ]),
      ]),
      node('Button', 'reader-control-entry-autoPage', [34.0, 708.0, 105.4, 770.0]),
    ]),
  ]);
  const failed = auditDumpLayout(regressed, { source: 'regressed-control.json' });
  assert.equal(failed.screen, 'readerControlQuick');
  assert.equal(failed.status, 'FAIL');
  const ruleIds = failed.violations.map(v => v.ruleId);
  assert.ok(ruleIds.includes('readerControl.dockHeight'));
  assert.ok(ruleIds.includes('readerControl.chapterProgressCard'));
  assert.ok(ruleIds.includes('readerControl.chapterBookmarkLane'));
  assert.ok(ruleIds.includes('readerControl.islandGrabber'));
  assert.ok(ruleIds.includes('readerControl.quickToDockDeadGap'));

  const fixed = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Stack', 'reader-control-motion-dock', [12.3, 460.3, 353.7, 790.3], [
      node('Row', 'reader-control-island-grabber', [165.1, 471.4, 201.1, 475.4]),
      node('Stack', 'reader-control-quick-content-surface', [25.4, 486.3, 292.9, 684.3], [
        node('Column', 'reader-control-chapter-progress-card', [25.4, 574.3, 292.9, 682.3], [
          node('Row', 'reader-control-chapter-bookmark-lane', [26.3, 611.1, 292.0, 645.1]),
        ]),
      ]),
      node('Button', 'reader-control-entry-autoPage', [31.1, 705.4, 104.0, 769.4]),
    ]),
  ]);
  const passed = auditDumpLayout(fixed, { source: 'fixed-control.json' });
  assert.equal(passed.status, 'PASS');
  assert.deepEqual(passed.violations, []);
});

test('auditor blocks stretched download covers, oversized insets, and oversized source footers', () => {
  const regressedDownloads = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('TextInput', 'reader-editable-target:1', [54.9, 118.0, 334.9, 156.0]),
    node('Row', 'reader-download:book-title:test', [18.0, 280.0, 347.7, 400.0], [
      node('Stack', 'reader-download:book-cover:test', [18.0, 292.0, 66.0, 382.0]),
    ]),
  ]);
  const dlResult = auditDumpLayout(regressedDownloads, { source: 'regressed-dl.json' });
  assert.equal(dlResult.screen, 'downloads');
  assert.equal(dlResult.status, 'FAIL');
  assert.ok(dlResult.violations.some(v => v.ruleId === 'downloads.bookRowInset'));
  assert.ok(dlResult.violations.some(v => v.ruleId === 'downloads.bookCover'));

  const cleanDownloads = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('TextInput', 'reader-editable-target:1', [54.9, 118.0, 334.9, 156.0]),
    node('Row', 'reader-download:book-title:test', [16.0, 280.0, 349.7, 376.0], [
      node('Stack', 'reader-download:book-cover:test', [16.0, 292.0, 64.0, 358.0]),
    ]),
  ]);
  const dlPass = auditDumpLayout(cleanDownloads, { source: 'clean-dl.json' });
  assert.equal(dlPass.status, 'PASS');

  const regressedSource = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Column', 'reader-source-filter-block', [19.1, 106.9, 346.6, 244.9], [
      node('Button', 'reader-source-status-all', [19.1, 162.9, 97.4, 194.9]),
    ]),
    node('List', 'reader-source-content', [19.1, 245.0, 346.6, 700.0], [
      node('ListItem', '', [19.1, 248.0, 346.6, 314.0], [
        node('Toggle', 'reader-toggle:source-back:1:x:0', [291.7, 268.0, 335.7, 294.0]),
      ]),
    ]),
    node('Button', 'source-back:1:import:footer', [141.1, 735.1, 346.9, 784.1]),
  ]);
  const srcResult = auditDumpLayout(regressedSource, { source: 'regressed-src.json' });
  assert.equal(srcResult.screen, 'sourceManagement');
  assert.equal(srcResult.status, 'FAIL');
  assert.ok(srcResult.violations.some(v => v.ruleId === 'sourceManagement.filterBlockInset'));
  assert.ok(srcResult.violations.some(v => v.ruleId === 'sourceManagement.statusChips'));
  assert.ok(srcResult.violations.some(v => v.ruleId === 'sourceManagement.sourceRows'));
  assert.ok(srcResult.violations.some(v => v.ruleId === 'sourceManagement.footerButtons'));

  const scrollClippedSource = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Column', 'reader-source-filter-block', [16.0, 106.9, 349.7, 224.0], [
      node('Button', 'reader-source-status-all', [16.0, 152.0, 74.0, 180.0]),
    ]),
    node('List', 'reader-source-content', [16.0, 232.0, 349.7, 714.3], [
      node('ListItem', '', [16.0, 240.0, 349.7, 298.0], [
        node('Column', '', [16.0, 240.0, 349.7, 298.0], [
          node('Toggle', 'reader-toggle:source-back:1:ok:0', [291.7, 256.0, 335.7, 282.0]),
        ]),
      ]),
      node('ListItem', '', [16.0, 667.7, 349.7, 714.3], [
        node('Column', '', [16.0, 667.7, 349.7, 714.3], [
          node('Toggle', 'reader-toggle:source-back:1:clipped:0', [291.7, 703.2, 335.7, 714.3]),
        ]),
      ]),
    ]),
    node('Button', 'source-back:1:import:footer', [187.0, 737.1, 349.7, 781.1]),
  ]);
  const clippedSourceResult = auditDumpLayout(scrollClippedSource, { source: 'clipped-src.json' });
  assert.equal(clippedSourceResult.screen, 'sourceManagement');
  assert.equal(clippedSourceResult.status, 'PASS');
  assert.equal(clippedSourceResult.checks.find(c => c.id === 'sourceManagement.sourceRows')?.actual,
    '333.7×58vp inset(16,16) (1)');

  const crushedInteriorSource = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Column', 'reader-source-filter-block', [16.0, 106.9, 349.7, 224.0], [
      node('Button', 'reader-source-status-all', [16.0, 152.0, 74.0, 180.0]),
    ]),
    node('List', 'reader-source-content', [16.0, 232.0, 349.7, 714.3], [
      node('ListItem', '', [16.0, 260.0, 349.7, 306.6], [
        node('Column', '', [16.0, 260.0, 349.7, 306.6], [
          node('Toggle', 'reader-toggle:source-back:1:crushed:0', [291.7, 270.0, 335.7, 281.1]),
        ]),
      ]),
    ]),
    node('Button', 'source-back:1:import:footer', [187.0, 737.1, 349.7, 781.1]),
  ]);
  const crushedResult = auditDumpLayout(crushedInteriorSource, { source: 'crushed-src.json' });
  assert.equal(crushedResult.status, 'FAIL');
  assert.ok(crushedResult.violations.some(v => v.ruleId === 'sourceManagement.sourceRows'));
  assert.ok(crushedResult.violations.some(v => v.ruleId === 'sourceManagement.toggleSize'));

  const topClippedShelf = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('List', 'reader.bookshelf.viewport:0', [16.0, 39.1, 349.7, 809.1], [
      node('ListItem', '', [16.0, 39.1, 349.7, 112.9], [
        node('Row', 'reader.bookshelf.continue-card:0:local', [16.0, 39.1, 349.7, 106.9], [
          node('Button', '', [270.9, 39.1, 334.9, 71.1], [
            node('Text', '', [290.9, 45.1, 314.9, 61.1], [], '阅读'),
          ]),
        ]),
      ]),
      node('ListItem', '', [16.0, 120.0, 349.7, 210.0], [
        node('Row', '', [16.0, 120.0, 349.7, 210.0], [
          node('Progress', '', [92.0, 180.0, 304.0, 184.0]),
        ]),
      ]),
    ]),
  ]);
  const clippedShelfResult = auditDumpLayout(topClippedShelf, { source: 'clipped-shelf.json' });
  assert.equal(clippedShelfResult.screen, 'bookshelf');
  assert.equal(clippedShelfResult.status, 'PASS');

  const crushedInteriorShelf = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('List', 'reader.bookshelf.viewport:0', [16.0, 39.1, 349.7, 809.1], [
      node('ListItem', '', [16.0, 100.0, 349.7, 190.0], [
        node('Row', 'reader.bookshelf.continue-card:0:local', [16.0, 100.0, 349.7, 184.0], [
          node('Button', '', [270.9, 120.0, 334.9, 152.0], [
            node('Text', '', [290.9, 126.0, 314.9, 142.0], [], '阅读'),
          ]),
        ]),
      ]),
    ]),
  ]);
  const crushedShelfResult = auditDumpLayout(crushedInteriorShelf, { source: 'crushed-shelf.json' });
  assert.equal(crushedShelfResult.status, 'FAIL');
  assert.ok(crushedShelfResult.violations.some(v => v.ruleId === 'bookshelf.continueReadButton'));

  const html = renderLayoutAuditHtml([dlResult, srcResult]);
  assert.ok(html.includes('Alerts (6)'));
  assert.ok(html.includes('墨纸青松 2.0'));
});

test('auditor flags empty control host, missing quick-home required cards, and crushed/clipped modal controls', () => {
  const emptyControl = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Stack', 'reader-control-motion-dock', [12.3, 460.3, 353.7, 790.3], [
      node('Row', 'reader-control-island-grabber', [165.1, 471.4, 201.1, 475.4]),
      node('Stack', 'reader-control-content-host', [25.4, 486.3, 292.9, 684.3], []),
      node('Button', 'reader-control-entry-autoPage', [31.1, 705.4, 104.0, 769.4]),
    ]),
  ]);
  const emptyRes = auditDumpLayout(emptyControl, { source: 'empty-control.json' });
  assert.equal(emptyRes.status, 'FAIL');
  const emptyIds = emptyRes.violations.map(v => v.ruleId);
  assert.ok(emptyIds.includes('structural.emptyControlHost'));
  assert.ok(emptyIds.includes('readerControl.chapterProgressCard'));
  assert.ok(emptyIds.includes('readerControl.chapterBookmarkLane'));

  const modalClipped = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Column', 'reader-source-v9-check-sheet', [0, 200, 365.7, 780], [
      node('TextInput', 'kw-input', [20, 260, 200, 278]),
      node('Button', 'footer-ok', [340, 760, 390, 800]),
    ]),
  ]);
  const modalRes = auditDumpLayout(modalClipped, { source: 'modal-clipped.json' });
  assert.equal(modalRes.status, 'FAIL');
  assert.equal(modalRes.coverage, 'structural-only');
  assert.ok(modalRes.violations.some(v => v.ruleId === 'structural.modalControlGeometry'));

  const unbudgetedValidModal = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Column', 'reader-source-v9-check-sheet', [0, 200, 365.7, 780], [
      node('TextInput', 'kw-input', [20, 260, 200, 300]),
      node('Button', 'footer-ok', [20, 720, 180, 764]),
    ]),
  ]);
  const unbudgetedRes = auditDumpLayout(unbudgetedValidModal, { source: 'unbudgeted-valid.json' });
  assert.equal(unbudgetedRes.status, 'UNSUPPORTED');
  assert.equal(unbudgetedRes.coverage, 'structural-only');
  assert.deepEqual(unbudgetedRes.violations, []);
});

test('auditor covers large-font and tablet dumps structurally and detects animated frame drift', () => {
  const tabletClean = node('Stack', 'root', [0, 0, 800, 1000], [
    node('Column', 'reader-source-footer', [40, 910, 760, 980], []),
  ]);
  const tabletAudit = auditDumpLayout(tabletClean, { source: 'tablet.json', fontScale: 1.3 });
  assert.equal(tabletAudit.coverage, 'responsive-structural');
  assert.equal(tabletAudit.status, 'PASS');

  const offscreenFooter = node('Stack', 'root', [0, 0, 390, 844], [
    node('Column', 'reader-source-footer', [0, 810, 390, 880], []),
  ]);
  const largeFontFail = auditDumpLayout(offscreenFooter, { source: 'large-font-fail.json', fontScale: 1.3 });
  assert.equal(largeFontFail.coverage, 'responsive-structural');
  assert.equal(largeFontFail.status, 'FAIL');
  assert.ok(largeFontFail.violations.some(v => v.ruleId === 'structural.footerDockInBounds'));

  assert.equal(treesStructurallyStable(tabletClean, tabletClean).stable, true);
  const shifted = node('Stack', 'root', [0, 0, 800, 1000], [
    node('Column', 'reader-source-footer', [40, 930, 760, 1000], []),
  ]);
  const drift = treesStructurallyStable(tabletClean, shifted);
  assert.equal(drift.stable, false);
  assert.ok(drift.drifts[0].includes('reader-source-footer'));
});

test('auditor fails collapsed zero/1vp known footer, tracks namespaced overlays in stability checks, and avoids PASS on empty responsive trees', () => {
  for (const collapsedHeight of [0, 1]) {
    const collapsedFooter = node('Stack', 'root', [0, 0, 390, 844], [
      node('Column', 'reader-source-footer', [0, 844 - collapsedHeight, 390, 844], []),
    ]);
    const res = auditDumpLayout(collapsedFooter, { source: `collapsed-${collapsedHeight}.json`, fontScale: 1.3 });
    assert.equal(res.status, 'FAIL');
    assert.ok(res.violations.some(v => v.ruleId === 'structural.footerDockInBounds'));
  }

  for (const sheetId of ['reader-search-sheet:filter', 'reader-search-sheet:task']) {
    const frameA = node('Stack', 'root', [0, 0, 390, 844], [
      node('Column', sheetId, [0, 200, 390, 844], []),
    ]);
    const frameB = node('Stack', 'root', [0, 0, 390, 844], [
      node('Column', sheetId, [0, 260, 390, 844], []),
    ]);
    const stability = treesStructurallyStable(frameA, frameB);
    assert.equal(stability.stable, false);
    assert.ok(stability.drifts[0].includes(sheetId));
  }

  const emptyResponsive = node('Stack', 'root', [0, 0, 800, 1000], []);
  const emptyAudit = auditDumpLayout(emptyResponsive, { source: 'empty-responsive.json', density: 1, fontScale: 1.3 });
  assert.equal(emptyAudit.checks.length, 0);
  assert.equal(emptyAudit.status, 'UNSUPPORTED');
});

test('auditor handles readerControlQuick home vs quick secondary vs full panel accurately', () => {
  const realQuickHome = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Stack', 'reader-control-motion-dock', [12.3, 460.3, 353.7, 790.3], [
      withAttributes(node('Stack', 'reader-control-motion-shell', [12.3, 460.3, 353.7, 790.3], [
        withAttributes(node('Stack', '', [12.3, 460.3, 353.7, 790.3]), { clip: 'true' }),
      ]), { clip: 'false', hitTestBehavior: 'HitTestMode.None' }),
      withAttributes(node('Stack', 'reader-control-motion-content-clip', [25.4, 483.3, 292.9, 677.3], [
        node('Stack', 'reader-control-content-host', [25.4, 483.3, 292.9, 677.3], [
          node('Scroll', 'reader-control-module-home', [25.4, 483.3, 292.9, 677.3], [
            node('Column', 'reader-control-chapter-progress-card', [25.4, 569.3, 292.9, 677.3], [
              node('Row', 'reader-control-chapter-bookmark-lane', [26.3, 611.1, 292.0, 645.1]),
            ]),
          ]),
        ]),
      ]), { clip: 'true' }),
      node('Row', 'reader-control-island-grabber', [165.1, 471.4, 201.1, 475.4]),
      quickNavigation(),
    ]),
  ]);
  const homeAudit = auditDumpLayout(realQuickHome, { source: 'quick-home.json' });
  assert.equal(homeAudit.screen, 'readerControlQuick');
  assert.equal(homeAudit.status, 'PASS');
  assert.deepEqual(homeAudit.violations, []);

  // Home needs 76 + 10 + 108vp. A 192vp slot fits secondary modules only.
  for (const id of ['reader-control-motion-content-clip', 'reader-control-content-host', 'reader-control-module-home']) {
    quickControl(realQuickHome, id).attributes.bounds = node('', '', [25.4, 485.3, 292.9, 677.3]).attributes.bounds;
  }
  auditRule(auditDumpLayout(realQuickHome), 'readerControl.quickToDockDeadGap', false);

  const missingEndpointHome = auditDumpLayout(node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Stack', 'reader-control-motion-dock', [12.3, 460.3, 353.7, 790.3], [
      node('Row', 'reader-control-island-grabber', [165.1, 471.4, 201.1, 475.4]),
      node('Column', 'reader-control-chapter-progress-card', [25.4, 574.3, 292.9, 682.3], [
        node('Row', 'reader-control-chapter-bookmark-lane', [26.3, 611.1, 292.0, 645.1]),
      ]),
      node('Button', 'reader-control-entry-autoPage', [31.1, 705.4, 104.0, 769.4]),
    ]),
  ]), { source: 'quick-home-missing-slot.json' });
  assert.equal(missingEndpointHome.status, 'FAIL');
  assert.ok(missingEndpointHome.violations.some(v => v.ruleId === 'readerControl.quickToDockDeadGap'));

  const incompleteQuickSecondary = auditDumpLayout(node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Stack', 'reader-control-motion-dock', [12.3, 460.3, 353.7, 790.3], [
      node('Row', 'reader-control-island-grabber', [165.1, 471.4, 201.1, 475.4]),
      node('Stack', 'reader-control-quick-content-surface', [25.4, 486.3, 292.9, 684.3], []),
      node('Button', 'reader-control-entry-autoPage', [31.1, 705.4, 104.0, 769.4]),
    ]),
  ]), { source: 'quick-secondary-incomplete.json' });
  assert.equal(incompleteQuickSecondary.screen, 'readerControlQuick');
  assert.equal(incompleteQuickSecondary.status, 'FAIL');
  assert.ok(incompleteQuickSecondary.violations.some(v => v.ruleId === 'readerControl.quickToDockDeadGap'));

  const quickTtsModule = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Stack', 'reader-control-motion-dock', [12.3, 460.3, 353.7, 790.3], [
      node('Row', 'reader-control-island-grabber', [165.1, 471.4, 201.1, 475.4]),
      node('Column', 'reader-control-module-tts', [25.4, 486.3, 340.0, 684.3], []),
      node('Button', 'reader-control-entry-autoPage', [31.1, 705.4, 104.0, 769.4]),
    ]),
  ]);
  const ttsAudit = auditDumpLayout(quickTtsModule, { source: 'quick-tts-legacy-incomplete.json' });
  assert.equal(ttsAudit.screen, 'readerControlQuick');
  assert.equal(ttsAudit.status, 'FAIL');
  assert.ok(ttsAudit.violations.some(v => v.ruleId === 'readerControl.quickToDockDeadGap'));

  const fullPanel = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Stack', 'reader-control-motion-dock', [12.3, 40.0, 353.7, 790.3], [
      node('Stack', 'reader-control-full-content-surface', [25.4, 80.0, 340.0, 684.3], []),
    ]),
  ]);
  const fullAudit = auditDumpLayout(fullPanel, { source: 'full-panel.json' });
  assert.equal(fullAudit.screen, 'unknown');
  assert.equal(fullAudit.coverage, 'structural-only');
});

function detailDirectory({ progress = true, height = progress ? 78 : 67, inset = 29, latestHeight = 44, latestInset = 17 } = {}) {
  return node('Column', 'reader-detail-directory-summary', [16, 240, 349.7, 555], [
    node('Button', 'reader-detail-preview-reading', [inset, 300, 365.7 - inset, 300 + height], [
      node('Column', '', [inset + 1, 301, 364.7 - inset, 299 + height], [
        node('Row', '', [42, 312, 323.7, 328]),
        node('Row', '', [42, 335, 323.7, 355]),
        ...(progress ? [node('Progress', 'reader-detail-reading-progress', [42, 362, 323.7, 366])] : []),
      ]),
    ]),
    node('Button', 'reader-detail-preview-latest:12', [latestInset, 427, 365.7 - latestInset, 427 + latestHeight]),
  ]);
}

test('book detail audits the source touch target and its compact painted row independently', () => {
  const source = (width, height, pillHeight) => auditDumpLayout(node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Button', 'reader-source-trigger:["src","book","detail-source"]', [273, 120, 273 + width, 120 + height],
      pillHeight ? [node('Row', 'reader-detail-source-pill', [273, 127, 273 + width, 127 + pillHeight])] : []),
  ]));
  const valid = source(63, 44, 30);
  assert.equal(valid.status, 'PASS');
  assert.equal(valid.matchedRuleCount, 2);
  for (const report of [source(63, 32, 30), source(38, 44, 30), source(63, 56, 30)]) {
    assert.deepEqual(report.violations.map(v => v.ruleId), ['bookDetail.inlineSourceTarget']);
  }
  for (const h of [0, 26, 40]) {
    assert.deepEqual(source(63, 44, h).violations.map(v => v.ruleId), ['bookDetail.inlineSourceButton']);
  }
});

test('book detail distinguishes the inset reading card with and without progress from latest chapter rows', () => {
  const audit = options => auditDumpLayout(node('Stack', 'root', [0, 0, 365.7, 809.1], [detailDirectory(options)]));
  for (const progress of [true, false]) {
    const result = audit({ progress });
    assert.equal(result.status, 'PASS');
    assert.ok(result.checks.some(c => c.id === 'bookDetail.readingCard' && c.actual.endsWith('(1)')));
    assert.ok(result.checks.some(c => c.id === 'bookDetail.chapterPreviewRows' && c.actual.endsWith('(1)')));
  }
  for (const options of [{ height: 44 }, { height: 67 }, { progress: false, height: 78 }, { inset: 16 }, { inset: 36 }]) {
    assert.deepEqual(audit(options).violations.map(v => v.ruleId), ['bookDetail.readingCard']);
  }
  for (const options of [{ latestHeight: 40 }, { latestHeight: 78 }, { latestInset: 29 }]) {
    assert.deepEqual(audit(options).violations.map(v => v.ruleId), ['bookDetail.chapterPreviewRows']);
  }
});

test('auditor excludes retained HitTestMode.None scenes and prioritizes active reading stage', () => {
  const retainedCommon = (children) => ({
    attributes: { type: '__Common__', id: '', text: '', hitTestBehavior: 'HitTestMode.None', bounds: '[0,0][1280,2832]' },
    children,
  });

  const readingWithRetainedDetail = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    retainedCommon([
      node('Button', 'reader-detail-primary-action', [188, 723.1, 238, 767.1]),
      node('Button', 'reader-detail-preview-latest:12', [0, 389.7, 291.1, 433.7]),
    ]),
    node('Stack', 'reader-reading-stage', [0, 0, 365.7, 809.1], []),
  ]);
  const readingAudit = auditDumpLayout(readingWithRetainedDetail, { source: 'reading-retained-detail.json' });
  assert.equal(readingAudit.screen, 'reading');
  assert.equal(readingAudit.status, 'UNSUPPORTED');
  assert.deepEqual(readingAudit.violations, []);

  const detailWithRetainedShelf = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    retainedCommon([
      node('Button', 'reader-bookshelf-view-list', [0, 200, 34, 234]),
    ]),
    {
      attributes: {
        type: 'Stack', id: 'reader-route-transition:reader-app-route-stack:downloads',
        text: '', hitTestBehavior: 'HitTestMode.None', bounds: '[0,0][1280,2832]',
      },
      children: [node('Row', 'reader-download:book-title:retained', [0, 200, 365.7, 290])],
    },
    {
      attributes: {
        type: 'Stack', id: 'reader-control-motion-dock',
        text: '', opacity: '0.000000', hitTestBehavior: 'HitTestMode.None', bounds: '[0,460][1280,2832]',
      },
      children: [node('Stack', 'reader-control-quick-content-surface', [0, 480, 300, 680])],
    },
    node('Button', 'reader-detail-primary-action', [188, 723.1, 238, 767.1]),
    detailDirectory(),
  ]);
  const detailAudit = auditDumpLayout(detailWithRetainedShelf, { source: 'detail-retained-shelf.json' });
  assert.equal(detailAudit.screen, 'bookDetail');
  assert.equal(detailAudit.status, 'PASS');
  assert.deepEqual(detailAudit.violations, []);
});

test('auditor flags missing reader-source-filter-block on source screen and empty ReaderSelect triggers', () => {
  const sourceWithoutFilterBlock = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('TextInput', 'reader-source-search', [16.0, 110.0, 349.7, 150.0]),
    node('List', 'reader-source-content', [16.0, 160.0, 349.7, 720.0], []),
    node('Button', 'source-back:1:import:footer', [186.0, 735.0, 349.7, 779.0]),
  ]);
  const missingFilterRes = auditDumpLayout(sourceWithoutFilterBlock, { source: 'source-no-filter.json' });
  assert.equal(missingFilterRes.screen, 'sourceManagement');
  assert.equal(missingFilterRes.status, 'FAIL');
  assert.ok(missingFilterRes.violations.some(v => v.ruleId === 'sourceManagement.filterBlockInset'));

  const blankSelectDump = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    {
      attributes: {
        type: 'Button', id: '', text: '', description: '已收起', accessibilityText: '',
        bounds: '[56,560][210,714]',
      },
      children: [node('Text', '', [20, 162, 20, 180], [], '')],
    },
  ]);
  const blankSelectRes = auditDumpLayout(blankSelectDump, { source: 'blank-select.json' });
  assert.equal(blankSelectRes.status, 'FAIL');
  assert.ok(blankSelectRes.violations.some(v => v.ruleId === 'structural.emptySelectTrigger'));

  const populatedSelectDump = node('Stack', 'root', [0, 0, 365.7, 809.1], [
    {
      attributes: {
        type: 'Button', id: '', text: '', description: '已收起', accessibilityText: '全部类型',
        bounds: '[56,560][392,714]',
      },
      children: [node('Text', '', [20, 162, 76, 180], [], '全部类型')],
    },
  ]);
  const populatedSelectRes = auditDumpLayout(populatedSelectDump, { source: 'populated-select.json' });
  assert.equal(populatedSelectRes.violations.some(v => v.ruleId === 'structural.emptySelectTrigger'), false);
});

function withAttributes(view, attributes) {
  return { ...view, attributes: { ...view.attributes, ...attributes } };
}

const controlBounds = [12, 460, 354, 790];
const controlContentBounds = [25, 485, 340, 677];

// The prototype's 78vp navigation row contains distinct 64vp buttons and 42vp circles.
function quickNavigation(navY = 694, navCircleOffset = 3.5) {
  return node('Row', '', [25, 687, 340, 765], [
    ['reader-control-entry-autoPage', 32],
    ['reader-control-entry-tts', 107],
    ['reader-control-entry-appearance', 182],
    ['reader-control-entry-settings', 257],
  ].map(([id, x]) => node('Button', id, [x, navY, x + 75, navY + 64], [
    node('Stack', '', [x + 16, navY + navCircleOffset, x + 58, navY + navCircleOffset + 42]),
  ])));
}

const strokeAttrs = { borderWidth: '1vp', borderColor: '#3DB4A697' };

function unifiedQuickModuleTree(module, {
  contentBounds = controlContentBounds,
  groupBounds = contentBounds,
  groupAttrs = strokeAttrs,
  groupChildren,
  scrollAttrs = {},
  extraDockChildren = [],
  includeNav = true,
  navY = 694,
  navCircleOffset = 3.5,
  outerDuplicate = false,
} = {}) {
  const [x1, y1, x2, y2] = groupBounds;
  const groupId = module === 'autoPage'
    ? 'reader-control-auto-page-content-group'
    : `reader-control-${module}-content-group`;
  const controls = module === 'autoPage'
    ? [
      ['reader-session-morph-quickAutoPage', 'reader-control-auto-page-transport-toggle', y1 + 1, y1 + 77],
      ['slider-row', 'reader-auto-speed-slider', y1 + 78, y1 + 136],
      ['timer-row', 'reader-control-auto-page-timer-cycle', y1 + 137, y2 - 1, 'reader-control-auto-page-more'],
    ]
    : module === 'tts'
      ? [
        ['reader-session-morph-quickTts', 'reader-control-tts-transport-toggle', y1 + 1, y1 + 77],
        ['slider-row', 'reader-control-tts-rate-slider', y1 + 78, y1 + 136],
        ['timer-row', 'reader-control-tts-timer-cycle', y1 + 137, y2 - 1, 'reader-control-tts-more-button'],
      ]
      : [];
  const defaultRows = controls.length > 0
    ? [node('Column', '', [x1 + 1, y1 + 1, x2 - 1, y2 - 1], [
      node('Stack', controls[0][0], [x1 + 1, controls[0][2], x2 - 1, controls[0][3]], [
        node('Button', controls[0][1], [x1 + 120, controls[0][2] + 16, x1 + 164, controls[0][2] + 60]),
      ]),
      node('Column', '', [x1 + 1, controls[1][2], x2 - 1, controls[1][3]], [
        node('Slider', controls[1][1], [x1 + 80, controls[1][2] + 12, x2 - 40, controls[1][2] + 46]),
      ]),
      node('Flex', '', [x1 + 1, controls[2][2], x2 - 1, controls[2][3]], [
        node('Button', controls[2][1], [x1 + 14, controls[2][2] + 12, x1 + 120, controls[2][3] - 12]),
        node('Button', controls[2][4], [x2 - 90, controls[2][2] + 12, x2 - 14, controls[2][3] - 12]),
      ]),
    ])]
    : [node('Column', '', [x1 + 1, y1 + 1, x2 - 1, y2 - 1], [
      node('Button', `reader-control-${module}-sample`, [x1 + 14, y1 + 12, x1 + 120, y1 + 56]),
    ])];
  const scroll = withAttributes(
    node('Scroll', `reader-control-module-${module}`, [x1 + 1, y1 + 1, x2 - 1, y2 - 1], groupChildren ?? defaultRows),
    scrollAttrs,
  );
  const group = withAttributes(node('Stack', groupId, groupBounds, [scroll]), groupAttrs);
  const hostBody = outerDuplicate
    ? withAttributes(node('Stack', '', contentBounds, [group]), strokeAttrs)
    : group;
  const navs = includeNav ? [quickNavigation(navY, navCircleOffset)] : [];
  const shell = withAttributes(node('Stack', 'reader-control-motion-shell', controlBounds, [
    withAttributes(node('Stack', '', controlBounds), { clip: 'true' }),
  ]), { clip: 'false', hitTestBehavior: 'HitTestMode.None' });
  const host = node('Stack', 'reader-control-content-host', contentBounds, [hostBody]);
  const clip = withAttributes(node('Stack', 'reader-control-motion-content-clip', contentBounds, [host]), { clip: 'true' });
  const grabber = node('Row', 'reader-control-island-grabber', [165, 470, 201, 474]);
  return node('Stack', 'root', [0, 0, 365.7, 809.1], [
    node('Stack', 'reader-control-motion-dock', controlBounds, [shell, clip, grabber, ...navs, ...extraDockChildren]),
  ]);
}

function layeredControl({
  secondary = false, direct = false, module = 'directory', children = [], alter = parts => parts,
  contentBounds = secondary || direct ? controlContentBounds : [25, 483, 340, 677],
} = {}) {
  const prefix = direct ? 'reader-control-direct-sheet' : 'reader-control-motion';
  const shell = withAttributes(node('Stack', `${prefix}-shell`, controlBounds, [
    withAttributes(node('Stack', '', controlBounds), { clip: 'true' }),
  ]), { clip: 'false', hitTestBehavior: 'HitTestMode.None' });
  const host = node('Stack', direct ? 'reader-control-direct-sheet-content-host' : 'reader-control-content-host',
    contentBounds, [
      node('Scroll', `reader-control-module-${secondary || direct ? module : 'home'}`,
        contentBounds, children),
    ]);
  const clip = withAttributes(node('Stack', `${prefix}-content-clip`, contentBounds, [host]), { clip: 'true' });
  const fill = withAttributes(node('Stack', 'reader-control-quick-content-surface', contentBounds),
    { hitTestBehavior: 'HitTestMode.None', enabled: 'false' });
  const grabber = node('Row', 'reader-control-island-grabber', [165, 470, 201, 474]);
  const dock = node('Stack', direct ? 'reader-control-direct-sheet-host' : 'reader-control-motion-dock',
    controlBounds, [...alter([shell, ...(secondary && !direct ? [fill] : []), clip, grabber]), ...(direct ? [] : [quickNavigation()])]);
  return node('Stack', 'root', [0, 0, 365.7, 809.1], [dock]);
}

function auditRule(result, id, passed) {
  assert.equal(result.checks.find(check => check.id === id)?.passed, passed, id);
  assert.equal(result.violations.some(violation => violation.ruleId === id), !passed, id);
}

test('control audit verifies two shell layers and active content with passive secondary fill', () => {
  const direct = auditDumpLayout(layeredControl({ direct: true }));
  auditRule(direct, 'readerControl.secondaryLayering', true);
  assert.equal(direct.status, 'PASS');

  const quick = auditDumpLayout(layeredControl({ secondary: true }));
  auditRule(quick, 'readerControl.secondaryLayering', true);
  assert.equal(quick.status, 'PASS');
  const full = auditDumpLayout(layeredControl({
    secondary: true,
    alter: ([shell, fill, clip, grabber]) => [shell,
      withAttributes(fill, { id: 'reader-control-full-content-surface', opacity: '1' }),
      withAttributes(clip, { id: 'reader-control-motion-full-content-clip' }), grabber],
  }));
  auditRule(full, 'readerControl.secondaryLayering', true);
  assert.equal(full.status, 'PASS');

  const home = auditDumpLayout(layeredControl({ children: [
    node('Column', 'reader-control-chapter-progress-card', [25, 570, 340, 678], [
      node('Row', 'reader-control-chapter-bookmark-lane', [25, 606, 340, 640]),
    ]),
  ] }));
  auditRule(home, 'readerControl.homeLayering', true);
  assert.equal(home.status, 'PASS');

  for (const alter of [
    ([, fill, clip, grabber]) => [fill, clip, grabber],
    ([shell, fill, clip, grabber]) => [withAttributes(shell, { clip: 'true' }), fill, clip, grabber],
    ([shell, fill, clip, grabber]) => [withAttributes(shell, { zIndex: '5' }), fill, clip, grabber],
    ([shell, fill, clip, grabber]) => [shell, clip, fill, grabber],
    ([shell, fill, clip, grabber]) => [shell,
      withAttributes(fill, { bounds: node('Stack', '', [25, 486, 26, 487]).attributes.bounds }), clip, grabber],
    ([shell, fill, clip, grabber]) => [shell,
      withAttributes(fill, { id: 'reader-control-full-content-surface',
        bounds: node('Stack', '', [25, 510, 340, 514]).attributes.bounds }),
      withAttributes(clip, { id: 'reader-control-motion-full-content-clip' }), grabber],
    ([shell, fill, clip, grabber]) => [shell, withAttributes(fill, { hitTestBehavior: 'HitTestMode.Default' }), clip, grabber],
    ([shell, fill, clip, grabber]) => [shell, fill, withAttributes(fill, { id: 'reader-control-full-content-surface' }), clip, grabber],
  ]) {
    const failed = auditDumpLayout(layeredControl({ secondary: true, alter }));
    auditRule(failed, 'readerControl.secondaryLayering', false);
    assert.equal(failed.status, 'FAIL');
  }
});

test('full fill layering requires settled frames rather than an estimate during expansion', () => {
  const audit = (bottom, opacity) => auditDumpLayout(layeredControl({
    secondary: true,
    contentBounds: [25, 511, 340, 715],
    alter: ([shell, fill, clip, grabber]) => [shell, withAttributes(fill, {
      id: 'reader-control-full-content-surface', opacity, bounds: node('Stack', '', [25, 511, 340, bottom]).attributes.bounds,
    }), withAttributes(clip, { id: 'reader-control-motion-full-content-clip' }), grabber],
  }));
  const rule = 'readerControl.secondaryLayering';
  for (const bottom of [715, 685, 555]) {
    const expanding = audit(bottom, '0.75');
    assert.deepEqual(expanding.pendingRules, [rule]);
    assert.equal(expanding.status, 'UNSUPPORTED');
    assert.equal(expanding.checks.some(check => check.id === rule), false);
  }
  const settled = audit(715, '1');
  assert.deepEqual(settled.pendingRules, []);
  auditRule(settled, rule, true);
  const truncated = audit(685, '1');
  assert.deepEqual(truncated.pendingRules, []);
  auditRule(truncated, rule, false);
  assert.equal(truncated.status, 'FAIL');
});

test('settled motion modules enforce their quick and full fill contracts', () => {
  const rule = 'readerControl.secondaryLayering';
  const withoutFill = ([shell, , clip, grabber]) => [shell, clip, grabber];
  const fullParts = ([shell, fill, clip, grabber], includeFill) => [
    shell,
    ...(includeFill ? [withAttributes(fill, { id: 'reader-control-full-content-surface' })] : []),
    withAttributes(clip, { id: 'reader-control-motion-full-content-clip' }), grabber,
  ];
  for (const module of ['directory', 'appearance', 'settings']) {
    const quick = auditDumpLayout(layeredControl({
      secondary: true, module, alter: module === 'directory' ? parts => parts : withoutFill,
    }));
    auditRule(quick, rule, true);
    const wrongQuick = auditDumpLayout(layeredControl({
      secondary: true, module, alter: module === 'directory' ? withoutFill : parts => parts,
    }));
    auditRule(wrongQuick, rule, false);
    const full = auditDumpLayout(layeredControl({ secondary: true, module, alter: parts => fullParts(parts, true) }));
    auditRule(full, rule, true);
    const missingFull = auditDumpLayout(layeredControl({ secondary: true, module, alter: parts => fullParts(parts, false) }));
    auditRule(missingFull, rule, false);
    assert.match(missingFull.violations.find(v => v.ruleId === rule).actual, /missing its content fill/);
  }
  for (const module of ['search', 'replace']) {
    const valid = auditDumpLayout(layeredControl({ secondary: true, module, alter: withoutFill }));
    auditRule(valid, rule, true);
    assert.equal(valid.status, 'PASS');
  }
  for (const module of ['autoPage', 'tts', 'appearance', 'settings']) {
    const valid = auditDumpLayout(unifiedQuickModuleTree(module));
    auditRule(valid, rule, true);
    auditRule(valid, 'readerControl.quickContentGroup', true);
    auditRule(valid, 'readerControl.quickToDockDeadGap', true);
    assert.equal(valid.status, 'PASS', module);
  }
  const directAppearance = auditDumpLayout(layeredControl({ direct: true, module: 'appearance' }));
  auditRule(directAppearance, rule, true);
  assert.equal(directAppearance.status, 'PASS');
});

test('R6 legacy 204vp-host / 180vp-inner-TTS-group fixture MUST FAIL instead of passing', () => {
  const withoutFill = ([shell, , clip, grabber]) => [shell, clip, grabber];
  const r6LegacyTts = auditDumpLayout(layeredControl({
    secondary: true,
    module: 'tts',
    contentBounds: [25, 486, 340, 690],
    children: [withAttributes(node('Column', 'reader-control-tts-content-group', [25, 500, 340, 680], [
      node('Row', 'reader-control-tts-row-transport', [25, 500, 340, 560]),
      node('Row', 'reader-control-tts-row-rate', [25, 560, 340, 620]),
      node('Row', 'reader-control-tts-row-timer', [25, 620, 340, 680]),
    ]), { borderWidth: '1.00vp', borderColor: '#22000000' })],
    alter: withoutFill,
  }));
  assert.equal(r6LegacyTts.status, 'FAIL');
  auditRule(r6LegacyTts, 'readerControl.quickContentGroup', false);
  auditRule(r6LegacyTts, 'readerControl.quickToDockDeadGap', false);
});

test('real R6 1280x2832 docks fail prototype geometry independently of missing stroke evidence', () => {
  const px = (type, id, b, children = [], extra = {}) => ({
    attributes: { type, id, bounds: b, origBounds: b, hashcode: 'r6:1', ...extra },
    children,
  });
  const realR6Dump = (moduleNode, { includeClipContentHostBounds = '[92,1684][1190,2363]' } = {}) => px('Stack', 'root', '[0,0][1280,2832]', [
    px('Stack', 'reader-control-motion-dock', '[46,1579][1235,2734]', [
      px('Stack', 'reader-control-motion-shell', '[46,1579][1235,2734]', [
        px('Stack', '', '[46,1579][1235,2734]', [], { clip: 'true' }),
      ], { clip: 'false', hitTestBehavior: 'HitTestMode.None' }),
      px('Stack', 'reader-control-motion-content-clip', includeClipContentHostBounds, [
        px('Stack', 'reader-control-content-host', includeClipContentHostBounds, [moduleNode]),
      ], { clip: 'true' }),
      px('Row', 'reader-control-island-grabber', '[578,1618][704,1632]'),
      px('Row', '', '[92,2416][1190,2689]', [
        ['reader-control-entry-autoPage', 113, 377, 172, 319],
        ['reader-control-entry-tts', 377, 641, 436, 583],
        ['reader-control-entry-appearance', 641, 905, 700, 847],
        ['reader-control-entry-settings', 905, 1169, 964, 1111],
      ].map(([id, x1, x2, cx1, cx2]) => px('Button', String(id), `[${x1},2416][${x2},2689]`, [
        px('Stack', '', `[${cx1},2448][${cx2},2595]`),
      ]))),
    ]),
  ]);

  const homeAudit = auditDumpLayout(realR6Dump(
    px('Scroll', 'reader-control-module-home', '[92,1684][1022,2363]', [
      px('Column', 'reader-control-chapter-progress-card', '[92,1985][1022,2363]', [
        px('Row', 'reader-control-chapter-bookmark-lane', '[95,2115][1019,2234]'),
      ]),
    ]),
    { includeClipContentHostBounds: '[92,1684][1022,2363]' },
  ), { density: 3.5, fontScale: 1 });
  assert.equal(homeAudit.status, 'FAIL');
  auditRule(homeAudit, 'readerControl.homeLayering', true);
  auditRule(homeAudit, 'readerControl.quickToDockDeadGap', false);

  const appearanceAudit = auditDumpLayout(realR6Dump(
    px('Stack', '', '[92,1684][1190,2363]', [
      px('Scroll', 'reader-control-module-appearance', '[98,1690][1184,2357]', [
        px('Button', 'reader-control-appearance-more', '[853,1721][1142,1833]'),
      ]),
    ]),
  ), { density: 3.5, fontScale: 1 });
  assert.equal(appearanceAudit.status, 'FAIL');
  assert.deepEqual(appearanceAudit.violations.map(v => v.ruleId), ['readerControl.quickToDockDeadGap']);
  assert.deepEqual(appearanceAudit.pendingRules, ['readerControl.quickContentGroup.stroke']);
  assert.equal(appearanceAudit.checks.find(c => c.id === 'readerControl.quickContentGroup')?.verification, 'UNVERIFIED');
  auditRule(appearanceAudit, 'readerControl.quickToDockDeadGap', false);

  // Markdown / HTML renderers must label unverified stroke checks as UNVERIFIED (never PASS).
  const md = renderLayoutAuditMarkdown([appearanceAudit]);
  assert.match(md, /\| `readerControl\.quickContentGroup` \|.*\| UNVERIFIED \|/);
  assert.doesNotMatch(md, /\| `readerControl\.quickContentGroup` \|.*\| PASS \|/);
  const auditHtml = renderLayoutAuditHtml([appearanceAudit]);
  assert.match(auditHtml, /class="pending".*>UNVERIFIED<\/td>/);
  assert.match(auditHtml, /tr\.pending td/);

  for (const [id, groupId, playbackId, sliderId, timerId, moreId] of [
    ['reader-control-module-autoPage', 'reader-control-auto-page-content-group',
      'reader-control-auto-page-transport-toggle', 'reader-auto-speed-slider',
      'reader-control-auto-page-timer-cycle', 'reader-control-auto-page-more'],
    ['reader-control-module-tts', 'reader-control-tts-content-group',
      'reader-control-tts-transport-toggle', 'reader-control-tts-rate-slider',
      'reader-control-tts-timer-cycle', 'reader-control-tts-more-button'],
  ]) {
    // J10 motion-05/23 and J9 seek-01/24 already have a correctly owned frame.
    // The old 15.1vp gap and 78vp buttons still fail even with all three rows inside.
    const tts = id === 'reader-control-module-tts';
    const measured = auditDumpLayout(realR6Dump(
      px('Stack', groupId, '[92,1684][1190,2363]', [
        px('Scroll', id, '[95,1687][1187,2360]', [
          px('Column', '', '[95,1687][1187,2359]', [
            px('Button', playbackId, '[715,1743][869,1897]'),
            px('Slider', sliderId, tts ? '[400,1996][949,2115]' : '[400,1996][956,2115]'),
            px('Stack', '', '[95,2158][1187,2359]', [
              px('Flex', '', '[95,2175][1187,2342]', [
                px('Button', timerId, tts ? '[137,2206][658,2311]' : '[137,2206][607,2311]'),
                px('Button', moreId, tts ? '[837,2206][1145,2311]' : '[877,2206][1145,2311]'),
              ]),
            ]),
          ]),
        ]),
      ]),
    ), { density: 3.5, fontScale: 1 });
    auditRule(measured, 'readerControl.quickContentGroup', true);
    assert.deepEqual(measured.pendingRules, ['readerControl.quickContentGroup.stroke']);
    assert.deepEqual(measured.violations.map(v => v.ruleId), ['readerControl.quickToDockDeadGap']);
    assert.equal(measured.status, 'FAIL', id);

    const failed = auditDumpLayout(realR6Dump(
      px('Column', id, '[92,1684][1190,2363]', [
        px('Scroll', '', '[92,1684][1190,2363]', [
          px('Column', groupId, '[92,1684][1190,2324]', [
            px('Button', playbackId, '[718,1743][872,1897]'),
            px('Slider', sliderId, '[400,1983][956,2102]'),
            px('Flex', '', '[95,2132][1187,2321]', [
              px('Button', timerId, '[137,2163][607,2268]'),
              px('Button', moreId, '[877,2163][1145,2268]'),
            ]),
          ]),
        ]),
      ]),
    ), { density: 3.5, fontScale: 1 });
    assert.equal(failed.status, 'FAIL', id);
    auditRule(failed, 'readerControl.quickContentGroup', false);
    auditRule(failed, 'readerControl.quickToDockDeadGap', false);
  }
});

function quickControl(tree, id) {
  if (tree.attributes.id === id) return tree;
  for (const child of tree.children) {
    const found = quickControl(child, id);
    if (found) return found;
  }
}

for (const module of ['tts', 'autoPage']) {
  test(`quick ${module} rejects a clipped action even if the rest of the timer row fits`, () => {
    const tree = unifiedQuickModuleTree(module);
    const timer = quickControl(tree, module === 'tts'
      ? 'reader-control-tts-timer-cycle' : 'reader-control-auto-page-timer-cycle');
    timer.attributes.origBounds = timer.attributes.bounds;
    timer.attributes.bounds = node('Button', '', [39, 635, 145, 642]).attributes.bounds;
    auditRule(auditDumpLayout(tree), 'readerControl.quickContentGroup', false);
  });

  test(`quick ${module} rejects a slider that overlaps the timer`, () => {
    const tree = unifiedQuickModuleTree(module);
    const slider = quickControl(tree, module === 'tts' ? 'reader-control-tts-rate-slider' : 'reader-auto-speed-slider');
    slider.attributes.bounds = node('Slider', '', [105, 630, 300, 664]).attributes.bounds;
    auditRule(auditDumpLayout(tree), 'readerControl.quickContentGroup', false);
  });
}

test('prototype quick dock separates slot, navigation host, all four touch targets and the visible circles', () => {
  const rule = 'readerControl.quickToDockDeadGap';
  const missingStroke = auditDumpLayout(unifiedQuickModuleTree('appearance', {
    groupAttrs: { hashcode: 'r6:1', origBounds: node('Stack', '', controlContentBounds).attributes.bounds },
  }));
  auditRule(missingStroke, rule, true);
  assert.deepEqual(missingStroke.violations, []);
  assert.deepEqual(missingStroke.pendingRules, ['readerControl.quickContentGroup.stroke']);
  assert.equal(missingStroke.status, 'UNSUPPORTED');

  // Preserve the apparent gap while shifting every layer together or just shortening the slot.
  auditRule(auditDumpLayout(unifiedQuickModuleTree('autoPage', { contentBounds: [25, 490, 340, 677] })), rule, false);
  // The visible outline can be shorter than the clip while still falling inside the old 2vp slack.
  auditRule(auditDumpLayout(unifiedQuickModuleTree('tts', { groupBounds: [25, 485, 340, 675] })), rule, false);
  const shifted = unifiedQuickModuleTree('tts', { contentBounds: [25, 490, 340, 682], navY: 699 });
  quickControl(shifted, 'reader-control-motion-dock').children.at(-1).attributes.bounds =
    node('Row', '', [25, 692, 340, 770]).attributes.bounds;
  auditRule(auditDumpLayout(shifted), rule, false);

  for (const [target, fault] of [
    ['navigation', [25, 692, 340, 770]], // container drifts, buttons keep their correct position
    ['navigation', [25, 687, 340, 760]],
    ['button', [257, 694, 332, 765]], // only the last touch target grows
    ['button', [257, 692, 332, 756]], // old 15vp touch gap within the old 2vp tolerance
    ['circle', [273, 697.5, 311, 735.5]],
  ]) {
    const tree = unifiedQuickModuleTree('settings');
    const button = quickControl(tree, 'reader-control-entry-settings');
    const view = target === 'navigation' ? quickControl(tree, 'reader-control-motion-dock').children.at(-1)
      : target === 'button' ? button : button.children[0];
    view.attributes.bounds = node('', '', fault).attributes.bounds;
    auditRule(auditDumpLayout(tree), rule, false);
  }
  // Aligned circles can still all be too low.
  auditRule(auditDumpLayout(unifiedQuickModuleTree('appearance', { navCircleOffset: 9 })), rule, false);
  const noHost = unifiedQuickModuleTree('autoPage');
  const dock = quickControl(noHost, 'reader-control-motion-dock');
  const navigation = dock.children.pop();
  dock.children.push(...navigation.children);
  auditRule(auditDumpLayout(noHost), rule, false);
});

function resizeQuickDock(tree, dockTop, viewportTop) {
  tree.attributes.bounds = node('Stack', '', [0, viewportTop, 365.7, 810]).attributes.bounds;
  const dock = quickControl(tree, 'reader-control-motion-dock');
  const shell = quickControl(tree, 'reader-control-motion-shell');
  dock.attributes.bounds = node('Stack', '', [12, dockTop, 354, 790]).attributes.bounds;
  shell.attributes.bounds = shell.children[0].attributes.bounds = dock.attributes.bounds;
  quickControl(tree, 'reader-control-island-grabber').attributes.bounds =
    node('Row', '', [165, dockTop + 11, 201, dockTop + 15]).attributes.bounds;
  return dock.children.at(-1);
}

test('scaled quick navigation has four aligned, centered touch targets even when the circles still fit', () => {
  const rule = 'readerControl.quickToDockDeadGap';
  const tree = unifiedQuickModuleTree('appearance', { navY: 687, navCircleOffset: 4 });
  const navigation = quickControl(tree, 'reader-control-motion-dock').children.at(-1);
  const audit = () => auditDumpLayout(tree, { fontScale: 2 });
  for (const [i, button] of navigation.children.entries()) {
    button.attributes.bounds = node('Button', '', [32 + i * 75, 687, 107 + i * 75, 765]).attributes.bounds;
  }
  assert.equal(audit().status, 'PASS');
  navigation.attributes.bounds = node('Row', '', [25, 683, 340, 765]).attributes.bounds;
  auditRule(audit(), rule, false);
  navigation.attributes.bounds = node('Row', '', [25, 687, 340, 765]).attributes.bounds;
  for (const [top, bottom] of [[687, 770], [691, 744], [691, 761], [687, 757]]) {
    navigation.children[3].attributes.bounds = node('Button', '', [257, top, 332, bottom]).attributes.bounds;
    auditRule(audit(), rule, false);
  }

  const all = (top, bottom) => {
    const panel = unifiedQuickModuleTree('settings', { navY: top });
    const row = quickControl(panel, 'reader-control-motion-dock').children.at(-1);
    for (const [i, button] of row.children.entries()) {
      button.attributes.bounds = node('Button', '', [32 + i * 75, top, 107 + i * 75, bottom]).attributes.bounds;
    }
    return auditDumpLayout(panel, { fontScale: 1.6 });
  };
  auditRule(all(690, 762), rule, true); // all 72vp, centered at 726vp
  auditRule(all(688, 760), rule, false); // same height but off center
  auditRule(all(696, 756), rule, false); // all aligned but only 60vp high
  auditRule(all(694, 757), rule, false); // 63vp after pixel rounding
});

test('a 327vp dock on an ordinary viewport cannot opt out of the 330vp budget', () => {
  for (const slotTop of [485, 488]) {
    const tree = unifiedQuickModuleTree('autoPage', { contentBounds: [25, slotTop, 340, 677] });
    resizeQuickDock(tree, 463, 1);
    auditRule(auditDumpLayout(tree), 'readerControl.quickToDockDeadGap', false);
  }
});

test('short windows consume the available height while retaining the fixed navigation geometry at 1x', () => {
  const rule = 'readerControl.quickToDockDeadGap';
  // 436vp viewport minus the 88vp top lane and 20vp bottom inset leaves 328vp.
  // A taller measured top bar takes priority over the minimum lane.
  for (const [dockTop, viewportTop, barBottom] of [[462, 374, 0], [515, 427, 0], [462, 350, 454]]) {
    const tree = unifiedQuickModuleTree('appearance', { contentBounds: [25, dockTop + 25, 340, 677] });
    const navigation = resizeQuickDock(tree, dockTop, viewportTop);
    if (barBottom) tree.children.push(node('Stack', 'reader-control-motion-topbar', [12, barBottom - 54, 354, barBottom]));
    const valid = auditDumpLayout(tree);
    assert.equal(valid.status, 'PASS', JSON.stringify(valid.violations));
    auditRule(valid, rule, true);

    const content = quickControl(tree, 'reader-control-motion-content-clip');
    const slot = content.attributes.bounds;
    content.attributes.bounds = node('Stack', '', [25, dockTop + 28, 340, 677]).attributes.bounds;
    auditRule(auditDumpLayout(tree), rule, false);
    content.attributes.bounds = slot;

    const button = navigation.children[3];
    const original = button.attributes.bounds;
    for (const [top, bottom] of [[691, 744], [687, 765], [694, 755], [696, 760]]) {
      button.attributes.bounds = node('Button', '', [257, top, 332, bottom]).attributes.bounds;
      auditRule(auditDumpLayout(tree), rule, false);
    }
    button.attributes.bounds = original;
    navigation.attributes.bounds = node('Row', '', [25, 683, 340, 765]).attributes.bounds;
    auditRule(auditDumpLayout(tree), rule, false);
    navigation.attributes.bounds = node('Row', '', [25, 687, 340, 765]).attributes.bounds;
    for (const [i, btn] of navigation.children.entries()) {
      btn.children[0].attributes.bounds = node('Stack', '', [48 + i * 75, 701, 90 + i * 75, 743]).attributes.bounds;
    }
    auditRule(auditDumpLayout(tree), rule, false); // all four circles remain aligned but too low
  }
});

test('a single misplaced navigation button cannot hide behind the other three', () => {
  const tree = unifiedQuickModuleTree('autoPage');
  const button = quickControl(tree, 'reader-control-entry-tts');
  button.attributes.bounds = node('Button', '', [107, 715, 182, 779]).attributes.bounds;
  button.children[0].attributes.bounds = node('Stack', '', [123, 724, 165, 766]).attributes.bounds;
  auditRule(auditDumpLayout(tree), 'readerControl.quickToDockDeadGap', false);
});

test('single-fault quick control panel counterexamples all FAIL and equivalent refactored layout PASSes', () => {
  // 1. Bottom lifted 40vp (leaving dead void above nav)
  const lifted40 = auditDumpLayout(unifiedQuickModuleTree('autoPage', { groupBounds: [25, 485, 340, 637] }));
  auditRule(lifted40, 'readerControl.quickContentGroup', false);
  auditRule(lifted40, 'readerControl.quickToDockDeadGap', false);
  assert.match(lifted40.violations.find(v => v.ruleId === 'readerControl.quickToDockDeadGap').actual, /lifted above slot by 40vp/);

  // 2. Nav moved down (gap > 26vp)
  auditRule(auditDumpLayout(unifiedQuickModuleTree('autoPage', { navY: 715 })), 'readerControl.quickToDockDeadGap', false);
  const navMovedDown = auditDumpLayout(unifiedQuickModuleTree('autoPage', { navY: 722 }));
  auditRule(navMovedDown, 'readerControl.quickToDockDeadGap', false);
  assert.match(navMovedDown.violations.find(v => v.ruleId === 'readerControl.quickToDockDeadGap').actual, /> 26vp/);

  // 3. Frame overlaps nav
  const overlapNav = auditDumpLayout(unifiedQuickModuleTree('autoPage', { navY: 662 }));
  auditRule(overlapNav, 'readerControl.quickToDockDeadGap', false);
  assert.match(overlapNav.violations.find(v => v.ruleId === 'readerControl.quickToDockDeadGap').actual, /overlaps nav/);

  // 4. Slot correct (192vp) but inner frame height insufficient (172vp)
  const shortInnerFrame = auditDumpLayout(unifiedQuickModuleTree('tts', { groupBounds: [25, 485, 340, 657] }));
  auditRule(shortInnerFrame, 'readerControl.quickContentGroup', false);
  auditRule(shortInnerFrame, 'readerControl.quickToDockDeadGap', false);
  assert.match(shortInnerFrame.violations.find(v => v.ruleId === 'readerControl.quickToDockDeadGap').actual, /lifted above slot by 20vp/);

  // 5. Three separate inner row borders
  const threeBorders = auditDumpLayout(unifiedQuickModuleTree('autoPage', {
    groupChildren: [node('Column', '', [26, 487, 339, 676], [
      withAttributes(node('Stack', 'reader-session-morph-quickAutoPage', [26, 487, 339, 563], [
        node('Button', 'reader-control-auto-page-transport-toggle', [145, 503, 189, 547]),
      ]), strokeAttrs),
      withAttributes(node('Column', '', [26, 564, 339, 622], [
        node('Slider', 'reader-auto-speed-slider', [105, 576, 300, 610]),
      ]), strokeAttrs),
      withAttributes(node('Flex', '', [26, 623, 339, 676], [
        node('Button', 'reader-control-auto-page-timer-cycle', [39, 629, 145, 671]),
        node('Button', 'reader-control-auto-page-more', [250, 629, 326, 671]),
      ]), strokeAttrs),
    ])],
  }));
  auditRule(threeBorders, 'readerControl.quickContentGroup', false);
  assert.match(threeBorders.violations.find(v => v.ruleId === 'readerControl.quickContentGroup').actual, /separate inner row borders/);

  // 6. Zero closed borders (zero width, transparent hex4, object BorderStyle.None, empty color)
  for (const attrs of [
    { borderWidth: '0vp', borderColor: '#00000000' },
    { borderWidth: '1vp', borderColor: '#0000' },
    { borderWidth: '1vp', borderColor: 'rgba(0, 0, 0, 0)' },
    { borderWidth: '1vp', borderColor: { top: '#333', right: '#333', bottom: 'transparent', left: '#333' } },
    { borderWidth: '1vp', borderColor: '#333', borderStyle: { top: 'Solid', right: 'Solid', bottom: 'None', left: 'Solid' } },
    { borderWidth: '1vp' },
  ]) {
    const noBorder = auditDumpLayout(unifiedQuickModuleTree('autoPage', { groupAttrs: attrs }));
    auditRule(noBorder, 'readerControl.quickContentGroup', false);
    assert.match(noBorder.violations.find(v => v.ruleId === 'readerControl.quickContentGroup').actual, /missing a visible closed border/);
  }
  const shorthandValid = auditDumpLayout(unifiedQuickModuleTree('autoPage', {
    groupAttrs: { border: { width: '.5vp', color: '#3DB4A697', style: 'BorderStyle.Solid' } },
  }));
  assert.equal(shorthandValid.status, 'PASS');

  // 7. Two duplicate outer closed borders
  const dupOuter = auditDumpLayout(unifiedQuickModuleTree('tts', { outerDuplicate: true }));
  auditRule(dupOuter, 'readerControl.quickContentGroup', false);
  assert.match(dupOuter.violations.find(v => v.ruleId === 'readerControl.quickContentGroup').actual, /duplicate outer closed border/);

  // 8. Empty frame without business rows
  const emptyFrame = auditDumpLayout(unifiedQuickModuleTree('autoPage', { groupChildren: [] }));
  auditRule(emptyFrame, 'readerControl.quickContentGroup', false);
  assert.match(emptyFrame.violations.find(v => v.ruleId === 'readerControl.quickContentGroup').actual, /missing required playback/);

  // 9. One row detached outside frame
  const rowOutside = auditDumpLayout(unifiedQuickModuleTree('autoPage', {
    groupChildren: [node('Column', '', [26, 487, 339, 622], [
      node('Stack', 'reader-session-morph-quickAutoPage', [26, 487, 339, 563], [
        node('Button', 'reader-control-auto-page-transport-toggle', [145, 503, 189, 547]),
      ]),
      node('Slider', 'reader-auto-speed-slider', [105, 576, 300, 610]),
    ])],
    extraDockChildren: [
      node('Button', 'reader-control-auto-page-timer-cycle', [39, 629, 145, 671]),
      node('Button', 'reader-control-auto-page-more', [250, 629, 326, 671]),
    ],
  }));
  auditRule(rowOutside, 'readerControl.quickContentGroup', false);
  assert.match(rowOutside.violations.find(v => v.ruleId === 'readerControl.quickContentGroup').actual, /detached outside/);

  // 10. Nav wrapped inside business frame
  const navInsideFrame = auditDumpLayout(unifiedQuickModuleTree('autoPage', {
    includeNav: false,
    groupChildren: [node('Column', '', [26, 487, 339, 676], [
      node('Button', 'reader-control-auto-page-transport-toggle', [145, 503, 189, 547]),
      node('Slider', 'reader-auto-speed-slider', [105, 576, 300, 610]),
      node('Button', 'reader-control-auto-page-timer-cycle', [39, 629, 145, 671]),
      node('Button', 'reader-control-auto-page-more', [250, 629, 326, 671]),
      node('Button', 'reader-control-entry-autoPage', [32, 640, 107, 688]),
      node('Button', 'reader-control-entry-tts', [107, 640, 182, 688]),
      node('Button', 'reader-control-entry-appearance', [182, 640, 257, 688]),
      node('Button', 'reader-control-entry-settings', [257, 640, 332, 688]),
    ])],
  }));
  auditRule(navInsideFrame, 'readerControl.quickContentGroup', false);
  assert.match(navInsideFrame.violations.find(v => v.ruleId === 'readerControl.quickContentGroup').actual, /must not enclose bottom navigation/);

  // 11. Frame height correct (192vp) but all slack dumped below row 3 (with wrapper AND direct children without wrapper)
  const slackAtBottom = auditDumpLayout(unifiedQuickModuleTree('autoPage', {
    groupChildren: [node('Column', '', [26, 487, 339, 669], [
      node('Stack', 'reader-session-morph-quickAutoPage', [26, 487, 339, 563], [
        node('Button', 'reader-control-auto-page-transport-toggle', [145, 503, 189, 547]),
      ]),
      node('Slider', 'reader-auto-speed-slider', [105, 576, 300, 610]),
      node('Flex', '', [26, 615, 339, 669], [
        node('Button', 'reader-control-auto-page-timer-cycle', [39, 622, 145, 660]),
        node('Button', 'reader-control-auto-page-more', [250, 622, 326, 660]),
      ]),
    ])],
  }));
  auditRule(slackAtBottom, 'readerControl.quickContentGroup', false);
  assert.match(slackAtBottom.violations.find(v => v.ruleId === 'readerControl.quickContentGroup').actual, /dead bottom slack/);

  const slackWithoutRow3Wrapper = auditDumpLayout(unifiedQuickModuleTree('autoPage', {
    groupChildren: [node('Column', '', [26, 487, 339, 676], [
      node('Button', 'reader-control-auto-page-transport-toggle', [145, 503, 189, 547]),
      node('Slider', 'reader-auto-speed-slider', [105, 576, 300, 610]),
      node('Button', 'reader-control-auto-page-timer-cycle', [39, 615, 145, 651]),
      node('Button', 'reader-control-auto-page-more', [250, 615, 326, 651]),
    ])],
  }));
  auditRule(slackWithoutRow3Wrapper, 'readerControl.quickContentGroup', false);
  assert.match(slackWithoutRow3Wrapper.violations.find(v => v.ruleId === 'readerControl.quickContentGroup').actual, /excessive empty space/);

  const unbalancedRow3Pad = auditDumpLayout(unifiedQuickModuleTree('autoPage', {
    groupChildren: [node('Column', '', [26, 487, 339, 676], [
      node('Stack', 'reader-session-morph-quickAutoPage', [26, 487, 339, 563], [
        node('Button', 'reader-control-auto-page-transport-toggle', [145, 503, 189, 547]),
      ]),
      node('Slider', 'reader-auto-speed-slider', [105, 576, 300, 610]),
      node('Flex', '', [26, 615, 339, 676], [
        node('Button', 'reader-control-auto-page-timer-cycle', [39, 619, 145, 657]),
        node('Button', 'reader-control-auto-page-more', [250, 619, 326, 657]),
      ]),
    ])],
  }));
  auditRule(unbalancedRow3Pad, 'readerControl.quickContentGroup', false);
  assert.match(unbalancedRow3Pad.violations.find(v => v.ruleId === 'readerControl.quickContentGroup').actual, /unbalanced bottom padding/);

  // 12. Large-font overflow with non-scrollable Scroll (last row unreachable), and quickToDockDeadGap stays active at 2.0x and >=600vp
  const unreachableLargeFont = auditDumpLayout(unifiedQuickModuleTree('tts', {
    scrollAttrs: { scrollable: 'false' },
    groupChildren: [node('Column', '', [26, 487, 339, 760], [
      node('Stack', 'reader-session-morph-quickTts', [26, 487, 339, 580], [
        node('Button', 'reader-control-tts-transport-toggle', [145, 503, 189, 547]),
      ]),
      node('Slider', 'reader-control-tts-rate-slider', [105, 595, 300, 645]),
      node('Flex', '', [26, 660, 339, 760], [
        node('Button', 'reader-control-tts-timer-cycle', [39, 680, 145, 730]),
        node('Button', 'reader-control-tts-more-button', [250, 680, 326, 730]),
      ]),
    ])],
  }), { fontScale: 2.0 });
  auditRule(unreachableLargeFont, 'readerControl.quickContentGroup', false);
  assert.match(unreachableLargeFont.violations.find(v => v.ruleId === 'readerControl.quickContentGroup').actual, /non-scrollable/);

  const largeFontGapFail = auditDumpLayout(unifiedQuickModuleTree('autoPage', { navY: 722 }), { fontScale: 2.0 });
  auditRule(largeFontGapFail, 'readerControl.quickToDockDeadGap', false);
  const wideWindowGapFail = auditDumpLayout(
    withAttributes(unifiedQuickModuleTree('autoPage', { navY: 722 }), { bounds: node('Stack', '', [0, 0, 720, 900]).attributes.bounds }),
    { fontScale: 1.0 },
  );
  auditRule(wideWindowGapFail, 'readerControl.quickToDockDeadGap', false);

  // 13. Nav visible circle escapes its touch button bounds, or circles are missing
  const circleEscaped = auditDumpLayout(unifiedQuickModuleTree('autoPage', { navCircleOffset: 30 }));
  auditRule(circleEscaped, 'readerControl.quickToDockDeadGap', false);
  assert.match(circleEscaped.violations.find(v => v.ruleId === 'readerControl.quickToDockDeadGap').actual, /escapes its touch button/);

  const missingCircles = auditDumpLayout(unifiedQuickModuleTree('autoPage', {
    includeNav: false,
    extraDockChildren: [
      ['reader-control-entry-autoPage', 32],
      ['reader-control-entry-tts', 107],
      ['reader-control-entry-appearance', 182],
      ['reader-control-entry-settings', 257],
    ].map(([id, x]) => node('Button', String(id), [Number(x), 705, Number(x) + 75, 769])),
  }));
  auditRule(missingCircles, 'readerControl.quickToDockDeadGap', false);
  assert.match(missingCircles.violations.find(v => v.ruleId === 'readerControl.quickToDockDeadGap').actual, /only 0\/4 nav buttons/);

  // Duplicate nav buttons and ambiguous active modules must FAIL
  const dupNav = auditDumpLayout(unifiedQuickModuleTree('autoPage', {
    extraDockChildren: [node('Button', 'reader-control-entry-autoPage', [32, 705, 107, 769], [node('Stack', '', [48, 714, 90, 756])])],
  }));
  auditRule(dupNav, 'readerControl.quickToDockDeadGap', false);
  assert.match(dupNav.violations.find(v => v.ruleId === 'readerControl.quickToDockDeadGap').actual, /duplicate bottom navigation/);

  const twoModules = auditDumpLayout(unifiedQuickModuleTree('autoPage', {
    extraDockChildren: [node('Scroll', 'reader-control-module-tts', [25, 486, 340, 690])],
  }));
  auditRule(twoModules, 'readerControl.quickToDockDeadGap', false);
  assert.match(twoModules.violations.find(v => v.ruleId === 'readerControl.quickToDockDeadGap').actual, /expected 1 active control module/);

  // Malformed origBounds must not crash with TypeError
  const malformedOrig = auditDumpLayout(unifiedQuickModuleTree('autoPage', {
    groupChildren: [node('Column', '', [26, 487, 339, 676], [
      node('Stack', 'reader-session-morph-quickAutoPage', [26, 487, 339, 563], [
        withAttributes(node('Button', 'reader-control-auto-page-transport-toggle', [145, 503, 189, 547]), { origBounds: '' }),
      ]),
      node('Slider', 'reader-auto-speed-slider', [105, 576, 300, 610]),
      node('Flex', '', [26, 615, 339, 676], [
        node('Button', 'reader-control-auto-page-timer-cycle', [39, 624, 145, 667]),
        node('Button', 'reader-control-auto-page-more', [250, 624, 326, 667]),
      ]),
    ])],
  }));
  assert.equal(malformedOrig.status, 'PASS');

  // 14. Frame / nav drift & duplicate key IDs when internal content scrolls (positive unchanged tree is stable)
  const beforeScroll = unifiedQuickModuleTree('autoPage');
  assert.equal(treesStructurallyStable(beforeScroll, beforeScroll).stable, true);
  const afterScrollDriftedNav = unifiedQuickModuleTree('autoPage', { navY: 716 });
  const navDrift = treesStructurallyStable(beforeScroll, afterScrollDriftedNav);
  assert.equal(navDrift.stable, false);
  assert.ok(navDrift.drifts.some(d => d.includes('reader-control-entry-autoPage')));
  const afterScrollDriftedGroup = unifiedQuickModuleTree('autoPage', { groupBounds: [25, 476, 340, 680] });
  const groupDrift = treesStructurallyStable(beforeScroll, afterScrollDriftedGroup);
  assert.equal(groupDrift.stable, false);
  assert.ok(groupDrift.drifts.some(d => d.includes('reader-control-auto-page-content-group')));
  const afterScrollDupNav = unifiedQuickModuleTree('autoPage', {
    extraDockChildren: [node('Button', 'reader-control-entry-autoPage', [32, 705, 107, 769])],
  });
  assert.equal(treesStructurallyStable(beforeScroll, afterScrollDupNav).stable, false);

  // 15. Equivalent refactored structures (both appearance and 3-row autoPage with extra wrapper) still PASS
  const equivalentAppearance = auditDumpLayout(unifiedQuickModuleTree('appearance', {
    groupChildren: [node('Column', '', [26, 487, 339, 676], [
      node('Row', '', [39, 500, 326, 550], [
        node('Button', 'reader-control-appearance-more', [230, 505, 320, 545]),
      ]),
    ])],
  }));
  assert.equal(equivalentAppearance.status, 'PASS');

  const equivalentAutoPage = auditDumpLayout(unifiedQuickModuleTree('autoPage', {
    groupChildren: [node('Column', '', [26, 487, 339, 676], [
      node('Column', '', [26, 487, 339, 563], [
        node('Stack', 'reader-session-morph-quickAutoPage', [26, 487, 339, 563], [
          node('Button', 'reader-control-auto-page-transport-toggle', [145, 503, 189, 547]),
        ]),
      ]),
      node('Row', '', [26, 564, 339, 622], [
        node('Slider', 'reader-auto-speed-slider', [105, 576, 300, 610]),
      ]),
      node('Row', '', [26, 623, 339, 676], [
        node('Button', 'reader-control-auto-page-timer-cycle', [39, 629, 145, 671]),
        node('Button', 'reader-control-auto-page-more', [250, 629, 326, 671]),
      ]),
    ])],
  }));
  assert.equal(equivalentAutoPage.status, 'PASS');
});

test('full content clip proves the phase and has exactly one layer owner', () => {
  const rule = 'readerControl.secondaryLayering';
  const phase = (clip) => withAttributes(clip, { id: 'reader-control-motion-full-content-clip' });
  const full = (fill) => withAttributes(fill, { id: 'reader-control-full-content-surface', opacity: '1' });
  const audit = (alter) => auditDumpLayout(layeredControl({ secondary: true, module: 'appearance', alter }));
  auditRule(audit(([shell, fill, clip, grabber]) => [shell, full(fill), clip, grabber]), rule, false);
  auditRule(audit(([shell, fill, clip, grabber]) => [shell, full(fill), phase(clip), grabber]), rule, true);
  auditRule(audit(([shell, fill, clip, grabber]) => [
    shell, full(fill), phase(clip), phase({ ...clip, children: [] }), grabber,
  ]), rule, false);
});

test('source row budget measures the ListItem inside the source List', () => {
  const audit = (height, listId = 'reader-source-content') => auditDumpLayout(
    node('Stack', 'root', [0, 0, 365.7, 809.1], [
      node('Column', 'reader-source-filter-block', [16, 32, 349.7, 144]),
      node('Column', '', [16, 32, 349.7, 722], [
        node('List', listId, [16, 144, 349.7, 708], [
          node('ListItem', '', [16, 190, 349.7, 190 + height], [
            node('Stack', '', [16, 190, 349.7, 190 + height], [
              node('Toggle', 'reader-toggle:source-example', [292, 205, 336, 231]),
            ]),
          ]),
        ]),
      ]),
    ]),
  );
  const rule = 'sourceManagement.sourceRows';
  auditRule(audit(56), rule, true);
  auditRule(audit(68), rule, false);
  assert.equal(audit(68, 'unrelated-list').violations.some(issue => issue.ruleId === rule), false);
});

function largeTypeChapterCard({ titleHeight, bookmarkHeight, progressHeight = 44, cardHeight, overlap = 0, inset = 0 }) {
  const start = 545;
  const titleBottom = start + titleHeight;
  const bookmarkBottom = titleBottom + bookmarkHeight;
  const frame = [25, start, 340, start + cardHeight];
  const children = [
    node('Row', 'reader-control-chapter-title-lane', [25, start, 340, titleBottom]),
    node('Row', 'reader-control-chapter-bookmark-lane', [25, titleBottom - overlap, 340, bookmarkBottom - overlap]),
    node('Row', 'reader-control-chapter-progress-lane', [25, bookmarkBottom, 340, bookmarkBottom + progressHeight]),
  ];
  return withAttributes(node('Column', 'reader-control-chapter-progress-card',
    [25, start, 340, Math.min(start + cardHeight, 690) - inset], children),
  { origBounds: node('Column', '', frame).attributes.bounds });
}

test('1.3x, 1.6x and 2.0x control budgets audit measured chapter lanes through a scroll clip', () => {
  for (const [scale, titleHeight, bookmarkHeight, progressHeight, cardHeight] of [
    [1.3, 44, 34, 44, 124],
    [1.6, 44, 36, 44, 126],
    [2.0, 44, 42, 44, 132],
  ]) {
    const audit = options => auditDumpLayout(layeredControl({ children: [
      largeTypeChapterCard({ titleHeight, bookmarkHeight, progressHeight, cardHeight, ...options }),
    ] }), { fontScale: scale });
    const valid = audit({ inset: 4 });
    assert.equal(valid.coverage, 'responsive-budgeted');
    assert.equal(valid.status, 'PASS');
    auditRule(valid, 'readerControl.homeLayering', true);
    auditRule(valid, 'readerControl.controlFontBudget', true);
    for (const regression of [
      { titleHeight: 36 },
      { bookmarkHeight: 34 - 3 },
      { progressHeight: 36 },
      { cardHeight: cardHeight + 8 },
      { overlap: 5 },
    ]) {
      const failed = audit(regression);
      auditRule(failed, 'readerControl.controlFontBudget', false);
      assert.equal(failed.status, 'FAIL');
    }
  }
});

test('control layering requires real module and chapter card ownership', () => {
  const detachedModule = (parts) => {
    const clip = parts.find(part => part.attributes.id.endsWith('content-clip'));
    const host = clip.children[0];
    const module = host.children[0];
    const placeholder = node('Stack', '', [25, 486, 340, 690]);
    return [...parts.map(part => part === clip ? { ...clip, children: [{ ...host, children: [placeholder] }] } : part), module];
  };
  const homeCard = largeTypeChapterCard({ titleHeight: 44, bookmarkHeight: 36, progressHeight: 44, cardHeight: 126 });
  const detachedHome = auditDumpLayout(layeredControl({ children: [homeCard], alter: detachedModule }), { fontScale: 1.6 });
  auditRule(detachedHome, 'readerControl.homeLayering', false);
  assert.equal(detachedHome.checks.some(check => check.id === 'readerControl.controlFontBudget'), false);
  const detachedDirectory = auditDumpLayout(layeredControl({ secondary: true, alter: detachedModule }));
  auditRule(detachedDirectory, 'readerControl.secondaryLayering', false);
  const settings = layeredControl({ secondary: true, module: 'settings', alter: ([shell, , clip, grabber]) => [shell, clip, grabber] });
  const unrelatedAppearance = node('Scroll', 'reader-control-module-appearance', [25, 486, 340, 690]);
  const differentModule = auditDumpLayout({ ...settings, children: [...settings.children, unrelatedAppearance] });
  auditRule(differentModule, 'readerControl.secondaryLayering', false);

  const detachedFill = withAttributes(node('Stack', 'reader-control-quick-content-surface', [25, 486, 340, 690]),
    { enabled: 'true', hitTestBehavior: 'HitTestMode.Default', opacity: '1' });
  const direct = layeredControl({ direct: true, module: 'tts' });
  for (const window of [settings, direct]) {
    auditRule(auditDumpLayout(window), 'readerControl.secondaryLayering', true);
    const withDetachedFill = auditDumpLayout({ ...window, children: [...window.children, detachedFill] });
    auditRule(withDetachedFill, 'readerControl.secondaryLayering', false);
  }
  const detachedShell = node('Stack', 'reader-control-motion-shell', [12, 460, 354, 790]);
  const withDetachedShell = auditDumpLayout({ ...settings, children: [...settings.children, detachedShell] });
  auditRule(withDetachedShell, 'readerControl.secondaryLayering', false);

  const detachedCard = auditDumpLayout(layeredControl({ alter: parts => [...parts, homeCard] }), { fontScale: 1.6 });
  auditRule(detachedCard, 'readerControl.homeLayering', false);
  assert.equal(detachedCard.checks.some(check => check.id === 'readerControl.controlFontBudget'), false);

  const root = layeredControl();
  const outsideDock = auditDumpLayout({ ...root, children: [...root.children, homeCard] });
  auditRule(outsideDock, 'readerControl.homeLayering', false);
});

test('control card font budget rejects geometrically correct lanes mounted outside the card', () => {
  const card = largeTypeChapterCard({ titleHeight: 44, bookmarkHeight: 42, progressHeight: 44, cardHeight: 132 });
  const valid = auditDumpLayout(layeredControl({ children: [card] }), { fontScale: 2 });
  auditRule(valid, 'readerControl.controlFontBudget', true);
  const detached = auditDumpLayout(layeredControl({
    children: [{ ...card, children: [] }, ...card.children],
  }), { fontScale: 2 });
  auditRule(detached, 'readerControl.homeLayering', true);
  auditRule(detached, 'readerControl.controlFontBudget', false);
  assert.equal(detached.status, 'FAIL');
});

function sourceCatalogFooter({
  batch = false, actionHeight = batch ? 52 : 44, footerHeight = 52,
  listHeight, listBounds, overlap = 0, outside = false, stackBatchRows = false, hideActions = false,
  headerSelectionInFooter = false, hideHeaderSelection = false,
  changeActions = actions => actions,
} = {}) {
  const bottom = 774;
  const top = bottom - footerHeight;
  const listBottom = top - 10 + overlap;
  const listTop = listHeight === undefined ? 265 : Math.min(listBottom - listHeight, top - listHeight);
  const firstY = batch ? top : top + 4;
  const secondY = stackBatchRows ? firstY + actionHeight + 4 : firstY;
  const action = (id, x1, y, x2 = x1 + 60) => node('Button', id, [x1, y, x2, y + actionHeight]);
  const actions = batch ? [
    action('reader-source-batch-enable', 22, firstY, 82),
    action('reader-source-batch-disable', 82, firstY, 142),
    action('reader-source-batch-group', 142, firstY, 202),
    action('reader-source-batch-check', 202, firstY, 262),
    action('reader-source-batch-delete', outside ? 315 : 262, secondY, outside ? 360 : 322),
  ] : [
    action('source-back:1:import:footer', outside ? 315 : 22, firstY, outside ? 375 : 285),
    action('source-back:1:tools:footer', outside ? 315 : 297, firstY, outside ? 375 : 341),
  ];
  const headerChildren = batch && !hideHeaderSelection ? [
    action('reader-source-batch-cancel', 16, 48, 86),
    action('reader-source-batch-all', 278, 48, 349),
  ] : [];
  const footerChildren = hideActions ? [] : changeActions(
    headerSelectionInFooter ? [action('reader-source-batch-all', 22, firstY, 82), ...actions] : actions);
  return node('Stack', 'root', [0, 0, 365.7, 809.1], [
    ...headerChildren,
    node('Column', '', [16, 140, 349.7, 785], [
      node('Column', 'reader-source-filter-block', [16, 140, 349.7, listTop]),
      node('List', 'reader-source-content', listBounds ?? [16, listTop, 349.7, listBottom]),
      node('Column', 'reader-source-footer', [16, top, 349.7, bottom], footerChildren),
    ]),
  ]);
}

test('source catalog footer protects the list budget and keeps batch actions in one single header-paired row', () => {
  for (const batch of [false, true]) {
    const id = batch ? 'source.batchFooterGeometry' : 'source.footerGeometry';
    const valid = auditDumpLayout(sourceCatalogFooter({ batch, overlap: 60 }));
    auditRule(valid, id, true);
    assert.equal(valid.status, 'PASS');
    for (const regression of [
      { listHeight: 36 }, { listBounds: [16, 30, 349.7, 170] }, { listBounds: [400, 265, 700, 605] },
      { listBounds: [16, 695, 349.7, 774] }, { footerHeight: 280 }, { outside: true },
    ]) {
      const failed = auditDumpLayout(sourceCatalogFooter({ batch, ...regression }));
      auditRule(failed, id, false);
      assert.equal(failed.status, 'FAIL');
    }
  }
  const missing = auditDumpLayout(sourceCatalogFooter({ hideActions: true }));
  auditRule(missing, 'source.footerGeometry', false);
  const stacked = auditDumpLayout(sourceCatalogFooter({ batch: true, stackBatchRows: true, footerHeight: 128 }));
  auditRule(stacked, 'source.batchFooterGeometry', false);
  const leakedSelection = auditDumpLayout(sourceCatalogFooter({ batch: true, headerSelectionInFooter: true }));
  auditRule(leakedSelection, 'source.batchFooterGeometry', false);
  const missingHeader = auditDumpLayout(sourceCatalogFooter({ batch: true, hideHeaderSelection: true }));
  auditRule(missingHeader, 'source.batchFooterGeometry', false);
});

test('source batch geometry admits the native trailing menu in the same title row as cancel', () => {
  // Pixel frames reduced from the 320vp at 2.0x J13 capture after selecting every source.
  const frame = (type, id, bounds, children = []) => ({ attributes: { type, id, bounds, origBounds: bounds }, children });
  const cancel = frame('Button', 'reader-source-batch-cancel', '[48,152][324,328]');
  const menu = frame('Button', 'reader-secondary-trailing-menu', '[1072,168][1216,312]');
  const actions = [
    ['enable', '[88,2434][309,2662]'], ['disable', '[309,2434][530,2662]'],
    ['group', '[530,2434][751,2662]'], ['check', '[750,2434][971,2662]'], ['delete', '[971,2434][1192,2662]'],
  ].map(([id, bounds]) => frame('Button', `reader-source-batch-${id}`, bounds));
  const audit = (titleActions, footerActions = actions, outside = []) => auditDumpLayout(
    frame('Stack', '', '[0,137][1280,2832]', [
      frame('HdsTitleBar', '', '[0,137][1280,360]', [
        frame('Row', '', '[0,152][1280,328]', titleActions),
      ]),
      frame('Column', '', '[64,344][1216,2734]', [
        frame('List', 'reader-source-content', '[64,344][1216,2734]'),
        frame('Column', 'reader-source-footer', '[64,2434][1216,2662]', footerActions),
      ]),
      ...outside,
    ]), { density: 4, fontScale: 2 });
  const rule = 'source.batchFooterGeometry';
  auditRule(audit([cancel, menu]), rule, true);
  for (const invalidMenu of [
    withAttributes(menu, { type: 'Text' }),
    withAttributes(menu, { id: 'reader-secondary-leading-menu' }),
    withAttributes(menu, { bounds: '[1072,168][1216,270]' }),
    withAttributes(menu, { bounds: '[1072,336][1216,480]', origBounds: '[1072,336][1216,480]' }),
  ]) {
    auditRule(audit([cancel, invalidMenu]), rule, false);
  }
  auditRule(audit([cancel], actions, [menu]), rule, false);
  auditRule(audit([cancel], [...actions, menu]), rule, false);
  auditRule(audit([cancel, menu, menu]), rule, false);
  const invalidDirect = frame('Button', 'reader-source-batch-all', '[956,152][956,328]');
  auditRule(audit([cancel, invalidDirect, menu]), rule, false);
  const [enable, , ...otherActions] = actions;
  const overlapped = frame('Button', 'reader-source-batch-disable', '[300,2434][530,2662]');
  auditRule(audit([cancel, menu], [enable, overlapped, ...otherActions]), rule, false);
});

test('source footer bounds use the bottom of a viewport starting below the status bar', () => {
  const catalog = sourceCatalogFooter();
  const audit = bottom => auditDumpLayout(node('Stack', 'root', [0, 39.1, 365.7, bottom], catalog.children));
  const inBounds = audit(809.1);
  assert.equal(inBounds.windowHeightVp, 770);
  auditRule(inBounds, 'structural.footerDockInBounds', true);
  auditRule(inBounds, 'source.footerGeometry', true);
  assert.equal(inBounds.status, 'PASS');

  const outOfBounds = audit(768);
  auditRule(outOfBounds, 'structural.footerDockInBounds', false);
  auditRule(outOfBounds, 'source.footerGeometry', false);
  assert.equal(outOfBounds.status, 'FAIL');
});

test('download cover audit measures the real cover when the edit badge comes first', () => {
  const audit = (height: number, coverId = 'reader-download:book-cover:fixture-book', duplicateHeight?: number) =>
    auditDumpLayout(node('Stack', 'root', [0, 0, 365.7, 809.1], [
      node('Row', 'reader-download:book-title:fixture-book', [16, 225, 349.7, 335], [
        node('Stack', '', [29, 259, 49, 279]),
        node('Stack', coverId, [61, 237, 109, 237 + height]),
        ...(duplicateHeight === undefined ? [] : [node('Stack', coverId, [61, 237, 109, 237 + duplicateHeight])]),
      ]),
    ]));
  const normal = audit(66);
  auditRule(normal, 'downloads.bookCover', true);
  assert.match(normal.checks.find(check => check.id === 'downloads.bookCover').actual, /48×66vp/);
  const stretched = audit(90);
  auditRule(stretched, 'downloads.bookCover', false);
  assert.match(stretched.violations.find(issue => issue.ruleId === 'downloads.bookCover').actual, /h=90vp/);
  const detached = audit(66, 'reader-download:book-cover:other-book');
  auditRule(detached, 'downloads.bookCover', false);
  assert.match(detached.violations.find(issue => issue.ruleId === 'downloads.bookCover').actual, /missing cover frame/);
  const duplicated = audit(66, 'reader-download:book-cover:fixture-book', 90);
  auditRule(duplicated, 'downloads.bookCover', false);
});

test('a visible download row near an inset viewport bottom still has its cover measured', () => {
  const downloads = node('Stack', 'root', [0, 39.1, 365.7, 809.1], [
    node('Row', 'reader-download:book-title:at-bottom', [16, 688, 349.7, 784], [
      node('Stack', 'reader-download:book-cover:at-bottom', [16, 699, 64, 765]),
    ]),
  ]);
  const result = auditDumpLayout(downloads);
  auditRule(result, 'downloads.bookCover', true);
  assert.match(result.checks.find(check => check.id === 'downloads.bookCover').actual, /48×66vp/);
});

test('batch budgets support group-detail actions and reject missing tasks or overlapping dock buttons', () => {
  const audit = changeActions => auditDumpLayout(sourceCatalogFooter({ batch: true, changeActions }));
  const groupPane = audit(([enable]) => [
    withAttributes(enable, { id: 'reader-source-group-add-selected' }),
  ]);
  auditRule(groupPane, 'source.batchFooterGeometry', true);
  assert.equal(groupPane.status, 'PASS');

  const overlapped = audit(([enable, disable]) => [
    enable,
    node('Button', disable.attributes.id, [50, 712, 110, 766]),
  ]);
  auditRule(overlapped, 'source.batchFooterGeometry', false);
  const missingTask = audit(([, , , , remove]) => [remove]);
  auditRule(missingTask, 'source.batchFooterGeometry', false);
  const leakedCancelOnly = audit(() => [node('Button', 'reader-source-batch-cancel', [22, 712, 82, 766])]);
  auditRule(leakedCancelOnly, 'source.batchFooterGeometry', false);
  const emptyFooter = audit(() => []);
  auditRule(emptyFooter, 'source.footerGeometry', false);
});

test('Host and R12 enforce the same fixed footer height and minimum action width at every font scale', () => {
  for (const action of ['tools', 'import']) {
    const id = `source-back:1:${action}:footer`;
    const x = action === 'tools' ? 297 : 22;
    const cases = [[40, 44], [146 / D, 44], [42, 44], [44, 42], [44, 44], [44, 46], [44, 40], [44, 47]];
    if (action === 'import') cases.push([263, 44]);
    for (const [width, height] of cases) {
      const button = node('Button', id, [x, 726, x + width, 726 + height]);
      const tree = sourceCatalogFooter({
        changeActions: buttons => buttons.map(b => b.attributes.id === id ? button : b),
      });
      for (const scale of [1, 1.3, 1.6, 1.95, 2]) {
        checkFixedControl(tree, button, 'source-footer-action', 'source.footerFontBudget', scale,
          width >= 42 && height >= 42 && height <= 46);
      }
    }
  }
});

test('large-type source footer actions keep their scaled line and touch budgets', () => {
  for (const [scale, normalHeight, bulkHeight] of [[1.6, 44, 57], [2.0, 44, 57]]) {
    for (const batch of [false, true]) {
      const id = batch ? 'source.batchFooterGeometry' : 'source.footerGeometry';
      const options = { batch, footerHeight: 128 };
      const valid = auditDumpLayout(sourceCatalogFooter({ ...options, actionHeight: batch ? bulkHeight : normalHeight }),
        { fontScale: scale });
      auditRule(valid, id, true);
      auditRule(valid, 'source.footerFontBudget', true);
      assert.equal(valid.status, 'PASS');
      assert.equal(valid.coverage, 'responsive-budgeted');
      for (const actionHeight of [batch ? 44 : 38, 100]) {
        const invalid = auditDumpLayout(sourceCatalogFooter({ ...options, actionHeight }), { fontScale: scale });
        auditRule(invalid, id, true);
        auditRule(invalid, 'source.footerFontBudget', false);
        assert.equal(invalid.status, 'FAIL');
      }
    }
  }
});

test('a 580×280 viewport hides its top bar and gives its lane back to the quick dock', () => {
  // The viewport begins at 530. A 20vp bottom inset leaves 260vp before the top reserve.
  for (const [safeTop, mounted] of [[19, true], [19, false], [54, true]]) {
    const dockTop = 530 + safeTop;
    const tree = unifiedQuickModuleTree('appearance', { contentBounds: [25, dockTop + 25, 340, 677] });
    resizeQuickDock(tree, dockTop, 530);
    tree.attributes.bounds = node('Stack', '', [0, 530, 580, 810]).attributes.bounds;
    if (mounted) {
      const hidden = node('Stack', 'reader-control-motion-topbar', [12, dockTop, 354, dockTop + 54]);
      hidden.attributes.opacity = '0';
      tree.children.push(hidden);
    }
    const result = auditDumpLayout(tree);
    auditRule(result, 'readerControl.dockHeight', true);
    auditRule(result, 'readerControl.quickToDockDeadGap', true);
    const clip = quickControl(tree, 'reader-control-motion-content-clip');
    clip.attributes.bounds = node('Stack', '', [25, dockTop + 28, 340, 677]).attributes.bounds;
    auditRule(auditDumpLayout(tree), 'readerControl.quickToDockDeadGap', false);
  }
});
