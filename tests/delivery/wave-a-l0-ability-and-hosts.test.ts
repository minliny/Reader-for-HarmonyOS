import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as drainTasks } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  registerStrictHarmonyHooks,
  READING_COMMON_SPECIFIERS,
  createRealCoreHarmonyIndexResolver,
  createStrictOhosUtilStub,
  STRICT_ABILITY_KIT_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_SHA256_CRYPTO_STUB,
} from '../helpers/strict-harmony-hooks.ts';
import {
  persistedPreferenceMap,
  STRICT_HARMONY_PREFERENCES_STUB,
  resetStrictHarmonyPreferences,
} from '../helpers/strict-harmony-preferences-stub.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';

interface LiveContextState {
  destroyedContexts: Set<object>;
  rawFileCalls: string[];
  pickerCalls: string[];
  avSessionCalls: string[];
  bgTaskCalls: string[];
  epubReads: string[];
  colorModeCalls: number[];
  coreRequests: string[];
  lastPreparedFilesDir: string;
}

const probe: LiveContextState = {
  destroyedContexts: new Set(),
  rawFileCalls: [],
  pickerCalls: [],
  avSessionCalls: [],
  bgTaskCalls: [],
  epubReads: [],
  colorModeCalls: [],
  coreRequests: [],
  lastPreparedFilesDir: '',
};

const g = globalThis as Record<string, unknown>;
g.__l0Probe = probe;
g.__l0Display = {
  id: 0,
  width: 1080,
  height: 2400,
  rotation: 0,
  densityPixels: 3,
  scaledDensity: 3,
};
g.canIUse = () => true;

const appStorageMap = new Map<string, unknown>();
g.AppStorage = {
  get: (k: string) => appStorageMap.get(k),
  setOrCreate: (k: string, v: unknown) => { appStorageMap.set(k, v); },
};

const resolveCoreHarmony = createRealCoreHarmonyIndexResolver(import.meta.url);

