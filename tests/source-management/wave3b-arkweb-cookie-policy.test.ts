import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ARKTS_UTIL_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

type StubCookieRecord = {
  name: string;
  value: string;
  domain: string;
  path: string;
  isSecure: boolean;
  isHttpOnly: boolean;
  isSessionCookie: boolean;
  expiresDate: string;
  samesitePolicy: number;
};

type StubConfigCookieCall = {
  url: string;
  value: string;
  incognito?: boolean;
  includeHttpOnly?: boolean;
};

const state = {
  cookies: [] as StubCookieRecord[],
  cookieHeaderSync: '',
  configCookieCalls: [] as StubConfigCookieCall[],
  clearAllCookiesCalls: 0,
  fetchAllCookiesCalls: 0,
  fetchCookieSyncCalls: 0,
  htmlResult: JSON.stringify('<html><body>ok</body></html>'),
  pageTitle: 'Normal Page',
  pageUrl: 'https://source.example/chapter',
  navigation: new EventEmitter(),
};
(globalThis as Record<string, unknown>).__wave3bArkWebCookieState = state;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@ohos.security.asset': `
      const enums = new Proxy({}, { get: () => new Proxy({}, { get: (_t, k) => String(k) }) });
      const records = new Map();
      const aliasOf = (map) => Buffer.from(map.get('ALIAS')).toString('utf8');
      export default new Proxy({
        async query(map) {
          const val = records.get(aliasOf(map));
          if (!val) return [];
          return [new Map([['SECRET', val]])];
        },
        async add(map) {
          records.set(aliasOf(map), new Uint8Array(map.get('SECRET')));
        },
        async update() {},
        async remove(map) {
          records.delete(aliasOf(map));
        },
      }, { get(t, p) { return p in t ? t[p] : enums[p]; } });
    `,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.systemDateTime': 'export default { TimeType: { ACTIVE: 1 }, getUptime() { return 1000; } };',
    '@ohos.web.netErrorList': 'export const WebNetErrorList = { ERR_ABORTED: -3, ERR_PROXY_CONNECTION_FAILED: -130, ERR_TUNNEL_CONNECTION_FAILED: -111, ERR_PROXY_AUTH_UNSUPPORTED: -115, ERR_PROXY_AUTH_REQUESTED: -127, ERR_MANDATORY_PROXY_CONFIGURATION_FAILED: -131, ERR_PROXY_CERTIFICATE_INVALID: -136, ERR_HTTPS_PROXY_TUNNEL_RESPONSE_REDIRECT: -140, ERR_UNABLE_TO_REUSE_CONNECTION_FOR_PROXY_AUTH: -170, ERR_UNEXPECTED_PROXY_AUTH: -323, ERR_PROXY_AUTH_REQUESTED_WITH_NO_CONNECTION: -364, ERR_PROXY_HTTP_1_1_REQUIRED: -365, ERR_CERT_COMMON_NAME_INVALID: -200, ERR_CERT_END: -219, ERR_SSL_PROTOCOL_ERROR: -107, ERR_SSL_VERSION_OR_CIPHER_MISMATCH: -113, ERR_BAD_SSL_CLIENT_AUTH_CERT: -117, ERR_SSL_CLIENT_AUTH_CERT_NEEDED: -110, ERR_FAILED: -2 };',
    '@ohos.web.webview': `
      const s = globalThis.__wave3bArkWebCookieState;
      export default {
        WebHttpCookieSameSitePolicy: { STRICT: 0, LAX: 1, NONE: 2 },
        WebCookieManager: {
          clearAllCookiesSync() {
            s.clearAllCookiesCalls += 1;
            s.cookies = [];
            s.cookieHeaderSync = '';
          },
          configCookieSync(url, value, incognito, includeHttpOnly) {
            s.configCookieCalls.push({ url, value, incognito, includeHttpOnly });
          },
          fetchCookieSync() {
            s.fetchCookieSyncCalls += 1;
            return s.cookieHeaderSync;
          },
          fetchAllCookies() {
            s.fetchAllCookiesCalls += 1;
            return Promise.resolve(s.cookies);
          },
        },
        ProxyConfig: class { insertDirectRule() {} },
        ProxyController: {
          applyProxyOverride(_c, cb) { cb?.(); },
          removeProxyOverride(cb) { cb?.(); },
        },
        WebviewController: class {
          loadUrl(url, headers) {
            s.pageUrl = url;
            s.navigation.emit('loadUrl', url, headers);
          }
          loadData(body) { s.navigation.emit('loadData', body); }
          runJavaScript() { return Promise.resolve(s.htmlResult); }
          getUrl() { return s.pageUrl; }
          getTitle() { return s.pageTitle; }
          stop() {}
          accessBackward() { return false; }
          accessForward() { return false; }
          static setHostIP() {}
          static clearHostIP() {}
        },
      };
    `,
    './NetworkRoutePolicy': `
      export class NetworkEnvironmentError extends Error {
        constructor(kind, message) { super(message); this.kind = kind; }
        static fromPlatform(_kind, message) { return new NetworkEnvironmentError('dns', message); }
      }
      export async function prepareNetworkTarget(rawUrl) {
        const host = new URL(rawUrl).hostname;
        return { route: 'direct', host, port: 443, addresses: ['93.184.216.34'] };
      }
    `,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
  },
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});

const { ArkWebExecutor } = await import('../../entry/src/main/ets/platform/network/ArkWebExecutor.ts');
const { CookieSessionStore } = await import('../../entry/src/main/ets/platform/network/CookieSessionStore.ts');
hooks.deregister();

type ExecutorInstance = InstanceType<typeof ArkWebExecutor>;
type Surface = Parameters<ExecutorInstance['attachController']>[0];

function resetState(): void {
  state.cookies = [];
  state.cookieHeaderSync = '';
  state.configCookieCalls = [];
  state.clearAllCookiesCalls = 0;
  state.fetchAllCookiesCalls = 0;
  state.fetchCookieSyncCalls = 0;
  state.htmlResult = JSON.stringify('<html><body>ok</body></html>');
  state.pageTitle = 'Normal Page';
  state.pageUrl = 'https://source.example/chapter';
}

async function seedFormalLoginCookie(profileId: string, url: string): Promise<void> {
  const futureExpiry = new Date(Date.now() + 3600_000).toISOString();
  await CookieSessionStore.instance.reconcileArkWebCookies(
    profileId,
    [],
    [{
      name: 'sid',
      value: 'formal-login',
      domain: 'source.example',
      path: '/',
      expiresAt: futureExpiry,
      secure: true,
      httpOnly: true,
      hostOnly: true,
    }],
    undefined,
    ['source.example'],
  );
  assert.equal(await CookieSessionStore.instance.cookieHeader(profileId, url), 'sid=formal-login');
}

function makeBrowserCookie(value: string): StubCookieRecord {
  return {
    name: 'sid',
    value,
    domain: 'source.example',
    path: '/',
    isSecure: true,
    isHttpOnly: true,
    isSessionCookie: false,
    expiresDate: new Date(Date.now() + 3600_000).toISOString(),
    samesitePolicy: 1,
  };
}

async function withAttachedExecutor(
  fn: (executor: ExecutorInstance, getSurface: () => Surface) => Promise<void>,
): Promise<void> {
  const executor = new ArkWebExecutor();
  let currentSurface: Surface | undefined;
  const listener = (surface?: Surface): void => {
    if (surface !== undefined) {
      currentSurface = surface;
      executor.attachController(surface);
    } else if (currentSurface !== undefined) {
      executor.detachController(currentSurface);
      currentSurface = undefined;
    }
  };
  executor.attachSurfaceHost(listener);
  try {
    await fn(executor, () => {
      assert.ok(currentSurface !== undefined, 'Expected attached ArkWeb surface');
      return currentSurface;
    });
  } finally {
    executor.detachSurfaceHost(listener);
  }
}

test('N-05 Case 1 (RED): background WebView with profileId must not overwrite formal login cookies in CookieSessionStore', async (t) => {
  resetState();
  const profileId = 'wave3b-n05-case1';
  const targetUrl = 'https://source.example/chapter-1';
  t.after(async () => {
    await CookieSessionStore.instance.clearSession(profileId);
  });
  await seedFormalLoginCookie(profileId, targetUrl);

  await withAttachedExecutor(async (executor, getSurface) => {
    const loaded = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const evaluation = executor.execute({
      document: { kind: 'url', url: targetUrl },
      javaScript: 'document.documentElement.outerHTML',
      timeoutMillis: 5000,
      profileId,
    }, 9501);
    void evaluation.catch(() => undefined);

    await loaded;
    state.cookies = [makeBrowserCookie('background-mutated')];
    state.cookieHeaderSync = 'sid=background-mutated';
    state.htmlResult = JSON.stringify('<html><body><h1>Chapter 1</h1></body></html>');
    state.pageTitle = 'Chapter 1';
    assert.equal(executor.onPageEnd(targetUrl, getSurface()), true);

    const result = await evaluation;
    assert.equal(result['finalUrl'], targetUrl);
    assert.ok(
      state.configCookieCalls.some((call) => call.value.includes('sid=formal-login')),
      'Expected formal login cookie to be seeded into background WebView for reading',
    );
    assert.equal(
      await CookieSessionStore.instance.cookieHeader(profileId, targetUrl),
      'sid=formal-login',
    );
  });
});

test('N-05 Case 2 (RED): background WebView hitting CHALLENGE_REQUIRED must throw CHALLENGE_REQUIRED and preserve formal login cookies', async (t) => {
  resetState();
  const profileId = 'wave3b-n05-case2';
  const targetUrl = 'https://source.example/chapter-2';
  t.after(async () => {
    await CookieSessionStore.instance.clearSession(profileId);
  });
  await seedFormalLoginCookie(profileId, targetUrl);

  await withAttachedExecutor(async (executor, getSurface) => {
    const loaded = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const evaluation = executor.execute({
      document: { kind: 'url', url: targetUrl },
      javaScript: 'document.documentElement.outerHTML',
      timeoutMillis: 5000,
      profileId,
    }, 9502);
    void evaluation.catch(() => undefined);

    await loaded;
    state.cookies = [makeBrowserCookie('background-mutated')];
    state.cookieHeaderSync = 'sid=background-mutated';
    state.htmlResult = JSON.stringify('<html><body><div class="cf-turnstile"></div></body></html>');
    state.pageTitle = 'Verify you are human';
    assert.equal(executor.onPageEnd(targetUrl, getSurface()), true);

    await assert.rejects(
      evaluation,
      (error: { code?: string }) => error?.code === 'CHALLENGE_REQUIRED',
    );
    assert.equal(
      await CookieSessionStore.instance.cookieHeader(profileId, targetUrl),
      'sid=formal-login',
    );
  });
});

test('N-05 Case 3 (RED): background WebView receiving HTTP 403 via onHttpErrorReceive must fail with HTTP 403 and preserve formal login cookies', async (t) => {
  resetState();
  const profileId = 'wave3b-n05-case3';
  const targetUrl = 'https://source.example/chapter-3';
  t.after(async () => {
    await CookieSessionStore.instance.clearSession(profileId);
  });
  await seedFormalLoginCookie(profileId, targetUrl);

  await withAttachedExecutor(async (executor, getSurface) => {
    const loaded = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const evaluation = executor.execute({
      document: { kind: 'url', url: targetUrl },
      javaScript: 'document.documentElement.outerHTML',
      timeoutMillis: 5000,
      profileId,
    }, 9503);
    void evaluation.catch(() => undefined);

    await loaded;
    const surface = getSurface();
    state.cookies = [makeBrowserCookie('background-mutated')];
    state.cookieHeaderSync = 'sid=background-mutated';
    state.htmlResult = JSON.stringify('<html><body>Forbidden</body></html>');
    state.pageTitle = '403 Forbidden';
    // Mirrors ArkWebExecutionHost.ets `.onHttpErrorReceive(...)` forwarding into onNativeHttpError.
    executor.onNativeHttpError(targetUrl, true, 403, surface);
    assert.equal(executor.onPageEnd(targetUrl, surface), true);

    await assert.rejects(
      evaluation,
      (error: { code?: string; message?: string; details?: { status?: number } }) =>
        error?.code === 'NETWORK_ERROR' &&
        error?.details?.status === 403 &&
        /403/.test(error?.message ?? ''),
    );
    assert.equal(
      await CookieSessionStore.instance.cookieHeader(profileId, targetUrl),
      'sid=formal-login',
    );
  });
});

test('N-05 Case 4 (RED): background WebView with profileId where fetchCookieSync returns empty must not delete formal login cookies', async (t) => {
  resetState();
  const profileId = 'wave3b-n05-case4';
  const targetUrl = 'https://source.example/chapter-4';
  t.after(async () => {
    await CookieSessionStore.instance.clearSession(profileId);
  });
  await seedFormalLoginCookie(profileId, targetUrl);

  await withAttachedExecutor(async (executor, getSurface) => {
    const loaded = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const evaluation = executor.execute({
      document: { kind: 'url', url: targetUrl },
      javaScript: 'document.documentElement.outerHTML',
      timeoutMillis: 5000,
      profileId,
    }, 9504);
    void evaluation.catch(() => undefined);

    await loaded;
    state.cookies = [];
    state.cookieHeaderSync = '';
    state.htmlResult = JSON.stringify('<html><body>ok</body></html>');
    state.pageTitle = 'Chapter 4';
    assert.equal(executor.onPageEnd(targetUrl, getSurface()), true);

    await evaluation;
    assert.equal(
      await CookieSessionStore.instance.cookieHeader(profileId, targetUrl),
      'sid=formal-login',
    );
  });
});

test('N-05 Case 5 (GREEN control): background WebView without profileId performs zero cookie injection and leaves seeded source cookies intact', async (t) => {
  resetState();
  const seededProfileId = 'wave3b-n05-case5-seeded';
  const targetUrl = 'https://source.example/public';
  t.after(async () => {
    await CookieSessionStore.instance.clearSession(seededProfileId);
  });
  await seedFormalLoginCookie(seededProfileId, targetUrl);

  await withAttachedExecutor(async (executor, getSurface) => {
    const loaded = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const evaluation = executor.execute({
      document: { kind: 'url', url: targetUrl },
      javaScript: 'document.documentElement.outerHTML',
      timeoutMillis: 5000,
    }, 9505);
    void evaluation.catch(() => undefined);

    await loaded;
    state.cookies = [makeBrowserCookie('background-mutated')];
    state.cookieHeaderSync = 'sid=background-mutated';
    state.htmlResult = JSON.stringify('<html><body>public</body></html>');
    state.pageTitle = 'Public Page';
    assert.equal(executor.onPageEnd(targetUrl, getSurface()), true);

    const result = await evaluation;
    assert.equal(result['finalUrl'], targetUrl);
    assert.equal(state.configCookieCalls.length, 0);
    assert.equal(
      await CookieSessionStore.instance.cookieHeader(seededProfileId, targetUrl),
      'sid=formal-login',
    );
  });
});
