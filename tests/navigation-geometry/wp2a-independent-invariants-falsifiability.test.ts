import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  READER_LAUNCH_TRANSITION_SAMPLE_MS,
  READER_TRANSITION_SAMPLE_MS,
  READER_LAUNCH_LEADING_ICON,
  READER_LAUNCH_LEADING_LABEL,
  READER_LAUNCH_PAUSE,
  READER_LAUNCH_PROXY,
  READER_LAUNCH_SHARP,
  evaluateTransitionInvariants,
  readerTransitionLaunchNodes,
  resolveTransitionSampleWindowMs,
  type ReaderTransitionFrame,
  type ReaderTransitionNode,
  type ReaderTransitionObservation,
} from '../../entry/src/main/ets/ui/layout/TransitionInvariantEvaluator.ts';
import { evaluateLayoutAndNativeInvariants } from '../../entry/src/main/ets/app/diagnostics/LayoutInvariantNativeAudit.ts';
import { auditDumpLayout } from '../../scripts/lib/layout-size-budget-audit.mjs';

function actor(id: string, changes: Partial<ReaderTransitionNode> = {}): ReaderTransitionNode {
  return { id, nativeId: 1, x: 20, y: 24, width: 355, height: 44, opacity: 1, visible: true, ...changes };
}

function samples(...nodes: ReaderTransitionNode[][]): ReaderTransitionFrame[] {
  return nodes.map((sample, index) => ({ atMs: index * 16, nodes: sample, unreadableIds: [] }));
}

function rect(x: number, y: number, width: number, height: number) {
  return { x, y, width, height };
}

function dumpNode(type: string, id: string, bounds: [number, number, number, number], children: unknown[] = []) {
  return {
    attributes: {
      type,
      ...(id ? { id } : {}),
      bounds: `[${bounds.map(v => Math.round(v * 3.5)).slice(0, 2).join(',')}][${bounds.map(v => Math.round(v * 3.5)).slice(2, 4).join(',')}]`,
      origBounds: `[${bounds.map(v => Math.round(v * 3.5)).slice(0, 2).join(',')}][${bounds.map(v => Math.round(v * 3.5)).slice(2, 4).join(',')}]`,
    },
    children,
  };
}

test('WP-2A: resolveTransitionSampleWindowMs removes the 400ms truncation for launch transitions', () => {
  const base = { action: 'tts', subject: 'reader-session-launch', scope: 's', nodes: ['a'] };
  assert.equal(resolveTransitionSampleWindowMs({ kind: 'launch', ...base }), READER_LAUNCH_TRANSITION_SAMPLE_MS);
  assert.equal(READER_LAUNCH_TRANSITION_SAMPLE_MS >= 700, true);
  assert.equal(resolveTransitionSampleWindowMs({ kind: 'surface', ...base }), READER_TRANSITION_SAMPLE_MS);
  assert.equal(resolveTransitionSampleWindowMs({ kind: 'route', ...base }), READER_TRANSITION_SAMPLE_MS);
  assert.equal(resolveTransitionSampleWindowMs({ kind: 'chapter', ...base }), READER_TRANSITION_SAMPLE_MS);
  assert.equal(resolveTransitionSampleWindowMs({ kind: 'launch', ...base, sampleWindowMs: 250 }), READER_TRANSITION_SAMPLE_MS);
  assert.equal(resolveTransitionSampleWindowMs({ kind: 'launch', ...base, sampleWindowMs: 900 }), 900);
  assert.equal(resolveTransitionSampleWindowMs({ kind: 'launch', ...base, sampleWindowMs: 5000 }), 1200);
});

