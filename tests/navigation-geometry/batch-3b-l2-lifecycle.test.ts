import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';
import {
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { fileURLToPath } from 'node:url';
import {
  ReaderEditingVisibility,
  type ReaderEditingHost,
  type ReaderEditingTarget,
} from '../../entry/src/main/ets/ui/layout/ReaderEditingVisibility.ts';
import {
  setReaderTopInfoSuppressed,
  releaseReaderTopInfoSuppressed,
  setReaderSessionChromeOverlayActive,
  releaseReaderSessionChromeOverlayActive,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderPageChromeModel.ts';
import { SourceCheckSession } from '../../entry/src/main/ets/features/source/application/SourceCheckSession.ts';
import {
  ReaderTransientFeedback,
  READER_TRANSIENT_TOAST_STORAGE_KEY,
  invokeReaderTransientAction,
  publishReaderTransientFeedbackFromHost,
  registerReaderTransientHost,
  unregisterReaderTransientHost,
  type ReaderTransientTextObserver,
} from '../../entry/src/main/ets/ui/feedback/ReaderTransientFeedback.ts';
import { ReaderNavigation } from '../../entry/src/main/ets/app/navigation/ReaderNavigation.ts';
import { ReaderAppShortcutHost } from '../../entry/src/main/ets/app/composition/ReaderAppShortcutHost.ts';
import {
  ReaderContinuationState,
  parseReaderContinuationPayload,
  type ReaderContinuationPayload,
} from '../../entry/src/main/ets/app/ReaderContinuationState.ts';
import {
  ReaderSystemFileOpenQueue,
  SystemFileOpenRecoveryPendingError,
} from '../../entry/src/main/ets/app/composition/system-open/ReaderSystemFileOpenQueue.ts';

function registerShareStub(): ReturnType<typeof registerStrictHarmonyHooks> {
  return registerStrictHarmonyHooks({
    suffixes: {
      '/ReaderKnockShareHost': 'export class ReaderKnockShareHost { static setPayload() {} static clear() {} static setForeground() {} }',
    },
  });
}

function withMockAppStorage(run: (store: Map<string, unknown>) => void): void {
  const store = new Map<string, unknown>();
  const globalRecord = globalThis as Record<string, unknown>;
  const previous = globalRecord.AppStorage;
  globalRecord.AppStorage = {
    get: (key: string): unknown => store.get(key),
    setOrCreate: (key: string, value: unknown): void => { store.set(key, value); },
  };
  try {
    run(store);
  } finally {
    if (previous === undefined) delete globalRecord.AppStorage;
    else globalRecord.AppStorage = previous;
  }
}

function fakeEditingHost(id: string, queued: Array<() => void>): ReaderEditingHost {
  return {
    current: (): boolean => true,
    viewport: () => ({ left: 0, top: 0, width: 360, height: 600 }),
    metrics: () => ({
      ready: true,
      revision: 1,
      windowRect: { left: 0, top: 0, width: 360, height: 800 },
      windowWidthVp: 360,
      windowHeightVp: 800,
      keyboardHeightVp: 300,
      systemInsets: { top: 0, bottom: 0, left: 0, right: 0 },
      cutoutInsets: { top: 0, bottom: 0, left: 0, right: 0 },
      gestureInsets: { top: 0, bottom: 0, left: 0, right: 0 },
      navigationInsets: { top: 0, bottom: 0, left: 0, right: 0 },
      keyboardInsets: { top: 0, bottom: 300, left: 0, right: 0 },
      keyboardArea: { available: true, visible: true, rects: [{ left: 0, top: 500, width: 360, height: 300 }] },
    } as never),
    scroll: (): void => {},
    revealRegion: (task) => task,
    ...(id.length > 0 ? {} : {}),
  };
}

function fakeEditingTarget(id: string, queued: Array<() => void>, traceEvents: string[]): ReaderEditingTarget {
  return {
    id,
    current: (): boolean => true,
    measure: () => ({ field: { x: 0, y: 520, width: 320, height: 44 } }),
    afterLayout: (action: () => void): boolean => {
      queued.push(action);
      return true;
    },
    trace: (event: string): void => { traceEvents.push(`${id}:${event}`); },
  };
}

// ① D1-A1: settings-backup -> settings-webdav-config; old page unmount(hostA) must not clear hostB or dismiss targetB.
test('Batch 3B / D1-A1: ReaderEditingVisibility.unmount(host) ignores stale host after new host mounts', () => {
  const visibility = new ReaderEditingVisibility();
  const queued: Array<() => void> = [];
  const traces: string[] = [];
  const hostA = fakeEditingHost('backup', queued);
  const hostB = fakeEditingHost('webdav', queued);
  const targetB = fakeEditingTarget('webdav-url', queued, traces);

  visibility.mount(hostA);
  visibility.mount(hostB);
  visibility.focus(targetB);
  // Outgoing backup page unmounts its own host BEFORE layout callback runs:
  // MUST NOT clear hostB or dismiss targetB!
  visibility.unmount(hostA);
  assert.equal(queued.length, 1, 'layout callback for live targetB must remain queued');
  let calledReveal = false;
  const origMeasure = targetB.measure;
  targetB.measure = () => { calledReveal = true; return origMeasure(); };
  queued.shift()?.();
  assert.equal(calledReveal, true, 'live targetB callback must still execute measure() on hostB');

  // Matching hostB unmount clears host and dismisses targetB.
  visibility.unmount(hostB);
  queued.length = 0;
  visibility.refresh();
  assert.equal(queued.length, 0, 'unmounting the active hostB must dismiss targetB');
});

// ② D1-A3: ReaderShell remount new -> old dispose; old owner must not clear surviving session AppStorage chrome flags.
test('Batch 3B / D1-A3: AppStorage topInfo and sessionOverlay owners prevent stale dispose from clearing live session', () => {
  withMockAppStorage((store) => {
    const sessionA = { id: 'reader-A' };
    const sessionB = { id: 'reader-B' };

    setReaderTopInfoSuppressed(true, sessionA);
    setReaderSessionChromeOverlayActive(true, sessionA);
    assert.equal(store.get('readerTopInfoSuppressed'), true);
    assert.equal(store.get('readerSessionChromeOverlayActive'), true);

    // New reading session mounts before old session disposes.
    setReaderTopInfoSuppressed(true, sessionB);
    setReaderSessionChromeOverlayActive(true, sessionB);

    // Old session calling set*(false, sessionA) while session B holds true MUST NOT clear or steal owner!
    setReaderTopInfoSuppressed(false, sessionA);
    setReaderSessionChromeOverlayActive(false, sessionA);
    assert.equal(store.get('readerTopInfoSuppressed'), true, 'stale session A set(false) must not clear topInfoSuppressed');
    assert.equal(store.get('readerSessionChromeOverlayActive'), true, 'stale session A set(false) must not clear sessionChromeOverlayActive');

    // Old session disposes: MUST NOT clear surviving session B's chrome flags.
    releaseReaderTopInfoSuppressed(sessionA);
    releaseReaderSessionChromeOverlayActive(sessionA);
    assert.equal(store.get('readerTopInfoSuppressed'), true, 'stale session A must not clear topInfoSuppressed');
    assert.equal(store.get('readerSessionChromeOverlayActive'), true, 'stale session A must not clear sessionChromeOverlayActive');

    // New foreground session C reclaiming false clears stale leftover true so topInfo never sticks permanently.
    const sessionC = { id: 'reader-C' };
    setReaderTopInfoSuppressed(false, sessionC, true);
    assert.equal(store.get('readerTopInfoSuppressed'), false, 'active foreground reclaim(false) clears stale topInfoSuppressed');

    // Live session B disposes sessionChromeOverlayActive: clears cleanly.
    releaseReaderSessionChromeOverlayActive(sessionB);
    assert.equal(store.get('readerSessionChromeOverlayActive'), false);
  });
});

// ③ D1-A4: Stale WebDavConfigurationForm disappearing must not call onBusy(false, false) and unlock new page save.
test('Batch 3B / D1-A4: retiring stale WebDavConfigurationForm does not emit unguarded onBusy(false, false)', async () => {
  const hooks = registerStrictHarmonyHooks({
    loadEts: true,
    stripEtsDecorators: true,
    specifiers: {
      '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
      '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
      '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
      '../../../ui/foundation/ReaderTokens': 'export const TOK_BORDER_W=0;export const TOK_SPACE_MD=0;export const TOK_SPACE_SM=0;',
    },
    suffixes: {
      '/SyncGateway': `
        export class SyncGateway {
          constructor() {
            this.library = {
              libraryBackupConfiguration: () => globalThis.__b3bLoadConfig(),
            };
          }
          testConnection() { return Promise.resolve({ ok: true, note: 'ok' }); }
          saveConfig() { return Promise.resolve({ ok: true }); }
          resumeLibraryConfiguration() { return Promise.resolve(true); }
        }
      `,
      '/ReaderTransientFeedback': 'export class ReaderTransientFeedback { show() { return true; } reset() {} }',
      '/SyncWebDavCodec': 'export function canReuseSavedWebDavBackupPassword() { return false; }',
      '/ReaderPageShell': 'export const CategorySection={};export const PageBackBar={};export const ReaderSecondaryChrome={};export const ReaderButton={};export const ReaderFormField={};export const ReaderFormRow={};export const ReaderToggle={};export const ReaderPageState={};export const readerAppColor=()=>"";export const readerLineHeightFp=()=>0;export const TYPE_SYNC_ROW_LABEL={};export const TOK_BORDER_W=0;export const TOK_SPACE_MD=0;export const TOK_SPACE_SM=0;export const ReaderStandardPage={};export const readerPageAreaLength=()=>0;',
    },
    resolve(specifier) {
      if (specifier.startsWith('../../../ui/') && !specifier.endsWith('/ReaderTransientFeedback')) {
        return {
          url: 'data:text/javascript,export const CategorySection={};export const PageBackBar={};export const ReaderSecondaryChrome={};export const ReaderButton={};export const ReaderFormField={};export const ReaderFormRow={};export const ReaderToggle={};export const ReaderPageState={};export const readerAppColor=()=>"";export const readerLineHeightFp=()=>0;export const TYPE_SYNC_ROW_LABEL={};export const TOK_BORDER_W=0;export const TOK_SPACE_MD=0;export const TOK_SPACE_SM=0;export const ReaderStandardPage={};export const readerPageAreaLength=()=>0;',
          shortCircuit: true,
        };
      }
      return undefined;
    },
    load(url) {
      if (!url.endsWith('.ets')) return undefined;
      const raw = readFileSync(fileURLToPath(url), 'utf8');
      const stripped = raw
        .replace(/^  (?:@\w+\r?\n  (?:private )?\w+\([^\r\n)]*\)|build\(\)) \{(?:[^\r\n]*\}|\r?\n[\s\S]*?^  \})\r?$/gm, '')
        .replace(/@Component\s+(export\s+)?struct\s+(\w+)/g, '$1class $2')
        .replace(/^([ \t]*)(?:@\w+(?:\([^)\n]*\))?[ \t]*)+/gm, '$1');
      return {
        format: 'module',
        source: stripTypeScriptTypes(stripped, { mode: 'strip', sourceUrl: url }),
        shortCircuit: true,
      };
    },
  });
  const pendingLoad = Promise.withResolvers<{
    url: string; user: string; directory: string; allowInsecureTls: boolean; backupPasswordMissing: boolean;
  }>();
  (globalThis as Record<string, unknown>).__b3bLoadConfig = () => pendingLoad.promise;
  let WebDavConfigurationForm: new () => {
    formActive: boolean;
    onBusy: (busy: boolean, abortable?: boolean) => void;
    aboutToAppear: () => void;
    aboutToDisappear: () => void;
    retire: () => void;
  };
  let ReaderWebDavConfigPage: new () => {
    current: boolean;
    opening: number;
    isOpeningCurrent: (opening: number) => boolean;
    onBusy: (busy: boolean, abortable?: boolean, opening?: number) => void;
    aboutToDisappear: () => void;
    busyOwned: boolean;
  };
  try {
    ({ WebDavConfigurationForm, ReaderWebDavConfigPage } = await import(
      '../../entry/src/main/ets/features/sync/ui/ReaderWebDavConfigPage.ets'
    ));
  } finally {
    hooks.deregister();
  }

  const busyEvents: Array<[boolean, boolean | undefined]> = [];
  const form = new WebDavConfigurationForm();
  form.formActive = true;
  form.onBusy = (busy: boolean, abortable?: boolean): void => {
    busyEvents.push([busy, abortable]);
  };
  form.aboutToAppear();
  assert.deepEqual(busyEvents, [[true, false]]);

  // Form that does NOT own busy (already retired/released) disappearing MUST NOT emit onBusy(false, false).
  busyEvents.length = 0;
  form.formActive = false;
  form.aboutToDisappear();
  // First retire released its own load busy; a second disappear/retire must NOT emit another unguarded false.
  assert.deepEqual(busyEvents, [[false, false]], 'first retire releases only its own load busy');
  busyEvents.length = 0;
  form.retire();
  assert.deepEqual(busyEvents, [], 'stale unowned retire must NOT emit unguarded onBusy(false, false) and unlock new opening');

  pendingLoad.resolve({ url: '', user: '', directory: '', allowInsecureTls: false, backupPasswordMissing: true });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(busyEvents, [], 'late load completion after disappear must stay silent');

  // Verify real ReaderWebDavConfigPage keeps immutable opening and rejects stale aboutToDisappear after rapid re-entry.
  let liveOpening = 1;
  let webdavBusy = true;
  let onBusyCalls = 0;
  const page1 = new ReaderWebDavConfigPage();
  page1.opening = 1;
  page1.current = true;
  page1.busyOwned = true;
  page1.isOpeningCurrent = (opening: number): boolean => opening === liveOpening;
  page1.onBusy = (busy: boolean, abortable?: boolean, opening?: number): void => {
    onBusyCalls += 1;
    if (opening !== liveOpening) return;
    webdavBusy = busy && abortable !== true;
  };
  // Rapid re-entry bumps liveOpening to 2 while page1 is still tearing down with current=true.
  liveOpening = 2;
  page1.aboutToDisappear();
  assert.equal(onBusyCalls, 0, 'old ReaderWebDavConfigPage disappearing after rapid re-entry must NOT even emit onBusy');
  assert.equal(webdavBusy, true, 'old ReaderWebDavConfigPage disappearing after rapid re-entry must NOT unlock opening #2');
  assert.equal(page1.opening, 1, 'old page instance opening identity stays immutable');
});

