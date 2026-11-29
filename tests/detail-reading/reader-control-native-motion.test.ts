import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  READER_CONTROL_MR1_DOCK_TRANSLATE_Y,
  READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y,
  ReaderControlMotionFrameCache,
} from '../../entry/src/main/ets/features/reading/ui/ReaderControlMotionGeometry.ts';
import { readerControlNativeMotionMode } from
  '../../entry/src/main/ets/features/reading/ui/ReaderControlNativeMotionPolicy.ts';

test('readerControlNativeMotionMode routes normal open/dismiss, morph, and directSheet off JS frame loop', () => {
  assert.equal(readerControlNativeMotionMode('open', false, false, false, -1, false), 'visibility');
  assert.equal(readerControlNativeMotionMode('dismiss', true, false, false, -1, false), 'visibility');
  assert.equal(readerControlNativeMotionMode('navigate', false, true, true, -1, false), 'directSheet');
  assert.equal(readerControlNativeMotionMode('navigate', false, false, true, -1, false), 'directSheet');
  assert.equal(readerControlNativeMotionMode('navigate', true, false, false, -1, false), 'moduleNavigate');
  assert.equal(readerControlNativeMotionMode('morph', false, false, false, -1, false), 'morph');
  assert.equal(readerControlNativeMotionMode('morph', true, false, false, -1, false), 'morph');
  assert.equal(readerControlNativeMotionMode('navigate', false, false, false, -1, false), 'morph');
});

test('readerControlNativeMotionMode keeps frameLoop for active drags and probed transitions', () => {
  assert.equal(readerControlNativeMotionMode('open', false, false, false, 3, false), 'frameLoop');
  assert.equal(readerControlNativeMotionMode('dismiss', false, false, false, 0, false), 'frameLoop');
  assert.equal(readerControlNativeMotionMode('open', false, false, false, -1, true), 'frameLoop');
  assert.equal(readerControlNativeMotionMode('dismiss', true, false, false, -1, true), 'frameLoop');
  assert.equal(readerControlNativeMotionMode('navigate', false, true, true, -1, true), 'frameLoop');
  assert.equal(readerControlNativeMotionMode('navigate', true, false, false, -1, true), 'frameLoop');
});

test('ReaderControlMotionFrameCache reuses cached visibility=1 layout frames and encodes hidden resting offsets', () => {
  const cache = new ReaderControlMotionFrameCache();
  const layoutFirst = cache.sample(1, 0, 360, 700, 12, 320, 0, undefined, 'legacy', false);
  const layoutSecond = cache.sample(1, 0, 360, 700, 12, 320, 0, undefined, 'legacy', false);
  assert.equal(layoutFirst, layoutSecond);
  assert.equal(layoutFirst.visibility, 1);
  assert.equal(layoutFirst.topBar.opacity, 1);
  assert.equal(layoutFirst.topBar.translateY + 0, 0);
  assert.equal(layoutFirst.dock.opacity, 1);
  assert.equal(layoutFirst.dock.translateY + 0, 0);

  const hidden = cache.sample(0, 0, 360, 700, 12, 320, 0, undefined, 'legacy', false);
  assert.equal(hidden.topBar.opacity, 0);
  assert.equal(hidden.topBar.translateY, READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y);
  assert.equal(hidden.dock.opacity, 0);
  assert.equal(hidden.dock.translateY, READER_CONTROL_MR1_DOCK_TRANSLATE_Y);

  const reducedHidden = cache.sample(0, 0, 360, 700, 12, 320, 0, undefined, 'legacy', true);
  assert.equal(reducedHidden.topBar.opacity, 0);
  assert.equal(reducedHidden.topBar.translateY, 0);
  assert.equal(reducedHidden.dock.opacity, 0);
  assert.equal(reducedHidden.dock.translateY, 0);
});

