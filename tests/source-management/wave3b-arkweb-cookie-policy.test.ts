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
  beforeAssetWrite: undefined as undefined | ((alias: string) => Promise<void>),
  cookieHeaderSync: '',
  configCookieCalls: [] as StubConfigCookieCall[],
  clearAllCookiesCalls: 0,
  fetchAllCookiesCalls: 0,
  fetchCookieSyncCalls: 0,
  htmlResult: JSON.stringify('<html><body>ok</body></html>'),
  pageTitle: 'Normal Page',
  pageUrl: 'https://source.example/chapter',
  navigation: new EventEmitter(),
  fetchAllCookiesImpl: undefined as undefined | (() => Promise<StubCookieRecord[]>),
  runJavaScriptImpl: undefined as undefined | ((script: string) => Promise<string>),
  getUrlImpl: undefined as undefined | (() => string),
  httpRequests: [] as Array<{ url: string; method: string; headers: Record<string, string> }>,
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
          await globalThis.__wave3bArkWebCookieState.beforeAssetWrite?.(aliasOf(map));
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
            if (typeof s.fetchAllCookiesImpl === 'function') {
              return s.fetchAllCookiesImpl();
            }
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
          runJavaScript(script) {
            if (typeof s.runJavaScriptImpl === 'function') {
              return s.runJavaScriptImpl(script);
            }
            return Promise.resolve(s.htmlResult);
          }
          getUrl() {
            if (typeof s.getUrlImpl === 'function') {
              return s.getUrlImpl();
            }
            return s.pageUrl;
          }
          getTitle() { return s.pageTitle; }
          stop() {}
          accessBackward() { return false; }
          accessForward() { return false; }
          static setHostIP() {}
          static clearHostIP() {}
        },
      };
    `,
    '@kit.RemoteCommunicationKit': `
      const s = globalThis.__wave3bArkWebCookieState;
      class MockRequest {
        constructor(url, method, headers, content) {
          this.url = url;
          this.method = method;
          this.headers = headers || {};
          this.content = content;
          this.configuration = {};
        }
      }
      export const rcp = {
        Request: MockRequest,
        createSession() {
          return {
            async fetch(req) {
              s.httpRequests.push({
                url: req.url,
                method: req.method,
                headers: { ...(req.headers || {}) },
              });
              const body = new TextEncoder().encode('<html>next-hop-ok</html>').buffer;
              return { statusCode: 200, headers: { 'content-type': 'text/html' }, body };
            },
            cancel() {},
            close() {},
          };
        },
      };
    `,
    './NetworkRoutePolicy': `
      export class NetworkEnvironmentError extends Error {
        constructor(kind, message) { super(message); this.kind = kind; }
        static fromPlatform(_kind, message) { return new NetworkEnvironmentError('dns', message); }
      }
      export function registerNetworkMetadataInvalidatedListener() { return () => {}; }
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
const { HttpExecuteHost } = await import('../../entry/src/main/ets/platform/network/HttpExecuteHost.ts');
hooks.deregister();

type ExecutorInstance = InstanceType<typeof ArkWebExecutor>;
type Surface = Parameters<ExecutorInstance['attachController']>[0];

