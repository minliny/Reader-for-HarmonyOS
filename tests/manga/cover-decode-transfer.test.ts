import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import type {
  JsonObject,
  ReaderCoreAssetBridge,
  ReaderCoreHostRequestEvent,
} from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  STRICT_SHA256_CRYPTO_STUB,
  createRealCoreHarmonyIndexResolver,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';

interface HttpTestState {
  calls: Array<{ params: JsonObject; maxBytes: number }>;
  response: { status: number; headers: Record<string, string>; bytes: Uint8Array };
  gate: Promise<void> | undefined;
  error: Error | undefined;
}

const httpState: HttpTestState = {
  calls: [],
  response: { status: 200, headers: {}, bytes: new Uint8Array() },
  gate: undefined,
  error: undefined,
};

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.util': createStrictOhosUtilStub({ fixedUuid: '12345678-1234-4234-8123-123456789abc' })
      .replace('export default {', 'export default { Type: { MIME: 0, BASIC_URL_SAFE: 1 },'),
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__coverFsHooks' }),
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 2 * 1024 ** 3; }, async getTotalSize() { return 8 * 1024 ** 3; } };',
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    '@ohos.app.ability.common': 'export default {};',
    '@ohos.xml': 'export default {};',
    '@ohos.url': STRICT_OHOS_URL_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '../platform/network/HttpExecuteHost': `
      export class HttpExecuteHost {
        static instance = new HttpExecuteHost();
        async executeBytes(params, maxBytes) {
          const state = globalThis.__coverHostTestState;
          state.calls.push({ params, maxBytes });
          if (state.gate !== undefined) await state.gate;
          if (state.error !== undefined) throw state.error;
          return { status: state.response.status, headers: state.response.headers, bytes: state.response.bytes };
        }
        async executeForCore() { return {}; }
        cancel() {}
        clearRuntimeState() {}
      }
    `,
    '../platform/network/CookieSessionStore': `
      export class CookieSessionStore {
        static instance = { async clearSession() {} };
      }
    `,
    '../platform/network/ArkWebExecutor': `
      export class ArkWebExecutor {
        static instance = { cancel() {}, openInteractive() { return Promise.resolve({}); } };
      }
    `,
    './ReaderHostSnapshotStore': `
      export class ReaderHostSnapshotStore { async readSnapshot() { return {}; } async writeSnapshot() { return {}; } }
    `,
    './ReaderHostJsonDocuments': `
      export const READER_JSON_DOCUMENT_LIMIT_BYTES = 1048576;
      export class ReaderHostJsonDocuments { attachAbilityContext() {} }
    `,
    './ReaderHostLocalBookAssets': `
      export class ReaderHostLocalBookAssets { attachAbilityContext() {} }
    `,
    '../ui/feedback/ReaderTransientFeedback': `
      export function publishReaderSourceActionFromHost() { return false; }
      export function publishReaderTransientFeedbackFromHost() { return false; }
    `,
  },
});
(globalThis as Record<string, unknown>).__coverHostTestState = httpState;

const { ReaderHostRegistry } = await import('../../entry/src/main/ets/app/ReaderHostRegistry.ts');
const { MangaImageTransferHost } = await import('../../entry/src/main/ets/platform/reading-resources/MangaImagePlatform.ts');
const { CoverDecodeTransferStore } = await import('../../entry/src/main/ets/platform/reading-resources/CoverDecodeTransferStore.ts');
const { CoverDecodeGateway } = await import('../../entry/src/main/ets/app/library/CoverDecodeGateway.ts');
const { readerCoreRequestTimeoutMs } = await import('../../entry/src/main/ets/app/ReaderCoreRequestTimeout.ts');
hooks.deregister();

const runtimeHooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '@ohos.app.ability.common': 'export default {};',
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__coverFsHooks' }),
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
  },
  suffixes: {
    '/ReaderHostRegistry': `
      export class ReaderHostRegistry {
        constructor(ctx) { this.ctx = ctx; }
        attachAbilityContext(ctx) { this.ctx = ctx; }
        getContext() { return this.ctx; }
        setResponseAssetBridge() {}
        localBooks = {};
      }
    `,
    '/ReaderCoreGateway': 'export class ReaderCoreGateway { async loadDownloadShelf() { return []; } }',
    '/BookAcquisitionCoordinator': 'export class BookAcquisitionCoordinator { close() {} visibilityChanged() {} }',
    '/ReadingEntryPreparation': 'export class ReadingEntryPreparation { close() {} setForeground() {} releaseOptionalMemory() {} captureMangaImageContentValidity() { return () => true; } }',
    '/ReadingEntryHandoff': 'export function releaseReadingEntryMemory() {}',
    '/ReaderRuntimeImageResources': `
      export class ReaderRuntimeImageResources {
        storage = { close() {}, maintainMangaStorage: async () => {} };
        attachAbilityContext() {}
        waitForIdle() { return Promise.resolve(); }
        retireAllDisplaySessions() {}
        retireInvalidDisplaySessions() {}
        trimVerifiedImageFacts() {}
      }
    `,
    '/HarmonySystemTtsHost': 'export class HarmonySystemTtsHost {}',
    '/HarmonyHttpTtsHost': 'export class HarmonyHttpTtsHost {}',
    '/HarmonyTtsHostRouter': 'export class HarmonyTtsHostRouter { attachAbilityContext() {} close() { return Promise.resolve(); } }',
    '/HarmonyTtsMediaSession': 'export class HarmonyTtsMediaSession {}',
    '/HarmonyTtsBackgroundSession': 'export class HarmonyTtsBackgroundSession {}',
    '/ReadingBodyImageHost': 'export class ReadingBodyImageHost { static instance = { setMangaMetadataInspector() {}, releaseAllDisplayFiles() {} }; }',
    '/CookieSessionStore': 'export class CookieSessionStore { static instance = { flushPendingPersist: async () => {} }; }',
    '/ReaderAppearanceStore': 'export class ReaderAppearanceStore { flush() { return Promise.resolve(); } }',
    '/ReaderAppearancePreferences': 'export class ReaderAppearancePreferences { static clearForContext() {} }',
    '/SharedDownloadStorageGateway': 'export {}',
    '/ReadingDownloadServices': 'export function createReadingDownloadServices() { return {}; }',
    '/ReadingSessionProgressOwner': 'export function flushReadingSessionProgress() { return Promise.resolve(); } export function freezeReadingSessionProgress() {}',
    '/ReaderMangaProbeRegistry': 'export class ReaderMangaProbeRegistry { network = undefined; bindReadingBody() {} }',
    '/ReaderRuntimeDownloadsBridge': 'export class ReaderRuntimeDownloadsBridge { getDownloadStorageGateway() { return {}; } currentStorageGateway() { return undefined; } closeCoordinator() { return Promise.resolve(); } waitForDownloadStorageIdle() { return Promise.resolve(); } }',
    '/ReaderRuntimeDirectRequest': 'export class ReaderRuntimeDirectExecutor {}',
    '/ReaderRuntimeStartup': 'export async function startReaderCoreRuntime() { return { capabilities: [], legacySnapshotRecovery: "none", runtime: { request: async () => ({ data: {} }), close() {} } }; }',
    '/ReaderBackgroundTaskCoordinator': 'export class ReaderBackgroundTaskCoordinator { drain() { return Promise.resolve([]); } }',
    '/ReaderBackgroundTasks': 'export class ReaderBackgroundTasks { stop() { return Promise.resolve(); } start() {} }',
    '/ReadingRecordGateway': 'export class ReadingRecordSuccessorHandoff {}',
    '/MangaSession': `
      export class MangaChapterPreparationCoordinator {
        static forRuntime() { return { close: async () => {}, networkChanged() {}, trimOptionalAdjacentPreparation() {} }; }
      }
      export class MangaRetainedTileCache {
        static setMemoryBudget() {}
        static trimUnprotectedAll() {}
      }
    `,
    '/HttpExecuteHost': 'export class HttpExecuteHost { static instance = { clearRuntimeState() {} }; }',
  },
});
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
runtimeHooks.deregister();

interface StoredAsset {
  operationId: number;
  bytes: Uint8Array;
  written: number;
  released: boolean;
}