test('ReaderControlPanel, ReaderTtsWaveform, and ReaderLibrarySearchSurface avoid renderGroup thrashing on resizing or per-frame animated subtrees', () => {
  const controlPanel = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderControlPanel.ets', import.meta.url),
    'utf8',
  );
  assert.equal(/\.renderGroup\s*\([^)]*(?:visualHeldPointerId|visualTransitionKind\s*!==\s*['"]['"])/.test(controlPanel), false,
    'ReaderControlPanel must not enable renderGroup during drag or morph');

  const waveform = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderTtsWaveform.ets', import.meta.url),
    'utf8',
  );
  assert.equal(/\.renderGroup\s*\(/.test(waveform), false,
    'ReaderTtsWaveform must not enable renderGroup while bars animate every frame');

  const searchSurface = readFileSync(
    new URL('../../entry/src/main/ets/features/search/ui/ReaderLibrarySearchSurface.ets', import.meta.url),
    'utf8',
  );
  assert.equal(/\.renderGroup\s*\(/.test(searchSurface), false,
    'ReaderLibrarySearchSurface must not enable renderGroup on height/clip-animating containers');
});

test('ReaderControlPanel isolates directSheet above scrim and base control dock without hiding underlying controls', () => {
  const controlPanel = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderControlPanel.ets', import.meta.url),
    'utf8',
  );
  const dockIndex = controlPanel.indexOf(".id('reader-control-motion-dock')");
  const scrimIndex = controlPanel.indexOf(".id('reader-control-direct-sheet-scrim')");
  const sheetIndex = controlPanel.indexOf(".id('reader-control-direct-sheet-host')");
  assert.ok(dockIndex >= 0 && scrimIndex > dockIndex && sheetIndex > scrimIndex,
    'ReaderControlPanel must layer reader-control-motion-dock -> scrim -> reader-control-direct-sheet-host');
  const dockBlock = controlPanel.slice(dockIndex, scrimIndex);
  assert.equal(/directSheetTranslate[XY]/.test(dockBlock), false,
    'reader-control-motion-dock must not apply directSheetTranslateX/Y');

  const runtimeHost = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderControlPanelRuntimeHost.ets', import.meta.url),
    'utf8',
  );
  const directSheetBranch = runtimeHost.slice(
    runtimeHost.indexOf("mode === 'directSheet'"),
    runtimeHost.indexOf("mode === 'morph'"),
  );
  assert.equal(/paint\.dockOpacity\s*=\s*reduce\s*\?\s*0/.test(directSheetBranch), false,
    'directSheet motion must keep underlying paint.dockOpacity visible');

  const readingSurfaceHost = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderReadingSurfaceHost.ets', import.meta.url),
    'utf8',
  );
  const controlHostIndex = readingSurfaceHost.indexOf('ReaderControlDirectoryHost({');
  const launchStageIndex = readingSurfaceHost.indexOf('ReaderSessionLaunchStage({');
  assert.ok(controlHostIndex >= 0 && launchStageIndex > controlHostIndex);
  assert.equal(/\.visibility\([^)]*sourceSwitchVisible\(\)/.test(
    readingSurfaceHost.slice(controlHostIndex, launchStageIndex)), false,
  'ReaderReadingSurfaceHost must not hide ReaderControlDirectoryHost while SourceSwitchPanel scrim is open');

  const downloadSheets = readFileSync(
    new URL('../../entry/src/main/ets/features/downloads/ui/SharedDownloadSheets.ets', import.meta.url),
    'utf8',
  );
  const opsStart = downloadSheets.indexOf('function DownloadOperationsSurface(');
  const opsEnd = downloadSheets.indexOf('interface DownloadOperationsHeaderInput');
  assert.ok(opsStart >= 0 && opsEnd > opsStart);
  assert.equal(/\.opacity\([^)]*modal\.confirmation\(\)\.length/.test(downloadSheets.slice(opsStart, opsEnd)), false,
    'DownloadOperationsSurface must stay visible beneath DownloadConfirmationOverlay');
  const confirmStart = downloadSheets.indexOf('function DownloadConfirmationOverlay(');
  const confirmEnd = downloadSheets.indexOf('interface DownloadConfirmationSurfaceInput');
  assert.ok(confirmStart >= 0 && confirmEnd > confirmStart);
  assert.equal(/if\s*\([^)]*modal\.sheet\(\)\.length\s*===\s*0/.test(downloadSheets.slice(confirmStart, confirmEnd)), false,
    'DownloadConfirmationOverlay must unconditionally render its scrim over underlying sheets');
});
