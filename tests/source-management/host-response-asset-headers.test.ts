import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { READING_COMMON_SPECIFIERS, STRICT_OHOS_URL_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const capturedForCoreCalls: Array<{ params: Record<string, unknown>; requestId?: number; operationId?: number }> = [];
const capturedNormalCalls: Array<{ params: Record<string, unknown> }> = [];
const capturedBytesCalls: Array<{ params: Record<string, unknown> }> = [];

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.app.ability.common': 'export default {}',
    '@ohos.xml': 'export default {}',
    '@ohos.url': STRICT_OHOS_URL_STUB,
    'libreader_core_napi.so': 'export default {}',
    '../platform/network/HttpExecuteHost': `
      export class HttpExecuteHost {
        static instance = new HttpExecuteHost();
        async execute(params) {
          globalThis.__hostAssetTestState.normalCalls.push({ params });
          return { ok: true };
        }
        async executeForCore(params, requestId, operationId) {
          globalThis.__hostAssetTestState.forCoreCalls.push({ params, requestId, operationId });
          return { status: 200, assetId: 'asset-1' };
        }
        async executeBytes(params) {
          globalThis.__hostAssetTestState.bytesCalls.push({ params });
          return { status: 200, headers: {}, bytes: new Uint8Array([1, 2, 3]) };
        }
        cancel() {}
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
    '../platform/reading-resources/MangaImagePlatform': `
      export class MangaImageTransferHost { constructor() {} }
    `,
    '../platform/reading-resources/ReadingBodyImageHost': `
      export class ReadingBodyImageHost { static instance = {}; }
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
  resolve(specifier, context, next) {
    if (specifier === '@reader/core-harmony') {
      return next(new URL('../../entry/vendor/core-harmony/Index.ts', import.meta.url).href, context);
    }
    return undefined;
  },
});

(globalThis as Record<string, unknown>).__hostAssetTestState = {
  forCoreCalls: capturedForCoreCalls,
  normalCalls: capturedNormalCalls,
  bytesCalls: capturedBytesCalls,
};

const { ReaderHostRegistry } = await import('../../entry/src/main/ets/app/ReaderHostRegistry.ts');
hooks.deregister();

test('http.execute responseAsset branch injects updated source login headers', async () => {
  capturedForCoreCalls.length = 0;
  capturedNormalCalls.length = 0;
  const registry = new ReaderHostRegistry({ filesDir: join(tmpdir(), 'reader-host-test') } as never);
  registry.setResponseAssetBridge({} as never);
  registry.rememberSourceLoginState('src-login', { Cookie: 'session=secret123', 'X-Token': 'abc' }, undefined);

  const router = registry.createCapabilityRouter();
  await router.route({
    protocolVersion: 1,
    requestId: 91,
    operationId: 7,
    capability: 'http.execute',
    params: {
      sourceId: 'src-login',
      url: 'https://example.test/chapter/1.jpg',
      headers: { Referer: 'https://example.test/' },
      responseAsset: true,
    },
  } as never);

  assert.equal(capturedForCoreCalls.length, 1);
  assert.equal(capturedNormalCalls.length, 0);
  const passedHeaders = capturedForCoreCalls[0].params['headers'] as Record<string, string>;
  assert.equal(passedHeaders['Cookie'], 'session=secret123');
  assert.equal(passedHeaders['X-Token'], 'abc');
  assert.equal(passedHeaders['Referer'], 'https://example.test/');
});

test('N11: fetchReadingImageBytes and requests omitting headers still inject source login headers', async () => {
  capturedBytesCalls.length = 0;
  const registry = new ReaderHostRegistry({ filesDir: join(tmpdir(), 'reader-host-test') } as never);
  registry.rememberSourceLoginState('src-login', { Cookie: 'session=imgsecret', Authorization: 'Bearer tok' }, undefined);

  const bytes = await registry.fetchReadingImageBytes(
    { sourceId: 'src-login', url: 'https://example.test/manga/1.png' },
    () => true,
  );
  assert.deepEqual(Array.from(bytes), [1, 2, 3]);
  assert.equal(capturedBytesCalls.length, 1);
  const headers = capturedBytesCalls[0].params['headers'] as Record<string, string>;
  assert.equal(headers['Cookie'], 'session=imgsecret');
  assert.equal(headers['Authorization'], 'Bearer tok');
});
