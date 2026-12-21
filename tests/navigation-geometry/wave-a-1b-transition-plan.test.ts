import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AppRouteCoordinator } from '../../entry/src/main/ets/app/AppRouteCoordinator.ts';
import { ReaderNavigation } from '../../entry/src/main/ets/app/navigation/ReaderNavigation.ts';
import {
  admitTransitionCallback,
  buildReaderTransitionPlan,
  resolveNativeTransitionMotion,
  resolveOverlayPopStackAction,
  resolveSettingsSubrouteMotion,
} from '../../entry/src/main/ets/app/navigation/ReaderTransitionPlan.ts';

test('AppRouteCoordinator.planTransition returns frozen immutable plans with explicit animator, stackCommand and recovery', () => {
  const coordinator = new AppRouteCoordinator() as unknown as {
    planTransition?: (
      from: string,
      fromDir: string,
      fromVisitId: number,
      next: unknown,
      ctx: unknown,
    ) => Record<string, unknown>;
  };
  assert.equal(typeof coordinator.planTransition, 'function', 'AppRouteCoordinator.planTransition must exist');

  const navigation = new ReaderNavigation();
  navigation.returns.rememberBookshelfReaderOrigin();
  const reading = navigation.show('reading');
  const downloads = navigation.openDownloads(
    { kind: 'readerRequest', detailKey: '' },
    () => ({ sourceId: 'local', bookId: 'a', title: 'A', author: '', addedAt: 1 }),
    () => { navigation.advance(); },
  );
  assert.ok(downloads);

  const pushPlan = coordinator.planTransition!('reading', 'detail', (reading as { visitId?: number }).visitId ?? 0, downloads, {
    routeMotion: 'push',
    foreground: true,
    readingSessionActive: true,
    hasReadingBook: true,
    readingOrigin: 'bookshelf',
    currentLane: () => 'bookshelf',
    targetVisitId: (downloads as { visitId?: number }).visitId ?? 0,
    stackVisitIds: [1, 2, 3],
  });
  assert.equal(pushPlan.animator, 'readerCover', 'keep-alive reading -> downloads must use readerCover');
  assert.equal(pushPlan.nativeAnimated, false, 'keep-alive reading -> downloads must keep native stack silent');
  assert.equal((pushPlan.stackCommand as { kind: string }).kind, 'overlayPush');
  assert.equal((pushPlan.recovery as { keepRetainedReaderAlive: boolean }).keepRetainedReaderAlive, true);
});

test('resolveSettingsSubrouteMotion returns explicit push/pop/tab directions for every settings transition', () => {
  assert.equal(resolveSettingsSubrouteMotion('settings-home', 'settings-general'), 'push');
  assert.equal(resolveSettingsSubrouteMotion('settings-general', 'settings-home'), 'pop');
  assert.equal(resolveSettingsSubrouteMotion('settings-backup', 'settings-webdav-config'), 'push');
  assert.equal(resolveSettingsSubrouteMotion('settings-webdav-config', 'settings-backup'), 'pop');
  assert.equal(resolveSettingsSubrouteMotion('settings-about', 'settings-licenses'), 'push');
  assert.equal(resolveSettingsSubrouteMotion('settings-licenses', 'settings-license'), 'push');
  assert.equal(resolveSettingsSubrouteMotion('settings-license', 'settings-licenses'), 'pop');
  assert.equal(resolveSettingsSubrouteMotion('settings-licenses', 'settings-about'), 'pop');
  assert.equal(resolveSettingsSubrouteMotion('settings-general', 'settings-backup'), 'tab');
});