function createBridge() {
  const assets = new Map<number, StoredAsset>();
  const releases: Array<{ requestId: number; operationId: number; assetId: number }> = [];
  let nextAsset = 1;
  let begins = 0;
  let failRead: ((assetId: number, offset: number, length: number) => boolean) | undefined;
  const bridge = {
    async begin(_requestId: number, operationId: number, size: number): Promise<number> {
      begins += 1;
      const assetId = nextAsset++;
      assets.set(assetId, { operationId, bytes: new Uint8Array(size), written: 0, released: false });
      return assetId;
    },
    async write(_requestId: number, _operationId: number, assetId: number, chunk: Uint8Array): Promise<number> {
      const asset = assets.get(assetId);
      if (asset === undefined) throw new Error('missing asset');
      asset.bytes.set(chunk, asset.written);
      asset.written += chunk.length;
      return chunk.length;
    },
    async commit(_requestId: number, _operationId: number, assetId: number): Promise<number> {
      const asset = assets.get(assetId);
      if (asset === undefined) throw new Error('missing asset');
      return asset.written;
    },
    async read(_requestId: number, _operationId: number, assetId: number, offset: number, length: number): Promise<Uint8Array> {
      const asset = assets.get(assetId);
      if (asset === undefined || asset.released) throw new Error('asset released');
      if (failRead?.(assetId, offset, length) === true) return asset.bytes.slice(offset, offset + Math.max(0, length - 1));
      return asset.bytes.slice(offset, offset + length);
    },
    async release(requestId: number, operationId: number, assetId: number): Promise<void> {
      const asset = assets.get(assetId);
      if (asset !== undefined) asset.released = true;
      releases.push({ requestId, operationId, assetId });
    },
    stage(operationId: number, bytes: Uint8Array): number {
      const assetId = nextAsset++;
      assets.set(assetId, { operationId, bytes: bytes.slice(), written: bytes.length, released: false });
      return assetId;
    },
    asset(assetId: number): StoredAsset | undefined { return assets.get(assetId); },
    setFailRead(fn: ((assetId: number, offset: number, length: number) => boolean) | undefined): void { failRead = fn; },
    releases,
    get begins(): number { return begins; },
  };
  return bridge;
}

function hostEvent(requestId: number, operationId: number, params: JsonObject): ReaderCoreHostRequestEvent {
  return { protocolVersion: 1, requestId, operationId, type: 'host.request',
    capability: 'manga.resource.transfer', params };
}

function cancelCoverEvent(requestId: number, transferId: string): ReaderCoreHostRequestEvent {
  return hostEvent(requestId, 0, { stage: 'coverInput', transferId });
}

function dataUriBytes(bytes: Uint8Array): string {
  return `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`;
}

async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'reader-cover-decode-'));
  t.after(async () => {
    MangaImageTransferHost.instance.releaseAllCoverPending();
    MangaImageTransferHost.instance.coverStore.releaseAll();
    await rm(root, { recursive: true, force: true });
  });
  MangaImageTransferHost.instance.coverStore.configure(root);
  httpState.calls = [];
  httpState.response = { status: 200, headers: {}, bytes: new Uint8Array() };
  httpState.gate = undefined;
  httpState.error = undefined;
  const bridge = createBridge();
  const registry = new ReaderHostRegistry({ filesDir: root, cacheDir: root } as never);
  registry.setResponseAssetBridge(bridge as unknown as ReaderCoreAssetBridge);
  const router = registry.createCapabilityRouter();
  return { root, bridge, router };
}

test('T11 cover.decode.transfer routes coverInput and coverOutput through real Host asset and store', async t => {
  const { root, bridge, router } = await setup(t);
  const transferId = 'tx-cover-1';
  const inputBytes = Uint8Array.of(1, 2, 3);
  const uri = dataUriBytes(inputBytes);
  const inputReceipt = await router.route(hostEvent(501, 11, {
    stage: 'coverInput', transferId, imageUrl: uri, request: { dataUri: uri }, maxBytes: 8388608,
  }));
  assert.deepEqual(inputReceipt, { assetId: 1, operationId: 11, bytes: 3 });
  assert.deepEqual(Array.from(bridge.asset(1)?.bytes ?? []), [1, 2, 3]);
  const outputAsset = bridge.stage(11, Uint8Array.of(9, 8, 7));
  const outputReceipt = await router.route(hostEvent(501, 12, {
    stage: 'coverOutput', transferId, assetId: outputAsset, operationId: 11, bytes: 3,
  }));
  assert.deepEqual(outputReceipt, { consumed: true, assetId: outputAsset, bytes: 3 });
  assert.deepEqual(Object.keys(outputReceipt).sort(), ['assetId', 'bytes', 'consumed']);
  assert.equal(bridge.releases.some(entry => entry.requestId === 501 && entry.operationId === 11 && entry.assetId === outputAsset), true);
  const stored = await MangaImageTransferHost.instance.coverStore.load(transferId, () => true);
  assert.ok(stored);
  assert.deepEqual(Array.from(stored.bytes), [9, 8, 7]);
  assert.equal(stored.fileUri.startsWith('file://'), true);
  assert.deepEqual(Array.from(await readFile(stored.fileUri.slice(7))), [9, 8, 7]);
  assert.equal(stored.fileUri.startsWith(`file://${root}/`), true);
  await MangaImageTransferHost.instance.coverStore.forget(transferId);
});