const STUB_SUFFIXES: Record<string, string> = {
  '/ReaderFonts': 'export function configureReaderFontsRoot() {} export async function prepareReaderShelfFonts() {} export async function prepareReaderFontFamily() {}',
  '/HarmonySmartGestureHost': 'export class HarmonySmartGestureHost { static detachCurrent() {} attach() {} detach() {} }',
  '/BookCoverFailureCache': 'export class BookCoverFailureCache { static async attachCacheDir() {} }',
  '/ReaderCustomFontHost': 'export class ReaderCustomFontHost { constructor() {} async registerPersisted() { return true; } }',
  '/ReaderSettingsGateway': 'export class ReaderSettingsGateway { constructor() {} async loadAfterConfigurationRecovery() {} }',
  '/SettingsRestoreDefaultsCoordinator': 'export async function recoverInterruptedRestoreDefaults() { if (globalThis.__l0StartupHooks?.recoverRestoreDefaults) return globalThis.__l0StartupHooks.recoverRestoreDefaults(); return false; }',
  '/SyncGateway': 'export class SyncGateway { constructor() {} async recoverInterruptedRestore() { if (globalThis.__l0StartupHooks?.recoverSync) return globalThis.__l0StartupHooks.recoverSync(); return false; } async runAutoLibraryBackup() { return { status: "skipped" }; } }',
  '/ReaderSystemMigrationPreferences': 'export async function readerSystemMigrationIncludesOriginals() { return false; }',
  '/ReaderSystemMigrationStartup': 'export async function readerSystemMigrationNeedsRecovery() { return false; } export async function resumeReaderSystemMigration() { return "idle"; }',
  '/MangaAtomicPayloadReader': 'export function installMangaAtomicPayloadReader() {}',
  '/ReaderAppShortcutHost': 'export class ReaderAppShortcutHost { static receive() {} static clear() {} }',
  '/ReaderContinuationState': 'export class ReaderContinuationState { static stageFromWant() {} static writeToWantParam() { return false; } static clear() {} }',
  '/ReaderKnockShareHost': 'export class ReaderKnockShareHost { static setForeground() {} static clear() {} }',
  '/ReaderMangaPlatformDiagnostic': 'export class ReaderMangaPlatformDiagnostic { static install() { return { stop() {} }; } }',
  '/CookieSessionStore': 'export class CookieSessionStore { static instance = { clearSession: async () => {}, flushPendingPersist: async () => {}, getCapability: async () => ({}), setCapability: async () => ({}) }; static configurePublicFixture() {} }',
  '/ArkWebExecutor': 'export class ArkWebExecutor { static instance = { disableForPublicFixture() {}, execute: async () => ({}), cancel() {}, openInteractive: async () => ({}) }; }',
  '/HttpExecuteHost': 'export class HttpExecuteHost { static instance = { clearRuntimeState() {}, execute: async () => ({}), executeBounded: async () => ({}), executeBytes: async () => ({ status: 200, headers: {}, bytes: new Uint8Array() }), executeForCore: async () => ({}), cancel() {}, takeSourceDiagnostics: () => [] }; }',
  '/ReaderUIVerificationProbe': 'export class ReaderUIVerificationProbe { static configure() {} }',
  '/ReaderPublicLongBook': 'export async function prepareReaderPublicLongBook() {} export async function prepareReaderPublicScrolledBooks() {}',
  '/ReaderPublicSingleSource': 'export async function prepareReaderPublicSingleSource() {}',
  '/ReaderPublicSourceRecipe': 'export async function prepareReaderPublicSourceRecipe() {}',
  '/ReaderVmJourneyFixture': 'export async function prepareReaderVmJourneyFixture() {}',
  '/ReaderRuntimeStartup': `
    export async function recoverPendingLocalImportFinalizes() {}
    export async function startReaderCoreRuntime() {
      if (globalThis.__l0StartupHooks?.startCore) await globalThis.__l0StartupHooks.startCore();
      return {
        capabilities: [],
        legacySnapshotRecovery: 'none',
        runtime: {
          async request(method) {
            globalThis.__l0Probe.coreRequests.push(method);
            return { data: {} };
          },
          trimMemory() {},
          close() {},
        },
      };
    }
  `,
  '/LocalBookImportGateway': `
    export class LocalBookImportGateway {
      constructor(owner) { this.owner = owner; }
      async importPreparedSelections(selections) {
        return { items: selections.map(() => ({ state: 'success' })) };
      }
      async releaseUnusedSelections() {}
    }
  `,
  '/ReaderCoreGateway': `
    export class ReaderCoreGateway {
      constructor() {}
      async loadDownloadShelf() { return []; }
      async loadShelfBook(sourceId, bookId) {
        return { sourceId, bookId, name: bookId, author: 'Author', kind: 'txt', chapterCount: 1 };
      }
    }
  `,
  '/ReadingBodyImageHost': `
    export class ReadingImagePresentationPolicyError extends Error {}
    export class ReadingBodyImageHost {
      static instance = {
        setMangaMetadataInspector() {},
        configureDisplayCache() {},
        configureMangaDisplayCache() {},
        trimMangaMetadataProofs() {},
        releaseAllDisplayFiles() {},
        mangaDisplayInventory: async () => [],
        isLive: () => false,
        clearOrphanMangaDisplay: async () => {},
        removeMangaDerived: async () => {},
        async loadResource(uri, read, admitted) {
          const bytes = await read(admitted ?? (() => true));
          return { fileUri: uri, width: 10, height: 10, bytes };
        },
        release() {},
      };
    }
  `,
  '/MangaImagePlatform': `
    export class MangaImageTransferHost {
      static instance = {
        coverStore: { configure() {}, releaseAll() {} },
        releaseCoverPending() {},
        releaseAllCoverPending() {},
      };
    }
  `,
  '/HarmonySystemTtsHost': `
    export class HarmonySystemTtsHost {
      setEventListener() {}
      async selectEngine() { return true; }
      async isAvailable() { return true; }
      async probe() { return { available: true }; }
      async activateAudioSession() {}
      async deactivateAudioSession() {}
      async speak() {}
      async stop() {}
      async listVoices() { return []; }
      async close() {}
    }
  `,
  '/HarmonyHttpTtsHost': `
    export class HarmonyHttpTtsHost {
      setEventListener() {}
      async selectEngine() { return true; }
      async isAvailable() { return true; }
      async probe() { return { available: true }; }
      async activateAudioSession() {}
      async deactivateAudioSession() {}
      async speak() {}
      async stop() {}
      async close() {}
    }
  `,
};

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  resolve(specifier, context, nextResolve) {
    const core = resolveCoreHarmony(specifier, context, nextResolve);
    if (core !== undefined) return core;
    if (Object.keys(STUB_SUFFIXES).some(suffix => specifier === suffix || specifier.endsWith(suffix) || specifier.endsWith(`${suffix}.ts`))) {
      return undefined;
    }
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      const parentURL = (context as { parentURL?: string } | undefined)?.parentURL;
      if (typeof parentURL === 'string') {
        for (const ext of ['.ts', '.ets', '/index.ts']) {
          const candidate = new URL(`${specifier}${ext}`, parentURL);
          if (candidate.protocol === 'file:' && existsSync(fileURLToPath(candidate))) {
            return { url: candidate.href, shortCircuit: true };
          }
        }
      }
    }
    return undefined;
  },
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.app.ability.common': 'export default {};',
    '@ohos.app.ability.contextConstant': 'export default { AreaMode: { EL1: 0, EL2: 1, EL3: 2, EL4: 3 } };',
    '@ohos.base': 'export default {};',
    '@ohos.deviceInfo': 'export default { distributionOSApiVersion: 60000, apiAvailable: () => false };',
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__l0FsHooks' }),
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 1024 * 1024 * 1024; } };',
    '@ohos.file.fileuri': 'export default { FileUri: class { constructor(uri) { this.uri = uri; this.name = String(uri).split("/").pop() || "book.json"; } } };',
    '@ohos.file.picker': `
      export default {
        DocumentSelectOptions: class {},
        DocumentSaveOptions: class {},
        DocumentViewPicker: class {
          constructor(ctx) {
            if (!ctx || globalThis.__l0Probe.destroyedContexts.has(ctx)) {
              throw new Error('PICKER_DEAD_CONTEXT:' + (ctx?.__tag ?? 'none'));
            }
            this.tag = ctx.__tag;
          }
          async select() {
            globalThis.__l0Probe.pickerCalls.push(this.tag);
            return [];
          }
          async save() {
            globalThis.__l0Probe.pickerCalls.push(this.tag);
            return [];
          }
        },
      };
    `,
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
    '@ohos.security.asset': 'export default {};',
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }).replace(
      'generateRandomUUID:',
      'Type: { BASIC_URL_SAFE: 0, MIME: 1 }, generateRandomUUID:',
    ),
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB.replace(
      'export default {};',
      `
      export const AbilityConstant = {
        LaunchReason: { UNKNOWN: 0, START_ABILITY: 1, CONTINUATION: 4 },
        OnContinueResult: { AGREE: 0, REJECT: 1, MISMATCH: 2 },
        MemoryLevel: { MEMORY_LEVEL_MODERATE: 0, MEMORY_LEVEL_LOW: 1, MEMORY_LEVEL_CRITICAL: 2 },
      };
      export const ConfigurationConstant = {
        ColorMode: { COLOR_MODE_NOT_SET: -1, COLOR_MODE_DARK: 0, COLOR_MODE_LIGHT: 1 },
      };
      export const wantAgent = {
        OperationType: { START_ABILITY: 1 },
        WantAgentFlags: { UPDATE_PRESENT_FLAG: 1 },
        async getWantAgent(info) { return info; },
      };
      export class UIAbility {
        constructor() { this.context = undefined; }
      }
      export class Want {}
      export default {};
      `,
    ),
    '@kit.AVSessionKit': `
      export const avSession = {
        BackgroundPlayMode: { ENABLE_BACKGROUND_PLAY: 1, DISABLE_BACKGROUND_PLAY: 0 },
        PlaybackState: {
          PLAYBACK_STATE_PREPARE: 0,
          PLAYBACK_STATE_PLAY: 1,
          PLAYBACK_STATE_PAUSE: 2,
          PLAYBACK_STATE_COMPLETED: 3,
          PLAYBACK_STATE_ERROR: 4,
          PLAYBACK_STATE_STOP: 5,
        },
        async createAVSession(ctx) {
          if (!ctx || globalThis.__l0Probe.destroyedContexts.has(ctx)) {
            throw new Error('AVSESSION_DEAD_CONTEXT:' + (ctx?.__tag ?? 'none'));
          }
          globalThis.__l0Probe.avSessionCalls.push(ctx.__tag);
          return {
            on() {}, off() {},
            async setAVMetadata() {},
            async setBackgroundPlayMode() {},
            async setSupportedPlaySpeeds() {},
            async setMediaCenterControlType() {},
            async setAVPlaybackState() {},
            async activate() {},
            async deactivate() {},
            async destroy() {},
          };
        },
      };
    `,
    '@kit.BackgroundTasksKit': `
      export const backgroundTaskManager = {
        requestSuspendDelay() { return { requestId: 1 }; },
        cancelSuspendDelay() {},
        on() {},
        off() {},
        async getAllContinuousTasks(ctx) {
          if (!ctx || globalThis.__l0Probe.destroyedContexts.has(ctx)) {
            throw new Error('BGTASK_DEAD_CONTEXT:' + (ctx?.__tag ?? 'none'));
          }
          return [];
        },
        async startBackgroundRunning(ctx) {
          if (!ctx || globalThis.__l0Probe.destroyedContexts.has(ctx)) {
            throw new Error('BGTASK_DEAD_CONTEXT:' + (ctx?.__tag ?? 'none'));
          }
          globalThis.__l0Probe.bgTaskCalls.push(ctx.__tag);
          return { continuousTaskId: 77 };
        },
        async stopBackgroundRunning(ctx) {
          if (!ctx || globalThis.__l0Probe.destroyedContexts.has(ctx)) {
            throw new Error('BGTASK_DEAD_CONTEXT:' + (ctx?.__tag ?? 'none'));
          }
        },
      };
    `,
    '@kit.ArkUI': `
      export const KeyboardAvoidMode = { OFFSET: 0, RESIZE: 1, NONE: 4 };
      export const display = {
        FoldStatus: { FOLD_STATUS_UNKNOWN: 0, FOLD_STATUS_EXPANDED: 1, FOLD_STATUS_FOLDED: 2, FOLD_STATUS_HALF_FOLDED: 3, FOLD_STATUS_EXPANDED_WITH_SECOND_EXPANDED: 4 },
        CornerType: { TOP_LEFT: 0, TOP_RIGHT: 1 },
        isFoldable() { return false; },
        getDefaultDisplaySync() { return { ...globalThis.__l0Display }; },
        getDisplayByIdSync() { return { ...globalThis.__l0Display }; },
        on() {}, off() {},
      };
      export const window = {
        Orientation: { UNSPECIFIED: 0, PORTRAIT: 1, LANDSCAPE: 2, AUTO_ROTATION_UNSPECIFIED: 3 },
        AvoidAreaType: { TYPE_SYSTEM: 0, TYPE_CUTOUT: 1, TYPE_SYSTEM_GESTURE: 2, TYPE_KEYBOARD: 3, TYPE_NAVIGATION_INDICATOR: 4 },
        WindowStatusType: { UNDEFINED: 0, FULL_SCREEN: 1, MAXIMIZE: 2, MINIMIZE: 3, FLOATING: 4, SPLIT_SCREEN: 5 },
      };
    `,
    'libreader_core_napi.so': `
      export default {
        async readEpubEntryAsync(path) {
          globalThis.__l0Probe.epubReads.push(path);
          if (path.includes('dead')) throw new Error('EPUB_DEAD_CONTEXT:' + path);
          return new Uint8Array([1, 2, 3, 4]);
        },
        async readLibraryBackupIdentityAsync() {
          return JSON.stringify({ schemaVersion: 1, libraryId: 'a'.repeat(32), writerInstanceId: 'b'.repeat(64) });
        },
      };
    `,
  },
  suffixes: STUB_SUFFIXES,
});