test('admitTransitionCallback rejects stale transitionId or mismatched visitId and resolveNativeTransitionMotion honors plan', () => {
  const active = { transitionId: 7, toVisitId: 42 };
  assert.equal(admitTransitionCallback(active, 7, 42), true);
  assert.equal(admitTransitionCallback(active, 6, 42), false);
  assert.equal(admitTransitionCallback(active, 7, 41), false);
  assert.equal(admitTransitionCallback(undefined, 7, 42), false);

  const pushPlan = buildReaderTransitionPlan({
    transitionId: 10,
    generation: 5,
    fromRoute: 'settings',
    fromVisitId: 2,
    fromLane: 'settings',
    toRoute: 'downloads',
    toVisitId: 3,
    toLane: 'downloads',
    toDirectoryTarget: 'detail',
    fromReader: false,
    toReader: false,
    routeMotion: 'push',
    foreground: true,
    readingSessionActive: false,
    hasReadingBook: false,
    previousLane: 'settings',
    stackVisitIds: [2, 3],
    rootRoute: 'settings',
  });
  assert.equal(pushPlan.animator, 'native');
  assert.equal(pushPlan.stackCommand.kind, 'push');
  assert.equal(resolveNativeTransitionMotion(pushPlan, 'pop'), 'push', 'explicit plan must override fallback pop');

  const overlayPopPlan = buildReaderTransitionPlan({
    transitionId: 11,
    generation: 6,
    fromRoute: 'downloads',
    fromVisitId: 3,
    fromLane: 'downloads',
    toRoute: 'reading',
    toVisitId: 2,
    toLane: 'bookshelf',
    toDirectoryTarget: 'detail',
    fromReader: false,
    toReader: true,
    routeMotion: 'pop',
    foreground: true,
    readingSessionActive: true,
    hasReadingBook: true,
    previousLane: 'bookshelf',
  });
  assert.equal(overlayPopPlan.animator, 'readerCover');
  assert.equal(overlayPopPlan.nativeAnimated, false);
  assert.equal(overlayPopPlan.stackCommand.kind, 'overlayPop');
  assert.equal(resolveNativeTransitionMotion(overlayPopPlan, 'pop'), 'none');

  const localPlan = buildReaderTransitionPlan({
    transitionId: 12,
    generation: 7,
    fromRoute: 'bookshelf',
    fromVisitId: 1,
    fromLane: 'bookshelf',
    toRoute: 'search',
    toVisitId: 4,
    toLane: 'bookshelf',
    toDirectoryTarget: 'detail',
    fromReader: false,
    toReader: false,
    routeMotion: 'push',
    foreground: true,
    readingSessionActive: false,
    hasReadingBook: false,
    previousLane: 'bookshelf',
  });
  assert.equal(localPlan.animator, 'local');
  assert.equal(localPlan.nativeAnimated, false);
  assert.equal(localPlan.stackCommand.kind, 'noop');

  const popPlan = buildReaderTransitionPlan({
    transitionId: 13,
    generation: 8,
    fromRoute: 'sourceTools',
    fromVisitId: 6,
    fromLane: 'sourceTools',
    toRoute: 'source',
    toVisitId: 5,
    toLane: 'source',
    toDirectoryTarget: 'detail',
    fromReader: false,
    toReader: false,
    routeMotion: 'pop',
    foreground: true,
    readingSessionActive: false,
    hasReadingBook: false,
    previousLane: 'settings',
    stackVisitIds: [2, 5, 6],
    rootRoute: 'settings',
  });
  assert.deepEqual(popPlan.stackCommand, {
    kind: 'pop',
    targetRoute: 'source',
    targetVisitId: 5,
    popCount: 1,
    animated: true,
  });

  const clearPlan = buildReaderTransitionPlan({
    transitionId: 14,
    generation: 9,
    fromRoute: 'downloads',
    fromVisitId: 3,
    fromLane: 'downloads',
    toRoute: 'settings',
    toVisitId: 2,
    toLane: 'settings',
    toDirectoryTarget: 'detail',
    fromReader: false,
    toReader: false,
    routeMotion: 'pop',
    foreground: true,
    readingSessionActive: false,
    hasReadingBook: false,
    previousLane: 'settings',
    stackVisitIds: [2, 3],
    rootRoute: 'settings',
  });
  assert.deepEqual(clearPlan.stackCommand, {
    kind: 'clearToRoot',
    rootRoute: 'settings',
    rootVisitId: 2,
    animated: true,
    switchesTab: false,
  });
});

test('real ReaderNavigation settings -> source -> sourceTools -> pop source uses pre-pop stackVisitIds and plans pop (not replace)', () => {
  const nav = new ReaderNavigation();
  nav.openSettingsHome();
  const source = nav.openSourceManagement('settings', '', () => { nav.advance(); });
  assert.ok(source);
  const tools = nav.openSourceTools(() => { nav.advance(); });
  assert.ok(tools);
  const backToSource = nav.backFromSourceTools(() => { nav.advance(); });
  assert.ok(backToSource);

  const stackVisitIds = nav.preTransitionStackVisitIds();
  const coordinator = new AppRouteCoordinator();
  const plan = coordinator.planTransition('sourceTools', 'detail', tools.visitId ?? 0, backToSource, {
    routeMotion: backToSource.motion ?? 'pop',
    foreground: true,
    readingSessionActive: false,
    hasReadingBook: false,
    readingOrigin: 'detail',
    currentLane: () => 'sourceTools',
    stackVisitIds,
    rootRoute: 'settings',
    targetVisitId: backToSource.visitId,
  });
  assert.deepEqual(plan.stackCommand, {
    kind: 'pop',
    targetRoute: 'source',
    targetVisitId: source.visitId,
    popCount: 1,
    animated: true,
  });
});

test('D2 -> B overlayPop pops from.visitId=5 while keeping D1(3) intact and ignoring covered visitId=4', () => {
  const nestedPopPlan = buildReaderTransitionPlan({
    transitionId: 20,
    generation: 12,
    fromRoute: 'downloads',
    fromVisitId: 5,
    fromLane: 'downloads',
    toRoute: 'reading',
    toVisitId: 4,
    toLane: 'bookshelf',
    toDirectoryTarget: 'detail',
    fromReader: false,
    toReader: true,
    routeMotion: 'pop',
    foreground: true,
    readingSessionActive: true,
    hasReadingBook: true,
    previousLane: 'bookshelf',
    stackVisitIds: [1, 3, 4, 5],
    rootRoute: 'bookshelf',
  });
  assert.equal(nestedPopPlan.from.visitId, 5);
  assert.equal(nestedPopPlan.to.visitId, 4);
  assert.equal(nestedPopPlan.stackCommand.kind, 'overlayPop');
  assert.deepEqual(resolveOverlayPopStackAction([3, 5], nestedPopPlan.from.visitId, true), { kind: 'popTop' });
  assert.deepEqual(resolveOverlayPopStackAction([3, 5], nestedPopPlan.to.visitId, true), { kind: 'none' });
  assert.deepEqual(resolveOverlayPopStackAction([3], 3, true), { kind: 'popTop' });
  assert.deepEqual(resolveOverlayPopStackAction([3, 5, 6], 5, true), { kind: 'popToIndex', index: 0 });
  assert.deepEqual(resolveOverlayPopStackAction([3, 5], 3, true), { kind: 'clear' });
  assert.deepEqual(resolveOverlayPopStackAction([], 5, true), { kind: 'none' });
  assert.deepEqual(resolveOverlayPopStackAction([3], 0, false), { kind: 'none' });
  assert.deepEqual(resolveOverlayPopStackAction([3], 0, true), { kind: 'popTop' });
});