test('T11 coverInput rejects a bad data URI and cleans pending state for a retry', async t => {
  const { bridge, router } = await setup(t);
  const transferId = 'tx-bad-uri';
  const bad = 'data:text/plain;base64,aGk=';
  await assert.rejects(router.route(hostEvent(502, 21, {
    stage: 'coverInput', transferId, imageUrl: bad, request: { dataUri: bad }, maxBytes: 8388608,
  })), /must be base64 image data/);
  assert.equal(bridge.begins, 0);
  const retryUri = dataUriBytes(Uint8Array.of(4, 5));
  const retry = await router.route(hostEvent(503, 22, {
    stage: 'coverInput', transferId, imageUrl: retryUri, request: { dataUri: retryUri }, maxBytes: 8388608,
  }));
  assert.deepEqual(retry, { assetId: 1, operationId: 22, bytes: 2 });
  router.cancel(cancelCoverEvent(503, transferId));
});

test('T11 coverInput surfaces non-2xx HTTP failures and enforces maxBytes through the real transport', async t => {
  const { bridge, router } = await setup(t);
  httpState.response = { status: 404, headers: {}, bytes: Uint8Array.of(1, 2) };
  const transferId = 'tx-http';
  const request: JsonObject = { url: 'https://img.test/cover.jpg' };
  await assert.rejects(router.route(hostEvent(504, 31, {
    stage: 'coverInput', transferId, imageUrl: 'https://img.test/cover.jpg', request, maxBytes: 8388608,
  })), /READING_IMAGE_HTTP_FAILED/);
  assert.equal(bridge.begins, 0);
  assert.equal(httpState.calls.length, 1);
  assert.equal(httpState.calls[0].maxBytes, 8388608);

  httpState.response = { status: 200, headers: {}, bytes: Uint8Array.of(4, 5) };
  const retry = await router.route(hostEvent(505, 32, {
    stage: 'coverInput', transferId, imageUrl: 'https://img.test/cover.jpg', request, maxBytes: 8388608,
  }));
  assert.deepEqual(retry, { assetId: 1, operationId: 32, bytes: 2 });
  router.cancel(cancelCoverEvent(505, transferId));

  const oversized = new Uint8Array(8 * 1024 * 1024 + 1);
  httpState.response = { status: 200, headers: {}, bytes: oversized };
  await assert.rejects(router.route(hostEvent(506, 41, {
    stage: 'coverInput', transferId: 'tx-over', imageUrl: 'https://img.test/big.jpg',
    request: { url: 'https://img.test/big.jpg' }, maxBytes: 8388608,
  })), /READING_IMAGE_DECODE_BUDGET/);
  const callsBefore = httpState.calls.length;
  await assert.rejects(router.route(hostEvent(507, 42, {
    stage: 'coverInput', transferId: 'tx-bad-max', imageUrl: 'https://img.test/c.jpg',
    request: { url: 'https://img.test/c.jpg' }, maxBytes: 1048576,
  })), /COVER_DECODE_STAGE/);
  assert.equal(httpState.calls.length, callsBefore);
});

test('T11 coverInput cancellation aborts transport, releases ownership and leaves no pending state', async t => {
  const { bridge, router } = await setup(t);
  const transferId = 'tx-cancel';
  const gate = Promise.withResolvers<void>();
  httpState.gate = gate.promise;
  httpState.response = { status: 200, headers: {}, bytes: Uint8Array.of(1, 2, 3) };
  const pending = router.route(hostEvent(508, 51, {
    stage: 'coverInput', transferId, imageUrl: 'https://img.test/slow.jpg',
    request: { url: 'https://img.test/slow.jpg' }, maxBytes: 8388608,
  })).then(() => undefined, (error: unknown) => error);
  await setImmediate();
  router.cancel(cancelCoverEvent(508, transferId));
  gate.resolve();
  const failure = await pending;
  assert.ok(failure instanceof Error);
  assert.match(failure.message, /MANGA_RESOURCE_CANCELLED|COVER_DECODE_CANCELLED/);
  assert.equal(bridge.begins, 0);
  assert.equal(await MangaImageTransferHost.instance.coverStore.load(transferId, () => true), undefined);

  httpState.gate = undefined;
  const uri = dataUriBytes(Uint8Array.of(7, 8));
  const retry = await router.route(hostEvent(509, 52, {
    stage: 'coverInput', transferId, imageUrl: uri, request: { dataUri: uri }, maxBytes: 8388608,
  }));
  assert.deepEqual(retry, { assetId: 1, operationId: 52, bytes: 2 });
  router.cancel(cancelCoverEvent(509, transferId));
});