// ④ D1-A5: Two SourceCheckSheet subscribers; detaching one must preserve presentationAttached and surviving projection.
test('Batch 3B / D1-A5: SourceCheckSession.detachView keeps surviving subscriber projection attached', () => {
  const session = new SourceCheckSession({
    checkSources: async () => [],
  } as never);
  const sources = [{
    sourceId: 's1',
    bookSourceName: 'Source 1',
    bookSourceUrl: 'https://a.example',
    baseUrl: 'https://a.example',
    bookSourceGroup: '',
    enabled: true,
    enabledExplore: false,
    bookSourceType: 0,
  }] as never[];
  session.open(['s1'], sources);

  const eventsA: number[] = [];
  const eventsB: number[] = [];
  const listenerA = (snap: { presentationAttached: boolean; rows: Array<{ key: string }> }): void => {
    eventsA.push(snap.presentationAttached ? 1 : 0);
  };
  const listenerB = (snap: { presentationAttached: boolean; rows: Array<{ key: string }> }): void => {
    eventsB.push(snap.presentationAttached ? 1 : 0);
  };

  session.attachView(listenerA, { reduceMotion: false, actionBlocked: false, toggling: false, busy: false });
  session.attachView(listenerB, { reduceMotion: true, actionBlocked: true, toggling: false, busy: false });

  // Detach current projection owner (listenerB) while listenerA is still alive:
  // presentationAttached must stay true and viewProjection must fall back to listenerA's projection.
  const afterDetachBFirst = session.detachView(listenerB);
  assert.equal(afterDetachBFirst.presentationAttached, true, 'presentationAttached must stay true while listenerA is subscribed');
  assert.equal(
    (session as unknown as { viewProjection?: { reduceMotion: boolean } }).viewProjection?.reduceMotion,
    false,
    'detaching viewProjectionOwner (listenerB) must fall back to surviving listenerA projection',
  );

  // Detach last remaining subscriber (listenerA): now presentationAttached and viewProjection clear.
  const afterDetachA = session.detachView(listenerA);
  assert.equal(afterDetachA.presentationAttached, false, 'presentationAttached clears only when last subscriber detaches');
  assert.equal(
    (session as unknown as { viewProjection?: unknown }).viewProjection,
    undefined,
    'viewProjection clears only when last subscriber detaches',
  );

  // Throwing subscriber (during retire emit) and self-unsubscribing subscriber must not starve sibling listeners or leak on retire().
  let siblingCalls = 0;
  let removedDuringEmitCalls = 0;
  const removedDuringEmit = (): void => { removedDuringEmitCalls += 1; };
  const throwingListener = (snap: { retired: boolean }): void => {
    if (!snap.retired) return;
    session.detachView(removedDuringEmit);
    throw new Error('SUBSCRIBER_BOOM');
  };
  const siblingListener = (): void => { siblingCalls += 1; };
  session.attachView(throwingListener);
  session.attachView(removedDuringEmit);
  session.attachView(siblingListener);
  const callsBeforeRetire = siblingCalls;
  const retiredSnap = session.retire('retired');
  assert.equal(retiredSnap.retired, true);
  assert.equal(siblingCalls, callsBeforeRetire + 1, 'sibling listener must still run after throwing subscriber');
  assert.equal(removedDuringEmitCalls, 1, 'listener detached mid-emit must not fire stale snapshot');
  assert.equal((session as unknown as { listeners: Set<unknown> }).listeners.size, 0, 'retire() must clear listeners');
  assert.equal((session as unknown as { viewProjectionOwner?: unknown }).viewProjectionOwner, undefined, 'retire() must clear viewProjectionOwner');
  assert.equal((session as unknown as { listenerProjections: Map<unknown, unknown> }).listenerProjections.size, 0, 'retire() must clear listenerProjections');
});

