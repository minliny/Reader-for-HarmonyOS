import assert from 'node:assert/strict';
import test from 'node:test';
import { ReaderSourceSwitchReveal } from '../../entry/src/main/ets/features/reading/presentation/ReaderSourceSwitchReveal.ts';
import { SourceSwitchCompletionPresentation }
  from '../../entry/src/main/ets/common/SourceSwitchCompletionPresentation.ts';
import {
  registerStrictHarmonyHooks, READING_COMMON_SPECIFIERS, READING_COMMON_SUFFIXES, STRICT_ARKUI_FRAME_CALLBACK_STUB,
} from '../helpers/strict-harmony-hooks.ts';

const playbackHooks = registerStrictHarmonyHooks({
  loadEts: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '../foundation/MotionSpec': 'export function motionAnimateParamDelayed() { return {}; }',
    '../../../app/ReaderTtsPrivacyPreferences': 'export class ReaderTtsPrivacyPreferences { static async read() { return {}; } }',
    '../../../app/ReaderWindowCoordinator': 'export class ReaderWindowCoordinator {}',
    '../../../ui/foundation/ReaderMotionPolicy': 'export function readerMotionReducedFadeParam() { return {}; }',
    '../../../ui/foundation/ReaderThemeRegistry': 'export function readerThemeDefinition() { return {}; }',
    '@kit.ArkUI': STRICT_ARKUI_FRAME_CALLBACK_STUB,
    '../application/ReadingPrefetchHost': 'export class ReadingPrefetchHost { static forRuntime() { return new ReadingPrefetchHost(); } createSessionToken() { return {}; } retireSession() {} }',
    '../application/ReaderTtsConfigurationHost': 'export class ReaderTtsConfigurationHost {}',
    '../application/ReadingPlatformBridge': 'export class ReaderTtsCredentialStore {}',
    '../application/ReaderTtsPreferenceHost': 'export class ReaderTtsPreferenceHost {}',
    '../application/ReaderTtsPreferencesGateway': 'export class ReaderTtsPreferencesGateway {}',
    '../application/ReaderTtsSessionCoordinator': 'export class ReaderTtsRuntimeBinding {} export class ReaderTtsSessionCoordinator {} export async function loadNextReaderTtsChapter() {}',
  },
  suffixes: READING_COMMON_SUFFIXES,
});
const { ReaderPlaybackAndControlController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPlaybackAndControlController.ets');
playbackHooks.deregister();

test('a source-switch reveal follows the exact rendered selection through same-selection reflow', () => {
  const reveal = new ReaderSourceSwitchReveal();
  const completion = new SourceSwitchCompletionPresentation('original', 'remote', 'book', 4, 'Source', 2, 10);
  const key = reveal.bind(completion, 10, 2);
  reveal.present(6, 10, false);
  assert.equal(reveal.matches(completion, 10, 2, 6, false), true);
  assert.equal(reveal.matches(completion, 10, 2, 6, true), false);
  assert.equal(reveal.matches(completion, 10, 2, 7, false), false);
  reveal.present(7, 10, false);
  assert.equal(reveal.matches(completion, 10, 2, 7, false), true);
  assert.equal(reveal.bind(completion, 11, 2), key);
  reveal.present(7, 11, false);
  assert.equal(reveal.matches(completion, 11, 2, 7, false), false);

  const epoch = reveal.consume(key);
  assert.equal(reveal.consumed(key), true);
  assert.equal(reveal.isEpoch(epoch), true);
  reveal.retire(undefined);
  assert.equal(reveal.isEpoch(epoch), false);
  reveal.clearPending();
  assert.equal(reveal.pendingAt(10, 2), false);
  assert.equal(reveal.consumed(key), true);
});

test('ReaderPlaybackAndControlController.onSourceSwitchPagePresented records presentation before matching reveal', () => {
  const completion = new SourceSwitchCompletionPresentation('orig', 'remote', 'book', 4, 'Source', 2, 10);
  const shown: Array<{ title?: string; message?: string }> = [];
  const overlay = { sourceSwitchRevealOpacity: 0 };
  let frameCallbacks = 0;
  let readerSwitchOwned = false;
  const ctx = {
    route: {
      sourceSwitchCompletion: () => completion,
      sourceSwitchCompletionVisible: () => true,
      readerSwitchPresentationOwns: () => readerSwitchOwned,
      sourceSwitchTransactionId: () => completion.transactionId,
      sourceSwitchRollbackInFlight: () => false,
      chapterSelectionToken: () => 10,
      uiContext: () => ({ postFrameCallback: () => { frameCallbacks += 1; } }),
      appForeground: () => true,
      clearSourceSwitchCompletion: () => {},
    },
    renderState: {
      session: { phase: 'loading' },
      published: { lifecycleGeneration: 2, mounted: true, exiting: false },
      overlay,
    },
    shared: {
      replaceRuntime: {},
      transientFeedback: {
        show: (_getUi: unknown, toast: { title?: string; message?: string }) => shown.push(toast),
      },
    },
  };
  const unexpectedMotion = (): never => assert.fail('source-switch reveal must not request launch or window policy changes');
  const launchMotion = {
    clearStaticCapsuleOrigin: unexpectedMotion,
    prepareControlOpen: unexpectedMotion,
    rememberCapsuleOriginOnHide: unexpectedMotion,
    cancel: unexpectedMotion,
    beginSessionCapsuleMorph: unexpectedMotion,
    acknowledgeAutoPageLaunch: unexpectedMotion,
    rememberStaticSessionCapsuleOrigin: unexpectedMotion,
    onSessionStopped: unexpectedMotion,
    syncTtsLaunchState: unexpectedMotion,
    waitForLaunchMotion: unexpectedMotion,
  };
  const effects = {
    session: unexpectedMotion,
    beginControlOpen: unexpectedMotion,
    advanceControlRender: unexpectedMotion,
    retireTurnInput: unexpectedMotion,
    cancelAutomaticPageStart: unexpectedMotion,
    requestExit: unexpectedMotion,
    refreshChapter: unexpectedMotion,
    hydrateCatalog: unexpectedMotion,
    advanceSpeechChapter: unexpectedMotion,
    commitSpeechProgress: unexpectedMotion,
    completeEntryWindow: unexpectedMotion,
    retryEntry: unexpectedMotion,
    followContinuousScalar: unexpectedMotion,
    followPagedSpeech: unexpectedMotion,
  };
  const controller = new ReaderPlaybackAndControlController(
    ctx as never, launchMotion, effects, unexpectedMotion, unexpectedMotion, unexpectedMotion,
  );
  assert.equal(controller.shouldShowSourceSwitchPreparation(), false, 'detail handoff uses normal reader loading');
  readerSwitchOwned = true;
  assert.equal(controller.shouldShowSourceSwitchPreparation(), true, 'reader-origin switch owns full-screen preparation');
  (controller as unknown as { sourceSwitchReveal: ReaderSourceSwitchReveal }).sourceSwitchReveal.bind(completion, 10, 2);
  controller.onSourceSwitchPagePresented(6, false);
  assert.equal(shown.length, 1);
  assert.match(shown[0].message ?? '', /Source/);
  assert.equal(overlay.sourceSwitchRevealOpacity, 1);
  assert.equal(frameCallbacks, 1);

  // Subsequent page presentations (even before/after retireSourceSwitch) must NEVER repeat toast or reveal.
  overlay.sourceSwitchRevealOpacity = 0;
  controller.onSourceSwitchPagePresented(7, false);
  controller.retireSourceSwitch(true);
  (controller as unknown as { sourceSwitchReveal: ReaderSourceSwitchReveal }).sourceSwitchReveal.bind(completion, 10, 2);
  controller.onSourceSwitchPagePresented(8, false);
  assert.equal(shown.length, 1);
  assert.equal(overlay.sourceSwitchRevealOpacity, 0);
  assert.equal(frameCallbacks, 1);
});
