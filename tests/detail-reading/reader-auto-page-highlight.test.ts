import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReaderAutoPageCoordinator } from '../../entry/src/main/ets/features/reading/ui/ReaderAutoPageCoordinator.ts';

test('auto-page cadence highlights only a text fragment in the admitted viewport', () => {
  let now = 0;
  let tick: (() => void) | undefined;
  const coordinator = new ReaderAutoPageCoordinator({
    now: () => now,
    schedule: callback => { tick = callback; return 1; },
    cancel: () => {},
    active: () => true,
    ready: () => true,
    canResumeTurn: () => false,
    turn: () => ({ kind: 'busy' }),
    changed: () => {},
  });
  const visible = ['', 'first', '', 'second', 'third', 'last', ''];
  const hasText = (fragment: string): boolean => fragment.length > 0;
  coordinator.start();
  coordinator.armPageTimer(true);
  assert.equal(coordinator.highlightVisibleFragment(visible, hasText), 'first');
  assert.equal(coordinator.highlightVisibleFragment(['', ''], hasText), undefined);

  now = 4000;
  assert.ok(tick);
  tick();
  assert.equal(coordinator.highlightVisibleFragment(visible, hasText), 'third');

  now = 8000;
  assert.ok(tick);
  tick();
  assert.equal(coordinator.highlightVisibleFragment(visible, hasText), 'last');
});

test('auto-page resumes a busy turn and re-arms countdown after pageCommitted or retryTurn', () => {
  let now = 0;
  let nextTimerId = 1;
  const scheduled = new Map<number, () => void>();
  let active = true;
  let ready = true;
  let turnResult: { kind: 'busy' } | { kind: 'started' } = { kind: 'busy' };
  let turnCalls = 0;
  const coordinator = new ReaderAutoPageCoordinator({
    now: () => now,
    schedule: callback => {
      const id = nextTimerId++;
      scheduled.set(id, callback);
      return id;
    },
    cancel: id => { scheduled.delete(id); },
    active: () => active,
    ready: () => ready,
    canResumeTurn: () => true,
    turn: () => {
      turnCalls += 1;
      return turnResult;
    },
    changed: () => {},
  });

  coordinator.start();
  coordinator.setSpeed(2);
  coordinator.armPageTimer(true);
  assert.equal(scheduled.size, 1);

  now = 2000;
  const firstTick = [...scheduled.values()][0];
  scheduled.clear();
  firstTick();
  assert.equal(turnCalls, 1);
  assert.equal(coordinator.snapshot().awaitingPageCommit, true);
  assert.equal(scheduled.size, 0);

  // Once the transient blocker clears, resumePendingTurn retries and parks on awaitingPageCommit.
  turnResult = { kind: 'started' };
  coordinator.resumePendingTurn();
  assert.equal(turnCalls, 2);
  assert.equal(coordinator.snapshot().awaitingPageCommit, true);
  assert.equal(scheduled.size, 0);

  // pageCommitted clears awaitingPageCommit and arms the next interval.
  coordinator.pageCommitted();
  assert.equal(coordinator.snapshot().awaitingPageCommit, false);
  assert.equal(coordinator.snapshot().remainingSeconds, 2);
  assert.equal(scheduled.size, 1);

  // Trigger another turn, then verify rollback via retryTurn + armPageTimer(true) restarts the countdown.
  now = 4000;
  const secondTick = [...scheduled.values()][0];
  scheduled.clear();
  secondTick();
  assert.equal(turnCalls, 3);
  assert.equal(coordinator.snapshot().awaitingPageCommit, true);
  const inFlightGeneration = coordinator.snapshot().generation;
  coordinator.retryTurn(inFlightGeneration);
  coordinator.armPageTimer(true);
  assert.equal(coordinator.snapshot().awaitingPageCommit, false);
  assert.equal(coordinator.snapshot().remainingSeconds, 2);
  assert.equal(scheduled.size, 1);

  now = 6000;
  const beforeBackground = [...scheduled.values()][0];
  scheduled.clear();
  beforeBackground();
  assert.equal(turnCalls, 4);
  const suspendedGeneration = coordinator.snapshot().generation;
  coordinator.pause('background');
  assert.equal(coordinator.snapshot().awaitingPageCommit, true);
  coordinator.retryTurn(suspendedGeneration);
  assert.equal(coordinator.snapshot().awaitingPageCommit, false);
  assert.equal(scheduled.size, 0);
  coordinator.resume();
  coordinator.armPageTimer(false);
  assert.equal(scheduled.size, 1);
});