const { default: EntryAbility } = await import('../../entry/src/main/ets/entryability/EntryAbility.ets');
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
const { ReaderWindowCoordinator } = await import('../../entry/src/main/ets/app/ReaderWindowCoordinator.ts');
const { ReaderThemeHost } = await import('../../entry/src/main/ets/app/ReaderThemeHost.ts');
const { ReaderNavigationAppearancePreferences } = await import(
  '../../entry/src/main/ets/app/ReaderNavigationAppearancePreferences.ts'
);
const { BookshelfViewModePreferences } = await import('../../entry/src/main/ets/app/BookshelfViewModePreferences.ts');
const { WebDavConfiguration } = await import('../../entry/src/main/ets/features/sync/application/WebDavConfiguration.ts');
const { ReaderSystemFileOpenNavigationHost } = await import(
  '../../entry/src/main/ets/app/navigation/ReaderSystemFileOpenNavigationHost.ts'
);
hooks.deregister();

function resetProbe(): void {
  probe.destroyedContexts.clear();
  probe.rawFileCalls.length = 0;
  probe.pickerCalls.length = 0;
  probe.avSessionCalls.length = 0;
  probe.bgTaskCalls.length = 0;
  probe.epubReads.length = 0;
  probe.colorModeCalls.length = 0;
  probe.coreRequests.length = 0;
  probe.lastPreparedFilesDir = '';
  delete g.__strictPrefsTest;
  delete g.__l0StartupHooks;
  appStorageMap.clear();
  resetStrictHarmonyPreferences();
}

function makeAbilityContext(tag: string, filesDir: string, colorMode: number = 1) {
  const ctx: Record<string, unknown> = {
    __tag: tag,
    area: 1,
    filesDir,
    cacheDir: `${filesDir}/cache`,
    preferencesDir: `${filesDir}/prefs`,
    databaseDir: `${filesDir}/db`,
    config: { colorMode, fontSizeScale: 1 },
    abilityInfo: { bundleName: 'io.reader.test', name: `EntryAbility_${tag}` },
    resourceManager: {
      async getRawFileContent(fileName: string) {
        if (probe.destroyedContexts.has(ctx)) throw new Error(`RAWFILE_DEAD_CONTEXT:${tag}`);
        probe.rawFileCalls.push(`${tag}:${fileName}`);
        return new TextEncoder().encode('{"ok":true}');
      },
    },
    getApplicationContext() {
      return {
        filesDir,
        setColorMode(mode: number) { probe.colorModeCalls.push(mode); },
      };
    },
    async terminateSelf() {},
  };
  return ctx;
}