// ⑤ D1-B4 / D1-B6: Wide/narrow switch new attach -> old detach must preserve live scroller/sampler/renderStageAttached.
test('Batch 3B / D1-B4 & D1-B6: mount-token-guarded continuous scroller, programmatic scroll, and anchor sampler ignore stale detach', async () => {
  const hooks = registerStrictHarmonyHooks({
    loadEts: true,
    specifiers: {
      '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
      '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
      '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
      '@kit.InputKit': 'export const inputConsumer = {}; export const KeyCode = {}; export default {};',
    },
    suffixes: {
      '/ReaderAppearanceGateway': 'export class ReaderAppearanceGateway {}',
      '/ReaderCustomFontHost': 'export class ReaderCustomFontHost {}',
      '/ReaderRuntimeStartup': 'export function createReaderCoreRuntimeAsync() { return Promise.resolve({}); } export function readReaderCoreRuntimeStatus() { return {}; }',
      '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static current() { return undefined; } static isCurrent() { return false; } }',
      '/ReaderRuntimeImageResources': 'export class ReaderRuntimeImageResources {} export function readingImageResourcesOf() { return undefined; }',
      '/ReaderReadingSystemEventHost': 'export class ReaderReadingSystemEventHost {}',
      '/ReaderWindowCoordinator': 'export class ReaderWindowCoordinator { static metrics() { return {}; } static setReaderChromeAllowed() {} static requestAppWindowPolicy() { return Promise.resolve(); } } export class ReaderWindowChromeStyle {} export class ReaderWindowPolicy {} export class ReaderWindowPolicyOwner {}',
      '/ReaderSystemShareHost': 'export class ReaderSystemShareHost {} export class HarmonyReaderGrip {}',
      '/HarmonyReaderGrip': 'export class ReaderSystemShareHost {} export class HarmonyReaderGrip {}',
    },
    resolve(specifier, context) {
      if (specifier.includes('/platform/')) {
        const parentURL = (context as { parentURL?: string })?.parentURL;
        if (parentURL) {
          const base = new URL(specifier, parentURL);
          for (const ext of ['.ts', '.ets']) {
            const candidate = `${fileURLToPath(base)}${ext}`;
            if (fs.existsSync(candidate)) {
              const raw = readFileSync(candidate, 'utf8');
              const names = new Set<string>();
              for (const m of raw.matchAll(/\bexport\s+(?:async\s+)?(?:function|class|const|let|var|enum|struct)\s+([A-Za-z_]\w*)/g)) {
                names.add(m[1]);
              }
              const lines = Array.from(names, (name: string): string => `export const ${name} = class {};`);
              lines.push('export default {};');
              return {
                url: `data:text/javascript,${encodeURIComponent(lines.join('\n'))}`,
                shortCircuit: true,
              };
            }
          }
        }
      }
      return undefined;
    },
    load(url) {
      if (!url.endsWith('.ets')) return undefined;
      const raw = readFileSync(fileURLToPath(url), 'utf8')
        .replace(/\bimport\s+lazy\s+/g, 'import ');
      if (!url.endsWith('/ReaderPageChromeAndContinuousController.ets') &&
        !url.endsWith('/ReaderViewportAndPrefsController.ets')) {
        const names = new Set<string>();
        for (const m of raw.matchAll(/\bexport\s+(?:async\s+)?(?:function|class|const|let|var|enum|struct)\s+([A-Za-z_]\w*)/g)) {
          names.add(m[1]);
        }
        for (const m of raw.matchAll(/\bexport\s*\{([^}]+)\}/g)) {
          for (const part of m[1].split(',')) {
            const trimmed = part.trim().replace(/^type\s+/, '');
            if (!trimmed) continue;
            const alias = trimmed.includes(' as ') ? trimmed.split(' as ').pop()!.trim() : trimmed;
            if (/^[A-Za-z_]\w*$/.test(alias)) names.add(alias);
          }
        }
        const stubLines = Array.from(names, (name: string): string => `export const ${name} = class {};`);
        stubLines.push('export default {};');
        return {
          format: 'module',
          source: stubLines.join('\n'),
          shortCircuit: true,
        };
      }
      return undefined;
    },
  });
  let ReaderPageChromeAndContinuousController: new (ctx: object, effects: object) => {
    bindContinuousScroller: (scroller: object | undefined, mountToken?: object) => void;
    bindContinuousProgrammaticScroll: (begin: (() => void) | undefined, mountToken?: object) => void;
    continuousScroller?: object;
    continuousProgrammaticScroll?: (() => void);
  };
  let ReaderViewportAndPrefsController: new (ctx: object, effects: object) => {
    bindContinuousAnchorSampler: (sample: (() => void) | undefined, mountToken?: object) => void;
    sampleContinuousAnchor: () => void;
  };
  try {
    ({ ReaderPageChromeAndContinuousController } = await import(
      '../../entry/src/main/ets/features/reading/ui/ReaderPageChromeAndContinuousController.ets'
    ));
    ({ ReaderViewportAndPrefsController } = await import(
      '../../entry/src/main/ets/features/reading/ui/ReaderViewportAndPrefsController.ets'
    ));
  } finally {
    hooks.deregister();
  }

  const tokenA = {};
  const tokenB = {};
  const scrollerA = { id: 'scroller-A' };
  const scrollerB = { id: 'scroller-B' };
  let sampleCallsA = 0;
  let sampleCallsB = 0;
  const scrollFnA = (): void => {};
  const scrollFnB = (): void => {};

  const chromeCtrl = new ReaderPageChromeAndContinuousController({
    renderState: { published: { continuousRenderContent: false }, chrome: {}, pageTurn: {}, session: {} },
    shared: {},
    route: {},
  }, {});
  chromeCtrl.bindContinuousScroller(scrollerA, tokenA);
  chromeCtrl.bindContinuousProgrammaticScroll(scrollFnA, tokenA);
  // New stage B attaches BEFORE old stage A detaches.
  chromeCtrl.bindContinuousScroller(scrollerB, tokenB);
  chromeCtrl.bindContinuousProgrammaticScroll(scrollFnB, tokenB);
  // Old stage A detaches: MUST NOT clear B's scroller or programmatic scroll.
  chromeCtrl.bindContinuousScroller(undefined, tokenA);
  chromeCtrl.bindContinuousProgrammaticScroll(undefined, tokenA);
  assert.equal(chromeCtrl.continuousScroller, scrollerB, 'stale stage A detach must preserve live scrollerB');
  assert.equal(chromeCtrl.continuousProgrammaticScroll, scrollFnB, 'stale stage A detach must preserve live scrollFnB');
  // Live stage B detaches: clears cleanly.
  chromeCtrl.bindContinuousScroller(undefined, tokenB);
  chromeCtrl.bindContinuousProgrammaticScroll(undefined, tokenB);
  assert.equal(chromeCtrl.continuousScroller, undefined);
  assert.equal(chromeCtrl.continuousProgrammaticScroll, undefined);

  const viewportCtrl = new ReaderViewportAndPrefsController({}, {});
  viewportCtrl.bindContinuousAnchorSampler(() => { sampleCallsA += 1; }, tokenA);
  viewportCtrl.bindContinuousAnchorSampler(() => { sampleCallsB += 1; }, tokenB);
  viewportCtrl.bindContinuousAnchorSampler(undefined, tokenA);
  viewportCtrl.sampleContinuousAnchor();
  assert.equal(sampleCallsA, 0);
  assert.equal(sampleCallsB, 1, 'stale stage A detach must preserve live anchor sampler B');
  viewportCtrl.bindContinuousAnchorSampler(undefined, tokenB);
  viewportCtrl.sampleContinuousAnchor();
  assert.equal(sampleCallsB, 1, 'detaching active stage B must clear anchor sampler');
});

