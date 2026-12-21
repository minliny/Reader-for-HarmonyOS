import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateTransitionInvariants, readerLaunchPlaybackGlyphId, readerTransitionLaunchNodes, READER_LAUNCH_PROXY, READER_LAUNCH_SOURCE,
  READER_LAUNCH_SURFACE, READER_LAUNCH_SHARP, READER_LAUNCH_LEADING_ICON, READER_LAUNCH_LEADING_LABEL, READER_LAUNCH_PAUSE,
  type ReaderTransitionFrame, type ReaderTransitionNode, type ReaderTransitionObservation
} from '../../entry/src/main/ets/ui/layout/TransitionInvariantEvaluator.ts';

function actor(id: string, changes: Partial<ReaderTransitionNode> = {}): ReaderTransitionNode {
  return { id, nativeId: 1, x: 20, y: 24, width: 355, height: 44, opacity: 1, visible: true, ...changes };
}

function samples(...nodes: ReaderTransitionNode[][]): ReaderTransitionFrame[] {
  return nodes.map((sample, index) => ({ atMs: index * 16, nodes: sample, unreadableIds: [] }));
}

function request(kind: ReaderTransitionObservation['kind'], action: string, nodes: string[]): ReaderTransitionObservation {
  return { kind, action, subject: 'fixture', scope: 'fixture', nodes };
}

const launchGeometry = {
  source: { x: 20, y: 500, width: 280, height: 180 },
  dot: { x: 280, y: 740, width: 24, height: 24 },
};

function launchActors(mode: 'autoPage' | 'tts' = 'tts') {
  const source = actor('source', launchGeometry.source);
  const first = actor(READER_LAUNCH_PROXY, { nativeId: 2, ...launchGeometry.source });
  const flightStart = actor(READER_LAUNCH_PROXY, { nativeId: 2, x: 92, y: 566, width: 201, height: 135 });
  const flight = actor(READER_LAUNCH_PROXY, { nativeId: 2, x: 164, y: 634, width: 122, height: 90 });
  const dot = actor(READER_LAUNCH_PROXY, { nativeId: 2, ...launchGeometry.dot });
  const expanded = actor(READER_LAUNCH_PROXY, { nativeId: 2, x: 210, y: 740, width: 94, height: 24 });
  const sharp = actor(READER_LAUNCH_SHARP, { bodyVisible: true });
  const contents = [actor(READER_LAUNCH_LEADING_ICON), actor(READER_LAUNCH_LEADING_LABEL), actor(READER_LAUNCH_PAUSE)];
  const dotSurface = actor(READER_LAUNCH_SURFACE, { nativeId: 3, ...launchGeometry.dot });
  const capsuleSurface = { ...expanded, id: READER_LAUNCH_SURFACE, nativeId: 3 };
  const glyph = actor(readerLaunchPlaybackGlyphId(mode), { nativeId: 65, x: 200, y: 605, width: 14, height: 14 });
  const smallerGlyph = { ...glyph, x: 230, y: 669, width: 10, height: 10 };
  const before = [flightStart, sharp, glyph];
  const moving = [flight, sharp, smallerGlyph];
  return { source, first, flightStart, flight, dot, expanded, sharp, contents, dotSurface, capsuleSurface,
    glyph, smallerGlyph, before, moving };
}

