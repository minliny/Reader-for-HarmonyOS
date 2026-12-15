import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  readerExpandedVerticalTouchBounds,
  readerScaledControlHeight,
  resolveSourceControlHeight,
  shouldStackRulesBundleActions,
  SOURCE_FILTER_CHIP_HEIGHT,
  SOURCE_FORM_INPUT_HEIGHT,
  SOURCE_SEARCH_FIELD_HEIGHT,
  SOURCE_SEGMENT_CHIP_HEIGHT,
  SOURCE_SELECTED_TAG_HEIGHT,
} from '../../entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts';
import { readerColorWithAlpha } from '../../entry/src/main/ets/ui/foundation/ReaderColorArgb.ts';
import {
  evaluateLayoutInvariants,
  projectLayoutInvariantHitTarget,
  type LayoutInvariantNode,
  type LayoutInvariantSample,
} from '../../entry/src/main/ets/ui/layout/LayoutInvariantEvaluator.ts';

test('compact visual height and expanded vertical touch bounds decouple without inflating resting geometry', () => {
  assert.equal(readerScaledControlHeight(22, 16, 1), 22);
  assert.equal(readerScaledControlHeight(24, 16, 1), 24);
  assert.equal(readerScaledControlHeight(28, 16.5, 1), 28);
  assert.equal(readerScaledControlHeight(30, 18, 1), 30);
  assert.equal(readerScaledControlHeight(32, 18, 1), 32);
  assert.equal(readerScaledControlHeight(38, 20, 1), 38);

  const bounds24 = readerExpandedVerticalTouchBounds(24);
  assert.equal(bounds24.y, -10);
  assert.equal(bounds24.height, 44);

  const bounds32 = readerExpandedVerticalTouchBounds(32);
  assert.equal(bounds32.y, -6);
  assert.equal(bounds32.height, 44);
});

test('LayoutInvariantEvaluator R5 admits a 32x32vp source-switch-close disc with projected 44vp hitTargetVp', () => {
  const painted = { x: 318, y: 156, width: 32, height: 32 };
  const projected = projectLayoutInvariantHitTarget(painted, 44);
  assert.deepEqual(projected, { x: 312, y: 150, width: 44, height: 44 });

  const closeNode: LayoutInvariantNode = {
    tag: { role: 'key-control', id: 'source-switch-close', modalControl: true, hitTargetVp: 44 },
    bounds: painted,
    hitTarget: projected,
    opacity: 1,
    enabled: true,
  };
  const drawerNode: LayoutInvariantNode = {
    tag: { role: 'modal-overlay', id: 'source-switch', active: true, expectsModalControl: true },
    opacity: 1,
  };
  const sample: LayoutInvariantSample = {
    safeTopVp: 24,
    fontScale: 1,
    nodes: [drawerNode, closeNode],
    scanComplete: true,
    requiresHeader: false,
    requiresControl: false,
    requiresFirstContent: false,
    modalOpen: true,
    recoveryPending: false,
    checkRecovery: false,
  };
  const ok = evaluateLayoutInvariants(sample);
  assert.deepEqual(ok.violations, []);
  assert.deepEqual(ok.missing, []);
  assert.ok(ok.observedRules.includes('R5'));

  const missingHit = evaluateLayoutInvariants({
    ...sample,
    nodes: [drawerNode, { ...closeNode, hitTarget: undefined }],
  });
  assert.deepEqual(missingHit.violations.map(v => [v.rule, v.nodeId]), [['R5', 'source-switch-close']]);
});

test('readerColorWithAlpha derives 12% status disc tint and unified source control heights scale predictably', () => {
  assert.equal(readerColorWithAlpha('#FF247551', 0.12), '#1F247551');
  assert.equal(readerColorWithAlpha('#FF7BB094', 0.12), '#1F7BB094');
  assert.equal(readerColorWithAlpha('#FFC24136', 0), '#00C24136');
  assert.equal(readerColorWithAlpha('#FFC24136', 1), '#FFC24136');

  assert.equal(SOURCE_FILTER_CHIP_HEIGHT, 30);
  assert.equal(SOURCE_SELECTED_TAG_HEIGHT, 28);
  assert.equal(SOURCE_SEARCH_FIELD_HEIGHT, 40);
  assert.equal(SOURCE_FORM_INPUT_HEIGHT, 44);
  assert.equal(SOURCE_SEGMENT_CHIP_HEIGHT, 28);

  assert.equal(resolveSourceControlHeight('filterChip', 1), 30);
  assert.equal(resolveSourceControlHeight('selectedTag', 1), 28);
  assert.equal(resolveSourceControlHeight('searchField', 1), 40);
  assert.equal(resolveSourceControlHeight('formInput', 1), 44);
  assert.equal(resolveSourceControlHeight('segmentChip', 1), 28);

  assert.equal(resolveSourceControlHeight('filterChip', 1.5), 38);
  assert.equal(resolveSourceControlHeight('searchField', 1.5), 49);
  assert.equal(resolveSourceControlHeight('formInput', 1.5), 54);

  const checkBounds = readerExpandedVerticalTouchBounds(28);
  assert.equal(checkBounds.y, -8);
  assert.equal(checkBounds.height, 44);
});

test('shouldStackRulesBundleActions keeps equal-width row on standard phone and stacks on large font or narrow width', () => {
  assert.equal(shouldStackRulesBundleActions(365.7, 1.0), false);
  assert.equal(shouldStackRulesBundleActions(365.7, 1.4), false);
  assert.equal(shouldStackRulesBundleActions(365.7, 1.6), true);
  assert.equal(shouldStackRulesBundleActions(280, 1.3), true);
  assert.equal(shouldStackRulesBundleActions(0, 1.0), false);
  assert.equal(shouldStackRulesBundleActions(0, 1.6), true);
});
