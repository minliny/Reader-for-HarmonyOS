import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  READER_CONTROL_MR1_DOCK_TRANSLATE_Y,
  READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y,
  ReaderControlMotionFrameCache,
} from '../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts';
import {
  readerControlNativeMotionMode,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts';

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
  const layoutFirst = cache.sample(1, 0, 360, 700, 12, 320, undefined, 'legacy', false);
  const layoutSecond = cache.sample(1, 0, 360, 700, 12, 320, undefined, 'legacy', false);
  assert.equal(layoutFirst, layoutSecond);
  assert.equal(layoutFirst.visibility, 1);
  assert.equal(layoutFirst.topBar.opacity, 1);
  assert.equal(layoutFirst.topBar.translateY + 0, 0);
  assert.equal(layoutFirst.dock.opacity, 1);
  assert.equal(layoutFirst.dock.translateY + 0, 0);

  const hidden = cache.sample(0, 0, 360, 700, 12, 320, undefined, 'legacy', false);
  assert.equal(hidden.topBar.opacity, 0);
  assert.equal(hidden.topBar.translateY, READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y);
  assert.equal(hidden.dock.opacity, 0);
  assert.equal(hidden.dock.translateY, READER_CONTROL_MR1_DOCK_TRANSLATE_Y);

  const reducedHidden = cache.sample(0, 0, 360, 700, 12, 320, undefined, 'legacy', true);
  assert.equal(reducedHidden.topBar.opacity, 0);
  assert.equal(reducedHidden.topBar.translateY, 0);
  assert.equal(reducedHidden.dock.opacity, 0);
  assert.equal(reducedHidden.dock.translateY, 0);
});

test('ReaderControlPanel, the playback strip, and ReaderLibrarySearchSurface avoid renderGroup thrashing on resizing or per-frame animated subtrees', () => {
  const controlPanel = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderControlPanelHost.ets', import.meta.url),
    'utf8',
  );
  const panelSurface = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderControlPanelSurface.ets', import.meta.url),
    'utf8',
  );
  assert.equal(/\.renderGroup\s*\([^)]*(?:visualHeldPointerId|visualTransitionKind\s*!==\s*['"]['"])/.test(controlPanel + panelSurface), false,
    'ReaderControlPanel must not enable renderGroup during drag or morph');

  const playback = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderIslandRefinedControls.ets', import.meta.url),
    'utf8',
  );
  assert.equal(/\.renderGroup\s*\(/.test(playback), false,
    'The shared playback strip must not enable renderGroup while its AutoPage indicator animates');

  const searchSurface = readFileSync(
    new URL('../../entry/src/main/ets/features/search/ui/ReaderLibrarySearchSurface.ets', import.meta.url),
    'utf8',
  );
  assert.equal(/\.renderGroup\s*\(/.test(searchSurface), false,
    'ReaderLibrarySearchSurface must not enable renderGroup on height/clip-animating containers');
});

test('ReaderControlPanel isolates directSheet above scrim and base control dock without hiding underlying controls', () => {
  const controlPanel = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderControlPanelHost.ets', import.meta.url),
    'utf8',
  );
  const panelSurface = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderControlPanelSurface.ets', import.meta.url),
    'utf8',
  );
  const dock = controlPanel.match(/private Dock\([\s\S]*?(?=  @Builder)/)?.[0] ?? '';
  const scrim = panelSurface.slice(panelSurface.indexOf('export function ReaderControlPanelScrim('));
  assert.match(controlPanel, /this\.Dock\(\{ frame: this\.geometry\.baseLayoutFrame\(\), direct: false \}\)/);
  assert.match(controlPanel, /private usesNativeDirectSheet\(\): boolean \{[\s\S]*?return true;\s*\}/);
  assert.match(controlPanel, /surfaceWidth:\s*this\.moreSheetBudget\(\)\.surfaceWidth/);
  assert.doesNotMatch(controlPanel, /this\.Dock\(\{ frame: this\.geometry\.directSheetLayoutFrame\(\), direct: true \}\)/);
  assert.doesNotMatch(controlPanel, /if \(!this\.usesNativeDirectSheet\(\) && this\.geometry\.directSheetVisible\(\)\)/);
  assert.match(dock, /\.zIndex\(\$\$\.direct \? 4 : 2\)/);
  assert.match(scrim, /\.zIndex\(\$\$\.direct \? 3 : 1\)/);
  assert.doesNotMatch(dock.replace(/\$\$\.direct \? this\.motionPaint\.directSheetTranslate[XY] : 0/g, ''),
    /directSheetTranslate[XY]/);

  const directSheetBranch = panelSurface.match(/mode === 'directSheet'[\s\S]*?(?=const morph = mode === 'morph')/)?.[0];
  assert.ok(directSheetBranch, 'expected the native direct-sheet animation branch');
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
});

test('native sheet dismissal keeps the binding mounted and avoids starting a second control animation', () => {
  const host = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderControlPanelHost.ets', import.meta.url), 'utf8',
  );
  const runtime = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderControlPanelSurface.ets', import.meta.url), 'utf8',
  );
  const build = host.slice(host.indexOf('  build() {'));
  assert.match(build, /if \(this\.shouldMountNativeDirectSheet\(\)\) this\.NativeDirectSheet\(\);\s*if \(this\.motionPaint\.controlActorsRetained/);
  const nativeSheet = host.slice(host.indexOf('  private NativeDirectSheet('), host.indexOf('  private currentFacts('));
  assert.match(nativeSheet, /drainPendingClose:\s*true/);
  assert.match(nativeSheet, /onClosed:\s*\(\):\s*void => \{[\s\S]*?if \(this\.nativeDirectSheetRequested\(\)\) return;[\s\S]*?this\.nativeDirectSheetMounted = false;/);
  assert.match(runtime, /if \(nativeSheetExit\) \{[\s\S]*?this\.syncSettledVisualState\(settled, true\);[\s\S]*?return;[\s\S]*?this\.runNativeMotion\(/);
});