test('T3 rejects a skipped flight, empty moving shell, premature expansion, and the wrong origin', () => {
  const input = { ...request('launch', 'tts', readerTransitionLaunchNodes('source')), launchGeometry };
  const { source, first, flightStart, flight, dot, expanded, sharp, contents, dotSurface, capsuleSurface, before, moving } = launchActors();
  const normal = samples([source], [first, sharp], before, moving, [dot, dotSurface], [expanded, capsuleSurface, ...contents]);
  assert.deepEqual(evaluateTransitionInvariants(input, normal), { observedRules: ['T3'], violations: [], missing: [] });
  const refinements = [
    { label: 'skipped flight', frames: samples([source], [dot, dotSurface, sharp], [expanded, capsuleSurface, ...contents]) },
    { label: 'empty shell', frames: samples([source], [first, sharp], [flightStart, { ...sharp, bodyVisible: false }],
      [flight, { ...sharp, bodyVisible: false }],
      [dot, dotSurface], [expanded, capsuleSurface, ...contents]) },
    { label: 'early expansion', frames: samples([source], [first, sharp], before, moving,
      [{ ...flight, width: flight.width + 15 }], [dot, dotSurface], [expanded, capsuleSurface, ...contents]),
      code: 'launch-expanded-before-dot' },
    { label: 'early expansion along target right edge', frames: samples([source], [first, sharp], before, moving,
      [{ ...flight, x: 244, width: 60 }], [{ ...flight, x: 224, width: 80 }], [dot, dotSurface], [expanded, capsuleSurface, ...contents]),
      code: 'launch-expanded-before-dot' },
    { label: 'wrong origin', frames: samples([source], [{ ...first, x: 65 }, sharp], before, moving,
      [dot, dotSurface], [expanded, capsuleSurface, ...contents]),
      code: 'launch-proxy-wrong-origin' },
  ];
  const falselyAccepted = refinements.filter(({ frames, code }) => {
    const result = evaluateTransitionInvariants(input, frames);
    if (code !== undefined) return result.violations[0]?.code !== code;
    return result.missing.length === 0 && result.violations.length === 0;
  }).map(({ label }) => label);
  assert.deepEqual(falselyAccepted, []);
});

test('T3 requires two distinct moving frames with the real playback glyph before reaching the dot', () => {
  const input = { ...request('launch', 'tts', readerTransitionLaunchNodes('source')), launchGeometry };
  const { source, first, flight, dot, expanded, sharp, contents, dotSurface, capsuleSurface, before, moving } = launchActors();
  const valid = samples([source], [first, sharp], before, moving, [dot, dotSurface], [expanded, capsuleSurface, ...contents]);
  assert.deepEqual(evaluateTransitionInvariants(input, valid), { observedRules: ['T3'], violations: [], missing: [] });
  const singleMovingFrame = samples([source], [first, sharp], moving, [dot, dotSurface], [expanded, capsuleSurface, ...contents]);
  const repeatedPosition = samples([source], [first, sharp], moving, moving, [dot, dotSurface], [expanded, capsuleSurface, ...contents]);
  const emptySecondFrame = samples([source], [first, sharp], before, [flight], [dot, dotSurface], [expanded, capsuleSurface, ...contents]);
  const sameTimestamp = valid.map((frame, index) => index === 3 ? { ...frame, atMs: valid[2].atMs } : frame);
  const invalidFlights = [
    ['one moving frame', singleMovingFrame], ['repeated position', repeatedPosition],
    ['empty second frame', emptySecondFrame], ['same-timestamp frames', sameTimestamp],
  ] as const;
  const falselyAccepted = invalidFlights.filter(([, frames]) =>
    !evaluateTransitionInvariants(input, frames).missing.includes('T3:required-actor-unobserved'));
  assert.deepEqual(falselyAccepted.map(([description]) => description), []);
});

test('T1 measures the header/footer/popup anchor and permits motion only on the authored axis', () => {
  const header = actor('header');
  const footer = actor('footer', { nativeId: 2, y: 740 });
  const page = { ...request('surface', 'mount', ['header', 'footer']), axis: 'x' } as const;
  assert.deepEqual(evaluateTransitionInvariants(page, samples([header, footer],
    [{ ...header, x: 19, y: 25 }, { ...footer, x: 0 }])).observedRules, ['T1']);
  const sheet = { ...request('surface', 'mount', ['sheet']), axis: 'y' } as const;
  assert.deepEqual(evaluateTransitionInvariants(sheet, samples([actor('sheet', { y: 800 })],
    [actor('sheet', { y: 550 })])).observedRules, ['T1']);
});