test('WP-2A falsifiable anti-examples: frozen proxy T3, invisible T1, 3vp fake T2, intermediate/revert T4 all FAIL', () => {
  // T1: transparent/invisible surface across all frames must fail rather than silently passing
  const t1Invisible: ReaderTransitionObservation = {
    kind: 'surface', action: 'mount', subject: 'sheet', scope: 's1', nodes: ['sheet'],
  };
  const invisResult = evaluateTransitionInvariants(
    t1Invisible,
    samples([actor('sheet', { visible: false, opacity: 0 })], [actor('sheet', { visible: false, opacity: 0 })]),
  );
  assert.equal(invisResult.violations[0]?.code, 'surface-never-visible');

  // T2: 3vp micro-shift is NOT sufficient route motion (must not observe PASS)
  const t2Push: ReaderTransitionObservation = {
    kind: 'route', action: 'push', subject: 'lane', scope: 's2', nodes: ['lane'],
  };
  const smallPush = evaluateTransitionInvariants(
    t2Push,
    samples([actor('lane', { x: 100 })], [actor('lane', { x: 97 })]),
  );
  assert.deepEqual(smallPush.observedRules, []);
  assert.deepEqual(smallPush.missing, ['T2:required-actor-unobserved']);

  // T3: stationary capsule proxy (fixed x,y,width,height at target) MUST FAIL under normal motion
  const t3Launch: ReaderTransitionObservation = {
    kind: 'launch', action: 'autoPage', subject: 'reader-session-launch', scope: 's3',
    nodes: readerTransitionLaunchNodes('source'),
  };
  const fixedProxy = actor(READER_LAUNCH_PROXY, { nativeId: 2, x: 230, y: 740, width: 96, height: 24 });
  const sharp = actor(READER_LAUNCH_SHARP);
  const contents = [actor(READER_LAUNCH_LEADING_ICON), actor(READER_LAUNCH_LEADING_LABEL), actor(READER_LAUNCH_PAUSE)];
  const frozenResult = evaluateTransitionInvariants(
    t3Launch,
    samples([fixedProxy, sharp], [fixedProxy, ...contents], [fixedProxy, ...contents]),
  );
  assert.equal(frozenResult.violations[0]?.code, 'launch-proxy-stationary');

  const tinyMotionResult = evaluateTransitionInvariants(
    t3Launch,
    samples(
      [actor(READER_LAUNCH_PROXY, { nativeId: 2, x: 230, y: 740, width: 96, height: 24 }), sharp],
      [actor(READER_LAUNCH_PROXY, { nativeId: 2, x: 226, y: 740, width: 96, height: 24 }), ...contents],
    ),
  );
  assert.equal(tinyMotionResult.violations[0]?.code, 'launch-proxy-insufficient-motion');

  // Reduced-motion static launch remains valid
  const reducedResult = evaluateTransitionInvariants(
    { ...t3Launch, staticMotion: true },
    samples([fixedProxy, ...contents], [fixedProxy, ...contents]),
  );
  assert.deepEqual(reducedResult.observedRules, ['T3']);
  assert.deepEqual(reducedResult.violations, []);

  // T4: unexpected intermediate chapter or reverting to origin after reaching target MUST FAIL
  const t4Chapter: ReaderTransitionObservation = {
    kind: 'chapter', action: 'advance', subject: 'reader-body', scope: 's4',
    nodes: ['body', 'loading'], chapterBodyCount: 1, originChapterIndex: 3, targetChapterIndex: 4,
  };
  const ch3 = actor('body', { bodyVisible: true, bodyAnchorId: 10, bodyAnchorY: 60, chapterIndex: 3 });
  const ch2 = actor('body', { bodyVisible: true, bodyAnchorId: 11, bodyAnchorY: 60, chapterIndex: 2 });
  const ch4 = actor('body', { bodyVisible: true, bodyAnchorId: 12, bodyAnchorY: 60, chapterIndex: 4 });
  assert.equal(
    evaluateTransitionInvariants(t4Chapter, samples([ch3], [ch2], [ch4])).violations[0]?.code,
    'unexpected-intermediate-chapter',
  );
  assert.equal(
    evaluateTransitionInvariants(t4Chapter, samples([ch3], [ch4], [ch3])).violations[0]?.code,
    'chapter-reverted-to-origin',
  );
});

test('WP-2A condition-scoped geometry gate: 128vp card fails both R12 and Host audit at 1.0x while passing large-font guardrails at 1.6x', () => {
  const buildDockTree = (cardHeightVp: number) => dumpNode('Stack', 'root', [0, 0, 365.7, 809.1], [
    dumpNode('Stack', 'reader-control-motion-dock', [12.3, 460.3, 353.7, 790.3], [
      dumpNode('Row', 'reader-control-island-grabber', [165.1, 471.4, 201.1, 475.4]),
      dumpNode('Stack', 'reader-control-quick-content-surface', [25.4, 486.3, 292.9, 684.3], [
        dumpNode('Column', 'reader-control-chapter-progress-card', [25.4, 574.3 - (cardHeightVp - 108), 292.9, 682.3], [
          dumpNode('Row', 'reader-control-chapter-bookmark-lane', [26.3, 611.1, 292.0, 645.1]),
        ]),
      ]),
      dumpNode('Button', 'reader-control-entry-autoPage', [31.1, 705.4, 104.0, 769.4]),
    ]),
  ]);

  // Host dump audit: 128vp fails readerControl.chapterProgressCard at 1.0x; 108vp passes.
  const host128 = auditDumpLayout(buildDockTree(128), { density: 3.5, fontScale: 1.0 });
  assert.equal(host128.status, 'FAIL');
  assert.ok(host128.violations.some(v => v.ruleId === 'readerControl.chapterProgressCard'));
  const host108 = auditDumpLayout(buildDockTree(108), { density: 3.5, fontScale: 1.0 });
  assert.equal(host108.status, 'PASS');

  // Native R12: 128vp fails at 1.0x, 108vp passes at 1.0x; at 1.6x, R12 uses scaledControlChapterHeight (~129vp).
  const checkNative = (fontScale: number, cardHeight: number, bookmarkHeight: number) => evaluateLayoutAndNativeInvariants({
    safeTopVp: 30,
    fontScale,
    nodes: [],
    scanComplete: true,
    requiresHeader: false,
    requiresControl: false,
    requiresFirstContent: false,
    modalOpen: false,
    recoveryPending: false,
    checkRecovery: false,
    native: {
      viewport: rect(0, 0, 365.7, 809.1),
      safeViewport: rect(0, 30, 365.7, 779.1),
      nodes: [],
      complete: true,
      dockBounds: [],
      expectDock: false,
      surfaces: [],
      features: [],
      density: [
        { specId: 'reader-control-chapter-card', id: 'reader-control-chapter-progress-card', bounds: rect(25.4, 554.3, 267.4, cardHeight) },
        { specId: 'reader-control-bookmark-lane', id: 'reader-control-chapter-bookmark-lane', bounds: rect(26.3, 600, 265.7, bookmarkHeight) },
      ],
    },
  });

  const native1x128 = checkNative(1.0, 128, 34);
  assert.deepEqual(native1x128.violations.map(v => [v.rule, v.nodeId]), [['R12', 'reader-control-chapter-progress-card']]);
  assert.deepEqual(checkNative(1.0, 108, 34).violations, []);
  assert.deepEqual(checkNative(1.6, 128, 36).violations, []);
});