test('T11 coverOutput read interruption releases the Core asset and never publishes a corrupt cover', async t => {
  const { root, bridge, router } = await setup(t);
  const transferId = 'tx-short';
  const uri = dataUriBytes(Uint8Array.of(1, 2));
  await router.route(hostEvent(510, 61, {
    stage: 'coverInput', transferId, imageUrl: uri, request: { dataUri: uri }, maxBytes: 8388608,
  }));
  const outputAsset = bridge.stage(61, Uint8Array.of(1, 2, 3, 4));
  bridge.setFailRead(assetId => assetId === outputAsset);
  await assert.rejects(router.route(hostEvent(510, 62, {
    stage: 'coverOutput', transferId, assetId: outputAsset, operationId: 61, bytes: 4,
  })), /COVER_DECODE_OUTPUT_LENGTH/);
  assert.equal(bridge.releases.some(entry => entry.requestId === 510 && entry.operationId === 61 && entry.assetId === outputAsset), true);
  assert.equal(await MangaImageTransferHost.instance.coverStore.load(transferId, () => true), undefined);
  let names: string[] = [];
  try { names = await readdir(`${root}/reader-cover-decode-v1`); }
  catch (_) { names = []; }
  assert.deepEqual(names, []);

  bridge.setFailRead(undefined);
  const retry = await router.route(hostEvent(511, 63, {
    stage: 'coverInput', transferId, imageUrl: uri, request: { dataUri: uri }, maxBytes: 8388608,
  }));
  assert.deepEqual(retry, { assetId: 3, operationId: 63, bytes: 2 });
  router.cancel(cancelCoverEvent(511, transferId));
});

test('T11 coverOutput publish failure releases the Core asset, removes temporary files and caches nothing', async t => {
  const { root, bridge, router } = await setup(t);
  const transferId = 'tx-pubfail';
  const uri = dataUriBytes(Uint8Array.of(1, 2));
  await router.route(hostEvent(512, 71, {
    stage: 'coverInput', transferId, imageUrl: uri, request: { dataUri: uri }, maxBytes: 8388608,
  }));
  const outputAsset = bridge.stage(71, Uint8Array.of(7, 7));
  const hooksGlobal = globalThis as Record<string, unknown>;
  hooksGlobal['__coverFsHooks'] = {
    beforeRename(_from: string, to: string) {
      if (to.includes('/reader-cover-decode-v1/')) throw new Error('COVER_RENAME_FAIL');
    },
  };
  try {
    await assert.rejects(router.route(hostEvent(512, 72, {
      stage: 'coverOutput', transferId, assetId: outputAsset, operationId: 71, bytes: 2,
    })), /COVER_RENAME_FAIL/);
  } finally {
    delete hooksGlobal['__coverFsHooks'];
  }
  assert.equal(bridge.releases.some(entry => entry.requestId === 512 && entry.operationId === 71 && entry.assetId === outputAsset), true);
  assert.equal(await MangaImageTransferHost.instance.coverStore.load(transferId, () => true), undefined);
  let names: string[] = [];
  try { names = await readdir(`${root}/reader-cover-decode-v1`); }
  catch (_) { names = []; }
  assert.deepEqual(names, []);
});

test('T11 coverOutput rejects an over-limit byte count and releases the staged asset', async t => {
  const { bridge, router } = await setup(t);
  const transferId = 'tx-over-output';
  const uri = dataUriBytes(Uint8Array.of(1));
  await router.route(hostEvent(513, 81, {
    stage: 'coverInput', transferId, imageUrl: uri, request: { dataUri: uri }, maxBytes: 8388608,
  }));
  const outputAsset = bridge.stage(81, Uint8Array.of(1));
  await assert.rejects(router.route(hostEvent(513, 82, {
    stage: 'coverOutput', transferId, assetId: outputAsset, operationId: 81, bytes: 8388609,
  })), /READING_IMAGE_DECODE_BUDGET/);
  assert.equal(bridge.releases.some(entry => entry.requestId === 513 && entry.operationId === 81 && entry.assetId === outputAsset), true);
  assert.equal(await MangaImageTransferHost.instance.coverStore.load(transferId, () => true), undefined);
});

test('T11 coverOutput release failure clears pending ownership for a retry', async t => {
  const { bridge, router } = await setup(t);
  const transferId = 'tx-release-fail';
  const uri = dataUriBytes(Uint8Array.of(1, 2));
  await router.route(hostEvent(514, 91, {
    stage: 'coverInput', transferId, imageUrl: uri, request: { dataUri: uri }, maxBytes: 8388608,
  }));
  const outputAsset = bridge.stage(91, Uint8Array.of(3, 4));
  const release = bridge.release.bind(bridge);
  bridge.release = async (requestId: number, operationId: number, assetId: number): Promise<void> => {
    await release(requestId, operationId, assetId);
    throw new Error('COVER_RELEASE_FAIL');
  };
  try {
    await assert.rejects(router.route(hostEvent(514, 92, {
      stage: 'coverOutput', transferId, assetId: outputAsset, operationId: 91, bytes: 2,
    })), /COVER_RELEASE_FAIL/);
  } finally {
    bridge.release = release;
  }
  assert.equal(await MangaImageTransferHost.instance.coverStore.load(transferId, () => true), undefined);
  const retry = await router.route(hostEvent(515, 93, {
    stage: 'coverInput', transferId, imageUrl: uri, request: { dataUri: uri }, maxBytes: 8388608,
  }));
  assert.deepEqual(retry, { assetId: 3, operationId: 93, bytes: 2 });
  router.cancel(cancelCoverEvent(515, transferId));
});

