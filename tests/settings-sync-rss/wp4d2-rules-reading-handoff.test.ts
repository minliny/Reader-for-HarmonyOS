import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { ReaderNavigationSnapshot } from '../../entry/src/main/ets/app/navigation/ReaderNavigation.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: { ...READING_COMMON_SPECIFIERS, '@ohos.file.fs': STRICT_HARMONY_FS_STUB },
  suffixes: READING_COMMON_SUFFIXES,
});
const { ReaderNavigation } = await import('../../entry/src/main/ets/app/navigation/ReaderNavigation.ts');
const { ReaderEntryStartupTrace } = await import('../../entry/src/main/ets/common/ReaderStartupTrace.ts');
const { ReadingEntryPresentation } = await import(
  '../../entry/src/main/ets/features/reading/presentation/ReadingEntryPresentation.ets'
);
const { ReaderReadingEntryActions } = await import(
  '../../entry/src/main/ets/app/composition/ReaderReadingEntryActions.ets'
);
const { ReaderSettingsJourney } = await import(
  '../../entry/src/main/ets/app/composition/ReaderSettingsJourney.ets'
);
hooks.deregister();

type ReadingOrigin = 'detail' | 'bookshelf';

interface HandoffEvent {
  readonly kind: 'publish' | 'endReading' | 'openRules' | 'openSettings';
  readonly route?: string;
  readonly sessionActive?: boolean;
}

function createRulesReadingHarness(origin: ReadingOrigin) {
  const navigation = new ReaderNavigation();
  if (origin === 'bookshelf') {
    navigation.show('bookshelf');
    navigation.returns.rememberBookshelfReaderOrigin();
  } else {
    navigation.show('detail');
  }
  navigation.prepareReaderDestination('reading');
  navigation.show('reading');

  const events: HandoffEvent[] = [];
  const owner = { downloads: { setDownloadReadingProtection: () => {} } } as unknown as ReaderRuntimeOwner;
  const entry = new ReadingEntryPresentation();
  entry.book = {
    sourceId: 's1',
    sourceName: '源',
    bookId: 'b1',
    title: '书',
    author: '作者',
    contentKind: 'text',
  };
  entry.verdict = 'readable';
  entry.sessionActive = true;
  const originalEndReading = entry.endReading.bind(entry);
  entry.endReading = (argOwner?: ReaderRuntimeOwner): void => {
    events.push({ kind: 'endReading', sessionActive: entry.sessionActive });
    originalEndReading(argOwner);
  };

  const publishSnapshot = (snapshot: ReaderNavigationSnapshot): void => {
    events.push({ kind: 'publish', route: snapshot.route, sessionActive: entry.sessionActive });
  };

  const actions = new ReaderReadingEntryActions(navigation, new ReaderEntryStartupTrace(), {
    runtime: () => owner,
    mounting: () => 1,
    entry: () => entry,
    search: () => ({
      host: { visibilityChanged: () => {} },
      admissionCandidates: () => [],
    } as never),
    sourceSwitch: () => ({ visible: false, pending: undefined, failureMessage: '' } as never),
    shelfBooks: () => [],
    removalPending: () => false,
    advance: (publish: boolean = true): number => {
      const snapshot = navigation.advance();
      if (publish) publishSnapshot(snapshot);
      return snapshot.generation;
    },
    show: (route, motion): void => {
      publishSnapshot(navigation.show(route, motion));
    },
    bindReader: () => {},
    restoreReaderReturn: () => false,
    entryPorts: () => ({
      current: () => true,
      projectionVisible: () => true,
      membership: () => ({ generation: 1, blocked: false, value: true }),
      confirmChapterPay: async () => false,
      cacheDecision: async () => false,
      notice: () => {},
      refreshShelf: () => {},
    }),
    sourceName: (id) => id,
    failure: () => {},
    afterOpening: (cb) => cb(),
    postFrame: (cb) => cb(),
    refreshNearEnd: () => {},
  });

  const journey = new ReaderSettingsJourney(navigation, {
    scope: () => ({ owner, instance: 1, mounting: 1, retired: false, inputAllowed: true }),
    ownsRuntime: (candidate: ReaderRuntimeOwner): boolean => candidate === owner,
    settings: () => ({
      open: () => { events.push({ kind: 'openSettings' }); },
    } as never),
    rules: () => ({
      open: () => { events.push({ kind: 'openRules' }); },
    } as never),
    reading: () => entry,
    readingActions: () => actions,
    advance: (publish: boolean = true): void => {
      const snapshot = navigation.advance();
      if (publish) publishSnapshot(snapshot);
    },
    publish: publishSnapshot,
    showBookshelf: () => {},
  });

  return { navigation, entry, events, journey };
}

