import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ETS_ROOT = path.join(ROOT, 'entry/src/main/ets');

function readEts(rel: string): string {
  return fs.readFileSync(path.join(ETS_ROOT, rel), 'utf8');
}

function extractMethodBody(source: string, headerPattern: RegExp): string {
  const match = headerPattern.exec(source);
  assert.ok(match, `Could not find method matching ${headerPattern}`);
  const braceStart = source.indexOf('{', match.index + match[0].length - 1);
  assert.ok(braceStart >= 0, `Could not find opening brace for ${headerPattern}`);
  let depth = 0;
  for (let i = braceStart; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(braceStart + 1, i);
    }
  }
  throw new Error(`Unclosed method body for ${headerPattern}`);
}

test('SharedDownloadScene restores sortTitle from snapshot before restoreScroll and persists it on toggle', () => {
  const sceneSource = readEts('features/downloads/ui/SharedDownloadScene.ets');
  const capturePaintBody = extractMethodBody(sceneSource, /private\s+capturePaint\s*\(\s*\)\s*:\s*void\s*\{/);
  const sortIdx = capturePaintBody.indexOf('this.sortTitle = this.view.sortTitle');
  const scrollIdx = capturePaintBody.indexOf('this.restoreScroll(');
  assert.ok(sortIdx >= 0, 'capturePaint must restore sortTitle from snapshot');
  assert.ok(scrollIdx >= 0, 'capturePaint must call restoreScroll');
  assert.ok(sortIdx < scrollIdx, 'this.sortTitle must be restored strictly before this.restoreScroll(');
  assert.match(sceneSource, /updateListFilter\(\{\s*sortTitle:\s*this\.sortTitle\s*\}\)/, 'SharedDownloadScene must persist sortTitle on toggle');
});

test('ReaderNavigation routeTrail owns readingOrigin, fromDownloads, bookshelfSettingsReturn, rulesManagementReturn without parallel slots', () => {
  const source = readEts('app/navigation/ReaderNavigation.ts');
  assert.doesNotMatch(source, /private\s+readingOriginRoute\b/);
  assert.doesNotMatch(source, /private\s+readingFromDownloads\b/);
  assert.doesNotMatch(source, /private\s+bookshelfSettingsReturn\b/);
  assert.doesNotMatch(source, /private\s+rulesManagementReturn\b/);
  assert.doesNotMatch(source, /private\s+detailReturnRoute\b/);
  assert.doesNotMatch(source, /private\s+detailReaderReturn\b/);
  assert.doesNotMatch(source, /private\s+source:\s*SourceOrigin\b/);
  assert.doesNotMatch(source, /private\s+download:\s*DownloadOrigin\b/);
  assert.match(source, /private\s+bookshelfDetailFocus\b/, 'bookshelfDetailFocus stays in place');
});

test('SettingsPage passes explicit push/pop direction instead of hardcoded push', () => {
  const settings = readEts('features/settings/ui/SettingsPage.ets');
  assert.doesNotMatch(
    settings,
    /ReaderRouteStackSurface\(\{[\s\S]*?routeMotion:\s*'push'/,
    'SettingsPage must not hardcode routeMotion: push',
  );
  assert.match(settings, /resolveSettingsSubrouteMotion\(/, 'SettingsPage must derive explicit subroute direction');
});

test('Index consumes immutable transition plan without secondary routeMotion derivation or redundant overlayActive', () => {
  const index = readEts('pages/Index.ets');
  assert.doesNotMatch(
    index,
    /this\.navigationOwner\.routeMotion\(\)/,
    'Index must not re-read navigationOwner.routeMotion() after transition planning',
  );
  assert.match(index, /planTransition\(/, 'Index must obtain an immutable transition plan from AppRouteCoordinator');
  assert.match(index, /stackVisitIds:\s*this\.navigationOwner\.preTransitionStackVisitIds\(\)/,
    'Index must pass pre-transition stackVisitIds so pop plans never degrade to replace');
  assert.match(index, /transitionPlan:\s*this\.activeTransitionPlan/, 'Index must forward activeTransitionPlan to ReaderRouteStackSurface');
  assert.doesNotMatch(index, /overlayActive:\s*this\.presentedReaderDetail\(\)/,
    'Index must not pass redundant overlayActive alongside detail');
});

test('ReaderRouteStackSurface removes popToName, nativePop override, and onRouteChanged microtask stitching', () => {
  const stack = readEts('app/navigation/ReaderRouteStackSurface.ets');
  assert.doesNotMatch(stack, /\.popToName\(/, 'ReaderRouteStackSurface must not pop by route name');
  assert.doesNotMatch(stack, /\bnativePop\s*\|\|/, 'ReaderRouteStackSurface must not let nativePop override explicit plan motion');
  const onRouteChanged = extractMethodBody(stack, /private\s+onRouteChanged\s*\(\s*\)\s*:\s*void\s*\{/);
  assert.doesNotMatch(onRouteChanged, /Promise\.resolve\(\)\.then/, 'onRouteChanged must not stitch props via microtask');
  assert.match(stack, /admitTransitionCallback\(/, 'ReaderRouteStackSurface must reject late callbacks by transitionId and visitId');
});

test('ReaderRouteStackSurface defers lastReconciledTransitionId past overlayPop retired guard and pops exact from.visitId', () => {
  const stack = readEts('app/navigation/ReaderRouteStackSurface.ets');
  assert.match(stack, /@Watch\('onReaderDetailSceneChanged'\)\s+readerDetailScene/,
    'readerDetailScene @Watch must invoke onReaderDetailSceneChanged');
  const sceneWatchBody = extractMethodBody(stack, /private\s+onReaderDetailSceneChanged\s*\(\s*\)\s*:\s*void\s*\{/);
  assert.match(sceneWatchBody, /phase\s*===\s*'retired'[\s\S]*?this\.(?:scheduleR|r)econcile\(\)/,
    'onReaderDetailSceneChanged must trigger reconcile() when readerDetailScene retires');

  const reconcileBody = extractMethodBody(stack, /private\s+reconcile\s*\(\s*\)\s*:\s*void\s*\{/);
  assert.doesNotMatch(reconcileBody, /\bplanMatchesRoute\b/, 'reconcile must narrow plan directly without planMatchesRoute boolean');
  const overlayPopIdx = reconcileBody.indexOf("cmd.kind === 'overlayPop'");
  assert.ok(overlayPopIdx >= 0, 'reconcile must handle overlayPop');
  const afterOverlayPop = reconcileBody.slice(overlayPopIdx);
  const retiredGuardIdx = afterOverlayPop.indexOf("this.readerDetailScene.phase !== 'retired'");
  const markIdx = afterOverlayPop.indexOf('this.lastReconciledTransitionId = plan.transitionId');
  assert.ok(retiredGuardIdx >= 0 && markIdx > retiredGuardIdx,
    'lastReconciledTransitionId must only be recorded after overlayPop passes the retired guard');
  assert.match(afterOverlayPop, /this\.popOverlayByVisitId\(plan\.from\.visitId\)/,
    'overlayPop must pop plan.from.visitId rather than covered targetVisitId');
  assert.doesNotMatch(afterOverlayPop.slice(0, 420), /popToDestination\(/,
    'overlayPop must never fall through to popToDestination/replaceDestination on covered reading visit');
});

test('ReaderRouteStackSurface callback admission, replacePath visitId sync, preview timeout slice, and motion none settle cleanly', () => {
  const stack = readEts('app/navigation/ReaderRouteStackSurface.ets');
  const nativeBody = extractMethodBody(stack, /private\s+nativeTransition\s*\([^)]*\)\s*:\s*NavigationAnimatedTransition\s*\{/);
  assert.match(nativeBody, /this\.transitionPlan/, 'isCurrentCallback must compare against live this.transitionPlan');
  assert.match(nativeBody, /if\s*\(\s*motion\s*===\s*'none'\s*\)\s*\{[\s\S]*?this\.completeRouteAnimation\(animation,\s*preview\)/,
    'motion === none must call completeRouteAnimation so reconcile is never blocked until deadline');

  const completeBody = extractMethodBody(stack, /private\s+completeRouteAnimation\s*\([^)]*\)\s*:\s*void\s*\{/);
  assert.match(completeBody, /replacePath\([\s\S]*?this\.destinationVisitIds/,
    'completeRouteAnimation must sync destinationVisitIds tail after NEW_INSTANCE replacePath');

  const resolvePreviewBody = extractMethodBody(stack, /private\s+resolvePreview\s*\([^)]*\)\s*:\s*void\s*\{/);
  assert.match(resolvePreviewBody, /if\s*\(\s*result\s*===\s*'commit'\s*\)\s*this\.destinationVisitIds\s*=\s*this\.destinationVisitIds\.slice\(\s*0,\s*this\.pathStack\.size\(\)\s*\)/,
    'preview timeout commit branch must slice destinationVisitIds to pathStack.size()');

  const coordinator = readEts('app/AppRouteCoordinator.ts');
  assert.doesNotMatch(coordinator, /changed\s*\?\s*1\s*:\s*1/, 'AppRouteCoordinator must not contain dead ternary changed ? 1 : 1');

  const journey = readEts('app/composition/ReaderDownloadJourney.ets');
  assert.match(journey, /origin\?\.readerRoute\s*===\s*'directory'[\s\S]*?openReaderControlDirectory/,
    'readerControl directory rebuild must call openReaderControlDirectory instead of openDetailDirectory');
});

test('ReaderRouteStackSurface settles superseded non-interactive animation with finishTransition and never leaks late proxy', () => {
  const stack = readEts('app/navigation/ReaderRouteStackSurface.ets');
  const reconcileBody = extractMethodBody(stack, /private\s+reconcile\s*\(\s*\)\s*:\s*void\s*\{/);
  assert.match(
    reconcileBody,
    /if\s*\(\s*superseded\s*\)\s*\{[\s\S]*?this\.settleAnimation\(active,\s*true\);[\s\S]*?names\s*=\s*this\.pathStack\.getAllPathName\(\);[\s\S]*?top\s*=\s*names\.length/,
    'superseded non-interactive animation must finishTransition and re-read names/top',
  );
  assert.doesNotMatch(reconcileBody, /this\.settleAnimation\(active,\s*false\)/,
    'superseded non-interactive stack mutation must never call cancelTransition');

  const nativeBody = extractMethodBody(stack, /private\s+nativeTransition\s*\([^)]*\)\s*:\s*NavigationAnimatedTransition\s*\{/);
  assert.match(
    nativeBody,
    /if\s*\(\s*!isCurrentCallback\(\)\s*\)\s*\{\s*this\.settleAnimation\(animation,\s*preview\s*!==\s*undefined\s*\?\s*preview\.result\s*===\s*'commit'\s*:\s*true\);\s*return;\s*\}/,
    'late transition(proxy) when !isCurrentCallback() must settle proxy to avoid leaking NavigationTransitionProxy',
  );
});

test('closing cleanups: EntryAbility window guard, Index wideSettings fromVisitId, ReaderTransitionPlan freezeStackCommand removed, pendingDownloadParentRestore owned by routeTrail', () => {
  const ability = readEts('entryability/EntryAbility.ets');
  const onForegroundBody = extractMethodBody(ability, /onForeground\s*\(\s*\)\s*:\s*void\s*\{/);
  assert.match(
    onForegroundBody,
    /if\s*\(\s*currentWindow\s*!==\s*undefined\s*\)\s*\{\s*ReaderWindowCoordinator\.reapplyChrome\(currentWindow\);\s*ReaderWindowCoordinator\.reapplyWindowPolicy\(currentWindow\);\s*\}/,
    'EntryAbility.onForeground must guard reapplyChrome/reapplyWindowPolicy against undefined currentWindow',
  );

  const index = readEts('pages/Index.ets');
  assert.match(index, /wideSettingsTransitionPlan\s*=\s*buildSurfaceTransitionPlan\(\{[\s\S]*?fromVisitId:\s*plan\.from\.visitId,/,
    'wideSettingsTransitionPlan must receive plan.from.visitId instead of already-updated currentVisitId');

  const plan = readEts('app/navigation/ReaderTransitionPlan.ts');
  assert.doesNotMatch(plan, /\bfreezeStackCommand\b/, 'empty freezeStackCommand wrapper must be removed');

  const nav = readEts('app/navigation/ReaderNavigation.ts');
  assert.doesNotMatch(nav, /private\s+pendingDownloadParentRestore\b/,
    'pendingDownloadParentRestore must not exist as a sidecar field on ReaderReturnNavigation');
  const rollbackInterface = extractMethodBody(nav, /export\s+interface\s+ReaderNavigationRollbackState\s*\{/);
  assert.doesNotMatch(rollbackInterface, /\bpendingDownloadParentRestore\b/,
    'pendingDownloadParentRestore must not exist as a sidecar field on ReaderNavigationRollbackState');
});