test('T11 coverOutput cancellation after publishing removes the real record with successful or failed release', async t => {
  for (const releaseFails of [false, true]) {
    await t.test(releaseFails ? 'release failure' : 'release success', async sub => {
      const { root, bridge, router } = await setup(sub);
      const transferId = 'tx-published-cancel';
      const uri = dataUriBytes(Uint8Array.of(1, 2));
      await router.route(hostEvent(516, 101, {
        stage: 'coverInput', transferId, imageUrl: uri, request: { dataUri: uri }, maxBytes: 8388608,
      }));
      const outputAsset = bridge.stage(101, Uint8Array.of(3, 4));
      const store = MangaImageTransferHost.instance.coverStore;
      const publish = store.publish.bind(store);
      const release = bridge.release.bind(bridge);
      store.publish = async (id, bytes, current) => {
        const receipt = await publish(id, bytes, current);
        assert.ok(await store.load(id, () => true));
        router.cancel(cancelCoverEvent(516, transferId));
        return receipt;
      };
      if (releaseFails) {
        bridge.release = async (requestId, operationId, assetId) => {
          await release(requestId, operationId, assetId);
          throw new Error('COVER_RELEASE_FAIL');
        };
      }
      try {
        await assert.rejects(router.route(hostEvent(516, 102, {
          stage: 'coverOutput', transferId, assetId: outputAsset, operationId: 101, bytes: 2,
        })), { message: /^COVER_DECODE_CANCELLED$/ });
      } finally {
        store.publish = publish;
        bridge.release = release;
      }
      assert.equal(bridge.asset(outputAsset)?.released, true);
      assert.equal(bridge.releases.some(entry => entry.requestId === 516 && entry.operationId === 101 && entry.assetId === outputAsset), true);
      assert.equal(await store.load(transferId, () => true), undefined);
      assert.deepEqual(await readdir(`${root}/reader-cover-decode-v1`), []);
      const retry = await router.route(hostEvent(517, 103, {
        stage: 'coverInput', transferId, imageUrl: uri, request: { dataUri: uri }, maxBytes: 8388608,
      }));
      assert.deepEqual(retry, { assetId: 3, operationId: 103, bytes: 2 });
      router.cancel(cancelCoverEvent(517, transferId));
    });
  }
});

test('T11 gateway keeps ordinary covers on the direct request path and routes coverDecodeJs through transfer', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reader-cover-gateway-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const store = new CoverDecodeTransferStore();
  store.configure(root);

  const directRequests: string[] = [];
  const direct = new CoverDecodeGateway({
    supportsCoreCapability: () => false,
    async request(method: string, params?: JsonObject) {
      directRequests.push(method);
      assert.deepEqual(params, { sourceId: 's1', imageUrl: 'https://img.test/a.jpg' });
      return { protocolVersion: 1, requestId: 1, type: 'result',
        data: { request: { url: 'https://img.test/a.jpg' } } };
    },
  } as never, store);
  const directResult = await direct.resolveCover({ sourceId: 's1', imageUrl: 'https://img.test/a.jpg' });
  assert.deepEqual(directResult, { kind: 'direct', request: { url: 'https://img.test/a.jpg' } });
  assert.deepEqual(directRequests, ['source.imageRequest']);

  const decodedBytes = Uint8Array.of(137, 80, 78, 71);
  const decodedRequests: string[] = [];
  const decoded = new CoverDecodeGateway({
    supportsCoreCapability: (capability: string) => capability === 'cover.decode.transfer.v1',
    async request(method: string, params?: JsonObject, options?: { timeoutMs?: number }) {
      decodedRequests.push(method);
      if (method === 'source.imageRequest') {
        assert.deepEqual(params, {
          sourceId: 's1', imageUrl: 'https://img.test/decoded.jpg',
          baseUrl: 'https://source.test/book', expectedSourceVersion: 'v1',
        });
        return { protocolVersion: 1, requestId: 2, type: 'result',
          data: { request: { url: 'https://img.test/decoded.jpg' }, coverDecodeJs: 'result' } };
      }
      assert.equal(method, 'cover.decode.transfer');
      assert.deepEqual(params, {
        sourceId: 's1', imageUrl: 'https://img.test/decoded.jpg', transferId: 'tx-gw-1',
        baseUrl: 'https://source.test/book', bookId: 'book-1', expectedSourceVersion: 'v1',
      });
      assert.equal(options?.timeoutMs, readerCoreRequestTimeoutMs('cover.decode.transfer'));
      await store.publish('tx-gw-1', decodedBytes, () => true);
      return { protocolVersion: 1, requestId: 2, type: 'result',
        data: { decoded: true, transferId: 'tx-gw-1', bytes: decodedBytes.length, scriptApplied: true } };
    },
  } as never, store);
  const result = await decoded.resolveCover({
    sourceId: 's1', imageUrl: 'https://img.test/decoded.jpg', transferId: 'tx-gw-1',
    baseUrl: 'https://source.test/book', bookId: 'book-1', expectedSourceVersion: 'v1',
  });
  assert.deepEqual(decodedRequests, ['source.imageRequest', 'cover.decode.transfer']);
  assert.equal(result.kind, 'decoded');
  if (result.kind !== 'decoded') return;
  assert.deepEqual(Array.from(result.bytes), Array.from(decodedBytes));
  assert.equal(result.scriptApplied, true);
  assert.equal(result.fileUri.startsWith('file://'), true);
  await decoded.release('tx-gw-1');
  assert.equal(await store.load('tx-gw-1', () => true), undefined);
});

