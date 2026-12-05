import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function production(name: string): string {
  return readFileSync(new URL(`../../entry/src/main/ets/features/reading/ui/${name}.ets`, import.meta.url), 'utf8');
}

function between(source: string, first: string, next: string): string {
  const start = source.indexOf(first);
  const end = source.indexOf(next, start + first.length);
  assert.ok(start >= 0 && end > start, `missing production boundary ${first}`);
  return source.slice(start, end);
}

test('mounted continuous reader publishes fragments and commits the scroll sample through the continuous owner', () => {
  const chapter = production('ReaderChapterSessionController');
  const page = production('ReaderPageChromeAndContinuousController');
  const view = production('ReaderViewportAndPrefsController');
  const surface = production('ReaderReadingSurfaceHost');

  assert.match(between(chapter, 'markReadingReady(', 'afterPageCommitted('), /rebuildContinuousFragments\(/);
  assert.match(between(page, 'continuousActive(', 'continuousVisibleScalar('), /this\.renderStageKind\(\) === 'continuous'/);
  assert.match(between(page, 'onContinuousScrollStopped(', 'onContinuousReachStart('), /exitProgress\.commitContinuous\(/);
  assert.match(view, /rebuildContinuousFragments\(/);
  assert.match(surface, /function ReaderReadingPinnedChrome\(\$\$: ReaderReadingPinnedChromeInput\)/);
});

test('registered system Back and hardware Escape use the same control-aware exit path', () => {
  const playback = production('ReaderPlaybackAndControlController');
  const page = production('ReaderPageChromeAndContinuousController');
  const experience = production('LocalReadingExperience');
  const surface = production('ReaderReadingSurfaceHost');

  assert.match(experience, /intent === 'navigation'[\s\S]*?chapterSession\.requestExit\(\)[\s\S]*?playbackAndControl\.requestBack\(\)/);
  assert.match(between(page, 'handleKeyEvent(', 'resetContinuousState('), /playbackAndControl\.requestBack\(\)/);
  assert.match(between(playback, 'requestBack(', 'switchSource('),
    /consumeKeyboardBack\(\)[\s\S]*?consumeTemporaryBack\([\s\S]*?backReaderControlHostSession\([\s\S]*?chapterSession\.requestExit\(\)/);
  assert.match(surface, /ReaderControlDirectoryHost\(\{[\s\S]*?\}\)\.zIndex\(/);
  assert.match(surface, /!\$\$\.actors\.playback\.controlVisible\(\) && \$\$\.actors\.capsule\.shouldShowSessionCapsule\(\)/);
  assert.match(surface, /sessionCapsuleLayout\(\)\.sessionX[\s\S]*?sessionCapsuleLayout\(\)\.sessionY/);
  assert.match(surface, /\.onTouch\(\(event: TouchEvent\): void => \$\$\.actors\.controlGeometry\.onBackdropTouch\(event\)\)/);
});

test('chapter entry and identity teardown retain exact Core state and transfer pending work', () => {
  const chapter = production('ReaderChapterSessionController');
  const experience = production('LocalReadingExperience');

  assert.match(between(chapter, 'private async openInitialChapter(', '// ---- Chapter acquisition'), /request\.offset\s*,/);
  assert.match(between(chapter, 'private tryRestorePersistedFirstFrame(', 'private initialChapterHost('),
    /gateway\.admitPreparedEntry\(snapshot\)[\s\S]*?entry\.requestedScalar/);
  assert.match(between(chapter, 'captureWindowRequest:', 'postFrame:'), /\.completeEntryChapter\(chapter,\s*isCurrent,\s*lane\)/);
  assert.match(chapter, /\.admitExpandedEntryWindow\(/);
  assert.match(chapter, /\.loadContentMetrics\(/);
  assert.match(between(chapter, 'onIdentityChanged(', 'onCatalogChanged('), /retireReadingSession\(/);
  assert.match(experience, /readingRecordGateway: ReadingRecordGateway =\s*this\.replaceRuntime\.getReadingRecordGateway\(\)/);
});

test('playback, preferences and search route their UI actions to the real application owners', () => {
  const chapter = production('ReaderChapterSessionController');
  const playback = production('ReaderPlaybackAndControlController');
  const viewport = production('ReaderViewportAndPrefsController');
  const experience = production('LocalReadingExperience');
  assert.match(between(playback, 'selectSearchResult(', 'canRefreshCurrentChapter('), /observeQuickSelection\(/);
  assert.doesNotMatch(between(playback, 'selectSearchResult(', 'canRefreshCurrentChapter('), /openChapterByIndex\(/);
  assert.match(chapter, /loadChapter\(this\.ctx\.route\.bookId\(\), chapterIndex, isCurrent, refreshContent, ctx\)/);
  assert.match(playback, /new ReaderTtsConfigurationHost\(/);
  assert.match(playback, /\.reconcilePending\(/);
  assert.match(playback, /\.commitTts\(/);
  assert.match(playback, /timerDurationMs: this\.ttsTimerDurationMs\(\)/);
  assert.match(playback, /\.importBundle\([\s\S]*?\.exportBundle\(/);
  assert.match(playback, /ReadingPrefetchHost\.forRuntime\(/);
  assert.match(viewport, /new ReaderReadingSystemEventHost\(/);
  assert.match(viewport, /\.setVolumeKeyHandler\(/);
  assert.match(viewport, /\.setScreenLockHandler\(/);
  assert.match(viewport, /this\.smartGesture\.attach\(/);
  assert.match(viewport, /this\.deferredWindowSettings = copyReaderSettingsSnapshot\(snapshot\)/);
  assert.match(experience, /changeAppearanceFontOrder:/);
});