test('WP-4D-2: entering rules from reader publishes rulesManagement before ending reading with no intermediate reading snapshot', () => {
  const harness = createRulesReadingHarness('detail');
  harness.journey.presentRulesFromReader();

  const publishRoutes = harness.events
    .filter((event): boolean => event.kind === 'publish')
    .map((event): string | undefined => event.route);
  assert.deepEqual(publishRoutes, ['rulesManagement']);
  const publishIndex = harness.events.findIndex((event): boolean => event.kind === 'publish');
  const endIndex = harness.events.findIndex((event): boolean => event.kind === 'endReading');
  assert.equal(publishIndex >= 0, true);
  assert.equal(endIndex >= 0, true);
  assert.equal(publishIndex < endIndex, true, 'rulesManagement must publish before endReading');
  assert.equal(harness.events[publishIndex].sessionActive, true, 'reading remains active until rules route publishes');
  assert.equal(harness.events[endIndex].sessionActive, true, 'endReading runs after the route switch');
  assert.equal(harness.navigation.snapshot().route, 'rulesManagement');
  assert.equal(harness.entry.sessionActive, false);
});

for (const origin of ['detail', 'bookshelf'] as const) {
  test(`WP-4D-2: returning from rules to reading (${origin}) atomically publishes only reading with the reader already active`, () => {
    const harness = createRulesReadingHarness(origin);
    harness.journey.presentRulesFromReader();
    harness.events.length = 0;

    harness.journey.returnFromRulesManagement();

    const publishRoutes = harness.events
      .filter((event): boolean => event.kind === 'publish')
      .map((event): string | undefined => event.route);
    assert.deepEqual(publishRoutes, ['reading']);
    assert.equal(harness.events.filter((event): boolean => event.kind === 'publish').length, 1);
    assert.equal(harness.events[0].sessionActive, true, 'reader session must be active before publishing reading');
    assert.equal(harness.navigation.snapshot().route, 'reading');
    assert.equal(harness.entry.sessionActive, true);
  });
}

test('WP-4D-2: returning from rules to settings keeps the settings return path unchanged', () => {
  const harness = createRulesReadingHarness('detail');
  harness.entry.book = undefined;
  harness.journey.openRulesManagement();
  harness.events.length = 0;

  harness.journey.returnFromRulesManagement();

  assert.equal(harness.navigation.snapshot().route, 'settings');
  assert.equal(harness.events.some((event): boolean => event.kind === 'openSettings'), true);
  assert.equal(harness.events.some((event): boolean => event.kind === 'openRules'), false);
});

test('R5-FB10: returning from rules when openReading is guarded out falls back to settings instead of stranding', () => {
  const harness = createRulesReadingHarness('detail');
  harness.journey.presentRulesFromReader();
  harness.events.length = 0;
  harness.entry.verdict = 'unreadable';
  (harness.entry.book as { sourceId: string }).sourceId = 'local';

  harness.journey.returnFromRulesManagement();

  assert.equal(harness.navigation.snapshot().route, 'settings');
  assert.equal(harness.events.some((event): boolean => event.kind === 'openSettings'), true);
});