test('T1 catches late safe-top settling, cumulative anchor movement, size snap and reappearance', () => {
  const input = request('surface', 'mount', ['panel']);
  const start = actor('panel');
  const regressions = [
    samples([start], [actor('panel', { y: 27 })]),
    samples([start], [actor('panel', { x: 21 })], [actor('panel', { x: 22 })], [actor('panel', { x: 23 })]),
    samples([start], [actor('panel', { width: 352 })]),
    samples([start], [], [actor('panel', { nativeId: 2 })]),
  ];
  for (const frames of regressions) {
    const result = evaluateTransitionInvariants(input, frames);
    assert.deepEqual(result.observedRules, ['T1']);
    assert.equal(result.violations.length, 1);
  }
});

function lane(...xs: number[]): ReaderTransitionFrame[] { return samples(...xs.map(x => [actor('lane', { x })])); }

test('T2 accepts separate push, pop, retained reveal, and returning edge-cancel intervals', () => {
  const push = request('route', 'push', ['lane']);
  const pop = request('route', 'pop', ['lane']);
  const preview = { ...request('route', 'preview', ['lane']), routeOriginX: 24 };
  const cancel = { ...request('route', 'cancel', ['lane']), routeOriginX: 24 };
  for (const result of [
    evaluateTransitionInvariants(push, lane(360, 290, 142, 22)),
    evaluateTransitionInvariants(pop, lane(0, 40, 125, 290)),
    evaluateTransitionInvariants({ ...pop, staticMotion: true }, lane(0, 0, 0)),
    evaluateTransitionInvariants(preview, lane(24, 72, 50, 95)),
    evaluateTransitionInvariants(cancel, lane(95, 55, 24, 24)),
  ]) {
    assert.deepEqual(result.observedRules, ['T2']);
    assert.deepEqual(result.violations, []);
  }
});

test('T2 rejects reversed pushes, pop reversal smaller than 2vp per frame, and displaced cancel', () => {
  const push = request('route', 'push', ['lane']);
  const pop = request('route', 'pop', ['lane']);
  const preview = { ...request('route', 'preview', ['lane']), routeOriginX: 24 };
  const cancel = { ...request('route', 'cancel', ['lane']), routeOriginX: 24 };
  assert.equal(evaluateTransitionInvariants(push, lane(100, 70, 80)).violations[0].code, 'route-direction-reversed');
  assert.equal(evaluateTransitionInvariants(pop, lane(7, 40, 39, 38, 37)).violations[0].code, 'route-direction-reversed');
  assert.equal(evaluateTransitionInvariants(preview, lane(24, 48, 20)).violations[0].code, 'route-direction-reversed');
  assert.equal(evaluateTransitionInvariants(cancel, lane(52, 76, 24)).violations[0].code, 'route-direction-reversed');
  assert.equal(evaluateTransitionInvariants(cancel, lane(70, 45, 32)).violations[0].code, 'route-cancel-rest-position');
  const superseded = evaluateTransitionInvariants(cancel, lane(70, 45, 32), false);
  assert.deepEqual(superseded.violations, []);
  assert.deepEqual(superseded.missing, ['T2:required-actor-unobserved']);
  assert.equal(evaluateTransitionInvariants({ ...pop, staticMotion: true }, lane(4, 3, 2, 1)).violations[0].code,
    'route-direction-reversed');
  assert.deepEqual(evaluateTransitionInvariants(pop, lane(0, 0)).missing, ['T2:required-actor-unobserved']);
});

test('T3 rejects a separate playback card painted during the flight', () => {
  const input = { ...request('launch', 'autoPage', readerTransitionLaunchNodes('source')), launchGeometry };
  const { source, first, flight, dot, expanded, sharp, contents, dotSurface, capsuleSurface, before, moving } = launchActors('autoPage');
  const card = actor(READER_LAUNCH_SOURCE, { x: flight.x, y: flight.y, width: flight.width, height: flight.height, opacity: .59 });
  const result = evaluateTransitionInvariants(input,
    samples([source], [first, sharp], before, [...moving, card], [dot, dotSurface], [expanded, capsuleSurface, ...contents]));
  assert.deepEqual(result.violations, [{ rule: 'T3', frame: 3, code: 'launch-playback-card-visible' }]);
});