function makeWindowStage(id: number) {
  const loadedPages: string[] = [];
  const offEvents: string[] = [];
  const win = {
    getWindowProperties: () => ({
      id,
      displayId: 0,
      isKeepScreenOn: false,
      brightness: 0.5,
      windowRect: { left: 0, top: 0, width: 1080, height: 2400 },
      globalDisplayRect: { left: 0, top: 0, width: 1080, height: 2400 },
    }),
    getWindowStatus: () => 1,
    getPreferredOrientation: () => 0,
    async setPreferredOrientation() {},
    async setWindowLayoutFullScreen() {},
    async setWindowSystemBarEnable() {},
    async setSpecificSystemBarEnabled() {},
    async setWindowKeepScreenOn() {},
    async setWindowSystemBarProperties() {},
    getWindowSystemBarProperties: () => ({}),
    async setWindowBrightness() {},
    getWindowAvoidArea: () => ({
      visible: false,
      leftRect: { left: 0, top: 0, width: 0, height: 0 },
      topRect: { left: 0, top: 0, width: 0, height: 0 },
      rightRect: { left: 0, top: 0, width: 0, height: 0 },
      bottomRect: { left: 0, top: 0, width: 0, height: 0 },
    }),
    on() {},
    off(event: string) { offEvents.push(event); },
  };
  return {
    loadedPages,
    offEvents,
    getMainWindowSync: () => win,
    loadContent(page: string, cb: (error: { code: number }) => void) {
      loadedPages.push(page);
      cb({ code: 0 });
    },
  };
}

function installLocalBookPrepareSpy(owner: InstanceType<typeof ReaderRuntimeOwner>): void {
  owner.localBooks.prepareSystemLocalBookInput = async (uri: string) => ({
    state: 'ready' as const,
    input: {
      bookId: uri,
      title: uri,
      author: '',
      format: 'txt' as const,
      sourcePath: uri,
      stagedPath: uri,
      byteLength: 10,
      sha256: '0'.repeat(64),
    },
  });
  owner.localBooks.commitLocalBookInput = async () => ({
    bookId: 'committed',
    sourcePath: '/tmp/committed',
    stagedPath: '/tmp/staged',
    reused: false,
  });
}

function makeEpubLocator(hash: string, entry: string): string {
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
  return `reader-local-epub://${b64(`local:${hash}`)}/${b64(entry)}`;
}

async function createAbility(tag: string, filesDir: string, colorMode: number = 1) {
  const ability = new EntryAbility();
  const ctx = makeAbilityContext(tag, filesDir, colorMode);
  (ability as unknown as { context: unknown }).context = ctx;
  ability.onCreate({ action: 'action.system.home', parameters: {} } as never, { launchReason: 1 } as never);
  await drainTasks();
  return { ability, ctx };
}