test('captureMeasurementAfterLayout re-entrancy contract schedules a deferred rerun instead of dropping', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderPaginationController.ets', import.meta.url),
    'utf8',
  );
  assert.match(source, /if\s*\(this\.captureInProgress\)\s*\{\s*this\.captureRerunNeeded\s*=\s*true;/);
  assert.match(
    source,
    /finally\s*\{\s*this\.captureInProgress\s*=\s*false;\s*if\s*\(this\.captureRerunNeeded\)\s*\{\s*this\.captureRerunNeeded\s*=\s*false;/,
  );
});

test('ReaderPageTurnController.automaticSurfaceBlocked only enforces native session readiness for simulation mode', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderPageTurnController.ets', import.meta.url),
    'utf8',
  );
  assert.match(
    source,
    /automaticSurfaceBlocked\s*\(\s*\)\s*:\s*boolean\s*\{\s*return\s+this\.usesBookTurnSimulation\(\)\s*&&\s*\(this\.ctx\.renderState\.pageTurn\.bookTurnRuntimeFailed\s*\|\|\s*!this\.bridge\.session\.isReady\(\)\);/,
  );
});

test('LocalReadingExperience directoryActionsPort.interruptPlayback stops only TTS without resetting paused auto-page', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/LocalReadingExperience.ets', import.meta.url),
    'utf8',
  );
  const match = source.match(/interruptPlayback:\s*\(stopTts:\s*boolean\):\s*void\s*=>\s*\{[\s\S]*?\n\s*\},/);
  assert.ok(match, 'interruptPlayback handler must be present in LocalReadingExperience.ets');
  assert.doesNotMatch(match[0], /stopAutoPage/);
  assert.match(match[0], /if\s*\(stopTts\)\s*this\.playbackAndControl\.stopTts\(\)/);
});