test('T3 distinguishes a docked expansion without a witnessed dot from a leftover playback card', () => {
  const input = { ...request('launch', 'autoPage', readerTransitionLaunchNodes('source')), launchGeometry };
  const { source, first, sharp, contents, before, moving, dot, dotSurface, expanded, capsuleSurface } = launchActors('autoPage');
  // J10 missed the 24vp pose. The last moving proxy was 26.49vp wide and the next
  // capsule was already 29.65vp wide. Neither frame contained a separate card.
  const near = { ...dot, x: 277.65, y: 737.43, width: 26.49, height: 24.45 };
  const growing = { ...dot, x: 274.35, width: 29.65 };
  const surface = { ...dotSurface, x: growing.x, width: growing.width };
  const result = evaluateTransitionInvariants(input, samples([source], [first, sharp], before, moving,
    [near, dotSurface], [growing, surface, ...contents], [expanded, capsuleSurface, ...contents]));
  assert.deepEqual(result.violations, [{ rule: 'T3', frame: 5, code: 'launch-expansion-without-observed-dot' }]);
});

test('T3 distinguishes the moving round surface from an early wide surface or a missing painted dot', () => {
  const input = { ...request('launch', 'tts', readerTransitionLaunchNodes('source')), launchGeometry };
  const { source, first, dot, expanded, sharp, contents, dotSurface, capsuleSurface, before, moving } = launchActors();
  const earlyDot = actor(READER_LAUNCH_SURFACE, { x: 213, y: 667, width: 24, height: 24, opacity: .4 });
  const frames = (movingSurface: ReaderTransitionNode, landing: ReaderTransitionNode[], end: ReaderTransitionNode[]) =>
    samples([source], [first, sharp], before, [...moving, movingSurface], landing, end);
  const complete = frames(earlyDot, [dot, dotSurface], [expanded, capsuleSurface, ...contents]);
  assert.deepEqual(evaluateTransitionInvariants(input, complete),
    { observedRules: ['T3'], violations: [], missing: [] });
  assert.deepEqual(evaluateTransitionInvariants(input, frames({ ...earlyDot, width: 80 },
    [dot, dotSurface], [expanded, capsuleSurface, ...contents])).violations,
    [{ rule: 'T3', frame: 3, code: 'launch-playback-card-visible' }]);
  assert.deepEqual(evaluateTransitionInvariants(input, frames(earlyDot, [dot], [expanded, capsuleSurface, ...contents])).missing,
    ['T3:required-actor-unobserved']);
  assert.deepEqual(evaluateTransitionInvariants(input, frames(earlyDot, [dot, dotSurface], [expanded, ...contents])).missing,
    ['T3:required-actor-unobserved']);
  assert.deepEqual(evaluateTransitionInvariants(input, complete.map(frame => ({
    ...frame,
    nodes: frame.nodes.map(node => ({ ...node, nativeId: node.nativeId + 42 })),
  }))), { observedRules: ['T3'], violations: [], missing: [] });
});