test('D4-1: EntryAbility implements onWindowStageRestore sharing window mount flow', async () => {
  resetProbe();
  const dir = await mkdtemp(join(tmpdir(), 'l0-restore-'));
  const { ability } = await createAbility('restore', dir);
  try {
    const stage1 = makeWindowStage(101);
    const restoreFn = (ability as unknown as { onWindowStageRestore?: (ws: unknown) => void }).onWindowStageRestore;
    assert.equal(typeof restoreFn, 'function', 'EntryAbility must implement onWindowStageRestore');
    restoreFn!.call(ability, stage1);
    for (let i = 0; i < 20 && stage1.loadedPages.length === 0; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.deepEqual(stage1.loadedPages, ['pages/Index']);

    // Duplicate onWindowStageRestore / hot-restart must cleanly remount the new stage.
    const stage2 = makeWindowStage(102);
    restoreFn!.call(ability, stage2);
    for (let i = 0; i < 20 && stage2.loadedPages.length === 0; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.deepEqual(stage2.loadedPages, ['pages/Index']);

    // getMainWindowSync() throwing must still mount pages/Index without propagating a crash.
    const throwingStage = {
      loadedPages: [] as string[],
      getMainWindowSync() { throw new Error('WINDOW_SYNC_UNAVAILABLE'); },
      loadContent(page: string, cb: (error: { code: number }) => void) {
        this.loadedPages.push(page);
        cb({ code: 0 });
      },
    };
    restoreFn!.call(ability, throwingStage as never);
    for (let i = 0; i < 20 && throwingStage.loadedPages.length === 0; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.deepEqual(throwingStage.loadedPages, ['pages/Index']);
  } finally {
    await ability.onDestroy();
    ReaderWindowCoordinator.detach();
    await rm(dir, { recursive: true, force: true });
  }
});

test('D4-2a: EntryAbility.onWindowStageDestroy only destroys its own windowId', async () => {
  resetProbe();
  const dir = await mkdtemp(join(tmpdir(), 'l0-win-id-'));
  const { ability: abilityA } = await createAbility('A', dir);
  const { ability: abilityB } = await createAbility('B', dir);
  try {
    const stage1 = makeWindowStage(1);
    const stage2 = makeWindowStage(2);
    abilityA.onWindowStageCreate(stage1 as never);
    await drainTasks();
    abilityB.onWindowStageCreate(stage2 as never);
    await drainTasks();

    const offBefore = stage2.offEvents.length;
    abilityA.onWindowStageDestroy();
    assert.equal(stage2.offEvents.length, offBefore, 'destroying A stage 1 must not detach B stage 2');

    abilityB.onWindowStageDestroy();
    assert.ok(stage2.offEvents.includes('windowSizeChange'), 'destroying B stage 2 must detach stage 2');
  } finally {
    await abilityA.onDestroy();
    await abilityB.onDestroy();
    ReaderWindowCoordinator.detach();
    await rm(dir, { recursive: true, force: true });
  }
});

test('D4-2b/c/d: A->B dual-order teardown keeps file open, TTS, image loading, and preferences alive on survivor', async (t) => {
  for (const order of ['destroy-B-first', 'destroy-A-first'] as const) {
    await t.test(order, async () => {
      resetProbe();
      const dirA = await mkdtemp(join(tmpdir(), 'l0-a-'));
      const dirB = await mkdtemp(join(tmpdir(), 'l0-b-'));
      const fsHooks = {
        stat: async (path: string) => ({ isFile: () => path.includes('.epub') || path.includes('.source') }),
      };
      g.__l0FsHooks = fsHooks;
      const { ability: abilityA, ctx: ctxA } = await createAbility('A', dirA);
      const owner = ReaderRuntimeOwner.current();
      installLocalBookPrepareSpy(owner);
      const hostA = owner.systemFileOpenHost!;

      const opened: string[] = [];
      const mountNav = (label: string) => {
        const nav = new ReaderSystemFileOpenNavigationHost(owner, {
          isCurrent: () => ReaderRuntimeOwner.isCurrent(owner),
          view: () => ({ foreground: true, reading: false, navigationGeneration: 1, readerIdentity: '', switchBlocked: false, openBlocked: false }),
          resolveReaderTransaction: async () => {},
          notice: () => {},
          open: book => { opened.push(`${label}:${book.bookId}`); return true; },
        });
        nav.mount();
        return nav;
      };

      const navA = order === 'destroy-B-first' ? mountNav('A') : undefined;
      const stageA = makeWindowStage(order === 'destroy-B-first' ? 11 : 21);
      abilityA.onWindowStageCreate(stageA as never);
      await drainTasks();
      const { ability: abilityB, ctx: ctxB } = await createAbility('B', dirB);
      assert.equal(ReaderRuntimeOwner.current(), owner);
      const hostB = owner.systemFileOpenHost!;
      assert.notEqual(hostB, hostA);
      const navB = order === 'destroy-A-first' ? mountNav('B') : undefined;
      const stageB = makeWindowStage(order === 'destroy-B-first' ? 12 : 22);
      if (order === 'destroy-A-first') {
        abilityB.onWindowStageCreate(stageB as never);
        await drainTasks();
      }

      try {
        const survivorTag = order === 'destroy-B-first' ? 'A' : 'B';
        const survivorAbility = order === 'destroy-B-first' ? abilityA : abilityB;
        const dyingAbility = order === 'destroy-B-first' ? abilityB : abilityA;
        const dyingCtx = order === 'destroy-B-first' ? ctxB : ctxA;
        const dyingDir = order === 'destroy-B-first' ? dirB : dirA;
        const survivorDir = order === 'destroy-B-first' ? dirA : dirB;

        await dyingAbility.onDestroy();
        survivorAbility.onForeground();
        probe.destroyedContexts.add(dyingCtx);

        // 1) File open host: surviving Ability must still open files end-to-end.
        assert.ok(owner.systemFileOpenHost !== undefined, 'surviving ability must keep a live systemFileOpenHost');
        survivorAbility.onNewWant(
          { action: 'ohos.want.action.viewData', uri: `file:///survive-${survivorTag}.txt` } as never,
          { launchReason: 1 } as never,
        );
        await drainTasks();
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.deepEqual(opened, [`${survivorTag}:file:///survive-${survivorTag}.txt`]);

        // 2) hostRegistry path: raw file + json document picker + local book picker.
        await owner.jsonDocuments.selectBookSourceJson();
        await owner.localBooks.selectLocalBookUris(() => true);
        await (owner as unknown as { hostRegistry: { readBundledRawFileText: (f: string) => Promise<string> } })
          .hostRegistry.readBundledRawFileText('bundled-sources/index.json');
        assert.deepEqual(probe.pickerCalls, [survivorTag, survivorTag], `picker used wrong context: ${probe.pickerCalls}`);
        assert.deepEqual(
          probe.rawFileCalls,
          [`${survivorTag}:bundled-sources/index.json`],
          `rawFile used wrong context: ${probe.rawFileCalls}`,
        );

        // 3) ttsRouter path: AVSession + background continuous task.
        await owner.ttsHost.activateAudioSession(false);
        await drainTasks();
        assert.deepEqual(probe.avSessionCalls, [survivorTag], `AVSession must use surviving context ${survivorTag}`);
        assert.deepEqual(probe.bgTaskCalls, [survivorTag], `BackgroundTask must use surviving context ${survivorTag}`);

        // 4) imageResources path: LocalEpubResourceHost reads from surviving filesDir.
        const hash = 'c'.repeat(64);
        const epubDir = join(survivorDir, 'reader-import', 'books');
        await mkdir(epubDir, { recursive: true });
        await writeFile(join(epubDir, `${hash}.epub`), Buffer.from('epub-bytes'));
        await owner.imageResources.loadReadingImage('local', `local:${hash}`, 0, 'v1', makeEpubLocator(hash, 'img/1.png'), undefined, false);
        assert.ok(
          probe.epubReads.length === 1 && probe.epubReads[0]!.startsWith(survivorDir),
          `epub read must use surviving dir ${survivorDir}, got ${JSON.stringify(probe.epubReads)}`,
        );

        // 5) Preference stacks: navigation appearance, bookshelf view mode, WebDAV config.
        await ReaderNavigationAppearancePreferences.save({ renderMode: 'performance' });
        await BookshelfViewModePreferences.instance.save('cover');
        await WebDavConfiguration.instance.saveBackupJournal({
          operationId: `webdav-${'1'.repeat(32)}`,
          checksum: '2'.repeat(64),
        });
        assert.equal(await BookshelfViewModePreferences.instance.load(), 'cover');
        const navSavedRaw = persistedPreferenceMap(survivorDir, 'reader_navigation_appearance_v1').get('snapshot');
        assert.equal(typeof navSavedRaw, 'string', 'navigation preference write must land in survivorDir');
        assert.equal(JSON.parse(navSavedRaw as string).renderMode, 'performance');
        assert.equal(persistedPreferenceMap(dyingDir, 'reader_navigation_appearance_v1').get('snapshot'), undefined);
        assert.equal(persistedPreferenceMap(survivorDir, 'reader_webdav_local_v1').get('bookshelfViewMode'), 'cover');
        assert.equal(persistedPreferenceMap(dyingDir, 'reader_webdav_local_v1').get('bookshelfViewMode'), undefined);
        const journalRaw = persistedPreferenceMap(survivorDir, 'reader_webdav_local_v1').get('webdavBackupJournal');
        assert.equal(typeof journalRaw, 'string', 'WebDAV journal write must land in survivorDir');
        assert.equal(JSON.parse(journalRaw as string).operationId, `webdav-${'1'.repeat(32)}`);
        assert.equal(persistedPreferenceMap(dyingDir, 'reader_webdav_local_v1').get('webdavBackupJournal'), undefined);
      } finally {
        navA?.dispose();
        navB?.dispose();
        await abilityA.onDestroy();
        await abilityB.onDestroy();
        ReaderWindowCoordinator.detach();
        delete g.__l0FsHooks;
        await rm(dirA, { recursive: true, force: true });
        await rm(dirB, { recursive: true, force: true });
      }
    });
  }
});

test('D4-2b: surviving window navigation mounted after B starts rebinds cleanly to live hostA when B dies first', async () => {
  resetProbe();
  const dirA = await mkdtemp(join(tmpdir(), 'l0-rebind-a-'));
  const dirB = await mkdtemp(join(tmpdir(), 'l0-rebind-b-'));
  const { ability: abilityA } = await createAbility('A', dirA);
  const owner = ReaderRuntimeOwner.current();
  installLocalBookPrepareSpy(owner);
  const hostA = owner.systemFileOpenHost!;
  const { ability: abilityB } = await createAbility('B', dirB);
  const opened: string[] = [];
  const navA = new ReaderSystemFileOpenNavigationHost(owner, {
    isCurrent: () => ReaderRuntimeOwner.isCurrent(owner),
    view: () => ({ foreground: true, reading: false, navigationGeneration: 1, readerIdentity: '', switchBlocked: false, openBlocked: false }),
    resolveReaderTransaction: async () => {},
    notice: () => {},
    open: book => { opened.push(book.bookId); return true; },
  });
  navA.mount();
  try {
    await abilityB.onDestroy();
    assert.equal(owner.systemFileOpenHost, hostA);
    assert.equal(hostA.ownsNavigation(navA), true);

    abilityA.onNewWant(
      { action: 'ohos.want.action.viewData', uri: 'file:///rebind-a.txt' } as never,
      { launchReason: 1 } as never,
    );
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(opened, ['file:///rebind-a.txt']);
  } finally {
    navA.dispose();
    await abilityA.onDestroy();
    await abilityB.onDestroy();
    ReaderWindowCoordinator.detach();
    await rm(dirA, { recursive: true, force: true });
    await rm(dirB, { recursive: true, force: true });
  }
});

test('D4-2c: ReaderRuntimeOwner.release(B) restores surviving A context across hostRegistry, ttsRouter, and imageResources', async () => {
  resetProbe();
  const dirA = await mkdtemp(join(tmpdir(), 'l0-3p-a-'));
  const dirB = await mkdtemp(join(tmpdir(), 'l0-3p-b-'));
  g.__l0FsHooks = {
    stat: async (path: string) => ({ isFile: () => path.includes('.epub') || path.includes('.source') }),
  };
  const ctxA = makeAbilityContext('A', dirA);
  const ctxB = makeAbilityContext('B', dirB);
  const leaseA = {};
  const leaseB = {};
  const owner = ReaderRuntimeOwner.install(ctxA as never, false, undefined, undefined, undefined, undefined, leaseA);
  ReaderRuntimeOwner.install(ctxB as never, false, undefined, undefined, undefined, undefined, leaseB);
  const stage = makeWindowStage(99);
  await ReaderWindowCoordinator.install(stage.getMainWindowSync() as never);
  owner.setAbilityForeground(leaseA, true);
  try {
    await owner.release(leaseB);
    probe.destroyedContexts.add(ctxB);

    await owner.jsonDocuments.selectBookSourceJson();
    await owner.localBooks.selectLocalBookUris(() => true);
    await (owner as unknown as { hostRegistry: { readBundledRawFileText: (f: string) => Promise<string> } })
      .hostRegistry.readBundledRawFileText('bundled-sources/index.json');
    assert.deepEqual(probe.pickerCalls, ['A', 'A']);
    assert.deepEqual(probe.rawFileCalls, ['A:bundled-sources/index.json']);

    await owner.ttsHost.activateAudioSession(false);
    await drainTasks();
    assert.deepEqual(probe.avSessionCalls, ['A']);
    assert.deepEqual(probe.bgTaskCalls, ['A']);

    const hash = 'd'.repeat(64);
    const epubDir = join(dirA, 'reader-import', 'books');
    await mkdir(epubDir, { recursive: true });
    await writeFile(join(epubDir, `${hash}.epub`), Buffer.from('epub-bytes'));
    await owner.imageResources.loadReadingImage('local', `local:${hash}`, 0, 'v1', makeEpubLocator(hash, 'img/1.png'), undefined, false);
    assert.ok(probe.epubReads.length === 1 && probe.epubReads[0]!.startsWith(dirA));
  } finally {
    await owner.release(leaseA);
    ReaderWindowCoordinator.detach();
    delete g.__l0FsHooks;
    await rm(dirA, { recursive: true, force: true });
    await rm(dirB, { recursive: true, force: true });
  }
});

test('D4-2d: preference context LIFO stacks restore surviving A when B detaches first', async () => {
  resetProbe();
  const dirA = await mkdtemp(join(tmpdir(), 'l0-prefs-a-'));
  const dirB = await mkdtemp(join(tmpdir(), 'l0-prefs-b-'));
  const ctxA = makeAbilityContext('PA', dirA);
  const ctxB = makeAbilityContext('PB', dirB);
  try {
    ReaderNavigationAppearancePreferences.attach(ctxA as never);
    ReaderNavigationAppearancePreferences.attach(ctxB as never);
    (ReaderNavigationAppearancePreferences.detach as (ctx?: unknown) => void)(ctxB);
    await drainTasks();
    await ReaderNavigationAppearancePreferences.save({ renderMode: 'performance' });

    BookshelfViewModePreferences.instance.attachContext(ctxA as never);
    BookshelfViewModePreferences.instance.attachContext(ctxB as never);
    BookshelfViewModePreferences.instance.detachContext(ctxB as never);
    await BookshelfViewModePreferences.instance.save('cover');
    assert.equal(await BookshelfViewModePreferences.instance.load(), 'cover');

    WebDavConfiguration.instance.attachContext(ctxA as never);
    WebDavConfiguration.instance.attachContext(ctxB as never);
    WebDavConfiguration.instance.detachContext(ctxB as never);
    await WebDavConfiguration.instance.saveBackupJournal({
      operationId: `webdav-${'3'.repeat(32)}`,
      checksum: '4'.repeat(64),
    });
    const navSavedRaw = persistedPreferenceMap(dirA, 'reader_navigation_appearance_v1').get('snapshot');
    assert.equal(typeof navSavedRaw, 'string', 'navigation preference write must land in dirA');
    assert.equal(JSON.parse(navSavedRaw as string).renderMode, 'performance');
    assert.equal(persistedPreferenceMap(dirB, 'reader_navigation_appearance_v1').get('snapshot'), undefined);
    assert.equal(persistedPreferenceMap(dirA, 'reader_webdav_local_v1').get('bookshelfViewMode'), 'cover');
    assert.equal(persistedPreferenceMap(dirB, 'reader_webdav_local_v1').get('bookshelfViewMode'), undefined);
    const journalRaw = persistedPreferenceMap(dirA, 'reader_webdav_local_v1').get('webdavBackupJournal');
    assert.equal(typeof journalRaw, 'string', 'WebDAV journal write must land in dirA');
    assert.equal(JSON.parse(journalRaw as string).operationId, `webdav-${'3'.repeat(32)}`);
    assert.equal(persistedPreferenceMap(dirB, 'reader_webdav_local_v1').get('webdavBackupJournal'), undefined);
  } finally {
    (ReaderNavigationAppearancePreferences.detach as (ctx?: unknown) => void)(ctxA);
    BookshelfViewModePreferences.instance.detachContext(ctxA as never);
    WebDavConfiguration.instance.detachContext(ctxA as never);
    await rm(dirA, { recursive: true, force: true });
    await rm(dirB, { recursive: true, force: true });
  }
});

test('P1-1a: Ability B joining while Ability A ReaderThemeHost.install is in-flight preserves recoveryBarrier', async () => {
  resetProbe();
  const dirA = await mkdtemp(join(tmpdir(), 'l0-p1-1a-a-'));
  const dirB = await mkdtemp(join(tmpdir(), 'l0-p1-1a-b-'));
  const themeLoadGate = Promise.withResolvers<void>();
  const recoverSyncGate = Promise.withResolvers<void>();
  let recoverSyncCalls = 0;
  g.__strictPrefsTest = {
    storeOverride: () => ({
      async get(key: string, fallback: unknown) {
        if (key === 'snapshot') await themeLoadGate.promise;
        return fallback;
      },
      async put() {},
      async flush() {},
    }),
  };
  g.__l0StartupHooks = {
    async recoverSync() {
      recoverSyncCalls += 1;
      await recoverSyncGate.promise;
      return false;
    },
  };
  const { ability: abilityA } = await createAbility('A', dirA);
  const { ability: abilityB } = await createAbility('B', dirB);
  try {
    themeLoadGate.resolve();
    await drainTasks();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(recoverSyncCalls, 1, 'startup recovery must enter recoverSync');

    let barrierReleased = false;
    const pendingUserChange = ReaderThemeHost.prepareUserChange().then(() => { barrierReleased = true; });
    await drainTasks();
    assert.equal(barrierReleased, false, 'B joining during in-flight install must NOT wipe recoveryBarrier');

    recoverSyncGate.resolve();
    await pendingUserChange;
    assert.equal(barrierReleased, true);
  } finally {
    themeLoadGate.resolve();
    recoverSyncGate.resolve();
    await abilityA.onDestroy();
    await abilityB.onDestroy();
    ReaderWindowCoordinator.detach();
    await rm(dirA, { recursive: true, force: true });
    await rm(dirB, { recursive: true, force: true });
  }
});

test('P1-1b: Ability A dying before startup recovery finishes does not skip recovery or mark gate completed for surviving B', async (t) => {
  await t.test('A destroyed while recovery is in-flight', async () => {
    resetProbe();
    const dirA = await mkdtemp(join(tmpdir(), 'l0-p1-1b-inf-a-'));
    const dirB = await mkdtemp(join(tmpdir(), 'l0-p1-1b-inf-b-'));
    const startGate = Promise.withResolvers<void>();
    let recoverSyncCalls = 0;
    let recoverDefaultsCalls = 0;
    g.__l0StartupHooks = {
      async startCore() { await startGate.promise; },
      async recoverSync() { recoverSyncCalls += 1; return false; },
      async recoverRestoreDefaults() { recoverDefaultsCalls += 1; return false; },
    };
    const { ability: abilityA } = await createAbility('A', dirA);
    const { ability: abilityB } = await createAbility('B', dirB);
    try {
      await abilityA.onDestroy();
      let userReady = false;
      const pending = ReaderThemeHost.prepareUserChange().then(() => { userReady = true; });
      await drainTasks();
      assert.equal(userReady, false, 'surviving B must still wait for incomplete recovery');

      startGate.resolve();
      await pending;
      assert.equal(recoverSyncCalls, 1, 'recoverSync must actually execute for surviving B instead of being skipped');
      assert.equal(recoverDefaultsCalls, 1, 'recoverRestoreDefaults must actually execute for surviving B');
    } finally {
      startGate.resolve();
      await abilityA.onDestroy();
      await abilityB.onDestroy();
      ReaderWindowCoordinator.detach();
      await rm(dirA, { recursive: true, force: true });
      await rm(dirB, { recursive: true, force: true });
    }
  });

  await t.test('A destroyed after transient failure lets surviving B retry recovery', async () => {
    resetProbe();
    const dirA = await mkdtemp(join(tmpdir(), 'l0-p1-1b-ret-a-'));
    const dirB = await mkdtemp(join(tmpdir(), 'l0-p1-1b-ret-b-'));
    let startAttempts = 0;
    let recoverSyncCalls = 0;
    let recoverDefaultsCalls = 0;
    g.__l0StartupHooks = {
      async startCore() {
        startAttempts += 1;
        if (startAttempts === 1) throw new Error('TRANSIENT_START_FAILURE');
      },
      async recoverSync() { recoverSyncCalls += 1; return false; },
      async recoverRestoreDefaults() { recoverDefaultsCalls += 1; return false; },
    };
    const { ability: abilityA } = await createAbility('A', dirA);
    const { ability: abilityB } = await createAbility('B', dirB);
    try {
      await abilityA.onDestroy();
      await ReaderThemeHost.prepareUserChange();
      assert.equal(startAttempts, 2, 'surviving B must retry startup after A failed transiently');
      assert.equal(recoverSyncCalls, 1, 'recoverSync must run on B retry');
      assert.equal(recoverDefaultsCalls, 1, 'recoverRestoreDefaults must run on B retry');
    } finally {
      await abilityA.onDestroy();
      await abilityB.onDestroy();
      ReaderWindowCoordinator.detach();
      await rm(dirA, { recursive: true, force: true });
      await rm(dirB, { recursive: true, force: true });
    }
  });
});

test('D4-5f: onConfigurationUpdate guards forced colorMode against unrelated callbacks and tracks OS switches in system mode', async () => {
  // 1) Forced night: unrelated fontSize/orientation/colorMode updates must NOT overwrite observedSystemScheme.
  resetProbe();
  const dir = await mkdtemp(join(tmpdir(), 'l0-theme-night-rt-'));
  const { ability } = await createAbility('TN', dir, 1); // OS starts light(1)
  try {
    assert.equal(ReaderThemeHost.observedSystemScheme(), 'day');
    await ReaderThemeHost.selectApp('night');
    await drainTasks();
    assert.equal(ReaderThemeHost.appliedColorMode(), 'night');

    // Echo + unrelated fontScale/orientation update while forced night is active
    ability.onConfigurationUpdate({ colorMode: 0, fontSizeScale: 1.25 } as never);
    await drainTasks();
    assert.equal(ReaderThemeHost.observedSystemScheme(), 'day', 'forced night echo must not overwrite OS light');

    ability.onConfigurationUpdate({ colorMode: 0, fontSizeScale: 1.4 } as never);
    await drainTasks();
    assert.equal(ReaderThemeHost.observedSystemScheme(), 'day', 'unrelated config update under forced night must not overwrite OS light');

    // Switch back to system mode -> OS switches are tracked again
    await ReaderThemeHost.selectApp('system');
    await drainTasks();
    assert.equal(ReaderThemeHost.appliedColorMode(), 'system');
    assert.equal(appStorageMap.get('readerAppScheme'), 'day');

    ability.onConfigurationUpdate({ colorMode: 0 } as never);
    await drainTasks();
    assert.equal(ReaderThemeHost.observedSystemScheme(), 'night', 'system mode must track OS dark');

    ability.onConfigurationUpdate({ colorMode: 1 } as never);
    await drainTasks();
    assert.equal(ReaderThemeHost.observedSystemScheme(), 'day', 'system mode must track OS light');
  } finally {
    await ability.onDestroy();
    ReaderWindowCoordinator.detach();
    await rm(dir, { recursive: true, force: true });
  }

  // 2) Forced day: OS dark(0) stays protected across config updates until returning to system mode.
  resetProbe();
  const dirDay = await mkdtemp(join(tmpdir(), 'l0-theme-day-rt-'));
  const { ability: aDay } = await createAbility('TD', dirDay, 0);
  try {
    assert.equal(ReaderThemeHost.observedSystemScheme(), 'night');
    await ReaderThemeHost.selectApp('day');
    await drainTasks();
    assert.equal(ReaderThemeHost.appliedColorMode(), 'day');

    aDay.onConfigurationUpdate({ colorMode: 1, fontSizeScale: 1.15 } as never);
    await drainTasks();
    assert.equal(ReaderThemeHost.observedSystemScheme(), 'night', 'forced day echo must not overwrite OS dark');

    await ReaderThemeHost.selectApp('system');
    await drainTasks();
    assert.equal(appStorageMap.get('readerAppScheme'), 'night');
  } finally {
    await aDay.onDestroy();
    ReaderWindowCoordinator.detach();
    await rm(dirDay, { recursive: true, force: true });
  }

  // 3) Echo controls: opposite initial OS must NOT be poisoned by single setColorMode echo (including dual-Ability).
  resetProbe();
  const dirEchoNight = await mkdtemp(join(tmpdir(), 'l0-theme-echo-n-'));
  const { ability: enA } = await createAbility('EN1', dirEchoNight, 1);
  const { ability: enB } = await createAbility('EN2', dirEchoNight, 1);
  try {
    await ReaderThemeHost.selectApp('night');
    await drainTasks();
    assert.equal(ReaderThemeHost.appliedColorMode(), 'night');

    enA.onConfigurationUpdate({ colorMode: 0 } as never);
    enB.onConfigurationUpdate({ colorMode: 0 } as never);
    await drainTasks();
    assert.equal(ReaderThemeHost.observedSystemScheme(), 'day', 'single override echo on both abilities must not poison system scheme');

    await ReaderThemeHost.selectApp('system');
    await drainTasks();
    assert.equal(appStorageMap.get('readerAppScheme'), 'day');
  } finally {
    await enA.onDestroy();
    await enB.onDestroy();
    ReaderWindowCoordinator.detach();
    await rm(dirEchoNight, { recursive: true, force: true });
  }

  resetProbe();
  const dirEchoDay = await mkdtemp(join(tmpdir(), 'l0-theme-echo-d-'));
  const { ability: edA } = await createAbility('ED', dirEchoDay, 0);
  try {
    await ReaderThemeHost.selectApp('day');
    await drainTasks();
    assert.equal(ReaderThemeHost.appliedColorMode(), 'day');

    edA.onConfigurationUpdate({ colorMode: 1 } as never);
    await drainTasks();
    assert.equal(ReaderThemeHost.observedSystemScheme(), 'night', 'single day override echo must not poison dark system scheme');

    await ReaderThemeHost.selectApp('system');
    await drainTasks();
    assert.equal(appStorageMap.get('readerAppScheme'), 'night');
  } finally {
    await edA.onDestroy();
    ReaderWindowCoordinator.detach();
    await rm(dirEchoDay, { recursive: true, force: true });
  }
});