test('T11 gateway decode forwards optional identity fields and uses the shared request timeout', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reader-cover-gateway-fields-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const store = new CoverDecodeTransferStore();
  store.configure(root);
  const input = {
    sourceId: 's2', imageUrl: 'https://img.test/direct-decode.jpg', transferId: 'tx-fields',
    baseUrl: 'https://source.test/detail', bookId: 'book-2', expectedSourceVersion: 'v2',
  };
  const methods: string[] = [];
  const gateway = new CoverDecodeGateway({
    supportsCoreCapability: () => true,
    async request(method: string, params?: JsonObject, options?: { timeoutMs?: number; shouldCancel?: () => boolean }) {
      methods.push(method);
      assert.equal(method, 'cover.decode.transfer');
      assert.deepEqual(params, input);
      assert.equal(options?.timeoutMs, readerCoreRequestTimeoutMs('cover.decode.transfer'));
      assert.equal(options?.shouldCancel?.(), false);
      await store.publish(input.transferId, Uint8Array.of(9, 8), () => true);
      return { protocolVersion: 1, requestId: 3, type: 'result',
        data: { decoded: true, transferId: input.transferId, bytes: 2, scriptApplied: true } };
    },
  } as never, store);
  const result = await gateway.decode(input);
  assert.deepEqual(methods, ['cover.decode.transfer']);
  assert.deepEqual(Array.from(result.bytes), [9, 8]);
  await gateway.release(input.transferId);
  assert.equal(await store.load(input.transferId, () => true), undefined);
});

test('T11 gateway fails closed on receipt mismatch, cancellation and unsupported transfer without dirty cache', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reader-cover-gateway-fail-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const store = new CoverDecodeTransferStore();
  store.configure(root);

  const mismatch = new CoverDecodeGateway({
    supportsCoreCapability: () => true,
    async request(method: string) {
      if (method === 'cover.decode.transfer') {
        await store.publish('tx-mismatch', Uint8Array.of(1, 2, 3), () => true);
        return { protocolVersion: 1, requestId: 1, type: 'result',
          data: { decoded: true, transferId: 'tx-mismatch', bytes: 4, scriptApplied: true } };
      }
      throw new Error(`unexpected ${method}`);
    },
  } as never, store);
  await assert.rejects(mismatch.decode({ sourceId: 's1', imageUrl: 'https://img.test/c.jpg', transferId: 'tx-mismatch' }),
    /COVER_DECODE_RECEIPT/);
  assert.equal(await store.load('tx-mismatch', () => true), undefined);

  let requested = false;
  const cancelled = new CoverDecodeGateway({
    supportsCoreCapability: () => true,
    async request() { requested = true; throw new Error('must not dispatch'); },
  } as never, store);
  await assert.rejects(cancelled.resolveCover({ sourceId: 's1', imageUrl: 'https://img.test/c.jpg' }, () => false),
    /COVER_DECODE_CANCELLED/);
  assert.equal(requested, false);

  const unsupported = new CoverDecodeGateway({
    supportsCoreCapability: () => false,
    async request(method: string) {
      if (method === 'source.imageRequest') {
        return { protocolVersion: 1, requestId: 1, type: 'result',
          data: { request: { url: 'https://img.test/c.jpg' }, coverDecodeJs: 'result' } };
      }
      throw new Error('cover.decode.transfer must not be dispatched when unsupported');
    },
  } as never, store);
  await assert.rejects(unsupported.resolveCover({ sourceId: 's1', imageUrl: 'https://img.test/c.jpg' }),
    /COVER_DECODE_UNSUPPORTED/);
});