test('T3 checks real glyph identity, painted dot, and reveal order for both modes', () => {
  for (const mode of ['autoPage', 'tts'] as const) {
    const input = { ...request('launch', mode, readerTransitionLaunchNodes('source')), launchGeometry };
    const { source, first, flightStart, flight, dot, expanded, sharp, contents, dotSurface, capsuleSurface,
      glyph, smallerGlyph, before, moving } = launchActors(mode);
    const start = [source];
    const origin = [first, sharp];
    const land = [dot, dotSurface];
    const end = [expanded, capsuleSurface, ...contents];
    const verify = (...frames: ReaderTransitionNode[][]) => evaluateTransitionInvariants(input, samples(...frames));
    const wrongMode = readerLaunchPlaybackGlyphId(mode === 'tts' ? 'autoPage' : 'tts');

    assert.deepEqual(verify(start, origin, before, moving, land, end),
      { observedRules: ['T3'], violations: [], missing: [] });
    const invalidFlights = [
      { label: 'decorative title only', before: [flightStart, sharp], moving: [flight, sharp] },
      { label: 'same region but wrong mode', before: [flightStart, sharp, { ...glyph, id: wrongMode }],
        moving: [flight, sharp, { ...smallerGlyph, id: wrongMode }] },
      { label: 'replaced glyph', before, moving: [flight, sharp, { ...smallerGlyph, nativeId: 66 }] },
      { label: 'static center and size', before, moving: [flight, sharp, glyph] },
      { label: 'moves without shrinking', before, moving: [flight, sharp, { ...smallerGlyph, width: glyph.width, height: glyph.height }] },
      { label: 'nearly transparent glyph', before, moving: [flight, sharp, { ...smallerGlyph, opacity: 0.000001 }] },
    ];
    for (const invalid of invalidFlights) {
      assert.deepEqual(verify(start, origin, invalid.before, invalid.moving, land, end).missing,
        ['T3:required-actor-unobserved'], invalid.label);
    }
    assert.deepEqual(verify(start, origin, before, moving, [dot, { ...dotSurface, opacity: 0.000001 }], end).missing,
      ['T3:required-actor-unobserved']);
    for (const content of contents) {
      const early = { ...content, x: 110, y: 585, opacity: .25 };
      assert.deepEqual(verify(start, origin, [...before, early], moving, land, end).violations,
        [{ rule: 'T3', frame: 2, code: 'launch-capsule-content-before-dot' }]);
      const faded = contents.map(candidate => candidate.id === content.id ? { ...candidate, opacity: 0.000001 } : candidate);
      assert.deepEqual(verify(start, origin, before, moving, land, [expanded, capsuleSurface, ...faded]).missing,
        ['T3:required-actor-unobserved']);
    }
  }
});

test('T3 detects same-frame source/proxy ink and requires actual proxy samples', () => {
  const input = { ...request('launch', 'tts', readerTransitionLaunchNodes('source')), launchGeometry };
  const { source, first, flight, dot, expanded, sharp, contents, dotSurface, capsuleSurface, before, moving } = launchActors();
  const accepted = evaluateTransitionInvariants(input, samples([source], [first, sharp], before, moving, [dot, dotSurface], [expanded, capsuleSurface, ...contents]));
  assert.deepEqual(accepted.observedRules, ['T3']);
  assert.deepEqual(accepted.violations, []);
  assert.deepEqual(evaluateTransitionInvariants({ ...input, action: 'autoPage' }, samples([source], [source, flight], [expanded]))
    .violations, [{ rule: 'T3', frame: 1, code: 'source-and-proxy-visible' }]);
  assert.deepEqual(evaluateTransitionInvariants(input, samples([source], [source])).missing, ['T3:required-actor-unobserved']);
  const unreadable = samples([source], [first, sharp], [flight, sharp], [dot, dotSurface], [expanded, capsuleSurface, ...contents]);
  unreadable[0].unreadableIds.push('source');
  assert.deepEqual(evaluateTransitionInvariants(input, unreadable).missing, ['T3:native-frame-unreadable']);
  assert.deepEqual(evaluateTransitionInvariants(input, samples([first], [flight], [dot, dotSurface], [expanded, capsuleSurface, ...contents])).missing,
    ['T3:required-actor-unobserved']);
  assert.deepEqual(evaluateTransitionInvariants({ ...input, staticMotion: true },
    samples([expanded, ...contents], [expanded, ...contents])).missing, []);
});