// ⑥ D1-B10: Same-text dedupe does not retire; genuine overwrite retires previous textObserver exactly once.
test('Batch 3B / D1-B10: ReaderTransientFeedback dedupe does not retire and host overwrite retires previous observer once', () => {
  withMockAppStorage((store) => {
    store.set('readerAppForeground', true);
    const feedback = new ReaderTransientFeedback();
    const retired: number[] = [];
    const makeObserver = (label: number): ReaderTransientTextObserver => ({
      textOptions: () => undefined,
      onPublished: () => {},
      onLayout: () => true,
      onRetired: () => { retired.push(label); },
    });

    // First toast with observer 1.
    assert.equal(feedback.show(() => ({}), { message: '已保存', key: 'save', textObserver: makeObserver(1) }, () => true), true);
    // Same-key dedupe must NOT retire observer 1.
    assert.equal(feedback.show(() => ({}), { message: '已保存', key: 'save', textObserver: makeObserver(2) }, () => true), false);
    assert.deepEqual(retired, [], 'same-text dedupe must not retire previous observer');

    // Genuine overwrite from host must retire observer 1 EXACTLY ONCE.
    assert.equal(publishReaderTransientFeedbackFromHost('新的提示', 2000, 'host-new'), true);
    assert.deepEqual(retired, [1], 'host overwrite must retire previous textObserver exactly once');

    // Resetting feedback must NOT fire observer 1 a second time.
    feedback.reset();
    assert.deepEqual(retired, [1], 'reset after overwrite must not double-retire');
    assert.equal((store.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as { visible?: boolean } | undefined)?.visible, true);

    // Multi-window host isolation: unregistering window B host must NOT retire window A's visible toast.
    const hostA = registerReaderTransientHost(1, 101);
    const hostB = registerReaderTransientHost(2, 202);
    assert.equal(publishReaderTransientFeedbackFromHost('窗口 A 提示', 2000, 'win-a'), true);
    unregisterReaderTransientHost(hostB);
    assert.equal((store.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as { visible?: boolean } | undefined)?.visible, true,
      'unregistering window B host must not retire window A toast');
    // Same-window higher-priority sheet host on window A still retires window A's toast even when another window exists.
    const hostC = registerReaderTransientHost(1, 303);
    const hostASheet = registerReaderTransientHost(5, 101);
    assert.equal(publishReaderTransientFeedbackFromHost('窗口 A 新提示', 2000, 'win-a-2'), true);
    unregisterReaderTransientHost(hostASheet);
    unregisterReaderTransientHost(hostC);
    unregisterReaderTransientHost(hostA);
  });
});