test('J10 selection token, turn guards, manual pause, paused capsule, and lifecycle teardown invariants hold', async () => {
  const { readFileSync } = await import('node:fs');
  const paginationSrc = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderPaginationController.ets', import.meta.url),
    'utf8',
  );
  const pageTurnSrc = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderPageTurnController.ets', import.meta.url),
    'utf8',
  );
  const playbackSrc = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderPlaybackAndControlController.ets', import.meta.url),
    'utf8',
  );
  const auxSrc = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderAuxiliarySessionHost.ets', import.meta.url),
    'utf8',
  );
  const sessionSrc = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets', import.meta.url),
    'utf8',
  );
  const surfaceSrc = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderReadingSurfaceHost.ets', import.meta.url),
    'utf8',
  );
  const continuousSrc = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderPageChromeAndContinuousController.ets', import.meta.url),
    'utf8',
  );
  const expSrc = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/LocalReadingExperience.ets', import.meta.url),
    'utf8',
  );

  assert.match(paginationSrc, /published\.publishedSelectionToken\s*=\s*selectionToken/);
  assert.match(paginationSrc, /published\.materializedSelectionToken\s*=\s*selection/);
  assert.match(expSrc, /pageToken:\s*\(\):\s*number\s*=>\s*this\.renderState\.published\.publishedSelectionToken/);
  assert.match(expSrc, /materializedToken:\s*\(\):\s*number\s*=>\s*this\.renderState\.published\.materializedSelectionToken/);
  assert.match(pageTurnSrc, /loadingChapterIndex\s*!==\s*undefined/);
  assert.match(pageTurnSrc, /\.selectionPublished\(/);
  assert.match(pageTurnSrc, /this\.activePreparedOrigin\s*===\s*'autoTimer'/);
  assert.match(pageTurnSrc, /!this\.settlement\.commitStarted/);
  assert.match(playbackSrc, /manualInteraction\s*\([\s\S]*this\.ctx\.shared\.autoPage\.pause\('touch'\)/);
  assert.match(playbackSrc, /readerTtsSessionBlocksAutoPageStart/);
  assert.match(playbackSrc, /highlightVisibleFragment\s*\(/);
  assert.match(playbackSrc, /hideControl\(\)[^{}]*\{[^{}]*launchMotion\.rememberCapsuleOriginOnHide\(/);
  const renderStateSrc = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets', import.meta.url), 'utf8',
  );
  assert.match(renderStateSrc,
    /selectionPublished\(selection: number\): boolean \{\s*return this\.publishedSelectionToken === selection && this\.materializedSelectionToken === selection;/);
  assert.match(renderStateSrc, /autoStatus\s*===\s*'running'\s*\|\|\s*autoStatus\s*===\s*'paused'/);
  assert.match(auxSrc, /shouldShowSessionCapsule\(\)[^{}]*\{[^{}]*session\.playbackCapsuleActive\(\)/);
  assert.match(playbackSrc, /isSessionCapsuleVisible\(\)[^{}]*\{[^{}]*session\.playbackCapsuleActive\(\)/);
  assert.match(surfaceSrc, /onManualInteraction:\s*\(\):\s*void\s*=>\s*this\.actors!\.playback\.manualInteraction\(\)/);
  assert.equal((surfaceSrc.match(/onToggle:\s*\(\):\s*void\s*=>\s*this\.view!\.onToggleSessionCapsule\(\)/g) ?? []).length, 2);
  assert.match(expSrc, /onToggleSessionCapsule:[^{}]*\{[^{}]*sessionCapsuleType\(\)[^{}]*toggleTts\(\)[^{}]*toggleAutoPage\(\)/);
  assert.match(surfaceSrc, /ReaderSmartGestureShortcut/);
  assert.match(continuousSrc, /onContinuousManualInteraction\(\): void \{[^{}]*this\.effects\.manualInteraction\(\)/);
  assert.match(expSrc, /manualInteraction: \(\): void => this\.playbackAndControl\.manualInteraction\(\)/);
  assert.match(sessionSrc, /applyDeferredChapterSelection\s*\([\s\S]*directoryOps\.selectAnchor\(/);
  assert.match(sessionSrc, /refreshCurrentChapter\s*\([\s\S]*this\.ctx\.shared\.autoPage\.pause\('touch'\)/);
  assert.match(sessionSrc, /refreshCurrentChapter\s*\([\s\S]*directoryOps\.selectAnchor\(/);
  assert.match(sessionSrc, /autoPage\.cancelPendingTurn\(\);\s*autoPage\.dispose\(\);/);
  assert.match(sessionSrc, /this\.ctx\.shared\.autoPage\.stop\('lifecycle'\)/);
  function lifecycleBody(source: string, name: string, signature: string = ''): string {
    const match = source.match(new RegExp(`^  (?:private )?${name}\\(${signature}\\): void \\{\\n([\\s\\S]*?)^  \\}`, 'm'));
    assert.ok(match, `${name} must exist`);
    return match[1];
  }

  assert.doesNotMatch(pageTurnSrc, /this\.mount\(\)/);
  assert.match(lifecycleBody(expSrc, 'aboutToAppear'),
    /pageTurn\.mount\(\);\s*this\.chapterSession\.beginMountSession\(\);\s*this\.pageChromeAndContinuous\.startClock\(\);\s*this\.mountReadingPreferences\(\);\s*this\.auxiliarySession\.prepareOnMount\(\);\s*this\.chapterSession\.finishMountSession\(\);/);
  assert.match(lifecycleBody(expSrc, 'retirePlayback'),
    /chapterSession\.handoffBeforeRetiringPlayback\(\);\s*this\.playbackAndControl\.dispose\(\);\s*this\.chapterSession\.resetRetiredSession\(\);/);
  assert.match(lifecycleBody(sessionSrc, 'unmountSession'),
    /this\.mountedState = false;\s*this\.readyState = false;\s*this\.lifecycleToken \+= 1;\s*this\.ctx\.renderState\.session\.mounted = false;\s*this\.syncPublishedLifecycle\(\);\s*this\.hydration\.retireMount\(\);/);
  assert.match(lifecycleBody(expSrc, 'aboutToDisappear'),
    /this\.retirePlayback\(\);\s*this\.chapterSession\.unmountSession\(\);\s*this\.pageChromeAndContinuous\.stopClock\(\);\s*this\.pageChromeAndContinuous\.clearChapterPresentation\(\);\s*this\.pageTurn\.invalidate\(false\);\s*this\.retireRenderStage\(\(\): void => \{\s*this\.pageTurn\.dispose\(\);\s*this\.pageChromeAndContinuous\.resetContinuousState\(\);\s*this\.pagination\.dispose\(\);\s*this\.chapterSession\.closeGateway\(\);\s*this\.viewportAndPrefs\.resetConversionLoad\(\);\s*this\.viewportAndPrefs\.dispose\(\);\s*this\.auxiliarySession\.dispose\(\);\s*this\.chapterWindow\.clear\(\);/);
  assert.match(lifecycleBody(expSrc, 'restartReadingEntry'),
    /this\.retirePlayback\(\);\s*this\.auxiliarySession\.cancel\('sourceChanged'\);\s*this\.auxiliarySession\.clearStaticCapsuleOrigin\(\);\s*this\.chapterSession\.beginIdentityChange\(\);\s*this\.pageTurn\.invalidate\(false\);\s*this\.retireRenderStage\(\(\): void => \{\s*this\.pageTurn\.dispose\(\);\s*this\.pageChromeAndContinuous\.resetContinuousState\(\);\s*this\.pagination\.dispose\(\);\s*this\.chapterSession\.closeGateway\(\);\s*this\.chapterWindow\.clear\(\);\s*this\.pageTurn\.mount\(\);\s*this\.chapterSession\.resumeMountAfterIdentityChange\(\);\s*this\.pageTurnState\.renderStageVisible = true;/);
  assert.match(lifecycleBody(sessionSrc, 'beginIdentityChange'),
    /this\.mountedState = false;\s*this\.readyState = false;\s*this\.ctx\.renderState\.session\.mounted = false;\s*this\.ctx\.renderState\.session\.phase = 'loading';\s*this\.syncPublishedLifecycle\(\);/);
  const disposeTurn = lifecycleBody(pageTurnSrc, 'dispose');
  assert.doesNotMatch(disposeTurn, /this\.(?:invalidate|bridge\.releaseContent)\(/);
  assert.match(disposeTurn, /this\.clearBookmarkUnavailable\(\);[\s\S]*this\.bridge\.session\.release\(\);/);
  assert.match(lifecycleBody(pageTurnSrc, 'clearBookmarkUnavailable'),
    /clearTimeout\(this\.bookmarkUnavailableTimer\);[\s\S]*this\.bookmarkUnavailableOwner = '';\s*this\.ctx\.renderState\.overlay\.bookmarkUnavailableMessage = '';/);
  assert.match(lifecycleBody(expSrc, 'retireRenderStage', String.raw`cleanup: \(\) => void`),
    /this\.afterRenderStageDetached = cleanup;\s*if \(retiring\) return;\s*this\.pageTurn\.bridge\.releaseContent\(\);\s*const attached = this\.renderStageAttached;\s*this\.pageTurnState\.renderStageVisible = false;\s*if \(!attached\) this\.finishRenderStageRetirement\(\);/);
  assert.match(surfaceSrc, /if \(this\.pageTurn\.renderStageVisible\) \{[\s\S]*?\.onAttach\(\(\): void => this\.view!\.onRenderStageAttached\(\)\)\s*\.onDisAppear\(\(\): void => this\.view!\.onRenderStageDetached\(\)\);/);
  assert.match(expSrc, /onRenderStageDetached: \(\): void => \{\s*this\.renderStageAttached = false;\s*this\.finishRenderStageRetirement\(\);/);
  assert.match(lifecycleBody(expSrc, 'finishRenderStageRetirement'),
    /const cleanup = this\.afterRenderStageDetached;\s*this\.afterRenderStageDetached = undefined;\s*cleanup\?\.\(\);\s*\};\s*void this\.pageTurn\.bridge\.refreshTextures\(\)\.then\(release, release\);/);
  assert.match(expSrc, /@Watch\(['"]onAppForegroundChanged['"]\)/);
  assert.match(lifecycleBody(expSrc, 'onAppForegroundChanged'),
    /if \(this\.route\.appForeground\(\)\) \{\s*this\.brightnessSession\.refresh\(\);\s*this\.viewportAndPrefs\.requestReaderWindowChrome\(\);\s*this\.playbackAndControl\.scheduleTtsFollow\(\);/);
  assert.match(lifecycleBody(expSrc, 'onAppForegroundChanged'),
    /this\.viewportAndPrefs\.syncForegroundSystemPreferences\(\);\s*this\.playbackAndControl\.observePrefetchActivity\(\);/);
});