test('T3 rejects highly visible sharp source content intersecting the leading ink or pause circle', () => {
  const sharp = actor(READER_LAUNCH_SHARP, { x: 32, y: 18, width: 26, height: 24, opacity: .82 });
  const icon = actor(READER_LAUNCH_LEADING_ICON, { x: 45, y: 21, width: 11, height: 11, opacity: .75 });
  const label = actor(READER_LAUNCH_LEADING_LABEL, { x: 52, y: 21, width: 36, height: 15, opacity: .75 });
  const pause = actor(READER_LAUNCH_PAUSE, { x: 40, y: 20, width: 16, height: 16, opacity: .84 });
  const proxyFly = actor(READER_LAUNCH_PROXY, { x: 240, y: 740, width: 24, height: 24 });
  const proxyExpand = actor(READER_LAUNCH_PROXY, { x: 210, y: 740, width: 94, height: 24 });
  for (const contender of [icon, label, pause]) {
    const input = request('launch', contender === pause ? 'autoPage' : 'tts', readerTransitionLaunchNodes('source'));
    assert.deepEqual(evaluateTransitionInvariants(input,
      samples([proxyFly, sharp], [proxyExpand, sharp, contender], [proxyExpand, contender])).violations,
      [{ rule: 'T3', frame: 1, code: 'sharp-and-capsule-content-overlap' }]);
  }
  const input = { ...request('launch', 'tts', readerTransitionLaunchNodes('source')), launchGeometry };
  const { source, first, before, moving, dot, expanded, dotSurface, capsuleSurface } = launchActors();
  const accepted = evaluateTransitionInvariants(input, samples([source], [first, sharp], before, moving,
    [dot, dotSurface],
    [expanded, capsuleSurface, { ...sharp, opacity: .1 }, icon, label, pause]));
  assert.deepEqual(accepted.violations, []);
  assert.deepEqual(accepted.observedRules, ['T3']);
});

test('T3 handoff witnesses the returning live card and permits the separate canonical capsule fade', () => {
  const input = { ...request('launch', 'autoPage', readerTransitionLaunchNodes('source')), launchHandoff: true };
  const live = actor('source', { y: 120 });
  const proxy = actor(READER_LAUNCH_PROXY, { y: 540 });
  const sourceShell = actor(READER_LAUNCH_SOURCE);
  const sharp = actor(READER_LAUNCH_SHARP);
  const pause = actor(READER_LAUNCH_PAUSE, { x: 40, y: 20, width: 16, height: 16 });
  const accepted = evaluateTransitionInvariants(input, samples([proxy], [proxy, live], [live]));
  assert.deepEqual(accepted.observedRules, ['T3']);
  assert.deepEqual(accepted.violations, []);
  assert.deepEqual(evaluateTransitionInvariants(input, samples([proxy], [proxy])).missing, ['T3:required-actor-unobserved']);
  assert.deepEqual(evaluateTransitionInvariants(input, samples([proxy], [proxy, live, sourceShell])).violations,
    [{ rule: 'T3', frame: 1, code: 'source-and-proxy-visible' }]);
  assert.deepEqual(evaluateTransitionInvariants(input, samples([proxy, sharp], [proxy, sharp, pause], [proxy, live])).violations,
    [{ rule: 'T3', frame: 1, code: 'sharp-and-capsule-content-overlap' }]);
});

test('T3 requires measured group bounds for both quick launch origins even when every other frame is correct', () => {
  for (const mode of ['autoPage', 'tts'] as const) {
    const id = mode === 'autoPage' ? 'reader-session-morph-quickAutoPage' : 'reader-session-morph-quickTts';
    const input = request('launch', mode, readerTransitionLaunchNodes(id));
    const { source, first, sharp, contents, before, moving, dot, dotSurface, expanded, capsuleSurface } = launchActors(mode);
    const frames = samples([{ ...source, id }], [first, sharp], before, moving,
      [dot, dotSurface], [expanded, capsuleSurface, ...contents]);
    const group = { ...launchGeometry.source, height: 285 };
    for (const sourceGroup of [undefined, { ...group, height: 0 }, { ...group, width: NaN }]) {
      const result = evaluateTransitionInvariants({ ...input, launchGeometry: { ...launchGeometry, sourceGroup } }, frames);
      assert.deepEqual(result.missing, ['T3:launch-source-group-unobserved']);
      assert.deepEqual(result.observedRules, []);
    }
    assert.deepEqual(evaluateTransitionInvariants({ ...input, launchGeometry: { ...launchGeometry, sourceGroup: group } }, frames),
      { observedRules: ['T3'], violations: [], missing: [] });
  }
});