test('T11 cover decode failure or cancellation after coverInput releases pending slots for later transfers', async t => {
  const { bridge, router } = await setup(t);
  const store = MangaImageTransferHost.instance.coverStore;
  const uri = dataUriBytes(Uint8Array.of(1, 2));
  let sequence = 0;
  let cancelled = false;
  let mode: 'fail' | 'cancel' | 'success' = 'fail';
  const gateway = new CoverDecodeGateway({
    supportsCoreCapability: (capability: string) => capability === 'cover.decode.transfer.v1',
    async request(method: string, params?: JsonObject) {
      assert.equal(method, 'cover.decode.transfer');
      assert.ok(params !== undefined);
      const transferId = String(params['transferId']);
      const requestId = 700 + (++sequence);
      const operationId = 300 + sequence;
      const input = await router.route(hostEvent(requestId, operationId, {
        stage: 'coverInput', transferId, imageUrl: uri, request: { dataUri: uri }, maxBytes: 8388608,
      }));
      assert.equal(input['operationId'], operationId);
      if (mode === 'fail') throw new Error('CORE_COVER_DECODE_FAILED');
      if (mode === 'cancel') {
        cancelled = true;
        return { protocolVersion: 1, requestId, type: 'result',
          data: { decoded: true, transferId, bytes: 2, scriptApplied: true } };
      }
      const outputAsset = bridge.stage(operationId, Uint8Array.of(9, 8));
      const output = await router.route(hostEvent(requestId, operationId + 1000, {
        stage: 'coverOutput', transferId, assetId: outputAsset, operationId, bytes: 2,
      }));
      assert.deepEqual(output, { consumed: true, assetId: outputAsset, bytes: 2 });
      return { protocolVersion: 1, requestId, type: 'result',
        data: { decoded: true, transferId, bytes: 2, scriptApplied: true } };
    },
  } as never, store, (transferId: string): void => {
    MangaImageTransferHost.instance.releaseCoverPending(transferId);
  });

  for (let index = 0; index < 4; index += 1) {
    cancelled = false;
    mode = index % 2 === 0 ? 'fail' : 'cancel';
    const transferId = `tx-slot-${index}`;
    await assert.rejects(gateway.decode({ sourceId: 's1', imageUrl: uri, transferId }, (): boolean => !cancelled),
      mode === 'fail' ? /CORE_COVER_DECODE_FAILED/ : /COVER_DECODE_CANCELLED/);
    assert.equal(await store.load(transferId, () => true), undefined);
  }

  cancelled = false;
  mode = 'success';
  const result = await gateway.decode({ sourceId: 's1', imageUrl: uri, transferId: 'tx-slot-5' },
    (): boolean => !cancelled);
  assert.equal(result.kind, 'decoded');
  if (result.kind !== 'decoded') return;
  assert.deepEqual(Array.from(result.bytes), [9, 8]);
  await gateway.release('tx-slot-5');
  assert.equal(await store.load('tx-slot-5', () => true), undefined);
});

test('T11 ReaderRuntimeOwner close clears residual cover pending slots', async t => {
  const { root, router } = await setup(t);
  const uri = dataUriBytes(Uint8Array.of(1, 2));
  for (let index = 0; index < 4; index += 1) {
    const receipt = await router.route(hostEvent(620 + index, 400 + index, {
      stage: 'coverInput', transferId: `tx-close-${index}`, imageUrl: uri,
      request: { dataUri: uri }, maxBytes: 8388608,
    }));
    assert.equal(receipt['operationId'], 400 + index);
  }
  await assert.rejects(router.route(hostEvent(630, 410, {
    stage: 'coverInput', transferId: 'tx-close-full', imageUrl: uri,
    request: { dataUri: uri }, maxBytes: 8388608,
  })), /COVER_DECODE_CAPACITY/);
  const owner = ReaderRuntimeOwner.install({ filesDir: root } as never);
  try {
    await owner.close();
  } finally {
    if (ReaderRuntimeOwner.isCurrent(owner)) await owner.close();
  }
  const retry = await router.route(hostEvent(631, 411, {
    stage: 'coverInput', transferId: 'tx-close-after', imageUrl: uri,
    request: { dataUri: uri }, maxBytes: 8388608,
  }));
  assert.equal(retry['operationId'], 411);
  assert.equal(retry['bytes'], 2);
  router.cancel(cancelCoverEvent(631, 'tx-close-after'));
});