// ⑦ D4-3: Shortcut consumed only after admission; continuation never hardcodes 'text'; system-open queue retry & multi-observer.
test('Batch 3B / D4-3: shortcut retries after rejection, continuation keeps manga/unknown contentKind, system-open distinguishes recovery and retries same URI', async () => {
  ReaderAppShortcutHost.clear();
  ReaderContinuationState.clear();

  const shareHooks = registerShareStub();
  let ReaderNativeLaunchBridge: typeof import('../../entry/src/main/ets/app/composition/ReaderNativeLaunchBridge.ts').ReaderNativeLaunchBridge;
  try {
    ({ ReaderNativeLaunchBridge } = await import('../../entry/src/main/ets/app/composition/ReaderNativeLaunchBridge.ts'));
  } finally {
    shareHooks.deregister();
  }
  // 1) Rejected shortcut stays queued and succeeds on retry.
  let allowSearch = false;
  let searchCalls = 0;
  const bridge = new ReaderNativeLaunchBridge();
  ReaderAppShortcutHost.receive({ parameters: { readerShortcutAction: 'search' } } as never);
  const port = {
    canDispatch: () => true,
    shelfReady: () => true,
    shelfBooks: () => [],
    loadShelfBook: async () => undefined,
    continueReadingBook: () => undefined,
    openSearch: () => { searchCalls += 1; return allowSearch; },
    openImport: () => false,
    openShelfBook: () => false,
    openRemoteContinuation: () => false,
  };
  bridge.dispatchPending(port);
  assert.equal(searchCalls, 1);
  assert.equal(ReaderAppShortcutHost.peek(), 'search', 'rejected shortcut must NOT be consumed');

  allowSearch = true;
  bridge.dispatchPending(port);
  assert.equal(searchCalls, 2);
  assert.equal(ReaderAppShortcutHost.peek(), undefined, 'admitted shortcut must be consumed');

  // 1b) Reading-active hot-launch shortcut requests reading exit handshake BEFORE consuming.
  let readingActive = true;
  let exitRequests = 0;
  let allowExit = false;
  ReaderAppShortcutHost.receive({ parameters: { readerShortcutAction: 'search' } } as never);
  const readingPort = {
    ...port,
    canDispatch: () => !readingActive,
    readingActive: () => readingActive,
    requestReadingExit: () => { exitRequests += 1; return allowExit; },
    openSearch: () => { searchCalls += 1; return true; },
  };
  bridge.dispatchPending(readingPort);
  assert.equal(exitRequests, 1);
  assert.equal(ReaderAppShortcutHost.peek(), 'search', 'shortcut stays pending while exit is refused');
  allowExit = true;
  bridge.dispatchPending(readingPort);
  assert.equal(exitRequests, 2, 'refused exit must clear handshake flag so retry works');
  // Cancelling exit destination clears exitRequestedIntent so the pending intent can re-trigger exit.
  bridge.clearExitRequest();
  bridge.dispatchPending(readingPort);
  assert.equal(exitRequests, 3, 'clearExitRequest must allow pending intent to re-request exit');
  assert.equal(ReaderAppShortcutHost.peek(), 'search', 'shortcut stays pending until reading exits');
  readingActive = false;
  bridge.dispatchPending(readingPort);
  assert.equal(ReaderAppShortcutHost.peek(), undefined, 'shortcut is consumed once reading exits and dispatch succeeds');

  // 2) Unknown contentKind stays undefined (never hardcoded 'text'); manga stays 'manga'.
  const parsedUnknown = parseReaderContinuationPayload(JSON.stringify({
    version: 1, sourceId: 'remote', bookId: 'b1', bookTitle: 'Unknown Book',
  }));
  assert.equal(parsedUnknown?.contentKind, undefined, 'missing contentKind must not default to text');
  const parsedManga = parseReaderContinuationPayload(JSON.stringify({
    version: 1, sourceId: 'remote', bookId: 'm1', bookTitle: 'Manga Book', contentKind: 'manga',
  }));
  assert.equal(parsedManga?.contentKind, 'manga', 'manga contentKind must be preserved');

  let receivedPayload: ReaderContinuationPayload | undefined;
  ReaderContinuationState.stageFromWant({
    readerContinuationPayload: JSON.stringify({
      version: 1, sourceId: 'remote', bookId: 'm2', bookTitle: 'Remote Manga', contentKind: 'manga',
    }),
  });
  bridge.dispatchPending({
    ...port,
    openRemoteContinuation: (payload) => { receivedPayload = payload; return true; },
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(receivedPayload?.contentKind, 'manga');
  bridge.dispose();

  // 3) System-open queue: structured recovery error != string regex, multi-observer, throwing initial listener, same-URI retry.
  let attempt = 0;
  const queue = new ReaderSystemFileOpenQueue(async () => {
    attempt += 1;
    if (attempt === 1) throw new SystemFileOpenRecoveryPendingError('THEME_OWNER_CHANGED');
    if (attempt === 2) throw new Error('RECOVERY word in a plain file read error');
    return { book: { sourceId: 'local', bookId: 'b1', title: 'Book' } as never };
  });
  let observer1Count = 0;
  let observer2Count = 0;
  const unsubThrowing = queue.subscribe(() => { throw new Error('INIT_OBSERVER_FAIL'); });
  assert.equal(typeof unsubThrowing, 'function', 'subscribe must return unsubscribe handle even if initial notify throws');
  unsubThrowing();
  const unsub1 = queue.subscribe(() => { observer1Count += 1; });
  const unsub2 = queue.subscribe(() => { observer2Count += 1; });
  assert.equal(queue.enqueue('file:///tmp/test.epub'), 'accepted');
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(queue.peek()?.failure?.code, 'recoveryPending', 'structured recovery error must classify as recoveryPending');
  assert.ok(observer1Count >= 2 && observer2Count >= 2, 'both subscribers must be notified');

  // Retrying same URI with plain Error mentioning RECOVERY must classify as readFailed (no regex guessing).
  assert.equal(queue.enqueue('file:///tmp/test.epub'), 'accepted', 'same URI must be retryable after failure');
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(queue.peek()?.failure?.code, 'readFailed', 'plain file error must not be regex-classified as recoveryPending');

  // Third retry succeeds.
  assert.equal(queue.enqueue('file:///tmp/test.epub'), 'accepted', 'same URI must be retryable after readFailed');
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(queue.peek()?.book?.bookId, 'b1');
  unsub1();
  unsub2();
  queue.dispose();
});

// ⑧ D1-B3: Dual-window ownedModals isolation & bridge dispose isolation.
test('Batch 3B / D1-B3: ownedModals filters by windowId and launch bridge dispose keeps surviving window continuation', async () => {
  const hooks = registerStrictHarmonyHooks({
    loadEts: true,
    specifiers: {
      '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
      '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
      '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    },
    suffixes: {
      '/BuildProfileFacade': 'export const DEBUG=true;export const BUILD_MODE_NAME="debug";',
      '/ReaderLayoutOverlayRoots': 'export class ReaderLayoutOverlayRoots { mount() { return () => false; } active() { return []; } }',
    },
  });
  let newReaderLayoutModalId: () => number;
  let publishReaderLayoutModal: (id: number, active: boolean, intercepts: boolean, closeDurationMs: number, windowId?: number) => void;
  let readerOwnedLayoutModals: (windowId?: number) => Array<{ id: string }>;
  try {
    ({ newReaderLayoutModalId, publishReaderLayoutModal, readerOwnedLayoutModals } = await import(
      '../../entry/src/main/ets/ui/foundation/ReaderLayoutInvariantSignals.ets'
    ));
  } finally {
    hooks.deregister();
  }

  const modalIdA = newReaderLayoutModalId();
  withMockAppStorage(() => {
    publishReaderLayoutModal(modalIdA, true, true, 0, 101);
    assert.equal(readerOwnedLayoutModals(101).length, 1, 'window A must see its own modal');
    assert.equal(readerOwnedLayoutModals(202).length, 0, 'window B must NOT see window A modal');
    publishReaderLayoutModal(modalIdA, false, false, 0, 101);
  });

  const shareHooks = registerShareStub();
  let ReaderNativeLaunchBridge: typeof import('../../entry/src/main/ets/app/composition/ReaderNativeLaunchBridge.ts').ReaderNativeLaunchBridge;
  try {
    ({ ReaderNativeLaunchBridge } = await import('../../entry/src/main/ets/app/composition/ReaderNativeLaunchBridge.ts'));
  } finally {
    shareHooks.deregister();
  }
  // Bridge A writes continuation, bridge B overwrites it; disposing bridge A MUST NOT clear bridge B.
  ReaderContinuationState.clear();
  const bridgeA = new ReaderNativeLaunchBridge();
  const bridgeB = new ReaderNativeLaunchBridge();
  bridgeA.syncActiveReading('reading', { sourceId: 's1', bookId: 'a', title: 'Book A', author: 'Auth A' }, 0);
  bridgeB.syncActiveReading('reading', { sourceId: 's1', bookId: 'b', title: 'Book B', author: 'Auth B', contentKind: 'manga' }, 2);
  bridgeA.dispose();
  const out: Record<string, Object> = {};
  assert.equal(ReaderContinuationState.writeToWantParam(out), true, 'disposing bridge A must NOT clear bridge B continuation');
  const parsed = parseReaderContinuationPayload(out.readerContinuationPayload);
  assert.equal(parsed?.bookId, 'b');
  assert.equal(parsed?.contentKind, 'manga');
  bridgeB.dispose();
  const afterB: Record<string, Object> = {};
  assert.equal(ReaderContinuationState.writeToWantParam(afterB), false, 'disposing owning bridge B clears continuation');
});

// ⑨ #02 (Fail-First): Shortcut intent-level re-entrancy guard with real ReaderNavigation + synchronous publishNavigation -> dispatchPending.
test('Patch B-1 / #02: shortcut dispatch blocks sync re-entrancy, preserves rejected intent, and does not consume newer same-name intent', async () => {
  ReaderAppShortcutHost.clear();
  ReaderContinuationState.clear();
  const shareHooks = registerShareStub();
  let ReaderNativeLaunchBridge: typeof import('../../entry/src/main/ets/app/composition/ReaderNativeLaunchBridge.ts').ReaderNativeLaunchBridge;
  try {
    ({ ReaderNativeLaunchBridge } = await import('../../entry/src/main/ets/app/composition/ReaderNativeLaunchBridge.ts'));
  } finally {
    shareHooks.deregister();
  }

  const nav = new ReaderNavigation();
  const bridge = new ReaderNativeLaunchBridge();
  let openSearchCalls = 0;
  let allowSearch = false;
  let enqueueSecondSearch = false;
  const port = {
    canDispatch: () => true,
    shelfReady: () => true,
    shelfBooks: () => [],
    loadShelfBook: async () => undefined,
    continueReadingBook: () => undefined,
    openSearch: () => {
      openSearchCalls += 1;
      if (!allowSearch) return false;
      // Simulate real ReaderNavigation advance + synchronous publishNavigation -> dispatchPending re-entry.
      if (nav.snapshot().route !== 'search') nav.openLibrarySearch(() => { nav.advance(); }, () => true);
      if (enqueueSecondSearch) {
        enqueueSecondSearch = false;
        ReaderAppShortcutHost.receive({ parameters: { readerShortcutAction: 'search' } } as never);
      }
      bridge.dispatchPending(port);
      return true;
    },
    openImport: () => false,
    openShelfBook: () => false,
    openRemoteContinuation: () => false,
  };

  // 1) First shortcut rejected -> NOT consumed, retry succeeds once with zero recursion.
  bridge.mount(port);
  ReaderAppShortcutHost.receive({ parameters: { readerShortcutAction: 'search' } } as never);
  assert.equal(openSearchCalls, 1, 'initial rejected shortcut tried once');
  assert.equal(ReaderAppShortcutHost.peek(), 'search', 'rejected shortcut must remain queued');

  allowSearch = true;
  bridge.dispatchPending(port);
  assert.equal(openSearchCalls, 2, 'sync re-entry from publishNavigation must NOT recurse openSearch');
  assert.equal(nav.snapshot().route, 'search');
  assert.equal(ReaderAppShortcutHost.peek(), undefined, 'admitted shortcut is consumed');

  // 2) Second same-name 'search' arriving mid-dispatch must NOT be wiped by first consumeIf(id) and must dispatch once after finally.
  openSearchCalls = 0;
  enqueueSecondSearch = true;
  ReaderAppShortcutHost.receive({ parameters: { readerShortcutAction: 'search' } } as never);
  assert.equal(openSearchCalls, 2, 'both distinct search intents dispatch sequentially without recursion');
  assert.equal(ReaderAppShortcutHost.peek(), undefined, 'second search intent consumed after its own dispatch');

  bridge.dispose();
  ReaderAppShortcutHost.clear();
});

// ⑩ #07 (Fail-First): Full-chain windowId isolation for toast action execution and last-host-removed retirement.
test('Patch B-1 / #07: cross-window toast action is blocked without destroying owner toast; removing last host of owner window retires action', () => {
  withMockAppStorage((store) => {
    store.set('readerAppForeground', true);
    const hostA = registerReaderTransientHost(1, 101);
    const hostB = registerReaderTransientHost(10, 202); // Higher priority on another window B!
    const feedback = new ReaderTransientFeedback();
    let undoCalls = 0;
    const ok = feedback.show(
      () => ({ getWindowId: () => 101 }),
      {
        message: '已移除书籍',
        key: 'undo-remove-101',
        duration: 5000,
        action: { label: '撤销', onAction: () => { undoCalls += 1; } },
      },
      () => true,
    );
    assert.equal(ok, true);
    const toast = store.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as { visible: boolean; generation: number; windowId?: number };
    assert.equal(toast.visible, true);

    // 1) Window B (even with higher priority!) MUST NOT invoke or destroy window A's action toast.
    assert.equal(invokeReaderTransientAction(toast.generation, hostB), false, 'window B must not invoke window A undo action');
    assert.equal(undoCalls, 0, 'window A undo callback must not execute from window B');
    assert.equal((store.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as { visible: boolean }).visible, true,
      'window A toast must remain visible after rejected window B click');

    // 2) Window A's own host CAN still invoke its undo callback once.
    assert.equal(invokeReaderTransientAction(toast.generation, hostA), true, 'window A host must invoke its own undo action');
    assert.equal(undoCalls, 1, 'window A undo callback executes exactly once');

    // 3) Removing the LAST host of window A retires window A's pending action toast immediately.
    const ok2 = feedback.show(
      () => ({ getWindowId: () => 101 }),
      {
        message: '已移除第二本书',
        key: 'undo-remove-101-2',
        duration: 5000,
        action: { label: '撤销', onAction: () => { undoCalls += 1; } },
      },
      () => true,
    );
    assert.equal(ok2, true);
    const toast2 = store.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as { visible: boolean; generation: number };
    unregisterReaderTransientHost(hostA);
    assert.equal((store.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as { visible: boolean }).visible, false,
      'closing last host of window A must retire window A toast');
    assert.equal(invokeReaderTransientAction(toast2.generation, hostA), false,
      'retired action must return false after window A closes');
    assert.equal(undoCalls, 1, 'retired action callback must never fire');

    unregisterReaderTransientHost(hostB);
  });
});

// ⑪ Post-3 P1-1 & P1-2: Cross-window sheet transitions must not kill window A toast,
// and same-window layer transitions under a higher-priority window B must retire old toast and update activeHost key.
test('Post-3 P1-1 & P1-2: window-scoped toast host transitions isolate window B and retire window A stale host', () => {
  withMockAppStorage((store) => {
    store.set('readerAppForeground', true);
    const feedback = new ReaderTransientFeedback();
    let undoCalls = 0;

    // 1) Window A emits undo toast; window B (already globally higher priority) mounts higher sheet hostB2.
    const hostA1 = registerReaderTransientHost(1, 101);
    const hostB1 = registerReaderTransientHost(10, 202);
    assert.equal(feedback.show(
      () => ({ getWindowId: () => 101 }),
      {
        message: '窗口 A 撤销提示',
        key: 'win-a-undo-p1-1',
        duration: 5000,
        action: { label: '撤销', onAction: () => { undoCalls += 1; } },
      },
      () => true,
    ), true);
    const toast1 = store.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as { visible: boolean; generation: number; windowId?: number };
    assert.equal(toast1.visible, true);

    const hostB2 = registerReaderTransientHost(20, 202);
    assert.equal((store.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as { visible: boolean }).visible, true,
      'window B sheet transition MUST NOT kill window A visible undo toast');
    assert.equal(invokeReaderTransientAction(toast1.generation, hostB2), false, 'window B must not invoke window A action');
    assert.equal(invokeReaderTransientAction(toast1.generation, hostA1), true, 'window A hostA1 must still invoke action once');
    assert.equal(undoCalls, 1);

    // 2) Window B holds global highest priority (20). Window A switches layer hostA1(1) -> hostA2(5).
    // Window A's old toast MUST be retired, and READER_TRANSIENT_HOST_STORAGE_KEY must move to hostA2 (not stay stuck on hostB2).
    assert.equal(feedback.show(
      () => ({ getWindowId: () => 101 }),
      {
        message: '窗口 A 层切换前',
        key: 'win-a-layer-p1-2',
        duration: 5000,
        action: { label: '撤销', onAction: () => { undoCalls += 1; } },
      },
      () => true,
    ), true);
    const toast2 = store.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as { visible: boolean; generation: number };
    const hostA2 = registerReaderTransientHost(5, 101);
    assert.equal((store.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as { visible: boolean }).visible, false,
      'same-window layer change hostA1 -> hostA2 must retire old toast even while window B holds higher priority');
    assert.equal(store.get('readerTransientHost'), hostA2,
      'readerTransientHost storage key must reflect owning window A active host transition so @Watch fires');
    assert.equal(invokeReaderTransientAction(toast2.generation, hostA1), false, 'stale hostA1 must not invoke retired action');
    assert.equal(undoCalls, 1);

    // 3) Window B holds global highest priority (20). Window A shows toast on hostA2 and unregisters hostA2 -> retires immediately.
    assert.equal(feedback.show(
      () => ({ getWindowId: () => 101 }),
      {
        message: '窗口 A 关闭前',
        key: 'win-a-close-p1-2',
        duration: 5000,
        action: { label: '撤销', onAction: () => { undoCalls += 1; } },
      },
      () => true,
    ), true);
    const toast3 = store.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as { visible: boolean; generation: number };
    unregisterReaderTransientHost(hostA2);
    assert.equal((store.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as { visible: boolean }).visible, false,
      'unregistering active hostA2 of window A while window B is globally higher must retire window A toast');
    assert.equal(invokeReaderTransientAction(toast3.generation, hostA2), false);
    assert.equal(undoCalls, 1);

    unregisterReaderTransientHost(hostA1);
    unregisterReaderTransientHost(hostB2);
    unregisterReaderTransientHost(hostB1);
  });
});