test('T3 rejects using the full 3-row quick content group as the launch source', () => {
  const stripSource = { x: launchGeometry.source.x, y: launchGeometry.source.y, width: launchGeometry.source.width, height: 76 };
  const sourceGroup = { x: launchGeometry.source.x, y: launchGeometry.source.y, width: launchGeometry.source.width, height: 194 };
  const input = {
    ...request('launch', 'autoPage', readerTransitionLaunchNodes('source')),
    launchGeometry: { source: stripSource, dot: launchGeometry.dot, sourceGroup },
  };
  const { source, first, before, moving, dot, expanded, sharp, contents, dotSurface, capsuleSurface } = launchActors('autoPage');
  const stripNode = { ...source, ...stripSource };
  const stripFirst = { ...first, ...stripSource };
  const stripBefore = [
    { ...before[0], y: 540, width: 201, height: 59 },
    before[1],
    { ...before[2], y: 560 },
  ];
  const stripMoving = [
    { ...moving[0], y: 634, width: 122, height: 42 },
    moving[1],
    { ...moving[2], y: 650 },
  ];
  assert.deepEqual(
    evaluateTransitionInvariants(input, samples([stripNode], [stripFirst, sharp], stripBefore, stripMoving, [dot, dotSurface], [expanded, capsuleSurface, ...contents])),
    { observedRules: ['T3'], violations: [], missing: [] },
  );
  const fullGroupSource = { ...input, launchGeometry: { source: sourceGroup, dot: launchGeometry.dot, sourceGroup } };
  assert.deepEqual(
    evaluateTransitionInvariants(fullGroupSource, samples([source], [{ ...first, ...sourceGroup }, sharp], before, moving, [dot, dotSurface], [expanded, capsuleSurface, ...contents])).violations,
    [{ rule: 'T3', frame: 0, code: 'launch-source-is-full-group' }],
  );
  assert.deepEqual(
    evaluateTransitionInvariants(input, samples([stripNode], [{ ...first, ...sourceGroup }, sharp], before, moving, [dot, dotSurface], [expanded, capsuleSurface, ...contents])).violations,
    [{ rule: 'T3', frame: 1, code: 'launch-source-is-full-group' }],
  );
  const zeroHeightGroup = { ...input, launchGeometry: { source: stripSource, dot: launchGeometry.dot, sourceGroup: { ...sourceGroup, height: 0 } } };
  assert.deepEqual(
    evaluateTransitionInvariants(zeroHeightGroup, samples([stripNode], [stripFirst, sharp], stripBefore, stripMoving, [dot, dotSurface], [expanded, capsuleSurface, ...contents])),
    { observedRules: ['T3'], violations: [], missing: [] },
  );
});

test('T4 requires old-or-new live body and witnesses the requested chapter, with distinct chapter first lines', () => {
  const input = { ...request('chapter', 'advance', ['body', 'loading']), chapterBodyCount: 1, targetChapterIndex: 7 };
  const previous = actor('body', { bodyVisible: true, bodyAnchorId: 19, bodyAnchorY: 54, chapterIndex: 6 });
  const next = actor('body', { bodyVisible: true, bodyAnchorId: 21, bodyAnchorY: 82, chapterIndex: 7 });
  const accepted = evaluateTransitionInvariants(input, samples([previous], [next], [next]));
  assert.deepEqual(accepted.observedRules, ['T4']);
  assert.deepEqual(accepted.violations, []);
  assert.deepEqual(evaluateTransitionInvariants(input, samples([previous], [previous])).missing,
    ['T4:required-actor-unobserved']);
  assert.deepEqual(evaluateTransitionInvariants(input, samples([previous], [actor('body')])).missing,
    ['T4:required-actor-unobserved']);
});