function resetState(): void {
  state.cookies = [];
  state.beforeAssetWrite = undefined;
  state.cookieHeaderSync = '';
  state.configCookieCalls = [];
  state.clearAllCookiesCalls = 0;
  state.fetchAllCookiesCalls = 0;
  state.fetchCookieSyncCalls = 0;
  state.htmlResult = JSON.stringify('<html><body>ok</body></html>');
  state.pageTitle = 'Normal Page';
  state.pageUrl = 'https://source.example/chapter';
  state.fetchAllCookiesImpl = undefined;
  state.runJavaScriptImpl = undefined;
  state.getUrlImpl = undefined;
  state.httpRequests = [];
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

async function seedCookieForDomain(profileId: string, name: string, value: string, domain: string): Promise<void> {
  const futureExpiry = new Date(Date.now() + 3600_000).toISOString();
  await CookieSessionStore.instance.reconcileArkWebCookies(
    profileId,
    [],
    [{
      name,
      value,
      domain,
      path: '/',
      expiresAt: futureExpiry,
      secure: true,
      httpOnly: true,
      hostOnly: true,
    }],
    undefined,
    [domain],
  );
  assert.equal(await CookieSessionStore.instance.cookieHeader(profileId, `https://${domain}/`), `${name}=${value}`);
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

function makeNamedCookie(name: string, value: string, domain: string = 'source.example'): StubCookieRecord {
  return {
    name,
    value,
    domain,
    path: '/',
    isSecure: true,
    isHttpOnly: true,
    isSessionCookie: false,
    expiresDate: new Date(Date.now() + 3600_000).toISOString(),
    samesitePolicy: 1,
  };
}

test('N-05 Case 6: background resource capture with profileId seeds formal cookies for reading and never mutates CookieSessionStore', async (t) => {
  resetState();
  const profileId = 'wave3b-n05-case6-resource';
  const targetUrl = 'https://source.example/player';
  const matchedResourceUrl = 'https://source.example/stream/chapter.m3u8';
  t.after(async () => {
    await CookieSessionStore.instance.clearSession(profileId);
  });
  await seedFormalLoginCookie(profileId, targetUrl);

  await withAttachedExecutor(async (executor, getSurface) => {
    state.runJavaScriptImpl = async (script: string) => {
      if (script.includes(matchedResourceUrl)) return 'true';
      return 'false';
    };
    const loaded = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const evaluation = executor.execute({
      document: { kind: 'url', url: targetUrl },
      javaScript: 'window.__initPlayer = true',
      resourceUrlMatcherJavaScript: '(url) => url.endsWith(".m3u8")',
      timeoutMillis: 5000,
      profileId,
    }, 9506);
    void evaluation.catch(() => undefined);

    await loaded;
    state.cookies = [makeBrowserCookie('resource-mutated')];
    executor.onResourceLoad(matchedResourceUrl, getSurface());

    const result = await evaluation;
    assert.equal(result['resourceUrl'], matchedResourceUrl);
    assert.ok(state.configCookieCalls.some((call) => call.value.includes('sid=formal-login')));
    assert.equal(await CookieSessionStore.instance.cookieHeader(profileId, targetUrl), 'sid=formal-login');
  });
});

test('N-05 Case 7: explicit interactive login persists cookies across cold restart and next-hop HTTP request while background execute stays read-only', async (t) => {
  resetState();
  const profileId = 'wave3b-n05-case7-interactive-success';
  const loginUrl = 'https://source.example/login';
  const nextHopUrl = 'https://source.example/api/chapters';
  t.after(async () => {
    await CookieSessionStore.instance.clearSession(profileId);
  });
  await seedFormalLoginCookie(profileId, loginUrl);

  await withAttachedExecutor(async (executor, getSurface) => {
    // 1. Background execute fails to pollute the seeded formal cookie.
    const bgLoaded = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const bgEval = executor.execute({
      document: { kind: 'url', url: loginUrl },
      javaScript: 'document.documentElement.outerHTML',
      timeoutMillis: 5000,
      profileId,
    }, 9507);
    await bgLoaded;
    state.cookies = [makeBrowserCookie('bg-should-not-stick')];
    assert.equal(executor.onPageEnd(loginUrl, getSurface()), true);
    await bgEval;
    assert.equal(await CookieSessionStore.instance.cookieHeader(profileId, loginUrl), 'sid=formal-login');

    // 2. User-initiated interactive login commits new cookies.
    const intLoaded = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const loginPromise = executor.openInteractive(loginUrl, profileId, 'Login', () => true, undefined, 9508);
    await intLoaded;
    const surface = getSurface();
    assert.equal(executor.observeDiagnosticPageBegin(loginUrl, surface), true);
    assert.equal(executor.onPageEnd(loginUrl, surface), true);
    state.cookies = [
      makeBrowserCookie('interactive-logged-in'),
      makeNamedCookie('csrf', 'token-123'),
    ];
    executor.finishInteractive(surface);
    const interactiveResult = await loginPromise;
    assert.equal(interactiveResult['finalUrl'], loginUrl);
  });

  assert.equal(
    await CookieSessionStore.instance.cookieHeader(profileId, nextHopUrl),
    'sid=interactive-logged-in; csrf=token-123',
  );

  // 3. Cold restart: fresh CookieSessionStore restores the persisted interactive cookies.
  const restartedStore = new CookieSessionStore();
  assert.equal(
    await restartedStore.cookieHeader(profileId, nextHopUrl),
    'sid=interactive-logged-in; csrf=token-123',
  );

  // 4. Next-hop HTTP request via HttpExecuteHost observes the persisted cookies on the wire.
  await HttpExecuteHost.instance.execute({
    url: nextHopUrl,
    method: 'GET',
    usePlatformCookieJar: true,
    session: { id: profileId },
  }, 9509);
  assert.equal(state.httpRequests.length, 1);
  assert.equal(state.httpRequests[0].headers['Cookie'], 'sid=interactive-logged-in; csrf=token-123');
});

test('N-05 Case 8: interactive cancel and interactive failure preserve formal login cookies untouched', async (t) => {
  resetState();
  const profileId = 'wave3b-n05-case8-cancel-fail';
  const loginUrl = 'https://source.example/login';
  t.after(async () => {
    await CookieSessionStore.instance.clearSession(profileId);
  });
  await seedFormalLoginCookie(profileId, loginUrl);

  await withAttachedExecutor(async (executor, getSurface) => {
    // Interactive cancel preserves existing cookies despite browser jar mutation.
    const loadCancel = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const cancelPromise = executor.openInteractive(loginUrl, profileId, 'Login', () => true, undefined, 9510);
    const cancelAssert = assert.rejects(cancelPromise, { code: 'CANCELLED' });
    await loadCancel;
    const cancelSurface = getSurface();
    assert.equal(executor.observeDiagnosticPageBegin(loginUrl, cancelSurface), true);
    assert.equal(executor.onPageEnd(loginUrl, cancelSurface), true);
    state.cookies = [makeBrowserCookie('cancelled-partial-cookie')];
    executor.cancelInteractive(cancelSurface);
    await cancelAssert;
    assert.equal(await CookieSessionStore.instance.cookieHeader(profileId, loginUrl), 'sid=formal-login');

    // Interactive native TLS error keeps error state, ignores finishInteractive, and preserves formal cookies on cancel.
    const loadFail = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const failPromise = executor.openInteractive(loginUrl, profileId, 'Login', () => true, undefined, 9511);
    const failAssert = assert.rejects(failPromise, { code: 'CANCELLED' });
    await loadFail;
    const failSurface = getSurface();
    assert.equal(executor.observeDiagnosticPageBegin(loginUrl, failSurface), true);
    state.cookies = [makeBrowserCookie('failed-partial-cookie')];
    executor.onNativeError(loginUrl, true, -200, 'net::ERR_CERT_COMMON_NAME_INVALID', failSurface);
    executor.finishInteractive(failSurface);
    executor.cancelInteractive(failSurface);
    await failAssert;
    assert.equal(await CookieSessionStore.instance.cookieHeader(profileId, loginUrl), 'sid=formal-login');
  });
});

test('N-05 Case 9: clearLogin rotates generation and re-opens clean login, while revoke clears session and blocks active login without reopening', async (t) => {
  resetState();
  const clearProfileId = 'wave3b-n05-case9-clear-login';
  const revokeProfileId = 'wave3b-n05-case9-revoke';
  const loginUrl = 'https://source.example/login';
  t.after(async () => {
    await CookieSessionStore.instance.clearSession(clearProfileId);
    await CookieSessionStore.instance.clearSession(revokeProfileId);
  });
  await seedFormalLoginCookie(clearProfileId, loginUrl);
  await seedFormalLoginCookie(revokeProfileId, loginUrl);

  await withAttachedExecutor(async (executor, getSurface) => {
    // Part A: clearLogin (requestInteractiveSessionClear) clears cookies, bumps generation, and re-opens login.
    const initialGen = CookieSessionStore.instance.sessionGeneration(clearProfileId);
    const firstLoad = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const clearLoginPromise = executor.openInteractive(
      loginUrl,
      clearProfileId,
      'Login',
      () => true,
      async () => {
        await CookieSessionStore.instance.clearSession(clearProfileId);
        return { cookiesCleared: true, report: 'cleared' };
      },
      9512,
    );
    await firstLoad;
    const firstSurface = getSurface();
    assert.equal(executor.observeDiagnosticPageBegin(loginUrl, firstSurface), true);
    assert.equal(executor.onPageEnd(loginUrl, firstSurface), true);
    state.cookies = [makeBrowserCookie('stale-pre-clear-cookie')];

    const secondLoad = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    assert.equal(executor.requestInteractiveSessionClear(firstSurface), true);
    await secondLoad;
    const secondSurface = getSurface();
    assert.notEqual(secondSurface.id, firstSurface.id);
    assert.equal(CookieSessionStore.instance.sessionGeneration(clearProfileId), initialGen + 1);
    assert.equal(await CookieSessionStore.instance.cookieHeader(clearProfileId, loginUrl), '');

    assert.equal(executor.observeDiagnosticPageBegin(loginUrl, secondSurface), true);
    assert.equal(executor.onPageEnd(loginUrl, secondSurface), true);
    state.cookies = [makeBrowserCookie('fresh-after-clear')];
    executor.finishInteractive(secondSurface);
    await clearLoginPromise;
    assert.equal(await CookieSessionStore.instance.cookieHeader(clearProfileId, loginUrl), 'sid=fresh-after-clear');

    // Part B: revoke (external clearSession) rotates generation, rejects active login, and persists cleared state.
    const revokeGen = CookieSessionStore.instance.sessionGeneration(revokeProfileId);
    const revokeLoad = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    let reopened = false;
    const onUnexpectedLoad = (): void => { reopened = true; };
    const revokePromise = executor.openInteractive(revokeUrl(loginUrl), revokeProfileId, 'Login', () => true, undefined, 9513);
    const revokeAssert = assert.rejects(revokePromise, { code: 'CANCELLED' });
    await revokeLoad;
    const revokeSurface = getSurface();
    assert.equal(executor.observeDiagnosticPageBegin(revokeUrl(loginUrl), revokeSurface), true);
    assert.equal(executor.onPageEnd(revokeUrl(loginUrl), revokeSurface), true);

    state.navigation.on('loadUrl', onUnexpectedLoad);
    try {
      await CookieSessionStore.instance.clearSession(revokeProfileId);
      assert.equal(CookieSessionStore.instance.sessionGeneration(revokeProfileId), revokeGen + 1);
      state.cookies = [makeBrowserCookie('should-not-resurrect-after-revoke')];
      executor.finishInteractive(revokeSurface);
      await revokeAssert;
    } finally {
      state.navigation.off('loadUrl', onUnexpectedLoad);
    }
    assert.equal(reopened, false);
    assert.equal(await CookieSessionStore.instance.cookieHeader(revokeProfileId, revokeUrl(loginUrl)), '');
    const coldAfterRevoke = new CookieSessionStore();
    assert.equal(await coldAfterRevoke.cookieHeader(revokeProfileId, revokeUrl(loginUrl)), '');
    await HttpExecuteHost.instance.execute({
      url: revokeUrl(loginUrl),
      method: 'GET',
      usePlatformCookieJar: true,
      session: { id: revokeProfileId },
    }, 9514);
    assert.equal(state.httpRequests[0].headers['Cookie'], undefined);
  });
});

function revokeUrl(base: string): string {
  return `${base}?revoked=1`;
}

test('N-05 Case 10: late fetchAllCookies and late callbacks after cancel, timeout, or revoke never mutate CookieSessionStore', async (t) => {
  resetState();
  const cancelProfile = 'wave3b-n05-case10-late-cancel';
  const timeoutProfile = 'wave3b-n05-case10-late-timeout';
  const revokeProfile = 'wave3b-n05-case10-late-revoke';
  const loginUrl = 'https://source.example/login';
  t.after(async () => {
    await CookieSessionStore.instance.clearSession(cancelProfile);
    await CookieSessionStore.instance.clearSession(timeoutProfile);
    await CookieSessionStore.instance.clearSession(revokeProfile);
  });
  await seedFormalLoginCookie(cancelProfile, loginUrl);
  await seedFormalLoginCookie(timeoutProfile, loginUrl);
  await seedFormalLoginCookie(revokeProfile, loginUrl);

  await withAttachedExecutor(async (executor, getSurface) => {
    // 10A: Late fetchAllCookies after cancelInteractive.
    const cancelFetchStarted = Promise.withResolvers<void>();
    const cancelFetchGate = Promise.withResolvers<StubCookieRecord[]>();
    state.fetchAllCookiesImpl = () => {
      cancelFetchStarted.resolve();
      return cancelFetchGate.promise;
    };
    const loadCancel = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const cancelPromise = executor.openInteractive(loginUrl, cancelProfile, 'Login', () => true, undefined, 9515);
    const cancelAssert = assert.rejects(cancelPromise, { code: 'CANCELLED' });
    await loadCancel;
    const sCancel = getSurface();
    assert.equal(executor.observeDiagnosticPageBegin(loginUrl, sCancel), true);
    assert.equal(executor.onPageEnd(loginUrl, sCancel), true);
    executor.finishInteractive(sCancel);
    await cancelFetchStarted.promise;
    executor.cancelInteractive(sCancel);
    await cancelAssert;
    assert.equal(executor.onPageEnd(loginUrl, sCancel), false);
    state.cookies = [makeBrowserCookie('late-callback-after-cancel')];
    executor.finishInteractive(sCancel);
    cancelFetchGate.resolve([makeBrowserCookie('late-after-cancel')]);
    await Promise.resolve();
    assert.equal(await CookieSessionStore.instance.cookieHeader(cancelProfile, loginUrl), 'sid=formal-login');

    // 10B: Late fetchAllCookies after interactive timeout (deadline elapsed while fetchAllCookies was in-flight).
    resetState();
    const timeoutFetchStarted = Promise.withResolvers<void>();
    const timeoutFetchGate = Promise.withResolvers<StubCookieRecord[]>();
    state.fetchAllCookiesImpl = () => {
      timeoutFetchStarted.resolve();
      return timeoutFetchGate.promise;
    };
    const realDateNow = Date.now;
    try {
      const loadTimeout = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
      const timeoutPromise = executor.openInteractive(loginUrl, timeoutProfile, 'Login', () => true, undefined, 9516);
      const timeoutAssert = assert.rejects(timeoutPromise, { code: 'TIMEOUT' });
      await loadTimeout;
      const sTimeout = getSurface();
      assert.equal(executor.observeDiagnosticPageBegin(loginUrl, sTimeout), true);
      assert.equal(executor.onPageEnd(loginUrl, sTimeout), true);
      executor.finishInteractive(sTimeout);
      await timeoutFetchStarted.promise;
      const expiredNow = realDateNow() + 11 * 60 * 1000;
      Date.now = () => expiredNow;
      timeoutFetchGate.resolve([makeBrowserCookie('late-after-timeout')]);
      await timeoutAssert;
      assert.equal(await CookieSessionStore.instance.cookieHeader(timeoutProfile, loginUrl), 'sid=formal-login');
    } finally {
      Date.now = realDateNow;
    }

    // 10C: Late fetchAllCookies after session revoke (clearSession rotates generation).
    resetState();
    const revokeFetchStarted = Promise.withResolvers<void>();
    const revokeFetchGate = Promise.withResolvers<StubCookieRecord[]>();
    state.fetchAllCookiesImpl = () => {
      revokeFetchStarted.resolve();
      return revokeFetchGate.promise;
    };
    const loadRevoke = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const revokePromise = executor.openInteractive(loginUrl, revokeProfile, 'Login', () => true, undefined, 9517);
    const revokeAssert = assert.rejects(revokePromise, { code: 'CANCELLED' });
    await loadRevoke;
    const sRevoke = getSurface();
    assert.equal(executor.observeDiagnosticPageBegin(loginUrl, sRevoke), true);
    assert.equal(executor.onPageEnd(loginUrl, sRevoke), true);
    executor.finishInteractive(sRevoke);
    await revokeFetchStarted.promise;
    await CookieSessionStore.instance.clearSession(revokeProfile);
    revokeFetchGate.resolve([makeBrowserCookie('late-after-revoke')]);
    await revokeAssert;
    assert.equal(executor.onPageEnd(loginUrl, sRevoke), false);
    executor.finishInteractive(sRevoke);
    assert.equal(await CookieSessionStore.instance.cookieHeader(revokeProfile, loginUrl), '');
  });
});

test('N-05 Case 11: cross-source and cross-domain isolation holds across interactive login and background WebView', async (t) => {
  resetState();
  const sourceA = 'wave3b-n05-case11-source-a';
  const sourceB = 'wave3b-n05-case11-source-b';
  const loginUrl = 'https://source.example/login';
  const unrelatedUrl = 'https://other.example/books';
  const trackerUrl = 'https://tracker.example/pixel';
  t.after(async () => {
    await CookieSessionStore.instance.clearSession(sourceA);
    await CookieSessionStore.instance.clearSession(sourceB);
  });

  await seedFormalLoginCookie(sourceA, loginUrl);
  await seedFormalLoginCookie(sourceB, loginUrl);
  const futureExpiry = new Date(Date.now() + 3600_000).toISOString();
  await CookieSessionStore.instance.reconcileArkWebCookies(
    sourceA,
    [],
    [{
      name: 'other_sid',
      value: 'keep-other-domain',
      domain: 'other.example',
      path: '/',
      expiresAt: futureExpiry,
      secure: true,
      httpOnly: true,
      hostOnly: true,
    }],
    undefined,
    ['other.example'],
  );

  await withAttachedExecutor(async (executor, getSurface) => {
    // 1. Background execute on sourceA injects only source.example cookies (never other.example or sourceB).
    const bgLoaded = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const bgEval = executor.execute({
      document: { kind: 'url', url: 'https://source.example/chapter' },
      javaScript: 'document.documentElement.outerHTML',
      timeoutMillis: 5000,
      profileId: sourceA,
    }, 9518);
    await bgLoaded;
    state.cookies = [
      makeBrowserCookie('bg-a-pollute'),
      makeNamedCookie('other_sid', 'bg-other-pollute', 'other.example'),
    ];
    assert.equal(executor.onPageEnd('https://source.example/chapter', getSurface()), true);
    await bgEval;
    assert.equal(state.configCookieCalls.some((c) => c.value.includes('sid=formal-login')), true);
    assert.equal(state.configCookieCalls.some((c) => c.value.includes('other_sid')), false);
    assert.equal(await CookieSessionStore.instance.cookieHeader(sourceA, loginUrl), 'sid=formal-login');
    assert.equal(await CookieSessionStore.instance.cookieHeader(sourceA, unrelatedUrl), 'other_sid=keep-other-domain');
    assert.equal(await CookieSessionStore.instance.cookieHeader(sourceB, loginUrl), 'sid=formal-login');

    // 2. Interactive login on sourceA updates source.example, ignores unpinned tracker.example,
    //    preserves unrelated other.example in sourceA, and never touches sourceB.
    const intLoaded = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const intPromise = executor.openInteractive(loginUrl, sourceA, 'Login', () => true, undefined, 9519);
    await intLoaded;
    const s = getSurface();
    assert.equal(executor.observeDiagnosticPageBegin(loginUrl, s), true);
    assert.equal(executor.onPageEnd(loginUrl, s), true);
    state.cookies = [
      makeBrowserCookie('source-a-updated'),
      makeNamedCookie('track', 'drop-me', 'tracker.example'),
    ];
    executor.finishInteractive(s);
    await intPromise;
  });

  assert.equal(await CookieSessionStore.instance.cookieHeader(sourceA, loginUrl), 'sid=source-a-updated');
  assert.equal(await CookieSessionStore.instance.cookieHeader(sourceA, unrelatedUrl), 'other_sid=keep-other-domain');
  assert.equal(await CookieSessionStore.instance.cookieHeader(sourceA, trackerUrl), '');
  assert.equal(await CookieSessionStore.instance.cookieHeader(sourceB, loginUrl), 'sid=formal-login');
});

const commitUrl = 'https://source.example/login';

function pauseAssetWrite(matches: (alias: string) => boolean) {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  state.beforeAssetWrite = async (alias) => {
    if (!matches(alias)) return;
    state.beforeAssetWrite = undefined;
    entered.resolve();
    await release.promise;
  };
  return { entered: entered.promise, release };
}

async function startLoginCommit(executor: ExecutorInstance, getSurface: () => Surface, profile: string,
  value: string, current: () => boolean = () => true) {
  const load = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
  const result = executor.openInteractive(commitUrl, profile, 'Login', current);
  await load;
  const surface = getSurface();
  assert.equal(executor.observeDiagnosticPageBegin(commitUrl, surface), true);
  assert.equal(executor.onPageEnd(commitUrl, surface), true);
  state.cookies = [makeBrowserCookie(value)];
  executor.finishInteractive(surface);
  return { result, surface };
}

async function checkCredential(profile: string, expected: string) {
  await CookieSessionStore.instance.flushPendingPersist();
  assert.equal(await CookieSessionStore.instance.cookieHeader(profile, commitUrl), expected);
  assert.equal(await new CookieSessionStore().cookieHeader(profile, commitUrl), expected);
  await HttpExecuteHost.instance.execute({
    url: commitUrl, method: 'GET', usePlatformCookieJar: true, session: { id: profile },
  }, 9520);
  assert.equal(state.httpRequests.at(-1)?.headers['Cookie'], expected || undefined);
}

for (const phase of ['evaluate', 'fetch'] as const) {
  test('a newer HTTP credential cannot be overwritten while ArkWeb waits for ' + phase,
    { timeout: 10000 }, async (t) => {
      resetState();
      const profile = 'login-delay-' + phase;
      const store = CookieSessionStore.instance;
      t.after(() => store.clearSession(profile));
      if (phase === 'fetch') await seedFormalLoginCookie(profile, commitUrl);
      await withAttachedExecutor(async (executor, getSurface) => {
        const entered = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        if (phase === 'fetch') {
          state.fetchAllCookiesImpl = async () => {
            entered.resolve();
            await release.promise;
            return state.cookies;
          };
        } else {
          state.runJavaScriptImpl = async () => {
            entered.resolve();
            await release.promise;
            return state.htmlResult;
          };
        }
        const { result } = await startLoginCommit(executor, getSurface, profile, 'older');
        try {
          await entered.promise;
          await store.storeResponseCookies(profile, commitUrl, ['sid=latest; Path=/; Secure; Max-Age=3600; HttpOnly']);
          assert.equal(await store.cookieHeader(profile, commitUrl), 'sid=latest');
        } finally {
          release.resolve();
        }
        await assert.rejects(result, /changed/);
        await checkCredential(profile, 'sid=latest');
      });
    });
}

for (const sameProfile of [true, false]) {
  test('queued login ' + (sameProfile ? 'rejects an overwritten credential' : 'survives HTTP updates to another profile'),
    { timeout: 10000 }, async (t) => {
      resetState();
      const profile = 'login-queued';
      const blocker = 'queue-blocker';
      const other = 'http-writer';
      const store = CookieSessionStore.instance;
      t.after(async () => {
        for (const id of [profile, blocker, other]) await store.clearSession(id);
      });
      await seedFormalLoginCookie(profile, commitUrl);
      await withAttachedExecutor(async (executor, getSurface) => {
        const gate = pauseAssetWrite(() => true);
        const blockingWrite = seedFormalLoginCookie(blocker, commitUrl);
        await gate.entered;
        const captured = Promise.withResolvers<void>();
        state.fetchAllCookiesImpl = async () => {
          captured.resolve();
          return state.cookies;
        };
        try {
          const { result } = await startLoginCommit(executor, getSurface, profile, 'older');
          await captured.promise;
          // Drain the capture continuation through enqueue, without advancing the blocked write.
          await new Promise<void>(resolve => setImmediate(resolve));
          const writer = sameProfile ? profile : other;
          await store.storeResponseCookies(writer, commitUrl, ['sid=latest; Path=/; Secure; Max-Age=3600; HttpOnly']);
          assert.equal(await store.cookieHeader(writer, commitUrl), 'sid=latest');
          gate.release.resolve();
          if (sameProfile) await assert.rejects(result, /changed/);
          else assert.equal((await result)['finalUrl'], commitUrl);
          await checkCredential(writer, 'sid=latest');
          if (!sameProfile) await checkCredential(profile, 'sid=older');
        } finally {
          gate.release.resolve();
          await blockingWrite;
        }
      });
    });
}

test('interactive credentials stay private until the secure write succeeds and are discarded on failure',
  { timeout: 10000 }, async (t) => {
    resetState();
    const profile = 'login-persist-failure';
    t.after(() => CookieSessionStore.instance.clearSession(profile));
    await seedFormalLoginCookie(profile, commitUrl);
    await withAttachedExecutor(async (executor, getSurface) => {
      const gate = pauseAssetWrite(() => true);
      const { result } = await startLoginCommit(executor, getSurface, profile, 'unconfirmed');
      const failure = assert.rejects(result, /AssetStore/);
      await gate.entered;
      const during = await CookieSessionStore.instance.cookieHeader(profile, commitUrl);
      gate.release.reject(new Error('asset write failed'));
      await failure;
      assert.equal(during, 'sid=formal-login');
      await checkCredential(profile, 'sid=formal-login');
    });
  });

test('cancelling interactive login after the irreversible header write starts reports the actual commit',
  { timeout: 10000 }, async (t) => {
    resetState();
    const profile = 'login-persist-header';
    t.after(() => CookieSessionStore.instance.clearSession(profile));
    await seedFormalLoginCookie(profile, commitUrl);
    await withAttachedExecutor(async (executor, getSurface) => {
      const gate = pauseAssetWrite(alias => alias === 'reader.cookie.sessions.v1');
      const { result, surface } = await startLoginCommit(executor, getSurface, profile, 'committed');
      await gate.entered;
      executor.cancelInteractive(surface);
      gate.release.resolve();
      assert.equal((await result)['finalUrl'], commitUrl);
      await checkCredential(profile, 'sid=committed');
    });
  });

for (const reason of ['cancel', 'timeout', 'retired', 'revoke', 'other write', 'replacement'] as const) {
  test(`interactive capture blocked in AssetStore staging cannot outlive ${reason}`, { timeout: 10000 }, async (t) => {
    resetState();
    const profile = 'login-stage-' + reason;
    const store = CookieSessionStore.instance;
    t.after(() => store.clearSession(profile));
    await seedFormalLoginCookie(profile, commitUrl);
    await withAttachedExecutor(async (executor, getSurface) => {
      const now = Date.now;
      let current = true;
      const gate = pauseAssetWrite(alias => reason === 'cancel' || alias.endsWith('/1'));
      const { result, surface } = await startLoginCommit(executor, getSurface, profile, 'x'.repeat(3000), () => current);
      const cancelled = assert.rejects(result, reason === 'other write' ? /changed/ :
        { code: reason === 'timeout' ? 'TIMEOUT' : 'CANCELLED' });
      await gate.entered;
      let clear: Promise<void> | undefined;
      let expected = 'sid=formal-login';
      try {
        if (reason === 'timeout') Date.now = () => now() + 11 * 60 * 1000;
        else if (reason === 'retired') current = false;
        else if (reason === 'revoke') {
          clear = store.clearSession(profile);
          expected = '';
        } else if (reason === 'other write') {
          await store.storeResponseCookies(profile, commitUrl, ['sid=latest; Path=/; Secure; Max-Age=3600; HttpOnly']);
          expected = 'sid=latest';
        } else {
          executor.cancelInteractive(surface);
          if (reason === 'replacement') {
            await cancelled;
            const newer = await startLoginCommit(executor, getSurface, profile, 'replacement');
            gate.release.resolve();
            await newer.result;
            expected = 'sid=replacement';
          }
        }
        gate.release.resolve();
        await cancelled;
        await clear;
      } finally {
        Date.now = now;
        gate.release.resolve();
      }
      await checkCredential(profile, expected);
    });
  });
}

test('N-05 same executor instance switching cookie profiles seeds only the active profile host and clears the native jar between jobs', async (t) => {
  resetState();
  const profileA = 'wave3b-n05-switch-a';
  const profileB = 'wave3b-n05-switch-b';
  t.after(async () => {
    await CookieSessionStore.instance.clearSession(profileA);
    await CookieSessionStore.instance.clearSession(profileB);
  });
  await seedCookieForDomain(profileA, 'sid', 'a-login', 'a.example');
  await seedCookieForDomain(profileB, 'sid', 'b-login', 'b.example');
  await seedCookieForDomain(profileB, 'other', 'b-other-domain', 'a.example');

  await withAttachedExecutor(async (executor, getSurface) => {
    const loadA = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const evalA = executor.execute({
      document: { kind: 'url', url: 'https://a.example/page-1' },
      javaScript: 'document.documentElement.outerHTML',
      timeoutMillis: 5000,
      profileId: profileA,
    }, 9601);
    await loadA;
    const seedsA = state.configCookieCalls.map((call) => call.value);
    assert.ok(seedsA.some((value) => value.includes('sid=a-login')));
    assert.equal(seedsA.some((value) => value.includes('b-login') || value.includes('b-other-domain')), false);
    state.cookies = [makeNamedCookie('sid', 'bg-a-mutated', 'a.example')];
    state.cookieHeaderSync = 'sid=bg-a-mutated';
    assert.equal(executor.onPageEnd('https://a.example/page-1', getSurface()), true);
    await evalA;
    assert.ok(state.clearAllCookiesCalls >= 2, 'Expected native jar cleared before seeding and on job teardown');

    const callsBeforeB = state.configCookieCalls.length;
    const clearsBeforeB = state.clearAllCookiesCalls;
    const loadB = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const evalB = executor.execute({
      document: { kind: 'url', url: 'https://b.example/page-2' },
      javaScript: 'document.documentElement.outerHTML',
      timeoutMillis: 5000,
      profileId: profileB,
    }, 9602);
    await loadB;
    const seedsB = state.configCookieCalls.slice(callsBeforeB).map((call) => call.value);
    assert.ok(seedsB.some((value) => value.includes('sid=b-login')));
    assert.equal(seedsB.some((value) => value.includes('a-login') || value.includes('b-other-domain')), false);
    assert.ok(state.clearAllCookiesCalls > clearsBeforeB, 'Expected residual native jar cleared before seeding the next profile');
    state.cookies = [makeNamedCookie('sid', 'bg-b-mutated', 'b.example')];
    state.cookieHeaderSync = 'sid=bg-b-mutated';
    assert.equal(executor.onPageEnd('https://b.example/page-2', getSurface()), true);
    await evalB;
  });

  assert.equal(await CookieSessionStore.instance.cookieHeader(profileA, 'https://a.example/page-1'), 'sid=a-login');
  assert.equal(await CookieSessionStore.instance.cookieHeader(profileB, 'https://b.example/page-2'), 'sid=b-login');
  await HttpExecuteHost.instance.execute({
    url: 'https://b.example/page-2', method: 'GET', usePlatformCookieJar: true, session: { id: profileB },
  }, 9603);
  assert.equal(state.httpRequests.at(-1)?.headers['Cookie'], 'sid=b-login');
  await HttpExecuteHost.instance.execute({
    url: 'https://a.example/page-1', method: 'GET', usePlatformCookieJar: true, session: { id: profileA },
  }, 9604);
  assert.equal(state.httpRequests.at(-1)?.headers['Cookie'], 'sid=a-login');
});

test('N-05 queued old interactive login revoked before it starts rejects CANCELLED without loading, seeding, or committing', { timeout: 10000 }, async (t) => {
  resetState();
  const activeProfile = 'wave3b-n05-queued-active';
  const oldProfile = 'wave3b-n05-queued-old';
  const loginUrl = 'https://source.example/login';
  const oldLoginUrl = 'https://source.example/old-login';
  t.after(async () => {
    await CookieSessionStore.instance.clearSession(activeProfile);
    await CookieSessionStore.instance.clearSession(oldProfile);
  });
  await seedCookieForDomain(activeProfile, 'sid', 'active-formal', 'source.example');
  await seedCookieForDomain(oldProfile, 'sid', 'old-formal', 'source.example');

  await withAttachedExecutor(async (executor, getSurface) => {
    const loadUrls: string[] = [];
    const onLoad = (url: string): void => { loadUrls.push(url); };
    state.navigation.on('loadUrl', onLoad);
    try {
      const activeLoad = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
      const activePromise = executor.openInteractive(loginUrl, activeProfile, 'Login', () => true, undefined, 9611);
      await activeLoad;
      const activeSurface = getSurface();
      assert.equal(executor.observeDiagnosticPageBegin(loginUrl, activeSurface), true);
      assert.equal(executor.onPageEnd(loginUrl, activeSurface), true);

      const oldPromise = executor.openInteractive(oldLoginUrl, oldProfile, 'Old Login', () => true, undefined, 9612);
      void oldPromise.catch(() => undefined);
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(loadUrls.includes(oldLoginUrl), false, 'Queued login must not start while another interactive job is active');

      await CookieSessionStore.instance.clearSession(oldProfile);
      assert.ok(CookieSessionStore.instance.sessionGeneration(oldProfile) >= 1);
      assert.equal(await CookieSessionStore.instance.cookieHeader(oldProfile, oldLoginUrl), '');

      state.cookies = [makeBrowserCookie('active-committed')];
      executor.finishInteractive(activeSurface);
      const activeResult = await activePromise;
      assert.equal(activeResult['finalUrl'], loginUrl);
      assert.equal(await CookieSessionStore.instance.cookieHeader(activeProfile, loginUrl), 'sid=active-committed');

      const oldOutcome = await Promise.race([
        oldPromise.then(() => 'resolved', (error: { code?: string }) => 'rejected:' + (error?.code ?? 'unknown')),
        new Promise<string>((resolve) => setTimeout(() => resolve('still-pending'), 400)),
      ]);
      assert.equal(oldOutcome, 'rejected:CANCELLED');
      assert.equal(loadUrls.includes(oldLoginUrl), false, 'Revoked queued login must not load its URL');
      assert.equal(state.configCookieCalls.some((call) => call.value.includes('old-formal')), false);
      assert.equal(await CookieSessionStore.instance.cookieHeader(oldProfile, oldLoginUrl), '');
      assert.equal(await CookieSessionStore.instance.cookieHeader(activeProfile, loginUrl), 'sid=active-committed');
    } finally {
      state.navigation.off('loadUrl', onLoad);
      executor.cancel(9612);
    }
  });
});

test('N-05 clearSession immediately followed by a reopened interactive login starts from the cleared generation and commits fresh cookies', { timeout: 10000 }, async (t) => {
  resetState();
  const profile = 'wave3b-n05-clear-reopen';
  const loginUrl = 'https://source.example/login';
  t.after(() => CookieSessionStore.instance.clearSession(profile));
  await seedFormalLoginCookie(profile, loginUrl);

  await withAttachedExecutor(async (executor, getSurface) => {
    const oldLoad = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const oldPromise = executor.openInteractive(loginUrl, profile, 'Login', () => true, undefined, 9621);
    const oldAssert = assert.rejects(oldPromise, { code: 'CANCELLED' });
    await oldLoad;
    const oldSurface = getSurface();
    assert.equal(executor.observeDiagnosticPageBegin(loginUrl, oldSurface), true);
    assert.equal(executor.onPageEnd(loginUrl, oldSurface), true);
    const callsAfterOldSeed = state.configCookieCalls.length;
    assert.ok(state.configCookieCalls.some((call) => call.value.includes('sid=formal-login')));

    // Clear and immediately reopen before the durable clear is awaited.
    const clearing = CookieSessionStore.instance.clearSession(profile);
    const generationAfterClear = CookieSessionStore.instance.sessionGeneration(profile);
    const reopenedLoad = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    void reopenedLoad.catch(() => undefined);
    const reopenedPromise = executor.openInteractive(loginUrl, profile, 'Login', () => true, undefined, 9622);
    void reopenedPromise.catch(() => undefined);
    await clearing;
    await oldAssert;
    assert.equal(await CookieSessionStore.instance.cookieHeader(profile, loginUrl), '');

    const reopenedOutcome = await Promise.race([
      reopenedPromise.then(() => 'resolved', (error: { code?: string }) => 'rejected:' + (error?.code ?? 'unknown')),
      reopenedLoad.then(() => 'loaded'),
    ]);
    assert.equal(reopenedOutcome, 'loaded');
    await reopenedLoad;
    const reopenedSurface = getSurface();
    assert.notEqual(reopenedSurface.id, oldSurface.id);
    assert.equal(CookieSessionStore.instance.sessionGeneration(profile), generationAfterClear);
    assert.equal(state.configCookieCalls.length, callsAfterOldSeed, 'Reopened login must not seed cookies cleared before it started');
    executor.finishInteractive(oldSurface);
    assert.equal(executor.observeDiagnosticPageBegin(loginUrl, reopenedSurface), true);
    assert.equal(executor.onPageEnd(loginUrl, reopenedSurface), true);
    state.cookies = [makeBrowserCookie('fresh-reopened')];
    executor.finishInteractive(reopenedSurface);
    const reopenedResult = await reopenedPromise;
    assert.equal(reopenedResult['finalUrl'], loginUrl);
  });

  await checkCredential(profile, 'sid=fresh-reopened');
});

test('N-05 same-domain background execute queued behind interactive login seeds freshly committed cookies and never writes back', { timeout: 10000 }, async (t) => {
  resetState();
  const profile = 'wave3b-n05-same-domain-bg';
  const loginUrl = 'https://source.example/login';
  const backgroundUrl = 'https://source.example/chapter-bg';
  t.after(() => CookieSessionStore.instance.clearSession(profile));
  await seedFormalLoginCookie(profile, loginUrl);

  await withAttachedExecutor(async (executor, getSurface) => {
    const intLoad = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const intPromise = executor.openInteractive(loginUrl, profile, 'Login', () => true, undefined, 9631);
    await intLoad;
    const surface = getSurface();
    assert.equal(executor.observeDiagnosticPageBegin(loginUrl, surface), true);
    assert.equal(executor.onPageEnd(loginUrl, surface), true);
    const callsBeforeBackground = state.configCookieCalls.length;

    const bgLoad = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    void bgLoad.catch(() => undefined);
    const bgEval = executor.execute({
      document: { kind: 'url', url: backgroundUrl },
      javaScript: 'document.documentElement.outerHTML',
      timeoutMillis: 5000,
      profileId: profile,
    }, 9632);
    void bgEval.catch(() => undefined);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(state.configCookieCalls.length, callsBeforeBackground, 'Background job must wait for the active interactive login');

    state.cookies = [makeBrowserCookie('interactive-new'), makeNamedCookie('csrf', 'token-1')];
    executor.finishInteractive(surface);
    const intResult = await intPromise;
    assert.equal(intResult['finalUrl'], loginUrl);
    assert.equal(await CookieSessionStore.instance.cookieHeader(profile, loginUrl), 'sid=interactive-new; csrf=token-1');

    const bgOutcome = await Promise.race([
      bgEval.then(() => 'evaluated', (error: { code?: string }) => 'rejected:' + (error?.code ?? 'unknown')),
      bgLoad.then(() => 'loaded'),
    ]);
    assert.equal(bgOutcome, 'loaded');
    await bgLoad;
    const bgSurface = getSurface();
    assert.notEqual(bgSurface.id, surface.id);
    const backgroundSeeds = state.configCookieCalls.slice(callsBeforeBackground).map((call) => call.value);
    assert.ok(backgroundSeeds.some((value) => value.includes('sid=interactive-new')));
    assert.ok(backgroundSeeds.some((value) => value.includes('csrf=token-1')));
    assert.equal(backgroundSeeds.some((value) => value.includes('formal-login')), false);

    state.cookies = [makeBrowserCookie('bg-mutated')];
    state.cookieHeaderSync = 'sid=bg-mutated';
    state.htmlResult = JSON.stringify('<html><body>bg</body></html>');
    assert.equal(executor.onPageEnd(backgroundUrl, bgSurface), true);
    const bgResult = await bgEval;
    assert.equal(bgResult['finalUrl'], backgroundUrl);
    assert.ok(state.clearAllCookiesCalls >= 4, 'Expected native jar cleared before each job and on teardown');
    assert.equal(await CookieSessionStore.instance.cookieHeader(profile, loginUrl), 'sid=interactive-new; csrf=token-1');
  });

  await checkCredential(profile, 'sid=interactive-new; csrf=token-1');
});

test('N-05 late callbacks and in-flight cookie capture resolving during cross-host redirect are discarded before fresh cookies commit', { timeout: 10000 }, async (t) => {
  resetState();
  const profile = 'wave3b-n05-redirect-late-cookie';
  const loginUrl = 'https://source.example/login';
  const redirectUrl = 'https://sso.partner.example/oauth';
  t.after(() => CookieSessionStore.instance.clearSession(profile));
  await seedFormalLoginCookie(profile, loginUrl);

  await withAttachedExecutor(async (executor, getSurface) => {
    const fetchStarted = Promise.withResolvers<void>();
    const heldFetch = Promise.withResolvers<StubCookieRecord[]>();
    let holdFetch = true;
    state.fetchAllCookiesImpl = () => {
      if (holdFetch) {
        holdFetch = false;
        fetchStarted.resolve();
        return heldFetch.promise;
      }
      return Promise.resolve(state.cookies);
    };

    let settled = false;
    const initialLoad = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const loginPromise = executor.openInteractive(loginUrl, profile, 'Login', () => true, undefined, 9641)
      .finally(() => { settled = true; });
    await initialLoad;
    const surface = getSurface();
    assert.equal(executor.observeDiagnosticPageBegin(loginUrl, surface), true);
    assert.equal(executor.onPageEnd(loginUrl, surface), true);

    state.cookies = [makeBrowserCookie('stale-old-page')];
    executor.finishInteractive(surface);
    await fetchStarted.promise;

    // Cross-host redirect is admitted while the old page's cookie capture is in flight.
    const redirectLoad = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    assert.equal(executor.blockNetworkUrl(redirectUrl, surface, true, 'GET'), true);
    assert.equal(executor.onPageEnd(loginUrl, surface), false, 'Late old-page pageEnd during redirect admission must be discarded');
    const [loadedUrl] = await redirectLoad;
    assert.equal(loadedUrl, redirectUrl);

    // Late old-page native callbacks after the redirect reload must not record an interactive error.
    executor.onNativeHttpError(loginUrl, true, 403, surface);
    executor.onNativeError(loginUrl, true, -107, 'net::ERR_SSL_PROTOCOL_ERROR', surface);
    assert.equal(executor.onPageEnd(loginUrl, surface), false);

    heldFetch.resolve([makeBrowserCookie('stale-old-page')]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    assert.equal(settled, false, 'Redirect must discard stale in-flight cookie capture instead of completing the old page');
    assert.equal(await CookieSessionStore.instance.cookieHeader(profile, loginUrl), 'sid=formal-login');

    assert.equal(executor.observeDiagnosticPageBegin(redirectUrl, surface), true);
    assert.equal(executor.onPageEnd(redirectUrl, surface), true);
    state.cookies = [makeBrowserCookie('fresh-redirect-cookie')];
    executor.finishInteractive(surface);
    const result = await loginPromise;
    assert.equal(result['finalUrl'], redirectUrl);
  });

  await checkCredential(profile, 'sid=fresh-redirect-cookie');
});