test('T4 at deferred chapter submission must witness the retained origin before the requested chapter', () => {
  const input = { ...request('chapter', 'advance', ['body', 'loading']), chapterBodyCount: 1,
    originChapterIndex: 3, targetChapterIndex: 1 };
  const origin = actor('body', { bodyVisible: true, bodyAnchorId: 28, bodyAnchorY: 75, chapterIndex: 3 });
  const target = actor('body', { bodyVisible: true, bodyAnchorId: 41, bodyAnchorY: 75, chapterIndex: 1 });
  const unrelated = actor('body', { bodyVisible: true, bodyAnchorId: 39, bodyAnchorY: 75, chapterIndex: 2 });
  assert.deepEqual(evaluateTransitionInvariants(input, samples([origin], [target], [target])).observedRules, ['T4']);
  assert.deepEqual(evaluateTransitionInvariants(input, samples([origin], [origin], [origin])).missing,
    ['T4:required-actor-unobserved']);
  assert.deepEqual(evaluateTransitionInvariants(input, samples([target], [target], [target])).missing,
    ['T4:required-actor-unobserved']);
  assert.deepEqual(evaluateTransitionInvariants(input, samples([target], [origin])).missing,
    ['T4:required-actor-unobserved']);
  assert.deepEqual(evaluateTransitionInvariants(input, samples([unrelated], [target])).missing,
    ['T4:required-actor-unobserved']);
  assert.equal(evaluateTransitionInvariants(input, samples([origin, actor('loading')], [target]))
    .violations[0].code, 'cached-chapter-loading-visible');
});

test('T4 catches an admitted loading state, blank body, safe-top shift, and drift of the same paint anchor', () => {
  const input = { ...request('chapter', 'advance', ['body', 'loading']), chapterBodyCount: 1, targetChapterIndex: 7 };
  const previous = actor('body', { bodyVisible: true, bodyAnchorId: 19, bodyAnchorY: 54, chapterIndex: 6 });
  const next = actor('body', { bodyVisible: true, bodyAnchorId: 21, bodyAnchorY: 82, chapterIndex: 7 });
  assert.equal(evaluateTransitionInvariants(input, samples([previous], [previous, actor('loading')], [next]))
    .violations[0].code, 'cached-chapter-loading-visible');
  assert.equal(evaluateTransitionInvariants(input, samples([previous], [actor('body', { bodyVisible: false })], [next]))
    .violations[0].code, 'chapter-body-blank');
  assert.equal(evaluateTransitionInvariants(input, samples([previous], [{ ...next, y: 30 }], [next]))
    .violations[0].code, 'chapter-body-vertical-shift');
  assert.equal(evaluateTransitionInvariants(input, samples([previous], [next], [{ ...next, bodyAnchorY: 79 }]))
    .violations[0].code, 'chapter-first-line-vertical-shift');
});

test('R6-2.1 T3 rejects empty mid-flight frame and dropped proxy before expansion completes', () => {
  const { first, dot, expanded, contents, dotSurface, capsuleSurface } = launchActors('autoPage');
  const input = { ...request('launch', 'autoPage', readerTransitionLaunchNodes('source')), launchGeometry };
  const emptyFrameRes = evaluateTransitionInvariants(
    input,
    samples([first], [], [dot, dotSurface], [expanded, capsuleSurface, ...contents]),
  );
  assert.equal(emptyFrameRes.violations[0]?.code, 'launch-frame-empty');

  const droppedRes = evaluateTransitionInvariants(
    input,
    samples([first], [actor('unrelated')], [dot, dotSurface], [expanded, capsuleSurface, ...contents]),
  );
  assert.equal(droppedRes.violations[0]?.code, 'launch-proxy-dropped');

  const staticInput = { ...input, staticMotion: true };
  const staticSettled = evaluateTransitionInvariants(
    staticInput,
    samples([first], [actor('unrelated')], [expanded, capsuleSurface, ...contents]),
  );
  assert.equal(staticSettled.violations.some(v => v.code === 'launch-proxy-dropped'), false,
    'staticMotion launches must not false-fail launch-proxy-dropped');
});
